/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Plus,
  Pencil,
  Eye,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Download,
  Upload,
  Printer,
  Bookmark,
  FileImage,
  FileSpreadsheet,
  Map as MapIcon,
  BarChart3,
  Hash,
  X,
  Check,
  Sparkles,
} from 'lucide-react';
import { SpatialDataset } from '../types/gis';
import {
  CHART_PALETTES,
  ChartAggregation,
  ChartConfig,
  ChartPaletteId,
  ChartSortOrder,
  ChartType,
  buildChartSeries,
  exportChartDataCsv,
  exportChartPng,
  exportChartSvg,
  formatMetricValue,
  profileDataset,
} from '../core/edaEngine';
import { ExploratoryChartCanvas } from './ExploratoryChartCanvas';
import { SAVED_CHARTS_KEY, SavedChartItem } from './ExploratoryStudio';
import { DashboardBasemapId, DashboardMapWidget } from './DashboardMapWidget';
import { UiSelect } from './UiSelect';
import { useTheme } from '../core/theme';
import { useI18n } from '../core/i18n';

export type WidgetSpan = 4 | 6 | 8 | 12; // 12-col grid: 1/3, 1/2, 2/3, Full
export type WidgetType = 'kpi' | 'chart' | 'map';
export type KpiMetric =
  | 'count'
  | 'sum'
  | 'avg'
  | 'min'
  | 'max'
  | 'distinct'
  | 'null_pct'
  | 'completeness_pct';

export interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  subtitle?: string;
  span: WidgetSpan;
  datasetId?: string;
  // KPI options
  kpiMetric?: KpiMetric;
  kpiField?: string;
  kpiPrefix?: string;
  kpiSuffix?: string;
  kpiDecimals?: number;
  accentColor?: string;
  // Chart options
  chartConfig?: ChartConfig;
  // Map options
  basemap?: DashboardBasemapId;
  mapHeight?: 'compact' | 'standard' | 'tall';
}

interface DashboardState {
  title: string;
  subtitle: string;
  activePresetId: PresetId;
  widgets: DashboardWidget[];
}

type PresetId = 'executive' | 'map_split' | 'quality_audit' | 'charts_wall' | 'custom';

const STORAGE_KEY = 'omnigeo_dashboard_state_v1';

const PRESET_OPTIONS: Array<{ id: Exclude<PresetId, 'custom'>; label: string; desc: string }> = [
  { id: 'executive', label: 'Executive Overview', desc: '4 KPIs, live map, and 2 analytical charts' },
  { id: 'map_split', label: 'Map & Analytics Split', desc: 'Prominent spatial map paired with metrics & charts' },
  { id: 'quality_audit', label: 'Data Quality Audit', desc: 'Completeness indicators, null audit, and distributions' },
  { id: 'charts_wall', label: 'KPI & Charts Wall', desc: 'Compact indicators above a 4-chart gallery' },
];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function getFields(dataset: SpatialDataset | null) {
  const all = dataset?.fields.map((f) => f.name) || [];
  const cat = dataset?.fields.find((f) => f.type === 'string')?.name || all[0] || '';
  const nums = dataset?.fields.filter((f) => f.type === 'number').map((f) => f.name) || [];
  const num1 = nums[0] || '';
  const num2 = nums[1] || num1;
  return { all, cat, nums, num1, num2 };
}

function makeChartConfig(
  title: string,
  dataset: SpatialDataset | null,
  chartType: ChartType,
  xField: string,
  yField: string,
  aggregation: ChartAggregation,
  paletteId: ChartPaletteId,
  sortBy: ChartSortOrder = 'desc',
  topN: number | 'all' = 10,
): ChartConfig {
  return {
    id: makeId('dchart'),
    title,
    subtitle: dataset?.name || '',
    chartType,
    xField,
    yField,
    aggregation,
    sortBy,
    topN,
    histogramBins: 12,
    paletteId,
    xAxisLabel: '',
    yAxisLabel: '',
    showLegend: chartType === 'pie' || chartType === 'donut',
    showGrid: true,
    showDataLabels: false,
    showTrendline: chartType === 'scatter',
    filterQuery: '',
  };
}

function buildPresetState(presetId: Exclude<PresetId, 'custom'>, dataset: SpatialDataset | null): DashboardState {
  const { all, cat, nums, num1, num2 } = getFields(dataset);
  const dsId = dataset?.id;
  const dsName = dataset?.name || 'Workspace';
  const cat2 = all.find((f) => f !== cat && !nums.includes(f)) || cat;

  if (presetId === 'map_split') {
    return {
      title: `${dsName} — Spatial Briefing`,
      subtitle: 'Live map view paired with core metrics and breakdown charts',
      activePresetId: 'map_split',
      widgets: [
        {
          id: makeId('w'),
          type: 'map',
          title: 'Spatial Coverage',
          subtitle: dataset?.detectedCRS?.code || 'EPSG:4326',
          span: 8,
          datasetId: dsId,
          basemap: 'positron',
          mapHeight: 'tall',
          accentColor: '#3ecf8e',
        },
        {
          id: makeId('w'),
          type: 'kpi',
          title: 'Total Records',
          span: 4,
          datasetId: dsId,
          kpiMetric: 'count',
          kpiDecimals: 0,
          accentColor: '#3ecf8e',
        },
        {
          id: makeId('w'),
          type: 'kpi',
          title: 'Data Completeness',
          span: 4,
          datasetId: dsId,
          kpiMetric: 'completeness_pct',
          kpiSuffix: '%',
          kpiDecimals: 1,
          accentColor: '#24b47e',
        },
        {
          id: makeId('w'),
          type: 'kpi',
          title: num1 ? `Average ${num1}` : `Distinct ${cat || 'values'}`,
          span: 4,
          datasetId: dsId,
          kpiMetric: num1 ? 'avg' : 'distinct',
          kpiField: num1 || cat,
          kpiDecimals: num1 ? 2 : 0,
          accentColor: '#054cff',
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: num1 && cat ? `${num1} by ${cat}` : `Records by ${cat || 'Group'}`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            num1 && cat ? `${num1} by ${cat}` : `Records by ${cat || 'Group'}`,
            dataset,
            'bar',
            cat,
            num1,
            num1 ? 'sum' : 'count',
            'contour',
          ),
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: `Share by ${cat2 || cat || 'Category'}`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            `Share by ${cat2 || cat || 'Category'}`,
            dataset,
            'donut',
            cat2 || cat,
            num1,
            'count',
            'ocean',
            'desc',
            8,
          ),
        },
      ],
    };
  }

  if (presetId === 'quality_audit') {
    return {
      title: `${dsName} — Quality Audit`,
      subtitle: 'Completeness, null ratios, distinct cardinality, and numeric distributions',
      activePresetId: 'quality_audit',
      widgets: [
        {
          id: makeId('w'),
          type: 'kpi',
          title: 'Overall Completeness',
          span: 4,
          datasetId: dsId,
          kpiMetric: 'completeness_pct',
          kpiSuffix: '%',
          kpiDecimals: 1,
          accentColor: '#3ecf8e',
        },
        {
          id: makeId('w'),
          type: 'kpi',
          title: cat ? `Null % (${cat})` : 'Null Percentage',
          span: 4,
          datasetId: dsId,
          kpiMetric: 'null_pct',
          kpiField: cat,
          kpiSuffix: '%',
          kpiDecimals: 1,
          accentColor: '#c2410c',
        },
        {
          id: makeId('w'),
          type: 'kpi',
          title: cat ? `Distinct ${cat}` : 'Total Records',
          span: 4,
          datasetId: dsId,
          kpiMetric: cat ? 'distinct' : 'count',
          kpiField: cat,
          kpiDecimals: 0,
          accentColor: '#644fc1',
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: num1 ? `Distribution of ${num1}` : `Top values in ${cat}`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            num1 ? `Distribution of ${num1}` : `Top values in ${cat}`,
            dataset,
            num1 ? 'histogram' : 'horizontal_bar',
            num1 || cat,
            num1,
            'count',
            'nord',
          ),
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: `Frequency by ${cat || 'Category'}`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            `Frequency by ${cat || 'Category'}`,
            dataset,
            'horizontal_bar',
            cat,
            '',
            'count',
            'forest',
            'desc',
            12,
          ),
        },
      ],
    };
  }

  if (presetId === 'charts_wall') {
    return {
      title: `${dsName} — Analytics Wall`,
      subtitle: 'Multi-chart comparison board for presentations and reporting',
      activePresetId: 'charts_wall',
      widgets: [
        {
          id: makeId('w'),
          type: 'kpi',
          title: 'Total Records',
          span: 4,
          datasetId: dsId,
          kpiMetric: 'count',
          kpiDecimals: 0,
          accentColor: '#3ecf8e',
        },
        {
          id: makeId('w'),
          type: 'kpi',
          title: num1 ? `Sum of ${num1}` : `Distinct ${cat || 'Values'}`,
          span: 4,
          datasetId: dsId,
          kpiMetric: num1 ? 'sum' : 'distinct',
          kpiField: num1 || cat,
          kpiDecimals: num1 ? 1 : 0,
          accentColor: '#0284c7',
        },
        {
          id: makeId('w'),
          type: 'kpi',
          title: 'Completeness',
          span: 4,
          datasetId: dsId,
          kpiMetric: 'completeness_pct',
          kpiSuffix: '%',
          kpiDecimals: 1,
          accentColor: '#24b47e',
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: num1 && cat ? `${num1} by ${cat}` : `Count by ${cat}`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            num1 && cat ? `${num1} by ${cat}` : `Count by ${cat}`,
            dataset,
            'bar',
            cat,
            num1,
            num1 ? 'sum' : 'count',
            'contour',
          ),
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: `Composition (${cat2 || cat})`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            `Composition (${cat2 || cat})`,
            dataset,
            'donut',
            cat2 || cat,
            num1,
            'count',
            'okabe_ito',
            'desc',
            8,
          ),
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: num1 ? `Trend of ${num1}` : `Volume by ${cat}`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            num1 ? `Trend of ${num1}` : `Volume by ${cat}`,
            dataset,
            'area',
            cat,
            num1,
            num1 ? 'avg' : 'count',
            'atlas',
            'label_asc',
            18,
          ),
        },
        {
          id: makeId('w'),
          type: 'chart',
          title: num1 && num2 && num1 !== num2 ? `${num2} vs ${num1}` : num1 ? `Histogram of ${num1}` : `Top ${cat}`,
          span: 6,
          datasetId: dsId,
          chartConfig: makeChartConfig(
            num1 && num2 && num1 !== num2 ? `${num2} vs ${num1}` : num1 ? `Histogram of ${num1}` : `Top ${cat}`,
            dataset,
            num1 && num2 && num1 !== num2 ? 'scatter' : num1 ? 'histogram' : 'horizontal_bar',
            num1 || cat,
            num2 || num1,
            'count',
            'berry',
          ),
        },
      ],
    };
  }

  // Default: Executive Overview
  return {
    title: `${dsName} — Executive Overview`,
    subtitle: 'Interactive indicators, live spatial map, and key breakdowns',
    activePresetId: 'executive',
    widgets: [
      {
        id: makeId('w'),
        type: 'kpi',
        title: 'Total Records',
        span: 4,
        datasetId: dsId,
        kpiMetric: 'count',
        kpiDecimals: 0,
        accentColor: '#3ecf8e',
      },
      {
        id: makeId('w'),
        type: 'kpi',
        title: num1 ? `Sum (${num1})` : `Distinct (${cat || 'field'})`,
        span: 4,
        datasetId: dsId,
        kpiMetric: num1 ? 'sum' : 'distinct',
        kpiField: num1 || cat,
        kpiDecimals: num1 ? 1 : 0,
        accentColor: '#171717',
      },
      {
        id: makeId('w'),
        type: 'kpi',
        title: 'Completeness',
        span: 4,
        datasetId: dsId,
        kpiMetric: 'completeness_pct',
        kpiSuffix: '%',
        kpiDecimals: 1,
        accentColor: '#24b47e',
      },
      {
        id: makeId('w'),
        type: 'map',
        title: 'Live Layer Map',
        subtitle: dataset?.detectedCRS?.code || 'EPSG:4326',
        span: 8,
        datasetId: dsId,
        basemap: 'positron',
        mapHeight: 'standard',
        accentColor: '#3ecf8e',
      },
      {
        id: makeId('w'),
        type: 'chart',
        title: `Share by ${cat || 'Category'}`,
        span: 4,
        datasetId: dsId,
        chartConfig: makeChartConfig(
          `Share by ${cat || 'Category'}`,
          dataset,
          'donut',
          cat,
          num1,
          'count',
          'forest',
          'desc',
          6,
        ),
      },
      {
        id: makeId('w'),
        type: 'chart',
        title: num1 && cat ? `${num1} by ${cat}` : `Records by ${cat || 'Group'}`,
        span: 12,
        datasetId: dsId,
        chartConfig: makeChartConfig(
          num1 && cat ? `${num1} by ${cat}` : `Records by ${cat || 'Group'}`,
          dataset,
          'bar',
          cat,
          num1,
          num1 ? 'sum' : 'count',
          'contour',
          'desc',
          12,
        ),
      },
    ],
  };
}

function loadSavedDashboard(): DashboardState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.widgets)) {
      return parsed as DashboardState;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function loadSavedChartsFromStorage(): SavedChartItem[] {
  try {
    const raw = localStorage.getItem(SAVED_CHARTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function computeKpiValue(dataset: SpatialDataset | null, widget: DashboardWidget): string {
  if (!dataset) return '—';
  const metric = widget.kpiMetric || 'count';
  const features = dataset.geojson?.features || [];
  const total = features.length;
  const decimals = widget.kpiDecimals ?? (metric === 'count' || metric === 'distinct' ? 0 : 2);
  let value: number | null = null;

  if (metric === 'count') {
    value = total;
  } else if (metric === 'completeness_pct') {
    const prof = profileDataset(dataset);
    value = prof.completenessPct;
  } else if (widget.kpiField) {
    const field = widget.kpiField;
    if (metric === 'null_pct') {
      let nulls = 0;
      for (let i = 0; i < total; i++) {
        const v = features[i]?.properties?.[field];
        if (v === null || v === undefined || String(v).trim() === '') nulls++;
      }
      value = total > 0 ? (nulls / total) * 100 : 0;
    } else if (metric === 'distinct') {
      const seen = new Set<string>();
      for (let i = 0; i < total; i++) {
        const v = features[i]?.properties?.[field];
        if (v !== null && v !== undefined && String(v).trim() !== '') {
          seen.add(String(v).trim());
          if (seen.size >= 50000) break;
        }
      }
      value = seen.size;
    } else {
      let sum = 0;
      let count = 0;
      let min = Infinity;
      let max = -Infinity;
      for (let i = 0; i < total; i++) {
        const raw = features[i]?.properties?.[field];
        const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(',', '.').trim());
        if (Number.isFinite(n)) {
          sum += n;
          count++;
          if (n < min) min = n;
          if (n > max) max = n;
        }
      }
      if (count > 0) {
        if (metric === 'sum') value = sum;
        else if (metric === 'avg') value = sum / count;
        else if (metric === 'min') value = min;
        else if (metric === 'max') value = max;
      }
    }
  }

  if (value === null || !Number.isFinite(value)) return '—';
  const formatted =
    Math.abs(value) >= 10000 && decimals === 0
      ? Math.round(value).toLocaleString()
      : formatMetricValue(value, decimals);
  return `${widget.kpiPrefix || ''}${formatted}${widget.kpiSuffix || ''}`;
}

function getSpanClass(span: WidgetSpan): string {
  switch (span) {
    case 4:
      return 'lg:col-span-4';
    case 6:
      return 'lg:col-span-6';
    case 8:
      return 'lg:col-span-8';
    case 12:
    default:
      return 'lg:col-span-12';
  }
}

interface DashboardStudioProps {
  datasets: SpatialDataset[];
  selectedDatasetId: string | null;
  onSelectDataset: (datasetId: string) => void;
  onOpenFullMap: (datasetId: string) => void;
  onGoToWorkspace: () => void;
  onGoToExplore: () => void;
}

export const DashboardStudio: React.FC<DashboardStudioProps> = ({
  datasets,
  selectedDatasetId,
  onSelectDataset,
  onOpenFullMap,
  onGoToWorkspace,
  onGoToExplore,
}) => {
  const { theme } = useTheme();
  const { lang } = useI18n();
  const isLight = theme === 'light';

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) || datasets[0] || null,
    [datasets, selectedDatasetId],
  );

  const [state, setState] = useState<DashboardState>(() => {
    const saved = loadSavedDashboard();
    if (saved && saved.widgets.length > 0) return saved;
    return buildPresetState('executive', activeDataset);
  });

  const [editMode, setEditMode] = useState(true);
  const [selectedPreset, setSelectedPreset] = useState<Exclude<PresetId, 'custom'>>(
    state.activePresetId === 'custom' ? 'executive' : state.activePresetId,
  );
  const [editingWidgetId, setEditingWidgetId] = useState<string | null>(null);
  const [isSavedChartsPickerOpen, setIsSavedChartsPickerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const chartSvgRefs = useRef<Record<string, SVGSVGElement | null>>({});

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore quota */
    }
  }, [state]);

  // Keep widgets bound to an existing dataset when first loaded with empty datasetId
  const initializedWithDataRef = useRef(false);
  useEffect(() => {
    if (!activeDataset || initializedWithDataRef.current) return;
    const saved = loadSavedDashboard();
    if (!saved) {
      initializedWithDataRef.current = true;
      setState(buildPresetState('executive', activeDataset));
    } else {
      initializedWithDataRef.current = true;
    }
  }, [activeDataset]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 2600);
  };

  const resolveDataset = (dsId?: string) =>
    datasets.find((d) => d.id === dsId) || activeDataset || null;

  const handleApplyPreset = (presetId: Exclude<PresetId, 'custom'>) => {
    setSelectedPreset(presetId);
    setState(buildPresetState(presetId, activeDataset));
    setEditingWidgetId(null);
    showNotice(lang === 'fr' ? 'Modèle appliqué.' : 'Preset applied.');
  };

  const handleAddWidget = (type: WidgetType) => {
    const { cat, num1 } = getFields(activeDataset);
    const id = makeId('w');
    let widget: DashboardWidget;
    if (type === 'kpi') {
      widget = {
        id,
        type: 'kpi',
        title: num1 ? `Average ${num1}` : 'Total Records',
        span: 4,
        datasetId: activeDataset?.id,
        kpiMetric: num1 ? 'avg' : 'count',
        kpiField: num1 || undefined,
        kpiDecimals: num1 ? 2 : 0,
        accentColor: '#3ecf8e',
      };
    } else if (type === 'map') {
      widget = {
        id,
        type: 'map',
        title: activeDataset?.name || 'Interactive Map',
        subtitle: activeDataset?.detectedCRS?.code || 'EPSG:4326',
        span: 8,
        datasetId: activeDataset?.id,
        basemap: 'positron',
        mapHeight: 'standard',
        accentColor: '#3ecf8e',
      };
    } else {
      widget = {
        id,
        type: 'chart',
        title: num1 && cat ? `${num1} by ${cat}` : `Records by ${cat || 'Category'}`,
        span: 6,
        datasetId: activeDataset?.id,
        chartConfig: makeChartConfig(
          num1 && cat ? `${num1} by ${cat}` : `Records by ${cat || 'Category'}`,
          activeDataset,
          'bar',
          cat,
          num1,
          num1 ? 'sum' : 'count',
          'contour',
        ),
      };
    }
    setState((prev) => ({
      ...prev,
      activePresetId: 'custom',
      widgets: [...prev.widgets, widget],
    }));
    setEditingWidgetId(id);
  };

  const handleImportSavedChart = (item: SavedChartItem) => {
    const id = makeId('w');
    setState((prev) => ({
      ...prev,
      activePresetId: 'custom',
      widgets: [
        ...prev.widgets,
        {
          id,
          type: 'chart',
          title: item.config.title || 'Saved Chart',
          subtitle: item.datasetName,
          span: 6,
          datasetId: item.datasetId,
          chartConfig: { ...item.config, id: makeId('dchart') },
        },
      ],
    }));
    setIsSavedChartsPickerOpen(false);
    showNotice(lang === 'fr' ? 'Graphique ajouté au tableau.' : 'Saved chart added.');
  };

  const updateWidget = (id: string, patch: Partial<DashboardWidget>) => {
    setState((prev) => ({
      ...prev,
      activePresetId: 'custom',
      widgets: prev.widgets.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    }));
  };

  const moveWidget = (index: number, delta: -1 | 1) => {
    setState((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.widgets.length) return prev;
      const next = [...prev.widgets];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, activePresetId: 'custom', widgets: next };
    });
  };

  const removeWidget = (id: string) => {
    setState((prev) => ({
      ...prev,
      activePresetId: 'custom',
      widgets: prev.widgets.filter((w) => w.id !== id),
    }));
    if (editingWidgetId === id) setEditingWidgetId(null);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.title || 'dashboard').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Dashboard JSON exported.');
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed && Array.isArray(parsed.widgets)) {
          setState(parsed as DashboardState);
          showNotice('Dashboard imported.');
        } else {
          showNotice('Invalid dashboard JSON file.');
        }
      } catch {
        showNotice('Could not parse JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const editingWidget = useMemo(
    () => state.widgets.find((w) => w.id === editingWidgetId) || null,
    [state.widgets, editingWidgetId],
  );

  const savedCharts = useMemo(() => (isSavedChartsPickerOpen ? loadSavedChartsFromStorage() : []), [isSavedChartsPickerOpen]);

  const surfaceClass = isLight ? 'bg-white border-[#dfdfdf]' : 'bg-[#202020] border-[#2e2e2e]';
  const inputClass = `w-full h-8 rounded-[6px] border px-2.5 text-xs focus:outline-none focus:border-[#3ecf8e] transition-colors ${
    isLight
      ? 'bg-white border-[#dfdfdf] text-[#171717] placeholder:text-[#9a9a9a]'
      : 'bg-[#1c1c1c] border-[#363636] text-white placeholder:text-[#707070]'
  }`;

  if (datasets.length === 0) {
    return (
      <div className={`flex-1 flex flex-col items-center justify-center p-8 text-center ${isLight ? 'bg-white text-[#171717]' : 'bg-[#1c1c1c] text-white'}`}>
        <div className="max-w-md space-y-4">
          <div className={`mx-auto w-12 h-12 rounded-[8px] border flex items-center justify-center ${surfaceClass}`}>
            <LayoutDashboard className="w-6 h-6 text-[#24b47e]" />
          </div>
          <h2 className="font-display text-xl font-medium tracking-[-0.02em]">
            {lang === 'fr' ? 'Construisez votre tableau de bord interactif' : 'Build your interactive dashboard'}
          </h2>
          <p className={`text-sm leading-relaxed ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
            {lang === 'fr'
              ? 'Importez vos couches SIG ou tables CSV/Excel pour afficher la carte, les indicateurs KPI et vos graphiques personnalisés dans une vue modifiable avec modèles.'
              : 'Import spatial layers or CSV/Excel tables to combine live maps, KPI indicators, and custom charts inside an editable dashboard with ready-made presets.'}
          </p>
          <button
            type="button"
            onClick={onGoToWorkspace}
            className="inline-flex items-center gap-2 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] px-5 py-2.5 text-xs font-medium transition-colors"
          >
            <Upload className="w-4 h-4" />
            <span>{lang === 'fr' ? 'Importer des données' : 'Import datasets'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex-1 min-h-0 flex flex-col overflow-hidden ${isLight ? 'bg-[#fafafa] text-[#171717]' : 'bg-[#1c1c1c] text-white'}`}>
      {/* Top Toolbar */}
      <div className={`shrink-0 border-b px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 ${surfaceClass}`}>
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="w-[210px]">
            <UiSelect
              compact
              value={activeDataset?.id || ''}
              onChange={(id) => onSelectDataset(id)}
              ariaLabel="Primary dataset"
              options={datasets.map((d) => ({
                value: d.id,
                label: d.name,
                sublabel: `${d.featureCount.toLocaleString()} rows`,
              }))}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <div className="w-[196px]">
              <UiSelect
                compact
                value={selectedPreset}
                onChange={(val) => setSelectedPreset(val as Exclude<PresetId, 'custom'>)}
                ariaLabel="Dashboard preset"
                options={PRESET_OPTIONS.map((p) => ({
                  value: p.id,
                  label: p.label,
                  sublabel: p.desc,
                }))}
              />
            </div>
            <button
              type="button"
              onClick={() => handleApplyPreset(selectedPreset)}
              className={`h-8 px-3 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                isLight
                  ? 'border-[#dfdfdf] bg-white text-[#171717] hover:bg-[#fafafa]'
                  : 'border-[#363636] bg-[#1c1c1c] text-white hover:bg-[#2a2a2a]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#24b47e]" />
              <span>{lang === 'fr' ? 'Appliquer' : 'Apply Preset'}</span>
            </button>
          </div>

          {notice && (
            <span className="text-xs font-medium text-[#24b47e]">{notice}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditMode((m) => !m)}
            className={`h-8 px-3 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              editMode
                ? 'bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717]'
                : isLight
                  ? 'border border-[#dfdfdf] bg-white text-[#171717] hover:bg-[#fafafa]'
                  : 'border border-[#363636] bg-[#1c1c1c] text-white hover:bg-[#2a2a2a]'
            }`}
          >
            {editMode ? <Eye className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
            <span>{editMode ? (lang === 'fr' ? 'Mode Vue' : 'View Mode') : (lang === 'fr' ? 'Éditer' : 'Edit Layout')}</span>
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            title="Export dashboard JSON"
            className={`h-8 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]'}`}
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">JSON</span>
          </button>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            title="Import dashboard JSON"
            className={`h-8 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]'}`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{lang === 'fr' ? 'Importer' : 'Import'}</span>
          </button>
          <input ref={importInputRef} type="file" accept="application/json" onChange={handleImportJson} className="hidden" />

          <button
            type="button"
            onClick={() => window.print()}
            title="Print dashboard"
            className={`h-8 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]'}`}
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Add Widgets Bar (visible in Edit mode) */}
      {editMode && (
        <div className={`shrink-0 border-b px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 ${
          isLight ? 'bg-white/80 border-[#ededed]' : 'bg-[#1c1c1c] border-[#2e2e2e]'
        }`}>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className={`font-mono text-[10.5px] uppercase tracking-wider me-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
              {lang === 'fr' ? 'Ajouter' : 'Add widget'}
            </span>
            <button
              type="button"
              onClick={() => handleAddWidget('kpi')}
              className={`h-7 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]'}`}
            >
              <Hash className="w-3 h-3 text-[#24b47e]" />
              <span>KPI</span>
            </button>
            <button
              type="button"
              onClick={() => handleAddWidget('chart')}
              className={`h-7 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]'}`}
            >
              <BarChart3 className="w-3 h-3 text-[#24b47e]" />
              <span>Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setIsSavedChartsPickerOpen(true)}
              className={`h-7 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]'}`}
            >
              <Bookmark className="w-3 h-3 text-[#24b47e]" />
              <span>{lang === 'fr' ? 'Graphique sauvé' : 'Saved Chart'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleAddWidget('map')}
              className={`h-7 px-2.5 rounded-[6px] border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#fafafa]' : 'hover:bg-[#2a2a2a]'}`}
            >
              <MapIcon className="w-3 h-3 text-[#24b47e]" />
              <span>Map</span>
            </button>
          </div>
          <span className={`text-[11px] font-mono ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
            {state.widgets.length} widgets
          </span>
        </div>
      )}

      {/* Scrollable Dashboard Canvas */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5">
        {/* Editable Dashboard Title Block */}
        <div className="flex flex-col gap-1">
          {editMode ? (
            <>
              <input
                type="text"
                value={state.title}
                onChange={(e) => setState((prev) => ({ ...prev, title: e.target.value }))}
                aria-label="Dashboard title"
                className={`bg-transparent font-display text-2xl font-medium tracking-[-0.025em] focus:outline-none border-b border-transparent focus:border-[#3ecf8e] pb-0.5 max-w-3xl ${
                  isLight ? 'text-[#171717]' : 'text-white'
                }`}
              />
              <input
                type="text"
                value={state.subtitle}
                onChange={(e) => setState((prev) => ({ ...prev, subtitle: e.target.value }))}
                aria-label="Dashboard subtitle"
                placeholder="Add a description or source note..."
                className={`bg-transparent text-xs focus:outline-none border-b border-transparent focus:border-[#3ecf8e] pb-0.5 max-w-3xl ${
                  isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'
                }`}
              />
            </>
          ) : (
            <>
              <h2 className="font-display text-2xl font-medium tracking-[-0.025em]">{state.title}</h2>
              {state.subtitle && (
                <p className={`text-xs ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>{state.subtitle}</p>
              )}
            </>
          )}
        </div>

        {/* 12-Column Responsive Widget Grid */}
        {state.widgets.length === 0 ? (
          <div className={`rounded-[8px] border p-12 text-center space-y-3 ${surfaceClass}`}>
            <p className={`text-sm ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
              This dashboard has no widgets yet. Add a KPI, Chart, Map, or apply a preset above.
            </p>
            <button
              type="button"
              onClick={() => handleApplyPreset('executive')}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] text-xs font-medium"
            >
              <Sparkles className="w-4 h-4" />
              <span>Load Executive Overview</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {state.widgets.map((widget, index) => {
              const ds = resolveDataset(widget.datasetId);
              const chartRes =
                widget.type === 'chart' && ds && widget.chartConfig
                  ? buildChartSeries(ds, widget.chartConfig)
                  : null;

              return (
                <section
                  key={widget.id}
                  className={`${getSpanClass(widget.span)} rounded-[8px] border flex flex-col overflow-hidden transition-colors ${surfaceClass}`}
                >
                  {/* Widget Header */}
                  <div className={`px-4 py-2.5 border-b flex items-center justify-between gap-2 ${
                    isLight ? 'border-[#ededed]' : 'border-[#2e2e2e]'
                  }`}>
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-medium truncate leading-tight">{widget.title}</h3>
                      {widget.subtitle && (
                        <p className={`text-[11px] font-mono truncate ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
                          {widget.subtitle}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {widget.type === 'chart' && chartRes && (
                        <>
                          <button
                            type="button"
                            title="Export PNG"
                            onClick={async () => {
                              const svg = chartSvgRefs.current[widget.id];
                              if (svg) {
                                await exportChartPng(svg, widget.title || 'chart', 2, isLight ? '#FFFFFF' : '#1c1c1c');
                                showNotice('PNG exported.');
                              }
                            }}
                            className={`grid place-items-center w-6 h-6 rounded-[4px] transition-colors ${
                              isLight ? 'text-[#707070] hover:bg-[#fafafa] hover:text-[#171717]' : 'text-[#9a9a9a] hover:bg-[#2a2a2a] hover:text-white'
                            }`}
                          >
                            <FileImage className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Export SVG"
                            onClick={() => {
                              const svg = chartSvgRefs.current[widget.id];
                              if (svg) {
                                exportChartSvg(svg, widget.title || 'chart');
                                showNotice('SVG exported.');
                              }
                            }}
                            className={`grid place-items-center w-6 h-6 rounded-[4px] transition-colors ${
                              isLight ? 'text-[#707070] hover:bg-[#fafafa] hover:text-[#171717]' : 'text-[#9a9a9a] hover:bg-[#2a2a2a] hover:text-white'
                            }`}
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Export CSV"
                            onClick={() => {
                              exportChartDataCsv(chartRes, widget.title || 'chart');
                              showNotice('CSV exported.');
                            }}
                            className={`grid place-items-center w-6 h-6 rounded-[4px] transition-colors ${
                              isLight ? 'text-[#707070] hover:bg-[#fafafa] hover:text-[#171717]' : 'text-[#9a9a9a] hover:bg-[#2a2a2a] hover:text-white'
                            }`}
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}

                      {editMode && (
                        <>
                          <div className="w-[68px]">
                            <UiSelect
                              compact
                              value={String(widget.span)}
                              onChange={(val) => updateWidget(widget.id, { span: Number(val) as WidgetSpan })}
                              ariaLabel="Widget width"
                              options={[
                                { value: '4', label: '1/3' },
                                { value: '6', label: '1/2' },
                                { value: '8', label: '2/3' },
                                { value: '12', label: 'Full' },
                              ]}
                            />
                          </div>
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveWidget(index, -1)}
                            title="Move earlier"
                            className={`grid place-items-center w-6 h-6 rounded-[4px] disabled:opacity-30 ${
                              isLight ? 'hover:bg-[#fafafa] text-[#525252]' : 'hover:bg-[#2a2a2a] text-[#a3a3a3]'
                            }`}
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={index === state.widgets.length - 1}
                            onClick={() => moveWidget(index, 1)}
                            title="Move later"
                            className={`grid place-items-center w-6 h-6 rounded-[4px] disabled:opacity-30 ${
                              isLight ? 'hover:bg-[#fafafa] text-[#525252]' : 'hover:bg-[#2a2a2a] text-[#a3a3a3]'
                            }`}
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingWidgetId(widget.id)}
                            title="Edit widget"
                            className={`grid place-items-center w-6 h-6 rounded-[4px] ${
                              isLight ? 'hover:bg-[#fafafa] text-[#171717]' : 'hover:bg-[#2a2a2a] text-white'
                            }`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeWidget(widget.id)}
                            title="Remove widget"
                            className="grid place-items-center w-6 h-6 rounded-[4px] text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Widget Body */}
                  <div className="p-4 flex-1 flex flex-col justify-center">
                    {widget.type === 'kpi' && (
                      <div className="space-y-2">
                        <div className="flex items-baseline gap-2.5">
                          <span
                            className="w-2.5 h-2.5 rounded-[2px] shrink-0 self-center"
                            style={{ backgroundColor: widget.accentColor || '#3ecf8e' }}
                          />
                          <div className="font-mono text-3xl font-medium tracking-[-0.02em] tabular-nums">
                            {computeKpiValue(ds, widget)}
                          </div>
                        </div>
                        <div className={`text-[11px] font-mono ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
                          {ds ? ds.name : 'No dataset'}
                          {widget.kpiField ? ` · ${widget.kpiField}` : ''}
                          {` · ${widget.kpiMetric || 'count'}`}
                        </div>
                      </div>
                    )}

                    {widget.type === 'map' && (
                      <DashboardMapWidget
                        dataset={ds}
                        basemap={widget.basemap || 'positron'}
                        accentColor={widget.accentColor || '#3ecf8e'}
                        onChangeBasemap={(next) => updateWidget(widget.id, { basemap: next })}
                        onOpenFullMap={onOpenFullMap}
                        heightClass={
                          widget.mapHeight === 'compact'
                            ? 'h-[260px]'
                            : widget.mapHeight === 'tall'
                              ? 'h-[440px]'
                              : 'h-[340px]'
                        }
                      />
                    )}

                    {widget.type === 'chart' && widget.chartConfig && chartRes && (
                      <div className="w-full">
                        <ExploratoryChartCanvas
                          ref={(el) => {
                            chartSvgRefs.current[widget.id] = el;
                          }}
                          config={widget.chartConfig}
                          result={chartRes}
                          theme={theme}
                          exportBg="theme"
                          compact
                        />
                      </div>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Widget Editor Modal */}
      {editingWidget && (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div className={`w-full max-w-lg rounded-[8px] border overflow-hidden shadow-2xl ${surfaceClass}`}>
            <div className={`px-4 py-3 border-b flex items-center justify-between ${isLight ? 'border-[#ededed]' : 'border-[#2e2e2e]'}`}>
              <h3 className="font-display text-sm font-medium">
                Edit {editingWidget.type.toUpperCase()} Widget
              </h3>
              <button
                type="button"
                onClick={() => setEditingWidgetId(null)}
                className="grid place-items-center w-7 h-7 rounded-[6px] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 max-h-[70vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Title</label>
                  <input
                    type="text"
                    value={editingWidget.title}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateWidget(editingWidget.id, {
                        title: val,
                        ...(editingWidget.chartConfig
                          ? { chartConfig: { ...editingWidget.chartConfig, title: val } }
                          : {}),
                      });
                    }}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Dataset</label>
                  <UiSelect
                    compact
                    value={editingWidget.datasetId || activeDataset?.id || ''}
                    onChange={(val) => updateWidget(editingWidget.id, { datasetId: val })}
                    options={datasets.map((d) => ({ value: d.id, label: d.name }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Subtitle</label>
                  <input
                    type="text"
                    value={editingWidget.subtitle || ''}
                    onChange={(e) => updateWidget(editingWidget.id, { subtitle: e.target.value })}
                    className={inputClass}
                    placeholder="Optional note"
                  />
                </div>
                <div>
                  <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Card width</label>
                  <UiSelect
                    compact
                    value={String(editingWidget.span)}
                    onChange={(val) => updateWidget(editingWidget.id, { span: Number(val) as WidgetSpan })}
                    options={[
                      { value: '4', label: '1/3 width (4 cols)' },
                      { value: '6', label: '1/2 width (6 cols)' },
                      { value: '8', label: '2/3 width (8 cols)' },
                      { value: '12', label: 'Full width (12 cols)' },
                    ]}
                  />
                </div>
              </div>

              {/* KPI Specific Fields */}
              {editingWidget.type === 'kpi' && (() => {
                const ds = resolveDataset(editingWidget.datasetId);
                const fields = ds?.fields.map((f) => f.name) || [];
                return (
                  <div className="space-y-3 pt-2 border-t border-[var(--og-line)]">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Metric</label>
                        <UiSelect
                          compact
                          value={editingWidget.kpiMetric || 'count'}
                          onChange={(val) => updateWidget(editingWidget.id, { kpiMetric: val as KpiMetric })}
                          options={[
                            { value: 'count', label: 'Record count' },
                            { value: 'sum', label: 'Sum' },
                            { value: 'avg', label: 'Average' },
                            { value: 'min', label: 'Minimum' },
                            { value: 'max', label: 'Maximum' },
                            { value: 'distinct', label: 'Distinct values' },
                            { value: 'null_pct', label: 'Null %' },
                            { value: 'completeness_pct', label: 'Completeness %' },
                          ]}
                        />
                      </div>
                      {editingWidget.kpiMetric !== 'count' && editingWidget.kpiMetric !== 'completeness_pct' && (
                        <div>
                          <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Column</label>
                          <UiSelect
                            compact
                            value={editingWidget.kpiField || ''}
                            onChange={(val) => updateWidget(editingWidget.id, { kpiField: val })}
                            options={fields.map((f) => ({ value: f, label: f }))}
                          />
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Prefix</label>
                        <input
                          type="text"
                          value={editingWidget.kpiPrefix || ''}
                          onChange={(e) => updateWidget(editingWidget.id, { kpiPrefix: e.target.value })}
                          className={inputClass}
                          placeholder="$"
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Suffix</label>
                        <input
                          type="text"
                          value={editingWidget.kpiSuffix || ''}
                          onChange={(e) => updateWidget(editingWidget.id, { kpiSuffix: e.target.value })}
                          className={inputClass}
                          placeholder="%"
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Decimals</label>
                        <input
                          type="number"
                          min={0}
                          max={4}
                          value={editingWidget.kpiDecimals ?? 1}
                          onChange={(e) => updateWidget(editingWidget.id, { kpiDecimals: Number(e.target.value) })}
                          className={inputClass}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className={`text-[11px] ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Accent color</span>
                      <input
                        type="color"
                        value={editingWidget.accentColor || '#3ecf8e'}
                        onChange={(e) => updateWidget(editingWidget.id, { accentColor: e.target.value })}
                        className="w-7 h-7 rounded-[4px] border border-[#dfdfdf] cursor-pointer p-0 bg-transparent"
                      />
                    </div>
                  </div>
                );
              })()}

              {/* Map Specific Fields */}
              {editingWidget.type === 'map' && (
                <div className="space-y-3 pt-2 border-t border-[var(--og-line)]">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Basemap</label>
                      <UiSelect
                        compact
                        value={editingWidget.basemap || 'positron'}
                        onChange={(val) => updateWidget(editingWidget.id, { basemap: val as DashboardBasemapId })}
                        options={[
                          { value: 'positron', label: 'Light Canvas' },
                          { value: 'dark', label: 'Dark Canvas' },
                          { value: 'osm', label: 'OpenStreetMap' },
                          { value: 'satellite', label: 'Satellite' },
                        ]}
                      />
                    </div>
                    <div>
                      <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Map height</label>
                      <UiSelect
                        compact
                        value={editingWidget.mapHeight || 'standard'}
                        onChange={(val) => updateWidget(editingWidget.id, { mapHeight: val as DashboardWidget['mapHeight'] })}
                        options={[
                          { value: 'compact', label: 'Compact (260px)' },
                          { value: 'standard', label: 'Standard (340px)' },
                          { value: 'tall', label: 'Tall (440px)' },
                        ]}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className={`text-[11px] ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Layer accent color</span>
                    <input
                      type="color"
                      value={editingWidget.accentColor || '#3ecf8e'}
                      onChange={(e) => updateWidget(editingWidget.id, { accentColor: e.target.value })}
                      className="w-7 h-7 rounded-[4px] border border-[#dfdfdf] cursor-pointer p-0 bg-transparent"
                    />
                  </div>
                </div>
              )}

              {/* Chart Specific Fields */}
              {editingWidget.type === 'chart' && editingWidget.chartConfig && (() => {
                const cfg = editingWidget.chartConfig;
                const ds = resolveDataset(editingWidget.datasetId);
                const fields = ds?.fields.map((f) => f.name) || [];
                const numFields = ds?.fields.filter((f) => f.type === 'number').map((f) => f.name) || fields;
                const patchCfg = (p: Partial<ChartConfig>) =>
                  updateWidget(editingWidget.id, { chartConfig: { ...cfg, ...p } });

                return (
                  <div className="space-y-3 pt-2 border-t border-[var(--og-line)]">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Chart type</label>
                        <UiSelect
                          compact
                          value={cfg.chartType}
                          onChange={(val) => patchCfg({ chartType: val as ChartType })}
                          options={[
                            { value: 'bar', label: 'Bar' },
                            { value: 'horizontal_bar', label: 'Horizontal Bar' },
                            { value: 'line', label: 'Line' },
                            { value: 'area', label: 'Area' },
                            { value: 'pie', label: 'Pie' },
                            { value: 'donut', label: 'Donut' },
                            { value: 'histogram', label: 'Histogram' },
                            { value: 'scatter', label: 'Scatter' },
                          ]}
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Aggregation</label>
                        <UiSelect
                          compact
                          value={cfg.aggregation}
                          onChange={(val) => patchCfg({ aggregation: val as ChartAggregation })}
                          options={[
                            { value: 'count', label: 'Count' },
                            { value: 'sum', label: 'Sum' },
                            { value: 'avg', label: 'Average' },
                            { value: 'min', label: 'Min' },
                            { value: 'max', label: 'Max' },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>X / Category</label>
                        <UiSelect
                          compact
                          value={cfg.xField}
                          onChange={(val) => patchCfg({ xField: val })}
                          options={fields.map((f) => ({ value: f, label: f }))}
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Y / Value</label>
                        <UiSelect
                          compact
                          value={cfg.yField}
                          onChange={(val) => patchCfg({ yField: val })}
                          options={numFields.map((f) => ({ value: f, label: f }))}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Palette ({CHART_PALETTES.length})</label>
                        <UiSelect
                          compact
                          value={cfg.paletteId}
                          onChange={(val) => patchCfg({ paletteId: val as ChartPaletteId, customColor: undefined })}
                          options={CHART_PALETTES.map((p) => ({
                            value: p.id,
                            label: p.label,
                            swatches: p.colors.slice(0, 5),
                          }))}
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] mb-1 ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>Custom accent</label>
                        <div className="flex items-center gap-2 h-8">
                          <input
                            type="color"
                            value={cfg.customColor || CHART_PALETTES.find((p) => p.id === cfg.paletteId)?.colors[0] || '#3ecf8e'}
                            onChange={(e) => patchCfg({ customColor: e.target.value })}
                            className="w-8 h-8 rounded-[4px] border border-[#dfdfdf] cursor-pointer p-0 bg-transparent"
                          />
                          {cfg.customColor && (
                            <button
                              type="button"
                              onClick={() => patchCfg({ customColor: undefined })}
                              className="text-[11px] text-[#24b47e] hover:underline"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 pt-1">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cfg.showGrid}
                          onChange={(e) => patchCfg({ showGrid: e.target.checked })}
                          className="accent-[#3ecf8e]"
                        />
                        <span>Grid</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cfg.showLegend}
                          onChange={(e) => patchCfg({ showLegend: e.target.checked })}
                          className="accent-[#3ecf8e]"
                        />
                        <span>Legend</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cfg.showDataLabels}
                          onChange={(e) => patchCfg({ showDataLabels: e.target.checked })}
                          className="accent-[#3ecf8e]"
                        />
                        <span>Data labels</span>
                      </label>
                      {cfg.chartType === 'scatter' && (
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cfg.showTrendline}
                            onChange={(e) => patchCfg({ showTrendline: e.target.checked })}
                            className="accent-[#3ecf8e]"
                          />
                          <span>Trendline</span>
                        </label>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className={`px-4 py-3 border-t flex justify-end ${isLight ? 'border-[#ededed]' : 'border-[#2e2e2e]'}`}>
              <button
                type="button"
                onClick={() => setEditingWidgetId(null)}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] text-xs font-medium"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Done</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Saved Charts Import Modal */}
      {isSavedChartsPickerOpen && (
        <div className="fixed inset-0 z-[220] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4">
          <div className={`w-full max-w-md rounded-[8px] border overflow-hidden shadow-2xl ${surfaceClass}`}>
            <div className={`px-4 py-3 border-b flex items-center justify-between ${isLight ? 'border-[#ededed]' : 'border-[#2e2e2e]'}`}>
              <h3 className="font-display text-sm font-medium">Add from Saved Charts</h3>
              <button
                type="button"
                onClick={() => setIsSavedChartsPickerOpen(false)}
                className="grid place-items-center w-7 h-7 rounded-[6px] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-1.5 max-h-80 overflow-y-auto">
              {savedCharts.length === 0 ? (
                <div className="p-6 text-center space-y-3">
                  <p className={`text-xs ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
                    No saved charts yet. Create one in Explore &amp; Charts and click Save chart.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsSavedChartsPickerOpen(false);
                      onGoToExplore();
                    }}
                    className="h-8 px-3 rounded-[6px] bg-[#3ecf8e] hover:bg-[#24b47e] text-[#171717] text-xs font-medium"
                  >
                    Open Explore &amp; Charts
                  </button>
                </div>
              ) : (
                savedCharts.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleImportSavedChart(item)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] border text-left text-xs transition-colors ${
                      isLight
                        ? 'border-[#dfdfdf] hover:bg-[#eefbf5] hover:border-[#3ecf8e]'
                        : 'border-[#2e2e2e] hover:bg-[#3ecf8e]/12 hover:border-[#3ecf8e]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{item.config.title}</div>
                      <div className={`text-[10.5px] font-mono truncate ${isLight ? 'text-[#707070]' : 'text-[#9a9a9a]'}`}>
                        {item.datasetName} · {item.config.chartType}
                      </div>
                    </div>
                    <Plus className="w-4 h-4 text-[#24b47e] shrink-0" />
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
