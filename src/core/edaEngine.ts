/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { SpatialDataset } from '../types/gis';

export type ChartType =
  | 'bar'
  | 'horizontal_bar'
  | 'line'
  | 'area'
  | 'pie'
  | 'donut'
  | 'histogram'
  | 'scatter';

export type ChartAggregation = 'count' | 'sum' | 'avg' | 'min' | 'max';
export type ChartSortOrder = 'desc' | 'asc' | 'label_asc' | 'none';
export type ChartPaletteId =
  | 'contour'
  | 'forest'
  | 'atlas'
  | 'signal'
  | 'mono'
  | 'ocean'
  | 'terracotta'
  | 'sunset'
  | 'nord'
  | 'botanical'
  | 'solar'
  | 'berry'
  | 'civic'
  | 'okabe_ito'
  | 'diverging'
  | 'pastel';

export type ChartExportBg = 'theme' | 'white' | 'dark' | 'transparent';

export interface ChartPalette {
  id: ChartPaletteId;
  label: string;
  colors: string[];
}

export const CHART_PALETTES: ChartPalette[] = [
  {
    id: 'contour',
    label: 'Emerald & Ink',
    colors: ['#3ecf8e', '#24b47e', '#171717', '#644fc1', '#054cff', '#ffdb13', '#c7007e', '#707070'],
  },
  {
    id: 'forest',
    label: 'Deep Emerald',
    colors: ['#24b47e', '#3ecf8e', '#146c4d', '#4ade80', '#171717', '#525252', '#9a9a9a', '#644fc1'],
  },
  {
    id: 'atlas',
    label: 'Signal & Indigo',
    colors: ['#054cff', '#3ecf8e', '#171717', '#644fc1', '#e2005a', '#ffdb13', '#24b47e', '#707070'],
  },
  {
    id: 'signal',
    label: 'Editorial Violet',
    colors: ['#6b01c2', '#644fc1', '#3ecf8e', '#171717', '#c7007e', '#054cff', '#24b47e', '#707070'],
  },
  {
    id: 'mono',
    label: 'Monochrome',
    colors: ['#171717', '#3ecf8e', '#525252', '#707070', '#9a9a9a', '#b2b2b2', '#24b47e', '#212121'],
  },
  {
    id: 'ocean',
    label: 'Ocean Depth',
    colors: ['#0284c7', '#0ea5e9', '#0369a1', '#14b8a6', '#38bdf8', '#0f766e', '#1e40af', '#64748b'],
  },
  {
    id: 'terracotta',
    label: 'Terracotta Earth',
    colors: ['#c2410c', '#ea580c', '#9a3412', '#d97706', '#78350f', '#0f766e', '#b45309', '#57534e'],
  },
  {
    id: 'sunset',
    label: 'Sunset Coral',
    colors: ['#f43f5e', '#fb7185', '#f97316', '#facc15', '#a855f7', '#ec4899', '#ef4444', '#fb923c'],
  },
  {
    id: 'nord',
    label: 'Nord Frost',
    colors: ['#5e81ac', '#88c0d0', '#81a1c1', '#a3be8c', '#ebcb8b', '#bf616a', '#b48ead', '#4c566a'],
  },
  {
    id: 'botanical',
    label: 'Botanical Sage',
    colors: ['#2f6f4e', '#5fa07b', '#8fa998', '#d4a373', '#457b9d', '#1b4332', '#b56576', '#a3b18a'],
  },
  {
    id: 'solar',
    label: 'Solar Amber',
    colors: ['#d97706', '#f59e0b', '#b45309', '#eab308', '#ca8a04', '#dc2626', '#475569', '#0d9488'],
  },
  {
    id: 'berry',
    label: 'Berry Plum',
    colors: ['#be185d', '#9d174d', '#7e22ce', '#a21caf', '#db2777', '#6d28d9', '#f43f5e', '#475569'],
  },
  {
    id: 'civic',
    label: 'Civic Blue',
    colors: ['#1d4ed8', '#2563eb', '#3b82f6', '#0d9488', '#334155', '#60a5fa', '#64748b', '#1e3a8a'],
  },
  {
    id: 'okabe_ito',
    label: 'Okabe-Ito (Accessible)',
    colors: ['#0072b2', '#e69f00', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#f0e442', '#171717'],
  },
  {
    id: 'diverging',
    label: 'Warm–Cool Diverging',
    colors: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
  },
  {
    id: 'pastel',
    label: 'Soft Studio',
    colors: ['#6ee7b7', '#93c5fd', '#fcd34d', '#f9a8d4', '#c4b5fd', '#fdba74', '#5eead4', '#cbd5e1'],
  },
];

export function getChartPalette(id: ChartPaletteId): ChartPalette {
  return CHART_PALETTES.find((p) => p.id === id) || CHART_PALETTES[0];
}

export interface ChartConfig {
  id: string;
  title: string;
  subtitle: string;
  chartType: ChartType;
  xField: string;
  yField: string;
  aggregation: ChartAggregation;
  sortBy: ChartSortOrder;
  topN: number | 'all';
  histogramBins: number;
  paletteId: ChartPaletteId;
  customColor?: string;
  xAxisLabel: string;
  yAxisLabel: string;
  showLegend: boolean;
  showGrid: boolean;
  showDataLabels: boolean;
  showTrendline: boolean;
  filterQuery: string;
}

export interface ColumnTopValue {
  value: string;
  count: number;
  pct: number;
}

export interface ColumnProfile {
  name: string;
  inferredType: 'number' | 'string' | 'boolean' | 'date' | 'mixed' | 'empty';
  totalCount: number;
  nonNullCount: number;
  nullCount: number;
  nullPct: number;
  distinctCount: number;
  distinctCapped: boolean;
  // Numeric summary (populated when numericCount > 0 and inferredType === 'number' or mostly numeric)
  numericCount: number;
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  stdDev?: number;
  q1?: number;
  q3?: number;
  iqr?: number;
  outlierCount?: number;
  zeroCount?: number;
  negativeCount?: number;
  // Text summary
  minLen?: number;
  maxLen?: number;
  whitespaceIssueCount: number;
  caseVariantCount: number;
  topValues: ColumnTopValue[];
  sampleValues: string[];
  hasAttentionIssue: boolean;
}

export interface DatasetProfile {
  datasetId: string;
  datasetName: string;
  rowCount: number;
  columnCount: number;
  completenessPct: number;
  totalNullCells: number;
  columnsWithNulls: number;
  columnsWithOutliers: number;
  columnsWithWhitespaceIssues: number;
  numericFields: string[];
  categoricalFields: string[];
  columns: ColumnProfile[];
}

export interface ChartDatum {
  label: string;
  value: number;
  count: number;
  color: string;
  minRange?: number;
  maxRange?: number;
}

export interface ScatterPoint {
  x: number;
  y: number;
  label?: string;
  rowIndex: number;
}

export interface LinearTrendline {
  slope: number;
  intercept: number;
  rSquared: number;
  xMin: number;
  xMax: number;
}

export interface ChartResult {
  chartType: ChartType;
  categories: ChartDatum[];
  scatterPoints: ScatterPoint[];
  trendline: LinearTrendline | null;
  totalRecords: number;
  matchedRecords: number;
  plottedRecords: number;
  isSampled: boolean;
  valueMin: number;
  valueMax: number;
  valueSum: number;
  valueAvg: number;
  xMin: number;
  xMax: number;
  xLabel: string;
  yLabel: string;
  csvHeaders: string[];
  csvRows: Array<Array<string | number>>;
}

export interface CorrelationMatrix {
  fields: string[];
  matrix: number[][];
  sampleSize: number;
}

const MAX_EXACT_DISTINCT = 40_000;
const RESERVOIR_LIMIT = 4_000;
const MAX_TOP_TRACK = 12_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?)?/;

function isBlank(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean' || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function quantileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const weight = idx - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}

/**
 * Single-pass, memory-bounded profiler safe for 340,000+ row datasets.
 */
export function profileDataset(dataset: SpatialDataset): DatasetProfile {
  const features = dataset.geojson?.features || [];
  const rowCount = features.length;
  const fieldNames = dataset.fields.length > 0
    ? dataset.fields.map((f) => f.name)
    : Object.keys(features[0]?.properties || {});

  interface Accumulator {
    nonNull: number;
    numCount: number;
    strCount: number;
    boolCount: number;
    dateCount: number;
    mean: number;
    m2: number;
    min: number;
    max: number;
    zeroCount: number;
    negativeCount: number;
    minLen: number;
    maxLen: number;
    whitespaceIssues: number;
    distinct: Set<string>;
    distinctCapped: boolean;
    freq: Map<string, number>;
    freqCapped: boolean;
    lowerToRaw: Map<string, string>;
    caseVariants: number;
    reservoir: number[];
    sampleValues: string[];
  }

  const accs: Accumulator[] = fieldNames.map(() => ({
    nonNull: 0,
    numCount: 0,
    strCount: 0,
    boolCount: 0,
    dateCount: 0,
    mean: 0,
    m2: 0,
    min: Infinity,
    max: -Infinity,
    zeroCount: 0,
    negativeCount: 0,
    minLen: Infinity,
    maxLen: 0,
    whitespaceIssues: 0,
    distinct: new Set<string>(),
    distinctCapped: false,
    freq: new Map<string, number>(),
    freqCapped: false,
    lowerToRaw: new Map<string, string>(),
    caseVariants: 0,
    reservoir: [],
    sampleValues: [],
  }));

  for (let i = 0; i < rowCount; i++) {
    const props = features[i]?.properties;
    if (!props) continue;

    for (let c = 0; c < fieldNames.length; c++) {
      const acc = accs[c];
      const raw = props[fieldNames[c]];
      if (isBlank(raw)) continue;

      acc.nonNull++;
      const asString = raw instanceof Date
        ? (Number.isNaN(raw.getTime()) ? '' : raw.toISOString())
        : typeof raw === 'object'
          ? JSON.stringify(raw)
          : String(raw);

      if (acc.sampleValues.length < 5 && !acc.sampleValues.includes(asString)) {
        acc.sampleValues.push(asString.slice(0, 60));
      }

      if (typeof raw === 'string') {
        if (raw !== raw.trim() || /  /.test(raw)) {
          acc.whitespaceIssues++;
        }
        const trimmed = raw.trim();
        const lower = trimmed.toLowerCase();
        if (acc.lowerToRaw.size < 5000) {
          const prev = acc.lowerToRaw.get(lower);
          if (prev === undefined) {
            acc.lowerToRaw.set(lower, trimmed);
          } else if (prev !== trimmed) {
            acc.caseVariants++;
          }
        }
        const len = trimmed.length;
        if (len < acc.minLen) acc.minLen = len;
        if (len > acc.maxLen) acc.maxLen = len;
      }

      if (typeof raw === 'boolean') {
        acc.boolCount++;
      } else if (raw instanceof Date || (typeof raw === 'string' && DATE_RE.test(raw.trim()))) {
        acc.dateCount++;
      } else {
        const num = toFiniteNumber(raw);
        if (num !== null) {
          acc.numCount++;
          if (num === 0) acc.zeroCount++;
          if (num < 0) acc.negativeCount++;
          if (num < acc.min) acc.min = num;
          if (num > acc.max) acc.max = num;
          // Welford online mean & variance
          const delta = num - acc.mean;
          acc.mean += delta / acc.numCount;
          const delta2 = num - acc.mean;
          acc.m2 += delta * delta2;
          // Deterministic stride/reservoir sample for quartiles
          if (acc.reservoir.length < RESERVOIR_LIMIT) {
            acc.reservoir.push(num);
          } else {
            const j = (acc.numCount * 2654435761) % acc.numCount;
            if (j < RESERVOIR_LIMIT) {
              acc.reservoir[j] = num;
            }
          }
        } else {
          acc.strCount++;
        }
      }

      const key = asString.trim();
      if (!acc.distinctCapped) {
        acc.distinct.add(key);
        if (acc.distinct.size >= MAX_EXACT_DISTINCT) {
          acc.distinctCapped = true;
        }
      }

      if (acc.freq.has(key)) {
        acc.freq.set(key, (acc.freq.get(key) || 0) + 1);
      } else if (!acc.freqCapped) {
        acc.freq.set(key, 1);
        if (acc.freq.size >= MAX_TOP_TRACK) {
          acc.freqCapped = true;
        }
      }
    }
  }

  let totalNullCells = 0;
  let columnsWithNulls = 0;
  let columnsWithOutliers = 0;
  let columnsWithWhitespaceIssues = 0;
  const numericFields: string[] = [];
  const categoricalFields: string[] = [];

  const columns: ColumnProfile[] = fieldNames.map((name, idx) => {
    const acc = accs[idx];
    const nullCount = Math.max(0, rowCount - acc.nonNull);
    const nullPct = rowCount > 0 ? (nullCount / rowCount) * 100 : 0;
    totalNullCells += nullCount;
    if (nullCount > 0) columnsWithNulls++;
    if (acc.whitespaceIssues > 0) columnsWithWhitespaceIssues++;

    let inferredType: ColumnProfile['inferredType'] = 'empty';
    if (acc.nonNull > 0) {
      const ratio = 0.8;
      if (acc.numCount / acc.nonNull >= ratio) inferredType = 'number';
      else if (acc.boolCount / acc.nonNull >= ratio) inferredType = 'boolean';
      else if (acc.dateCount / acc.nonNull >= ratio) inferredType = 'date';
      else if (acc.strCount / acc.nonNull >= ratio) inferredType = 'string';
      else inferredType = 'mixed';
    }

    if (inferredType === 'number') {
      numericFields.push(name);
    } else if (inferredType !== 'empty') {
      categoricalFields.push(name);
    }

    let median: number | undefined;
    let q1: number | undefined;
    let q3: number | undefined;
    let iqr: number | undefined;
    let outlierCount: number | undefined;
    let stdDev: number | undefined;

    if (inferredType === 'number' && acc.numCount > 0) {
      stdDev = acc.numCount > 1 ? Math.sqrt(Math.max(0, acc.m2 / (acc.numCount - 1))) : 0;
      const sorted = acc.reservoir.slice().sort((a, b) => a - b);
      q1 = quantileSorted(sorted, 0.25);
      median = quantileSorted(sorted, 0.5);
      q3 = quantileSorted(sorted, 0.75);
      iqr = Math.max(0, q3 - q1);

      if (iqr > 0 && sorted.length >= 8) {
        const lowerFence = q1 - 1.5 * iqr;
        const upperFence = q3 + 1.5 * iqr;
        let sampleOutliers = 0;
        for (let k = 0; k < sorted.length; k++) {
          if (sorted[k] < lowerFence || sorted[k] > upperFence) sampleOutliers++;
        }
        outlierCount = acc.numCount > sorted.length
          ? Math.round((sampleOutliers / sorted.length) * acc.numCount)
          : sampleOutliers;
        if (outlierCount > 0) columnsWithOutliers++;
      } else {
        outlierCount = 0;
      }
    }

    const topValues: ColumnTopValue[] = Array.from(acc.freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([value, count]) => ({
        value,
        count,
        pct: acc.nonNull > 0 ? (count / acc.nonNull) * 100 : 0,
      }));

    const hasAttentionIssue = nullPct > 10 || (outlierCount ?? 0) > 0 || acc.whitespaceIssues > 0;

    return {
      name,
      inferredType,
      totalCount: rowCount,
      nonNullCount: acc.nonNull,
      nullCount,
      nullPct,
      distinctCount: acc.distinct.size,
      distinctCapped: acc.distinctCapped,
      numericCount: acc.numCount,
      min: inferredType === 'number' && acc.numCount > 0 ? acc.min : undefined,
      max: inferredType === 'number' && acc.numCount > 0 ? acc.max : undefined,
      mean: inferredType === 'number' && acc.numCount > 0 ? acc.mean : undefined,
      median,
      stdDev,
      q1,
      q3,
      iqr,
      outlierCount,
      zeroCount: inferredType === 'number' ? acc.zeroCount : undefined,
      negativeCount: inferredType === 'number' ? acc.negativeCount : undefined,
      minLen: acc.minLen === Infinity ? undefined : acc.minLen,
      maxLen: acc.maxLen > 0 ? acc.maxLen : undefined,
      whitespaceIssueCount: acc.whitespaceIssues,
      caseVariantCount: acc.caseVariants,
      topValues,
      sampleValues: acc.sampleValues,
      hasAttentionIssue,
    };
  });

  const totalCells = rowCount * fieldNames.length;
  const completenessPct = totalCells > 0 ? ((totalCells - totalNullCells) / totalCells) * 100 : 100;

  return {
    datasetId: dataset.id,
    datasetName: dataset.name,
    rowCount,
    columnCount: fieldNames.length,
    completenessPct,
    totalNullCells,
    columnsWithNulls,
    columnsWithOutliers,
    columnsWithWhitespaceIssues,
    numericFields,
    categoricalFields,
    columns,
  };
}

/**
 * Formats compact human-readable numeric tick values.
 */
export function formatMetricValue(value: number, maxDecimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  if (Number.isInteger(value)) return value.toLocaleString();
  return value.toLocaleString(undefined, { maximumFractionDigits: maxDecimals });
}

function matchesQuickFilter(props: Record<string, any>, query: string): boolean {
  const keys = Object.keys(props);
  for (let i = 0; i < keys.length; i++) {
    const val = props[keys[i]];
    if (val === null || val === undefined) continue;
    if (String(val).toLowerCase().includes(query)) return true;
  }
  return false;
}

/**
 * Builds aggregated chart series, histogram bins, or sampled scatter points from a dataset.
 */
export function buildChartSeries(dataset: SpatialDataset, config: ChartConfig): ChartResult {
  const features = dataset.geojson?.features || [];
  const totalRecords = features.length;
  const palette = getChartPalette(config.paletteId);
  const query = config.filterQuery.trim().toLowerCase();
  const hasFilter = query.length > 0;

  const emptyResult: ChartResult = {
    chartType: config.chartType,
    categories: [],
    scatterPoints: [],
    trendline: null,
    totalRecords,
    matchedRecords: 0,
    plottedRecords: 0,
    isSampled: false,
    valueMin: 0,
    valueMax: 0,
    valueSum: 0,
    valueAvg: 0,
    xMin: 0,
    xMax: 0,
    xLabel: config.xAxisLabel || config.xField,
    yLabel: config.yAxisLabel || (config.aggregation === 'count' ? 'Count' : config.yField),
    csvHeaders: [],
    csvRows: [],
  };

  if (!config.xField || totalRecords === 0) return emptyResult;

  // 1. Histogram mode (distribution of a single numeric column)
  if (config.chartType === 'histogram') {
    const binCount = Math.max(4, Math.min(30, Math.round(config.histogramBins || 12)));
    let minVal = Infinity;
    let maxVal = -Infinity;
    let matchedRecords = 0;
    const validNumbers: number[] = [];

    for (let i = 0; i < totalRecords; i++) {
      const props = features[i]?.properties;
      if (!props) continue;
      if (hasFilter && !matchesQuickFilter(props, query)) continue;
      matchedRecords++;
      const num = toFiniteNumber(props[config.xField]);
      if (num === null) continue;
      if (num < minVal) minVal = num;
      if (num > maxVal) maxVal = num;
      validNumbers.push(num);
    }

    if (validNumbers.length === 0) return { ...emptyResult, matchedRecords };

    const span = maxVal - minVal;
    const effectiveBins = span === 0 ? 1 : binCount;
    const step = span === 0 ? 1 : span / effectiveBins;
    const counts = new Array<number>(effectiveBins).fill(0);

    for (let i = 0; i < validNumbers.length; i++) {
      let b = span === 0 ? 0 : Math.floor((validNumbers[i] - minVal) / step);
      if (b >= effectiveBins) b = effectiveBins - 1;
      if (b < 0) b = 0;
      counts[b]++;
    }

    let maxCount = 0;
    let minCount = Infinity;
    const categories: ChartDatum[] = counts.map((count, idx) => {
      const lo = minVal + idx * step;
      const hi = span === 0 ? maxVal : lo + step;
      if (count > maxCount) maxCount = count;
      if (count < minCount) minCount = count;
      return {
        label: span === 0 ? formatMetricValue(minVal) : `${formatMetricValue(lo, 1)}–${formatMetricValue(hi, 1)}`,
        value: count,
        count,
        minRange: lo,
        maxRange: hi,
        color: config.customColor || palette.colors[0],
      };
    });

    return {
      chartType: 'histogram',
      categories,
      scatterPoints: [],
      trendline: null,
      totalRecords,
      matchedRecords,
      plottedRecords: validNumbers.length,
      isSampled: false,
      valueMin: minCount === Infinity ? 0 : minCount,
      valueMax: maxCount,
      valueSum: validNumbers.length,
      valueAvg: validNumbers.length / effectiveBins,
      xMin: minVal,
      xMax: maxVal,
      xLabel: config.xAxisLabel || config.xField,
      yLabel: config.yAxisLabel || 'Frequency (Count)',
      csvHeaders: ['Bin', 'Range Min', 'Range Max', 'Count'],
      csvRows: categories.map((c) => [c.label, c.minRange ?? '', c.maxRange ?? '', c.count]),
    };
  }

  // 2. Scatter mode (X numeric vs Y numeric with optional linear regression trendline)
  if (config.chartType === 'scatter') {
    if (!config.yField) return emptyResult;
    const MAX_POINTS = 800;
    const points: ScatterPoint[] = [];
    let matchedRecords = 0;
    let validPairs = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    let sumYY = 0;
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;

    for (let i = 0; i < totalRecords; i++) {
      const props = features[i]?.properties;
      if (!props) continue;
      if (hasFilter && !matchesQuickFilter(props, query)) continue;
      matchedRecords++;

      const x = toFiniteNumber(props[config.xField]);
      const y = toFiniteNumber(props[config.yField]);
      if (x === null || y === null) continue;

      validPairs++;
      sumX += x;
      sumY += y;
      sumXY += x * y;
      sumXX += x * x;
      sumYY += y * y;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;

      if (points.length < MAX_POINTS) {
        points.push({ x, y, rowIndex: i });
      } else {
        const j = (validPairs * 2654435761) % validPairs;
        if (j < MAX_POINTS) {
          points[j] = { x, y, rowIndex: i };
        }
      }
    }

    if (validPairs === 0) return { ...emptyResult, matchedRecords };

    let trendline: LinearTrendline | null = null;
    if (validPairs >= 2) {
      const denom = validPairs * sumXX - sumX * sumX;
      if (Math.abs(denom) > 1e-12) {
        const slope = (validPairs * sumXY - sumX * sumY) / denom;
        const intercept = (sumY - slope * sumX) / validPairs;
        const rNum = validPairs * sumXY - sumX * sumY;
        const rDen = Math.sqrt(Math.max(0, (validPairs * sumXX - sumX * sumX) * (validPairs * sumYY - sumY * sumY)));
        const r = rDen > 0 ? rNum / rDen : 0;
        trendline = {
          slope,
          intercept,
          rSquared: r * r,
          xMin,
          xMax,
        };
      }
    }

    return {
      chartType: 'scatter',
      categories: [],
      scatterPoints: points,
      trendline,
      totalRecords,
      matchedRecords,
      plottedRecords: validPairs,
      isSampled: validPairs > MAX_POINTS,
      valueMin: yMin,
      valueMax: yMax,
      valueSum: sumY,
      valueAvg: sumY / validPairs,
      xMin,
      xMax,
      xLabel: config.xAxisLabel || config.xField,
      yLabel: config.yAxisLabel || config.yField,
      csvHeaders: [config.xField, config.yField],
      csvRows: points.map((p) => [p.x, p.y]),
    };
  }

  // 3. Categorical / series aggregation modes: bar, horizontal_bar, line, area, pie, donut
  interface GroupAgg {
    count: number;
    sum: number;
    numCount: number;
    min: number;
    max: number;
  }

  const groups = new Map<string, GroupAgg>();
  let matchedRecords = 0;

  for (let i = 0; i < totalRecords; i++) {
    const props = features[i]?.properties;
    if (!props) continue;
    if (hasFilter && !matchesQuickFilter(props, query)) continue;
    matchedRecords++;

    const rawCat = props[config.xField];
    const cat = isBlank(rawCat) ? '(Empty)' : String(rawCat).trim();

    let agg = groups.get(cat);
    if (!agg) {
      agg = { count: 0, sum: 0, numCount: 0, min: Infinity, max: -Infinity };
      groups.set(cat, agg);
    }
    agg.count++;

    if (config.aggregation !== 'count' && config.yField) {
      const yNum = toFiniteNumber(props[config.yField]);
      if (yNum !== null) {
        agg.numCount++;
        agg.sum += yNum;
        if (yNum < agg.min) agg.min = yNum;
        if (yNum > agg.max) agg.max = yNum;
      }
    }
  }

  const rawItems: Array<{ label: string; value: number; count: number }> = [];
  for (const [label, agg] of groups.entries()) {
    let value = agg.count;
    if (config.aggregation === 'sum') value = agg.sum;
    else if (config.aggregation === 'avg') value = agg.numCount > 0 ? agg.sum / agg.numCount : 0;
    else if (config.aggregation === 'min') value = agg.numCount > 0 ? agg.min : 0;
    else if (config.aggregation === 'max') value = agg.numCount > 0 ? agg.max : 0;
    rawItems.push({ label, value, count: agg.count });
  }

  if (config.sortBy === 'desc') {
    rawItems.sort((a, b) => b.value - a.value);
  } else if (config.sortBy === 'asc') {
    rawItems.sort((a, b) => a.value - b.value);
  } else if (config.sortBy === 'label_asc') {
    rawItems.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  }

  let finalItems = rawItems;
  if (config.topN !== 'all' && rawItems.length > config.topN) {
    finalItems = rawItems.slice(0, config.topN);
    if (config.chartType === 'pie' || config.chartType === 'donut') {
      const rest = rawItems.slice(config.topN);
      let otherVal = 0;
      let otherCount = 0;
      for (let i = 0; i < rest.length; i++) {
        otherVal += rest[i].value;
        otherCount += rest[i].count;
      }
      if (otherVal > 0 || otherCount > 0) {
        finalItems = [...finalItems, { label: `Other (${rest.length})`, value: otherVal, count: otherCount }];
      }
    }
  }

  let valueMin = Infinity;
  let valueMax = -Infinity;
  let valueSum = 0;
  const categories: ChartDatum[] = finalItems.map((item, idx) => {
    if (item.value < valueMin) valueMin = item.value;
    if (item.value > valueMax) valueMax = item.value;
    valueSum += item.value;
    const isMultiColor = config.chartType === 'pie' || config.chartType === 'donut';
    return {
      label: item.label,
      value: item.value,
      count: item.count,
      color: isMultiColor
        ? palette.colors[idx % palette.colors.length]
        : (config.customColor || palette.colors[0]),
    };
  });

  const aggLabel = config.aggregation === 'count'
    ? 'Count'
    : `${config.aggregation.toUpperCase()}(${config.yField})`;

  return {
    chartType: config.chartType,
    categories,
    scatterPoints: [],
    trendline: null,
    totalRecords,
    matchedRecords,
    plottedRecords: matchedRecords,
    isSampled: false,
    valueMin: valueMin === Infinity ? 0 : valueMin,
    valueMax: valueMax === -Infinity ? 0 : valueMax,
    valueSum,
    valueAvg: categories.length > 0 ? valueSum / categories.length : 0,
    xMin: 0,
    xMax: categories.length,
    xLabel: config.xAxisLabel || config.xField,
    yLabel: config.yAxisLabel || aggLabel,
    csvHeaders: [config.xField, aggLabel, 'Record Count'],
    csvRows: categories.map((c) => [c.label, Number(c.value.toFixed(4)), c.count]),
  };
}

/**
 * Computes pairwise Pearson correlation matrix across selected numeric fields.
 */
export function computeCorrelationMatrix(
  dataset: SpatialDataset,
  numericFields: string[],
  maxFields = 8,
): CorrelationMatrix {
  const fields = numericFields.slice(0, maxFields);
  const features = dataset.geojson?.features || [];
  const k = fields.length;
  if (k < 2 || features.length === 0) {
    return { fields, matrix: [], sampleSize: 0 };
  }

  const MAX_SAMPLE = 5_000;
  const stride = features.length > MAX_SAMPLE ? Math.ceil(features.length / MAX_SAMPLE) : 1;
  const sums = new Float64Array(k);
  const counts = new Int32Array(k);
  const rows: Array<Array<number | null>> = [];

  for (let i = 0; i < features.length; i += stride) {
    const props = features[i]?.properties;
    if (!props) continue;
    const vals: Array<number | null> = new Array(k);
    for (let c = 0; c < k; c++) {
      const n = toFiniteNumber(props[fields[c]]);
      vals[c] = n;
      if (n !== null) {
        sums[c] += n;
        counts[c]++;
      }
    }
    rows.push(vals);
  }

  const means = new Float64Array(k);
  for (let c = 0; c < k; c++) {
    means[c] = counts[c] > 0 ? sums[c] / counts[c] : 0;
  }

  const matrix: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let a = 0; a < k; a++) {
    matrix[a][a] = 1;
    for (let b = a + 1; b < k; b++) {
      let num = 0;
      let denA = 0;
      let denB = 0;
      for (let r = 0; r < rows.length; r++) {
        const va = rows[r][a];
        const vb = rows[r][b];
        if (va === null || vb === null) continue;
        const da = va - means[a];
        const db = vb - means[b];
        num += da * db;
        denA += da * da;
        denB += db * db;
      }
      const den = Math.sqrt(denA * denB);
      const corr = den > 0 ? Math.max(-1, Math.min(1, num / den)) : 0;
      matrix[a][b] = corr;
      matrix[b][a] = corr;
    }
  }

  return { fields, matrix, sampleSize: rows.length };
}

function sanitizeFilename(name: string): string {
  return (name || 'omnigeo_chart')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'omnigeo_chart';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

/**
 * Exports an SVG chart element to a standalone `.svg` file.
 */
export function exportChartSvg(svgElement: SVGSVGElement, title: string): void {
  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const serializer = new XMLSerializer();
  const markup = `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(clone)}`;
  const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, `${sanitizeFilename(title)}.svg`);
}

/**
 * Renders an SVG chart element onto a high-DPI canvas and downloads a crisp `.png`.
 */
export async function exportChartPng(
  svgElement: SVGSVGElement,
  title: string,
  scale = 2,
  backgroundColor?: string | null,
): Promise<void> {
  const viewBox = svgElement.viewBox?.baseVal;
  const width = viewBox && viewBox.width > 0 ? viewBox.width : (svgElement.clientWidth || 900);
  const height = viewBox && viewBox.height > 0 ? viewBox.height : (svgElement.clientHeight || 520);

  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));

  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(clone);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render chart image for PNG export.'));
      img.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.scale(scale, scale);

    if (backgroundColor) {
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, width, height);
    }

    ctx.drawImage(img, 0, 0, width, height);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('PNG encoding failed.'))),
        'image/png',
      );
    });
    triggerDownload(pngBlob, `${sanitizeFilename(title)}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Exports aggregated chart data rows as a downloadable CSV file.
 */
export function exportChartDataCsv(result: ChartResult, title: string): void {
  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [
    result.csvHeaders.map(escapeCsv).join(','),
    ...result.csvRows.map((row) => row.map(escapeCsv).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `${sanitizeFilename(title)}_data.csv`);
}
