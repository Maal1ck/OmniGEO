/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { 
  Map as MapIcon, 
  Layers, 
  Table, 
  Info, 
  AlertTriangle, 
  CheckCircle2, 
  Split, 
  Search, 
  Globe, 
  Sliders, 
  Maximize2, 
  Eye, 
  EyeOff, 
  Palette, 
  Download, 
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  CheckSquare,
  Square,
  ZoomIn,
  Check,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Filter,
  Plus,
  Trash2,
  Tag,
  Edit3,
} from 'lucide-react';
import { SpatialDataset, ConversionJob, SupportedFormat } from '../types/gis';
import { getCRSByCode } from '../core/crsDefinitions';
import { reprojectGeoJSON } from '../core/crsEngine';
import {
  TableQueryConfig,
  FilterOperator,
  createDefaultTableQueryConfig,
  queryAndSortFeatureIndices,
  EXPORT_FORMAT_OPTIONS,
  exportFeatureSubset,
} from '../core/tableQueryEngine';
import { useI18n } from '../core/i18n';
import { useTheme } from '../core/theme';
import { createFastCanvasPointLayer, FastCanvasPointLayerInstance } from '../core/fastCanvasPointLayer';
import { createPointLabelLayer, PointLabelLayerInstance } from '../core/pointLabelLayer';
import { UiSelect } from './UiSelect';

interface MapPreviewProps {
  dataset: SpatialDataset | null;
  datasets: SpatialDataset[];
  onSelectDataset: (dataset: SpatialDataset) => void;
  onOpenGdbEditor?: (datasetId: string, featureIndex?: number | null) => void;
  processedJob?: ConversionJob | null;
  isOverlayOpen?: boolean;
}

export const LAYER_PALETTE = [
  { name: 'Amber Gold', hex: '#E96A17' },
  { name: 'Sunset Terracotta', hex: '#DF4517' },
  { name: 'Deep Rust', hex: '#B93515' },
  { name: 'Sunburst Ochre', hex: '#CE5311' },
  { name: 'Lemon Lime', hex: '#DF7E13' },
  { name: 'Chartreuse', hex: '#84CC16' },
  { name: 'Emerald Green', hex: '#10B981' },
  { name: 'Sage Mint', hex: '#14B8A6' },
  { name: 'Deep Forest', hex: '#059669' },
  { name: 'Ocean Cyan', hex: '#06B6D4' },
  { name: 'Sky Azure', hex: '#0284C7' },
  { name: 'Cobalt Royal', hex: '#2563EB' },
  { name: 'Deep Indigo', hex: '#6366F1' },
  { name: 'Amethyst Violet', hex: '#9333EA' },
  { name: 'Fuchsia Magenta', hex: '#D946EF' },
  { name: 'Coral Rose', hex: '#F43F5E' },
  { name: 'Ruby Crimson', hex: '#E11D48' },
  { name: 'Titanium Slate', hex: '#64748B' },
];

export const MapPreview: React.FC<MapPreviewProps> = ({
  dataset,
  datasets,
  onSelectDataset,
  onOpenGdbEditor,
  processedJob,
  isOverlayOpen = false,
}) => {
  const { t, lang } = useI18n();
  const isFr = lang === 'fr';
  const { theme } = useTheme();
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const cursorCoordinatesRef = useRef<HTMLSpanElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const multiGeojsonLayersRef = useRef<Map<string, L.GeoJSON | FastCanvasPointLayerInstance>>(new Map());
  const multiGeojsonSourceRefs = useRef<Map<string, { geojson: any; crsCode: string }>>(new Map());
  const pointLabelLayersRef = useRef<Map<string, PointLabelLayerInstance>>(new Map());
  const outputGeojsonLayerRef = useRef<L.GeoJSON | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const pendingScrollRowRef = useRef<{ datasetId: string; featureIndex: number } | null>(null);

  const [basemap, setBasemap] = useState<'dark' | 'osm' | 'satellite' | 'offline_grid'>(() => theme === 'light' ? 'osm' : 'dark');

  // Multi-layer visibility and per-layer style maps
  const [visibleLayerIds, setVisibleLayerIds] = useState<Set<string>>(() => {
    if (datasets.length > 0) {
      return new Set(datasets.map(d => d.id));
    }
    return dataset ? new Set([dataset.id]) : new Set();
  });

  const [layerStyles, setLayerStyles] = useState<Record<string, { color: string; opacity: number }>>(() => {
    const initial: Record<string, { color: string; opacity: number }> = {};
    datasets.forEach((d, i) => {
      initial[d.id] = {
        color: LAYER_PALETTE[i % LAYER_PALETTE.length].hex,
        opacity: 0.85,
      };
    });
    return initial;
  });

  const [colorPickerLayerId, setColorPickerLayerId] = useState<string | null>(null);
  const [legendTab, setLegendTab] = useState<'layers' | 'style'>('layers');

  // Keep layerStyles and visibleLayerIds in sync as datasets are added or updated
  useEffect(() => {
    setLayerStyles(prev => {
      const next = { ...prev };
      let changed = false;
      datasets.forEach((d, i) => {
        if (!next[d.id]) {
          next[d.id] = {
            color: LAYER_PALETTE[i % LAYER_PALETTE.length].hex,
            opacity: 0.85,
          };
          changed = true;
        }
      });
      return changed ? next : prev;
    });

    setVisibleLayerIds(prev => {
      const next = new Set(prev);
      let changed = false;
      datasets.forEach(d => {
        if (!prev.has(d.id)) {
          next.add(d.id);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [datasets]);

  // Ensure inspected dataset is visible
  useEffect(() => {
    if (dataset && !visibleLayerIds.has(dataset.id)) {
      setVisibleLayerIds(prev => new Set([...prev, dataset.id]));
    }
  }, [dataset?.id]);

  // Active layer color & opacity shorthand based on inspected dataset
  const activeLayerColor = dataset && layerStyles[dataset.id]?.color 
    ? layerStyles[dataset.id].color 
    : '#E96A17';
  const activeLayerOpacity = dataset && layerStyles[dataset.id]?.opacity !== undefined 
    ? layerStyles[dataset.id].opacity 
    : 0.85;
  const isInspectionLayerVisible = dataset ? visibleLayerIds.has(dataset.id) : false;

  const toggleLayerVisibility = (layerId: string) => {
    setVisibleLayerIds(prev => {
      const next = new Set(prev);
      if (next.has(layerId)) {
        next.delete(layerId);
      } else {
        next.add(layerId);
      }
      return next;
    });
  };

  const showAllLayers = () => {
    setVisibleLayerIds(new Set(datasets.map(d => d.id)));
  };

  const hideAllLayers = () => {
    setVisibleLayerIds(new Set());
  };

  const updateLayerColor = (layerId: string, color: string) => {
    setLayerStyles(prev => ({
      ...prev,
      [layerId]: {
        ...(prev[layerId] || { opacity: 0.85 }),
        color,
      },
    }));
  };

  const updateLayerOpacity = (layerId: string, opacity: number) => {
    setLayerStyles(prev => ({
      ...prev,
      [layerId]: {
        ...(prev[layerId] || { color: '#E96A17' }),
        opacity,
      },
    }));
  };

  // Sync basemap when theme toggles
  useEffect(() => {
    if (theme === 'light' && basemap === 'dark') {
      setBasemap('osm');
    } else if (theme === 'dark' && basemap === 'osm') {
      setBasemap('dark');
    }
  }, [theme]);
  const [showOutputCompare, setShowOutputCompare] = useState(false);
  const [isSwipeMode, setIsSwipeMode] = useState(false);
  const [swipePosition, setSwipePosition] = useState(50);
  const [isDraggingSwipe, setIsDraggingSwipe] = useState(false);
  const [selectedFeature, setSelectedFeature] = useState<{
    datasetId: string;
    featureIndex: number;
    properties: Record<string, any>;
  } | null>(null);
  const [layerLabels, setLayerLabels] = useState<
    Record<string, { enabled: boolean; field1: string; field2: string }>
  >({});
  const [activeBottomTab, setActiveBottomTab] = useState<'attributes' | 'query' | 'metadata' | 'validation'>('query');
  const [attributeTableHeight, setAttributeTableHeight] = useState(() =>
    Math.min(256, Math.max(120, Math.floor(window.innerHeight * 0.55)))
  );
  const [isResizingAttributeTable, setIsResizingAttributeTable] = useState(false);
  const [queryConfig, setQueryConfig] = useState<TableQueryConfig>(() => createDefaultTableQueryConfig());
  const [selectedRowIndices, setSelectedRowIndices] = useState<Set<number>>(new Set());
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [exportFormat, setExportFormat] = useState<SupportedFormat>('geojson');
  const [exportScope, setExportScope] = useState<'selected' | 'filtered' | 'all'>('filtered');
  const [isExportingSubset, setIsExportingSubset] = useState(false);
  const [tablePage, setTablePage] = useState(0);
  const tablePageSize = 100;
  const [mapProjectionError, setMapProjectionError] = useState<string | null>(null);
  const [mapProjectionWarning, setMapProjectionWarning] = useState<string | null>(null);
  const [outputProjectionError, setOutputProjectionError] = useState<string | null>(null);
  const attributeTableResizeRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);
  const maxAttributeTableHeight = Math.max(120, Math.floor(window.innerHeight * 0.55));

  // Cartographic Legend & Symbology States (Rendered outside the map frame to eliminate glitches)
  const [isLegendOpen, setIsLegendOpen] = useState(() => window.innerWidth >= 1024);
  const [layerColor, setLayerColor] = useState<string>('#E96A17');
  const [layerOpacity, setLayerOpacity] = useState<number>(0.85);
  const [isLayerVisible, setIsLayerVisible] = useState<boolean>(true);
  useEffect(() => {
    const handleViewportResize = () => {
      const maxHeight = Math.max(120, Math.floor(window.innerHeight * 0.55));
      setAttributeTableHeight(height => Math.min(height, maxHeight));
      if (window.innerWidth < 1024) setIsLegendOpen(false);
    };
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, []);

  // Resize Leaflet when the outer legend dock opens/closes
  useEffect(() => {
    const timer = setTimeout(() => {
      mapInstanceRef.current?.invalidateSize();
    }, 120);
    return () => clearTimeout(timer);
  }, [isLegendOpen]);

  // When overlay windows close, ensure map size is immediately restored
  useEffect(() => {
    if (!isOverlayOpen) {
      const timer = setTimeout(() => {
        mapInstanceRef.current?.invalidateSize();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [isOverlayOpen]);

  useEffect(() => {
    const timer = setTimeout(() => {
      mapInstanceRef.current?.invalidateSize();
    }, 80);
    return () => clearTimeout(timer);
  }, [attributeTableHeight]);

  // Handle Swipe dragging
  const handleMapMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDraggingSwipe) return;
    const container = mapContainerRef.current?.parentElement;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const pct = Math.max(5, Math.min(95, Math.round((x / rect.width) * 100)));
    setSwipePosition(pct);
  };

  const handleMouseUp = () => {
    setIsDraggingSwipe(false);
  };

  const handleAttributeTableResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    attributeTableResizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: attributeTableHeight,
    };
    setIsResizingAttributeTable(true);
  };

  const handleAttributeTableResizeMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = attributeTableResizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setAttributeTableHeight(
      Math.round(Math.max(120, Math.min(maxAttributeTableHeight, drag.startHeight + drag.startY - event.clientY)))
    );
  };

  const handleAttributeTableResizeEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (attributeTableResizeRef.current?.pointerId !== event.pointerId) return;
    attributeTableResizeRef.current = null;
    setIsResizingAttributeTable(false);
  };

  const handleAttributeTableResizeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const direction = event.key === 'ArrowUp' ? 1 : -1;
    setAttributeTableHeight(height =>
      Math.max(120, Math.min(maxAttributeTableHeight, height + direction * 16))
    );
  };

  // Africa Continental Geodetic Extent
  const AFRICA_BOUNDS: L.LatLngBoundsLiteral = [
    [-35.5, -18.0], // Cape Agulhas / South Atlantic
    [37.5, 52.0],   // Mediterranean / Horn of Africa
  ];
  const AFRICA_CENTER: [number, number] = [3.5, 20.0];

  // Cache WGS84 reprojections by source GeoJSON reference & CRS code to avoid recomputing on layer toggles
  const wgs84CacheRef = useRef<WeakMap<object, Map<string, { geojson: any; warnings: string[] }>>>(new WeakMap());
  const canvasRendererRef = useRef<L.Canvas | null>(null);

  const getCachedWgs84 = (geojson: any, sourceCRS: string) => {
    if (sourceCRS === 'EPSG:4326' || !geojson || typeof geojson !== 'object') {
      return { geojson, warnings: [] as string[] };
    }
    let byCrs = wgs84CacheRef.current.get(geojson);
    if (!byCrs) {
      byCrs = new Map();
      wgs84CacheRef.current.set(geojson, byCrs);
    }
    const cached = byCrs.get(sourceCRS);
    if (cached) return cached;
    const computed = reprojectGeoJSON(geojson, sourceCRS, 'EPSG:4326');
    byCrs.set(sourceCRS, computed);
    return computed;
  };

  // Initialize Map with Africa Continental View
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const canvasRenderer = L.canvas({ padding: 0.5, tolerance: 5 });
      canvasRendererRef.current = canvasRenderer;

      const map = L.map(mapContainerRef.current, {
        center: AFRICA_CENTER,
        zoom: 3.5,
        zoomControl: false,
        preferCanvas: true,
        renderer: canvasRenderer,
      });
      map.on('mousemove', (event: L.LeafletMouseEvent) => {
        if (cursorCoordinatesRef.current) {
          cursorCoordinatesRef.current.textContent =
            `${event.latlng.lat.toFixed(6)}, ${event.latlng.lng.toFixed(6)}`;
        }
      });
      map.on('mouseout', () => {
        if (cursorCoordinatesRef.current) cursorCoordinatesRef.current.textContent = '--, --';
      });

      // Frame the entire African continent initially
      map.fitBounds(AFRICA_BOUNDS, { padding: [20, 20] });

      L.control.zoom({ position: 'bottomright' }).addTo(map);
      mapInstanceRef.current = map;
    }

    return () => {
      // Keep instance intact across renders
    };
  }, []);

  // Update Basemap Tiles
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    if (basemap === 'dark') {
      tileLayerRef.current = L.tileLayer(
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          attribution: '&copy; OpenStreetMap contributors',
          className: 'dark-tiles',
          maxZoom: 19,
        }
      ).addTo(map);
    } else if (basemap === 'osm') {
      tileLayerRef.current = L.tileLayer(
        'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19,
        }
      ).addTo(map);
    } else if (basemap === 'satellite') {
      tileLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri, Maxar',
          maxZoom: 19,
        }
      ).addTo(map);
    } else if (basemap === 'offline_grid') {
      const canvasTiles: any = L.gridLayer();
      canvasTiles.createTile = function (coords: any) {
        const tile = document.createElement('canvas');
        tile.width = 256;
        tile.height = 256;
        const ctx = tile.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#0D1513';
          ctx.fillRect(0, 0, 256, 256);
          ctx.strokeStyle = '#1B2A27';
          ctx.lineWidth = 1;
          ctx.strokeRect(0, 0, 256, 256);
          ctx.strokeStyle = '#15201E';
          ctx.beginPath();
          ctx.moveTo(128, 0); ctx.lineTo(128, 256);
          ctx.moveTo(0, 128); ctx.lineTo(256, 128);
          ctx.stroke();
          ctx.fillStyle = '#E96A17';
          ctx.font = '10px JetBrains Mono, monospace';
          ctx.fillText(`Z${coords.z} [${coords.x}, ${coords.y}]`, 8, 18);
        }
        return tile;
      };
      tileLayerRef.current = canvasTiles;
      tileLayerRef.current?.addTo(map);
    }
  }, [basemap]);

  // Render Multi-Layer Dataset GeoJSON on Map with customizable symbology & visibility
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    setMapProjectionError(null);
    setMapProjectionWarning(null);

    // 1. Remove any layers that are no longer in visibleLayerIds or have been deleted
    const currentDatasetIds = new Set(datasets.map(d => d.id));
    multiGeojsonLayersRef.current.forEach((layer, id) => {
      if (!visibleLayerIds.has(id) || !currentDatasetIds.has(id)) {
        map.removeLayer(layer);
        multiGeojsonLayersRef.current.delete(id);
        multiGeojsonSourceRefs.current.delete(id);
      }
    });

    // 2. Add or update layers for each visible dataset
    datasets.forEach((d, idx) => {
      if (!visibleLayerIds.has(d.id) || !d.geojson) return;
      const existingLayer = multiGeojsonLayersRef.current.get(d.id);
      if (d.isNonSpatial) {
        if (existingLayer) map.removeLayer(existingLayer);
        multiGeojsonLayersRef.current.delete(d.id);
        multiGeojsonSourceRefs.current.delete(d.id);
        return;
      }
      if (!d.detectedCRS) {
        if (existingLayer) map.removeLayer(existingLayer);
        multiGeojsonLayersRef.current.delete(d.id);
        multiGeojsonSourceRefs.current.delete(d.id);
        if (d.id === dataset?.id) {
          setMapProjectionError(
            `${d.name} has no assigned CRS. Calibrate or assign its CRS in the Workspace before mapping.`
          );
        }
        return;
      }

      const style = layerStyles[d.id] || {
        color: LAYER_PALETTE[idx % LAYER_PALETTE.length].hex,
        opacity: 0.85,
      };

      const existingSource = multiGeojsonSourceRefs.current.get(d.id);
      if (
        existingLayer &&
        existingSource &&
        existingSource.geojson === d.geojson &&
        existingSource.crsCode === d.detectedCRS.code
      ) {
        const isActive = d.id === dataset?.id;
        if ('eachLayer' in existingLayer) {
          existingLayer.setStyle((feature: any) => {
            const isPoint = feature?.geometry?.type?.includes('Point');
            return {
              color: style.color,
              weight: isActive ? 2.5 : 1.5,
              opacity: style.opacity,
              fillColor: style.color,
              fillOpacity: style.opacity * (isPoint ? 0.9 : 0.35),
            };
          });
        } else {
          existingLayer.setStyle({
            color: style.color,
            opacity: style.opacity,
          });
        }
        return;
      }
      if (existingLayer) map.removeLayer(existingLayer);
      multiGeojsonLayersRef.current.delete(d.id);
      multiGeojsonSourceRefs.current.delete(d.id);

      // Create new Canvas-backed Leaflet GeoJSON layer (or direct Canvas2D layer for massive Point datasets)
      try {
        const sourceCRS = d.detectedCRS.code;
        if (!getCRSByCode(sourceCRS)) {
          throw new Error(`Source CRS ${sourceCRS} is not available in the projection registry.`);
        }

        const reprojection = getCachedWgs84(d.geojson, sourceCRS);
        const coordinateError = reprojection.warnings.find(warning =>
          warning.startsWith('Coordinate transform error:')
        );
        if (coordinateError) throw new Error(coordinateError);
        if (d.id === dataset?.id && reprojection.warnings.length > 0) {
          setMapProjectionWarning(reprojection.warnings[0]);
        }

        const rawFeatures = reprojection.geojson?.features || [];
        const featureCount = rawFeatures.length || d.featureCount || 0;
        const isMassivePointLayer =
          featureCount > 25000 &&
          (d.geometryType === 'Point' || rawFeatures[0]?.geometry?.type === 'Point');

        let newLayer: L.GeoJSON | FastCanvasPointLayerInstance;
        if (isMassivePointLayer) {
          newLayer = createFastCanvasPointLayer(
            rawFeatures,
            {
              color: style.color,
              opacity: style.opacity,
              radius: featureCount > 100000 ? 2 : 3,
            },
            (clickedFeature, featureIndex) => {
              const sourceFeature = d.geojson?.features?.[featureIndex] || clickedFeature;
              selectFeature(d, sourceFeature, featureIndex, { fromMap: true, zoom: false });
            }
          );
        } else {
          const isDense = featureCount > 10000;
          const renderer = canvasRendererRef.current || undefined;

          newLayer = L.geoJSON(reprojection.geojson, {
            style: () => ({
              renderer,
              color: style.color,
              weight: d.id === dataset?.id ? (isDense ? 1.5 : 2.5) : (isDense ? 1 : 1.5),
              opacity: style.opacity,
              fillColor: style.color,
              fillOpacity: style.opacity * 0.35,
            }),
            pointToLayer: (_feature, latlng) => {
              return L.circleMarker(latlng, {
                renderer,
                radius: d.id === dataset?.id ? (isDense ? 4 : 7) : (isDense ? 3 : 5),
                fillColor: style.color,
                color: '#141F1D',
                weight: isDense ? 0.75 : 2,
                opacity: style.opacity,
                fillOpacity: style.opacity * 0.9,
              });
            },
          });

          // Delegate clicks at the layer level instead of allocating one closure per feature
          newLayer.on('click', (event: L.LeafletMouseEvent) => {
            const clickedFeature = (event.layer as any)?.feature;
            if (clickedFeature) {
              const idx = rawFeatures.indexOf(clickedFeature);
              const safeIdx = idx >= 0 ? idx : 0;
              const sourceFeature = d.geojson?.features?.[safeIdx] || clickedFeature;
              selectFeature(d, sourceFeature, safeIdx, { fromMap: true, zoom: false });
            }
          });
        }

        newLayer.addTo(map);

        multiGeojsonLayersRef.current.set(d.id, newLayer);
        multiGeojsonSourceRefs.current.set(d.id, {
          geojson: d.geojson,
          crsCode: d.detectedCRS.code,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Layer render error for ${d.name}:`, err);
        if (d.id === dataset?.id) {
          setMapProjectionError(message);
        }
      }
    });
  }, [datasets, visibleLayerIds, layerStyles, dataset?.id]);

  // Helper to update per-layer point label settings
  const updateLayerLabels = (
    layerId: string,
    patch: Partial<{ enabled: boolean; field1: string; field2: string }>,
  ) => {
    setLayerLabels(prev => {
      const existing = prev[layerId] || { enabled: false, field1: '', field2: '' };
      return {
        ...prev,
        [layerId]: { ...existing, ...patch },
      };
    });
  };

  const getDefaultLabelField = (target: SpatialDataset | null): string => {
    if (!target?.fields?.length) return '';
    const preferred = target.fields.find(f =>
      /nom|name|label|title|titre|code|ref|id/i.test(f.name)
    );
    return preferred ? preferred.name : target.fields[0].name;
  };

  const toggleActiveLayerLabels = () => {
    if (!dataset || dataset.isNonSpatial) return;
    const current = layerLabels[dataset.id];
    const nextEnabled = !current?.enabled;
    const fallbackField = current?.field1 || getDefaultLabelField(dataset);
    updateLayerLabels(dataset.id, {
      enabled: nextEnabled,
      field1: fallbackField,
      field2: current?.field2 || '',
    });
    if (nextEnabled) {
      setIsLegendOpen(true);
      setLegendTab('style');
    }
  };

  // Render Canvas2D point labels (1 or 2 attributes) aligned to WGS84 coordinates
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const activeIds = new Set(datasets.map(d => d.id));
    pointLabelLayersRef.current.forEach((layer, id) => {
      const cfg = layerLabels[id];
      if (!activeIds.has(id) || !visibleLayerIds.has(id) || !cfg?.enabled) {
        map.removeLayer(layer);
        pointLabelLayersRef.current.delete(id);
      }
    });

    const isLight = theme === 'light';
    datasets.forEach(d => {
      const cfg = layerLabels[d.id];
      if (!visibleLayerIds.has(d.id) || !cfg?.enabled || (!cfg.field1 && !cfg.field2)) return;
      if (d.isNonSpatial || !d.geojson || !d.detectedCRS) return;
      if (!getCRSByCode(d.detectedCRS.code)) return;

      try {
        const reprojection = getCachedWgs84(d.geojson, d.detectedCRS.code);
        const wgsFeatures = reprojection.geojson?.features || [];
        const labelConfig = {
          enabled: true,
          field1: cfg.field1,
          field2: cfg.field2,
          isLight,
        };
        const existing = pointLabelLayersRef.current.get(d.id);
        if (existing) {
          existing.update(wgsFeatures, labelConfig);
        } else {
          const labelLayer = createPointLabelLayer(wgsFeatures, labelConfig);
          labelLayer.addTo(map);
          pointLabelLayersRef.current.set(d.id, labelLayer);
        }
      } catch (err) {
        console.error(`Label layer error for ${d.name}:`, err);
      }
    });
  }, [datasets, visibleLayerIds, layerLabels, theme]);

  // Render Processed Output comparison layer
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (outputGeojsonLayerRef.current) {
      map.removeLayer(outputGeojsonLayerRef.current);
      outputGeojsonLayerRef.current = null;
    }
    setOutputProjectionError(null);

    if (showOutputCompare && processedJob?.outputGeojson) {
      try {
        const targetCRS = processedJob.targetCRS;
        if (!getCRSByCode(targetCRS)) {
          throw new Error(`Cannot display comparison output because CRS ${targetCRS} is not available.`);
        }
        const reprojection = getCachedWgs84(processedJob.outputGeojson, targetCRS);
        const coordinateErrors = reprojection.warnings.filter(warning => warning.startsWith('Coordinate transform error:'));
        if (coordinateErrors.length > 0) {
          throw new Error(coordinateErrors[0]);
        }

        const renderer = canvasRendererRef.current || undefined;
        const outLayer = L.geoJSON(reprojection.geojson, {
          style: () => ({
            renderer,
            color: '#DF4517',
            weight: 2,
            dashArray: '5, 5',
            fillColor: '#DF4517',
            fillOpacity: 0.25,
          }),
          pointToLayer: (_feature, latlng) => {
            return L.circleMarker(latlng, {
              renderer,
              radius: 6,
              fillColor: '#DF4517',
              color: '#141F1D',
              weight: 2,
              opacity: 1,
              fillOpacity: 0.9,
            });
          },
        }).addTo(map);

        outputGeojsonLayerRef.current = outLayer;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('Output comparison render error:', err);
        setOutputProjectionError(message);
      }
    }
  }, [showOutputCompare, processedJob]);

  // Reset to Africa view
  const resetToAfrica = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.fitBounds(AFRICA_BOUNDS, { padding: [20, 20], animate: true });
  };

  const fitCurrentBounds = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const groupBounds = L.latLngBounds([]);
    multiGeojsonLayersRef.current.forEach((layer) => {
      const b = layer.getBounds();
      if (b.isValid()) groupBounds.extend(b);
    });
    if (groupBounds.isValid()) {
      map.fitBounds(groupBounds, { padding: [40, 40], animate: true });
    } else if (dataset && multiGeojsonLayersRef.current.has(dataset.id)) {
      const b = multiGeojsonLayersRef.current.get(dataset.id)!.getBounds();
      if (b.isValid()) {
        map.fitBounds(b, { padding: [40, 40], animate: true });
      } else {
        resetToAfrica();
      }
    } else {
      resetToAfrica();
    }
  };

  const fitSingleLayerBounds = (layerId: string) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const layer = multiGeojsonLayersRef.current.get(layerId);
    if (layer) {
      const b = layer.getBounds();
      if (b.isValid()) {
        map.fitBounds(b, { padding: [40, 40], maxZoom: 16, animate: true });
      }
    }
  };

  // Auto-Zoom: Africa first until data is added, then smoothly zooms to data extent
  const lastFittedKeyRef = useRef<string>('');
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (datasets.length === 0) {
      resetToAfrica();
      lastFittedKeyRef.current = '';
      return;
    }

    const currentKey = datasets
      .map(d => `${d.id}:${d.featureCount}:${d.detectedCRS?.code || ''}:${d.bounds?.map(n => (Number.isFinite(n) ? n.toFixed(4) : 'x')).join(',') || ''}`)
      .join('|');
    if (currentKey !== lastFittedKeyRef.current) {
      lastFittedKeyRef.current = currentKey;
      const timer = setTimeout(() => {
        fitCurrentBounds();
      }, 180);
      return () => clearTimeout(timer);
    }
  }, [datasets]);

  // Persistent selected feature highlight & temporary multi-feature highlight refs
  const featureHighlightRef = useRef<L.Layer | null>(null);
  const multiHighlightRef = useRef<L.Layer | null>(null);

  const clearSelectedFeature = () => {
    setSelectedFeature(null);
    pendingScrollRowRef.current = null;
    const map = mapInstanceRef.current;
    if (map && featureHighlightRef.current) {
      map.removeLayer(featureHighlightRef.current);
      featureHighlightRef.current = null;
    }
  };

  // Sync persistent emerald highlight layer with selectedFeature state
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (featureHighlightRef.current) {
      map.removeLayer(featureHighlightRef.current);
      featureHighlightRef.current = null;
    }

    if (!selectedFeature) return;
    const targetDataset = datasets.find(d => d.id === selectedFeature.datasetId);
    if (!targetDataset || targetDataset.isNonSpatial) return;
    const sourceFeatures =
      targetDataset.geojson?.features ||
      (targetDataset.geojson?.type === 'Feature' ? [targetDataset.geojson] : []);
    const feature = sourceFeatures[selectedFeature.featureIndex];
    if (!feature?.geometry) return;

    try {
      const sourceCRS = targetDataset.detectedCRS?.code || 'EPSG:4326';
      let geo = feature;
      if (sourceCRS !== 'EPSG:4326' && getCRSByCode(sourceCRS)) {
        const rep = reprojectGeoJSON(
          { type: 'FeatureCollection', features: [feature] },
          sourceCRS,
          'EPSG:4326',
        );
        if (rep.geojson.features && rep.geojson.features[0]) {
          geo = rep.geojson.features[0];
        }
      }

      const highlightLayer = L.geoJSON(geo, {
        interactive: false,
        style: {
          color: '#3ecf8e',
          weight: 4.5,
          opacity: 1,
          fillColor: '#3ecf8e',
          fillOpacity: 0.35,
        },
        pointToLayer: (_f, latlng) =>
          L.layerGroup([
            L.circleMarker(latlng, {
              interactive: false,
              radius: 14,
              fillColor: '#3ecf8e',
              color: '#3ecf8e',
              weight: 2,
              opacity: 0.85,
              fillOpacity: 0.22,
            }),
            L.circleMarker(latlng, {
              interactive: false,
              radius: 7,
              fillColor: '#3ecf8e',
              color: theme === 'light' ? '#171717' : '#ffffff',
              weight: 2.5,
              opacity: 1,
              fillOpacity: 1,
            }),
          ]) as unknown as L.Layer,
      }).addTo(map);

      featureHighlightRef.current = highlightLayer;
    } catch (err) {
      console.error('Failed to highlight selected feature:', err);
    }
  }, [selectedFeature, datasets, theme]);

  // Select a feature consistently across map, attribute table, and editor
  const selectFeature = (
    targetDataset: SpatialDataset,
    feature: any,
    featureIndex: number,
    options?: { fromMap?: boolean; zoom?: boolean },
  ) => {
    if (!feature) return;
    if (targetDataset.id !== dataset?.id) {
      onSelectDataset(targetDataset);
    }
    setSelectedFeature({
      datasetId: targetDataset.id,
      featureIndex,
      properties: feature.properties || {},
    });

    if (options?.fromMap) {
      setActiveBottomTab('attributes');
      pendingScrollRowRef.current = { datasetId: targetDataset.id, featureIndex };
    }

    if (options?.zoom && !targetDataset.isNonSpatial) {
      const map = mapInstanceRef.current;
      if (!map) return;
      try {
        const sourceCRS = targetDataset.detectedCRS?.code || 'EPSG:4326';
        let geo = feature;
        if (sourceCRS !== 'EPSG:4326' && getCRSByCode(sourceCRS)) {
          const rep = reprojectGeoJSON(
            { type: 'FeatureCollection', features: [feature] },
            sourceCRS,
            'EPSG:4326',
          );
          if (rep.geojson.features && rep.geojson.features[0]) {
            geo = rep.geojson.features[0];
          }
        }
        const tempBounds = L.geoJSON(geo).getBounds();
        if (tempBounds.isValid()) {
          const isPoint = geo.geometry?.type === 'Point' || geo.geometry?.type === 'MultiPoint';
          if (isPoint) {
            map.setView(tempBounds.getCenter(), Math.max(map.getZoom(), 15), { animate: true });
          } else {
            map.fitBounds(tempBounds, { padding: [60, 60], maxZoom: 17, animate: true });
          }
        }
      } catch (err) {
        console.error('Failed to zoom to feature:', err);
      }
    }
  };

  // Zoom to specific feature clicked in attribute table (no white popup)
  const zoomToFeature = (feature: any, rowIdx: number) => {
    if (!dataset || !feature) return;
    selectFeature(dataset, feature, rowIdx, { fromMap: false, zoom: true });
  };

  const features = dataset?.geojson?.features || (dataset?.geojson?.type === 'Feature' ? [dataset.geojson] : []);

  // Reset row selection & query when active dataset switches
  useEffect(() => {
    setSelectedRowIndices(new Set());
    setShowSelectedOnly(false);
    setTablePage(0);
    setQueryConfig(createDefaultTableQueryConfig());
    setSelectedFeature(prev => (prev && prev.datasetId === dataset?.id ? prev : null));
    if (dataset?.isNonSpatial) {
      setExportFormat('csv');
    }
  }, [dataset?.id]);

  // Keep exportScope automatically synced with selection state
  useEffect(() => {
    if (selectedRowIndices.size > 0) {
      setExportScope('selected');
    } else {
      setExportScope('filtered');
    }
  }, [selectedRowIndices.size]);

  const baseQueriedRowIndices = React.useMemo(() => {
    return queryAndSortFeatureIndices(features, dataset?.fields || [], queryConfig);
  }, [features, dataset?.fields, queryConfig]);

  const queriedRowIndices = React.useMemo(() => {
    if (!showSelectedOnly) return baseQueriedRowIndices;
    return baseQueriedRowIndices.filter(idx => selectedRowIndices.has(idx));
  }, [baseQueriedRowIndices, showSelectedOnly, selectedRowIndices]);

  const totalTablePages = Math.max(1, Math.ceil(queriedRowIndices.length / tablePageSize));
  const safeTablePage = Math.min(tablePage, totalTablePages - 1);
  const pageRowIndices = queriedRowIndices.slice(
    safeTablePage * tablePageSize,
    safeTablePage * tablePageSize + tablePageSize
  );

  // When a feature is clicked on the map, jump to its page and scroll its row into view
  useEffect(() => {
    const pending = pendingScrollRowRef.current;
    if (!pending || !dataset || pending.datasetId !== dataset.id) return;

    const pos = queriedRowIndices.indexOf(pending.featureIndex);
    if (pos === -1) {
      // Ensure the clicked feature is not hidden by an active filter
      if (showSelectedOnly) {
        setShowSelectedOnly(false);
        return;
      }
      if (queryConfig.globalSearch || queryConfig.rules.length > 0) {
        setQueryConfig(createDefaultTableQueryConfig());
        return;
      }
      pendingScrollRowRef.current = null;
      return;
    }

    const targetPage = Math.floor(pos / tablePageSize);
    if (tablePage !== targetPage) {
      setTablePage(targetPage);
      return;
    }

    if (activeBottomTab !== 'attributes') {
      setActiveBottomTab('attributes');
      return;
    }

    const timer = window.setTimeout(() => {
      const rowEl = document.getElementById(`map-attr-row-${pending.featureIndex}`);
      if (rowEl) {
        rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      pendingScrollRowRef.current = null;
    }, 60);

    return () => window.clearTimeout(timer);
  }, [selectedFeature, dataset?.id, queriedRowIndices, tablePage, activeBottomTab, showSelectedOnly, queryConfig]);

  const toggleRowSelection = (originalIdx: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedRowIndices(prev => {
      const next = new Set(prev);
      if (next.has(originalIdx)) {
        next.delete(originalIdx);
      } else {
        next.add(originalIdx);
      }
      return next;
    });
  };

  const selectAllFilteredRows = () => {
    setSelectedRowIndices(prev => {
      const next = new Set(prev);
      queriedRowIndices.forEach(idx => next.add(idx));
      return next;
    });
  };

  const invertFilteredSelection = () => {
    setSelectedRowIndices(prev => {
      const next = new Set(prev);
      for (const idx of queriedRowIndices) {
        if (next.has(idx)) next.delete(idx);
        else next.add(idx);
      }
      return next;
    });
  };

  const clearRowSelection = () => {
    setSelectedRowIndices(new Set());
    setShowSelectedOnly(false);
  };

  const toggleSortField = (fieldName: string) => {
    setQueryConfig(prev => {
      if (prev.sortField !== fieldName) {
        return { ...prev, sortField: fieldName, sortDirection: 'asc' };
      }
      if (prev.sortDirection === 'asc') {
        return { ...prev, sortField: fieldName, sortDirection: 'desc' };
      }
      return { ...prev, sortField: null, sortDirection: 'asc' };
    });
  };

  const addFilterRule = () => {
    const defaultField = dataset?.fields?.[0]?.name || '__any__';
    setQueryConfig(prev => ({
      ...prev,
      rules: [
        ...prev.rules,
        {
          id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          field: defaultField,
          operator: 'contains',
          value: '',
        },
      ],
    }));
    setActiveBottomTab('query');
  };

  const updateFilterRule = (id: string, patch: Partial<{ field: string; operator: FilterOperator; value: string }>) => {
    setQueryConfig(prev => ({
      ...prev,
      rules: prev.rules.map(r => (r.id === id ? { ...r, ...patch } : r)),
    }));
    setTablePage(0);
  };

  const removeFilterRule = (id: string) => {
    setQueryConfig(prev => ({
      ...prev,
      rules: prev.rules.filter(r => r.id !== id),
    }));
    setTablePage(0);
  };

  const zoomToSelectedFeatures = () => {
    const map = mapInstanceRef.current;
    if (!map || !dataset || dataset.isNonSpatial) return;

    const targetIndices = selectedRowIndices.size > 0
      ? Array.from(selectedRowIndices)
      : queriedRowIndices;
    const highlightLimit = 500;
    const highlightFeats = targetIndices.slice(0, highlightLimit).map(i => features[i]).filter(Boolean);
    if (highlightFeats.length === 0) return;

    try {
      const sourceCRS = dataset.detectedCRS?.code || 'EPSG:4326';
      let collection: any = { type: 'FeatureCollection', features: highlightFeats };
      if (sourceCRS !== 'EPSG:4326' && getCRSByCode(sourceCRS)) {
        collection = reprojectGeoJSON(collection, sourceCRS, 'EPSG:4326').geojson;
      }

      if (multiHighlightRef.current) {
        map.removeLayer(multiHighlightRef.current);
        multiHighlightRef.current = null;
      }

      const renderer = canvasRendererRef.current || undefined;
      const tempLayer = L.geoJSON(collection, {
        style: {
          renderer,
          color: '#F59E0B',
          weight: 3.5,
          fillColor: '#F59E0B',
          fillOpacity: 0.45,
        },
        pointToLayer: (_f, latlng) =>
          L.circleMarker(latlng, {
            renderer,
            radius: 8,
            fillColor: '#F59E0B',
            color: '#FFFFFF',
            weight: 2,
            fillOpacity: 0.9,
          }),
      }).addTo(map);

      multiHighlightRef.current = tempLayer;
      setTimeout(() => {
        if (multiHighlightRef.current === tempLayer) {
          map.removeLayer(tempLayer);
          multiHighlightRef.current = null;
        }
      }, 4500);

      const bounds = tempLayer.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16, animate: true });
      }
    } catch (err) {
      console.error('Failed to zoom to selected features:', err);
    }
  };

  const handleExportRecords = async () => {
    if (!dataset) return;
    setIsExportingSubset(true);
    try {
      let targetIndices: number[];
      let suffix = 'all';
      if (exportScope === 'selected' && selectedRowIndices.size > 0) {
        targetIndices = queriedRowIndices.filter(idx => selectedRowIndices.has(idx));
        if (targetIndices.length === 0) {
          targetIndices = Array.from(selectedRowIndices);
        }
        suffix = `selected_${targetIndices.length}`;
      } else if (exportScope === 'filtered') {
        targetIndices = queriedRowIndices;
        suffix = `filtered_${targetIndices.length}`;
      } else {
        targetIndices = features.map((_: any, i: number) => i);
        suffix = `all_${targetIndices.length}`;
      }

      const subset = targetIndices.map(idx => features[idx]).filter(Boolean);
      await exportFeatureSubset(dataset, subset, exportFormat, suffix);
    } catch (err) {
      console.error('Failed to export records:', err);
    } finally {
      setIsExportingSubset(false);
    }
  };

  return (
    <div className={`flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden transition-colors ${
      theme === 'light' ? 'bg-[#F7FAF5] text-stone-900' : 'bg-[#0D1413] text-[#EAEEE8]'
    }`}>
      {/* Top Map Control Bar */}
      <div className={`min-h-12 border-b px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs flex-shrink-0 transition-colors ${
        theme === 'light' ? 'border-[#D4DFD3] bg-[#F7FAF5]' : 'border-stone-800 bg-[#101917]'
      }`}>
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {/* Toggle Legend Sidebar Outside Map Frame */}
          <button
            onClick={() => setIsLegendOpen(!isLegendOpen)}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border text-xs transition-colors ${
              isLegendOpen
                ? (theme === 'light'
                    ? 'bg-amber-100/80 border-amber-400 text-amber-900 font-bold shadow-xs'
                    : 'bg-amber-950/80 border-amber-500/80 text-amber-300 font-semibold shadow-sm')
                : (theme === 'light'
                    ? 'bg-white border-[#C2D2C2] text-stone-700 hover:bg-[#E9EEE7]'
                    : 'bg-stone-850 border-stone-700 text-stone-300 hover:bg-stone-800')
            }`}
            title="Toggle Cartographic Legend Sidebar (Outside Map Frame)"
          >
            {isLegendOpen ? <PanelLeftClose className="w-3.5 h-3.5 text-amber-500" /> : <PanelLeftOpen className="w-3.5 h-3.5 text-stone-400" />}
            <span>{isLegendOpen ? t.map.hideLegend : t.map.showLegend}</span>
          </button>

          {/* Active Layer Info Badge */}
          {dataset && (
            <div className={`flex items-center space-x-2 text-xs ${
              theme === 'light' ? 'text-stone-700' : 'text-stone-300'
            }`}>
              <Layers className="w-3.5 h-3.5 text-amber-500" />
              <span className="font-semibold truncate max-w-[200px]" title={dataset.name}>
                {dataset.name}
              </span>
              <span className={`px-2 py-0.5 rounded-md border font-mono text-[10px] ${
                theme === 'light'
                  ? 'bg-amber-100 text-amber-900 border-amber-300 font-semibold'
                  : 'bg-amber-950/80 text-amber-300 border-amber-700/50'
              }`}>
                {dataset.detectedCRS?.code || (dataset.isNonSpatial ? 'Non-spatial' : 'CRS required')}
              </span>
              <span className="font-mono text-stone-400 hidden sm:inline">
                {dataset.featureCount} {t.common.features}
              </span>
            </div>
          )}

          {/* Multi-layer Active Status Badge */}
          {datasets.length > 1 && (
            <div className={`hidden md:flex items-center space-x-1.5 px-2.5 py-1 rounded-lg border font-mono text-[11px] ${
              theme === 'light'
                ? 'bg-white border-[#D4DFD3] text-stone-700'
                : 'bg-[#15211F] border-stone-800 text-stone-300'
            }`}>
              <span>
                <strong className={theme === 'light' ? 'text-amber-700' : 'text-amber-400'}>{visibleLayerIds.size}</strong>/{datasets.length} visible
              </span>
            </div>
          )}
        </div>

        {/* Map View & Analytical Controls */}
        <div className="flex flex-wrap items-center justify-end gap-2">

          {/* Point Labels Toggle */}
          {dataset && !dataset.isNonSpatial && dataset.fields.length > 0 && (
            <button
              type="button"
              onClick={toggleActiveLayerLabels}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg transition-colors border text-xs ${
                layerLabels[dataset.id]?.enabled
                  ? theme === 'light'
                    ? 'bg-[#eefbf5] border-[#3ecf8e] text-[#146c4d] font-semibold'
                    : 'bg-[#3ecf8e]/15 border-[#3ecf8e]/70 text-[#3ecf8e] font-semibold'
                  : theme === 'light'
                    ? 'bg-white hover:bg-[#fafafa] text-[#171717] border-[#dfdfdf]'
                    : 'bg-[#1c1c1c] hover:bg-[#2a2a2a] text-[#d4d4d4] border-[#363636]'
              }`}
              title={isFr ? 'Afficher ou masquer les étiquettes de points' : 'Toggle point labels'}
            >
              <Tag className={`w-3.5 h-3.5 ${layerLabels[dataset.id]?.enabled ? 'text-[#24b47e]' : 'text-[#707070]'}`} />
              <span className="hidden sm:inline">{isFr ? 'Étiquettes' : 'Labels'}</span>
            </button>
          )}

          {/* Zoom to extent */}
          <button
            onClick={fitCurrentBounds}
            className={`flex items-center space-x-1 px-3 py-1.5 rounded-lg transition-colors border text-xs ${
              theme === 'light'
                ? 'bg-white hover:bg-stone-100 text-stone-800 border-[#C2D2C2]'
                : 'bg-stone-850 hover:bg-stone-800 text-stone-200 border-stone-700'
            }`}
            title="Zoom to layer extent"
          >
            <Maximize2 className="w-3.5 h-3.5 text-amber-500" />
            <span className="hidden sm:inline">{t.map.extentBtn}</span>
          </button>

          {/* Compare toggle if output exists */}
          {processedJob?.outputGeojson && (
            <button
              onClick={() => {
                const next = !isSwipeMode;
                setIsSwipeMode(next);
                if (next) setShowOutputCompare(true);
              }}
              className={`flex items-center space-x-1 px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                isSwipeMode
                  ? 'bg-amber-500 text-stone-950 font-bold border-amber-400 shadow-md'
                  : (theme === 'light'
                      ? 'bg-white border-[#C2D2C2] text-amber-800 hover:bg-stone-100'
                      : 'bg-stone-850 border-stone-700 text-amber-300 hover:bg-stone-800')
              }`}
              title="Interactive side-by-side swipe comparison curtain"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>{isSwipeMode ? t.map.swipeOn : t.map.swipeBtn}</span>
            </button>
          )}

          {/* Basemap Switcher Dropdown List */}
          <div className="flex items-center space-x-1.5">
            <Globe className={`w-3.5 h-3.5 ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`} />
            <select
              value={basemap}
              onChange={(e) => setBasemap(e.target.value as any)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium border focus:border-amber-500 focus:outline-none cursor-pointer transition-colors ${
                theme === 'light'
                  ? 'bg-white border-[#C2D2C2] text-stone-900 hover:border-amber-600'
                  : 'bg-[#101817] border-stone-700 text-stone-100 hover:border-amber-500'
              }`}
              title="Sélectionner le fond cartographique"
            >
              <option value="dark">{t.map.basemapDark}</option>
              <option value="osm">{t.map.basemapOsm}</option>
              <option value="satellite">{t.map.basemapSatellite}</option>
              <option value="offline_grid">{t.map.basemapGrid}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Workspace Body: Legend Sidebar OUTSIDE Map Frame + Map Canvas Area */}
      <div className="relative flex-1 flex min-h-0 overflow-hidden">
        
        {/* DEDICATED CARTOGRAPHIC MULTI-LAYER & LEGEND SIDEBAR (Outside map frame to eliminate Leaflet resize glitches) */}
        {isLegendOpen && (
          <aside className={`absolute inset-y-0 left-0 z-30 w-72 max-w-[85vw] flex-shrink-0 border-r flex flex-col h-full shadow-xl overflow-y-auto transition-colors lg:relative lg:inset-auto lg:z-10 lg:max-w-none lg:w-80 xl:w-88 ${
            theme === 'light'
              ? 'border-[#D4DFD3] bg-[#F7FAF5] text-stone-900'
              : 'border-stone-800 bg-[#0E1715] text-[#EAEEE8]'
          }`}>
            {/* Sidebar Header */}
            <div className={`p-3.5 border-b flex items-center justify-between transition-colors ${
              theme === 'light' ? 'border-[#D4DFD3] bg-[#E9EEE7]' : 'border-stone-800 bg-[#0C1412]'
            }`}>
              <div className="flex items-center space-x-2">
                <Layers className="w-4 h-4 text-amber-500" />
                <h3 className={`font-display font-bold text-xs tracking-wide ${
                  theme === 'light' ? 'text-stone-900' : 'text-stone-100'
                }`}>
                  Multi-Layer GIS Studio
                </h3>
                <span className={`px-2 py-0.5 rounded-full border text-[10px] font-mono font-semibold ${
                  theme === 'light'
                    ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : 'bg-amber-950/80 text-amber-300 border-amber-700/50'
                }`}>
                  {visibleLayerIds.size}/{datasets.length}
                </span>
              </div>
              <button
                onClick={() => setIsLegendOpen(false)}
                className={`p-1 rounded-lg transition-colors ${
                  theme === 'light'
                    ? 'text-stone-500 hover:text-stone-900 hover:bg-stone-200'
                    : 'text-stone-400 hover:text-stone-200 hover:bg-stone-800'
                }`}
                title={t.map.hideLegend}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Sidebar Navigation Tabs: All Layers vs Active Symbology */}
            <div className={`flex border-b text-xs font-mono transition-colors ${
              theme === 'light' ? 'border-[#D4DFD3] bg-[#E9EEE7]' : 'border-stone-800 bg-[#0C1412]'
            }`}>
              <button
                onClick={() => setLegendTab('layers')}
                className={`flex-1 py-2 px-3 flex items-center justify-center space-x-1.5 transition-colors border-b-2 ${
                  legendTab === 'layers'
                    ? (theme === 'light'
                        ? 'border-amber-600 text-amber-800 font-bold bg-white'
                        : 'border-amber-500 text-amber-300 font-bold bg-[#131D1B]')
                    : (theme === 'light'
                        ? 'border-transparent text-stone-600 hover:text-stone-950'
                        : 'border-transparent text-stone-400 hover:text-stone-200')
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-amber-500" />
                <span>Layers ({datasets.length})</span>
              </button>
              <button
                onClick={() => setLegendTab('style')}
                className={`flex-1 py-2 px-3 flex items-center justify-center space-x-1.5 transition-colors border-b-2 ${
                  legendTab === 'style'
                    ? (theme === 'light'
                        ? 'border-amber-600 text-amber-800 font-bold bg-white'
                        : 'border-amber-500 text-amber-300 font-bold bg-[#131D1B]')
                    : (theme === 'light'
                        ? 'border-transparent text-stone-600 hover:text-stone-950'
                        : 'border-transparent text-stone-400 hover:text-stone-200')
                }`}
              >
                <Palette className="w-3.5 h-3.5 text-amber-500" />
                <span>Symbology</span>
              </button>
            </div>

            {/* Tab 1: Multi-Layer Manager & Stack */}
            {legendTab === 'layers' && (
              <div className="p-3.5 space-y-4 text-xs font-sans">
                {/* Mass Control Toolbar */}
                <div className={`flex items-center justify-between gap-1.5 text-[11px] font-mono pb-2 border-b ${
                  theme === 'light' ? 'border-stone-200' : 'border-stone-800'
                }`}>
                  <div className="flex items-center space-x-1.5">
                    <button
                      onClick={showAllLayers}
                      className={`px-2 py-1 rounded-md border transition-colors ${
                        theme === 'light'
                          ? 'bg-white hover:bg-stone-100 text-stone-800 border-stone-300'
                          : 'bg-[#182523] hover:bg-[#1F302D] text-amber-300 border-stone-700/80'
                      }`}
                      title="Make all layers visible simultaneously"
                    >
                      Show All
                    </button>
                    <button
                      onClick={hideAllLayers}
                      className={`px-2 py-1 rounded-md border transition-colors ${
                        theme === 'light'
                          ? 'bg-white hover:bg-stone-100 text-stone-600 border-stone-300'
                          : 'bg-[#182523] hover:bg-[#1F302D] text-stone-400 hover:text-stone-200 border-stone-700/80'
                      }`}
                      title="Hide all layers"
                    >
                      Hide All
                    </button>
                  </div>

                  <button
                    onClick={fitCurrentBounds}
                    className={`flex items-center space-x-1 px-2.5 py-1 rounded-md border transition-colors ${
                      theme === 'light'
                        ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-300 font-semibold'
                        : 'bg-amber-950/70 hover:bg-amber-900/70 text-amber-300 border-amber-600/60'
                    }`}
                    title="Fit view to combined extent of all visible layers"
                  >
                    <Maximize2 className="w-3 h-3 text-amber-500" />
                    <span>Fit Extent</span>
                  </button>
                </div>

                {/* Layer Items Stack */}
                <div className="space-y-2.5">
                  {datasets.length === 0 ? (
                    <div className="p-6 text-center text-stone-500 space-y-2">
                      <Layers className="w-8 h-8 mx-auto text-stone-400" />
                      <p className="text-xs font-medium">No layers loaded in workspace</p>
                      <p className="text-[10px]">Import GIS datasets in the Workspace tab to visualize them on the canvas.</p>
                    </div>
                  ) : (
                    datasets.map((d, idx) => {
                      const isVis = visibleLayerIds.has(d.id);
                      const isSelected = dataset?.id === d.id;
                      const style = layerStyles[d.id] || {
                        color: LAYER_PALETTE[idx % LAYER_PALETTE.length].hex,
                        opacity: 0.85,
                      };
                      const isPickerOpen = colorPickerLayerId === d.id;

                      return (
                        <div
                          key={d.id}
                          className={`p-3 rounded-2xl border transition-all ${
                            isSelected
                              ? (theme === 'light'
                                  ? 'bg-amber-50/80 border-amber-400 shadow-xs ring-1 ring-amber-400/40 text-stone-900'
                                  : 'bg-[#15221F] border-amber-600/70 shadow-sm ring-1 ring-amber-500/30 text-[#F4F8F2]')
                              : (theme === 'light'
                                  ? 'bg-white border-[#D4DFD3] hover:border-amber-300 text-stone-800'
                                  : 'bg-[#101917] border-stone-800/90 hover:border-stone-700 text-stone-300')
                          }`}
                        >
                          {/* Row 1: Checkbox, Swatch, Name & Actions */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                              {/* Visibility Toggle Checkbox */}
                              <button
                                type="button"
                                onClick={() => toggleLayerVisibility(d.id)}
                                className="text-amber-500 hover:text-amber-600 shrink-0"
                                title={isVis ? 'Hide layer on map' : 'Show layer on map'}
                              >
                                {isVis ? (
                                  <CheckSquare className="w-4 h-4 text-amber-500" />
                                ) : (
                                  <Square className={`w-4 h-4 ${theme === 'light' ? 'text-stone-400' : 'text-stone-600'}`} />
                                )}
                              </button>

                              {/* Interactive Color Swatch */}
                              <button
                                type="button"
                                onClick={() => setColorPickerLayerId(isPickerOpen ? null : d.id)}
                                style={{ backgroundColor: style.color }}
                                className="w-4 h-4 rounded-full border border-white/70 shadow-sm shrink-0 transition-transform hover:scale-125 cursor-pointer"
                                title="Click to pick a color for this layer"
                              />

                              {/* Layer Name & Feature Count */}
                              <div 
                                onClick={() => onSelectDataset(d)}
                                className="min-w-0 flex-1 cursor-pointer"
                                title="Click to inspect this layer"
                              >
                                <span className={`font-display font-bold text-xs truncate block ${
                                  isSelected
                                    ? (theme === 'light' ? 'text-amber-900' : 'text-amber-200')
                                    : (theme === 'light' ? 'text-stone-900 hover:text-amber-800' : 'text-stone-200 hover:text-white')
                                }`}>
                                  {d.name}
                                </span>
                                <span className={`text-[10px] font-mono block ${
                                  theme === 'light' ? 'text-stone-500' : 'text-stone-400'
                                }`}>
                                  {d.format.toUpperCase()} · {d.geometryType} · {d.featureCount} feats
                                </span>
                              </div>
                            </div>

                            {/* Right Actions: Zoom to layer & Inspect */}
                            <div className="flex items-center space-x-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => fitSingleLayerBounds(d.id)}
                                className={`p-1 rounded-md transition-colors ${
                                  theme === 'light'
                                    ? 'text-stone-500 hover:text-amber-700 hover:bg-stone-100'
                                    : 'text-stone-400 hover:text-amber-300 hover:bg-stone-800'
                                }`}
                                title="Zoom map to this layer"
                              >
                                <ZoomIn className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Inline Color Palette Picker Popover */}
                          {isPickerOpen && (
                            <div className={`mt-2.5 pt-2.5 border-t animate-in fade-in-0 duration-150 ${
                              theme === 'light' ? 'border-stone-200' : 'border-stone-800/80'
                            }`}>
                              <div className={`flex items-center justify-between text-[10px] font-mono mb-1.5 ${
                                theme === 'light' ? 'text-stone-600' : 'text-stone-400'
                              }`}>
                                <span>Curated Palette (18 Colors):</span>
                                <label className="flex items-center space-x-1 text-amber-600 hover:underline cursor-pointer">
                                  <span>Custom</span>
                                  <input
                                    type="color"
                                    value={style.color}
                                    onChange={(e) => updateLayerColor(d.id, e.target.value)}
                                    className="w-4 h-4 rounded border-0 cursor-pointer p-0 bg-transparent"
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-6 gap-1.5 pt-1">
                                {LAYER_PALETTE.map((p) => (
                                  <button
                                    key={p.hex}
                                    type="button"
                                    onClick={() => {
                                      updateLayerColor(d.id, p.hex);
                                      setColorPickerLayerId(null);
                                    }}
                                    style={{ backgroundColor: p.hex }}
                                    className={`w-5 h-5 rounded-md transition-all ${
                                      style.color.toLowerCase() === p.hex.toLowerCase()
                                        ? 'ring-2 ring-white scale-110 shadow-md'
                                        : 'opacity-80 hover:opacity-100 hover:scale-105'
                                    }`}
                                    title={p.name}
                                  />
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Per-Layer Opacity Slider - Fully Themed for Light and Dark Modes */}
                          <div className={`mt-2 pt-2 border-t flex items-center space-x-2 text-[10px] font-mono transition-colors ${
                            theme === 'light' ? 'border-stone-200 text-stone-700' : 'border-stone-800/60 text-stone-400'
                          }`}>
                            <span className="shrink-0 font-medium">Opacity:</span>
                            <input
                              type="range"
                              min="0.1"
                              max="1"
                              step="0.05"
                              value={style.opacity}
                              onChange={(e) => updateLayerOpacity(d.id, parseFloat(e.target.value))}
                              className={`w-full accent-amber-600 cursor-pointer h-1.5 rounded-lg ${
                                theme === 'light' ? 'bg-stone-200' : 'bg-stone-800'
                              }`}
                            />
                            <span className={`tabular-nums w-8 text-right font-semibold ${
                              theme === 'light' ? 'text-stone-900' : 'text-stone-300'
                            }`}>
                              {Math.round(style.opacity * 100)}%
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Tab 2: Active Layer Symbology & Geodesy Details */}
            {legendTab === 'style' && dataset && (
              <div className="p-4 space-y-5 text-xs font-sans">
                {/* Active Layer Details */}
                <div className={`p-3.5 rounded-2xl border space-y-3 transition-colors ${
                  theme === 'light'
                    ? 'bg-white border-[#D4DFD3] shadow-xs text-stone-900'
                    : 'bg-[#131E1C] border-stone-800 shadow-inner text-[#F4F8F2]'
                }`}>
                  <div className="flex items-start justify-between">
                    <div className="flex items-center space-x-2.5">
                      {/* Visual Symbology Swatch */}
                      {dataset.geometryType.includes('Polygon') ? (
                        <div 
                          className="w-5 h-5 rounded border border-white/80 shadow-sm"
                          style={{ backgroundColor: activeLayerColor, opacity: activeLayerOpacity }}
                          title="Polygon Fill Swatch"
                        />
                      ) : dataset.geometryType.includes('Line') ? (
                        <div 
                          className="w-6 h-1.5 rounded shadow-sm"
                          style={{ backgroundColor: activeLayerColor }}
                          title="Line Stroke Swatch"
                        />
                      ) : (
                        <div 
                          className="w-4 h-4 rounded-full border-2 border-white/90 shadow-sm"
                          style={{ backgroundColor: activeLayerColor }}
                          title="Point Node Swatch"
                        />
                      )}
                      <div>
                        <span className={`font-display font-bold text-xs block truncate max-w-[150px] ${
                          theme === 'light' ? 'text-stone-900' : 'text-stone-100'
                        }`}>
                          {dataset.name}
                        </span>
                        <span className={`text-[10px] font-mono ${
                          theme === 'light' ? 'text-stone-500' : 'text-stone-400'
                        }`}>
                          {dataset.format.toUpperCase()} · {dataset.geometryType}
                        </span>
                      </div>
                    </div>

                    {/* Visibility Button */}
                    <button
                      onClick={() => toggleLayerVisibility(dataset.id)}
                      className={`p-1.5 rounded-lg transition-colors ${
                        theme === 'light'
                          ? 'hover:bg-stone-100 text-stone-500 hover:text-amber-700'
                          : 'hover:bg-stone-800 text-stone-400 hover:text-amber-300'
                      }`}
                      title={isInspectionLayerVisible ? 'Hide Layer on Canvas' : 'Show Layer on Canvas'}
                    >
                      {isInspectionLayerVisible ? <Eye className="w-4 h-4 text-amber-500" /> : <EyeOff className="w-4 h-4 text-stone-400" />}
                    </button>
                  </div>

                  <div className={`flex items-center justify-between text-[11px] font-mono pt-1 border-t ${
                    theme === 'light' ? 'border-stone-200 text-stone-600' : 'border-stone-800/80 text-stone-400'
                  }`}>
                    <span>{t.map.recordCount}:</span>
                    <span className={`font-semibold ${theme === 'light' ? 'text-stone-900' : 'text-stone-200'}`}>
                      {dataset.featureCount} {t.common.features}
                    </span>
                  </div>

                  <div className={`flex items-center justify-between text-[11px] font-mono ${
                    theme === 'light' ? 'border-stone-200 text-stone-600' : 'border-stone-800/80 text-stone-400'
                  }`}>
                    <span>{t.map.datumCrs}:</span>
                    <span className="text-amber-600 dark:text-amber-400 font-bold">{dataset.detectedCRS?.code || 'EPSG:4326'}</span>
                  </div>

                  {/* Expanded 18-Color Palette Swatches */}
                  <div className={`pt-2 border-t space-y-1.5 ${
                    theme === 'light' ? 'border-stone-200' : 'border-stone-800/80'
                  }`}>
                    <div className={`flex items-center justify-between text-[10px] font-mono ${
                      theme === 'light' ? 'text-stone-600' : 'text-stone-400'
                    }`}>
                      <span className="uppercase font-semibold">{t.map.symbologyColor}:</span>
                      <label className="flex items-center space-x-1 text-amber-600 dark:text-amber-400 cursor-pointer hover:underline">
                        <span>Custom Color</span>
                        <input
                          type="color"
                          value={activeLayerColor}
                          onChange={(e) => updateLayerColor(dataset.id, e.target.value)}
                          className="w-4 h-4 rounded border-0 cursor-pointer p-0 bg-transparent"
                        />
                      </label>
                    </div>
                    
                    <div className="grid grid-cols-6 gap-1.5 pt-1">
                      {LAYER_PALETTE.map(p => (
                        <button
                          key={p.hex}
                          onClick={() => updateLayerColor(dataset.id, p.hex)}
                          style={{ backgroundColor: p.hex }}
                          className={`w-6 h-6 rounded-md transition-all ${
                            activeLayerColor.toLowerCase() === p.hex.toLowerCase() 
                              ? 'scale-115 ring-2 ring-stone-900 dark:ring-white shadow-md' 
                              : 'opacity-70 hover:opacity-100 hover:scale-105'
                          }`}
                          title={p.name}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Fill Opacity Slider - Fully Themed for Light Mode */}
                  <div className={`pt-2 border-t space-y-1.5 ${
                    theme === 'light' ? 'border-stone-200' : 'border-stone-800/80'
                  }`}>
                    <div className={`flex justify-between text-[10px] font-mono ${
                      theme === 'light' ? 'text-stone-700 font-medium' : 'text-stone-400'
                    }`}>
                      <span>{t.map.fillOpacity}:</span>
                      <span className="text-amber-600 dark:text-amber-400 font-bold">{Math.round(activeLayerOpacity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0.1"
                      max="1"
                      step="0.05"
                      value={activeLayerOpacity}
                      onChange={(e) => updateLayerOpacity(dataset.id, parseFloat(e.target.value))}
                      className={`w-full accent-amber-600 cursor-pointer h-1.5 rounded-lg ${
                        theme === 'light' ? 'bg-stone-200' : 'bg-stone-800'
                      }`}
                    />
                  </div>
                </div>

                {/* Point Labels (Étiquettes) Card */}
                {!dataset.isNonSpatial && dataset.fields.length > 0 && (() => {
                  const lblCfg = layerLabels[dataset.id] || { enabled: false, field1: '', field2: '' };
                  const sampleProps = features[0]?.properties || {};
                  const sample1 = lblCfg.field1 && sampleProps[lblCfg.field1] !== undefined && sampleProps[lblCfg.field1] !== null
                    ? String(sampleProps[lblCfg.field1])
                    : '';
                  const sample2 = lblCfg.field2 && lblCfg.field2 !== lblCfg.field1 && sampleProps[lblCfg.field2] !== undefined && sampleProps[lblCfg.field2] !== null
                    ? String(sampleProps[lblCfg.field2])
                    : '';
                  const attrOptions = [
                    { value: '', label: isFr ? 'Aucun' : 'None' },
                    ...dataset.fields.map(f => ({ value: f.name, label: f.name, sublabel: f.type })),
                  ];

                  return (
                    <div className={`p-3.5 rounded-xl border space-y-3 transition-colors ${
                      theme === 'light'
                        ? 'bg-white border-[#dfdfdf] text-[#171717]'
                        : 'bg-[#1c1c1c] border-[#363636] text-white'
                    }`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Tag className="w-3.5 h-3.5 text-[#3ecf8e] shrink-0" />
                          <span className="font-semibold text-xs truncate">
                            {isFr ? 'Étiquettes (Points)' : 'Point Labels'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => updateLayerLabels(dataset.id, {
                            enabled: !lblCfg.enabled,
                            field1: lblCfg.field1 || getDefaultLabelField(dataset),
                          })}
                          className={`px-2.5 py-1 rounded-[5px] text-[11px] font-medium border transition-colors cursor-pointer ${
                            lblCfg.enabled
                              ? 'bg-[#3ecf8e] border-[#3ecf8e] text-[#121212] hover:bg-[#24b47e]'
                              : theme === 'light'
                                ? 'bg-[#fafafa] border-[#dfdfdf] text-[#525252] hover:border-[#c7c7c7]'
                                : 'bg-[#202020] border-[#363636] text-[#d4d4d4] hover:border-[#4d4d4d]'
                          }`}
                        >
                          {lblCfg.enabled ? (isFr ? 'Actif' : 'On') : (isFr ? 'Inactif' : 'Off')}
                        </button>
                      </div>

                      <div className="space-y-2.5">
                        <div className="space-y-1">
                          <label className={`text-[10.5px] font-medium block ${
                            theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]'
                          }`}>
                            {isFr ? 'Attribut principal' : 'Attribute 1'}
                          </label>
                          <UiSelect
                            compact
                            value={lblCfg.field1}
                            onChange={(val) => updateLayerLabels(dataset.id, {
                              field1: val,
                              enabled: val ? true : lblCfg.enabled,
                            })}
                            options={attrOptions}
                            placeholder={isFr ? 'Choisir un attribut…' : 'Select attribute…'}
                            ariaLabel={isFr ? 'Attribut principal des étiquettes' : 'Primary label attribute'}
                          />
                        </div>

                        <div className="space-y-1">
                          <label className={`text-[10.5px] font-medium block ${
                            theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]'
                          }`}>
                            {isFr ? 'Attribut secondaire (optionnel)' : 'Attribute 2 (optional)'}
                          </label>
                          <UiSelect
                            compact
                            value={lblCfg.field2}
                            onChange={(val) => updateLayerLabels(dataset.id, {
                              field2: val,
                              enabled: val ? true : lblCfg.enabled,
                            })}
                            options={attrOptions}
                            placeholder={isFr ? 'Aucun' : 'None'}
                            ariaLabel={isFr ? 'Attribut secondaire des étiquettes' : 'Secondary label attribute'}
                          />
                        </div>

                        {(sample1 || sample2) && (
                          <div className={`pt-2 border-t flex items-center justify-between gap-2 ${
                            theme === 'light' ? 'border-[#ebebeb]' : 'border-[#2e2e2e]'
                          }`}>
                            <span className={`text-[10px] ${
                              theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]'
                            }`}>
                              {isFr ? 'Aperçu' : 'Preview'}
                            </span>
                            <div className={`px-2 py-0.5 rounded-[4px] border text-center max-w-[160px] ${
                              theme === 'light'
                                ? 'bg-white border-[#dfdfdf] text-[#171717]'
                                : 'bg-[#171717] border-[#363636] text-white'
                            }`}>
                              <div className="text-[10.5px] font-semibold truncate">{sample1 || sample2}</div>
                              {sample1 && sample2 && (
                                <div className={`text-[9.5px] font-mono truncate ${
                                  theme === 'light' ? 'text-[#525252]' : 'text-[#b5b5b5]'
                                }`}>
                                  {sample2}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Reprojected Comparison Layer Legend if active */}
                {showOutputCompare && processedJob && (
                  <div className={`p-3.5 rounded-2xl border space-y-2 ${
                    theme === 'light'
                      ? 'bg-amber-50/70 border-amber-300 text-stone-900'
                      : 'bg-orange-950/30 border-orange-700/50 text-[#F4F8F2]'
                  }`}>
                    <div className="flex items-center space-x-2">
                      <div className="w-5 h-3.5 rounded border-2 border-dashed border-orange-500 bg-orange-500/30" />
                      <span className={`font-display font-bold text-xs ${
                        theme === 'light' ? 'text-amber-900' : 'text-orange-200'
                      }`}>
                        {t.map.targetReprojection}
                      </span>
                    </div>
                    <div className={`text-[11px] font-mono ${
                      theme === 'light' ? 'text-stone-700' : 'text-orange-300'
                    }`}>
                      Target CRS: <span className="font-bold text-amber-700 dark:text-orange-400">{processedJob.targetCRS}</span>
                    </div>
                    <p className={`text-[10px] leading-relaxed font-sans ${
                      theme === 'light' ? 'text-stone-600' : 'text-stone-400'
                    }`}>
                      {t.map.conformalDrift}
                    </p>
                  </div>
                )}

                {/* Quick Actions in Legend Dock - Theme Aware */}
                <div className={`space-y-2 pt-2 border-t ${
                  theme === 'light' ? 'border-stone-200' : 'border-stone-800'
                }`}>
                  <span className={`text-[10px] uppercase font-mono font-semibold block ${
                    theme === 'light' ? 'text-stone-500' : 'text-stone-400'
                  }`}>
                    {t.map.quickActions}:
                  </span>
                  
                  <button
                    onClick={fitCurrentBounds}
                    className={`w-full flex items-center justify-center space-x-2 px-3 py-2 rounded-xl border transition-colors ${
                      theme === 'light'
                        ? 'bg-white hover:bg-stone-50 text-stone-800 hover:text-amber-800 border-[#C2D2C2]'
                        : 'bg-[#15211F] hover:bg-[#1B2A27] text-stone-200 hover:text-amber-300 border-stone-800'
                    }`}
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-amber-500" />
                    <span>{t.map.zoomExtent}</span>
                  </button>
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Map Canvas Frame & Bottom Attribute Drawer */}
        <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden relative">
          
          {/* Map Viewport Area */}
          <div 
            className={`flex-1 relative min-h-0 w-full overflow-hidden ${
              isOverlayOpen ? 'invisible opacity-0 pointer-events-none' : ''
            }`}
            onMouseMove={handleMapMouseMove}
            onMouseUp={handleMouseUp}
          >
            {/* Dedicated Leaflet DOM Container (Empty React node so Leaflet has 100% pure control) */}
            <div
              ref={mapContainerRef}
              className={`w-full h-full ${isOverlayOpen ? 'invisible opacity-0 pointer-events-none' : ''}`}
            />
            <div
              aria-label={t.map.cursorCoordinates}
              className={`absolute bottom-3 left-3 z-[1000] pointer-events-none rounded-md border px-2.5 py-1.5 font-mono text-[10px] shadow-lg backdrop-blur-md ${
                theme === 'light'
                  ? 'border-[#C2D2C2] bg-white/90 text-stone-700'
                  : 'border-stone-700/80 bg-[#101917]/90 text-stone-200'
              }`}
            >
              <span className="me-2 font-sans text-[9px] uppercase tracking-wide text-stone-500">
                {t.map.cursorCoordinates}
              </span>
              <span className="me-2 text-stone-500">·</span>
              <span ref={cursorCoordinatesRef}>--, --</span>
            </div>
            {(mapProjectionError || outputProjectionError || mapProjectionWarning) && (
              <div
                role={mapProjectionError || outputProjectionError ? 'alert' : 'status'}
                className={`absolute top-3 left-1/2 z-[1000] w-[min(42rem,calc(100%-2rem))] -translate-x-1/2 rounded-lg border px-3 py-2 text-xs shadow-lg ${
                  mapProjectionError || outputProjectionError
                    ? 'border-rose-700/70 bg-rose-950/90 text-rose-200'
                    : 'border-amber-700/70 bg-amber-950/90 text-amber-200'
                }`}
              >
                {mapProjectionError || outputProjectionError
                  ? `${t.map.mapProjectionError} ${mapProjectionError || outputProjectionError}`
                  : t.map.mapProjectionWarning}
              </div>
            )}

            {/* Overlays rendered outside mapContainerRef DOM */}
            {isSwipeMode && processedJob?.outputGeojson && (
              <>
                <div
                  style={{ left: `${swipePosition}%` }}
                  className="absolute top-0 bottom-0 w-0.5 bg-amber-400 z-20 pointer-events-none shadow-[0_0_15px_rgba(233, 106, 23,0.8)]"
                >
                  <div
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setIsDraggingSwipe(true);
                    }}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-8 h-8 rounded-full bg-amber-400 hover:bg-amber-300 shadow-2xl border-2 border-stone-950 flex items-center justify-center cursor-ew-resize pointer-events-auto transition-transform active:scale-110"
                  >
                    <span className="text-stone-950 font-bold text-xs">↔</span>
                  </div>
                </div>

                {/* Side Indicators */}
                <div className="absolute top-3 left-4 z-20 pointer-events-none bg-[#0F1716]/90 backdrop-blur-md border border-amber-600/50 px-3 py-1 rounded-lg text-[10px] text-amber-300 font-mono shadow-xl flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  <span>SOURCE: {dataset?.detectedCRS?.code || 'EPSG:4326'} (LEFT)</span>
                </div>

                <div className="absolute top-3 right-4 z-20 pointer-events-none bg-[#0F1716]/90 backdrop-blur-md border border-orange-500/50 px-3 py-1 rounded-lg text-[10px] text-orange-300 font-mono shadow-xl flex items-center space-x-1.5">
                  <span className="w-2 h-2 rounded-full bg-orange-400" />
                  <span>REPROJECTED: {processedJob.targetCRS} (RIGHT)</span>
                </div>
              </>
            )}

            {/* Selected Feature Overlay Card */}
            {selectedFeature && (
              <div className={`absolute top-4 right-4 z-[1000] border p-3.5 rounded-xl shadow-lg max-w-sm w-full backdrop-blur-md ${
                theme === 'light'
                  ? 'bg-white/95 border-[#dfdfdf] text-[#171717]'
                  : 'bg-[#1c1c1c]/95 border-[#363636] text-white'
              }`}>
                <div className={`flex items-center justify-between gap-2 pb-2 border-b ${
                  theme === 'light' ? 'border-[#ebebeb]' : 'border-[#2e2e2e]'
                }`}>
                  <span className="font-semibold text-xs flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-[#3ecf8e] shrink-0" />
                    <span className="truncate">
                      {isFr ? `Entité #${selectedFeature.featureIndex + 1}` : `Feature #${selectedFeature.featureIndex + 1}`}
                    </span>
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {onOpenGdbEditor && (
                      <button
                        type="button"
                        onClick={() => onOpenGdbEditor(selectedFeature.datasetId, selectedFeature.featureIndex)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-[5px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#121212] text-[11px] font-semibold transition-colors cursor-pointer"
                        title={isFr ? 'Ouvrir cette entité dans l’éditeur' : 'Open this feature in the editor'}
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{isFr ? 'Modifier' : 'Edit Feature'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={clearSelectedFeature}
                      className={`p-1 rounded-[5px] transition-colors cursor-pointer ${
                        theme === 'light'
                          ? 'text-[#707070] hover:text-[#171717] hover:bg-[#fafafa]'
                          : 'text-[#9a9a9a] hover:text-white hover:bg-[#2a2a2a]'
                      }`}
                      aria-label="Close"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto mt-2 space-y-1 font-mono text-[11px]">
                  {Object.entries(selectedFeature.properties).length === 0 ? (
                    <div className={`italic py-1 ${theme === 'light' ? 'text-[#9a9a9a]' : 'text-[#707070]'}`}>
                      {isFr ? 'Aucun attribut' : 'No attributes'}
                    </div>
                  ) : (
                    Object.entries(selectedFeature.properties).map(([k, v]) => (
                      <div
                        key={k}
                        className={`flex justify-between gap-3 py-0.5 border-b ${
                          theme === 'light' ? 'border-[#f0f0f0]' : 'border-[#2a2a2a]'
                        }`}
                      >
                        <span className={`shrink-0 ${theme === 'light' ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>{k}:</span>
                        <span className={`font-medium text-right truncate ${
                          theme === 'light' ? 'text-[#146c4d]' : 'text-[#3ecf8e]'
                        }`}>
                          {v !== null && v !== undefined ? String(v) : '-'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Drawer: Attribute Table, Metadata & Validation */}
          <div
            role="separator"
            aria-label="Resize attribute table height"
            aria-orientation="horizontal"
            aria-valuemin={120}
            aria-valuemax={maxAttributeTableHeight}
            aria-valuenow={attributeTableHeight}
            aria-valuetext={`${attributeTableHeight}px`}
            tabIndex={0}
            onPointerDown={handleAttributeTableResizeStart}
            onPointerMove={handleAttributeTableResizeMove}
            onPointerUp={handleAttributeTableResizeEnd}
            onPointerCancel={handleAttributeTableResizeEnd}
            onKeyDown={handleAttributeTableResizeKeyDown}
            className={`group relative h-2 flex-shrink-0 cursor-row-resize touch-none border-t transition-colors focus:outline-none focus-visible:bg-amber-500/20 ${
              isResizingAttributeTable ? 'bg-amber-500/20' : 'bg-stone-900/20 hover:bg-amber-500/10'
            }`}
            title="Drag to resize the attribute table. Use arrow keys when focused."
          >
            <div className="absolute left-1/2 top-1/2 h-1 w-12 -translate-x-1/2 -translate-y-1/2 rounded-full bg-stone-500/60 group-hover:bg-amber-500" />
          </div>
          <div
            style={{ height: `${attributeTableHeight}px`, maxHeight: `${maxAttributeTableHeight}px` }}
            className={`border-t flex flex-col flex-shrink-0 min-h-0 min-w-0 transition-colors ${
            theme === 'light' ? 'border-[#D4DFD3] bg-[#F7FAF5]' : 'border-stone-800 bg-[#0F1716]'
          }`}
          >
            {/* Tabs header */}
            <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b transition-colors ${
              theme === 'light' ? 'border-[#D4DFD3] bg-[#E9EEE7]' : 'border-stone-800 bg-[#0B1210]'
            }`}>
              <div role="tablist" className="flex flex-wrap items-center gap-1">
                <button
                  role="tab"
                  aria-selected={activeBottomTab === 'attributes'}
                  onClick={() => setActiveBottomTab('attributes')}
                  className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    activeBottomTab === 'attributes'
                      ? (theme === 'light'
                          ? 'bg-white text-amber-800 font-bold shadow-xs'
                          : 'bg-stone-800 text-amber-300 font-semibold')
                      : (theme === 'light'
                          ? 'text-stone-600 hover:text-stone-900'
                          : 'text-stone-400 hover:text-stone-200')
                  }`}
                >
                  <Table className="w-3.5 h-3.5" />
                  <span>{t.map.attrTableTab} ({queriedRowIndices.length})</span>
                </button>

                <button
                  role="tab"
                  aria-selected={activeBottomTab === 'query'}
                  onClick={() => setActiveBottomTab('query')}
                  className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    activeBottomTab === 'query'
                      ? (theme === 'light'
                          ? 'bg-white text-amber-800 font-bold shadow-xs'
                          : 'bg-stone-800 text-amber-300 font-semibold')
                      : (theme === 'light'
                          ? 'text-stone-600 hover:text-stone-900'
                          : 'text-stone-400 hover:text-stone-200')
                  }`}
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span>{isFr ? 'Moteur de requêtes' : 'Query Engine'}</span>
                  {queryConfig.rules.length > 0 && (
                    <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-stone-950">
                      {queryConfig.rules.length}
                    </span>
                  )}
                </button>

                <button
                  role="tab"
                  aria-selected={activeBottomTab === 'metadata'}
                  onClick={() => setActiveBottomTab('metadata')}
                  className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    activeBottomTab === 'metadata'
                      ? (theme === 'light'
                          ? 'bg-white text-amber-800 font-bold shadow-xs'
                          : 'bg-stone-800 text-amber-300 font-semibold')
                      : (theme === 'light'
                          ? 'text-stone-600 hover:text-stone-900'
                          : 'text-stone-400 hover:text-stone-200')
                  }`}
                >
                  <Info className="w-3.5 h-3.5" />
                  <span>{t.map.metadataTab}</span>
                </button>

                <button
                  role="tab"
                  aria-selected={activeBottomTab === 'validation'}
                  onClick={() => setActiveBottomTab('validation')}
                  className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    activeBottomTab === 'validation'
                      ? (theme === 'light'
                          ? 'bg-white text-amber-800 font-bold shadow-xs'
                          : 'bg-stone-800 text-amber-300 font-semibold')
                      : (theme === 'light'
                          ? 'text-stone-600 hover:text-stone-900'
                          : 'text-stone-400 hover:text-stone-200')
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  <span>{t.map.validationTab} ({dataset?.validationIssues.length || 0})</span>
                </button>
              </div>

              {activeBottomTab === 'attributes' && (
                <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto sm:justify-end">
                  {selectedRowIndices.size > 0 && (
                    <span className="px-2 py-1 rounded-md text-[11px] font-mono font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30">
                      {selectedRowIndices.size} {isFr ? 'sélectionnées' : 'selected'}
                    </span>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <select
                      value={exportScope}
                      onChange={(e) => setExportScope(e.target.value as 'selected' | 'filtered' | 'all')}
                      className={`max-w-[155px] border rounded-md px-1.5 py-1.5 text-[11px] font-mono focus:outline-none focus:border-amber-500 ${
                        theme === 'light'
                          ? 'bg-white border-[#C2D2C2] text-stone-800'
                          : 'bg-[#0D1413] border-stone-700 text-stone-200'
                      }`}
                      title={isFr ? 'Périmètre des lignes à exporter' : 'Records scope to export'}
                    >
                      <option value="selected" disabled={selectedRowIndices.size === 0}>
                        {isFr ? `Sélection (${selectedRowIndices.size})` : `Selected (${selectedRowIndices.size})`}
                      </option>
                      <option value="filtered">
                        {isFr ? `Filtrées (${queriedRowIndices.length})` : `Filtered (${queriedRowIndices.length})`}
                      </option>
                      <option value="all">
                        {isFr ? `Toutes (${features.length})` : `All (${features.length})`}
                      </option>
                    </select>

                    <select
                      value={exportFormat}
                      onChange={(e) => setExportFormat(e.target.value as SupportedFormat)}
                      className={`max-w-[185px] border rounded-md px-1.5 py-1.5 text-[11px] font-mono focus:outline-none focus:border-amber-500 ${
                        theme === 'light'
                          ? 'bg-white border-[#C2D2C2] text-stone-800'
                          : 'bg-[#0D1413] border-stone-700 text-stone-200'
                      }`}
                      title={isFr ? 'Format d’exportation' : 'Export format'}
                    >
                      {EXPORT_FORMAT_OPTIONS.filter(opt => !dataset?.isNonSpatial || opt.supportsNonSpatial).map(opt => (
                        <option key={opt.format} value={opt.format}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={isExportingSubset || !dataset}
                      onClick={handleExportRecords}
                      className="flex items-center space-x-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-stone-950 disabled:opacity-40 transition-colors cursor-pointer"
                      title={isFr ? 'Exporter les enregistrements dans le format choisi' : 'Export records in chosen format'}
                    >
                      <Download className="w-3 h-3" />
                      <span>{isExportingSubset ? '...' : (isFr ? 'Exporter' : 'Export')}</span>
                    </button>
                  </div>

                </div>
              )}
            </div>

            {/* Sub-bar: Selection actions & Advanced Query Builder */}
            {activeBottomTab === 'attributes' && (
              <div className={`px-4 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono ${
                theme === 'light' ? 'bg-[#F0F5EE] border-[#D4DFD3] text-stone-700' : 'bg-[#0D1413] border-stone-800/80 text-stone-400'
              }`}>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllFilteredRows}
                    className="px-2 py-0.5 rounded border border-stone-700/60 hover:border-amber-500/60 hover:text-amber-400 transition-colors cursor-pointer"
                  >
                    {isFr ? `Tout sélectionner (${queriedRowIndices.length})` : `Select Filtered (${queriedRowIndices.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={invertFilteredSelection}
                    className="px-2 py-0.5 rounded border border-stone-700/60 hover:border-amber-500/60 hover:text-amber-400 transition-colors cursor-pointer"
                  >
                    {isFr ? 'Inverser' : 'Invert'}
                  </button>
                  {selectedRowIndices.size > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={clearRowSelection}
                        className="px-2 py-0.5 rounded border border-rose-800/60 text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                      >
                        {isFr ? 'Effacer sélection' : 'Clear Selection'}
                      </button>
                      <label className="flex items-center space-x-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showSelectedOnly}
                          onChange={(e) => {
                            setShowSelectedOnly(e.target.checked);
                            setTablePage(0);
                          }}
                          className="accent-amber-500 rounded"
                        />
                        <span>{isFr ? 'Afficher sélection uniquement' : 'Show selected only'}</span>
                      </label>
                    </>
                  )}
                  {!dataset?.isNonSpatial && (selectedRowIndices.size > 0 || queriedRowIndices.length < features.length) && (
                    <button
                      type="button"
                      onClick={zoomToSelectedFeatures}
                      className="flex items-center space-x-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 transition-colors cursor-pointer"
                    >
                      <ZoomIn className="w-3 h-3" />
                      <span>
                        {selectedRowIndices.size > 0
                          ? (isFr ? 'Zoomer sur la sélection' : 'Zoom to Selected')
                          : (isFr ? 'Zoomer sur le filtre' : 'Zoom to Filtered')}
                      </span>
                    </button>
                  )}
                </div>

                {/* Pagination & Sort Summary */}
                <div className="flex items-center space-x-2">
                  {queryConfig.sortField && (
                    <span className="px-2 py-0.5 rounded bg-stone-800 text-amber-300 border border-stone-700 flex items-center gap-1">
                      <span>
                        {isFr ? 'Tri:' : 'Sort:'} {queryConfig.sortField} ({queryConfig.sortDirection.toUpperCase()})
                      </span>
                      <button
                        type="button"
                        onClick={() => setQueryConfig(prev => ({ ...prev, sortField: null }))}
                        className="hover:text-white"
                        title={isFr ? 'Réinitialiser le tri' : 'Reset sort'}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  )}
                  <span>
                    {queriedRowIndices.length.toLocaleString()} / {features.length.toLocaleString()} {isFr ? 'lignes' : 'rows'}
                  </span>
                  {totalTablePages > 1 && (
                    <div className="flex items-center space-x-1">
                      <button
                        type="button"
                        disabled={safeTablePage === 0}
                        onClick={() => setTablePage(p => Math.max(0, p - 1))}
                        className="px-1.5 py-0.5 rounded border border-stone-700 disabled:opacity-40 cursor-pointer"
                      >
                        ‹
                      </button>
                      <span>{safeTablePage + 1}/{totalTablePages}</span>
                      <button
                        type="button"
                        disabled={safeTablePage >= totalTablePages - 1}
                        onClick={() => setTablePage(p => Math.min(totalTablePages - 1, p + 1))}
                        className="px-1.5 py-0.5 rounded border border-stone-700 disabled:opacity-40 cursor-pointer"
                      >
                        ›
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeBottomTab === 'query' && (
              <section className={`flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-4 ${
                theme === 'light' ? 'bg-[#F7FAF5]' : 'bg-[#101917]'
              }`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-amber-500">
                      {isFr ? 'Moteur de requêtes' : 'Query Engine'}
                    </h2>
                    <p className={`mt-1 text-xs ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>
                      {isFr
                        ? 'Filtrez les enregistrements sans modifier les données.'
                        : 'Filter and inspect records without modifying source data.'}
                    </p>
                  </div>
                  <div className={`rounded-lg px-3 py-2 text-xs font-medium ${
                    theme === 'light' ? 'bg-white text-stone-700 border border-stone-200' : 'bg-stone-900 text-stone-300 border border-stone-700'
                  }`}>
                    {isFr ? 'Résultats' : 'Results'}: <span className="text-amber-500">{queriedRowIndices.length}</span>
                    <span className="mx-1 text-stone-500">/</span>{features.length}
                  </div>
                </div>

                {!dataset && (
                  <div className={`rounded-lg border border-dashed p-4 text-sm ${
                    theme === 'light' ? 'border-stone-300 text-stone-600' : 'border-stone-700 text-stone-400'
                  }`}>
                    {isFr
                      ? 'Chargez une couche dans l’espace de travail pour commencer à interroger ses enregistrements.'
                      : 'Load a layer in the workspace to start querying its records.'}
                  </div>
                )}

                <div className={`rounded-xl border p-3 sm:p-4 space-y-3 ${
                  theme === 'light' ? 'border-[#D4DFD3] bg-white' : 'border-stone-800 bg-[#0D1413]'
                }`}>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                    {isFr ? 'Recherche globale' : 'Global search'}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(180px,0.65fr)] gap-3">
                    <label className="min-w-0 space-y-1">
                      <span className="text-xs text-stone-500">{isFr ? 'Texte recherché' : 'Search text'}</span>
                      <div className="relative">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                        <input
                          type="search"
                          value={queryConfig.globalSearch}
                          onChange={(e) => {
                            setQueryConfig(prev => ({ ...prev, globalSearch: e.target.value }));
                            setTablePage(0);
                          }}
                          placeholder={isFr ? 'Rechercher dans les enregistrements...' : 'Search records...'}
                          className={`w-full rounded-lg border py-2 pl-9 pr-3 text-sm focus:outline-none focus:border-amber-500 ${
                            theme === 'light'
                              ? 'bg-[#F8FAF7] border-[#C2D2C2] text-stone-900 placeholder-stone-400'
                              : 'bg-[#111A18] border-stone-700 text-stone-100 placeholder-stone-500'
                          }`}
                        />
                      </div>
                    </label>
                    <label className="min-w-0 space-y-1">
                      <span className="text-xs text-stone-500">{isFr ? 'Colonne de recherche' : 'Search column'}</span>
                      <select
                        value={queryConfig.searchColumn}
                        onChange={(e) => {
                          setQueryConfig(prev => ({ ...prev, searchColumn: e.target.value }));
                          setTablePage(0);
                        }}
                        className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:border-amber-500 ${
                          theme === 'light'
                            ? 'bg-[#F8FAF7] border-[#C2D2C2] text-stone-800'
                            : 'bg-[#111A18] border-stone-700 text-stone-200'
                        }`}
                      >
                        <option value="__all__">{isFr ? 'Toutes les colonnes' : 'All columns'}</option>
                        {dataset?.fields.map(f => <option key={f.name} value={f.name}>{f.name}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={queryConfig.fuzzySearch}
                        onChange={(e) => {
                          setQueryConfig(prev => ({ ...prev, fuzzySearch: e.target.checked }));
                          setTablePage(0);
                        }}
                        className="accent-amber-500"
                      />
                      <span>{isFr ? 'Recherche floue (tolère les fautes)' : 'Fuzzy search (tolerates typos)'}</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={queryConfig.caseSensitive}
                        onChange={(e) => setQueryConfig(prev => ({ ...prev, caseSensitive: e.target.checked }))}
                        className="accent-amber-500"
                      />
                      <span>{isFr ? 'Sensible à la casse' : 'Case sensitive'}</span>
                    </label>
                    {queryConfig.fuzzySearch && (
                      <label className="flex items-center gap-2 text-xs">
                        <span>{isFr ? 'Seuil :' : 'Threshold:'}</span>
                        <input
                          type="range"
                          min="0.6"
                          max="0.95"
                          step="0.05"
                          value={queryConfig.fuzzyThreshold}
                          onChange={(e) => setQueryConfig(prev => ({ ...prev, fuzzyThreshold: Number(e.target.value) }))}
                          className="w-24 accent-amber-500"
                        />
                        <span className="text-amber-500">{Math.round(queryConfig.fuzzyThreshold * 100)}%</span>
                      </label>
                    )}
                  </div>
                </div>

                <div className={`rounded-xl border p-3 sm:p-4 space-y-3 ${
                  theme === 'light' ? 'border-[#D4DFD3] bg-white' : 'border-stone-800 bg-[#0D1413]'
                }`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                        {isFr ? 'Critères avancés' : 'Advanced criteria'}
                      </h3>
                      <p className="mt-1 text-xs text-stone-500">
                        {isFr ? 'Combinez des règles sur une ou plusieurs colonnes.' : 'Combine rules across one or more columns.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={isFr ? 'Logique entre les règles' : 'Rule matching logic'}
                        value={queryConfig.ruleLogic}
                        onChange={(e) => setQueryConfig(prev => ({ ...prev, ruleLogic: e.target.value as 'AND' | 'OR' }))}
                        className={`rounded-lg border px-3 py-2 text-xs ${
                          theme === 'light' ? 'bg-[#F8FAF7] border-[#C2D2C2] text-stone-800' : 'bg-[#111A18] border-stone-700 text-stone-200'
                        }`}
                      >
                        <option value="AND">{isFr ? 'Toutes les règles (ET)' : 'Match all (AND)'}</option>
                        <option value="OR">{isFr ? 'Une règle ou plus (OU)' : 'Match any (OR)'}</option>
                      </select>
                      <button
                        type="button"
                        onClick={addFilterRule}
                        className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-500"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{isFr ? 'Ajouter une règle' : 'Add rule'}</span>
                      </button>
                          <button
                            type="button"
                            onClick={() => {
                              setQueryConfig(createDefaultTableQueryConfig());
                              setTablePage(0);
                              setShowSelectedOnly(false);
                            }}
                            className="rounded-lg border border-stone-600 px-3 py-2 text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200"
                          >
                            {isFr ? 'Effacer la requête' : 'Clear query'}
                          </button>
                    </div>
                  </div>

                  {queryConfig.rules.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-stone-700/50 p-3 text-xs text-stone-500">
                      {isFr
                        ? 'Aucune règle. Ajoutez un critère pour filtrer par colonne, opérateur ou valeur.'
                        : 'No rules yet. Add a criterion to filter by column, operator, or value.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {queryConfig.rules.map((rule, index) => (
                        <div key={rule.id} className={`grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] gap-2 rounded-lg border p-2 ${
                          theme === 'light' ? 'border-stone-200 bg-[#F8FAF7]' : 'border-stone-800 bg-[#111A18]'
                        }`}>
                          <label className="min-w-0 space-y-1">
                            <span className="text-[10px] uppercase tracking-wide text-stone-500">{isFr ? 'Colonne' : 'Field'} {index + 1}</span>
                            <select
                              value={rule.field}
                              onChange={(e) => updateFilterRule(rule.id, { field: e.target.value })}
                              className={`w-full min-w-0 rounded-md border px-2 py-2 text-xs ${
                                theme === 'light' ? 'bg-white border-stone-300 text-stone-800' : 'bg-[#0D1413] border-stone-700 text-stone-200'
                              }`}
                            >
                              <option value="__any__">{isFr ? 'N’importe quelle colonne' : 'Any column'}</option>
                              {dataset?.fields.map(f => <option key={f.name} value={f.name}>{f.name} ({f.type})</option>)}
                            </select>
                          </label>
                          <label className="min-w-0 space-y-1">
                            <span className="text-[10px] uppercase tracking-wide text-stone-500">{isFr ? 'Opérateur' : 'Operator'}</span>
                            <select
                              value={rule.operator}
                              onChange={(e) => updateFilterRule(rule.id, { operator: e.target.value as FilterOperator })}
                              className={`w-full min-w-0 rounded-md border px-2 py-2 text-xs ${
                                theme === 'light' ? 'bg-white border-stone-300 text-stone-800' : 'bg-[#0D1413] border-stone-700 text-stone-200'
                              }`}
                            >
                              <option value="contains">{isFr ? 'Contient' : 'Contains'}</option>
                              <option value="not_contains">{isFr ? 'Ne contient pas' : 'Does not contain'}</option>
                              <option value="equals">{isFr ? 'Égal à (=)' : 'Equals (=)'}</option>
                              <option value="not_equals">{isFr ? 'Différent de (≠)' : 'Not equal (≠)'}</option>
                              <option value="starts_with">{isFr ? 'Commence par' : 'Starts with'}</option>
                              <option value="ends_with">{isFr ? 'Se termine par' : 'Ends with'}</option>
                              <option value="fuzzy">{isFr ? 'Correspondance floue (~)' : 'Fuzzy match (~)'}</option>
                              <option value="gt">{isFr ? 'Supérieur à (>)' : 'Greater than (>)'}</option>
                              <option value="gte">{isFr ? 'Supérieur ou égal (≥)' : 'Greater or equal (≥)'}</option>
                              <option value="lt">{isFr ? 'Inférieur à (<)' : 'Less than (<)'}</option>
                              <option value="lte">{isFr ? 'Inférieur ou égal (≤)' : 'Less or equal (≤)'}</option>
                              <option value="regex">{isFr ? 'Expression régulière' : 'Regular expression'}</option>
                              <option value="is_empty">{isFr ? 'Est vide / NULL' : 'Is empty / NULL'}</option>
                              <option value="is_not_empty">{isFr ? 'N’est pas vide' : 'Is not empty'}</option>
                            </select>
                          </label>
                          {rule.operator !== 'is_empty' && rule.operator !== 'is_not_empty' ? (
                            <label className="min-w-0 space-y-1">
                              <span className="text-[10px] uppercase tracking-wide text-stone-500">{isFr ? 'Valeur' : 'Value'}</span>
                              <input
                                type="text"
                                value={rule.value}
                                onChange={(e) => updateFilterRule(rule.id, { value: e.target.value })}
                                placeholder={isFr ? 'Valeur à rechercher...' : 'Value to match...'}
                                className={`w-full min-w-0 rounded-md border px-2 py-2 text-xs ${
                                  theme === 'light' ? 'bg-white border-stone-300 text-stone-800' : 'bg-[#0D1413] border-stone-700 text-stone-100'
                                }`}
                              />
                            </label>
                          ) : <div className="hidden sm:block" />}
                          <button
                            type="button"
                            onClick={() => removeFilterRule(rule.id)}
                            className="self-end justify-self-end rounded-md p-2 text-stone-500 hover:bg-rose-950/30 hover:text-rose-400"
                            aria-label={isFr ? 'Supprimer cette règle' : 'Remove this rule'}
                            title={isFr ? 'Supprimer cette règle' : 'Remove this rule'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Drawer Content */}
            <div className={`flex-1 min-h-0 overflow-auto ${activeBottomTab === 'query' ? 'hidden' : ''}`}>
              {activeBottomTab === 'attributes' && (
                <div className="w-full overflow-x-auto">
                  {dataset?.fields && dataset.fields.length > 0 ? (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className={`sticky top-0 z-10 border-b font-mono text-[11px] ${
                        theme === 'light'
                          ? 'bg-[#DFE7DD] border-stone-300 text-stone-700'
                          : 'bg-[#0B1210] border-stone-800 text-stone-400'
                      }`}>
                        <tr>
                          <th className="py-2 px-3 w-10 text-center">
                            <input
                              type="checkbox"
                              checked={
                                pageRowIndices.length > 0 &&
                                pageRowIndices.every(idx => selectedRowIndices.has(idx))
                              }
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRowIndices(prev => {
                                    const next = new Set(prev);
                                    pageRowIndices.forEach(idx => next.add(idx));
                                    return next;
                                  });
                                } else {
                                  setSelectedRowIndices(prev => {
                                    const next = new Set(prev);
                                    pageRowIndices.forEach(idx => next.delete(idx));
                                    return next;
                                  });
                                }
                              }}
                              className="accent-amber-500 rounded cursor-pointer"
                              aria-label={isFr ? 'Sélectionner les lignes de la page' : 'Select page rows'}
                            />
                          </th>
                          <th className="py-2.5 px-3 w-12 text-stone-500">#</th>
                          {dataset.fields.map(f => {
                            const isCalculatedCol = f.name.startsWith('surface_') || f.name.startsWith('count_by_') || f.name.includes('_by_');
                            const isSorted = queryConfig.sortField === f.name;
                            return (
                              <th
                                key={f.name}
                                onClick={() => toggleSortField(f.name)}
                                className="py-2.5 px-3 whitespace-nowrap cursor-pointer select-none hover:bg-amber-500/10 transition-colors"
                                title={isFr ? 'Cliquer pour trier par cette colonne' : 'Click to sort by this column'}
                              >
                                <div className="inline-flex items-center space-x-1">
                                  <span className={`font-bold ${
                                    isSorted
                                      ? 'text-amber-500 underline'
                                      : isCalculatedCol 
                                      ? (theme === 'light' ? 'text-amber-800' : 'text-amber-300')
                                      : (theme === 'light' ? 'text-stone-900' : 'text-stone-200')
                                  }`}>
                                    {f.name}
                                  </span>
                                  {isCalculatedCol && (
                                    <span className={`px-1 py-0.2 rounded text-[8px] uppercase font-bold border ${
                                      theme === 'light'
                                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                                        : 'bg-amber-950 text-amber-400 border-amber-600/50'
                                    }`}>
                                      CALC
                                    </span>
                                  )}
                                  <span className="text-[9px] uppercase text-stone-500">({f.type})</span>
                                  {isSorted ? (
                                    queryConfig.sortDirection === 'asc' ? (
                                      <ArrowUp className="w-3 h-3 text-amber-500" />
                                    ) : (
                                      <ArrowDown className="w-3 h-3 text-amber-500" />
                                    )
                                  ) : (
                                    <ArrowUpDown className="w-3 h-3 text-stone-500/50" />
                                  )}
                                </div>
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody className={`divide-y font-mono text-[11px] ${
                        theme === 'light' ? 'divide-stone-200' : 'divide-stone-850/60'
                      }`}>
                        {pageRowIndices.map((originalIdx: number) => {
                          const f = features[originalIdx];
                          const isSelected = selectedRowIndices.has(originalIdx);
                          const isFocused =
                            selectedFeature?.datasetId === dataset?.id &&
                            selectedFeature?.featureIndex === originalIdx;
                          return (
                            <tr
                              id={`map-attr-row-${originalIdx}`}
                              key={originalIdx}
                              onClick={() => zoomToFeature(f, originalIdx)}
                              className={`cursor-pointer transition-colors group ${
                                isFocused
                                  ? theme === 'light'
                                    ? 'bg-[#3ecf8e]/16 hover:bg-[#3ecf8e]/22 text-[#171717] ring-1 ring-inset ring-[#3ecf8e]/65'
                                    : 'bg-[#3ecf8e]/16 hover:bg-[#3ecf8e]/22 text-white ring-1 ring-inset ring-[#3ecf8e]/65'
                                  : isSelected
                                    ? theme === 'light'
                                      ? 'bg-amber-100/70 hover:bg-amber-100 text-stone-950'
                                      : 'bg-amber-500/15 hover:bg-amber-500/20 text-stone-100'
                                    : theme === 'light'
                                      ? 'hover:bg-amber-50/80 text-stone-900'
                                      : 'hover:bg-stone-850/60 text-stone-200'
                              }`}
                              title="Click to highlight and zoom to this feature on the map"
                            >
                              <td
                                className={`py-2 px-3 text-center ${
                                  isFocused ? 'border-l-2 border-l-[#3ecf8e]' : ''
                                }`}
                                onClick={(e) => toggleRowSelection(originalIdx, e)}
                              >
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => {}}
                                  className="accent-amber-500 rounded cursor-pointer"
                                  aria-label={`Select row ${originalIdx + 1}`}
                                />
                              </td>
                              <td className={`py-2 px-3 tabular-nums ${
                                isFocused
                                  ? theme === 'light'
                                    ? 'text-[#146c4d] font-bold'
                                    : 'text-[#3ecf8e] font-bold'
                                  : theme === 'light'
                                    ? 'text-stone-500 group-hover:text-amber-800'
                                    : 'text-stone-500 group-hover:text-amber-400'
                              }`}>
                                {originalIdx + 1}
                              </td>
                              {dataset.fields.map(field => {
                                const isCalculatedCol = field.name.startsWith('surface_') || field.name.startsWith('count_by_') || field.name.includes('_by_');
                                const val = f?.properties?.[field.name];
                                return (
                                  <td 
                                    key={field.name} 
                                    className={`py-2 px-3 max-w-xs truncate tabular-nums ${
                                      isCalculatedCol 
                                        ? (theme === 'light' ? 'text-amber-700 font-bold' : 'text-amber-300 font-semibold')
                                        : (theme === 'light' ? 'text-stone-800' : 'text-stone-300')
                                    }`}
                                  >
                                    {val !== undefined && val !== null ? String(val) : '-'}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                        {pageRowIndices.length === 0 && (
                          <tr>
                            <td
                              colSpan={dataset.fields.length + 2}
                              className="py-6 text-center text-stone-500"
                            >
                              {isFr ? 'Aucun enregistrement ne correspond aux critères.' : 'No matching records found.'}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  ) : (
                    <div className="p-6 text-center text-stone-500 text-xs">
                      No attribute fields in current dataset.
                    </div>
                  )}
                </div>
              )}

              {activeBottomTab === 'metadata' && dataset && (
                <div className="p-4 grid grid-cols-2 md:grid-cols-4 gap-4 text-xs font-mono">
                  <div className="p-3 bg-stone-900/60 rounded-xl border border-stone-800">
                    <span className="text-stone-500 block mb-1">Detected CRS</span>
                    <span className="text-amber-400 font-bold text-sm">{dataset.detectedCRS?.code || 'None'}</span>
                    <p className="text-[10px] text-stone-400 mt-0.5">{dataset.detectedCRS?.name}</p>
                  </div>
                  <div className="p-3 bg-stone-900/60 rounded-xl border border-stone-800">
                    <span className="text-stone-500 block mb-1">Geometry Type</span>
                    <span className="text-[#F4F8F2] font-bold text-sm">{dataset.geometryType}</span>
                    <p className="text-[10px] text-stone-400 mt-0.5">{dataset.featureCount} spatial records</p>
                  </div>
                  <div className="p-3 bg-stone-900/60 rounded-xl border border-stone-800">
                    <span className="text-stone-500 block mb-1">Spatial Extent [MinX, MinY]</span>
                    <span className="text-stone-200 font-semibold tabular-nums">{dataset.bounds[0].toFixed(4)}, {dataset.bounds[1].toFixed(4)}</span>
                  </div>
                  <div className="p-3 bg-stone-900/60 rounded-xl border border-stone-800">
                    <span className="text-stone-500 block mb-1">Spatial Extent [MaxX, MaxY]</span>
                    <span className="text-stone-200 font-semibold tabular-nums">{dataset.bounds[2].toFixed(4)}, {dataset.bounds[3].toFixed(4)}</span>
                  </div>
                </div>
              )}

              {activeBottomTab === 'validation' && (
                <div className="p-4 space-y-2">
                  {dataset?.validationIssues && dataset.validationIssues.length > 0 ? (
                    dataset.validationIssues.map((issue, idx) => (
                      <div
                        key={idx}
                        className={`p-3 rounded-xl border flex items-start space-x-2 text-xs ${
                          issue.severity === 'error'
                            ? 'bg-rose-950/40 border-rose-800/60 text-rose-300'
                            : 'bg-amber-950/40 border-amber-800/60 text-amber-300'
                        }`}
                      >
                        <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                        <div>
                          <span className="font-mono font-bold uppercase">{issue.code}: </span>
                          <span>{issue.message}</span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="flex items-center space-x-2 text-emerald-400 text-xs p-4 bg-emerald-950/30 border border-emerald-800/50 rounded-xl">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>All geometry validity and CRS boundary checks passed successfully. Zero topological kinks detected.</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
