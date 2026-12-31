/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2, ExternalLink, MapPin } from 'lucide-react';
import { SpatialDataset } from '../types/gis';
import { reprojectGeoJSON } from '../core/crsEngine';
import { createFastCanvasPointLayer } from '../core/fastCanvasPointLayer';
import { useTheme } from '../core/theme';
import { useI18n } from '../core/i18n';
import { UiSelect } from './UiSelect';

export type DashboardBasemapId = 'positron' | 'dark' | 'osm' | 'satellite';

interface DashboardMapWidgetProps {
  dataset: SpatialDataset | null;
  basemap: DashboardBasemapId;
  accentColor?: string;
  onChangeBasemap?: (next: DashboardBasemapId) => void;
  onOpenFullMap?: (datasetId: string) => void;
  heightClass?: string;
}

const BASEMAPS: Record<DashboardBasemapId, { url: string; attribution: string; label: string }> = {
  positron: {
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    label: 'Light Canvas',
  },
  dark: {
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    label: 'Dark Canvas',
  },
  osm: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    label: 'OpenStreetMap',
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    label: 'Satellite',
  },
};

function formatPopupHtml(props: Record<string, any> | undefined | null): string {
  if (!props) return '<div style="font-family:Inter,sans-serif;font-size:12px;">No attributes</div>';
  const entries = Object.entries(props).slice(0, 8);
  const rows = entries
    .map(([k, v]) => {
      const safeKey = String(k).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const safeVal = v === null || v === undefined || v === '' ? '—' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return `<div style="display:flex;justify-content:space-between;gap:12px;padding:2px 0;border-bottom:1px solid #ededed;"><span style="color:#707070;font-family:monospace;font-size:10.5px;">${safeKey}</span><span style="color:#171717;font-size:11px;font-weight:500;text-align:right;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${safeVal}</span></div>`;
    })
    .join('');
  return `<div style="font-family:Inter,sans-serif;min-width:180px;max-width:260px;">${rows}</div>`;
}

export const DashboardMapWidget: React.FC<DashboardMapWidgetProps> = ({
  dataset,
  basemap,
  accentColor = '#3ecf8e',
  onChangeBasemap,
  onOpenFullMap,
  heightClass = 'h-[360px]',
}) => {
  const { theme } = useTheme();
  const { lang } = useI18n();
  const isLight = theme === 'light';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const vectorLayerRef = useRef<L.Layer | null>(null);
  const boundsRef = useRef<L.LatLngBounds | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  const reprojectedData = useMemo(() => {
    if (!dataset || dataset.isNonSpatial || !dataset.geojson?.features?.length) return null;
    try {
      const sourceCRS = dataset.detectedCRS?.code || 'EPSG:4326';
      if (sourceCRS === 'EPSG:4326' || sourceCRS.toUpperCase() === 'WGS84') {
        return dataset.geojson;
      }
      return reprojectGeoJSON(dataset.geojson, sourceCRS, 'EPSG:4326').geojson;
    } catch {
      return dataset.geojson;
    }
  }, [dataset]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [14.6928, -17.4467],
      zoom: 3,
      preferCanvas: true,
      zoomControl: true,
      attributionControl: true,
    });
    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      vectorLayerRef.current = null;
    };
  }, []);

  // Update basemap tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const cfg = BASEMAPS[basemap] || BASEMAPS.positron;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 19,
    }).addTo(map);
  }, [basemap]);

  // Update vector data layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (vectorLayerRef.current) {
      map.removeLayer(vectorLayerRef.current);
      vectorLayerRef.current = null;
    }
    boundsRef.current = null;
    setRenderError(null);

    if (!reprojectedData || !reprojectedData.features || reprojectedData.features.length === 0) return;

    try {
      const features = reprojectedData.features;
      const sampleGeomType = features.find((f: any) => f?.geometry?.type)?.geometry?.type || '';
      const useFastCanvas = features.length >= 25000 && sampleGeomType === 'Point';

      if (useFastCanvas) {
        const fastLayer = createFastCanvasPointLayer(
          features,
          { color: accentColor, opacity: 0.8, radius: 2.2 },
          (feat) => {
            const coords = feat?.geometry?.coordinates;
            if (Array.isArray(coords) && coords.length >= 2) {
              L.popup({ maxWidth: 280 })
                .setLatLng([coords[1], coords[0]])
                .setContent(formatPopupHtml(feat.properties))
                .openOn(map);
            }
          },
        );
        fastLayer.addTo(map);
        vectorLayerRef.current = fastLayer;
        const b = fastLayer.getBounds();
        if (b && b.isValid()) {
          boundsRef.current = b;
          map.fitBounds(b, { padding: [24, 24], maxZoom: 15 });
        }
      } else {
        const canvasRenderer = L.canvas({ padding: 0.5 });
        const cappedFeatures = features.length > 15000 ? features.slice(0, 15000) : features;
        const geoLayer = L.geoJSON(
          { type: 'FeatureCollection', features: cappedFeatures } as any,
          {
            style: () => ({
              color: accentColor,
              weight: 1.5,
              opacity: 0.9,
              fillColor: accentColor,
              fillOpacity: 0.25,
            }),
            pointToLayer: (_feat, latlng) =>
              L.circleMarker(latlng, {
                renderer: canvasRenderer,
                radius: 4.5,
                color: '#171717',
                weight: 0.75,
                fillColor: accentColor,
                fillOpacity: 0.88,
              }),
            onEachFeature: (feature, layer) => {
              layer.bindPopup(formatPopupHtml(feature.properties), { maxWidth: 280 });
            },
          },
        );
        geoLayer.addTo(map);
        vectorLayerRef.current = geoLayer;
        const b = geoLayer.getBounds();
        if (b && b.isValid()) {
          boundsRef.current = b;
          map.fitBounds(b, { padding: [24, 24], maxZoom: 15 });
        }
      }
    } catch (err) {
      setRenderError(err instanceof Error ? err.message : 'Unable to display layer on map');
    }
  }, [reprojectedData, accentColor]);

  const handleFitBounds = () => {
    if (mapRef.current && boundsRef.current && boundsRef.current.isValid()) {
      mapRef.current.fitBounds(boundsRef.current, { padding: [24, 24], maxZoom: 15 });
    }
  };

  return (
    <div className={`relative w-full overflow-hidden rounded-[6px] border ${
      isLight ? 'border-[#dfdfdf] bg-[#fafafa]' : 'border-[#2e2e2e] bg-[#1c1c1c]'
    } ${heightClass}`}>
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Top Overlay Toolbar */}
      <div className="absolute top-2.5 end-2.5 z-[400] flex items-center gap-1.5">
        {onChangeBasemap && (
          <div className="w-[136px]">
            <UiSelect
              compact
              value={basemap}
              onChange={(val) => onChangeBasemap(val as DashboardBasemapId)}
              ariaLabel="Basemap style"
              options={(Object.keys(BASEMAPS) as DashboardBasemapId[]).map((id) => ({
                value: id,
                label: BASEMAPS[id].label,
              }))}
            />
          </div>
        )}
        <button
          type="button"
          onClick={handleFitBounds}
          title={lang === 'fr' ? 'Zoomer sur la couche' : 'Fit to layer'}
          className={`grid place-items-center w-8 h-8 rounded-[6px] border transition-colors ${
            isLight
              ? 'bg-white border-[#dfdfdf] text-[#171717] hover:bg-[#fafafa]'
              : 'bg-[#202020] border-[#363636] text-white hover:bg-[#2a2a2a]'
          }`}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        {dataset && !dataset.isNonSpatial && onOpenFullMap && (
          <button
            type="button"
            onClick={() => onOpenFullMap(dataset.id)}
            title={lang === 'fr' ? 'Ouvrir Map Studio' : 'Open Map Studio'}
            className={`grid place-items-center w-8 h-8 rounded-[6px] border transition-colors ${
              isLight
                ? 'bg-white border-[#dfdfdf] text-[#171717] hover:bg-[#fafafa]'
                : 'bg-[#202020] border-[#363636] text-white hover:bg-[#2a2a2a]'
            }`}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Empty / Non-Spatial Overlay */}
      {(!dataset || dataset.isNonSpatial || !reprojectedData?.features?.length) && (
        <div className={`absolute inset-0 z-[300] flex flex-col items-center justify-center gap-2 p-6 text-center backdrop-blur-[2px] ${
          isLight ? 'bg-white/80 text-[#525252]' : 'bg-[#1c1c1c]/82 text-[#a3a3a3]'
        }`}>
          <MapPin className="w-6 h-6 text-[#24b47e]" />
          <p className="text-xs font-medium">
            {!dataset
              ? (lang === 'fr' ? 'Sélectionnez une couche spatiale.' : 'Select a spatial dataset.')
              : (lang === 'fr' ? 'Cette table ne contient pas de géométrie spatiale.' : 'Selected dataset has no spatial geometry.')}
          </p>
        </div>
      )}

      {renderError && (
        <div className="absolute bottom-2 start-2 z-[400] rounded-[6px] border border-rose-500/40 bg-rose-950/90 px-2.5 py-1 text-[11px] text-rose-100">
          {renderError}
        </div>
      )}
    </div>
  );
};
