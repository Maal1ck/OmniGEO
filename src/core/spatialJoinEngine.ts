/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { SpatialDataset, AttributeField, GeometryType } from '../types/gis';
import { getCRSByCode } from './crsDefinitions';
import { reprojectGeoJSON } from './crsEngine';
import { computeGeoJSONBounds, detectGeometryType, validateDatasetGeometries } from './geometryValidation';
import { extractSchemaFields } from './formatParsers';
import { PackedRTree, SpatialIndexItem } from './spatialIndex';

export type AttributeJoinType = 'left' | 'inner';
export type SpatialPredicate = 'intersects' | 'within' | 'contains';

export interface AttributeJoinKeyPair {
  targetField: string;
  sourceField: string;
}

export interface AttributeJoinOptions {
  targetDataset: SpatialDataset;
  sourceDataset: SpatialDataset;
  targetKeyField?: string;
  sourceKeyField?: string;
  keyPairs?: AttributeJoinKeyPair[];
  joinType: AttributeJoinType;
  selectedSourceFields: string[];
  prefix?: string;
  outputName: string;
  caseSensitive?: boolean;
  fuzzyMatching?: boolean;
  fuzzyThreshold?: number;
  previewMaxRows?: number;
}

export interface SpatialJoinOptions {
  targetDataset: SpatialDataset;
  sourceDataset: SpatialDataset;
  predicate: SpatialPredicate;
  joinType: 'left' | 'inner';
  selectedSourceFields: string[];
  prefix?: string;
  outputName: string;
  previewMaxRows?: number;
}

export interface JoinExecutionSummary {
  dataset: SpatialDataset;
  targetCount: number;
  matchedCount: number;
  exactMatchedCount?: number;
  fuzzyMatchedCount: number;
  unmatchedCount: number;
  matchPercentage: number;
  addedFieldCount: number;
  sampleRows: Record<string, any>[];
  isEstimate?: boolean;
  sampleCount?: number;
  estimatedMatchedCount?: number;
  estimatedOutputCount?: number;
  duplicateSourceKeyCount?: number;
  unmatchedTargetKeySamples?: string[];
  sourceKeySamples?: string[];
}

const KEY_DELIMITER = '\u001F';
const NUMERIC_KEY_RE = /^[+-]?\d+(?:[.,]\d+)?$/;

function resolveAttributeKeyPairs(options: AttributeJoinOptions): AttributeJoinKeyPair[] {
  const rawPairs = options.keyPairs && options.keyPairs.length > 0
    ? options.keyPairs
    : [{ targetField: options.targetKeyField || '', sourceField: options.sourceKeyField || '' }];
  return rawPairs.filter(pair => Boolean(pair.targetField && pair.sourceField));
}

function normalizeNumericString(str: string): string | null {
  if (!NUMERIC_KEY_RE.test(str)) return null;
  let s = str.replace(',', '.');
  let sign = '';
  if (s.startsWith('+')) {
    s = s.slice(1);
  } else if (s.startsWith('-')) {
    sign = '-';
    s = s.slice(1);
  }
  const dotIdx = s.indexOf('.');
  let intPart = dotIdx === -1 ? s : s.slice(0, dotIdx);
  let fracPart = dotIdx === -1 ? '' : s.slice(dotIdx + 1);
  intPart = intPart.replace(/^0+/, '') || '0';
  if (fracPart) {
    fracPart = fracPart.replace(/0+$/, '');
  }
  if (intPart === '0' && !fracPart) return '0';
  return fracPart ? `${sign}${intPart}.${fracPart}` : `${sign}${intPart}`;
}

/**
 * Normalizes values for flexible attribute comparison:
 * trims whitespace/NBSP, collapses repeated spaces, normalizes pure numbers
 * (e.g. '01' === 1, '12.0' === 12, '12,5' === 12.5, -0 === 0), and folds case when requested.
 */
function normalizeKeyValue(val: any, caseSensitive: boolean = false): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    return val === 0 ? '0' : String(val);
  }
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString();
  }
  let str = String(val).replace(/\u00A0/g, ' ').trim().replace(/\s+/g, ' ');
  if (!str) return '';
  const numNorm = normalizeNumericString(str);
  if (numNorm !== null) return numNorm;
  if (!caseSensitive) {
    str = str.toLowerCase();
  }
  return str;
}

function buildCompositeExactKey(
  props: Record<string, any>,
  pairs: AttributeJoinKeyPair[],
  side: 'targetField' | 'sourceField',
  caseSensitive: boolean
): string {
  if (pairs.length === 0) return '';
  const parts: string[] = new Array(pairs.length);
  for (let i = 0; i < pairs.length; i++) {
    const val = normalizeKeyValue(props[pairs[i][side]], caseSensitive);
    if (!val) return '';
    parts[i] = val;
  }
  return parts.length === 1 ? parts[0] : parts.join(KEY_DELIMITER);
}

function formatKeyForDisplay(
  props: Record<string, any>,
  pairs: AttributeJoinKeyPair[],
  side: 'targetField' | 'sourceField'
): string {
  return pairs
    .map((p) => {
      const v = props[p[side]];
      return v === null || v === undefined ? '' : String(v).trim();
    })
    .filter(Boolean)
    .join(' | ');
}

function sampleEvenly<T>(items: T[], maxCount: number): T[] {
  if (items.length <= maxCount || maxCount <= 0) return items;
  const sampled: T[] = new Array(maxCount);
  const step = (items.length - 1) / Math.max(1, maxCount - 1);
  for (let i = 0; i < maxCount; i++) {
    sampled[i] = items[Math.round(i * step)];
  }
  return sampled;
}

function calcMatchPercentage(matched: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((matched / total) * 1000) / 10;
}

function normalizeFuzzyValue(value: string, caseSensitive = false): string {
  const normalized = value
    .replace(/\u00A0/g, ' ')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return caseSensitive ? normalized : normalized.toLowerCase();
}

function getBigrams(value: string): Set<string> {
  const bigrams = new Set<string>();
  for (let i = 0; i < value.length - 1; i++) {
    bigrams.add(value.slice(i, i + 2));
  }
  return bigrams;
}

let levenshteinPrevBuf = new Int32Array(256);
let levenshteinCurrBuf = new Int32Array(256);

function levenshteinDistanceAtMost(left: string, right: string, maxDistance: number): number | null {
  const m = left.length;
  const n = right.length;
  if (Math.abs(m - n) > maxDistance) return null;
  if (m === 0) return n <= maxDistance ? n : null;
  if (n === 0) return m <= maxDistance ? m : null;

  const needed = n + 1;
  if (levenshteinPrevBuf.length < needed) {
    const newLen = Math.max(needed, levenshteinPrevBuf.length * 2);
    levenshteinPrevBuf = new Int32Array(newLen);
    levenshteinCurrBuf = new Int32Array(newLen);
  }

  let previous = levenshteinPrevBuf;
  let current = levenshteinCurrBuf;
  for (let j = 0; j <= n; j++) previous[j] = j;

  for (let i = 1; i <= m; i++) {
    current[0] = i;
    let rowMinimum = i;
    const leftCode = left.charCodeAt(i - 1);
    const start = Math.max(1, i - maxDistance);
    const end = Math.min(n, i + maxDistance);

    if (start > 1) {
      current[start - 1] = maxDistance + 1;
    }
    for (let j = start; j <= end; j++) {
      const cost = leftCode === right.charCodeAt(j - 1) ? 0 : 1;
      let val = previous[j - 1] + cost;
      const ins = current[j - 1] + 1;
      const del = previous[j] + 1;
      if (ins < val) val = ins;
      if (del < val) val = del;
      current[j] = val;
      if (val < rowMinimum) rowMinimum = val;
    }
    if (end < n) {
      current[end + 1] = maxDistance + 1;
    }
    if (rowMinimum > maxDistance) return null;

    const tmp = previous;
    previous = current;
    current = tmp;
  }

  return previous[n] <= maxDistance ? previous[n] : null;
}

function normalizeComparableValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  if (typeof value === 'object') return JSON.stringify(value) || '';
  return String(value).trim().toLowerCase();
}

function countSharedValueMatches(
  targetProperties: Record<string, any>,
  sourceProperties: Record<string, any>,
  targetKeyFields: string[],
  sourceKeyFields: string[]
): number {
  const excludedNames = new Set<string>();
  for (const field of targetKeyFields) {
    excludedNames.add(normalizeFuzzyValue(field).replace(/\s/g, ''));
  }
  for (const field of sourceKeyFields) {
    excludedNames.add(normalizeFuzzyValue(field).replace(/\s/g, ''));
  }
  const sourceValues = new Map<string, unknown>();
  for (const [name, value] of Object.entries(sourceProperties)) {
    const normalizedName = normalizeFuzzyValue(name).replace(/\s/g, '');
    if (normalizedName && !excludedNames.has(normalizedName)) {
      sourceValues.set(normalizedName, value);
    }
  }

  let matches = 0;
  for (const [name, value] of Object.entries(targetProperties)) {
    const normalizedName = normalizeFuzzyValue(name).replace(/\s/g, '');
    if (!normalizedName || excludedNames.has(normalizedName) || !sourceValues.has(normalizedName)) continue;
    const targetValue = normalizeComparableValue(value);
    const sourceValue = normalizeComparableValue(sourceValues.get(normalizedName));
    if (targetValue && sourceValue && targetValue === sourceValue) matches++;
  }
  return matches;
}

interface FuzzyCompositeEntry {
  parts: string[];
  rows: Record<string, any>[];
}

interface FuzzyPartitionBucket {
  entries: Map<string, FuzzyCompositeEntry>;
  bigramIndex: Map<string, Set<string>>;
}

/**
 * Executes an Attribute (tabular) join between two spatial datasets.
 * Supports single-column and multi-column composite keys, including mixed exact + fuzzy text matching.
 */
export function executeAttributeJoin(options: AttributeJoinOptions): JoinExecutionSummary {
  const {
    targetDataset,
    sourceDataset,
    joinType,
    selectedSourceFields,
    prefix = '',
    outputName,
    caseSensitive = false,
    fuzzyMatching = false,
    fuzzyThreshold = 0.85,
    previewMaxRows,
  } = options;

  const keyPairs = resolveAttributeKeyPairs(options);
  const targetKeyFields = keyPairs.map(pair => pair.targetField);
  const sourceKeyFields = keyPairs.map(pair => pair.sourceField);

  const allTargetFeatures = targetDataset.geojson?.features || [];
  const sourceFeatures = sourceDataset.geojson?.features || [];

  const targetFieldTypes = new Map(targetDataset.fields.map(field => [field.name, field.type]));
  const sourceFieldTypes = new Map(sourceDataset.fields.map(field => [field.name, field.type]));

  // Partition pairs into fuzzy-eligible text pairs and exact-constrained pairs.
  // Only skip fuzzy matching on a pair if BOTH sides are strictly numeric or boolean.
  const fuzzyPairs: AttributeJoinKeyPair[] = [];
  const exactConstraintPairs: AttributeJoinKeyPair[] = [];
  for (const pair of keyPairs) {
    const tType = targetFieldTypes.get(pair.targetField);
    const sType = sourceFieldTypes.get(pair.sourceField);
    const bothStrictlyNonText =
      (tType === 'number' || tType === 'boolean') &&
      (sType === 'number' || sType === 'boolean');
    if (fuzzyMatching && !bothStrictlyNonText) {
      fuzzyPairs.push(pair);
    } else {
      exactConstraintPairs.push(pair);
    }
  }
  const canUseFuzzy = fuzzyMatching && fuzzyPairs.length > 0;

  // For exact (non-fuzzy) joins, scan ALL target rows even in preview mode so counts are 100% accurate!
  // For fuzzy joins on large tables, use an evenly stratified sample across the whole dataset.
  const isPreviewMode = Boolean(previewMaxRows && previewMaxRows > 0);
  const useStratifiedSample = Boolean(
    isPreviewMode && canUseFuzzy && allTargetFeatures.length > (previewMaxRows as number)
  );
  const targetFeatures = useStratifiedSample
    ? sampleEvenly(allTargetFeatures, previewMaxRows as number)
    : allTargetFeatures;

  // Index the source features by exact normalized composite key for O(1) lookups
  const sourceIndex = new Map<string, Record<string, any>>();
  const fuzzyBuckets = new Map<string, FuzzyPartitionBucket>();
  let duplicateSourceKeyCount = 0;
  const sourceKeySamples: string[] = [];
  const seenSourceSample = new Set<string>();

  for (const sf of sourceFeatures) {
    if (!sf.properties) continue;
    const key = buildCompositeExactKey(sf.properties, keyPairs, 'sourceField', caseSensitive);
    if (key) {
      if (!sourceIndex.has(key)) {
        sourceIndex.set(key, sf.properties);
        if (sourceKeySamples.length < 3) {
          const display = formatKeyForDisplay(sf.properties, keyPairs, 'sourceField');
          if (display && !seenSourceSample.has(display)) {
            seenSourceSample.add(display);
            sourceKeySamples.push(display);
          }
        }
      } else {
        duplicateSourceKeyCount++;
      }
    }

    if (canUseFuzzy) {
      const exactBucketKey = exactConstraintPairs.length > 0
        ? buildCompositeExactKey(sf.properties, exactConstraintPairs, 'sourceField', caseSensitive)
        : '';
      if (exactConstraintPairs.length > 0 && !exactBucketKey) continue;

      const fuzzyParts: string[] = new Array(fuzzyPairs.length);
      let validFuzzy = true;
      for (let p = 0; p < fuzzyPairs.length; p++) {
        const rawVal = sf.properties[fuzzyPairs[p].sourceField];
        if (rawVal === null || rawVal === undefined) {
          validFuzzy = false;
          break;
        }
        const normalized = normalizeFuzzyValue(String(rawVal), caseSensitive);
        if (!normalized) {
          validFuzzy = false;
          break;
        }
        fuzzyParts[p] = normalized;
      }
      if (!validFuzzy) continue;

      const compositeFuzzyKey = fuzzyParts.length === 1 ? fuzzyParts[0] : fuzzyParts.join(KEY_DELIMITER);
      let bucket = fuzzyBuckets.get(exactBucketKey);
      if (!bucket) {
        bucket = { entries: new Map(), bigramIndex: new Map() };
        fuzzyBuckets.set(exactBucketKey, bucket);
      }

      const existing = bucket.entries.get(compositeFuzzyKey);
      if (existing) {
        existing.rows.push(sf.properties);
      } else {
        bucket.entries.set(compositeFuzzyKey, { parts: fuzzyParts, rows: [sf.properties] });
        const joinedForBigrams = fuzzyParts.join(' ');
        for (const bigram of getBigrams(joinedForBigrams)) {
          let keys = bucket.bigramIndex.get(bigram);
          if (!keys) {
            keys = new Set<string>();
            bucket.bigramIndex.set(bigram, keys);
          }
          keys.add(compositeFuzzyKey);
        }
      }
    }
  }

  const threshold = Number.isFinite(fuzzyThreshold)
    ? Math.max(0.6, Math.min(1, fuzzyThreshold))
    : 0.85;
  const maxPreviewJoined = isPreviewMode ? Math.min(20, previewMaxRows as number) : Infinity;
  const joinedFeatures: any[] = [];
  let matchedCount = 0;
  let exactMatchedCount = 0;
  let fuzzyMatchedCount = 0;
  const unmatchedTargetKeySamples: string[] = [];
  const seenUnmatchedSample = new Set<string>();

  for (let i = 0; i < targetFeatures.length; i++) {
    const tf = targetFeatures[i];
    const propsRef = tf.properties || {};
    const key = buildCompositeExactKey(propsRef, keyPairs, 'targetField', caseSensitive);

    let matchingSourceProps = key ? sourceIndex.get(key) : undefined;
    let fuzzyMatched = false;

    if (!matchingSourceProps && canUseFuzzy) {
      const exactBucketKey = exactConstraintPairs.length > 0
        ? buildCompositeExactKey(propsRef, exactConstraintPairs, 'targetField', caseSensitive)
        : '';
      const bucket = (exactConstraintPairs.length === 0 || exactBucketKey)
        ? fuzzyBuckets.get(exactBucketKey)
        : undefined;

      if (bucket) {
        const targetParts: string[] = new Array(fuzzyPairs.length);
        let validTargetFuzzy = true;
        for (let p = 0; p < fuzzyPairs.length; p++) {
          const rawVal = propsRef[fuzzyPairs[p].targetField];
          if (rawVal === null || rawVal === undefined) {
            validTargetFuzzy = false;
            break;
          }
          const normalized = normalizeFuzzyValue(String(rawVal), caseSensitive);
          if (!normalized) {
            validTargetFuzzy = false;
            break;
          }
          targetParts[p] = normalized;
        }

        if (validTargetFuzzy) {
          const joinedTarget = targetParts.join(' ');
          let candidateKeys: Iterable<string>;
          if (joinedTarget.length < 7 || bucket.entries.size <= 150) {
            candidateKeys = bucket.entries.keys();
          } else {
            const candidates = new Set<string>();
            for (const bigram of getBigrams(joinedTarget)) {
              const matchedKeys = bucket.bigramIndex.get(bigram);
              if (!matchedKeys) continue;
              for (const ck of matchedKeys) {
                candidates.add(ck);
              }
            }
            candidateKeys = candidates;
          }

          const bestCandidates: FuzzyCompositeEntry[] = [];
          let bestScore = -1;

          for (const candidateKey of candidateKeys) {
            const entry = bucket.entries.get(candidateKey);
            if (!entry) continue;
            let scoreSum = 0;
            let allPairsPassed = true;
            for (let p = 0; p < fuzzyPairs.length; p++) {
              const left = targetParts[p];
              const right = entry.parts[p];
              const maxLength = Math.max(left.length, right.length);
              if (maxLength === 0) {
                allPairsPassed = false;
                break;
              }
              const maxDistance = Math.floor((1 - threshold) * maxLength + 1e-9);
              const distance = levenshteinDistanceAtMost(left, right, maxDistance);
              if (distance === null) {
                allPairsPassed = false;
                break;
              }
              scoreSum += 1 - distance / maxLength;
            }
            if (!allPairsPassed) continue;

            const score = scoreSum / fuzzyPairs.length;
            if (score > bestScore) {
              bestScore = score;
              bestCandidates.length = 0;
              bestCandidates.push(entry);
            } else if (score === bestScore) {
              bestCandidates.push(entry);
            }
          }

          const bestRows: Record<string, any>[] = [];
          for (let c = 0; c < bestCandidates.length; c++) {
            const rows = bestCandidates[c].rows;
            for (let r = 0; r < rows.length; r++) {
              bestRows.push(rows[r]);
            }
          }

          if (bestRows.length === 1) {
            matchingSourceProps = bestRows[0];
          } else if (bestRows.length > 1) {
            // Prefer the row with the strongest shared-attribute context, otherwise deterministically pick bestRows[0]
            let bestRow = bestRows[0];
            let highestSharedMatches = -1;
            for (let r = 0; r < bestRows.length; r++) {
              const shared = countSharedValueMatches(
                propsRef,
                bestRows[r],
                targetKeyFields,
                sourceKeyFields
              );
              if (shared > highestSharedMatches) {
                highestSharedMatches = shared;
                bestRow = bestRows[r];
              }
            }
            matchingSourceProps = bestRow;
          }

          fuzzyMatched = matchingSourceProps !== undefined;
        }
      }
    }

    if (matchingSourceProps) {
      matchedCount++;
      if (fuzzyMatched) fuzzyMatchedCount++;
      else exactMatchedCount++;
      if (joinedFeatures.length < maxPreviewJoined) {
        const targetProps = { ...propsRef };
        for (const field of selectedSourceFields) {
          const outFieldName = prefix ? `${prefix}${field}` : field;
          targetProps[outFieldName] = matchingSourceProps[field] ?? null;
        }
        joinedFeatures.push({
          ...tf,
          properties: targetProps,
        });
      }
    } else {
      if (unmatchedTargetKeySamples.length < 3) {
        const display = formatKeyForDisplay(propsRef, keyPairs, 'targetField');
        if (display && !seenUnmatchedSample.has(display)) {
          seenUnmatchedSample.add(display);
          unmatchedTargetKeySamples.push(display);
        }
      }
      if (joinType === 'left' && joinedFeatures.length < maxPreviewJoined) {
        const targetProps = { ...propsRef };
        for (const field of selectedSourceFields) {
          const outFieldName = prefix ? `${prefix}${field}` : field;
          targetProps[outFieldName] = null;
        }
        joinedFeatures.push({
          ...tf,
          properties: targetProps,
        });
      }
    }
  }

  const evaluatedCount = targetFeatures.length;
  const totalTargetCount = allTargetFeatures.length;
  const unmatchedCount = evaluatedCount - matchedCount;
  const matchPercentage = calcMatchPercentage(matchedCount, evaluatedCount);
  const estimatedMatchedCount = useStratifiedSample
    ? Math.round((matchedCount / Math.max(1, evaluatedCount)) * totalTargetCount)
    : matchedCount;
  const estimatedOutputCount = joinType === 'inner'
    ? estimatedMatchedCount
    : totalTargetCount;

  const geojson = {
    type: 'FeatureCollection',
    features: joinedFeatures,
  };

  const isTargetNonSpatial = Boolean(targetDataset.isNonSpatial || targetDataset.geometryType === 'Unknown');
  const detectedCRS = targetDataset.detectedCRS || getCRSByCode('EPSG:4326')!;
  const bounds: [number, number, number, number] = isPreviewMode || isTargetNonSpatial
    ? (targetDataset.bounds || [0, 0, 0, 0])
    : computeGeoJSONBounds(geojson);
  let fields: SpatialDataset['fields'] = isPreviewMode
    ? [
        ...targetDataset.fields,
        ...selectedSourceFields
          .map((f): AttributeField => {
            const outName = prefix ? `${prefix}${f}` : f;
            const sf = sourceDataset.fields.find((src) => src.name === f);
            return {
              name: outName,
              type: sf?.type || 'string',
              sampleValues: sf?.sampleValues || [],
            };
          })
          .filter((nf) => !targetDataset.fields.some((tf) => tf.name === nf.name)),
      ]
    : extractSchemaFields(geojson);
  if (fields.length === 0) {
    fields = [...targetDataset.fields];
  }
  const validationIssues = isPreviewMode || isTargetNonSpatial
    ? []
    : validateDatasetGeometries(geojson, detectedCRS.code);

  const cleanName = outputName.trim() || `${targetDataset.name}_joined_${sourceDataset.name}`;
  const newDataset: SpatialDataset = {
    id: `ds-join-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    originalFileName: isTargetNonSpatial ? `${cleanName}.csv` : `${cleanName}.geojson`,
    format: isTargetNonSpatial ? targetDataset.format : 'geojson',
    sizeBytes: targetDataset.sizeBytes + Math.round(sourceDataset.sizeBytes * 0.4),
    featureCount: isPreviewMode ? estimatedOutputCount : joinedFeatures.length,
    geometryType: isTargetNonSpatial ? 'Unknown' : targetDataset.geometryType,
    detectedCRS,
    crsStatus: isTargetNonSpatial ? 'verified' : (targetDataset.crsStatus || 'verified'),
    bounds,
    fields,
    geojson,
    validationIssues,
    status: validationIssues.some(i => i.severity === 'error') ? 'invalid' : validationIssues.length > 0 ? 'warning' : 'ready',
    addedAt: Date.now(),
    isNonSpatial: isTargetNonSpatial,
    primaryKeyColumn: targetDataset.primaryKeyColumn,
    tableComment: targetDataset.tableComment,
  };

  const sampleRows = joinedFeatures.slice(0, 8).map(f => f.properties || {});

  return {
    dataset: newDataset,
    targetCount: totalTargetCount,
    matchedCount,
    exactMatchedCount,
    fuzzyMatchedCount,
    unmatchedCount,
    matchPercentage,
    addedFieldCount: selectedSourceFields.length,
    sampleRows,
    isEstimate: useStratifiedSample,
    sampleCount: useStratifiedSample ? evaluatedCount : undefined,
    estimatedMatchedCount,
    estimatedOutputCount,
    duplicateSourceKeyCount,
    unmatchedTargetKeySamples,
    sourceKeySamples,
  };
}

/**
 * Tests if point [x, y] is inside a polygon ring using ray-casting algorithm
 */
function isPointInRing(point: [number, number], ring: number[][]): boolean {
  if (!ring || ring.length < 3) return false;
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Checks if point is inside a GeoJSON Polygon or MultiPolygon
 */
function isPointInPolygonGeometry(point: [number, number], geometry: any): boolean {
  if (!geometry || !geometry.coordinates) return false;
  const { type, coordinates } = geometry;

  if (type === 'Polygon') {
    // Exterior ring must contain point, and no holes must contain point
    if (!coordinates[0] || !isPointInRing(point, coordinates[0])) return false;
    for (let h = 1; h < coordinates.length; h++) {
      if (isPointInRing(point, coordinates[h])) return false; // Inside a hole
    }
    return true;
  }

  if (type === 'MultiPolygon') {
    for (const poly of coordinates) {
      if (poly[0] && isPointInRing(point, poly[0])) {
        let inHole = false;
        for (let h = 1; h < poly.length; h++) {
          if (isPointInRing(point, poly[h])) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return true;
      }
    }
  }

  return false;
}

/**
 * Computes bounding box [minX, minY, maxX, maxY] for a feature geometry
 */
function getGeometryBBox(geom: any): [number, number, number, number] | null {
  if (!geom || !geom.coordinates) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  function traverse(coords: any) {
    if (!coords || !Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const [x, y] = coords;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    } else {
      for (const item of coords) traverse(item);
    }
  }

  traverse(geom.coordinates);
  if (!Number.isFinite(minX)) return null;
  return [minX, minY, maxX, maxY];
}

/**
 * Checks if two bounding boxes overlap
 */
function bboxesOverlap(b1: [number, number, number, number], b2: [number, number, number, number]): boolean {
  return !(b1[2] < b2[0] || b1[0] > b2[2] || b1[3] < b2[1] || b1[1] > b2[3]);
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

function isPointNearLineGeometry(point: [number, number], geom: any, tol = 1e-6): boolean {
  const tolSq = tol * tol;
  const lines = geom.type === 'LineString' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates : [];
  for (const line of lines) {
    if (!Array.isArray(line)) continue;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      if (!a || !b) continue;
      if (pointToSegmentDistSq(point[0], point[1], a[0], a[1], b[0], b[1]) <= tolSq) {
        return true;
      }
    }
  }
  return false;
}

function isPointOnRingBoundary(point: [number, number], ring: number[][], tol = 1e-9): boolean {
  if (!ring || ring.length < 2) return false;
  const tolSq = tol * tol;
  for (let i = 0; i < ring.length - 1; i++) {
    if (pointToSegmentDistSq(point[0], point[1], ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]) <= tolSq) {
      return true;
    }
  }
  return false;
}

function getPolygonExteriorRings(geom: any): number[][][] {
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates) && geom.coordinates[0]) {
    return [geom.coordinates[0]];
  }
  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
    return geom.coordinates.map((p: any) => p?.[0]).filter(Boolean);
  }
  return [];
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  const onSeg = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.min(px, rx) - 1e-12 <= qx && qx <= Math.max(px, rx) + 1e-12 &&
    Math.min(py, ry) - 1e-12 <= qy && qy <= Math.max(py, ry) + 1e-12;
  if (Math.abs(o1) < 1e-12 && onSeg(ax, ay, cx, cy, bx, by)) return true;
  if (Math.abs(o2) < 1e-12 && onSeg(ax, ay, dx, dy, bx, by)) return true;
  if (Math.abs(o3) < 1e-12 && onSeg(cx, cy, ax, ay, dx, dy)) return true;
  if (Math.abs(o4) < 1e-12 && onSeg(cx, cy, bx, by, dx, dy)) return true;
  return false;
}

function ringsEdgesIntersect(tRings: number[][][], sRings: number[][][]): boolean {
  for (const tRing of tRings) {
    for (let i = 0; i < tRing.length - 1; i++) {
      const a = tRing[i];
      const b = tRing[i + 1];
      for (const sRing of sRings) {
        for (let j = 0; j < sRing.length - 1; j++) {
          const c = sRing[j];
          const d = sRing[j + 1];
          if (segmentsIntersect(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1])) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * Evaluates spatial relationship between target feature and join feature with optional precomputed bounding boxes.
 */
function testSpatialPredicate(
  targetGeom: any,
  sourceGeom: any,
  predicate: SpatialPredicate,
  precomputedTargetBBox?: [number, number, number, number],
  precomputedSourceBBox?: [number, number, number, number]
): boolean {
  if (!targetGeom || !sourceGeom) return false;

  const targetBBox = precomputedTargetBBox || getGeometryBBox(targetGeom);
  const sourceBBox = precomputedSourceBBox || getGeometryBBox(sourceGeom);
  if (!targetBBox || !sourceBBox || !bboxesOverlap(targetBBox, sourceBBox)) {
    return false;
  }

  const targetType = targetGeom.type;
  const sourceType = sourceGeom.type;

  // Case 1: Target is Point
  if (targetType === 'Point') {
    const pt: [number, number] = targetGeom.coordinates;
    if (sourceType.includes('Polygon')) {
      if (predicate === 'contains') return false; // Point cannot contain a polygon
      if (isPointInPolygonGeometry(pt, sourceGeom)) return true;
      const rings = getPolygonExteriorRings(sourceGeom);
      return rings.some((r) => isPointOnRingBoundary(pt, r));
    }
    if (sourceType === 'Point') {
      const sPt: [number, number] = sourceGeom.coordinates;
      return Math.abs(pt[0] - sPt[0]) < 1e-6 && Math.abs(pt[1] - sPt[1]) < 1e-6;
    }
    if (sourceType.includes('LineString')) {
      if (predicate === 'contains') return false;
      return isPointNearLineGeometry(pt, sourceGeom, 1e-5);
    }
  }

  // Case 1b: Target is MultiPoint
  if (targetType === 'MultiPoint' && Array.isArray(targetGeom.coordinates)) {
    if (sourceType.includes('Polygon')) {
      if (predicate === 'contains') return false;
      if (predicate === 'within') {
        return targetGeom.coordinates.every((pt: [number, number]) => isPointInPolygonGeometry(pt, sourceGeom));
      }
      return targetGeom.coordinates.some((pt: [number, number]) => isPointInPolygonGeometry(pt, sourceGeom));
    }
  }

  // Case 2: Target is Polygon / MultiPolygon and Source is Point
  if (targetType.includes('Polygon') && sourceType === 'Point') {
    if (predicate === 'within') return false;
    const pt: [number, number] = sourceGeom.coordinates;
    if (isPointInPolygonGeometry(pt, targetGeom)) return true;
    return getPolygonExteriorRings(targetGeom).some((r) => isPointOnRingBoundary(pt, r));
  }

  // Case 3: Polygon vs Polygon
  if (targetType.includes('Polygon') && sourceType.includes('Polygon')) {
    const tRings = getPolygonExteriorRings(targetGeom);
    const sRings = getPolygonExteriorRings(sourceGeom);

    if (predicate === 'within') {
      return tRings.length > 0 && tRings.every((ring) => ring.every((pt) => isPointInPolygonGeometry(pt as [number, number], sourceGeom)));
    }
    if (predicate === 'contains') {
      return sRings.length > 0 && sRings.every((ring) => ring.every((pt) => isPointInPolygonGeometry(pt as [number, number], targetGeom)));
    }

    // Intersects: check centroids first, then vertices, then edge intersections
    const centerX = (targetBBox[0] + targetBBox[2]) / 2;
    const centerY = (targetBBox[1] + targetBBox[3]) / 2;
    if (isPointInPolygonGeometry([centerX, centerY], sourceGeom)) return true;
    const sCenterX = (sourceBBox[0] + sourceBBox[2]) / 2;
    const sCenterY = (sourceBBox[1] + sourceBBox[3]) / 2;
    if (isPointInPolygonGeometry([sCenterX, sCenterY], targetGeom)) return true;
    for (const ring of tRings) {
      for (const pt of ring) {
        if (isPointInPolygonGeometry(pt as [number, number], sourceGeom)) return true;
      }
    }
    for (const ring of sRings) {
      for (const pt of ring) {
        if (isPointInPolygonGeometry(pt as [number, number], targetGeom)) return true;
      }
    }
    return ringsEdgesIntersect(tRings, sRings);
  }

  // Fallback for lines or other geometries: bounding box overlap
  return true;
}

/**
 * Executes a Spatial (location-based) join between two spatial datasets.
 */
export function executeSpatialJoin(options: SpatialJoinOptions): JoinExecutionSummary {
  const {
    targetDataset,
    sourceDataset,
    predicate,
    joinType,
    selectedSourceFields,
    prefix = '',
    outputName,
    previewMaxRows,
  } = options;

  let targetGeoJSON = targetDataset.geojson;
  let sourceGeoJSON = sourceDataset.geojson;

  // If layers have different CRSs, reproject source layer to target CRS for accurate geometric testing
  const targetCRS = targetDataset.detectedCRS?.code || 'EPSG:4326';
  const sourceCRS = sourceDataset.detectedCRS?.code || 'EPSG:4326';
  if (targetCRS !== sourceCRS) {
    try {
      const reprojected = reprojectGeoJSON(sourceGeoJSON, sourceCRS, targetCRS);
      if (reprojected?.geojson) {
        sourceGeoJSON = reprojected.geojson;
      }
    } catch (e) {
      console.warn('Could not reproject source layer for spatial join; proceeding with native coordinates:', e);
    }
  }

  const allTargetFeatures = targetGeoJSON?.features || [];
  const isEstimate = Boolean(previewMaxRows && allTargetFeatures.length > previewMaxRows);
  const targetFeatures = isEstimate ? sampleEvenly(allTargetFeatures, previewMaxRows as number) : allTargetFeatures;
  const sourceFeatures = sourceGeoJSON?.features || [];

  // Precompute bounding boxes and bulk-load a packed STR R-tree for O((N + M) log M) queries
  const indexedSource: Array<{
    feature: any;
    bbox: [number, number, number, number];
    properties: Record<string, any>;
  }> = [];
  const rtreeItems: SpatialIndexItem[] = [];
  for (let sIdx = 0; sIdx < sourceFeatures.length; sIdx++) {
    const sf = sourceFeatures[sIdx];
    const bbox = getGeometryBBox(sf?.geometry);
    if (!bbox) continue;
    const entryIndex = indexedSource.length;
    indexedSource.push({
      feature: sf,
      bbox,
      properties: sf.properties || {},
    });
    rtreeItems.push({
      minX: bbox[0],
      minY: bbox[1],
      maxX: bbox[2],
      maxY: bbox[3],
      index: entryIndex,
    });
  }
  const sourceIndex = new PackedRTree(rtreeItems);

  const joinedFeatures: any[] = [];
  let matchedCount = 0;

  for (let i = 0; i < targetFeatures.length; i++) {
    const tf = targetFeatures[i];
    const targetGeom = tf.geometry;
    const targetBBox = getGeometryBBox(targetGeom);
    const targetProps = { ...(tf.properties || {}) };

    let matchingSourceProps: Record<string, any> | null = null;

    if (targetBBox && sourceIndex.size > 0) {
      sourceIndex.searchSome(
        targetBBox[0],
        targetBBox[1],
        targetBBox[2],
        targetBBox[3],
        (entryIndex) => {
          const src = indexedSource[entryIndex];
          if (testSpatialPredicate(targetGeom, src.feature.geometry, predicate, targetBBox, src.bbox)) {
            matchingSourceProps = src.properties;
            return true; // 1-to-1 match; stop searching
          }
          return false;
        }
      );
    }

    if (matchingSourceProps) {
      matchedCount++;
      for (const field of selectedSourceFields) {
        const outName = prefix ? `${prefix}${field}` : field;
        targetProps[outName] = matchingSourceProps[field] ?? null;
      }
      joinedFeatures.push({
        ...tf,
        properties: targetProps,
      });
    } else if (joinType === 'left') {
      for (const field of selectedSourceFields) {
        const outName = prefix ? `${prefix}${field}` : field;
        targetProps[outName] = null;
      }
      joinedFeatures.push({
        ...tf,
        properties: targetProps,
      });
    }
  }

  const evaluatedCount = targetFeatures.length;
  const totalTargetCount = allTargetFeatures.length;
  const unmatchedCount = evaluatedCount - matchedCount;
  const matchPercentage = calcMatchPercentage(matchedCount, evaluatedCount);
  const estimatedMatchedCount = isEstimate
    ? Math.round((matchedCount / Math.max(1, evaluatedCount)) * totalTargetCount)
    : matchedCount;
  const estimatedOutputCount = joinType === 'inner'
    ? estimatedMatchedCount
    : totalTargetCount;

  const geojson = {
    type: 'FeatureCollection',
    features: joinedFeatures,
  };

  const detectedCRS = targetDataset.detectedCRS || getCRSByCode('EPSG:4326')!;
  const bounds = isEstimate ? (targetDataset.bounds || [0, 0, 0, 0]) : computeGeoJSONBounds(geojson);
  const fields: AttributeField[] = isEstimate
    ? [
        ...targetDataset.fields,
        ...selectedSourceFields
          .map((f): AttributeField => {
            const outName = prefix ? `${prefix}${f}` : f;
            const sf = sourceDataset.fields.find((src) => src.name === f);
            return {
              name: outName,
              type: sf?.type || 'string',
              sampleValues: sf?.sampleValues || [],
            };
          })
          .filter((nf) => !targetDataset.fields.some((tf) => tf.name === nf.name)),
      ]
    : extractSchemaFields(geojson);
  const validationIssues = isEstimate ? [] : validateDatasetGeometries(geojson, detectedCRS.code);

  const cleanName = outputName.trim() || `${targetDataset.name}_spatial_${sourceDataset.name}`;
  const newDataset: SpatialDataset = {
    id: `ds-sjoin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    originalFileName: `${cleanName}.geojson`,
    format: 'geojson',
    sizeBytes: targetDataset.sizeBytes + Math.round(sourceDataset.sizeBytes * 0.4),
    featureCount: isEstimate ? estimatedOutputCount : joinedFeatures.length,
    geometryType: targetDataset.geometryType,
    detectedCRS,
    crsStatus: 'verified',
    bounds,
    fields,
    geojson,
    validationIssues,
    status: validationIssues.some(i => i.severity === 'error') ? 'invalid' : validationIssues.length > 0 ? 'warning' : 'ready',
    addedAt: Date.now(),
  };

  const sampleRows = joinedFeatures.slice(0, 8).map(f => f.properties || {});

  return {
    dataset: newDataset,
    targetCount: totalTargetCount,
    matchedCount,
    fuzzyMatchedCount: 0,
    unmatchedCount,
    matchPercentage,
    addedFieldCount: selectedSourceFields.length,
    sampleRows,
    isEstimate,
    sampleCount: isEstimate ? evaluatedCount : undefined,
    estimatedMatchedCount,
    estimatedOutputCount,
  };
}
