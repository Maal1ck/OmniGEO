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
  fuzzyMatchedCount: number;
  unmatchedCount: number;
  matchPercentage: number;
  addedFieldCount: number;
  sampleRows: Record<string, any>[];
  isEstimate?: boolean;
}

const KEY_DELIMITER = '\u001F';

function resolveAttributeKeyPairs(options: AttributeJoinOptions): AttributeJoinKeyPair[] {
  const rawPairs = options.keyPairs && options.keyPairs.length > 0
    ? options.keyPairs
    : [{ targetField: options.targetKeyField || '', sourceField: options.sourceKeyField || '' }];
  return rawPairs.filter(pair => Boolean(pair.targetField && pair.sourceField));
}

/**
 * Normalizes values for flexible attribute comparison (e.g. matching '01' with 1, trimming spaces)
 */
function normalizeKeyValue(val: any, caseSensitive: boolean = false): string {
  if (val === null || val === undefined) return '';
  let str = String(val).trim();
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

function normalizeFuzzyValue(value: string, caseSensitive = false): string {
  const normalized = value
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
  const isEstimate = Boolean(previewMaxRows && allTargetFeatures.length > previewMaxRows);
  const targetFeatures = isEstimate ? allTargetFeatures.slice(0, previewMaxRows) : allTargetFeatures;
  const sourceFeatures = sourceDataset.geojson?.features || [];

  const targetFieldTypes = new Map(targetDataset.fields.map(field => [field.name, field.type]));
  const sourceFieldTypes = new Map(sourceDataset.fields.map(field => [field.name, field.type]));

  // Partition pairs into fuzzy-eligible text pairs and exact-constrained pairs
  const fuzzyPairs: AttributeJoinKeyPair[] = [];
  const exactConstraintPairs: AttributeJoinKeyPair[] = [];
  for (const pair of keyPairs) {
    const isTextPair =
      targetFieldTypes.get(pair.targetField) === 'string' &&
      sourceFieldTypes.get(pair.sourceField) === 'string';
    if (fuzzyMatching && isTextPair) {
      fuzzyPairs.push(pair);
    } else {
      exactConstraintPairs.push(pair);
    }
  }
  const canUseFuzzy = fuzzyMatching && fuzzyPairs.length > 0;

  // Index the source features by exact composite key for O(1) lookups
  const sourceIndex = new Map<string, Record<string, any>>();
  const fuzzyBuckets = new Map<string, FuzzyPartitionBucket>();

  for (const sf of sourceFeatures) {
    if (!sf.properties) continue;
    const key = buildCompositeExactKey(sf.properties, keyPairs, 'sourceField', caseSensitive);
    if (key && !sourceIndex.has(key)) {
      sourceIndex.set(key, sf.properties);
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
        if (typeof rawVal !== 'string') {
          validFuzzy = false;
          break;
        }
        const normalized = normalizeFuzzyValue(rawVal, caseSensitive);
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
  const joinedFeatures: any[] = [];
  let matchedCount = 0;
  let fuzzyMatchedCount = 0;

  for (let i = 0; i < targetFeatures.length; i++) {
    const tf = targetFeatures[i];
    const targetProps = { ...(tf.properties || {}) };
    const key = buildCompositeExactKey(targetProps, keyPairs, 'targetField', caseSensitive);

    let matchingSourceProps = key ? sourceIndex.get(key) : undefined;
    let fuzzyMatched = false;

    if (!matchingSourceProps && canUseFuzzy) {
      const exactBucketKey = exactConstraintPairs.length > 0
        ? buildCompositeExactKey(targetProps, exactConstraintPairs, 'targetField', caseSensitive)
        : '';
      const bucket = (exactConstraintPairs.length === 0 || exactBucketKey)
        ? fuzzyBuckets.get(exactBucketKey)
        : undefined;

      if (bucket) {
        const targetParts: string[] = new Array(fuzzyPairs.length);
        let validTargetFuzzy = true;
        for (let p = 0; p < fuzzyPairs.length; p++) {
          const rawVal = targetProps[fuzzyPairs[p].targetField];
          if (typeof rawVal !== 'string') {
            validTargetFuzzy = false;
            break;
          }
          const normalized = normalizeFuzzyValue(rawVal, caseSensitive);
          if (!normalized) {
            validTargetFuzzy = false;
            break;
          }
          targetParts[p] = normalized;
        }

        if (validTargetFuzzy) {
          const joinedTarget = targetParts.join(' ');
          let candidateKeys: Iterable<string>;
          if (joinedTarget.length < 5 || bucket.entries.size <= 50) {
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
            const rankedRows = bestRows.map(properties => ({
              properties,
              sharedValueMatches: countSharedValueMatches(
                targetProps,
                properties,
                targetKeyFields,
                sourceKeyFields
              ),
            }));
            let highestSharedMatches = -Infinity;
            for (let r = 0; r < rankedRows.length; r++) {
              if (rankedRows[r].sharedValueMatches > highestSharedMatches) {
                highestSharedMatches = rankedRows[r].sharedValueMatches;
              }
            }
            const bestRowsByContext = rankedRows.filter(row => row.sharedValueMatches === highestSharedMatches);
            if (highestSharedMatches > 0 && bestRowsByContext.length === 1) {
              matchingSourceProps = bestRowsByContext[0].properties;
            }
          }

          fuzzyMatched = matchingSourceProps !== undefined;
        }
      }
    }

    if (matchingSourceProps) {
      matchedCount++;
      if (fuzzyMatched) fuzzyMatchedCount++;
      // Attach selected source fields
      for (const field of selectedSourceFields) {
        const outFieldName = prefix ? `${prefix}${field}` : field;
        targetProps[outFieldName] = matchingSourceProps[field] ?? null;
      }
      joinedFeatures.push({
        ...tf,
        properties: targetProps,
      });
    } else {
      // Unmatched record
      if (joinType === 'left') {
        for (const field of selectedSourceFields) {
          const outFieldName = prefix ? `${prefix}${field}` : field;
          targetProps[outFieldName] = null;
        }
        joinedFeatures.push({
          ...tf,
          properties: targetProps,
        });
      }
      // If inner join, omit unmatched records
    }
  }

  const targetCount = targetFeatures.length;
  const unmatchedCount = targetCount - matchedCount;
  const matchPercentage = targetCount > 0 ? Math.round((matchedCount / targetCount) * 100) : 0;

  const geojson = {
    type: 'FeatureCollection',
    features: joinedFeatures,
  };

  const isTargetNonSpatial = Boolean(targetDataset.isNonSpatial || targetDataset.geometryType === 'Unknown');
  const detectedCRS = targetDataset.detectedCRS || getCRSByCode('EPSG:4326')!;
  const bounds: [number, number, number, number] = isEstimate || isTargetNonSpatial
    ? (targetDataset.bounds || [0, 0, 0, 0])
    : computeGeoJSONBounds(geojson);
  let fields = isEstimate
    ? [...targetDataset.fields]
    : extractSchemaFields(geojson);
  if (fields.length === 0) {
    fields = [...targetDataset.fields];
  }
  const validationIssues = isEstimate || isTargetNonSpatial
    ? []
    : validateDatasetGeometries(geojson, detectedCRS.code);

  const cleanName = outputName.trim() || `${targetDataset.name}_joined_${sourceDataset.name}`;
  const newDataset: SpatialDataset = {
    id: `ds-join-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    originalFileName: isTargetNonSpatial ? `${cleanName}.csv` : `${cleanName}.geojson`,
    format: isTargetNonSpatial ? targetDataset.format : 'geojson',
    sizeBytes: targetDataset.sizeBytes + Math.round(sourceDataset.sizeBytes * 0.4),
    featureCount: isEstimate ? allTargetFeatures.length : joinedFeatures.length,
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
    targetCount: isEstimate ? allTargetFeatures.length : targetCount,
    matchedCount,
    fuzzyMatchedCount,
    unmatchedCount: isEstimate ? Math.max(0, targetCount - matchedCount) : unmatchedCount,
    matchPercentage,
    addedFieldCount: selectedSourceFields.length,
    sampleRows,
    isEstimate,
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

  // Case 1: Target is Point / MultiPoint
  if (targetType === 'Point') {
    const pt: [number, number] = targetGeom.coordinates;
    if (sourceType.includes('Polygon')) {
      return isPointInPolygonGeometry(pt, sourceGeom);
    }
    // Point intersects Point
    if (sourceType === 'Point') {
      const sPt: [number, number] = sourceGeom.coordinates;
      return Math.abs(pt[0] - sPt[0]) < 1e-6 && Math.abs(pt[1] - sPt[1]) < 1e-6;
    }
  }

  // Case 2: Target is Polygon / MultiPolygon and Source is Point
  if (targetType.includes('Polygon') && sourceType === 'Point') {
    const pt: [number, number] = sourceGeom.coordinates;
    const inside = isPointInPolygonGeometry(pt, targetGeom);
    if (predicate === 'contains' || predicate === 'intersects') return inside;
    return false;
  }

  // Case 3: Polygon vs Polygon
  if (targetType.includes('Polygon') && sourceType.includes('Polygon')) {
    // Check centroid of target in source polygon
    const centerX = (targetBBox[0] + targetBBox[2]) / 2;
    const centerY = (targetBBox[1] + targetBBox[3]) / 2;
    if (isPointInPolygonGeometry([centerX, centerY], sourceGeom)) {
      return true;
    }
    // Check centroid of source in target polygon
    const sCenterX = (sourceBBox[0] + sourceBBox[2]) / 2;
    const sCenterY = (sourceBBox[1] + sourceBBox[3]) / 2;
    if (isPointInPolygonGeometry([sCenterX, sCenterY], targetGeom)) {
      return true;
    }
    // If bounding boxes overlap significantly, consider intersecting
    return true;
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
  const targetFeatures = isEstimate ? allTargetFeatures.slice(0, previewMaxRows) : allTargetFeatures;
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

  const targetCount = targetFeatures.length;
  const unmatchedCount = targetCount - matchedCount;
  const matchPercentage = targetCount > 0 ? Math.round((matchedCount / targetCount) * 100) : 0;

  const geojson = {
    type: 'FeatureCollection',
    features: joinedFeatures,
  };

  const detectedCRS = targetDataset.detectedCRS || getCRSByCode('EPSG:4326')!;
  const bounds = isEstimate ? (targetDataset.bounds || [0, 0, 0, 0]) : computeGeoJSONBounds(geojson);
  const fields = isEstimate ? [...targetDataset.fields] : extractSchemaFields(geojson);
  const validationIssues = isEstimate ? [] : validateDatasetGeometries(geojson, detectedCRS.code);

  const cleanName = outputName.trim() || `${targetDataset.name}_spatial_${sourceDataset.name}`;
  const newDataset: SpatialDataset = {
    id: `ds-sjoin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    originalFileName: `${cleanName}.geojson`,
    format: 'geojson',
    sizeBytes: targetDataset.sizeBytes + Math.round(sourceDataset.sizeBytes * 0.4),
    featureCount: isEstimate ? allTargetFeatures.length : joinedFeatures.length,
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
    targetCount: isEstimate ? allTargetFeatures.length : targetCount,
    matchedCount,
    fuzzyMatchedCount: 0,
    unmatchedCount,
    matchPercentage,
    addedFieldCount: selectedSourceFields.length,
    sampleRows,
    isEstimate,
  };
}
