/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import L from 'leaflet';

export interface PointLabelConfig {
  enabled: boolean;
  field1: string;
  field2: string;
  isLight: boolean;
  maxLabels?: number;
}

export interface PointLabelLayerInstance extends L.Layer {
  update: (features: any[], config: PointLabelConfig) => void;
}

function getFeatureLabelAnchor(feature: any): [number, number] | null {
  const geom = feature?.geometry;
  if (!geom) return null;

  if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
    const lng = Number(geom.coordinates[0]);
    const lat = Number(geom.coordinates[1]);
    return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
  }

  if (geom.type === 'MultiPoint' && Array.isArray(geom.coordinates) && geom.coordinates[0]) {
    const lng = Number(geom.coordinates[0][0]);
    const lat = Number(geom.coordinates[0][1]);
    return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
  }

  return null;
}

function formatAttrValue(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const text = String(raw).trim();
  if (!text) return '';
  return text.length > 28 ? `${text.slice(0, 27)}…` : text;
}

/**
 * High-performance Canvas2D Leaflet overlay that renders crisp point labels
 * showing 1 or 2 feature attributes with viewport culling and collision avoidance.
 */
export function createPointLabelLayer(
  initialFeatures: any[],
  initialConfig: PointLabelConfig,
): PointLabelLayerInstance {
  let features = initialFeatures;
  let config: PointLabelConfig = { ...initialConfig };
  let mapRef: L.Map | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let rafId: number | null = null;

  const scheduleDraw = () => {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      draw();
    });
  };

  const draw = () => {
    if (!mapRef || !canvas || !ctx) return;
    const size = mapRef.getSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, size.x);
    const height = Math.max(1, size.y);

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const topLeft = mapRef.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(canvas, topLeft);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!config.enabled || (!config.field1 && !config.field2) || !features.length) {
      return;
    }

    const viewBounds = mapRef.getBounds().pad(0.08);
    const south = viewBounds.getSouth();
    const north = viewBounds.getNorth();
    const west = viewBounds.getWest();
    const east = viewBounds.getEast();

    const maxLabels = config.maxLabels ?? 250;
    const placed: Array<[number, number, number, number]> = [];
    let drawn = 0;

    const fontPrimary = '600 10.5px Inter, system-ui, -apple-system, sans-serif';
    const fontSecondary = '500 9.5px ui-monospace, Menlo, Monaco, Consolas, monospace';

    const bgColor = config.isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(28, 28, 28, 0.92)';
    const borderColor = config.isLight ? 'rgba(210, 210, 210, 0.95)' : 'rgba(62, 62, 62, 0.95)';
    const textPrimary = config.isLight ? '#171717' : '#ffffff';
    const textSecondary = config.isLight ? '#525252' : '#b5b5b5';
    const dotColor = '#3ecf8e';

    for (let i = 0; i < features.length; i++) {
      if (drawn >= maxLabels) break;
      const feat = features[i];
      const anchor = getFeatureLabelAnchor(feat);
      if (!anchor) continue;
      const [lat, lng] = anchor;
      if (lat < south || lat > north || lng < west || lng > east) continue;

      const props = feat?.properties;
      if (!props) continue;
      const line1 = config.field1 ? formatAttrValue(props[config.field1]) : '';
      const line2 = config.field2 && config.field2 !== config.field1 ? formatAttrValue(props[config.field2]) : '';
      const primary = line1 || line2;
      const secondary = line1 && line2 ? line2 : '';
      if (!primary) continue;

      const pt = mapRef.latLngToContainerPoint([lat, lng]);
      const px = Math.round(pt.x);
      const py = Math.round(pt.y);
      if (px < -10 || py < -10 || px > width + 10 || py > height + 10) continue;

      ctx.font = fontPrimary;
      const w1 = ctx.measureText(primary).width;
      let w2 = 0;
      if (secondary) {
        ctx.font = fontSecondary;
        w2 = ctx.measureText(secondary).width;
      }

      const padX = 6;
      const padY = 3;
      const boxW = Math.ceil(Math.max(w1, w2) + padX * 2 + 4);
      const boxH = secondary ? 27 : 17;
      const bx = Math.round(px - boxW / 2);
      const by = Math.round(py - boxH - 9);

      if (bx < 2 || by < 2 || bx + boxW > width - 2 || by + boxH > height - 2) continue;

      // Bounding-box collision avoidance with 4px breathing margin
      let collides = false;
      for (let j = 0; j < placed.length; j++) {
        const [ox1, oy1, ox2, oy2] = placed[j];
        if (bx < ox2 + 4 && bx + boxW + 4 > ox1 && by < oy2 + 4 && by + boxH + 4 > oy1) {
          collides = true;
          break;
        }
      }
      if (collides) continue;

      placed.push([bx, by, bx + boxW, by + boxH]);
      drawn++;

      // Draw tiny rounded label badge
      const radius = 4;
      ctx.beginPath();
      ctx.moveTo(bx + radius, by);
      ctx.lineTo(bx + boxW - radius, by);
      ctx.quadraticCurveTo(bx + boxW, by, bx + boxW, by + radius);
      ctx.lineTo(bx + boxW, by + boxH - radius);
      ctx.quadraticCurveTo(bx + boxW, by + boxH, bx + boxW - radius, by + boxH);
      ctx.lineTo(bx + radius, by + boxH);
      ctx.quadraticCurveTo(bx, by + boxH, bx, by + boxH - radius);
      ctx.lineTo(bx, by + radius);
      ctx.quadraticCurveTo(bx, by, bx + radius, by);
      ctx.closePath();

      ctx.fillStyle = bgColor;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = borderColor;
      ctx.stroke();

      // Tiny emerald anchor tick below the badge
      ctx.fillStyle = dotColor;
      ctx.fillRect(px - 1.5, by + boxH, 3, 3);

      // Text lines
      ctx.textBaseline = 'top';
      ctx.textAlign = 'center';
      ctx.font = fontPrimary;
      ctx.fillStyle = textPrimary;
      ctx.fillText(primary, bx + boxW / 2, by + padY);

      if (secondary) {
        ctx.font = fontSecondary;
        ctx.fillStyle = textSecondary;
        ctx.fillText(secondary, bx + boxW / 2, by + padY + 11.5);
      }
    }
  };

  const LabelLayer = L.Layer.extend({
    onAdd(map: L.Map) {
      mapRef = map;
      canvas = L.DomUtil.create('canvas', 'leaflet-zoom-hide');
      canvas.style.pointerEvents = 'none';
      canvas.style.position = 'absolute';
      canvas.style.zIndex = '450';
      ctx = canvas.getContext('2d');
      map.getPanes().overlayPane.appendChild(canvas);

      map.on('moveend zoomend resize viewreset', scheduleDraw);
      scheduleDraw();
    },
    onRemove(map: L.Map) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      map.off('moveend zoomend resize viewreset', scheduleDraw);
      if (canvas && canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
      canvas = null;
      ctx = null;
      mapRef = null;
    },
    update(nextFeatures: any[], nextConfig: PointLabelConfig) {
      features = nextFeatures;
      config = { ...nextConfig };
      scheduleDraw();
    },
  });

  return new (LabelLayer as any)() as PointLabelLayerInstance;
}
