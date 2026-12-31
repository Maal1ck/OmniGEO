/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  LineChart as LineChartIcon,
  PieChart as PieChartIcon,
  ScatterChart as ScatterChartIcon,
  AreaChart as AreaChartIcon,
  Download,
  FileImage,
  FileSpreadsheet,
  TableProperties,
  ShieldCheck,
  Map as MapIcon,
  Search,
  Plus,
  Trash2,
  Bookmark,
  Copy,
  SlidersHorizontal,
  ArrowUpRight,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { SpatialDataset } from '../types/gis';
import {
  CHART_PALETTES,
  ChartAggregation,
  ChartConfig,
  ChartExportBg,
  ChartSortOrder,
  ChartType,
  ColumnProfile,
  buildChartSeries,
  computeCorrelationMatrix,
  exportChartDataCsv,
  exportChartPng,
  exportChartSvg,
  formatMetricValue,
  profileDataset,
} from '../core/edaEngine';
import { ExploratoryChartCanvas } from './ExploratoryChartCanvas';
import { useTheme } from '../core/theme';
import { useI18n } from '../core/i18n';

interface ExploratoryStudioProps {
  datasets: SpatialDataset[];
  selectedDatasetId: string | null;
  onSelectDataset: (datasetId: string) => void;
  onOpenGdbEditor: (datasetId: string) => void;
  onOpenDataCleaning: (datasetId: string) => void;
  onOpenMap: (datasetId: string) => void;
  onGoToWorkspace: () => void;
}

type StudioView = 'charts' | 'profile' | 'board';

const SAVED_CHARTS_KEY = 'omnigeo_eda_saved_charts_v1';

interface SavedChartItem {
  id: string;
  datasetId: string;
  datasetName: string;
  savedAt: number;
  config: ChartConfig;
}

function loadSavedCharts(): SavedChartItem[] {
  try {
    const raw = localStorage.getItem(SAVED_CHARTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function createDefaultConfig(dataset: SpatialDataset | null): ChartConfig {
  if (!dataset || dataset.fields.length === 0) {
    return {
      id: `chart-${Date.now()}`,
      title: 'Dataset Summary',
      subtitle: '',
      chartType: 'bar',
      xField: '',
      yField: '',
      aggregation: 'count',
      sortBy: 'desc',
      topN: 12,
      histogramBins: 12,
      paletteId: 'contour',
      xAxisLabel: '',
      yAxisLabel: '',
      showLegend: true,
      showGrid: true,
      showDataLabels: false,
      showTrendline: true,
      filterQuery: '',
    };
  }

  const catField = dataset.fields.find((f) => f.type === 'string')?.name || dataset.fields[0].name;
  const numField = dataset.fields.find((f) => f.type === 'number')?.name || '';
  const hasBoth = Boolean(catField && numField && catField !== numField);

  return {
    id: `chart-${Date.now()}`,
    title: hasBoth ? `${numField} by ${catField}` : `Records by ${catField}`,
    subtitle: dataset.name,
    chartType: hasBoth ? 'bar' : 'horizontal_bar',
    xField: catField,
    yField: numField,
    aggregation: hasBoth ? 'sum' : 'count',
    sortBy: 'desc',
    topN: 12,
    histogramBins: 12,
    paletteId: 'contour',
    xAxisLabel: '',
    yAxisLabel: '',
    showLegend: true,
    showGrid: true,
    showDataLabels: false,
    showTrendline: true,
    filterQuery: '',
  };
}

export const ExploratoryStudio: React.FC<ExploratoryStudioProps> = ({
  datasets,
  selectedDatasetId,
  onSelectDataset,
  onOpenGdbEditor,
  onOpenDataCleaning,
  onOpenMap,
  onGoToWorkspace,
}) => {
  const { theme } = useTheme();
  const { lang } = useI18n();
  const chartSvgRef = useRef<SVGSVGElement | null>(null);

  const dataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) || datasets[0] || null,
    [datasets, selectedDatasetId],
  );

  const [view, setView] = useState<StudioView>('charts');
  const [config, setConfig] = useState<ChartConfig>(() => createDefaultConfig(dataset));
  const [exportBg, setExportBg] = useState<ChartExportBg>('white');
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [profileSearch, setProfileSearch] = useState('');
  const [profileFilter, setProfileFilter] = useState<'all' | 'issues' | 'number' | 'text'>('all');
  const [savedCharts, setSavedCharts] = useState<SavedChartItem[]>(loadSavedCharts);
  const [editingSavedId, setEditingSavedId] = useState<string | null>(null);

  // Reset default chart mapping when switching to a different dataset
  const prevDatasetIdRef = useRef<string | null>(dataset?.id || null);
  useEffect(() => {
    if (dataset && dataset.id !== prevDatasetIdRef.current) {
      prevDatasetIdRef.current = dataset.id;
      setConfig(createDefaultConfig(dataset));
      setEditingSavedId(null);
    }
  }, [dataset]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_CHARTS_KEY, JSON.stringify(savedCharts));
    } catch {
      /* storage quota ignored */
    }
  }, [savedCharts]);

  const showNotice = (msg: string) => {
    setExportNotice(msg);
    window.setTimeout(() => {
      setExportNotice((curr) => (curr === msg ? null : curr));
    }, 2600);
  };

  // Profile dataset once per dataset reference
  const profile = useMemo(() => (dataset ? profileDataset(dataset) : null), [dataset]);

  const numericFields = profile?.numericFields || [];
  const allFields = useMemo(() => dataset?.fields.map((f) => f.name) || [], [dataset]);

  const chartResult = useMemo(() => {
    if (!dataset) return null;
    return buildChartSeries(dataset, config);
  }, [dataset, config]);

  const correlationMatrix = useMemo(() => {
    if (!dataset || !profile || profile.numericFields.length < 2) return null;
    return computeCorrelationMatrix(dataset, profile.numericFields, 8);
  }, [dataset, profile]);

  const datasetSavedCharts = useMemo(
    () => (dataset ? savedCharts.filter((c) => c.datasetId === dataset.id) : []),
    [savedCharts, dataset],
  );

  const filteredColumns = useMemo(() => {
    if (!profile) return [];
    const q = profileSearch.trim().toLowerCase();
    return profile.columns.filter((col) => {
      if (profileFilter === 'issues' && !col.hasAttentionIssue) return false;
      if (profileFilter === 'number' && col.inferredType !== 'number') return false;
      if (profileFilter === 'text' && col.inferredType !== 'string' && col.inferredType !== 'date') return false;
      if (q && !col.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [profile, profileSearch, profileFilter]);

  const updateConfig = <K extends keyof ChartConfig>(key: K, value: ChartConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  };

  const handleChartTypeChange = (nextType: ChartType) => {
    setConfig((prev) => {
      const next: ChartConfig = { ...prev, chartType: nextType };
      if (nextType === 'histogram' && numericFields.length > 0 && !numericFields.includes(prev.xField)) {
        next.xField = numericFields[0];
        next.title = `Distribution of ${numericFields[0]}`;
      }
      if (nextType === 'scatter') {
        if (numericFields.length > 0 && !numericFields.includes(prev.xField)) {
          next.xField = numericFields[0];
        }
        if (numericFields.length > 1 && (!prev.yField || prev.yField === next.xField || !numericFields.includes(prev.yField))) {
          next.yField = numericFields.find((f) => f !== next.xField) || numericFields[0];
        }
      }
      return next;
    });
  };

  const handleVisualizeColumn = (col: ColumnProfile) => {
    if (!dataset) return;
    if (col.inferredType === 'number') {
      setConfig({
        ...config,
        id: `chart-${Date.now()}`,
        title: `Distribution of ${col.name}`,
        subtitle: dataset.name,
        chartType: 'histogram',
        xField: col.name,
        yField: col.name,
        xAxisLabel: '',
        yAxisLabel: '',
        filterQuery: '',
      });
    } else {
      setConfig({
        ...config,
        id: `chart-${Date.now()}`,
        title: `Records by ${col.name}`,
        subtitle: dataset.name,
        chartType: 'horizontal_bar',
        xField: col.name,
        aggregation: 'count',
        sortBy: 'desc',
        topN: 12,
        xAxisLabel: '',
        yAxisLabel: '',
        filterQuery: '',
      });
    }
    setEditingSavedId(null);
    setView('charts');
  };

  const handleOpenScatterPair = (fieldX: string, fieldY: string) => {
    if (!dataset) return;
    setConfig({
      ...config,
      id: `chart-${Date.now()}`,
      title: `${fieldY} vs ${fieldX}`,
      subtitle: dataset.name,
      chartType: 'scatter',
      xField: fieldX,
      yField: fieldY,
      xAxisLabel: '',
      yAxisLabel: '',
      showTrendline: true,
    });
    setEditingSavedId(null);
    setView('charts');
  };

  const handleSaveToBoard = () => {
    if (!dataset) return;
    if (editingSavedId) {
      setSavedCharts((prev) =>
        prev.map((item) =>
          item.id === editingSavedId
            ? { ...item, savedAt: Date.now(), config: { ...config } }
            : item,
        ),
      );
      showNotice(lang === 'fr' ? 'Graphique mis à jour.' : 'Saved chart updated.');
    } else {
      const id = `saved-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setSavedCharts((prev) => [
        {
          id,
          datasetId: dataset.id,
          datasetName: dataset.name,
          savedAt: Date.now(),
          config: { ...config, id },
        },
        ...prev,
      ]);
      setEditingSavedId(id);
      showNotice(lang === 'fr' ? 'Graphique ajouté au tableau.' : 'Chart pinned to board.');
    }
  };

  const handleEditSaved = (item: SavedChartItem) => {
    setConfig({ ...item.config });
    setEditingSavedId(item.id);
    setView('charts');
  };

  const handleDuplicateSaved = (item: SavedChartItem) => {
    const id = `saved-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setSavedCharts((prev) => [
      {
        ...item,
        id,
        savedAt: Date.now(),
        config: { ...item.config, id, title: `${item.config.title} (copy)` },
      },
      ...prev,
    ]);
    showNotice(lang === 'fr' ? 'Copie créée.' : 'Chart duplicated.');
  };

  const handleDeleteSaved = (id: string) => {
    setSavedCharts((prev) => prev.filter((item) => item.id !== id));
    if (editingSavedId === id) setEditingSavedId(null);
  };

  const handleExportPng = async () => {
    if (!chartSvgRef.current || isExporting) return;
    setIsExporting(true);
    try {
      const bgColor =
        exportBg === 'transparent'
          ? null
          : exportBg === 'white'
            ? '#FFFFFF'
            : exportBg === 'dark'
              ? '#0E1615'
              : theme === 'light'
                ? '#FFFFFF'
                : '#0E1615';
      await exportChartPng(chartSvgRef.current, config.title || 'chart', 2, bgColor);
      showNotice(lang === 'fr' ? 'PNG 2× exporté.' : 'Exported high-DPI PNG.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'PNG export failed.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportSvg = () => {
    if (!chartSvgRef.current) return;
    exportChartSvg(chartSvgRef.current, config.title || 'chart');
    showNotice(lang === 'fr' ? 'SVG vectoriel exporté.' : 'Exported vector SVG.');
  };

  const handleExportCsv = () => {
    if (!chartResult) return;
    exportChartDataCsv(chartResult, config.title || 'chart');
    showNotice(lang === 'fr' ? 'Données CSV exportées.' : 'Exported chart CSV.');
  };

  const isLight = theme === 'light';
  const surfaceClass = isLight ? 'bg-white border-[#D4DFD3]' : 'bg-[#101917] border-stone-800';
  const subtleBg = isLight ? 'bg-[#F4F8F2]' : 'bg-[#0C1312]';
  const inputClass = `w-full rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500 transition-colors ${
    isLight
      ? 'bg-white border-[#C4D3C3] text-stone-900 placeholder:text-stone-400'
      : 'bg-[#0C1312] border-stone-700 text-stone-100 placeholder:text-stone-500'
  }`;

  if (datasets.length === 0 || !dataset || !profile || !chartResult) {
    return (
      <div className={`flex-1 flex flex-col items-center justify-center p-8 text-center ${isLight ? 'bg-[#F3F8F1] text-stone-900' : 'bg-[#0D1413] text-stone-100'}`}>
        <div className="max-w-md space-y-4">
          <div className={`mx-auto w-12 h-12 rounded-xl border flex items-center justify-center ${surfaceClass}`}>
            <BarChart3 className="w-6 h-6 text-amber-500" />
          </div>
          <h2 className="font-display text-xl font-bold tracking-tight">
            {lang === 'fr' ? 'Explorez vos données et créez des graphiques' : 'Explore your datasets and build charts'}
          </h2>
          <p className={`text-sm leading-relaxed ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
            {lang === 'fr'
              ? 'Importez une couche géospatiale ou une table CSV/Excel pour profiler les colonnes, détecter les anomalies, éditer des graphiques exportables et ouvrir l\'éditeur ou l\'audit.'
              : 'Import a geospatial layer or CSV/Excel table to profile columns, spot nulls and outliers, customize exportable charts, and jump straight into editing or auditing.'}
          </p>
          <button
            type="button"
            onClick={onGoToWorkspace}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 px-5 py-2.5 text-xs font-semibold transition-colors"
          >
            <Upload className="w-4 h-4" />
            <span>{lang === 'fr' ? 'Importer des données' : 'Import datasets'}</span>
          </button>
        </div>
      </div>
    );
  }

  const chartTypeOptions: Array<{ id: ChartType; label: string; Icon: React.ElementType }> = [
    { id: 'bar', label: lang === 'fr' ? 'Barres' : 'Bar', Icon: BarChart3 },
    { id: 'horizontal_bar', label: lang === 'fr' ? 'Horiz.' : 'H-Bar', Icon: BarChart3 },
    { id: 'line', label: lang === 'fr' ? 'Courbe' : 'Line', Icon: LineChartIcon },
    { id: 'area', label: lang === 'fr' ? 'Aire' : 'Area', Icon: AreaChartIcon },
    { id: 'pie', label: lang === 'fr' ? 'Secteurs' : 'Pie', Icon: PieChartIcon },
    { id: 'donut', label: lang === 'fr' ? 'Anneau' : 'Donut', Icon: PieChartIcon },
    { id: 'histogram', label: lang === 'fr' ? 'Histo.' : 'Histogram', Icon: BarChart3 },
    { id: 'scatter', label: lang === 'fr' ? 'Nuage' : 'Scatter', Icon: ScatterChartIcon },
  ];

  const isSingleNumericChart = config.chartType === 'histogram';
  const isScatterChart = config.chartType === 'scatter';
  const showAggControls = !isSingleNumericChart && !isScatterChart;

  return (
    <div className={`flex-1 min-h-0 flex flex-col overflow-hidden ${isLight ? 'bg-[#F3F8F1] text-stone-900' : 'bg-[#0D1413] text-stone-100'}`}>
      {/* Top Studio Bar: Dataset selector, sub-view switcher, and doors into Edit / Audit / Map */}
      <div className={`shrink-0 border-b px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 ${surfaceClass}`}>
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <label htmlFor="eda-dataset-select" className={`text-xs font-medium whitespace-nowrap ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
              {lang === 'fr' ? 'Jeu de données' : 'Dataset'}
            </label>
            <select
              id="eda-dataset-select"
              value={dataset.id}
              onChange={(e) => onSelectDataset(e.target.value)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-mono max-w-[240px] focus:outline-none focus:border-amber-500 ${
                isLight ? 'bg-white border-[#C4D3C3] text-stone-900' : 'bg-[#0C1312] border-stone-700 text-stone-100'
              }`}
            >
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.featureCount.toLocaleString()})
                </option>
              ))}
            </select>
          </div>

          <div className={`hidden xl:flex items-center gap-2 text-xs font-mono tabular-nums ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
            <span>{profile.rowCount.toLocaleString()} {lang === 'fr' ? 'lignes' : 'rows'}</span>
            <span aria-hidden="true">·</span>
            <span>{profile.columnCount} {lang === 'fr' ? 'colonnes' : 'cols'}</span>
            <span aria-hidden="true">·</span>
            <span>{profile.completenessPct.toFixed(1)}% {lang === 'fr' ? 'complet' : 'complete'}</span>
          </div>

          {/* Segmented View Tabs */}
          <div className={`inline-flex items-center p-0.5 rounded-lg border ${isLight ? 'bg-[#EDF3EB] border-[#D4DFD3]' : 'bg-[#0C1312] border-stone-800'}`}>
            {([
              { id: 'charts' as StudioView, label: lang === 'fr' ? 'Studio Graphique' : 'Chart Studio' },
              { id: 'profile' as StudioView, label: lang === 'fr' ? 'Profil & Stats' : 'Data Profiling' },
              { id: 'board' as StudioView, label: `${lang === 'fr' ? 'Tableau' : 'Saved Charts'} (${datasetSavedCharts.length})` },
            ]).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setView(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  view === tab.id
                    ? isLight
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'bg-[#19272A] text-stone-100'
                    : isLight
                      ? 'text-stone-600 hover:text-stone-900'
                      : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Direct workflow doors to Edit, Audit, and Map */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenGdbEditor(dataset.id)}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
              isLight
                ? 'bg-white border-[#C4D3C3] text-stone-800 hover:bg-[#EDF3EB]'
                : 'bg-white/[0.04] border-white/[0.1] text-stone-200 hover:bg-white/[0.08]'
            }`}
          >
            <TableProperties className="w-3.5 h-3.5 text-amber-500" />
            <span>{lang === 'fr' ? 'Éditer la table' : 'Edit Table'}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDataCleaning(dataset.id)}
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
              isLight
                ? 'bg-white border-[#C4D3C3] text-stone-800 hover:bg-[#EDF3EB]'
                : 'bg-white/[0.04] border-white/[0.1] text-stone-200 hover:bg-white/[0.08]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>{lang === 'fr' ? 'Audit & Nettoyage' : 'Audit & Clean'}</span>
          </button>

          {!dataset.isNonSpatial && (
            <button
              type="button"
              onClick={() => onOpenMap(dataset.id)}
              className={`hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                isLight
                  ? 'bg-white border-[#C4D3C3] text-stone-800 hover:bg-[#EDF3EB]'
                  : 'bg-white/[0.04] border-white/[0.1] text-stone-200 hover:bg-white/[0.08]'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5 text-stone-400" />
              <span>{lang === 'fr' ? 'Carte' : 'Map'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      {view === 'charts' && (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left: Spacious Interactive Chart Canvas & Export Bar */}
          <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 space-y-4">
            {/* Export & Pin Action Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className={`text-xs font-mono tabular-nums ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                {chartResult.matchedRecords.toLocaleString()} {lang === 'fr' ? 'enregistrements filtrés' : 'matched'}
                <span aria-hidden="true"> · </span>
                {config.chartType === 'scatter'
                  ? `${chartResult.trendline ? `R² = ${chartResult.trendline.rSquared.toFixed(3)}` : 'XY scatter'}`
                  : `${chartResult.categories.length} ${lang === 'fr' ? 'groupes affichés' : 'groups'}`}
                {exportNotice && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{exportNotice}</span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSaveToBoard}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-semibold whitespace-nowrap transition-colors"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>
                    {editingSavedId
                      ? (lang === 'fr' ? 'Mettre à jour' : 'Update saved')
                      : (lang === 'fr' ? 'Épingler' : 'Save chart')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleExportPng}
                  disabled={isExporting}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${surfaceClass} ${isLight ? 'hover:bg-[#EDF3EB]' : 'hover:bg-stone-800'}`}
                >
                  <FileImage className="w-3.5 h-3.5" />
                  <span>PNG</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportSvg}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#EDF3EB]' : 'hover:bg-stone-800'}`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>SVG</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${surfaceClass} ${isLight ? 'hover:bg-[#EDF3EB]' : 'hover:bg-stone-800'}`}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            {/* Chart Viewport */}
            <div className={`rounded-xl border overflow-hidden ${surfaceClass}`}>
              <ExploratoryChartCanvas
                ref={chartSvgRef}
                config={config}
                result={chartResult}
                theme={theme}
                exportBg={exportBg}
              />
            </div>

            {/* Quick Summary Row directly below chart */}
            <div className={`grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-t border-b ${isLight ? 'border-[#D4DFD3]' : 'border-stone-800'}`}>
              <div>
                <div className={`text-[11px] ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
                  {lang === 'fr' ? 'Total affiché' : 'Plotted sum'}
                </div>
                <div className="font-mono text-base font-semibold tabular-nums mt-0.5">
                  {formatMetricValue(chartResult.valueSum, 2)}
                </div>
              </div>
              <div>
                <div className={`text-[11px] ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
                  {lang === 'fr' ? 'Moyenne' : 'Average'}
                </div>
                <div className="font-mono text-base font-semibold tabular-nums mt-0.5">
                  {formatMetricValue(chartResult.valueAvg, 2)}
                </div>
              </div>
              <div>
                <div className={`text-[11px] ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
                  {lang === 'fr' ? 'Minimum' : 'Minimum'}
                </div>
                <div className="font-mono text-base font-semibold tabular-nums mt-0.5">
                  {formatMetricValue(chartResult.valueMin, 2)}
                </div>
              </div>
              <div>
                <div className={`text-[11px] ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
                  {lang === 'fr' ? 'Maximum' : 'Maximum'}
                </div>
                <div className="font-mono text-base font-semibold tabular-nums mt-0.5">
                  {formatMetricValue(chartResult.valueMax, 2)}
                </div>
              </div>
            </div>

            {/* Audit/Edit Prompt Strip for Columns with Data Quality Findings */}
            {(profile.columnsWithNulls > 0 || profile.columnsWithOutliers > 0 || profile.columnsWithWhitespaceIssues > 0) && (
              <div className={`flex flex-wrap items-center justify-between gap-3 py-2 text-xs ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                <span>
                  {lang === 'fr'
                    ? `Qualité détectée : ${profile.columnsWithNulls} colonnes avec valeurs vides, ${profile.columnsWithOutliers} avec valeurs aberrantes, ${profile.columnsWithWhitespaceIssues} avec espaces parasites.`
                    : `Data quality notes: ${profile.columnsWithNulls} columns with nulls, ${profile.columnsWithOutliers} with outliers, ${profile.columnsWithWhitespaceIssues} with whitespace issues.`}
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setView('profile')}
                    className="font-semibold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
                  >
                    {lang === 'fr' ? 'Voir le profil complet' : 'Review column profile'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDataCleaning(dataset.id)}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                  >
                    <span>{lang === 'fr' ? 'Ouvrir l\'audit' : 'Open Audit & Clean'}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Chart Editor Sidebar */}
          <aside className={`w-full lg:w-[320px] xl:w-[348px] shrink-0 border-t lg:border-t-0 lg:border-s overflow-y-auto p-4 sm:p-5 space-y-5 ${surfaceClass}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-amber-500" />
                <h2 className="font-display text-sm font-bold">
                  {lang === 'fr' ? 'Éditeur de graphique' : 'Chart Editor'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setConfig(createDefaultConfig(dataset));
                  setEditingSavedId(null);
                }}
                title={lang === 'fr' ? 'Réinitialiser' : 'Reset chart'}
                className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md transition-colors ${
                  isLight ? 'text-stone-500 hover:bg-[#EDF3EB]' : 'text-stone-400 hover:bg-stone-800'
                }`}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{lang === 'fr' ? 'Reset' : 'Reset'}</span>
              </button>
            </div>

            {/* Chart Type Selector */}
            <div className="space-y-2">
              <div className={`text-[11px] font-semibold ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                {lang === 'fr' ? 'Type de visualisation' : 'Chart type'}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {chartTypeOptions.map(({ id, label, Icon }) => {
                  const active = config.chartType === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleChartTypeChange(id)}
                      className={`flex flex-col items-center gap-1 py-2 px-1 rounded-lg border text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-amber-500 text-stone-950 border-amber-600 font-semibold'
                          : isLight
                            ? 'bg-white border-[#D4DFD3] text-stone-700 hover:bg-[#EDF3EB]'
                            : 'bg-[#0C1312] border-stone-800 text-stone-300 hover:bg-stone-800'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${id === 'horizontal_bar' ? 'rotate-90' : ''}`} />
                      <span className="truncate max-w-full">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Data Mapping */}
            <div className={`pt-4 border-t space-y-3 ${isLight ? 'border-[#E2EBE1]' : 'border-stone-800'}`}>
              <div className={`text-[11px] font-semibold ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                {lang === 'fr' ? 'Données & agrégation' : 'Data mapping'}
              </div>

              <div>
                <label className={`block text-[11px] mb-1 ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                  {isSingleNumericChart
                    ? (lang === 'fr' ? 'Colonne numérique' : 'Numeric column')
                    : isScatterChart
                      ? (lang === 'fr' ? 'Axe X (numérique)' : 'X axis (numeric)')
                      : (lang === 'fr' ? 'Catégorie / Axe X' : 'Group by / X axis')}
                </label>
                <select
                  value={config.xField}
                  onChange={(e) => updateConfig('xField', e.target.value)}
                  className={inputClass}
                >
                  {(isSingleNumericChart || isScatterChart ? (numericFields.length > 0 ? numericFields : allFields) : allFields).map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>

              {showAggControls && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={`block text-[11px] mb-1 ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                      {lang === 'fr' ? 'Calcul' : 'Aggregation'}
                    </label>
                    <select
                      value={config.aggregation}
                      onChange={(e) => updateConfig('aggregation', e.target.value as ChartAggregation)}
                      className={inputClass}
                    >
                      <option value="count">Count</option>
                      <option value="sum">Sum</option>
                      <option value="avg">Average</option>
                      <option value="min">Min</option>
                      <option value="max">Max</option>
                    </select>
                  </div>

                  <div>
                    <label className={`block text-[11px] mb-1 ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                      {lang === 'fr' ? 'Tri' : 'Sort'}
                    </label>
                    <select
                      value={config.sortBy}
                      onChange={(e) => updateConfig('sortBy', e.target.value as ChartSortOrder)}
                      className={inputClass}
                    >
                      <option value="desc">{lang === 'fr' ? 'Décroissant' : 'Highest first'}</option>
                      <option value="asc">{lang === 'fr' ? 'Croissant' : 'Lowest first'}</option>
                      <option value="label_asc">{lang === 'fr' ? 'A → Z' : 'Label A–Z'}</option>
                      <option value="none">{lang === 'fr' ? 'Ordre brut' : 'Source order'}</option>
                    </select>
                  </div>
                </div>
              )}

              {(isScatterChart || (showAggControls && config.aggregation !== 'count')) && (
                <div>
                  <label className={`block text-[11px] mb-1 ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                    {isScatterChart
                      ? (lang === 'fr' ? 'Axe Y (numérique)' : 'Y axis (numeric)')
                      : (lang === 'fr' ? 'Colonne de valeur' : 'Value column')}
                  </label>
                  <select
                    value={config.yField}
                    onChange={(e) => updateConfig('yField', e.target.value)}
                    className={inputClass}
                  >
                    {(numericFields.length > 0 ? numericFields : allFields).map((f) => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                </div>
              )}

              {showAggControls && (
                <div>
                  <label className={`block text-[11px] mb-1 ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                    {lang === 'fr' ? 'Limiter aux premiers groupes' : 'Category limit'}
                  </label>
                  <select
                    value={String(config.topN)}
                    onChange={(e) => updateConfig('topN', e.target.value === 'all' ? 'all' : Number(e.target.value))}
                    className={inputClass}
                  >
                    <option value="8">Top 8</option>
                    <option value="12">Top 12</option>
                    <option value="20">Top 20</option>
                    <option value="50">Top 50</option>
                    <option value="all">{lang === 'fr' ? 'Tout afficher' : 'Show all'}</option>
                  </select>
                </div>
              )}

              {isSingleNumericChart && (
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className={isLight ? 'text-stone-600' : 'text-stone-400'}>
                      {lang === 'fr' ? 'Nombre de classes (bins)' : 'Histogram bins'}
                    </span>
                    <span className="font-mono tabular-nums font-semibold">{config.histogramBins}</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={30}
                    value={config.histogramBins}
                    onChange={(e) => updateConfig('histogramBins', Number(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>
              )}

              <div>
                <label className={`block text-[11px] mb-1 ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                  {lang === 'fr' ? 'Filtrer les lignes (recherche rapide)' : 'Filter records'}
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={config.filterQuery}
                    onChange={(e) => updateConfig('filterQuery', e.target.value)}
                    placeholder={lang === 'fr' ? 'Filtrer avant calcul...' : 'Filter rows before charting...'}
                    className={`${inputClass} ps-8`}
                  />
                </div>
              </div>
            </div>

            {/* Titles & Axis Labels */}
            <div className={`pt-4 border-t space-y-2.5 ${isLight ? 'border-[#E2EBE1]' : 'border-stone-800'}`}>
              <div className={`text-[11px] font-semibold ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                {lang === 'fr' ? 'Titres & étiquettes' : 'Labels & text'}
              </div>
              <input
                type="text"
                value={config.title}
                onChange={(e) => updateConfig('title', e.target.value)}
                placeholder={lang === 'fr' ? 'Titre du graphique' : 'Chart title'}
                className={inputClass}
              />
              <input
                type="text"
                value={config.subtitle}
                onChange={(e) => updateConfig('subtitle', e.target.value)}
                placeholder={lang === 'fr' ? 'Sous-titre ou source' : 'Subtitle or source note'}
                className={inputClass}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={config.xAxisLabel}
                  onChange={(e) => updateConfig('xAxisLabel', e.target.value)}
                  placeholder={lang === 'fr' ? 'Axe X' : 'X axis label'}
                  className={inputClass}
                />
                <input
                  type="text"
                  value={config.yAxisLabel}
                  onChange={(e) => updateConfig('yAxisLabel', e.target.value)}
                  placeholder={lang === 'fr' ? 'Axe Y' : 'Y axis label'}
                  className={inputClass}
                />
              </div>
            </div>

            {/* Palette & Display Options */}
            <div className={`pt-4 border-t space-y-3 ${isLight ? 'border-[#E2EBE1]' : 'border-stone-800'}`}>
              <div className={`text-[11px] font-semibold ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                {lang === 'fr' ? 'Palette de couleurs' : 'Color palette'}
              </div>
              <div className="space-y-1.5">
                {CHART_PALETTES.map((pal) => {
                  const selected = config.paletteId === pal.id;
                  return (
                    <button
                      key={pal.id}
                      type="button"
                      onClick={() => updateConfig('paletteId', pal.id)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                        selected
                          ? isLight
                            ? 'border-amber-500 bg-amber-50 text-stone-900 font-semibold'
                            : 'border-amber-500/70 bg-amber-500/10 text-stone-100 font-semibold'
                          : isLight
                            ? 'border-[#D4DFD3] text-stone-700 hover:bg-[#F4F8F2]'
                            : 'border-stone-800 text-stone-300 hover:bg-stone-800/60'
                      }`}
                    >
                      <span>{pal.label}</span>
                      <span className="flex items-center gap-0.5">
                        {pal.colors.slice(0, 5).map((c) => (
                          <span key={c} className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: c }} />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showGrid}
                    onChange={(e) => updateConfig('showGrid', e.target.checked)}
                    className="rounded accent-amber-500"
                  />
                  <span>{lang === 'fr' ? 'Grille' : 'Gridlines'}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showLegend}
                    onChange={(e) => updateConfig('showLegend', e.target.checked)}
                    className="rounded accent-amber-500"
                  />
                  <span>{lang === 'fr' ? 'Légende' : 'Legend'}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showDataLabels}
                    onChange={(e) => updateConfig('showDataLabels', e.target.checked)}
                    className="rounded accent-amber-500"
                  />
                  <span>{lang === 'fr' ? 'Valeurs' : 'Data labels'}</span>
                </label>
                {isScatterChart && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.showTrendline}
                      onChange={(e) => updateConfig('showTrendline', e.target.checked)}
                      className="rounded accent-amber-500"
                    />
                    <span>{lang === 'fr' ? 'Tendance' : 'Trendline'}</span>
                  </label>
                )}
              </div>

              <div>
                <label className={`block text-[11px] mb-1 ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                  {lang === 'fr' ? 'Arrière-plan (aperçu & export PNG)' : 'Chart & export background'}
                </label>
                <select
                  value={exportBg}
                  onChange={(e) => setExportBg(e.target.value as ChartExportBg)}
                  className={inputClass}
                >
                  <option value="white">{lang === 'fr' ? 'Blanc (rapport / impression)' : 'White (report / print)'}</option>
                  <option value="dark">{lang === 'fr' ? 'Sombre (présentation)' : 'Dark (presentation)'}</option>
                  <option value="theme">{lang === 'fr' ? 'Suivre le thème de l\'app' : 'Match app theme'}</option>
                  <option value="transparent">{lang === 'fr' ? 'Transparent' : 'Transparent'}</option>
                </select>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* VIEW 2: DATA PROFILING & CORRELATION MATRIX */}
      {view === 'profile' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-6">
          {/* KPI Strip */}
          <div className={`grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 pb-5 border-b ${isLight ? 'border-[#D4DFD3]' : 'border-stone-800'}`}>
            {[
              { label: lang === 'fr' ? 'Enregistrements' : 'Records', value: profile.rowCount.toLocaleString() },
              { label: lang === 'fr' ? 'Colonnes' : 'Columns', value: profile.columnCount.toLocaleString() },
              { label: lang === 'fr' ? 'Complétude globale' : 'Completeness', value: `${profile.completenessPct.toFixed(1)}%` },
              { label: lang === 'fr' ? 'Colonnes avec vides' : 'Columns w/ nulls', value: profile.columnsWithNulls.toLocaleString() },
              { label: lang === 'fr' ? 'Colonnes aberrantes' : 'Outlier columns', value: profile.columnsWithOutliers.toLocaleString() },
              { label: lang === 'fr' ? 'Espaces à corriger' : 'Whitespace issues', value: profile.columnsWithWhitespaceIssues.toLocaleString() },
            ].map((kpi) => (
              <div key={kpi.label}>
                <div className={`text-xs ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>{kpi.label}</div>
                <div className="font-mono text-2xl font-bold tabular-nums mt-1">{kpi.value}</div>
              </div>
            ))}
          </div>

          {/* Profiling Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={profileSearch}
                  onChange={(e) => setProfileSearch(e.target.value)}
                  placeholder={lang === 'fr' ? 'Rechercher une colonne...' : 'Search columns...'}
                  className={`${inputClass} w-56 ps-8`}
                />
              </div>

              <div className={`inline-flex items-center p-0.5 rounded-lg border ${isLight ? 'bg-white border-[#D4DFD3]' : 'bg-[#0C1312] border-stone-800'}`}>
                {([
                  { id: 'all', label: lang === 'fr' ? 'Toutes' : 'All' },
                  { id: 'issues', label: lang === 'fr' ? 'À vérifier' : 'Needs attention' },
                  { id: 'number', label: lang === 'fr' ? 'Numériques' : 'Numeric' },
                  { id: 'text', label: lang === 'fr' ? 'Texte / Date' : 'Text / Date' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setProfileFilter(opt.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                      profileFilter === opt.id
                        ? isLight
                          ? 'bg-[#EDF3EB] text-stone-900 font-semibold'
                          : 'bg-[#19272A] text-stone-100'
                        : isLight
                          ? 'text-stone-600 hover:text-stone-900'
                          : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs text-stone-500">
              {filteredColumns.length} / {profile.columns.length} {lang === 'fr' ? 'colonnes' : 'columns'}
            </div>
          </div>

          {/* Column Profiling Table */}
          <div className={`rounded-xl border overflow-x-auto ${surfaceClass}`}>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className={`border-b ${subtleBg} ${isLight ? 'border-[#D4DFD3] text-stone-600' : 'border-stone-800 text-stone-400'}`}>
                  <th className="py-2.5 px-4 font-semibold">{lang === 'fr' ? 'Colonne' : 'Column'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'fr' ? 'Type' : 'Type'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'fr' ? 'Vides' : 'Nulls'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'fr' ? 'Distincts' : 'Distinct'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'fr' ? 'Distribution / Aperçu' : 'Summary stats / Top value'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'fr' ? 'Qualité' : 'Quality flags'}</th>
                  <th className="py-2.5 px-4 font-semibold text-right">{lang === 'fr' ? 'Actions' : 'Next step'}</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${isLight ? 'divide-[#E6EFE5]' : 'divide-stone-800/70'}`}>
                {filteredColumns.map((col) => {
                  const topVal = col.topValues[0];
                  const flags: string[] = [];
                  if (col.nullPct > 10) flags.push(`${col.nullPct.toFixed(0)}% null`);
                  if ((col.outlierCount ?? 0) > 0) flags.push(`${col.outlierCount} outliers`);
                  if (col.whitespaceIssueCount > 0) flags.push(`${col.whitespaceIssueCount} spaces`);

                  return (
                    <tr
                      key={col.name}
                      className={`transition-colors ${isLight ? 'hover:bg-[#F7FAF5]' : 'hover:bg-[#14201E]'}`}
                    >
                      <td className="py-3 px-4 font-mono font-semibold whitespace-nowrap">{col.name}</td>
                      <td className={`py-3 px-3 font-mono ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>{col.inferredType}</td>
                      <td className="py-3 px-3 min-w-[120px]">
                        <div className="flex items-center gap-2 font-mono tabular-nums">
                          <div className={`w-14 h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-[#E2EBE1]' : 'bg-stone-800'}`}>
                            <div
                              className={`h-full ${col.nullPct > 20 ? 'bg-rose-500' : col.nullPct > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                              style={{ width: `${Math.max(2, 100 - col.nullPct)}%` }}
                            />
                          </div>
                          <span className={col.nullPct > 10 ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}>
                            {col.nullPct.toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {col.distinctCount.toLocaleString()}{col.distinctCapped ? '+' : ''}
                      </td>
                      <td className={`py-3 px-3 font-mono tabular-nums ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                        {col.inferredType === 'number' && col.min !== undefined && col.max !== undefined ? (
                          <span>
                            min {formatMetricValue(col.min, 1)} · med {formatMetricValue(col.median ?? 0, 1)} · avg {formatMetricValue(col.mean ?? 0, 1)} · max {formatMetricValue(col.max, 1)}
                          </span>
                        ) : topVal ? (
                          <span>
                            “{topVal.value.length > 26 ? `${topVal.value.slice(0, 26)}…` : topVal.value}” ({topVal.pct.toFixed(0)}%)
                          </span>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        {flags.length > 0 ? (
                          <span className="text-amber-700 dark:text-amber-400 font-medium">
                            {flags.join(' · ')}
                          </span>
                        ) : (
                          <span className={isLight ? 'text-emerald-700' : 'text-emerald-400'}>Clean</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleVisualizeColumn(col)}
                            className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                          >
                            {lang === 'fr' ? 'Graphique' : 'Chart'}
                          </button>
                          <span aria-hidden="true" className="text-stone-500">·</span>
                          <button
                            type="button"
                            onClick={() => onOpenGdbEditor(dataset.id)}
                            className={`hover:underline ${isLight ? 'text-stone-700' : 'text-stone-300'}`}
                          >
                            {lang === 'fr' ? 'Éditer' : 'Edit'}
                          </button>
                          <span aria-hidden="true" className="text-stone-500">·</span>
                          <button
                            type="button"
                            onClick={() => onOpenDataCleaning(dataset.id)}
                            className="text-emerald-600 dark:text-emerald-400 hover:underline"
                          >
                            {lang === 'fr' ? 'Auditer' : 'Audit'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Numeric Correlation Matrix */}
          {correlationMatrix && correlationMatrix.matrix.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-display text-base font-bold">
                  {lang === 'fr' ? 'Matrice de corrélation (Pearson r)' : 'Correlation matrix (Pearson r)'}
                </h3>
                <span className={`text-xs ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
                  {lang === 'fr'
                    ? 'Cliquez sur une cellule pour ouvrir le nuage de points correspondant.'
                    : 'Click any cell to plot a scatter chart with a linear trendline.'}
                </span>
              </div>

              <div className={`rounded-xl border overflow-x-auto ${surfaceClass}`}>
                <table className="w-full border-collapse text-xs font-mono tabular-nums">
                  <thead>
                    <tr className={`border-b ${subtleBg} ${isLight ? 'border-[#D4DFD3]' : 'border-stone-800'}`}>
                      <th className="py-2 px-3 text-left font-semibold">{lang === 'fr' ? 'Champ' : 'Field'}</th>
                      {correlationMatrix.fields.map((f) => (
                        <th key={f} className="py-2 px-2 text-center font-semibold truncate max-w-[110px]" title={f}>
                          {f.length > 12 ? `${f.slice(0, 11)}…` : f}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {correlationMatrix.fields.map((rowField, r) => (
                      <tr key={rowField} className={`border-b last:border-b-0 ${isLight ? 'border-[#E6EFE5]' : 'border-stone-800/70'}`}>
                        <td className="py-2 px-3 font-semibold whitespace-nowrap">{rowField}</td>
                        {correlationMatrix.fields.map((colField, c) => {
                          const val = correlationMatrix.matrix[r][c];
                          const strength = Math.abs(val);
                          const isDiag = r === c;
                          const bg = isDiag
                            ? 'transparent'
                            : val >= 0
                              ? `rgba(233, 106, 23, ${(strength * 0.45).toFixed(2)})`
                              : `rgba(43, 122, 120, ${(strength * 0.45).toFixed(2)})`;
                          return (
                            <td key={colField} className="p-0.5 text-center">
                              <button
                                type="button"
                                disabled={isDiag}
                                onClick={() => handleOpenScatterPair(colField, rowField)}
                                title={isDiag ? rowField : `Plot ${rowField} vs ${colField} (r = ${val.toFixed(2)})`}
                                style={{ backgroundColor: bg }}
                                className={`w-full py-2 px-2 rounded-md transition-opacity ${
                                  isDiag
                                    ? isLight ? 'text-stone-400' : 'text-stone-600'
                                    : 'hover:ring-1 hover:ring-amber-500 cursor-pointer font-medium'
                                }`}
                              >
                                {val.toFixed(2)}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: SAVED CHARTS BOARD */}
      {view === 'board' && (
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold">
                {lang === 'fr' ? 'Graphiques enregistrés' : 'Saved charts'}
              </h2>
              <p className={`text-xs ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                {dataset.name} · {datasetSavedCharts.length} {lang === 'fr' ? 'graphique(s)' : 'chart(s)'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setConfig(createDefaultConfig(dataset));
                setEditingSavedId(null);
                setView('charts');
              }}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>{lang === 'fr' ? 'Nouveau graphique' : 'New chart'}</span>
            </button>
          </div>

          {datasetSavedCharts.length === 0 ? (
            <div className={`rounded-xl border p-12 text-center space-y-3 ${surfaceClass}`}>
              <p className={`text-sm ${isLight ? 'text-stone-600' : 'text-stone-400'}`}>
                {lang === 'fr'
                  ? 'Aucun graphique épinglé pour ce jeu de données. Créez et personnalisez un graphique dans le Studio puis cliquez sur « Épingler ».'
                  : 'No charts pinned for this dataset yet. Customize a chart in Chart Studio and click Save chart.'}
              </p>
              <button
                type="button"
                onClick={() => setView('charts')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-semibold"
              >
                {lang === 'fr' ? 'Ouvrir le Studio Graphique' : 'Open Chart Studio'}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              {datasetSavedCharts.map((item) => {
                const res = buildChartSeries(dataset, item.config);
                return (
                  <div key={item.id} className={`rounded-xl border overflow-hidden flex flex-col ${surfaceClass}`}>
                    <div className="p-2">
                      <ExploratoryChartCanvas
                        config={item.config}
                        result={res}
                        theme={theme}
                        exportBg={exportBg}
                        compact
                      />
                    </div>
                    <div className={`mt-auto px-4 py-2.5 border-t flex items-center justify-between gap-2 text-xs ${isLight ? 'border-[#E2EBE1]' : 'border-stone-800'}`}>
                      <span className={`truncate ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
                        {item.config.chartType} · {item.config.xField}
                      </span>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditSaved(item)}
                          className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                        >
                          {lang === 'fr' ? 'Éditer' : 'Edit'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicateSaved(item)}
                          className={`inline-flex items-center gap-1 hover:underline ${isLight ? 'text-stone-600' : 'text-stone-300'}`}
                        >
                          <Copy className="w-3 h-3" />
                          <span>{lang === 'fr' ? 'Dupliquer' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSaved(item.id)}
                          aria-label={lang === 'fr' ? 'Supprimer' : 'Delete chart'}
                          className="text-rose-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
