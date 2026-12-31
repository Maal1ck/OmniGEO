/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import L from 'leaflet';

export interface FastCanvasPointStyle {
  color: string;
  opacity: number;
  radius?: number;
}

export interface FastCanvasPointLayerInstance extends L.Layer {
  setStyle: (style: Partial<FastCanvasPointStyle>) => void;
  getBounds: () => L.LatLngBounds;
}

/**
 * Ultra-fast direct Canvas2D Leaflet layer for massive Point datasets (25,000 to 1,000,000+ points).
 * Avoids creating hundreds of thousands of L.CircleMarker instances by storing flat Float64Array
 * coordinates and drawing directly to a single overlay canvas with viewport culling and pixel deduplication.
 */
export function createFastCanvasPointLayer(
  features: any[],
  initialStyle: FastCanvasPointStyle,
  onFeatureClick?: (feature: any, featureIndex: number) => void
): FastCanvasPointLayerInstance {
  const count = features.length;
  const lats = new Float64Array(count);
  const lngs = new Float64Array(count);
  const featureIndices = new Int32Array(count);

  let validCount = 0;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (let i = 0; i < count; i++) {
    const geom = features[i]?.geometry;
    if (!geom || geom.type !== 'Point') continue;
    const coords = geom.coordinates;
    if (!coords || typeof coords[0] !== 'number' || typeof coords[1] !== 'number') continue;
    const lng = coords[0];
    const lat = coords[1];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    lats[validCount] = lat;
    lngs[validCount] = lng;
    featureIndices[validCount] = i;
    validCount++;

    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }

  const bounds = Number.isFinite(minLat)
    ? L.latLngBounds([minLat, minLng], [maxLat, maxLng])
    : L.latLngBounds([]);

  let style: FastCanvasPointStyle = { ...initialStyle };
  let mapRef: L.Map | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let pixelGrid: Uint8Array = new Uint8Array(0);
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

    const viewBounds = mapRef.getBounds().pad(0.05);
    const south = viewBounds.getSouth();
    const north = viewBounds.getNorth();
    const west = viewBounds.getWest();
    const east = viewBounds.getEast();

    const gridW = Math.ceil(width / 2);
    const gridH = Math.ceil(height / 2);
    const needed = gridW * gridH;
    if (pixelGrid.length < needed) {
      pixelGrid = new Uint8Array(needed);
    } else {
      pixelGrid.fill(0, 0, needed);
    }

    const r = style.radius ?? (validCount > 100000 ? 2 : 3);
    const d = r * 2;
    ctx.fillStyle = style.color;
    ctx.globalAlpha = Math.max(0.08, Math.min(1, style.opacity * 0.85));

    // Use a fast fillRect batch when points are dense; looks crisp and is ~10x faster than ctx.arc
    for (let i = 0; i < validCount; i++) {
      const lat = lats[i];
      const lng = lngs[i];
      if (lat < south || lat > north || lng < west || lng > east) continue;

      const pt = mapRef.latLngToContainerPoint([lat, lng]);
      const px = Math.round(pt.x);
      const py = Math.round(pt.y);
      if (px < -r || py < -r || px > width + r || py > height + r) continue;

      const gx = px >> 1;
      const gy = py >> 1;
      if (gx >= 0 && gx < gridW && gy >= 0 && gy < gridH) {
        const cell = gy * gridW + gx;
        if (pixelGrid[cell]) continue;
        pixelGrid[cell] = 1;
      }

      ctx.fillRect(px - r, py - r, d, d);
    }

    ctx.globalAlpha = 1;
  };

  const handleMapClick = (event: L.LeafletMouseEvent) => {
    if (!mapRef || !onFeatureClick) return;
    const clickPt = mapRef.latLngToContainerPoint(event.latlng);
    const toleranceSq = 100; // 10px radius
    let bestIdx = -1;
    let bestDistSq = toleranceSq;

    for (let i = 0; i < validCount; i++) {
      const pt = mapRef.latLngToContainerPoint([lats[i], lngs[i]]);
      const dx = pt.x - clickPt.x;
      const dy = pt.y - clickPt.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIdx = featureIndices[i];
      }
    }

    if (bestIdx >= 0 && features[bestIdx]) {
      onFeatureClick(features[bestIdx], bestIdx);
    }
  };

  const FastLayer = L.Layer.extend({
    onAdd(map: L.Map) {
      mapRef = map;
      canvas = L.DomUtil.create('canvas', 'leaflet-zoom-hide');
      canvas.style.pointerEvents = 'none';
      canvas.style.position = 'absolute';
      ctx = canvas.getContext('2d');
      map.getPanes().overlayPane.appendChild(canvas);

      map.on('moveend zoomend resize viewreset', scheduleDraw);
      if (onFeatureClick) {
        map.on('click', handleMapClick);
      }
      scheduleDraw();
    },
    onRemove(map: L.Map) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      map.off('moveend zoomend resize viewreset', scheduleDraw);
      if (onFeatureClick) {
        map.off('click', handleMapClick);
      }
      if (canvas && canvas.parentNode) {
        canvas.parentNode.removeChild(canvas);
      }
      canvas = null;
      ctx = null;
      mapRef = null;
    },
    setStyle(nextStyle: Partial<FastCanvasPointStyle>) {
      style = { ...style, ...nextStyle };
      scheduleDraw();
    },
    getBounds() {
      return bounds;
    },
  });

  return new (FastLayer as any)() as FastCanvasPointLayerInstance;
}
