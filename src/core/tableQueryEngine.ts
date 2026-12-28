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

interface CompiledFilterRule {
  field: string;
  operator: FilterOperator;
  rawValue: string;
  normalizedValue: string;
  numericValue: number;
  hasNumericValue: boolean;
  regex: RegExp | null;
}

function evaluateCompiledValue(
  rawCellVal: unknown,
  rule: CompiledFilterRule,
  caseSensitive: boolean,
  fuzzyThreshold: number
): boolean {
  const isEmpty =
    rawCellVal === null ||
    rawCellVal === undefined ||
    String(rawCellVal).trim() === '';

  if (rule.operator === 'is_empty') return isEmpty;
  if (rule.operator === 'is_not_empty') return !isEmpty;

  switch (rule.operator) {
    case 'contains':
      return normalizeText(rawCellVal, caseSensitive).includes(rule.normalizedValue);
    case 'not_contains':
      return !normalizeText(rawCellVal, caseSensitive).includes(rule.normalizedValue);
    case 'equals': {
      if (!isEmpty && rule.hasNumericValue) {
        const numCell = Number(rawCellVal);
        if (Number.isFinite(numCell)) return numCell === rule.numericValue;
      }
      return normalizeText(rawCellVal, caseSensitive) === rule.normalizedValue;
    }
    case 'exact_equals': {
      const cell = String(rawCellVal ?? '');
      return caseSensitive
        ? cell === rule.rawValue
        : cell.toLowerCase() === rule.rawValue.toLowerCase();
    }
    case 'not_equals': {
      if (!isEmpty && rule.hasNumericValue) {
        const numCell = Number(rawCellVal);
        if (Number.isFinite(numCell)) return numCell !== rule.numericValue;
      }
      return normalizeText(rawCellVal, caseSensitive) !== rule.normalizedValue;
    }
    case 'starts_with':
      return normalizeText(rawCellVal, caseSensitive).startsWith(rule.normalizedValue);
    case 'ends_with':
      return normalizeText(rawCellVal, caseSensitive).endsWith(rule.normalizedValue);
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (isEmpty || rule.rawValue.trim() === '') return false;
      if (rule.hasNumericValue) {
        const numCell = Number(rawCellVal);
        if (Number.isFinite(numCell)) {
          if (rule.operator === 'gt') return numCell > rule.numericValue;
          if (rule.operator === 'gte') return numCell >= rule.numericValue;
          if (rule.operator === 'lt') return numCell < rule.numericValue;
          return numCell <= rule.numericValue;
        }
      }
      const cellText = normalizeText(rawCellVal, caseSensitive);
      if (rule.operator === 'gt') return cellText > rule.normalizedValue;
      if (rule.operator === 'gte') return cellText >= rule.normalizedValue;
      if (rule.operator === 'lt') return cellText < rule.normalizedValue;
      return cellText <= rule.normalizedValue;
    }
    case 'regex':
      return rule.regex ? rule.regex.test(String(rawCellVal ?? '')) : false;
    case 'fuzzy':
      return computeFuzzySimilarity(rule.rawValue, String(rawCellVal ?? ''), caseSensitive) >= fuzzyThreshold;
    default:
      return true;
  }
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
  const schemaFieldNames = fields.length > 0 ? fields.map(f => f.name) : null;
  const globalCandidateFields =
    searchColumn && searchColumn !== '__all__' ? [searchColumn] : schemaFieldNames;

  // Precompile rules, normalized strings, numeric values, and RegExp objects once outside the row loop
  const compiledRules: CompiledFilterRule[] = [];
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (
      r.operator !== 'is_empty' &&
      r.operator !== 'is_not_empty' &&
      r.operator !== 'exact_equals' &&
      r.value.trim() === ''
    ) {
      continue;
    }
    let regex: RegExp | null = null;
    if (r.operator === 'regex' && r.value) {
      try {
        regex = new RegExp(r.value, caseSensitive ? '' : 'i');
      } catch {
        regex = null;
      }
    }
    const trimmed = r.value.trim();
    const numericValue = Number(r.value);
    compiledRules.push({
      field: r.field,
      operator: r.operator,
      rawValue: r.value,
      normalizedValue: normalizeText(r.value, caseSensitive),
      numericValue,
      hasNumericValue: trimmed !== '' && Number.isFinite(numericValue),
      regex,
    });
  }

  // Fast path: when no search, rules, or sorting are active, avoid touching 340k+ feature.properties objects
  if (queryTrimmed === '' && compiledRules.length === 0 && !sortField) {
    const allIndices = new Array<number>(features.length);
    for (let i = 0; i < features.length; i++) allIndices[i] = i;
    return allIndices;
  }

  const matchingIndices: number[] = [];

  for (let idx = 0; idx < features.length; idx++) {
    const props = features[idx]?.properties || {};

    // 1. Global search check
    if (queryTrimmed !== '') {
      const candidateFields = globalCandidateFields || Object.keys(props);
      let matchesGlobal = false;
      for (let f = 0; f < candidateFields.length; f++) {
        const rawVal = props[candidateFields[f]];
        if (rawVal === null || rawVal === undefined) continue;
        const text = normalizeText(rawVal, caseSensitive);
        if (text.includes(normalizedQuery)) {
          matchesGlobal = true;
          break;
        }
        if (fuzzySearch && computeFuzzySimilarity(queryTrimmed, String(rawVal), caseSensitive) >= fuzzyThreshold) {
          matchesGlobal = true;
          break;
        }
      }
      if (!matchesGlobal) continue;
    }

    // 2. Advanced rules check
    if (compiledRules.length > 0) {
      let ruleMatches = ruleLogic === 'AND';
      for (let r = 0; r < compiledRules.length; r++) {
        const rule = compiledRules[r];
        let matched: boolean;
        if (rule.field === '__any__') {
          const fieldNames = schemaFieldNames || Object.keys(props);
          if (rule.operator === 'not_contains' || rule.operator === 'not_equals') {
            matched = fieldNames.every(name =>
              evaluateCompiledValue(props[name], rule, caseSensitive, fuzzyThreshold)
            );
          } else {
            matched = fieldNames.some(name =>
              evaluateCompiledValue(props[name], rule, caseSensitive, fuzzyThreshold)
            );
          }
        } else {
          matched = evaluateCompiledValue(props[rule.field], rule, caseSensitive, fuzzyThreshold);
        }

        if (ruleLogic === 'AND' && !matched) {
          ruleMatches = false;
          break;
        }
        if (ruleLogic === 'OR' && matched) {
          ruleMatches = true;
          break;
        }
      }
      if (!ruleMatches) continue;
    }

    matchingIndices.push(idx);
  }

  // 3. Column sorting
  if (sortField) {
    const dirMultiplier = sortDirection === 'asc' ? 1 : -1;
    const isLarge = matchingIndices.length > 5000;
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    matchingIndices.sort((aIdx, bIdx) => {
      const aVal = features[aIdx]?.properties?.[sortField];
      const bVal = features[bIdx]?.properties?.[sortField];

      const aEmpty = aVal === null || aVal === undefined || aVal === '';
      const bEmpty = bVal === null || bVal === undefined || bVal === '';
      if (aEmpty && bEmpty) return aIdx - bIdx;
      if (aEmpty) return 1; // Always push nulls to the bottom
      if (bEmpty) return -1;

      if (typeof aVal === 'number' && typeof bVal === 'number') {
        return aVal === bVal ? aIdx - bIdx : (aVal - bVal) * dirMultiplier;
      }
      const aNum = Number(aVal);
      const bNum = Number(bVal);
      if (Number.isFinite(aNum) && Number.isFinite(bNum) && String(aVal).trim() !== '' && String(bVal).trim() !== '') {
        if (aNum !== bNum) return (aNum - bNum) * dirMultiplier;
      }

      const aStr = String(aVal);
      const bStr = String(bVal);
      const cmp = isLarge ? (aStr < bStr ? -1 : aStr > bStr ? 1 : 0) : collator.compare(aStr, bStr);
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
      if (subsetFeatures.length > 5000) {
        // Stream chunks directly into Blob parts to stay under V8 max string length limits
        const parts: string[] = ['{"type":"FeatureCollection","features":['];
        const chunkSize = 1000;
        for (let i = 0; i < subsetFeatures.length; i += chunkSize) {
          const slice = subsetFeatures.slice(i, i + chunkSize);
          const serialized = slice.map(f => JSON.stringify(f)).join(',');
          parts.push(i === 0 ? serialized : `,${serialized}`);
        }
        parts.push(']}');
        outputBlob = new Blob(parts, { type: 'application/geo+json;charset=utf-8' });
      } else {
        const jsonStr = JSON.stringify(workingGeoJSON, null, 2);
        outputBlob = new Blob([jsonStr], { type: 'application/geo+json;charset=utf-8' });
      }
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
