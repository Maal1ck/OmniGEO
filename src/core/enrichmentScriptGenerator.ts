/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { SpatialDataset } from '../types/gis';
import { hasGeometryCoordinates } from './geometryValidation';

export type EnrichmentScriptEngine = 'arcpy' | 'sql';

export type SqlDialect = 'postgresql' | 'sqlserver' | 'oracle' | 'sqlite';

export type SqlGenerationMode = 'insert_from_source' | 'standalone_embedded' | 'alter_only' | 'alter_and_update';

export type ArcpyGenerationMode =
  | 'insert_from_source'
  | 'standalone_embedded'
  | 'add_fields_only'
  | 'add_and_update_cursor'
  | 'join_field';

export type EnrichmentFieldType =
  | 'string'
  | 'smallint'
  | 'integer'
  | 'bigint'
  | 'double'
  | 'date'
  | 'timestamp'
  | 'boolean';

export type NamingConvention = 'keep' | 'snake_case' | 'lowercase' | 'UPPERCASE';

export type OverwritePolicy = 'overwrite' | 'fill_null_only';

export interface EnrichmentColumnSpec {
  sourceName: string;
  targetName: string;
  alias: string;
  selected: boolean;
  existsInTarget: boolean;
  inferredType: EnrichmentFieldType;
  targetType: EnrichmentFieldType;
  length: number;
  nullable: boolean;
  defaultValue: string;
  maxObservedLength: number;
  nonNullCount: number;
  totalRows: number;
  sampleValues: string[];
}

export interface EnrichmentJoinKey {
  sourceKey: string;
  targetKey: string;
}

export interface EnrichmentScriptConfig {
  engine: EnrichmentScriptEngine;
  // Source & Target metadata
  sourceDataset: SpatialDataset;
  targetSchema: string;
  targetTableName: string;
  sourceSchema: string;
  sourceTableName: string;
  // ArcPy paths
  arcpyTargetPath: string;
  arcpySourcePath: string;
  arcpyMode: ArcpyGenerationMode;
  arcpyUseEditSession: boolean;
  arcpyAddMessages: boolean;
  // SQL options
  sqlDialect: SqlDialect;
  sqlMode: SqlGenerationMode;
  sqlWrapTransaction: boolean;
  sqlIncludeComments: boolean;
  // Join & update behavior
  targetJoinKey: string;
  sourceJoinKey: string;
  additionalJoinKeys?: EnrichmentJoinKey[];
  caseInsensitiveJoin: boolean;
  overwritePolicy: OverwritePolicy;
  embeddedRowLimit: number; // 0 = all rows
  sourceGeometryColumn?: string;
  targetGeometryColumn?: string;
  targetGeometrySRID?: number;
  targetGeometryType?: string;
  targetFieldsKnown?: boolean;
  knownTargetFields?: string[];
  appendOnly?: boolean;
  // Columns
  columns: EnrichmentColumnSpec[];
}

export interface GeneratedScriptResult {
  code: string;
  fileExtension: 'py' | 'sql';
  suggestedFileName: string;
  selectedColumnsCount: number;
  newColumnsCount: number;
  existingColumnsCount: number;
  lineCount: number;
  warnings: string[];
}

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Formats a field name according to a chosen naming convention and optional prefix.
 */
export function formatColumnName(
  rawName: string,
  convention: NamingConvention,
  prefix: string = ''
): string {
  const cleanPrefix = prefix.trim();
  const base = rawName.trim();
  let formatted = base;

  if (convention === 'snake_case') {
    formatted = base
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  } else if (convention === 'lowercase') {
    formatted = base
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
  } else if (convention === 'UPPERCASE') {
    formatted = base
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  if (!formatted) formatted = 'col_field';
  if (cleanPrefix && !formatted.toLowerCase().startsWith(cleanPrefix.toLowerCase())) {
    formatted = `${cleanPrefix}${formatted}`;
  }
  return formatted;
}

/**
 * Sanitizes an identifier for ArcPy / Geodatabase field names.
 */
export function sanitizeArcpyFieldName(name: string): string {
  let clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!clean) clean = 'field_col';
  if (/^[0-9]/.test(clean)) clean = `f_${clean}`;
  return clean.slice(0, 64);
}

/**
 * Sanitizes a generic SQL identifier (preserving readability while removing unsafe characters).
 */
export function sanitizeSqlName(name: string): string {
  const clean = name
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'field_col';
}

function roundUpStringLength(maxObserved: number): number {
  if (maxObserved <= 0) return 100;
  if (maxObserved <= 25) return 50;
  if (maxObserved <= 60) return 100;
  if (maxObserved <= 180) return 255;
  if (maxObserved <= 400) return 500;
  if (maxObserved <= 800) return 1000;
  if (maxObserved <= 1800) return 2000;
  return Math.min(4000, Math.ceil(maxObserved / 500) * 500);
}

/**
 * Parses a pasted list of existing target column names (comma, semicolon, tab, or newline separated).
 */
export function parseExistingTargetColumns(rawText: string): Set<string> {
  const set = new Set<string>();
  if (!rawText.trim()) return set;
  const tokens = rawText.split(/[\r\n,;\t]+/);
  for (const tok of tokens) {
    const cleaned = tok.trim().replace(/^["'`[\]]+|["'`[\]]+$/g, '').toLowerCase();
    if (cleaned) set.add(cleaned);
  }
  return set;
}

/**
 * Profiles every attribute field of a workspace dataset and optionally diffs against target columns.
 */
export function profileSourceColumns(
  sourceDataset: SpatialDataset,
  existingTargetColumnNames: Set<string>,
  convention: NamingConvention = 'keep',
  prefix: string = ''
): EnrichmentColumnSpec[] {
  const features = sourceDataset.geojson?.features || [];
  const totalRows = features.length;

  // Gather union of declared schema fields + actual feature keys
  const orderedFieldNames: string[] = [];
  const seen = new Set<string>();
  for (const f of sourceDataset.fields) {
    if (!seen.has(f.name)) {
      seen.add(f.name);
      orderedFieldNames.push(f.name);
    }
  }
  for (let i = 0; i < Math.min(features.length, 200); i++) {
    const props = features[i]?.properties || {};
    for (const k of Object.keys(props)) {
      if (!seen.has(k)) {
        seen.add(k);
        orderedFieldNames.push(k);
      }
    }
  }

  return orderedFieldNames.map((colName) => {
    let nonNullCount = 0;
    let maxObservedLength = 0;
    let sawNonNumericText = false;
    let sawDecimal = false;
    let sawBoolean = false;
    let sawNonBoolean = false;
    let sawDateOnly = false;
    let sawTimestamp = false;
    let sawNonDate = false;
    let minNum = Infinity;
    let maxNum = -Infinity;
    const samples: string[] = [];

    for (let i = 0; i < features.length; i++) {
      const raw = features[i]?.properties?.[colName];
      if (raw === null || raw === undefined || raw === '') continue;

      nonNullCount++;

      if (raw instanceof Date) {
        sawTimestamp = true;
        sawNonNumericText = true;
        sawNonBoolean = true;
        const iso = raw.toISOString();
        if (samples.length < 3) samples.push(iso);
        if (iso.length > maxObservedLength) maxObservedLength = iso.length;
        continue;
      }

      if (typeof raw === 'boolean') {
        sawBoolean = true;
        sawNonNumericText = true;
        sawNonDate = true;
        if (samples.length < 3) samples.push(String(raw));
        continue;
      }

      if (typeof raw === 'number' && Number.isFinite(raw)) {
        sawNonBoolean = true;
        sawNonDate = true;
        if (!Number.isInteger(raw)) sawDecimal = true;
        if (raw < minNum) minNum = raw;
        if (raw > maxNum) maxNum = raw;
        const s = String(raw);
        if (s.length > maxObservedLength) maxObservedLength = s.length;
        if (samples.length < 3) samples.push(s);
        continue;
      }

      const strVal = typeof raw === 'object' ? JSON.stringify(raw) : String(raw).trim();
      if (strVal.length > maxObservedLength) maxObservedLength = strVal.length;
      if (samples.length < 3) samples.push(strVal.slice(0, 60));

      // Check date formats
      if (ISO_DATE_ONLY_RE.test(strVal)) {
        sawDateOnly = true;
        sawNonNumericText = true;
        sawNonBoolean = true;
        continue;
      }
      if (ISO_TIMESTAMP_RE.test(strVal)) {
        sawTimestamp = true;
        sawNonNumericText = true;
        sawNonBoolean = true;
        continue;
      }
      sawNonDate = true;

      // Check boolean text
      const low = strVal.toLowerCase();
      if (low === 'true' || low === 'false') {
        sawBoolean = true;
        sawNonNumericText = true;
        continue;
      }
      sawNonBoolean = true;

      // Numeric string check (excluding leading-zero identifiers like "00412")
      const isLeadingZeroCode = /^0\d+$/.test(strVal);
      if (!isLeadingZeroCode && /^-?\d+([.,]\d+)?$/.test(strVal)) {
        const parsedNum = Number(strVal.replace(',', '.'));
        if (Number.isFinite(parsedNum)) {
          if (!Number.isInteger(parsedNum)) sawDecimal = true;
          if (parsedNum < minNum) minNum = parsedNum;
          if (parsedNum > maxNum) maxNum = parsedNum;
          continue;
        }
      }

      sawNonNumericText = true;
    }

    let inferredType: EnrichmentFieldType = 'string';
    if (nonNullCount > 0) {
      if (sawBoolean && !sawNonBoolean) {
        inferredType = 'boolean';
      } else if ((sawTimestamp || sawDateOnly) && !sawNonDate) {
        inferredType = sawTimestamp ? 'timestamp' : 'date';
      } else if (!sawNonNumericText && Number.isFinite(minNum) && Number.isFinite(maxNum)) {
        if (sawDecimal) {
          inferredType = 'double';
        } else if (minNum >= -32768 && maxNum <= 32767) {
          inferredType = 'smallint';
        } else if (minNum >= -2147483648 && maxNum <= 2147483647) {
          inferredType = 'integer';
        } else {
          inferredType = 'bigint';
        }
      } else {
        inferredType = 'string';
      }
    } else {
      // Fallback to dataset declared field type if all rows are null
      const declared = sourceDataset.fields.find((f) => f.name === colName);
      if (declared?.type === 'number') inferredType = 'double';
      else if (declared?.type === 'boolean') inferredType = 'boolean';
      else if (declared?.type === 'date') inferredType = 'date';
      else inferredType = 'string';
    }

    const targetName = formatColumnName(colName, convention, prefix);
    const existsInTarget =
      existingTargetColumnNames.has(colName.toLowerCase()) ||
      existingTargetColumnNames.has(targetName.toLowerCase());

    const isSystemOid = /^(objectid|fid|ogc_fid|shape|shape_length|shape_area|geom|geometry)$/i.test(colName);

    return {
      sourceName: colName,
      targetName,
      alias: colName,
      selected: existsInTarget && !isSystemOid,
      existsInTarget,
      inferredType,
      targetType: inferredType,
      length: inferredType === 'string' ? roundUpStringLength(maxObservedLength) : 0,
      nullable: true,
      defaultValue: '',
      maxObservedLength,
      nonNullCount,
      totalRows,
      sampleValues: samples,
    };
  });
}

// ============================================================================
// SQL Dialect Helpers & Generator
// ============================================================================

function quoteSqlIdent(ident: string, dialect: SqlDialect): string {
  const clean = ident.trim();
  if (dialect === 'sqlserver') {
    return `[${clean.replace(/\]/g, ']]')}]`;
  }
  return `"${clean.replace(/"/g, '""')}"`;
}

function qualifySqlTable(schema: string, table: string, dialect: SqlDialect): string {
  const s = schema.trim();
  const t = table.trim() || 'target_table';
  if (!s || dialect === 'sqlite') {
    return quoteSqlIdent(t, dialect);
  }
  return `${quoteSqlIdent(s, dialect)}.${quoteSqlIdent(t, dialect)}`;
}

export function mapTypeToSql(
  type: EnrichmentFieldType,
  length: number,
  dialect: SqlDialect
): string {
  const safeLen = Math.max(1, Math.min(4000, Math.round(length || 255)));

  switch (dialect) {
    case 'postgresql':
      switch (type) {
        case 'smallint': return 'SMALLINT';
        case 'integer': return 'INTEGER';
        case 'bigint': return 'BIGINT';
        case 'double': return 'DOUBLE PRECISION';
        case 'date': return 'DATE';
        case 'timestamp': return 'TIMESTAMP WITH TIME ZONE';
        case 'boolean': return 'BOOLEAN';
        case 'string':
        default:
          return safeLen > 1000 ? 'TEXT' : `VARCHAR(${safeLen})`;
      }

    case 'sqlserver':
      switch (type) {
        case 'smallint': return 'SMALLINT';
        case 'integer': return 'INT';
        case 'bigint': return 'BIGINT';
        case 'double': return 'FLOAT';
        case 'date': return 'DATE';
        case 'timestamp': return 'DATETIME2';
        case 'boolean': return 'BIT';
        case 'string':
        default:
          return safeLen > 4000 ? 'NVARCHAR(MAX)' : `NVARCHAR(${safeLen})`;
      }

    case 'oracle':
      switch (type) {
        case 'smallint': return 'NUMBER(5)';
        case 'integer': return 'NUMBER(10)';
        case 'bigint': return 'NUMBER(19)';
        case 'double': return 'BINARY_DOUBLE';
        case 'date': return 'DATE';
        case 'timestamp': return 'TIMESTAMP';
        case 'boolean': return 'NUMBER(1)';
        case 'string':
        default:
          return `VARCHAR2(${Math.min(4000, safeLen)} CHAR)`;
      }

    case 'sqlite':
      switch (type) {
        case 'smallint':
        case 'integer':
        case 'bigint':
        case 'boolean':
          return 'INTEGER';
        case 'double':
          return 'REAL';
        case 'date':
        case 'timestamp':
        case 'string':
        default:
          return 'TEXT';
      }
  }
}

export function mapTypeToArcpy(type: EnrichmentFieldType): {
  fieldType: string;
  usesLength: boolean;
} {
  switch (type) {
    case 'smallint':
      return { fieldType: 'SHORT', usesLength: false };
    case 'integer':
      return { fieldType: 'LONG', usesLength: false };
    case 'bigint':
      return { fieldType: 'DOUBLE', usesLength: false }; // Compatible across ArcGIS Pro 2.x & 3.x (BIGINTEGER requires 3.2+ 64-bit OIDs)
    case 'double':
      return { fieldType: 'DOUBLE', usesLength: false };
    case 'date':
    case 'timestamp':
      return { fieldType: 'DATE', usesLength: false };
    case 'boolean':
      return { fieldType: 'SHORT', usesLength: false };
    case 'string':
    default:
      return { fieldType: 'TEXT', usesLength: true };
  }
}

function escapeSqlValue(raw: any, type: EnrichmentFieldType, dialect: SqlDialect): string {
  if (raw === null || raw === undefined || raw === '') return 'NULL';

  if (type === 'smallint' || type === 'integer' || type === 'bigint' || type === 'double') {
    const num = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
    if (!Number.isFinite(num)) return 'NULL';
    if (type !== 'double') return String(Math.trunc(num));
    return String(num);
  }

  if (type === 'boolean') {
    const truthy = raw === true || raw === 1 || String(raw).trim().toLowerCase() === 'true' || String(raw).trim() === '1';
    if (dialect === 'postgresql') return truthy ? 'TRUE' : 'FALSE';
    return truthy ? '1' : '0';
  }

  if (raw instanceof Date) {
    const iso = raw.toISOString();
    return `'${iso.replace(/'/g, "''")}'`;
  }

  const str = (typeof raw === 'object' ? JSON.stringify(raw) : String(raw)).replace(/'/g, "''");
  if (dialect === 'sqlserver') return `N'${str}'`;
  return `'${str}'`;
}

function formatSqlDefaultClause(col: EnrichmentColumnSpec, dialect: SqlDialect): string {
  if (!col.defaultValue.trim()) return '';
  const lit = escapeSqlValue(col.defaultValue.trim(), col.targetType, dialect);
  if (lit === 'NULL') return '';
  return ` DEFAULT ${lit}`;
}

function buildSqlJoinExpression(
  alias: string,
  colName: string,
  dialect: SqlDialect,
  caseInsensitive: boolean
): string {
  const ref = `${alias}.${quoteSqlIdent(colName, dialect)}`;
  if (!caseInsensitive) return ref;
  if (dialect === 'postgresql') return `LOWER(TRIM(CAST(${ref} AS TEXT)))`;
  if (dialect === 'sqlserver') return `LOWER(LTRIM(RTRIM(CAST(${ref} AS NVARCHAR(4000)))))`;
  if (dialect === 'oracle') return `LOWER(TRIM(TO_CHAR(${ref})))`;
  return `LOWER(TRIM(CAST(${ref} AS TEXT)))`;
}

function getInsertMappings(
  config: EnrichmentScriptConfig,
  warnings: string[]
): { mappings: EnrichmentColumnSpec[]; keys: EnrichmentJoinKey[] } {
  const keys: EnrichmentJoinKey[] = [];
  for (const key of [{ sourceKey: config.sourceJoinKey, targetKey: config.targetJoinKey }, ...(config.additionalJoinKeys || [])]) {
    const sourceKey = key.sourceKey.trim();
    const targetKey = key.targetKey.trim();
    if (!sourceKey || !targetKey) continue;
    if (keys.some((existing) => existing.sourceKey.toLowerCase() === sourceKey.toLowerCase()
      && existing.targetKey.toLowerCase() === targetKey.toLowerCase())) continue;
    if (keys.some((existing) => existing.sourceKey.toLowerCase() === sourceKey.toLowerCase()
      || existing.targetKey.toLowerCase() === targetKey.toLowerCase())) {
      warnings.push(`Composite key pair "${sourceKey} -> ${targetKey}" reuses a source or target key and was ignored.`);
      continue;
    }
    keys.push({ sourceKey, targetKey });
  }
  if (keys.length === 0) warnings.push('At least one source/target key pair is required to prevent duplicate row insertion.');
  const knownTargetFields = new Set((config.knownTargetFields || []).map((field) => field.toLowerCase()));
  if (config.targetFieldsKnown && knownTargetFields.size > 0) {
    for (const key of [...keys]) {
      if (!knownTargetFields.has(key.targetKey.toLowerCase())) {
        warnings.push(`Target key "${key.targetKey}" is not present in the selected target schema.`);
        keys.splice(keys.indexOf(key), 1);
      }
    }
  }

  const mappings = config.targetFieldsKnown === false
    ? []
    : config.columns.filter((column) => column.selected && column.existsInTarget && column.targetName.trim());
  if (config.targetFieldsKnown === false) {
    warnings.push('Target fields are unknown. Import the PostgreSQL report or provide the existing target field names before generating inserts.');
    return { mappings, keys };
  }
  const ignoredSelectionCount = config.columns.filter((column) => column.selected && !column.existsInTarget).length;
  if (ignoredSelectionCount > 0) {
    warnings.push(`${ignoredSelectionCount} selected source field(s) do not map to existing target fields and were excluded.`);
  }

  for (const key of keys) {
    if (!config.columns.some((column) => column.sourceName.toLowerCase() === key.sourceKey.toLowerCase())) {
      warnings.push(`Source key "${key.sourceKey}" is not present in the source dataset.`);
      continue;
    }
    if (mappings.some((column) => column.targetName.toLowerCase() === key.targetKey.toLowerCase())) continue;
    const sourceColumn = config.columns.find((column) => column.sourceName.toLowerCase() === key.sourceKey.toLowerCase());
    if (!sourceColumn) continue;
    mappings.push({
      ...sourceColumn,
      targetName: key.targetKey,
      selected: true,
      existsInTarget: true,
    });
  }

  if (mappings.length === 0) warnings.push('No existing target fields are mapped; no rows can be inserted.');
  return { mappings, keys };
}

function getAppendMappings(
  config: EnrichmentScriptConfig,
  warnings: string[]
): EnrichmentColumnSpec[] {
  const knownMap = new Map(
    (config.knownTargetFields || [])
      .map((field) => field.trim())
      .filter(Boolean)
      .map((field) => [field.toLowerCase(), field])
  );
  const enforceKnownTarget = Boolean(config.targetFieldsKnown && knownMap.size > 0);
  const selected = config.columns.filter((column) => column.selected && column.targetName.trim());

  const mappings: EnrichmentColumnSpec[] = [];
  const seenTargets = new Set<string>();
  let excludedUnknownCount = 0;

  for (const column of selected) {
    const rawTarget = column.targetName.trim();
    const lowerTarget = rawTarget.toLowerCase();
    if (enforceKnownTarget && !knownMap.has(lowerTarget)) {
      excludedUnknownCount++;
      continue;
    }
    const resolvedTarget = enforceKnownTarget ? knownMap.get(lowerTarget)! : rawTarget;
    if (seenTargets.has(lowerTarget)) {
      warnings.push(`Duplicate target mapping for "${resolvedTarget}": source column "${column.sourceName}" was skipped.`);
      continue;
    }
    seenTargets.add(lowerTarget);
    mappings.push({
      ...column,
      targetName: resolvedTarget,
      existsInTarget: true,
    });
  }

  if (excludedUnknownCount > 0) {
    warnings.push(`${excludedUnknownCount} selected source field(s) do not map to known target fields and were excluded.`);
  }
  if (mappings.length === 0) {
    warnings.push('No columns are mapped; select at least one source column to append.');
  }
  return mappings;
}

function isSpatialSource(config: EnrichmentScriptConfig): boolean {
  return (config.sourceDataset.geojson?.features || [])
    .some((feature: any) => hasGeometryCoordinates(feature.geometry));
}

function getSourceGeometryTypes(config: EnrichmentScriptConfig): string[] {
  return Array.from(new Set(
    (config.sourceDataset.geojson?.features || [])
      .map((feature: any) => feature.geometry?.type)
      .filter((type: unknown): type is string => typeof type === 'string')
  ));
}

function getSourceSrid(config: EnrichmentScriptConfig): number | undefined {
  const match = config.sourceDataset.detectedCRS?.code.match(/(?:EPSG:)?(\d+)$/i);
  return match ? Number(match[1]) : undefined;
}

function buildSqlNonNullKeyCondition(
  alias: string,
  keys: EnrichmentJoinKey[],
  dialect: SqlDialect
): string {
  return keys.map((key) => `${alias}.${quoteSqlIdent(key.sourceKey, dialect)} IS NOT NULL`).join(' AND ');
}

function buildSqlExistingKeyMatch(
  keys: EnrichmentJoinKey[],
  dialect: SqlDialect,
  caseInsensitive: boolean
): string {
  return keys
    .map((key) =>
      `${buildSqlJoinExpression('tgt', key.targetKey, dialect, caseInsensitive)} = `
      + `${buildSqlJoinExpression('src', key.sourceKey, dialect, caseInsensitive)}`
    )
    .join(' AND ');
}

function buildEmbeddedSqlKeyMatch(
  keys: EnrichmentJoinKey[],
  properties: Record<string, any>,
  config: EnrichmentScriptConfig
): { condition: string; valid: boolean } {
  const dialect = config.sqlDialect;
  let valid = true;
  const conditions = keys.map((key) => {
    const value = properties[key.sourceKey];
    if (value === null || value === undefined) valid = false;
    const keyType = config.columns.find((column) => column.sourceName === key.sourceKey)?.targetType || 'string';
    const literal = escapeSqlValue(value, keyType, dialect);
    let normalizedLiteral = literal;
    if (config.caseInsensitiveJoin) {
      if (dialect === 'sqlserver') normalizedLiteral = `LOWER(LTRIM(RTRIM(CAST(${literal} AS NVARCHAR(4000)))))`;
      else if (dialect === 'oracle') normalizedLiteral = `LOWER(TRIM(TO_CHAR(${literal})))`;
      else normalizedLiteral = `LOWER(TRIM(CAST(${literal} AS TEXT)))`;
    }
    return `${buildSqlJoinExpression('tgt', key.targetKey, dialect, config.caseInsensitiveJoin)} = ${normalizedLiteral}`;
  });
  return { condition: conditions.join(' AND '), valid };
}

function buildRowInsertSqlScript(config: EnrichmentScriptConfig): { code: string; warnings: string[] } {
  const warnings: string[] = [];
  const dialect = config.sqlDialect;
  const appendOnly = Boolean(config.appendOnly);
  let mappings: EnrichmentColumnSpec[] = [];
  let keys: EnrichmentJoinKey[] = [];
  if (appendOnly) {
    mappings = getAppendMappings(config, warnings);
  } else {
    const res = getInsertMappings(config, warnings);
    mappings = res.mappings;
    keys = res.keys;
  }

  const target = qualifySqlTable(config.targetSchema, config.targetTableName, dialect);
  const embedded = config.sqlMode === 'standalone_embedded';
  const source = qualifySqlTable(config.sourceSchema, config.sourceTableName, dialect);
  const sourceIsSpatial = isSpatialSource(config);
  const targetGeometryColumn = config.targetGeometryColumn?.trim() || '';
  const sourceGeometryColumn = config.sourceGeometryColumn?.trim() || '';
  const targetGeometryKnown = !config.targetFieldsKnown
    || !config.knownTargetFields?.length
    || config.knownTargetFields.some((field) => field.toLowerCase() === targetGeometryColumn.toLowerCase());
  const targetGeometryType = config.targetGeometryType?.trim().toLowerCase();
  const sourceGeometryTypes = getSourceGeometryTypes(config);
  const geometryTypeCompatible = !targetGeometryType
    || targetGeometryType === 'geometry'
    || sourceGeometryTypes.every((type) => type.toLowerCase() === targetGeometryType);
  const geometryEnabled = Boolean(targetGeometryColumn && sourceIsSpatial && targetGeometryKnown && geometryTypeCompatible);
  const embeddedSourceSrid = embedded ? getSourceSrid(config) : null;
  const includeEmbeddedGeometry = embedded && geometryEnabled && dialect === 'postgresql' && Boolean(embeddedSourceSrid);
  const includeExternalGeometry = !embedded && geometryEnabled && Boolean(sourceGeometryColumn);
  const insertMappings = mappings.filter((column) =>
    !(includeEmbeddedGeometry || includeExternalGeometry)
    || column.targetName.toLowerCase() !== targetGeometryColumn.toLowerCase()
  );

  if (targetGeometryColumn && !sourceIsSpatial) {
    warnings.push('The target has a geometry field but the source dataset has no geometry; geometry will not be inserted.');
  } else if (targetGeometryColumn && !targetGeometryKnown) {
    warnings.push(`Target geometry field "${targetGeometryColumn}" is not present in the selected target schema; geometry will not be inserted.`);
  } else if (targetGeometryColumn && !geometryTypeCompatible) {
    warnings.push(`Source geometry type(s) ${sourceGeometryTypes.join(', ')} do not match target type "${config.targetGeometryType}"; geometry will not be inserted.`);
  } else if (geometryEnabled && embedded && dialect !== 'postgresql') {
    warnings.push(`Embedded geometry insertion is not supported for ${dialect.toUpperCase()}; use an external spatial source table or ArcPy.`);
  } else if (geometryEnabled && embedded && !embeddedSourceSrid) {
    warnings.push('The source CRS has no EPSG SRID; geometry was omitted instead of assigning an incorrect reference system.');
  } else if (geometryEnabled && !embedded && !sourceGeometryColumn) {
    warnings.push('Set the source geometry column name to include geometry from the external source table.');
  } else if (includeExternalGeometry && dialect !== 'postgresql') {
    warnings.push('Geometry is copied without reprojection for this SQL dialect; confirm that source and target use the same CRS.');
  }

  const insertColumns = insertMappings.map((column) => column.targetName);
  if (includeEmbeddedGeometry || includeExternalGeometry) insertColumns.push(targetGeometryColumn);

  const lines: string[] = appendOnly
    ? [
        '-- OmniGeo direct append script',
        `-- Source: ${config.sourceDataset.name} (${config.sourceDataset.originalFileName})`,
        `-- Target: ${target}`,
        '-- Appends mapped source rows directly into the target table (no joins or deduplication).',
        `-- Mapping: ${insertMappings.map((column) => `${column.sourceName} -> ${column.targetName}`).join(', ') || '(none)'}`,
        '',
      ]
    : [
        '-- OmniGeo row insertion script',
        `-- Source: ${config.sourceDataset.name} (${config.sourceDataset.originalFileName})`,
        `-- Target: ${target}`,
        '-- Inserts source rows whose configured key fields do not already exist. Existing rows are never updated.',
        '-- This script does not add or alter target columns.',
        `-- Key pairs: ${keys.map((key) => `${key.sourceKey} -> ${key.targetKey}`).join(', ') || '(missing)'}`,
        '',
      ];

  if (insertColumns.length === 0 || (!appendOnly && keys.length === 0)) {
    lines.push(
      appendOnly
        ? '-- Map at least one source column to a target column before running.'
        : '-- Configure at least one existing target-field mapping and a valid key pair before running.'
    );
  } else if (appendOnly && !embedded) {
    const selectedFromSource = insertMappings.map((column) =>
      `src.${quoteSqlIdent(column.sourceName, dialect)}`
    );
    if (includeExternalGeometry) {
      let geometryExpression = `src.${quoteSqlIdent(sourceGeometryColumn, dialect)}`;
      if (dialect === 'postgresql' && config.targetGeometrySRID) {
        geometryExpression = `ST_Transform(${geometryExpression}, ${Math.trunc(config.targetGeometrySRID)})`;
      }
      selectedFromSource.push(geometryExpression);
    }
    const sourceTableAlias = dialect === 'oracle' ? `${source} src` : `${source} AS src`;
    lines.push(`INSERT INTO ${target} (${insertColumns.map((column) => quoteSqlIdent(column, dialect)).join(', ')})`);
    lines.push(`SELECT ${selectedFromSource.join(', ')}`);
    lines.push(`FROM ${sourceTableAlias};`);
  } else if (appendOnly && embedded) {
    const features = config.sourceDataset.geojson?.features || [];
    const maxRows = config.embeddedRowLimit > 0 ? Math.min(config.embeddedRowLimit, features.length) : features.length;
    if (config.embeddedRowLimit > 0 && features.length > config.embeddedRowLimit) {
      warnings.push(`Embedded source rows truncated to ${config.embeddedRowLimit} of ${features.length}. Set Row Limit to 0 to include all rows.`);
    }
    const sourceSrid = embeddedSourceSrid;
    const writeGeometry = includeEmbeddedGeometry;
    const quotedCols = insertColumns.map((column) => quoteSqlIdent(column, dialect)).join(', ');

    const buildRowValues = (feature: any): string[] => {
      const properties = feature?.properties || {};
      const values = insertMappings.map((column) => escapeSqlValue(properties[column.sourceName], column.targetType, dialect));
      if (writeGeometry) {
        const geometry = feature?.geometry
          ? escapeSqlValue(JSON.stringify(feature.geometry), 'string', dialect)
          : 'NULL';
        const sourceGeometry = geometry === 'NULL'
          ? 'NULL'
          : `ST_SetSRID(ST_GeomFromGeoJSON(${geometry}), ${sourceSrid})`;
        values.push(
          config.targetGeometrySRID && config.targetGeometrySRID !== sourceSrid
            ? `ST_Transform(${sourceGeometry}, ${Math.trunc(config.targetGeometrySRID)})`
            : sourceGeometry
        );
      }
      return values;
    };

    if (maxRows === 0) {
      warnings.push('The source dataset contains no rows to append.');
    } else if (dialect === 'oracle') {
      for (let index = 0; index < maxRows; index++) {
        const values = buildRowValues(features[index]);
        lines.push(`INSERT INTO ${target} (${quotedCols}) VALUES (${values.join(', ')});`);
      }
    } else {
      const chunkSize = 250;
      for (let start = 0; start < maxRows; start += chunkSize) {
        const chunk = features.slice(start, start + chunkSize);
        lines.push(`-- Batch ${Math.floor(start / chunkSize) + 1} (rows ${start + 1}..${start + chunk.length})`);
        lines.push(`INSERT INTO ${target} (${quotedCols})`);
        lines.push('VALUES');
        const valueTuples = chunk.map((feature: any) => `    (${buildRowValues(feature).join(', ')})`);
        lines.push(valueTuples.join(',\n') + ';');
        lines.push('');
      }
    }
  } else if (!embedded) {
    const sourceAlias = dialect === 'oracle' ? 'src' : 'src';
    const rawSourceAlias = dialect === 'oracle' ? 'rawsrc' : 'rawsrc';
    const rowNumberAlias = quoteSqlIdent('__omnigeo_row_number', dialect);
    const partition = keys.map((key) =>
      buildSqlJoinExpression(rawSourceAlias, key.sourceKey, dialect, config.caseInsensitiveJoin)
    ).join(', ');
    const selectedFromSource = insertMappings.map((column) =>
      `src.${quoteSqlIdent(column.sourceName, dialect)}`
    );
    if (includeExternalGeometry) {
      let geometryExpression = `src.${quoteSqlIdent(sourceGeometryColumn, dialect)}`;
      if (dialect === 'postgresql' && config.targetGeometrySRID) {
        geometryExpression = `ST_Transform(${geometryExpression}, ${Math.trunc(config.targetGeometrySRID)})`;
      }
      selectedFromSource.push(geometryExpression);
    }
    const keyMatch = buildSqlExistingKeyMatch(keys, dialect, config.caseInsensitiveJoin);
    const keyValid = buildSqlNonNullKeyCondition('src', keys, dialect);
    const sourceTableAlias = dialect === 'oracle' ? source + ` ${rawSourceAlias}` : source + ` AS ${rawSourceAlias}`;
    const targetAlias = dialect === 'oracle' ? `${target} tgt` : `${target} AS tgt`;
    lines.push(`INSERT INTO ${target} (${insertColumns.map((column) => quoteSqlIdent(column, dialect)).join(', ')})`);
    lines.push(`SELECT ${selectedFromSource.join(', ')}`);
    lines.push(`FROM (`);
    lines.push(`    SELECT ${rawSourceAlias}.*, ROW_NUMBER() OVER (PARTITION BY ${partition} ORDER BY ${partition}) AS ${rowNumberAlias}`);
    lines.push(`    FROM ${sourceTableAlias}`);
    lines.push(`) ${sourceAlias}`);
    lines.push(`WHERE src.${rowNumberAlias} = 1`);
    lines.push(`  AND ${keyValid}`);
    lines.push(`  AND NOT EXISTS (SELECT 1 FROM ${targetAlias} WHERE ${keyMatch});`);
  } else {
    const features = config.sourceDataset.geojson?.features || [];
    const maxRows = config.embeddedRowLimit > 0 ? Math.min(config.embeddedRowLimit, features.length) : features.length;
    if (config.embeddedRowLimit > 0 && features.length > config.embeddedRowLimit) {
      warnings.push(`Embedded source rows truncated to ${config.embeddedRowLimit} of ${features.length}. Set Row Limit to 0 to include all rows.`);
    }
    const sourceSrid = embeddedSourceSrid;
    const writeGeometry = includeEmbeddedGeometry;
    for (let index = 0; index < maxRows; index++) {
      const feature = features[index];
      const properties = feature?.properties || {};
      const { condition, valid } = buildEmbeddedSqlKeyMatch(keys, properties, config);
      if (!valid) continue;
      const values = insertMappings.map((column) => escapeSqlValue(properties[column.sourceName], column.targetType, dialect));
      if (writeGeometry) {
        const geometry = feature?.geometry
          ? escapeSqlValue(JSON.stringify(feature.geometry), 'string', dialect)
          : 'NULL';
        const sourceGeometry = geometry === 'NULL'
          ? 'NULL'
          : `ST_SetSRID(ST_GeomFromGeoJSON(${geometry}), ${sourceSrid})`;
        values.push(
          config.targetGeometrySRID && config.targetGeometrySRID !== sourceSrid
            ? `ST_Transform(${sourceGeometry}, ${Math.trunc(config.targetGeometrySRID)})`
            : sourceGeometry
        );
      }
      lines.push(`INSERT INTO ${target} (${insertColumns.map((column) => quoteSqlIdent(column, dialect)).join(', ')})`);
      lines.push(`SELECT ${values.join(', ')}${dialect === 'oracle' ? ' FROM DUAL' : ''}`);
      lines.push(`WHERE NOT EXISTS (SELECT 1 FROM ${dialect === 'oracle' ? `${target} tgt` : `${target} AS tgt`} WHERE ${condition});`);
      lines.push('');
    }
    if (maxRows === 0) warnings.push('The source dataset contains no rows to insert.');
  }

  if (config.sqlWrapTransaction && dialect !== 'oracle') {
    lines.unshift(dialect === 'sqlserver' ? 'BEGIN TRANSACTION;' : 'BEGIN;');
    lines.push('COMMIT;');
  }
  return { code: lines.join('\n'), warnings };
}

function buildSqlScript(config: EnrichmentScriptConfig): { code: string; warnings: string[] } {
  const warnings: string[] = [];
  const selectedCols = config.columns.filter((c) => c.selected);
  const dialect = config.sqlDialect;
  const targetQualified = qualifySqlTable(config.targetSchema, config.targetTableName, dialect);
  const sourceQualified = qualifySqlTable(config.sourceSchema, config.sourceTableName, dialect);

  if (selectedCols.length === 0) {
    warnings.push('No columns selected. Select at least one column to generate ALTER / UPDATE statements.');
  }

  const lines: string[] = [];
  lines.push('-- ============================================================================');
  lines.push('-- OmniGeo Schema Evolution & Data Enrichment Script (SQL)');
  lines.push(`-- Dialect        : ${dialect.toUpperCase()}`);
  lines.push(`-- Source Dataset : ${config.sourceDataset.name} (${config.sourceDataset.originalFileName})`);
  lines.push(`-- Target Table   : ${targetQualified}`);
  lines.push(`-- Columns Added  : ${selectedCols.length}`);
  lines.push(`-- Generated At   : ${new Date().toISOString()}`);
  lines.push('-- ============================================================================');
  lines.push('');

  if (config.sqlWrapTransaction) {
    if (dialect === 'sqlserver') {
      lines.push('BEGIN TRANSACTION;');
    } else if (dialect === 'oracle') {
      lines.push('-- Oracle auto-starts transaction on DML; DDL statements auto-commit.');
    } else {
      lines.push('BEGIN;');
    }
    lines.push('');
  }

  // Step 1: ALTER TABLE ADD COLUMN
  lines.push('-- ----------------------------------------------------------------------------');
  lines.push('-- STEP 1: Add missing columns to target table');
  lines.push('-- ----------------------------------------------------------------------------');

  if (selectedCols.length === 0) {
    lines.push('-- (No columns selected)');
  } else if (dialect === 'postgresql') {
    for (const col of selectedCols) {
      const colIdent = quoteSqlIdent(col.targetName, dialect);
      const sqlType = mapTypeToSql(col.targetType, col.length, dialect);
      const defaultClause = formatSqlDefaultClause(col, dialect);
      lines.push(`ALTER TABLE ${targetQualified} ADD COLUMN IF NOT EXISTS ${colIdent} ${sqlType}${defaultClause};`);
    }
    if (config.sqlIncludeComments) {
      lines.push('');
      lines.push('-- Column documentation comments');
      for (const col of selectedCols) {
        const commentText = (col.alias || col.sourceName).replace(/'/g, "''");
        lines.push(
          `COMMENT ON COLUMN ${targetQualified}.${quoteSqlIdent(col.targetName, dialect)} IS '${commentText} (source: ${col.sourceName.replace(/'/g, "''")})';`
        );
      }
    }
  } else if (dialect === 'sqlserver') {
    const schemaClean = (config.targetSchema || 'dbo').replace(/'/g, "''");
    const tableClean = (config.targetTableName || 'target_table').replace(/'/g, "''");
    for (const col of selectedCols) {
      const colIdent = quoteSqlIdent(col.targetName, dialect);
      const colLiteral = col.targetName.replace(/'/g, "''");
      const sqlType = mapTypeToSql(col.targetType, col.length, dialect);
      const defaultClause = formatSqlDefaultClause(col, dialect);
      lines.push(`IF COL_LENGTH(N'${schemaClean}.${tableClean}', N'${colLiteral}') IS NULL`);
      lines.push(`BEGIN`);
      lines.push(`    ALTER TABLE ${targetQualified} ADD ${colIdent} ${sqlType}${defaultClause};`);
      lines.push(`END;`);
    }
  } else if (dialect === 'oracle') {
    lines.push('DECLARE');
    lines.push('    v_cnt NUMBER;');
    lines.push('BEGIN');
    const tableUpper = (config.targetTableName || 'TARGET_TABLE').toUpperCase().replace(/'/g, "''");
    for (const col of selectedCols) {
      const colIdent = quoteSqlIdent(col.targetName, dialect);
      const colUpper = col.targetName.toUpperCase().replace(/'/g, "''");
      const sqlType = mapTypeToSql(col.targetType, col.length, dialect);
      const defaultClause = formatSqlDefaultClause(col, dialect);
      lines.push(`    SELECT COUNT(*) INTO v_cnt FROM user_tab_columns WHERE UPPER(table_name) = '${tableUpper}' AND UPPER(column_name) = '${colUpper}';`);
      lines.push(`    IF v_cnt = 0 THEN`);
      lines.push(`        EXECUTE IMMEDIATE 'ALTER TABLE ${targetQualified} ADD (${colIdent} ${sqlType}${defaultClause})';`);
      lines.push(`    END IF;`);
    }
    lines.push('END;');
    lines.push('/');
    if (config.sqlIncludeComments) {
      lines.push('');
      for (const col of selectedCols) {
        const commentText = (col.alias || col.sourceName).replace(/'/g, "''");
        lines.push(`COMMENT ON COLUMN ${targetQualified}.${quoteSqlIdent(col.targetName, dialect)} IS '${commentText}';`);
      }
    }
  } else {
    // SQLite / GeoPackage
    lines.push('-- Note: SQLite ALTER TABLE ADD COLUMN does not support IF NOT EXISTS; skip columns that already exist.');
    for (const col of selectedCols) {
      const colIdent = quoteSqlIdent(col.targetName, dialect);
      const sqlType = mapTypeToSql(col.targetType, col.length, dialect);
      const defaultClause = formatSqlDefaultClause(col, dialect);
      lines.push(`ALTER TABLE ${targetQualified} ADD COLUMN ${colIdent} ${sqlType}${defaultClause};`);
    }
  }

  // Step 2: Populate columns (UPDATE FROM source table OR embedded staging VALUES)
  if (config.sqlMode === 'alter_and_update' && selectedCols.length > 0) {
    const tKey = config.targetJoinKey.trim() || 'id';
    const sKey = config.sourceJoinKey.trim() || tKey;
    const tExpr = buildSqlJoinExpression('tgt', tKey, dialect, config.caseInsensitiveJoin);
    const sExpr = buildSqlJoinExpression('src', sKey, dialect, config.caseInsensitiveJoin);

    lines.push('');
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push(`-- STEP 2: Populate new columns from source table ${sourceQualified}`);
    lines.push(`-- Join Key: target.${tKey} = source.${sKey}`);
    lines.push('-- ----------------------------------------------------------------------------');

    const assignExpr = (col: EnrichmentColumnSpec) => {
      const tCol = quoteSqlIdent(col.targetName, dialect);
      const sCol = `src.${quoteSqlIdent(col.sourceName, dialect)}`;
      if (config.overwritePolicy === 'fill_null_only') {
        return `    ${tCol} = COALESCE(tgt.${tCol}, ${sCol})`;
      }
      return `    ${tCol} = ${sCol}`;
    };

    if (dialect === 'postgresql' || dialect === 'sqlite') {
      lines.push(`UPDATE ${targetQualified} AS tgt`);
      lines.push('SET');
      lines.push(selectedCols.map(assignExpr).join(',\n'));
      lines.push(`FROM ${sourceQualified} AS src`);
      lines.push(`WHERE ${tExpr} = ${sExpr};`);
    } else if (dialect === 'sqlserver') {
      lines.push('UPDATE tgt');
      lines.push('SET');
      lines.push(selectedCols.map((col) => {
        const tCol = quoteSqlIdent(col.targetName, dialect);
        const sCol = `src.${quoteSqlIdent(col.sourceName, dialect)}`;
        return config.overwritePolicy === 'fill_null_only'
          ? `    tgt.${tCol} = COALESCE(tgt.${tCol}, ${sCol})`
          : `    tgt.${tCol} = ${sCol}`;
      }).join(',\n'));
      lines.push(`FROM ${targetQualified} AS tgt`);
      lines.push(`INNER JOIN ${sourceQualified} AS src`);
      lines.push(`    ON ${tExpr} = ${sExpr};`);
    } else if (dialect === 'oracle') {
      lines.push(`MERGE INTO ${targetQualified} tgt`);
      lines.push(`USING ${sourceQualified} src`);
      lines.push(`ON (${tExpr} = ${sExpr})`);
      lines.push('WHEN MATCHED THEN UPDATE SET');
      lines.push(selectedCols.map((col) => {
        const tCol = quoteSqlIdent(col.targetName, dialect);
        const sCol = `src.${quoteSqlIdent(col.sourceName, dialect)}`;
        return config.overwritePolicy === 'fill_null_only'
          ? `    tgt.${tCol} = NVL(tgt.${tCol}, ${sCol})`
          : `    tgt.${tCol} = ${sCol}`;
      }).join(',\n') + ';');
    }
  } else if (config.sqlMode === 'standalone_embedded' && selectedCols.length > 0) {
    const tKey = config.targetJoinKey.trim() || 'id';
    const sKey = config.sourceJoinKey.trim() || tKey;
    const features = config.sourceDataset.geojson?.features || [];
    const maxRows = config.embeddedRowLimit > 0 ? Math.min(config.embeddedRowLimit, features.length) : features.length;

    if (config.embeddedRowLimit > 0 && features.length > config.embeddedRowLimit) {
      warnings.push(
        `Embedded SQL data truncated to ${config.embeddedRowLimit} of ${features.length} rows. Set Row Limit to 0 to embed all rows.`
      );
    }

    const keyColMeta = config.columns.find((c) => c.sourceName === sKey);
    const keyType: EnrichmentFieldType = keyColMeta?.targetType || 'string';

    // Deduplicate rows by join key
    const validRows: { keyRaw: any; props: Record<string, any> }[] = [];
    const seenKeys = new Set<string>();
    for (let i = 0; i < maxRows; i++) {
      const props = features[i]?.properties || {};
      const keyRaw = props[sKey];
      if (keyRaw === null || keyRaw === undefined || String(keyRaw).trim() === '') continue;
      const dedupKey = config.caseInsensitiveJoin ? String(keyRaw).trim().toLowerCase() : String(keyRaw).trim();
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);
      validRows.push({ keyRaw, props });
    }

    lines.push('');
    lines.push('-- ----------------------------------------------------------------------------');
    lines.push(`-- STEP 2: Standalone embedded enrichment (${validRows.length} rows from "${config.sourceDataset.name}")`);
    lines.push(`-- Match Key: target.${tKey} = source.${sKey}`);
    lines.push('-- ----------------------------------------------------------------------------');

    if (validRows.length === 0) {
      lines.push(`-- Warning: No non-null values found for source key column "${sKey}".`);
      warnings.push(`No non-null values found for source join key "${sKey}".`);
    } else if (dialect === 'postgresql') {
      const chunkSize = 250;
      const allCols = [
        { name: '__join_key', type: keyType, length: 255 },
        ...selectedCols.map((c) => ({ name: c.targetName, type: c.targetType, length: c.length })),
      ];

      for (let start = 0; start < validRows.length; start += chunkSize) {
        const chunk = validRows.slice(start, start + chunkSize);
        lines.push(`-- Batch ${Math.floor(start / chunkSize) + 1} (rows ${start + 1}..${start + chunk.length})`);
        lines.push(`WITH src (${allCols.map((c) => quoteSqlIdent(c.name, dialect)).join(', ')}) AS (`);
        lines.push('    VALUES');

        const valueLines = chunk.map((row, rIdx) => {
          const vals = [
            escapeSqlValue(row.keyRaw, keyType, dialect) + (rIdx === 0 ? `::${mapTypeToSql(keyType, 255, dialect)}` : ''),
            ...selectedCols.map((col) => {
              const lit = escapeSqlValue(row.props[col.sourceName], col.targetType, dialect);
              return rIdx === 0 ? `${lit}::${mapTypeToSql(col.targetType, col.length, dialect)}` : lit;
            }),
          ];
          return `        (${vals.join(', ')})`;
        });

        lines.push(valueLines.join(',\n'));
        lines.push(')');
        lines.push(`UPDATE ${targetQualified} AS tgt`);
        lines.push('SET');
        lines.push(
          selectedCols
            .map((col) => {
              const tCol = quoteSqlIdent(col.targetName, dialect);
              return config.overwritePolicy === 'fill_null_only'
                ? `    ${tCol} = COALESCE(tgt.${tCol}, src.${tCol})`
                : `    ${tCol} = src.${tCol}`;
            })
            .join(',\n')
        );
        lines.push('FROM src');
        const tExpr = buildSqlJoinExpression('tgt', tKey, dialect, config.caseInsensitiveJoin);
        const sExpr = buildSqlJoinExpression('src', '__join_key', dialect, config.caseInsensitiveJoin);
        lines.push(`WHERE ${tExpr} = ${sExpr};`);
        lines.push('');
      }
    } else {
      // Universal per-row UPDATE statements for SQL Server, Oracle, SQLite
      const tColKey = quoteSqlIdent(tKey, dialect);
      for (const row of validRows) {
        const setClause = selectedCols
          .map((col) => {
            const tCol = quoteSqlIdent(col.targetName, dialect);
            const lit = escapeSqlValue(row.props[col.sourceName], col.targetType, dialect);
            if (config.overwritePolicy === 'fill_null_only') {
              const fn = dialect === 'oracle' ? 'NVL' : 'COALESCE';
              return `${tCol} = ${fn}(${tCol}, ${lit})`;
            }
            return `${tCol} = ${lit}`;
          })
          .join(', ');

        const keyLit = escapeSqlValue(row.keyRaw, keyType, dialect);
        let whereExpr = `${tColKey} = ${keyLit}`;
        if (config.caseInsensitiveJoin) {
          if (dialect === 'sqlserver') {
            whereExpr = `LOWER(LTRIM(RTRIM(CAST(${tColKey} AS NVARCHAR(4000))))) = LOWER(LTRIM(RTRIM(CAST(${keyLit} AS NVARCHAR(4000)))))`;
          } else if (dialect === 'oracle') {
            whereExpr = `LOWER(TRIM(TO_CHAR(${tColKey}))) = LOWER(TRIM(TO_CHAR(${keyLit})))`;
          } else {
            whereExpr = `LOWER(TRIM(CAST(${tColKey} AS TEXT))) = LOWER(TRIM(CAST(${keyLit} AS TEXT)))`;
          }
        }
        lines.push(`UPDATE ${targetQualified} SET ${setClause} WHERE ${whereExpr};`);
      }
    }
  }

  if (config.sqlWrapTransaction && dialect !== 'oracle') {
    lines.push('');
    lines.push('COMMIT;');
  } else if (config.sqlWrapTransaction && dialect === 'oracle') {
    lines.push('');
    lines.push('COMMIT;');
  }

  return { code: lines.join('\n'), warnings };
}

// ============================================================================
// ArcPy (ArcGIS Pro Python 3) Script Generator
// ============================================================================

function pyString(val: string): string {
  return JSON.stringify(val);
}

function pyRawPath(pathVal: string): string {
  const clean = pathVal.trim().replace(/"/g, '');
  return `r"${clean}"`;
}

function pyLiteral(raw: any, type: EnrichmentFieldType): string {
  if (raw === null || raw === undefined || raw === '') return 'None';
  if (type === 'smallint' || type === 'integer' || type === 'bigint' || type === 'double') {
    const num = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
    if (!Number.isFinite(num)) return 'None';
    return type === 'double' ? String(num) : String(Math.trunc(num));
  }
  if (type === 'boolean') {
    const truthy = raw === true || raw === 1 || String(raw).trim().toLowerCase() === 'true' || String(raw).trim() === '1';
    return truthy ? '1' : '0';
  }
  if (raw instanceof Date) {
    return pyString(raw.toISOString());
  }
  return pyString(typeof raw === 'object' ? JSON.stringify(raw) : String(raw));
}

function geometryToWkt(geometry: any): string | null {
  if (!geometry?.type || !geometry.coordinates) return null;
  const coordinate = (point: number[]) => point.map((value) => Number(value)).join(' ');
  const line = (points: number[][]) => `(${points.map(coordinate).join(', ')})`;
  switch (geometry.type) {
    case 'Point':
      return `POINT (${coordinate(geometry.coordinates)})`;
    case 'MultiPoint':
      return `MULTIPOINT (${geometry.coordinates.map((point: number[]) => `(${coordinate(point)})`).join(', ')})`;
    case 'LineString':
      return `LINESTRING ${line(geometry.coordinates)}`;
    case 'MultiLineString':
      return `MULTILINESTRING (${geometry.coordinates.map(line).join(', ')})`;
    case 'Polygon':
      return `POLYGON (${geometry.coordinates.map(line).join(', ')})`;
    case 'MultiPolygon':
      return `MULTIPOLYGON (${geometry.coordinates.map((polygon: number[][][]) => `(${polygon.map(line).join(', ')})`).join(', ')})`;
    default:
      return null;
  }
}

function buildRowInsertArcpyScript(config: EnrichmentScriptConfig): { code: string; warnings: string[] } {
  const warnings: string[] = [];
  const appendOnly = Boolean(config.appendOnly);
  const { mappings, keys } = appendOnly
    ? { mappings: getAppendMappings(config, warnings), keys: [] as EnrichmentJoinKey[] }
    : getInsertMappings(config, warnings);
  const embedded = config.arcpyMode === 'standalone_embedded';
  const sourceSpatial = isSpatialSource(config);
  const sourcePath = config.arcpySourcePath.trim()
    || `C:\\GIS\\Import\\${config.sourceDataset.originalFileName}`;
  const targetPath = config.arcpyTargetPath.trim()
    || `C:\\GIS\\TargetDatabase.gdb\\${config.targetTableName || 'target_table'}`;
  const features = config.sourceDataset.geojson?.features || [];
  const maxRows = embedded && config.embeddedRowLimit > 0
    ? Math.min(config.embeddedRowLimit, features.length)
    : features.length;

  if (embedded && config.embeddedRowLimit > 0 && features.length > config.embeddedRowLimit) {
    warnings.push(`Embedded source rows truncated to ${config.embeddedRowLimit} of ${features.length}. Set Row Limit to 0 to include all rows.`);
  }

  const sourceSrid = getSourceSrid(config);
  const sourceWkt = config.sourceDataset.detectedCRS?.wkt || '';
  const arcpyShapeTypeMap: Record<string, string> = {
    Point: 'Point',
    MultiPoint: 'Multipoint',
    LineString: 'Polyline',
    MultiLineString: 'Polyline',
    Polygon: 'Polygon',
    MultiPolygon: 'Polygon',
  };
  const sourceShapeTypes = Array.from(new Set(
    getSourceGeometryTypes(config).map((type) => arcpyShapeTypeMap[type] || 'Geometry')
  ));
  const logFn = config.arcpyAddMessages ? 'arcpy.AddMessage' : 'print';

  if (appendOnly) {
    const columnMappingEntries = mappings.map((column) => [column.sourceName, column.targetName] as [string, string]);
    let embeddedSourceRows: string[] = [];
    let lines: string[] = [
      '# -*- coding: utf-8 -*-',
      '"""OmniGeo: append mapped source rows directly into the target table."""',
      'import arcpy',
      'import os',
      '',
      `TARGET_TABLE = ${pyRawPath(targetPath)}`,
      ...(!embedded ? [`SOURCE_TABLE = ${pyRawPath(sourcePath)}`] : []),
      `SOURCE_HAS_GEOMETRY = ${sourceSpatial ? 'True' : 'False'}`,
      `SOURCE_SHAPE_TYPES = ${JSON.stringify(sourceShapeTypes)}`,
      `SOURCE_CRS_CODE = ${sourceSrid || 'None'}`,
      `SOURCE_CRS_WKT = ${pyString(sourceWkt)}`,
      '# Column mapping: (source_column, target_column)',
      'COLUMN_MAPPING = [',
      ...columnMappingEntries.map(([srcCol, tgtCol]) => `    (${pyString(srcCol)}, ${pyString(tgtCol)}),`),
      ']',
      '',
      'def log(message):',
      `    ${logFn}(message)`,
      '',
      'def source_spatial_reference():',
      '    if SOURCE_CRS_WKT:',
      '        spatial_reference = arcpy.SpatialReference()',
      '        spatial_reference.loadFromString(SOURCE_CRS_WKT)',
      '        return spatial_reference',
      '    if SOURCE_CRS_CODE:',
      '        return arcpy.SpatialReference(SOURCE_CRS_CODE)',
      '    return None',
      '',
      'def main():',
      '    if not arcpy.Exists(TARGET_TABLE):',
      '        raise FileNotFoundError(f"Target table not found: {TARGET_TABLE}")',
      '    if not COLUMN_MAPPING:',
      '        raise ValueError("Map at least one source column to a target column before running.")',
      '    target_description = arcpy.Describe(TARGET_TABLE)',
      '    target_has_geometry = getattr(target_description, "shapeType", "None") not in (None, "", "None")',
      '    if target_has_geometry and SOURCE_HAS_GEOMETRY:',
      '        target_shape_type = str(target_description.shapeType).lower()',
      '        if any(shape_type.lower() != target_shape_type for shape_type in SOURCE_SHAPE_TYPES):',
      '            raise ValueError("Source and target geometry types do not match; geometry insertion was stopped.")',
      '    if target_has_geometry and not SOURCE_HAS_GEOMETRY:',
      '        raise ValueError("The target is spatial but the source rows have no geometry to append.")',
      '    target_fields = [tgt for _, tgt in COLUMN_MAPPING]',
      '    available_target_fields = {field.name.lower() for field in arcpy.ListFields(TARGET_TABLE)}',
      '    missing_target = [field for field in target_fields if field.lower() not in available_target_fields]',
      '    if missing_target:',
      '        raise ValueError("Target fields do not exist: " + ", ".join(missing_target))',
      '    insert_fields = target_fields + (["SHAPE@"] if target_has_geometry and SOURCE_HAS_GEOMETRY else [])',
      '    inserted = 0',
      '    skipped = 0',
    ];

    if (embedded) {
      embeddedSourceRows = [];
      for (let index = 0; index < maxRows; index++) {
        const feature = features[index];
        const properties = feature?.properties || {};
        const values = mappings.map((column) => pyLiteral(properties[column.sourceName], column.targetType));
        let geometryWkt: string | null = null;
        if (sourceSpatial) {
          geometryWkt = geometryToWkt(feature?.geometry);
          if (feature?.geometry && !geometryWkt) {
            warnings.push(`Embedded geometry type "${feature.geometry.type}" is not supported and will be skipped.`);
          }
        }
        const tupleItems = [...values, ...(sourceSpatial ? [pyString(geometryWkt || '')] : [])];
        embeddedSourceRows.push(`    (${tupleItems.join(', ')}${tupleItems.length === 1 ? ',' : ''}),`);
      }

      lines.push('    source_sr = source_spatial_reference() if SOURCE_HAS_GEOMETRY else None');
      lines.push('    if target_has_geometry and SOURCE_HAS_GEOMETRY and source_sr is None:');
      lines.push('        raise ValueError("The source CRS is unknown; geometry cannot be safely appended to the spatial target.")');
      lines.push('    with arcpy.da.InsertCursor(TARGET_TABLE, insert_fields) as insert_cursor:');
      lines.push('        for row in SOURCE_ROWS:');
      lines.push('            values = list(row[:len(COLUMN_MAPPING)])');
      if (sourceSpatial) {
        lines.push('            geometry_wkt = row[len(COLUMN_MAPPING)]');
        lines.push('            if target_has_geometry:');
        lines.push('                if not geometry_wkt:');
        lines.push('                    skipped += 1');
        lines.push('                    continue');
        lines.push('                geometry = arcpy.FromWKT(geometry_wkt, source_sr)');
        lines.push('                target_sr = target_description.spatialReference');
        lines.push('                if target_sr and (geometry.spatialReference.factoryCode != target_sr.factoryCode or geometry.spatialReference.name != target_sr.name):');
        lines.push('                    geometry = geometry.projectAs(target_sr)');
        lines.push('                values.append(geometry)');
      }
      lines.push('            insert_cursor.insertRow(values)');
      lines.push('            inserted += 1');

      const mainFunctionIndex = lines.indexOf('def main():');
      lines = [
        ...lines.slice(0, mainFunctionIndex),
        'SOURCE_ROWS = [',
        ...embeddedSourceRows,
        ']',
        '',
        ...lines.slice(mainFunctionIndex),
      ];
    } else {
      lines.push('    if not arcpy.Exists(SOURCE_TABLE):');
      lines.push('        raise FileNotFoundError(f"Source table not found: {SOURCE_TABLE}")');
      lines.push('    if SOURCE_TABLE.lower().endswith((".xlsx", ".xls")):');
      lines.push('        source_table = os.path.join("in_memory", "omnigeo_source")');
      lines.push('        arcpy.conversion.ExcelToTable(SOURCE_TABLE, source_table)');
      lines.push('    else:');
      lines.push('        source_table = SOURCE_TABLE');
      lines.push('    source_attr_fields = [src for src, _ in COLUMN_MAPPING]');
      lines.push('    available_source_fields = {field.name.lower() for field in arcpy.ListFields(source_table)}');
      lines.push('    missing_source = [field for field in source_attr_fields if field.lower() not in available_source_fields]');
      lines.push('    if missing_source:');
      lines.push('        raise ValueError("Source fields do not exist: " + ", ".join(missing_source))');
      lines.push('    source_fields = source_attr_fields + (["SHAPE@"] if target_has_geometry and SOURCE_HAS_GEOMETRY else [])');
      lines.push('    with arcpy.da.InsertCursor(TARGET_TABLE, insert_fields) as insert_cursor:');
      lines.push('        with arcpy.da.SearchCursor(source_table, source_fields) as source_cursor:');
      lines.push('            for source_row in source_cursor:');
      lines.push('                values = list(source_row[:len(COLUMN_MAPPING)])');
      lines.push('                if target_has_geometry and SOURCE_HAS_GEOMETRY:');
      lines.push('                    geometry = source_row[-1]');
      lines.push('                    if geometry is None:');
      lines.push('                        skipped += 1');
      lines.push('                        continue');
      lines.push('                    target_sr = target_description.spatialReference');
      lines.push('                    source_sr = geometry.spatialReference');
      lines.push('                    if target_sr and source_sr and (source_sr.factoryCode != target_sr.factoryCode or source_sr.name != target_sr.name):');
      lines.push('                        geometry = geometry.projectAs(target_sr)');
      lines.push('                    values.append(geometry)');
      lines.push('                insert_cursor.insertRow(values)');
      lines.push('                inserted += 1');
    }

    lines.push('    log(f"Appended {inserted} row(s) to {TARGET_TABLE} (skipped {skipped}).")');
    lines.push('');
    lines.push('if __name__ == "__main__":');
    lines.push('    main()');
    return { code: lines.join('\n'), warnings };
  }

  const sourceFields = Array.from(new Set([
    ...keys.map((key) => key.sourceKey),
    ...mappings.map((column) => column.sourceName),
    ...(sourceSpatial && !embedded ? ['SHAPE@'] : []),
  ]));
  let embeddedSourceRows: string[] = [];
  let lines: string[] = [
    '# -*- coding: utf-8 -*-',
    '"""OmniGeo: insert only source rows with keys absent from the target."""',
    'import arcpy',
    'import os',
    'import json',
    '',
    `TARGET_TABLE = ${pyRawPath(targetPath)}`,
    `SOURCE_TABLE = ${pyRawPath(sourcePath)}`,
    `CASE_INSENSITIVE_JOIN = ${config.caseInsensitiveJoin ? 'True' : 'False'}`,
    `SOURCE_HAS_GEOMETRY = ${sourceSpatial ? 'True' : 'False'}`,
    `SOURCE_SHAPE_TYPES = ${JSON.stringify(sourceShapeTypes)}`,
    `SOURCE_CRS_CODE = ${sourceSrid || 'None'}`,
    `SOURCE_CRS_WKT = ${pyString(sourceWkt)}`,
    `SOURCE_JOIN_KEYS = ${JSON.stringify(keys.map((key) => key.sourceKey))}`,
    `TARGET_JOIN_KEYS = ${JSON.stringify(keys.map((key) => key.targetKey))}`,
    `INSERT_FIELDS = ${JSON.stringify(mappings.map((column) => column.targetName))}`,
    '',
    'def log(message):',
    `    ${logFn}(message)`,
    '',
    'def normalize_key(value):',
    '    if value is None:',
    '        return None',
    '    text = str(value).strip()',
    '    if not text:',
    '        return None',
    '    return text.lower() if CASE_INSENSITIVE_JOIN else text',
    '',
    'def normalize_key_tuple(values):',
    '    key = tuple(normalize_key(value) for value in values)',
    '    return None if any(value is None for value in key) else key',
    '',
    'def source_spatial_reference():',
    '    if SOURCE_CRS_WKT:',
    '        spatial_reference = arcpy.SpatialReference()',
    '        spatial_reference.loadFromString(SOURCE_CRS_WKT)',
    '        return spatial_reference',
    '    if SOURCE_CRS_CODE:',
    '        return arcpy.SpatialReference(SOURCE_CRS_CODE)',
    '    return None',
    '',
    'def main():',
    '    if not arcpy.Exists(TARGET_TABLE):',
    '        raise FileNotFoundError(f"Target table not found: {TARGET_TABLE}")',
    '    if not TARGET_JOIN_KEYS or not INSERT_FIELDS:',
    '        raise ValueError("Configure at least one key pair and one target field before running.")',
    '    target_description = arcpy.Describe(TARGET_TABLE)',
    '    target_has_geometry = getattr(target_description, "shapeType", "None") not in (None, "", "None")',
    '    if target_has_geometry and SOURCE_HAS_GEOMETRY:',
    '        target_shape_type = str(target_description.shapeType).lower()',
    '        if any(shape_type.lower() != target_shape_type for shape_type in SOURCE_SHAPE_TYPES):',
    '            raise ValueError("Source and target geometry types do not match; geometry insertion was stopped.")',
    '    if target_has_geometry and not SOURCE_HAS_GEOMETRY:',
    '        raise ValueError("The target is spatial but the source rows have no geometry to insert.")',
    '    insert_fields = INSERT_FIELDS + (["SHAPE@"] if target_has_geometry and SOURCE_HAS_GEOMETRY else [])',
    '    available_fields = {field.name.lower() for field in arcpy.ListFields(TARGET_TABLE)}',
    '    required_fields = [field for field in INSERT_FIELDS + TARGET_JOIN_KEYS if field.lower() not in available_fields]',
    '    if required_fields:',
    '        raise ValueError("Target fields do not exist: " + ", ".join(required_fields))',
    '    existing_keys = set()',
    '    with arcpy.da.SearchCursor(TARGET_TABLE, TARGET_JOIN_KEYS) as cursor:',
    '        for row in cursor:',
    '            key = normalize_key_tuple(row)',
    '            if key is not None:',
    '                existing_keys.add(key)',
    '    inserted = 0',
    '    skipped = 0',
  ];

  if (embedded) {
    embeddedSourceRows = [];
    for (let index = 0; index < maxRows; index++) {
      const feature = features[index];
      const properties = feature?.properties || {};
      const keyValues = keys.map((key) => pyLiteral(properties[key.sourceKey], config.columns.find((column) => column.sourceName === key.sourceKey)?.targetType || 'string'));
      if (keyValues.some((value) => value === 'None')) continue;
      const values = mappings.map((column) => pyLiteral(properties[column.sourceName], column.targetType));
      let geometryWkt: string | null = null;
      if (sourceSpatial) {
        geometryWkt = geometryToWkt(feature?.geometry);
        if (feature?.geometry && !geometryWkt) {
          warnings.push(`Embedded geometry type "${feature.geometry.type}" is not supported and will be skipped.`);
        }
      }
      embeddedSourceRows.push(`    (${[...keyValues, ...values, ...(sourceSpatial ? [pyString(geometryWkt || '')] : [])].join(', ')}${keys.length + values.length + (sourceSpatial ? 1 : 0) === 1 ? ',' : ''}),`);
    }

    lines.push('    source_sr = source_spatial_reference() if SOURCE_HAS_GEOMETRY else None');
    lines.push('    if target_has_geometry and SOURCE_HAS_GEOMETRY and source_sr is None:');
    lines.push('        raise ValueError("The source CRS is unknown; geometry cannot be safely inserted into the spatial target.")');
    lines.push('    rows = SOURCE_ROWS');
    lines.push('    with arcpy.da.InsertCursor(TARGET_TABLE, insert_fields) as insert_cursor:');
    lines.push('        for row in rows:');
    lines.push(`            key = normalize_key_tuple(row[:${keys.length}])`);
    lines.push('            if key is None or key in existing_keys:');
    lines.push('                skipped += 1');
    lines.push('                continue');
    lines.push(`            values = list(row[${keys.length}:${keys.length + mappings.length}])`);
    if (sourceSpatial) {
      lines.push(`            geometry_wkt = row[${keys.length + mappings.length}]`);
      lines.push('            if target_has_geometry:');
      lines.push('                if not geometry_wkt:');
      lines.push('                    skipped += 1');
      lines.push('                    continue');
      lines.push('                geometry = arcpy.FromWKT(geometry_wkt, source_sr)');
      lines.push('                target_sr = target_description.spatialReference');
      lines.push('                if target_sr and (geometry.spatialReference.factoryCode != target_sr.factoryCode or geometry.spatialReference.name != target_sr.name):');
      lines.push('                    geometry = geometry.projectAs(target_sr)');
      lines.push('                values.append(geometry)');
    }
    lines.push('            insert_cursor.insertRow(values)');
    lines.push('            existing_keys.add(key)');
    lines.push('            inserted += 1');
    lines.push('');
  } else {
    lines.push(`    source_fields = ${JSON.stringify(sourceFields)}`);
    lines.push('    field_indexes = {field: index for index, field in enumerate(source_fields)}');
    lines.push('    if SOURCE_TABLE.lower().endswith((".xlsx", ".xls")):');
    lines.push('        source_table = os.path.join("in_memory", "omnigeo_source")');
    lines.push('        arcpy.conversion.ExcelToTable(SOURCE_TABLE, source_table)');
    lines.push('    else:');
    lines.push('        source_table = SOURCE_TABLE');
    lines.push('    with arcpy.da.InsertCursor(TARGET_TABLE, insert_fields) as insert_cursor:');
    lines.push('        with arcpy.da.SearchCursor(source_table, source_fields) as source_cursor:');
    lines.push('            for source_row in source_cursor:');
    lines.push('                key_values = [source_row[field_indexes[field]] for field in SOURCE_JOIN_KEYS]');
    lines.push('                key = normalize_key_tuple(key_values)');
    lines.push('                if key is None or key in existing_keys:');
    lines.push('                    skipped += 1');
    lines.push('                    continue');
    lines.push('                values = [source_row[field_indexes[field]] for field in ' + JSON.stringify(mappings.map((column) => column.sourceName)) + ']');
    lines.push('                if target_has_geometry and SOURCE_HAS_GEOMETRY:');
    lines.push('                    geometry = source_row[field_indexes["SHAPE@"]]');
    lines.push('                    if geometry is None:');
    lines.push('                        skipped += 1');
    lines.push('                        continue');
    lines.push('                    target_sr = target_description.spatialReference');
    lines.push('                    source_sr = geometry.spatialReference');
    lines.push('                    if target_sr and source_sr and (source_sr.factoryCode != target_sr.factoryCode or source_sr.name != target_sr.name):');
    lines.push('                        geometry = geometry.projectAs(target_sr)');
    lines.push('                    values.append(geometry)');
    lines.push('                insert_cursor.insertRow(values)');
    lines.push('                existing_keys.add(key)');
    lines.push('                inserted += 1');
  }

  if (embedded) {
    const mainFunctionIndex = lines.indexOf('def main():');
    lines = [
      ...lines.slice(0, mainFunctionIndex),
      'SOURCE_ROWS = [',
      ...embeddedSourceRows,
      ']',
      '',
      ...lines.slice(mainFunctionIndex),
    ];
  }

  lines.push('    log(f"Inserted {inserted} new row(s); skipped {skipped} row(s) with missing or existing keys/geometry.")');
  lines.push('');
  lines.push('if __name__ == "__main__":');
  lines.push('    main()');

  return { code: lines.join('\n'), warnings };
}

function buildArcpyScript(config: EnrichmentScriptConfig): { code: string; warnings: string[] } {
  const warnings: string[] = [];
  const selectedCols = config.columns.filter((c) => c.selected);

  if (selectedCols.length === 0) {
    warnings.push('No columns selected. Select at least one column to generate ArcPy field creation and update code.');
  }

  const sanitizedCols = selectedCols.map((col) => {
    const safeField = sanitizeArcpyFieldName(col.targetName);
    if (safeField !== col.targetName) {
      warnings.push(`ArcPy field name "${col.targetName}" adjusted to "${safeField}" for Geodatabase compatibility.`);
    }
    return { ...col, safeField };
  });

  const targetPath = config.arcpyTargetPath.trim() || `C:\\GIS\\TargetDatabase.gdb\\${config.targetTableName || 'target_table'}`;
  const sourcePath = config.arcpySourcePath.trim() || `C:\\GIS\\Import\\${config.sourceDataset.originalFileName}`;
  const tKey = config.targetJoinKey.trim() || 'OBJECTID';
  const sKey = config.sourceJoinKey.trim() || tKey;

  const logFn = config.arcpyAddMessages ? 'arcpy.AddMessage' : 'print';

  const lines: string[] = [];
  lines.push('# -*- coding: utf-8 -*-');
  lines.push('"""');
  lines.push('OmniGeo Schema Evolution & Data Enrichment Script (ArcPy / ArcGIS Pro)');
  lines.push(`Source Dataset : ${config.sourceDataset.name} (${config.sourceDataset.originalFileName})`);
  lines.push(`Target Table   : ${targetPath}`);
  lines.push(`Mode           : ${config.arcpyMode}`);
  lines.push(`Columns to Add : ${sanitizedCols.length}`);
  lines.push(`Generated At   : ${new Date().toISOString()}`);
  lines.push('"""');
  lines.push('');
  lines.push('import os');
  if (config.arcpyMode === 'add_and_update_cursor' && (config.sourceDataset.format === 'csv' || config.sourceDataset.format === 'excel')) {
    lines.push('import csv');
  }
  lines.push('import arcpy');
  lines.push('');
  lines.push('# ============================================================================');
  lines.push('# 1. CONFIGURATION');
  lines.push('# ============================================================================');
  lines.push(`TARGET_TABLE = ${pyRawPath(targetPath)}`);
  if (config.arcpyMode !== 'add_fields_only' && config.arcpyMode !== 'standalone_embedded') {
    lines.push(`SOURCE_TABLE = ${pyRawPath(sourcePath)}`);
  }
  if (config.arcpyMode !== 'add_fields_only') {
    lines.push(`TARGET_JOIN_KEY = ${pyString(tKey)}`);
    if (config.arcpyMode !== 'standalone_embedded') {
      lines.push(`SOURCE_JOIN_KEY = ${pyString(sKey)}`);
    }
    lines.push(`CASE_INSENSITIVE_JOIN = ${config.caseInsensitiveJoin ? 'True' : 'False'}`);
    lines.push(`FILL_NULL_ONLY = ${config.overwritePolicy === 'fill_null_only' ? 'True' : 'False'}`);
  }
  lines.push('');
  lines.push('# Field definitions: [field_name, field_type, field_alias, field_length, default_value, field_domain]');
  lines.push('FIELDS_TO_ADD = [');
  for (const col of sanitizedCols) {
    const mapped = mapTypeToArcpy(col.targetType);
    const lenVal = mapped.usesLength ? Math.max(1, Math.min(4000, col.length || 255)) : 'None';
    const defVal = col.defaultValue.trim() ? pyLiteral(col.defaultValue.trim(), col.targetType) : 'None';
    lines.push(
      `    [${pyString(col.safeField)}, ${pyString(mapped.fieldType)}, ${pyString(col.alias || col.sourceName)}, ${lenVal}, ${defVal}, ""],  # source: ${col.sourceName}`
    );
  }
  lines.push(']');
  lines.push('');

  if (config.arcpyMode === 'add_and_update_cursor' || config.arcpyMode === 'standalone_embedded') {
    lines.push('# Mapping: source_column -> target_column');
    lines.push('COLUMN_MAPPING = [');
    for (const col of sanitizedCols) {
      lines.push(`    (${pyString(col.sourceName)}, ${pyString(col.safeField)}, ${pyString(col.targetType)}),`);
    }
    lines.push(']');
    lines.push('');
  }

  lines.push('def log(message):');
  lines.push(`    ${logFn}(message)`);
  lines.push('');
  lines.push('def normalize_key(value):');
  lines.push('    if value is None:');
  lines.push('        return None');
  lines.push('    text = str(value).strip()');
  lines.push('    if not text:');
  lines.push('        return None');
  lines.push('    return text.lower() if CASE_INSENSITIVE_JOIN else text');
  lines.push('');

  if (config.arcpyMode === 'add_and_update_cursor' || config.arcpyMode === 'standalone_embedded') {
    lines.push('def coerce_value(value, target_type):');
    lines.push('    if value is None or value == "":');
    lines.push('        return None');
    lines.push('    try:');
    lines.push('        if target_type in ("smallint", "integer", "boolean"):');
    lines.push('            if isinstance(value, bool):');
    lines.push('                return 1 if value else 0');
    lines.push('            return int(float(str(value).strip().replace(",", ".")))');
    lines.push('        if target_type in ("double", "bigint"):');
    lines.push('            return float(str(value).strip().replace(",", "."))');
    lines.push('        return str(value)');
    lines.push('    except (ValueError, TypeError):');
    lines.push('        return None');
    lines.push('');
  }

  // Helper: ensure missing fields exist
  lines.push('def ensure_target_fields(target_table, field_specs):');
  lines.push('    existing = {f.name.lower() for f in arcpy.ListFields(target_table)}');
  lines.push('    missing_specs = [spec for spec in field_specs if spec[0].lower() not in existing]');
  lines.push('    if not missing_specs:');
  lines.push('        log("All requested columns already exist in target table.")');
  lines.push('        return 0');
  lines.push('    log(f"Adding {len(missing_specs)} missing column(s) to {target_table}...")');
  lines.push('    arcpy.management.AddFields(target_table, missing_specs)');
  lines.push('    for spec in missing_specs:');
  lines.push('        log(f"  + Added field: {spec[0]} ({spec[1]})")');
  lines.push('    return len(missing_specs)');
  lines.push('');

  if (config.arcpyMode === 'standalone_embedded') {
    const features = config.sourceDataset.geojson?.features || [];
    const maxRows = config.embeddedRowLimit > 0 ? Math.min(config.embeddedRowLimit, features.length) : features.length;

    if (config.embeddedRowLimit > 0 && features.length > config.embeddedRowLimit) {
      warnings.push(
        `Embedded ArcPy dictionary truncated to ${config.embeddedRowLimit} of ${features.length} rows. Set Row Limit to 0 to embed all rows.`
      );
    }

    lines.push('# ============================================================================');
    lines.push(`# EMBEDDED SOURCE LOOKUP DATA (keyed by "${sKey}")`);
    lines.push('# ============================================================================');
    lines.push('EMBEDDED_LOOKUP = {');
    const seenKeys = new Set<string>();
    for (let i = 0; i < maxRows; i++) {
      const props = features[i]?.properties || {};
      const rawKey = props[sKey];
      if (rawKey === null || rawKey === undefined || String(rawKey).trim() === '') continue;
      const normKey = config.caseInsensitiveJoin ? String(rawKey).trim().toLowerCase() : String(rawKey).trim();
      if (seenKeys.has(normKey)) continue;
      seenKeys.add(normKey);
      const tupleVals = sanitizedCols.map((c) => pyLiteral(props[c.sourceName], c.targetType)).join(', ');
      lines.push(`    ${pyString(normKey)}: (${tupleVals}${sanitizedCols.length === 1 ? ',' : ''}),`);
    }
    lines.push('}');
    lines.push('');
  }

  if (config.arcpyMode === 'add_and_update_cursor') {
    lines.push('def load_source_lookup(source_table, join_key, column_mapping):');
    lines.push('    """Loads source rows into an in-memory dictionary keyed by join_key."""');
    lines.push('    lookup = {}');
    lines.push('    ext = os.path.splitext(source_table)[1].lower()');
    if (config.sourceDataset.format === 'csv' || config.sourceDataset.format === 'excel') {
      lines.push('    if ext == ".csv":');
      lines.push('        with open(source_table, mode="r", encoding="utf-8-sig", newline="") as f:');
      lines.push('            sample = f.read(4096)');
      lines.push('            f.seek(0)');
      lines.push('            dialect = csv.Sniffer().sniff(sample, delimiters=",;\\t|") if sample else csv.excel');
      lines.push('            reader = csv.DictReader(f, dialect=dialect)');
      lines.push('            for row in reader:');
      lines.push('                k = normalize_key(row.get(join_key))');
      lines.push('                if k is not None and k not in lookup:');
      lines.push('                    lookup[k] = tuple(coerce_value(row.get(src), ttype) for src, _, ttype in column_mapping)');
      lines.push('        return lookup');
      lines.push('    if ext in (".xlsx", ".xls"):');
      lines.push('        # ArcGIS Pro ships with openpyxl/pandas or TableToTable conversion');
      lines.push('        import pandas as pd');
      lines.push('        df = pd.read_excel(source_table)');
      lines.push('        for _, row in df.iterrows():');
      lines.push('            k = normalize_key(row.get(join_key))');
      lines.push('            if k is not None and k not in lookup:');
      lines.push('                lookup[k] = tuple(coerce_value(None if pd.isna(row.get(src)) else row.get(src), ttype) for src, _, ttype in column_mapping)');
      lines.push('        return lookup');
    }
    lines.push('    src_fields = [join_key] + [src for src, _, _ in column_mapping]');
    lines.push('    with arcpy.da.SearchCursor(source_table, src_fields) as cursor:');
    lines.push('        for row in cursor:');
    lines.push('            k = normalize_key(row[0])');
    lines.push('            if k is not None and k not in lookup:');
    lines.push('                lookup[k] = tuple(coerce_value(row[idx + 1], column_mapping[idx][2]) for idx in range(len(column_mapping)))');
    lines.push('    return lookup');
    lines.push('');
  }

  lines.push('def main():');
  lines.push('    if not arcpy.Exists(TARGET_TABLE):');
  lines.push('        raise FileNotFoundError(f"Target table not found: {TARGET_TABLE}")');
  lines.push('');
  lines.push('    # Step 1: Create any missing fields in target table');
  lines.push('    ensure_target_fields(TARGET_TABLE, FIELDS_TO_ADD)');
  lines.push('');

  if (config.arcpyMode === 'add_fields_only') {
    lines.push('    log("Schema update completed successfully.")');
  } else if (config.arcpyMode === 'join_field') {
    lines.push('    # Step 2: Populate newly added fields using JoinField / UpdateCursor');
    lines.push('    if not arcpy.Exists(SOURCE_TABLE):');
    lines.push('        raise FileNotFoundError(f"Source table not found: {SOURCE_TABLE}")');
    lines.push('    source_field_names = [' + sanitizedCols.map((c) => pyString(c.sourceName)).join(', ') + ']');
    lines.push('    log(f"Running arcpy.management.JoinField on {TARGET_JOIN_KEY} = {SOURCE_JOIN_KEY}...")');
    lines.push('    arcpy.management.JoinField(');
    lines.push('        in_data=TARGET_TABLE,');
    lines.push('        in_field=TARGET_JOIN_KEY,');
    lines.push('        join_table=SOURCE_TABLE,');
    lines.push('        join_field=SOURCE_JOIN_KEY,');
    lines.push('        fields=source_field_names');
    lines.push('    )');
    lines.push('    log("JoinField enrichment completed successfully.")');
  } else {
    // add_and_update_cursor or standalone_embedded
    if (config.arcpyMode === 'add_and_update_cursor') {
      lines.push('    # Step 2: Load source attribute lookup dictionary');
      lines.push('    lookup = load_source_lookup(SOURCE_TABLE, SOURCE_JOIN_KEY, COLUMN_MAPPING)');
    } else {
      lines.push('    # Step 2: Use embedded source lookup dictionary');
      lines.push('    lookup = EMBEDDED_LOOKUP');
    }
    lines.push('    log(f"Loaded {len(lookup)} unique source key(s) for enrichment.")');
    lines.push('');
    lines.push('    # Step 3: Update target table rows via arcpy.da.UpdateCursor');
    lines.push('    target_fields = [TARGET_JOIN_KEY] + [tgt for _, tgt, _ in COLUMN_MAPPING]');
    lines.push('    updated_rows = 0');
    lines.push('    unmatched_rows = 0');
    lines.push('');

    const indent = config.arcpyUseEditSession ? '        ' : '    ';
    if (config.arcpyUseEditSession) {
      lines.push('    workspace = os.path.dirname(TARGET_TABLE)');
      lines.push('    # Handle Feature Dataset nesting inside File/Enterprise GDB');
      lines.push('    if not workspace.lower().endswith((".gdb", ".sde")) and os.path.dirname(workspace).lower().endswith((".gdb", ".sde")):');
      lines.push('        workspace = os.path.dirname(workspace)');
      lines.push('    edit = arcpy.da.Editor(workspace)');
      lines.push('    edit.startEditing(False, True)');
      lines.push('    edit.startOperation()');
      lines.push('    try:');
    }

    lines.push(`${indent}with arcpy.da.UpdateCursor(TARGET_TABLE, target_fields) as cursor:`);
    lines.push(`${indent}    for row in cursor:`);
    lines.push(`${indent}        k = normalize_key(row[0])`);
    lines.push(`${indent}        src_vals = lookup.get(k) if k is not None else None`);
    lines.push(`${indent}        if src_vals is None:`);
    lines.push(`${indent}            unmatched_rows += 1`);
    lines.push(`${indent}            continue`);
    lines.push(`${indent}        changed = False`);
    lines.push(`${indent}        for idx, new_val in enumerate(src_vals):`);
    lines.push(`${indent}            if FILL_NULL_ONLY and row[idx + 1] not in (None, ""):`);
    lines.push(`${indent}                continue`);
    lines.push(`${indent}            row[idx + 1] = new_val`);
    lines.push(`${indent}            changed = True`);
    lines.push(`${indent}        if changed:`);
    lines.push(`${indent}            cursor.updateRow(row)`);
    lines.push(`${indent}            updated_rows += 1`);

    if (config.arcpyUseEditSession) {
      lines.push('        edit.stopOperation()');
      lines.push('        edit.stopEditing(True)');
      lines.push('    except Exception:');
      lines.push('        edit.stopOperation()');
      lines.push('        edit.stopEditing(False)');
      lines.push('        raise');
    }

    lines.push('');
    lines.push('    log(f"Enrichment finished: {updated_rows} row(s) updated, {unmatched_rows} unmatched.")');
  }

  lines.push('');
  lines.push('if __name__ == "__main__":');
  lines.push('    main()');

  return { code: lines.join('\n'), warnings };
}

/**
 * Main entrypoint: generates an ArcPy (.py) or SQL (.sql) row-insertion script.
 */
export function generateEnrichmentScript(config: EnrichmentScriptConfig): GeneratedScriptResult {
  const appendOnly = Boolean(config.appendOnly);
  const selectedCols = config.columns.filter((c) => c.selected);
  const knownSet = new Set((config.knownTargetFields || []).map((f) => f.trim().toLowerCase()).filter(Boolean));
  const mappedCount = appendOnly
    ? selectedCols.filter((column) =>
        column.targetName.trim() && (!config.targetFieldsKnown || knownSet.size === 0 || knownSet.has(column.targetName.trim().toLowerCase()))
      ).length
    : selectedCols.filter((column) => column.existsInTarget).length;

  const cleanTarget = sanitizeSqlName(config.targetTableName || 'target_table').toLowerCase();
  const cleanSource = sanitizeSqlName(config.sourceDataset.name || 'source').toLowerCase();
  const actionPrefix = appendOnly ? 'append' : 'insert';

  if (config.engine === 'arcpy') {
    const { code, warnings } = buildRowInsertArcpyScript(config);
    return {
      code,
      fileExtension: 'py',
      suggestedFileName: `${actionPrefix}_${cleanTarget}_from_${cleanSource}_arcpy.py`,
      selectedColumnsCount: mappedCount,
      newColumnsCount: 0,
      existingColumnsCount: mappedCount,
      lineCount: code.split('\n').length,
      warnings,
    };
  }

  const { code, warnings } = buildRowInsertSqlScript(config);
  return {
    code,
    fileExtension: 'sql',
    suggestedFileName: `${actionPrefix}_${cleanTarget}_from_${cleanSource}_${config.sqlDialect}.sql`,
    selectedColumnsCount: mappedCount,
    newColumnsCount: 0,
    existingColumnsCount: mappedCount,
    lineCount: code.split('\n').length,
    warnings,
  };
}
