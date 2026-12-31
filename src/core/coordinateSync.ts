/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AttributeField } from '../types/gis';
import { detectCoordinateColumns, normalizeHeaderKey } from './excelParser';

export interface CoordinateColumnPair {
  xCol: string;
  yCol: string;
}

export interface GeometrySyncResult {
  features: any[];
  updatedCount: number;
  skippedCount: number;
  outOfGeographicBounds: boolean;
  bounds: [number, number, number, number] | null;
}

const EXACT_X_NAMES = new Set([
  'x', 'lon', 'lng', 'long', 'longitude', 'xcoord', 'coordx', 'pointx', 'easting', 'geomx', 'est',
]);

const EXACT_Y_NAMES = new Set([
  'y', 'lat', 'latitude', 'ycoord', 'coordy', 'pointy', 'northing', 'geomy', 'nord',
]);

/**
 * Safely parses a coordinate cell value into a finite number.
 * Supports numbers, spaces (thousands separators), and French decimal commas.
 */
export function parseCoordinateNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'boolean') return null;

  let text = String(raw).replace(/\u00A0/g, ' ').trim();
  if (!text) return null;

  // Remove spaces used as thousands separators (e.g., "100 148,5")
  text = text.replace(/\s+/g, '');

  const hasComma = text.includes(',');
  const hasDot = text.includes('.');
  if (hasComma && !hasDot) {
    // Decimal comma (e.g., "30,0325" or "-9,546")
    text = text.replace(',', '.');
  } else if (hasComma && hasDot) {
    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    if (lastComma > lastDot) {
      // European format: "100.148,5"
      text = text.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: "100,148.5"
      text = text.replace(/,/g, '');
    }
  }

  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Detects the best matching X / Y coordinate columns from a dataset's schema & sample features.
 */
export function detectXYColumnsFromDataset(
  fields: AttributeField[],
  sampleFeatures: any[] = [],
): CoordinateColumnPair | null {
  if (!fields || fields.length < 2) return null;
  const headers = fields.map((f) => f.name);
  const sampleRows = sampleFeatures.slice(0, 25).map((f) => f?.properties || {});

  // First try exact normalized names so explicit x/y always win over generic numeric fields
  let exactX = '';
  let exactY = '';
  for (const name of headers) {
    const key = normalizeHeaderKey(name);
    if (!exactX && EXACT_X_NAMES.has(key)) exactX = name;
    else if (!exactY && EXACT_Y_NAMES.has(key)) exactY = name;
  }
  if (exactX && exactY && exactX !== exactY) {
    return { xCol: exactX, yCol: exactY };
  }

  // Fallback to the full synonym detector used by Excel/CSV ingestion
  const detected = detectCoordinateColumns(headers, sampleRows);
  if (detected && detected.xCol && detected.yCol && detected.xCol !== detected.yCol) {
    return { xCol: detected.xCol, yCol: detected.yCol };
  }

  return null;
}

/**
 * Returns true if any coordinate in [minX, minY, maxX, maxY] falls outside valid geographic degrees.
 */
export function isBoundsOutOfGeographicRange(
  bounds: [number, number, number, number] | null | undefined,
): boolean {
  if (!bounds || bounds.length < 4) return false;
  const [minX, minY, maxX, maxY] = bounds;
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return false;
  return minX < -180 || maxX > 180 || minY < -90 || maxY > 90;
}

/**
 * Updates a single feature's Point geometry from its X/Y attribute values without mutating the input.
 * Non-Point geometries are returned unchanged unless they have null geometry.
 */
export function syncSingleFeatureGeometryFromXY(
  feature: any,
  xCol: string,
  yCol: string,
): { feature: any; updated: boolean; skipped: boolean } {
  if (!feature || !xCol || !yCol) {
    return { feature, updated: false, skipped: true };
  }

  const existingGeom = feature.geometry;
  if (existingGeom && existingGeom.type && existingGeom.type !== 'Point') {
    return { feature, updated: false, skipped: true };
  }

  const x = parseCoordinateNumber(feature.properties?.[xCol]);
  const y = parseCoordinateNumber(feature.properties?.[yCol]);
  if (x === null || y === null) {
    return { feature, updated: false, skipped: true };
  }

  const prevCoords = Array.isArray(existingGeom?.coordinates) ? existingGeom.coordinates : null;
  const extras = prevCoords && prevCoords.length > 2 ? prevCoords.slice(2) : [];
  if (
    prevCoords &&
    prevCoords.length >= 2 &&
    Number(prevCoords[0]) === x &&
    Number(prevCoords[1]) === y
  ) {
    return { feature, updated: false, skipped: false };
  }

  return {
    feature: {
      ...feature,
      geometry: {
        type: 'Point',
        coordinates: [x, y, ...extras],
      },
    },
    updated: true,
    skipped: false,
  };
}

/**
 * Rebuilds Point geometries across all features using the specified X and Y attribute columns.
 */
export function syncFeaturesGeometryFromXY(
  features: any[],
  xCol: string,
  yCol: string,
): GeometrySyncResult {
  let updatedCount = 0;
  let skippedCount = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const nextFeatures = features.map((feature) => {
    const result = syncSingleFeatureGeometryFromXY(feature, xCol, yCol);
    if (result.updated) updatedCount++;
    if (result.skipped) skippedCount++;

    const geom = result.feature?.geometry;
    if (geom?.type === 'Point' && Array.isArray(geom.coordinates)) {
      const cx = Number(geom.coordinates[0]);
      const cy = Number(geom.coordinates[1]);
      if (Number.isFinite(cx) && Number.isFinite(cy)) {
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
      }
    }
    return result.feature;
  });

  const bounds: [number, number, number, number] | null =
    Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY)
      ? [minX, minY, maxX, maxY]
      : null;

  return {
    features: nextFeatures,
    updatedCount,
    skippedCount,
    outOfGeographicBounds: isBoundsOutOfGeographicRange(bounds),
    bounds,
  };
}

/**
 * Counts how many Point (or empty-geometry) features differ from their X/Y attribute columns.
 */
export function countXYGeometryMismatches(
  features: any[],
  xCol: string,
  yCol: string,
  epsilon = 1e-9,
): number {
  if (!xCol || !yCol || features.length === 0) return 0;
  let mismatches = 0;

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const geom = f?.geometry;
    if (geom && geom.type && geom.type !== 'Point') continue;

    const x = parseCoordinateNumber(f?.properties?.[xCol]);
    const y = parseCoordinateNumber(f?.properties?.[yCol]);
    if (x === null || y === null) continue;

    const coords = Array.isArray(geom?.coordinates) ? geom.coordinates : null;
    if (
      !coords ||
      coords.length < 2 ||
      !Number.isFinite(Number(coords[0])) ||
      !Number.isFinite(Number(coords[1])) ||
      Math.abs(Number(coords[0]) - x) > epsilon ||
      Math.abs(Number(coords[1]) - y) > epsilon
    ) {
      mismatches++;
    }
  }

  return mismatches;
}
