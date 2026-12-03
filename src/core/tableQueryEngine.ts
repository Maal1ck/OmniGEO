/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AttributeField, SpatialDataset, SupportedFormat } from '../types/gis';
import { createShapefileZip } from './shapefileBundle';
import { createGeoPackageFile } from './geopackageWriter';
import { geojsonToCSV, geojsonToKML } from './formatParsers';
import { geojsonToDXF, geojsonToGPX } from './cadParser';
import { geojsonToExcelBuffer } from './excelParser';
import { getCRSByCode } from './crsDefinitions';
import { exportDatasetsToFileGdbZip } from './fileGdbEngine';

export type FilterOperator =
  | 'contains'
  | 'not_contains'
  | 'equals'
  | 'exact_equals'
  | 'not_equals'
  | 'starts_with'
  | 'ends_with'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'is_empty'
  | 'is_not_empty'
  | 'regex'
  | 'fuzzy';

export interface TableFilterRule {
  id: string;
  field: string; // '__any__' or specific field name
  operator: FilterOperator;
  value: string;
}

export interface TableQueryConfig {
  globalSearch: string;
  searchColumn: string; // '__all__' or specific field name
  caseSensitive: boolean;
  fuzzySearch: boolean;
  fuzzyThreshold: number; // 0.6 to 1.0
  rules: TableFilterRule[];
  ruleLogic: 'AND' | 'OR';
  sortField: string | null;
  sortDirection: 'asc' | 'desc';
}

export function createDefaultTableQueryConfig(): TableQueryConfig {
  return {
    globalSearch: '',
    searchColumn: '__all__',
    caseSensitive: false,
    fuzzySearch: false,
    fuzzyThreshold: 0.78,
    rules: [],
    ruleLogic: 'AND',
    sortField: null,
    sortDirection: 'asc',
  };
}

function normalizeText(value: unknown, caseSensitive: boolean): string {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();
  return caseSensitive ? str : str.toLowerCase();
}

function stripDiacritics(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '');
}

/**
 * Computes normalized similarity score (0..1) between a query and a cell text.
 * Supports substring matching as well as token/Levenshtein similarity for typos.
 */
export function computeFuzzySimilarity(queryRaw: string, targetRaw: string, caseSensitive = false): number {
  const q = stripDiacritics(normalizeText(queryRaw, caseSensitive));
  const t = stripDiacritics(normalizeText(targetRaw, caseSensitive));
  if (!q || !t) return 0;
  if (t.includes(q)) return 1;

  // Compare against full string and individual tokens in the target cell
  const tokens = [t, ...t.split(/[^\p{L}\p{N}]+/u).filter(Boolean)];
  let bestScore = 0;

  for (const token of tokens) {
    const maxLen = Math.max(q.length, token.length);
    if (maxLen === 0) continue;
    if (Math.abs(q.length - token.length) / maxLen > 0.5) continue;

    const dist = levenshteinDistance(q, token);
    const score = 1 - dist / maxLen;
    if (score > bestScore) {
      bestScore = score;
    }
  }

  return bestScore;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + cost
      );
    }
    prev = curr;
  }
  return prev[n];
}

function evaluateSingleValue(
  rawCellVal: unknown,
  operator: FilterOperator,
  rawRuleVal: string,
  caseSensitive: boolean,
  fuzzyThreshold: number
): boolean {
  const isEmpty =
    rawCellVal === null ||
    rawCellVal === undefined ||
    String(rawCellVal).trim() === '';

  if (operator === 'is_empty') return isEmpty;
  if (operator === 'is_not_empty') return !isEmpty;

  const cellText = normalizeText(rawCellVal, caseSensitive);
  const ruleText = normalizeText(rawRuleVal, caseSensitive);

  switch (operator) {
    case 'contains':
      return cellText.includes(ruleText);
    case 'not_contains':
      return !cellText.includes(ruleText);
    case 'equals': {
      const numCell = Number(rawCellVal);
      const numRule = Number(rawRuleVal);
      if (!isEmpty && rawRuleVal.trim() !== '' && Number.isFinite(numCell) && Number.isFinite(numRule)) {
        return numCell === numRule;
      }
      return cellText === ruleText;
    }
    case 'exact_equals': {
      const cell = String(rawCellVal ?? '');
      return caseSensitive
        ? cell === rawRuleVal
        : cell.toLowerCase() === rawRuleVal.toLowerCase();
    }
    case 'not_equals': {
      const numCell = Number(rawCellVal);
      const numRule = Number(rawRuleVal);
      if (!isEmpty && rawRuleVal.trim() !== '' && Number.isFinite(numCell) && Number.isFinite(numRule)) {
        return numCell !== numRule;
      }
      return cellText !== ruleText;
    }
    case 'starts_with':
      return cellText.startsWith(ruleText);
    case 'ends_with':
      return cellText.endsWith(ruleText);
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (isEmpty || rawRuleVal.trim() === '') return false;
      const numCell = Number(rawCellVal);
      const numRule = Number(rawRuleVal);
      if (Number.isFinite(numCell) && Number.isFinite(numRule)) {
        if (operator === 'gt') return numCell > numRule;
        if (operator === 'gte') return numCell >= numRule;
        if (operator === 'lt') return numCell < numRule;
        return numCell <= numRule;
      }
      if (operator === 'gt') return cellText > ruleText;
      if (operator === 'gte') return cellText >= ruleText;
      if (operator === 'lt') return cellText < ruleText;
      return cellText <= ruleText;
    }
    case 'regex': {
      if (!rawRuleVal) return true;
      try {
        const re = new RegExp(rawRuleVal, caseSensitive ? '' : 'i');
        return re.test(String(rawCellVal ?? ''));
      } catch {
        return false;
      }
    }
    case 'fuzzy': {
      if (!rawRuleVal.trim()) return true;
      return computeFuzzySimilarity(rawRuleVal, String(rawCellVal ?? ''), caseSensitive) >= fuzzyThreshold;
    }
    default:
      return true;
  }
}

function evaluateRuleOnRow(
  props: Record<string, any>,
  fields: AttributeField[],
  rule: TableFilterRule,
  caseSensitive: boolean,
  fuzzyThreshold: number
): boolean {
  if (
    rule.operator !== 'is_empty' &&
    rule.operator !== 'is_not_empty' &&
    rule.operator !== 'exact_equals' &&
    rule.value.trim() === ''
  ) {
    return true;
  }

  if (rule.field === '__any__') {
    const fieldNames = fields.length > 0 ? fields.map(f => f.name) : Object.keys(props);
    if (rule.operator === 'not_contains' || rule.operator === 'not_equals') {
      return fieldNames.every(name =>
        evaluateSingleValue(props[name], rule.operator, rule.value, caseSensitive, fuzzyThreshold)
      );
    }
    return fieldNames.some(name =>
      evaluateSingleValue(props[name], rule.operator, rule.value, caseSensitive, fuzzyThreshold)
    );
  }

  return evaluateSingleValue(props[rule.field], rule.operator, rule.value, caseSensitive, fuzzyThreshold);
}

/**
 * Evaluates global search, multi-rule filter engine, and column sorting against a list of GeoJSON features.
 * Returns the ordered array of matching 0-based row indices from the original `features` array.
 */
export function queryAndSortFeatureIndices(
  features: any[],
  fields: AttributeField[],
  config: TableQueryConfig
): number[] {
  const {
    globalSearch,
    searchColumn,
    caseSensitive,
    fuzzySearch,
    fuzzyThreshold,
    rules,
    ruleLogic,
    sortField,
    sortDirection,
  } = config;

  const queryTrimmed = globalSearch.trim();
  const normalizedQuery = normalizeText(queryTrimmed, caseSensitive);
  const activeRules = rules.filter(
    r =>
      r.operator === 'is_empty' ||
      r.operator === 'is_not_empty' ||
      r.operator === 'exact_equals' ||
      r.value.trim() !== ''
  );

  const matchingIndices: number[] = [];

  for (let idx = 0; idx < features.length; idx++) {
    const props = features[idx]?.properties || {};

    // 1. Global search check
    if (queryTrimmed !== '') {
      const candidateFields =
        searchColumn && searchColumn !== '__all__'
          ? [searchColumn]
          : fields.length > 0
          ? fields.map(f => f.name)
          : Object.keys(props);

      const matchesGlobal = candidateFields.some(colName => {
        const rawVal = props[colName];
        if (rawVal === null || rawVal === undefined) return false;
        const text = normalizeText(rawVal, caseSensitive);
        if (text.includes(normalizedQuery)) return true;
        if (fuzzySearch) {
          return computeFuzzySimilarity(queryTrimmed, String(rawVal), caseSensitive) >= fuzzyThreshold;
        }
        return false;
      });

      if (!matchesGlobal) continue;
    }

    // 2. Advanced rules check
    if (activeRules.length > 0) {
      const ruleMatches =
        ruleLogic === 'AND'
          ? activeRules.every(rule =>
              evaluateRuleOnRow(props, fields, rule, caseSensitive, fuzzyThreshold)
            )
          : activeRules.some(rule =>
              evaluateRuleOnRow(props, fields, rule, caseSensitive, fuzzyThreshold)
            );
      if (!ruleMatches) continue;
    }

    matchingIndices.push(idx);
  }

  // 3. Column sorting
  if (sortField) {
    const dirMultiplier = sortDirection === 'asc' ? 1 : -1;
    matchingIndices.sort((aIdx, bIdx) => {
      const aVal = features[aIdx]?.properties?.[sortField];
      const bVal = features[bIdx]?.properties?.[sortField];

      const aEmpty = aVal === null || aVal === undefined || aVal === '';
      const bEmpty = bVal === null || bVal === undefined || bVal === '';
      if (aEmpty && bEmpty) return aIdx - bIdx;
      if (aEmpty) return 1; // Always push nulls to the bottom
      if (bEmpty) return -1;

      const aNum = Number(aVal);
      const bNum = Number(bVal);
      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return (aVal - bVal) * dirMultiplier;
      }
      if (Number.isFinite(aNum) && Number.isFinite(bNum) && String(aVal).trim() !== '' && String(bVal).trim() !== '') {
        if (aNum !== bNum) return (aNum - bNum) * dirMultiplier;
      }

      const cmp = String(aVal).localeCompare(String(bVal), undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      return cmp !== 0 ? cmp * dirMultiplier : aIdx - bIdx;
    });
  }

  return matchingIndices;
}

export const EXPORT_FORMAT_OPTIONS: Array<{
  format: SupportedFormat;
  label: string;
  extension: string;
  supportsNonSpatial: boolean;
}> = [
  { format: 'geojson', label: 'GeoJSON (.geojson)', extension: '.geojson', supportsNonSpatial: true },
  { format: 'geopackage', label: 'OGC GeoPackage (.gpkg)', extension: '.gpkg', supportsNonSpatial: false },
  { format: 'shapefile', label: 'ESRI Shapefile (.zip)', extension: '.zip', supportsNonSpatial: false },
  { format: 'filegdb', label: 'File Geodatabase archive (.gdb.zip)', extension: '.gdb.zip', supportsNonSpatial: true },
  { format: 'excel', label: 'Excel Workbook (.xlsx)', extension: '.xlsx', supportsNonSpatial: true },
  { format: 'csv', label: 'CSV Table (.csv)', extension: '.csv', supportsNonSpatial: true },
  { format: 'kml', label: 'Google Earth KML (.kml)', extension: '.kml', supportsNonSpatial: false },
  { format: 'gpx', label: 'GPS Exchange (.gpx)', extension: '.gpx', supportsNonSpatial: false },
  { format: 'cad', label: 'AutoCAD DXF (.dxf)', extension: '.dxf', supportsNonSpatial: false },
];

/**
 * Exports a subset of features from a dataset into any supported GIS / tabular format and triggers browser download.
 */
export async function exportFeatureSubset(
  dataset: SpatialDataset,
  subsetFeatures: any[],
  targetFormat: SupportedFormat,
  fileSuffix = 'selection'
): Promise<void> {
  const workingGeoJSON = {
    type: 'FeatureCollection',
    features: subsetFeatures,
  };
  const crsCode = dataset.detectedCRS?.code || 'EPSG:4326';
  const baseLayerName = `${dataset.name}_${fileSuffix}`.replace(/[^a-zA-Z0-9_-]/g, '_');

  const formatMeta = EXPORT_FORMAT_OPTIONS.find(f => f.format === targetFormat) || EXPORT_FORMAT_OPTIONS[0];
  let outputBlob: Blob;

  switch (targetFormat) {
    case 'geopackage': {
      outputBlob = await createGeoPackageFile(workingGeoJSON, baseLayerName, crsCode);
      break;
    }
    case 'shapefile': {
      outputBlob = await createShapefileZip(workingGeoJSON, baseLayerName, crsCode);
      break;
    }
    case 'filegdb': {
      const subsetDataset: SpatialDataset = {
        ...dataset,
        name: baseLayerName,
        featureCount: subsetFeatures.length,
        geojson: workingGeoJSON,
        detectedCRS: getCRSByCode(crsCode) || dataset.detectedCRS,
      };
      outputBlob = await exportDatasetsToFileGdbZip([subsetDataset], baseLayerName);
      break;
    }
    case 'excel': {
      const excelBuf = geojsonToExcelBuffer(
        workingGeoJSON,
        baseLayerName,
        'yyyy-mm-dd',
        dataset.fields.filter(f => f.type === 'date').map(f => f.name)
      );
      outputBlob = new Blob([excelBuf.slice().buffer as ArrayBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      break;
    }
    case 'csv': {
      const csvString = geojsonToCSV(workingGeoJSON);
      outputBlob = new Blob([csvString], { type: 'text/csv;charset=utf-8' });
      break;
    }
    case 'kml': {
      const kmlString = geojsonToKML(workingGeoJSON, baseLayerName);
      outputBlob = new Blob([kmlString], { type: 'application/vnd.google-earth.kml+xml' });
      break;
    }
    case 'gpx': {
      const gpxString = geojsonToGPX(workingGeoJSON, baseLayerName);
      outputBlob = new Blob([gpxString], { type: 'application/gpx+xml;charset=utf-8' });
      break;
    }
    case 'cad': {
      const dxfString = geojsonToDXF(workingGeoJSON);
      outputBlob = new Blob([dxfString], { type: 'application/dxf;charset=utf-8' });
      break;
    }
    case 'geojson':
    default: {
      const jsonStr = JSON.stringify(workingGeoJSON, null, 2);
      outputBlob = new Blob([jsonStr], { type: 'application/geo+json;charset=utf-8' });
      break;
    }
  }

  const url = URL.createObjectURL(outputBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseLayerName}${formatMeta.extension}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
