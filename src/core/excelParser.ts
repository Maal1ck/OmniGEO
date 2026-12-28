/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as XLSX from 'xlsx';
import { SpatialDataset, AttributeField } from '../types/gis';
import { getCRSByCode } from './crsDefinitions';
import { computeGeoJSONBounds, validateDatasetGeometries } from './geometryValidation';
import { extractSchemaFields } from './formatParsers';

/**
 * Normalized synonym lists for Longitude (X) and Latitude (Y)
 */
export const EXHAUSTIVE_LON_SYNONYMS: string[] = [
  'longitude',
  'longitud',
  'long',
  'lon',
  'lng',
  'x',
  'xcoord',
  'x_coord',
  'coord_x',
  'coordx',
  'point_x',
  'pointx',
  'easting',
  'easting_m',
  'east',
  'lon_deg',
  'long_deg',
  'lon_dd',
  'long_dd',
  'dec_lon',
  'dec_long',
  'dec_longitude',
  'declon',
  'declong',
  'longitude_wgs84',
  'lon_wgs84',
  'wgs84_lon',
  'wgs84_longitude',
  'geom_x',
  'geometry_x',
  'gps_lon',
  'gps_longitude',
  'gps_long',
  'center_lon',
  'centroid_x',
  'x_centroid',
  'longueur',
  'longitudine',
  'laengengrad',
  'längengrad',
  'lengtegraad',
  'dlugosc',
  'długość',
  'خط_الطول',
  'خط الطول',
  '経度',
  '经度'
];

export const EXHAUSTIVE_LAT_SYNONYMS: string[] = [
  'latitude',
  'latitud',
  'lat',
  'y',
  'ycoord',
  'y_coord',
  'coord_y',
  'coordy',
  'point_y',
  'pointy',
  'northing',
  'northing_m',
  'north',
  'lat_deg',
  'lat_dd',
  'dec_lat',
  'dec_latitude',
  'declat',
  'latitude_wgs84',
  'lat_wgs84',
  'wgs84_lat',
  'wgs84_latitude',
  'geom_y',
  'geometry_y',
  'gps_lat',
  'gps_latitude',
  'center_lat',
  'centroid_y',
  'y_centroid',
  'largeur',
  'latitudine',
  'breitengrad',
  'breedtegraad',
  'szerokosc',
  'szerokość',
  'خط_العرض',
  'خط العرض',
  '緯度',
  '纬度'
];

/**
 * Normalizes text for resilient matching: removes parens, brackets, underscores, spaces
 */
export function normalizeHeaderKey(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[()[\]{}_.\-/\\]/g, '')
    .replace(/\s+/g, '');
}

/**
 * Advanced detection of X (Longitude) and Y (Latitude) columns
 */
export function detectCoordinateColumns(
  headers: string[],
  sampleRows: Record<string, any>[] = []
): { xCol: string; yCol: string; confidence: 'high' | 'medium' | 'low' } | null {
  if (!headers || headers.length < 2) return null;

  let bestX = '';
  let bestY = '';
  let confidence: 'high' | 'medium' | 'low' = 'low';

  const normalizedMap = headers.map(h => ({
    original: h,
    lower: h.toLowerCase().trim(),
    norm: normalizeHeaderKey(h),
  }));

  // Step 1: Look for exact canonical names (e.g. "longitude", "latitude", "lon", "lat", "x", "y")
  for (const item of normalizedMap) {
    if (!bestX) {
      if (
        EXHAUSTIVE_LON_SYNONYMS.includes(item.lower) ||
        EXHAUSTIVE_LON_SYNONYMS.includes(item.norm) ||
        item.lower === 'x(longitude)' ||
        item.lower === 'x (longitude)' ||
        item.norm === 'xlongitude' ||
        item.norm === 'longitudex'
      ) {
        bestX = item.original;
      }
    }

    if (!bestY) {
      if (
        EXHAUSTIVE_LAT_SYNONYMS.includes(item.lower) ||
        EXHAUSTIVE_LAT_SYNONYMS.includes(item.norm) ||
        item.lower === 'y(latitude)' ||
        item.lower === 'y (latitude)' ||
        item.norm === 'ylatitude' ||
        item.norm === 'latitudey'
      ) {
        bestY = item.original;
      }
    }
  }

  if (bestX && bestY) {
    confidence = 'high';
    return { xCol: bestX, yCol: bestY, confidence };
  }

  // Step 2: Partial prefix / suffix / substring matching
  if (!bestX) {
    for (const item of normalizedMap) {
      if (item.norm.includes('longitude') || item.norm.includes('easting') || item.norm.startsWith('lon') || item.norm.endsWith('lon')) {
        bestX = item.original;
        break;
      }
    }
  }

  if (!bestY) {
    for (const item of normalizedMap) {
      if (item.norm.includes('latitude') || item.norm.includes('northing') || item.norm.startsWith('lat') || item.norm.endsWith('lat')) {
        bestY = item.original;
        break;
      }
    }
  }

  if (bestX && bestY) {
    confidence = 'medium';
    return { xCol: bestX, yCol: bestY, confidence };
  }

  // Step 3: Numerical heuristics on sample data (only match coordinate-specific column names, never arbitrary words like city/index/year)
  if (sampleRows.length > 0 && (!bestX || !bestY)) {
    const numericCols = headers.filter(h => {
      return sampleRows.some(row => {
        const raw = row[h];
        if (raw === null || raw === undefined || String(raw).trim() === '') return false;
        const val = Number(raw);
        return Number.isFinite(val) && val !== 0;
      });
    });

    for (const col of numericCols) {
      const vals = sampleRows
        .map(r => r[col])
        .filter(raw => raw !== null && raw !== undefined && String(raw).trim() !== '')
        .map(raw => Number(raw))
        .filter(n => Number.isFinite(n));
      if (vals.length === 0) continue;
      const allLatRange = vals.every(v => v >= -90 && v <= 90);
      const allLonRange = vals.every(v => v >= -180 && v <= 180);

      const norm = normalizeHeaderKey(col);
      if (!bestY && allLatRange && (norm === 'y' || norm.includes('coordy') || norm.includes('lat') || norm.includes('north'))) {
        bestY = col;
      } else if (!bestX && allLonRange && (norm === 'x' || norm.includes('coordx') || norm.includes('lon') || norm.includes('east'))) {
        bestX = col;
      }
    }
  }

  if (bestX && bestY) {
    return { xCol: bestX, yCol: bestY, confidence: 'low' };
  }

  return null;
}

export interface ExcelParseResult {
  dataset: SpatialDataset | null;
  sheetNames: string[];
  selectedSheet: string;
  headers: string[];
  previewRows: Record<string, any>[];
  detectedXCol?: string;
  detectedYCol?: string;
  needsManualMapping: boolean;
  totalRowCount: number;
}

function parseExcelCoordNumber(raw: any): number {
  if (raw === null || raw === undefined) return NaN;
  if (typeof raw === 'number') return raw;
  const s = String(raw).trim();
  if (!s) return NaN;
  const normalized = /^-?\d+,\d+$/.test(s) ? s.replace(',', '.') : s;
  return Number(normalized);
}

// Keep only the single most recently parsed workbook so BatchWorkspace -> ExcelCoordinateModal
// never re-parses the same huge 340k+ row file 3 times in a row.
let cachedWorkbookEntry: { buffer: ArrayBuffer; workbook: XLSX.WorkBook } | null = null;

function readWorkbookFast(buffer: ArrayBuffer): XLSX.WorkBook {
  if (cachedWorkbookEntry && cachedWorkbookEntry.buffer === buffer) {
    return cachedWorkbookEntry.workbook;
  }
  const workbook = XLSX.read(buffer, {
    type: 'array',
    dense: true,
    cellDates: true,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    cellText: false,
    cellNF: false,
  });
  cachedWorkbookEntry = { buffer, workbook };
  return workbook;
}

export function clearExcelWorkbookCache(buffer?: ArrayBuffer): void {
  if (!buffer || cachedWorkbookEntry?.buffer === buffer) {
    cachedWorkbookEntry = null;
  }
}

function getWorksheetRowCount(worksheet: XLSX.WorkSheet): number {
  const ref = (worksheet as any)['!fullref'] || worksheet['!ref'];
  if (ref) {
    try {
      const range = XLSX.utils.decode_range(ref);
      return Math.max(0, range.e.r - range.s.r);
    } catch {
      // Fall through to dense array check
    }
  }
  const data = (worksheet as any)['!data'];
  if (Array.isArray(data)) {
    return Math.max(0, data.length - 1);
  }
  return 0;
}

function getDenseSheetPreview(
  worksheet: XLSX.WorkSheet,
  maxRows = 10
): { headers: string[]; previewRows: Record<string, any>[]; rowCount: number } {
  const rowCount = getWorksheetRowCount(worksheet);
  const previewRows: Record<string, any>[] = XLSX.utils.sheet_to_json(worksheet, {
    defval: null,
    sheetRows: Math.max(1, maxRows + 1),
  } as any);
  const headerSet = new Set<string>();
  for (let i = 0; i < previewRows.length; i++) {
    const keys = Object.keys(previewRows[i]);
    for (let k = 0; k < keys.length; k++) headerSet.add(keys[k]);
  }
  return {
    headers: Array.from(headerSet),
    previewRows: previewRows.slice(0, maxRows),
    rowCount,
  };
}

/**
 * Inspects and parses an Excel workbook (.xlsx / .xls) buffer into a SpatialDataset or metadata for manual mapping
 */
export function inspectExcelWorkbook(
  buffer: ArrayBuffer,
  fileName: string,
  targetSheetName?: string,
  forcedXCol?: string,
  forcedYCol?: string,
  crsCode: string = 'EPSG:4326',
  options?: { asNonSpatial?: boolean }
): ExcelParseResult {
  const workbook = readWorkbookFast(buffer);
  const sheetNames = workbook.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('The Excel workbook contains no readable worksheets.');
  }

  const selectedSheet = targetSheetName && sheetNames.includes(targetSheetName)
    ? targetSheetName
    : sheetNames[0];

  const worksheet = workbook.Sheets[selectedSheet];
  if (!worksheet) {
    throw new Error(`Worksheet "${selectedSheet}" could not be read.`);
  }

  // First inspect headers & preview on only the first 50 rows — fast even for 340k+ rows!
  const { headers, previewRows: initialPreviewRows, rowCount: estimatedRowCount } = getDenseSheetPreview(worksheet, 50);
  if (estimatedRowCount === 0 && initialPreviewRows.length === 0) {
    return {
      dataset: null,
      sheetNames,
      selectedSheet,
      headers: [],
      previewRows: [],
      needsManualMapping: true,
      totalRowCount: 0,
    };
  }

  const previewRows = initialPreviewRows.slice(0, 10);
  const cleanName = fileName.replace(/\.[^/.]+$/, '');
  const detectedCRS = getCRSByCode(crsCode) || getCRSByCode('EPSG:4326')!;

  // Determine coordinate columns BEFORE materializing hundreds of thousands of row objects
  let xCol = forcedXCol;
  let yCol = forcedYCol;
  if (!options?.asNonSpatial && (!xCol || !yCol)) {
    const detected = detectCoordinateColumns(headers, previewRows);
    if (detected) {
      xCol = detected.xCol;
      yCol = detected.yCol;
    }
  }

  // If coordinate columns could not be determined, return immediately for manual mapping WITHOUT converting all 340k rows!
  if (!options?.asNonSpatial && (!xCol || !yCol)) {
    return {
      dataset: null,
      sheetNames,
      selectedSheet,
      headers,
      previewRows,
      detectedXCol: xCol,
      detectedYCol: yCol,
      needsManualMapping: true,
      totalRowCount: estimatedRowCount,
    };
  }

  // Now materialize the sheet rows ONCE and reuse each row object directly (no `{ ...row }` clone!)
  const rawRows: Record<string, any>[] = XLSX.utils.sheet_to_json(worksheet, { defval: null });
  const totalRowCount = rawRows.length;

  if (totalRowCount === 0) {
    return {
      dataset: null,
      sheetNames,
      selectedSheet,
      headers: [],
      previewRows: [],
      needsManualMapping: true,
      totalRowCount: 0,
    };
  }

  // Explicit Non-Spatial Attribute Table ingestion path
  if (options?.asNonSpatial) {
    const features = new Array(totalRowCount);
    for (let idx = 0; idx < totalRowCount; idx++) {
      // Reuse rawRows[idx] directly instead of shallow-cloning 340k+ objects
      features[idx] = {
        type: 'Feature',
        id: idx + 1,
        geometry: null,
        properties: rawRows[idx],
      };
    }

    const geojson = {
      type: 'FeatureCollection',
      features,
    };

    let fields: AttributeField[] = extractSchemaFields(geojson);
    if (fields.length === 0 && headers.length > 0) {
      fields = headers.map(h => ({ name: h, type: 'string', sampleValues: [] }));
    }

    const dataset: SpatialDataset = {
      id: `ds-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: sheetNames.length > 1 ? `${cleanName}_${selectedSheet}` : cleanName,
      originalFileName: fileName,
      format: 'excel',
      sizeBytes: buffer.byteLength,
      featureCount: features.length,
      geometryType: 'Unknown',
      detectedCRS: null,
      crsStatus: 'missing',
      bounds: [0, 0, 0, 0],
      fields,
      geojson,
      validationIssues: [],
      status: 'ready',
      addedAt: Date.now(),
      isNonSpatial: true,
    };

    // Release cached workbook immediately after ingesting the dataset to free RAM
    clearExcelWorkbookCache(buffer);

    return {
      dataset,
      sheetNames,
      selectedSheet,
      headers,
      previewRows,
      needsManualMapping: false,
      totalRowCount,
    };
  }

  // Convert rows with coordinate columns into GeoJSON FeatureCollection without cloning row objects
  const features: any[] = [];
  for (let i = 0; i < totalRowCount; i++) {
    const row = rawRows[i];
    const xVal = parseExcelCoordNumber(row[xCol!]);
    const yVal = parseExcelCoordNumber(row[yCol!]);

    if (!isNaN(xVal) && !isNaN(yVal) && isFinite(xVal) && isFinite(yVal)) {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [xVal, yVal],
        },
        properties: row,
      });
    }
  }

  if (features.length === 0) {
    return {
      dataset: null,
      sheetNames,
      selectedSheet,
      headers,
      previewRows,
      detectedXCol: xCol,
      detectedYCol: yCol,
      needsManualMapping: true,
      totalRowCount,
    };
  }

  const geojson = {
    type: 'FeatureCollection',
    features,
  };

  const bounds = computeGeoJSONBounds(geojson);
  const fields = extractSchemaFields(geojson);
  const validationIssues = validateDatasetGeometries(geojson, detectedCRS.code);

  const dataset: SpatialDataset = {
    id: `ds-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: sheetNames.length > 1 ? `${cleanName}_${selectedSheet}` : cleanName,
    originalFileName: fileName,
    format: 'excel',
    sizeBytes: buffer.byteLength,
    featureCount: features.length,
    geometryType: 'Point',
    detectedCRS,
    crsStatus: 'verified',
    bounds,
    fields,
    geojson,
    validationIssues,
    status: validationIssues.some(i => i.severity === 'error') ? 'invalid' : validationIssues.length > 0 ? 'warning' : 'ready',
    addedAt: Date.now(),
    isNonSpatial: false,
  };

  // Release cached workbook immediately after ingesting the dataset to free RAM
  clearExcelWorkbookCache(buffer);

  return {
    dataset,
    sheetNames,
    selectedSheet,
    headers,
    previewRows,
    detectedXCol: xCol,
    detectedYCol: yCol,
    needsManualMapping: false,
    totalRowCount,
  };
}

export interface ExcelSheetSummary {
  sheetName: string;
  rowCount: number;
  headers: string[];
  detectedXCol?: string;
  detectedYCol?: string;
  hasCoordinates: boolean;
  previewRows: Record<string, any>[];
}

/**
 * Inspects all worksheets within an Excel workbook (.xlsx / .xls) WITHOUT materializing full sheets in memory.
 */
export function inspectAllExcelSheets(buffer: ArrayBuffer): ExcelSheetSummary[] {
  const workbook = readWorkbookFast(buffer);
  const sheetNames = workbook.SheetNames || [];

  return sheetNames.map(sheetName => {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) {
      return {
        sheetName,
        rowCount: 0,
        headers: [],
        hasCoordinates: false,
        previewRows: [],
      };
    }

    const { headers, previewRows, rowCount } = getDenseSheetPreview(worksheet, 5);
    const detected = detectCoordinateColumns(headers, previewRows);

    return {
      sheetName,
      rowCount,
      headers,
      detectedXCol: detected?.xCol,
      detectedYCol: detected?.yCol,
      hasCoordinates: !!(detected?.xCol && detected?.yCol),
      previewRows,
    };
  });
}

/**
 * Exports a GeoJSON FeatureCollection to an Excel workbook binary (.xlsx)
 */
function parseExcelExportDate(value: unknown): number | null {
  let date: Date;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    date = value;
  } else {
    if (typeof value !== 'string') return null;
    const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(.*))?$/);
    if (!match) return null;

    const [, yearText, monthText, dayText, hourText, minuteText, secondText, millisecondText, zoneText] = match;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const hour = Number(hourText || 0);
    const minute = Number(minuteText || 0);
    const second = Number(secondText || 0);
    const millisecond = Number((millisecondText || '').padEnd(3, '0') || 0);
    const hasTimezone = Boolean(zoneText && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(zoneText.trim()));
    const calendarDate = new Date(Date.UTC(year, month - 1, day));
    if (
      calendarDate.getUTCFullYear() !== year ||
      calendarDate.getUTCMonth() !== month - 1 ||
      calendarDate.getUTCDate() !== day
    ) {
      return null;
    }
    date = hasTimezone
      ? new Date(value.trim().replace(' ', 'T'))
      : new Date(year, month - 1, day, hour, minute, second, millisecond);
    if (Number.isNaN(date.getTime())) return null;
  }
  const localDateAsUtc = Date.UTC(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
    date.getMilliseconds()
  );
  return localDateAsUtc / 86400000 + 25569;
}

export function geojsonToExcelBuffer(
  geojson: any,
  sheetName: string = 'Geospatial Data',
  dateFormat: string = 'yyyy-mm-dd',
  dateColumns: string[] = []
): Uint8Array {
  const features = geojson?.features || (geojson?.type === 'Feature' ? [geojson] : []);
  const rows: Record<string, any>[] = [];
  const formattedDateColumns = new Set(dateColumns);

  for (const f of features) {
    const row: Record<string, any> = {};
    const coords = f.geometry?.coordinates;
    if (f.geometry?.type === 'Point' && Array.isArray(coords)) {
      row['longitude'] = coords[0];
      row['latitude'] = coords[1];
    } else if (f.geometry) {
      row['geometry_type'] = f.geometry.type;
      row['coordinates_json'] = JSON.stringify(coords);
    }

    if (f.properties) {
      Object.assign(row, f.properties);
      for (const [columnName, value] of Object.entries(row)) {
        const parsedDate = formattedDateColumns.has(columnName) || typeof value === 'string'
          ? parseExcelExportDate(value)
          : null;
        if (parsedDate !== null) {
          row[columnName] = parsedDate;
          formattedDateColumns.add(columnName);
        }
      }
    }
    rows.push(row);
  }

  const worksheet = XLSX.utils.json_to_sheet(rows);
  const range = worksheet['!ref'] ? XLSX.utils.decode_range(worksheet['!ref']) : null;
  if (range) {
    for (let column = range.s.c; column <= range.e.c; column++) {
      const header = worksheet[XLSX.utils.encode_cell({ r: range.s.r, c: column })]?.v;
      if (!formattedDateColumns.has(String(header))) continue;
      for (let row = range.s.r + 1; row <= range.e.r; row++) {
        const cell = worksheet[XLSX.utils.encode_cell({ r: row, c: column })];
        if (cell && typeof cell.v === 'number') cell.z = dateFormat;
      }
    }
  }
  const workbook = XLSX.utils.book_new();
  const safeSheetName = (sheetName || 'Data').replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Data';
  XLSX.utils.book_append_sheet(workbook, worksheet, safeSheetName);

  const output = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  return output instanceof Uint8Array ? output : new Uint8Array(output as ArrayBuffer);
}
