/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { SpatialDataset, DefinedRelationship } from '../types/gis';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';

export interface PostgresColumnSchema {
  name: string;
  dataType: string;
  isNullable: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  foreignKeyTarget?: {
    table: string;
    column: string;
    schema?: string;
  };
  isGeometry: boolean;
  geometryType?: string;
  srid?: number;
  comment?: string;
}

export interface PostgresRelationship {
  id: string;
  constraintName: string;
  sourceTable: string;
  sourceColumn: string;
  targetTable: string;
  targetColumn: string;
  updateRule?: string;
  deleteRule?: string;
  cardinality?: '1:1' | '1:N' | 'N:1' | 'N:M' | '0:1' | '0:N';
  sourceCardinality?: string; // e.g. "0..n" or "1..n"
  targetCardinality?: string; // e.g. "1..1" or "0..1"
  nature?: string;
  mandatory?: boolean | null;
  management?: 'sql' | 'arcgis' | 'application';
}

export interface PostgresTableSchema {
  name: string;
  schema: string;
  estimatedRows: number;
  sizeFormatted?: string;
  columns: PostgresColumnSchema[];
  primaryKeys: string[];
  foreignKeys: PostgresRelationship[];
  isSpatial: boolean;
  spatialProvider?: 'postgis' | 'arcgis';
  comment?: string;
}

export interface PostgresDatabaseSchema {
  databaseName: string;
  serverVersion?: string;
  generatedAt: string;
  host?: string;
  port?: number;
  description?: string;
  tables: PostgresTableSchema[];
  relationships: PostgresRelationship[];
  summary: {
    totalTables: number;
    totalRecords: number;
    totalColumns: number;
    totalRelationships: number;
    totalSpatialTables: number;
    dataTypesDistribution: Record<string, number>;
  };
}

export interface ArcGisSchemaImport {
  schema: PostgresDatabaseSchema;
  tableServices: Record<string, string>;
}

interface ArcGisDataset {
  datasetType?: string;
  name?: string;
  aliasName?: string;
  modelName?: string;
  oidFieldName?: string;
  fields?: { fieldArray?: Array<Record<string, unknown>> };
  datasets?: ArcGisDataset[];
  [key: string]: unknown;
}

function arcGisFieldType(field: Record<string, unknown>): {
  dataType: string;
  isGeometry: boolean;
  geometryType?: string;
} {
  const type = String(field.type || '').replace(/^esriFieldType/i, '').toLowerCase();
  const length = typeof field.length === 'number' && field.length > 0 ? field.length : 0;
  const geometry = field.geometryDef as { geometryType?: string } | undefined;
  const geometryType = geometry?.geometryType
    ?.replace(/^esriGeometry/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  const geometryNames: Record<string, string> = {
    point: 'Point',
    multipoint: 'MultiPoint',
    polyline: 'LineString',
    polygon: 'Polygon',
    multipatch: 'MultiPatch',
  };

  switch (type) {
    case 'string':
      return { dataType: length ? `character varying(${length})` : 'text', isGeometry: false };
    case 'integer':
    case 'oid':
      return { dataType: 'integer', isGeometry: false };
    case 'smallinteger':
      return { dataType: 'smallint', isGeometry: false };
    case 'biginteger':
    case 'oid64':
      return { dataType: 'bigint', isGeometry: false };
    case 'single':
      return { dataType: 'real', isGeometry: false };
    case 'double':
      return { dataType: 'double precision', isGeometry: false };
    case 'date':
      return { dataType: 'timestamp without time zone', isGeometry: false };
    case 'dateonly':
      return { dataType: 'date', isGeometry: false };
    case 'timeonly':
      return { dataType: 'time without time zone', isGeometry: false };
    case 'timestampoffset':
      return { dataType: 'timestamp with time zone', isGeometry: false };
    case 'guid':
    case 'globalid':
      return { dataType: 'uuid', isGeometry: false };
    case 'geometry': {
      const shape = geometryType ? geometryNames[geometryType.replace(/\s/g, '')] : undefined;
      return {
        dataType: `geometry(${shape || 'Geometry'}, 0)`,
        isGeometry: true,
        geometryType: shape || 'Geometry',
      };
    }
    case 'blob':
    case 'raster':
      return { dataType: 'bytea', isGeometry: false };
    case 'xml':
      return { dataType: 'xml', isGeometry: false };
    default:
      return {
        dataType: typeof field.type === 'string'
          ? field.type.replace(/^esriFieldType/i, '')
          : 'text',
        isGeometry: false,
      };
  }
}

function arcGisServiceLabel(name: string): string {
  const labels: Record<string, string> = {
    service_affaires_juridiques: 'Affaires juridiques',
    service_dph: 'Domaine Public Hydraulique (DPH)',
    service_gestion_developpement: 'Gestion et Développement des Ressources en Eau',
    service_planification: 'Planification',
    service_qualite_eau: 'Qualité de l’eau',
    service_suivi_evaluation: 'Suivi et Évaluation des Ressources en Eau',
    service_travaux_ouvrages_hydrauliques: 'STAH – Travaux et Ouvrages Hydrauliques',
    socle_transversal: 'Socle transversal',
  };
  return labels[name.toLowerCase()] || name.replace(/_/g, ' ');
}

function arcGisClassName(name: unknown): string {
  return typeof name === 'string'
    ? (name.split(/[\\/]/).pop() || name).split('.').pop() || name
    : '';
}

/**
 * Converts an ArcGIS Pro JSON schema report into the data-dictionary schema model.
 */
export function parseArcGisSchemaReport(input: unknown): ArcGisSchemaImport {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Le rapport ArcGIS doit être un objet JSON.');
  }
  const report = input as Record<string, unknown>;
  if (!Array.isArray(report.datasets)) {
    throw new Error("Le rapport ArcGIS ne contient pas de tableau 'datasets'.");
  }

  const tableEntries: Array<{ dataset: ArcGisDataset; service?: string }> = [];
  const collectTables = (datasets: unknown[], service?: string) => {
    datasets.forEach(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return;
      const dataset = item as ArcGisDataset;
      if (dataset.datasetType === 'DEFeatureDataset') {
        const groupName = arcGisClassName(dataset.name);
        collectTables(
          Array.isArray(dataset.datasets) ? dataset.datasets : [],
          groupName ? arcGisServiceLabel(groupName) : service
        );
      } else if (dataset.datasetType === 'esriDTTable' || dataset.datasetType === 'esriDTFeatureClass') {
        tableEntries.push({ dataset, service });
      }
    });
  };
  collectTables(report.datasets);

  if (!tableEntries.length) {
    throw new Error("Le rapport ArcGIS ne contient aucune table ni classe d'entités.");
  }

  const sourceNameByTable = new Map<string, PostgresTableSchema>();
  const tableServices: Record<string, string> = {};
  const tables = tableEntries.map(({ dataset, service }, index): PostgresTableSchema => {
    const qualifiedName = typeof dataset.name === 'string' ? dataset.name : `table_${index + 1}`;
    const parts = qualifiedName.split('.').filter(Boolean);
    const name = parts[parts.length - 1] || qualifiedName;
    const schema = parts.length > 1 ? parts[parts.length - 2] : 'sde';
    const rawFields = Array.isArray(dataset.fields?.fieldArray) ? dataset.fields.fieldArray : [];
    const columns: PostgresColumnSchema[] = rawFields.map((rawField, fieldIndex) => {
      const field = rawField && typeof rawField === 'object' ? rawField : {};
      const fieldName = typeof field.name === 'string' ? field.name : `field_${fieldIndex + 1}`;
      const arcType = arcGisFieldType(field);
      const isPrimaryKey = fieldName.toLowerCase() === String(dataset.oidFieldName || '').toLowerCase() &&
        !!dataset.oidFieldName;
      const defaultValue = field.defaultValue;
      return {
        name: fieldName,
        dataType: arcType.dataType,
        isNullable: field.isNullable !== false,
        defaultValue: defaultValue == null ? null : String(defaultValue),
        isPrimaryKey,
        isForeignKey: false,
        isGeometry: arcType.isGeometry,
        geometryType: arcType.geometryType,
      };
    });
    const table: PostgresTableSchema = {
      name,
      schema,
      estimatedRows: 0,
      columns,
      primaryKeys: columns.filter(column => column.isPrimaryKey).map(column => column.name),
      foreignKeys: [],
      isSpatial: columns.some(column => column.isGeometry),
      spatialProvider: columns.some(column => column.isGeometry) ? 'arcgis' : undefined,
      comment: typeof dataset.aliasName === 'string' && dataset.aliasName.trim()
        ? dataset.aliasName.trim()
        : typeof dataset.modelName === 'string' && dataset.modelName.trim()
          ? dataset.modelName.trim()
          : undefined,
    };
    const canonicalName = `${schema}.${name}`;
    for (const key of [qualifiedName, canonicalName, name]) {
      sourceNameByTable.set(key.toLowerCase(), table);
    }
    if (service) tableServices[canonicalName] = service;
    return table;
  });

  const resolveTable = (value: unknown): PostgresTableSchema | undefined => {
    const qualified = typeof value === 'string' ? value : '';
    return sourceNameByTable.get(qualified.toLowerCase()) ||
      sourceNameByTable.get(arcGisClassName(qualified).toLowerCase());
  };

  const relationships: PostgresRelationship[] = [];
  const relationDatasets: ArcGisDataset[] = [];
  const collectRelationships = (datasets: unknown[]) => {
    datasets.forEach(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return;
      const dataset = item as ArcGisDataset;
      if (dataset.datasetType === 'esriDTRelationshipClass') relationDatasets.push(dataset);
      if (Array.isArray(dataset.datasets)) collectRelationships(dataset.datasets);
    });
  };
  collectRelationships(report.datasets);

  const referencedClasses = relationDatasets.flatMap(relation => [
    ...(Array.isArray(relation.originClassNames) ? relation.originClassNames : []),
    ...(Array.isArray(relation.destinationClassNames) ? relation.destinationClassNames : []),
  ]);
  referencedClasses.forEach(referencedClass => {
    const qualifiedName = (referencedClass as Record<string, unknown>)?.name;
    if (typeof qualifiedName !== 'string' || resolveTable(qualifiedName)) return;
    const parts = qualifiedName.split('.').filter(Boolean);
    const name = parts[parts.length - 1] || qualifiedName;
    const schema = parts.length > 1 ? parts[parts.length - 2] : 'sde';
    const placeholder: PostgresTableSchema = {
      name,
      schema,
      estimatedRows: 0,
      columns: [],
      primaryKeys: [],
      foreignKeys: [],
      isSpatial: false,
      comment: "Entité référencée par une relation ArcGIS, mais absente des datasets détaillés de l'export.",
    };
    tables.push(placeholder);
    for (const key of [qualifiedName, `${schema}.${name}`, name]) {
      sourceNameByTable.set(key.toLowerCase(), placeholder);
    }
  });

  relationDatasets.forEach((relation, index) => {
    const originNames = Array.isArray(relation.originClassNames) ? relation.originClassNames : [];
    const destinationNames = Array.isArray(relation.destinationClassNames) ? relation.destinationClassNames : [];
    const keys = Array.isArray(relation.originClassKeys)
      ? relation.originClassKeys as Array<Record<string, unknown>>
      : [];
    const primaryKey = keys.find(key => String(key.keyRole || '').toLowerCase().includes('primary'));
    const foreignKey = keys.find(key => String(key.keyRole || '').toLowerCase().includes('foreign'));
    const primaryColumnName = typeof primaryKey?.objectKeyName === 'string'
      ? primaryKey.objectKeyName
      : '';
    const foreignColumnName = typeof foreignKey?.objectKeyName === 'string'
      ? foreignKey.objectKeyName
      : primaryColumnName;
    const relationName = arcGisClassName(relation.name) || `ArcGIS_Relation_${index + 1}`;
    const rawCardinality = String(relation.cardinality || '').toLowerCase();
    const cardinality: PostgresRelationship['cardinality'] =
      rawCardinality.includes('onetoone') ? '1:1' :
      rawCardinality.includes('manytomany') ? 'N:M' :
      rawCardinality.includes('onetomany') ? 'N:1' :
      rawCardinality.includes('manytoone') ? '1:N' : undefined;

    originNames.forEach(origin => {
      destinationNames.forEach(destination => {
        const parentTable = resolveTable((origin as Record<string, unknown>)?.name);
        const childTable = resolveTable((destination as Record<string, unknown>)?.name);
        if (!parentTable || !childTable) return;
        const findColumn = (table: PostgresTableSchema, columnName: string) =>
          table.columns.find(column => column.name.toLowerCase() === columnName.toLowerCase());
        const parentColumn = findColumn(parentTable, primaryColumnName);
        const childColumn = findColumn(childTable, foreignColumnName) ||
          (primaryColumnName ? findColumn(childTable, primaryColumnName) : undefined);
        const resolvedParentColumn = parentColumn?.name || primaryColumnName || foreignColumnName;
        const resolvedChildColumn = childColumn?.name || foreignColumnName || primaryColumnName;
        if (!resolvedParentColumn || !resolvedChildColumn) return;

        if (parentColumn) {
          parentColumn.isPrimaryKey = true;
          if (!parentTable.primaryKeys.includes(parentColumn.name)) {
            parentTable.primaryKeys.push(parentColumn.name);
          }
        }
        if (childColumn) {
          childColumn.isForeignKey = true;
          childColumn.foreignKeyTarget = {
            table: parentTable.name,
            column: resolvedParentColumn,
            schema: parentTable.schema,
          };
        }
        relationships.push({
          id: `arcgis_${index}_${relationships.length}`,
          constraintName: relationName,
          sourceTable: `${childTable.schema}.${childTable.name}`,
          sourceColumn: resolvedChildColumn,
          targetTable: `${parentTable.schema}.${parentTable.name}`,
          targetColumn: resolvedParentColumn,
          cardinality,
          nature: typeof relation.forwardPathLabel === 'string' ? relation.forwardPathLabel : undefined,
          mandatory: null,
          management: 'arcgis',
        });
      });
    });
  });

  const serviceByTable = new Map(
    Object.entries(tableServices).map(([key, service]) => [key.toLowerCase(), service])
  );
  const relationGraph = new Map<string, Set<string>>();
  relationships.forEach(relationship => {
    const source = relationship.sourceTable.toLowerCase();
    const target = relationship.targetTable.toLowerCase();
    if (!relationGraph.has(source)) relationGraph.set(source, new Set());
    if (!relationGraph.has(target)) relationGraph.set(target, new Set());
    relationGraph.get(source)?.add(target);
    relationGraph.get(target)?.add(source);
  });
  tables.forEach(table => {
    const key = `${table.schema}.${table.name}`.toLowerCase();
    if (serviceByTable.has(key)) return;
    let frontier = new Set(relationGraph.get(key) || []);
    const visited = new Set([key]);
    let service: string | undefined;
    while (frontier.size > 0 && !service) {
      const currentServices = new Set<string>();
      frontier.forEach(candidate => {
        visited.add(candidate);
        const candidateService = serviceByTable.get(candidate);
        if (candidateService) currentServices.add(candidateService);
      });
      if (currentServices.size === 1) service = Array.from(currentServices)[0];
      else if (currentServices.size > 1) service = 'Socle transversal';
      if (service) break;
      const next = new Set<string>();
      frontier.forEach(candidate => {
        relationGraph.get(candidate)?.forEach(neighbor => {
          if (!visited.has(neighbor)) next.add(neighbor);
        });
      });
      frontier = next;
    }
    const resolvedService = service || 'Socle transversal';
    tableServices[`${table.schema}.${table.name}`] = resolvedService;
    serviceByTable.set(key, resolvedService);
  });

  const tablesByKey = new Map(tables.map(table => [`${table.schema}.${table.name}`.toLowerCase(), table]));
  relationships.forEach(relationship => {
    const source = tablesByKey.get(relationship.sourceTable.toLowerCase());
    if (source) source.foreignKeys.push(relationship);
  });

  const totalColumns = tables.reduce((count, table) => count + table.columns.length, 0);
  const dataTypesDistribution: Record<string, number> = {};
  tables.forEach(table => table.columns.forEach(column => {
    const category = categorizeDataType(normalizeToPostgresType(column.dataType), column.name);
    dataTypesDistribution[category] = (dataTypesDistribution[category] || 0) + 1;
  }));
  const generatedAt = typeof report.dateExported === 'string' && !Number.isNaN(Date.parse(report.dateExported))
    ? report.dateExported
    : new Date().toISOString();
  const reportName = typeof report.name === 'string' ? report.name : 'ArcGIS_Geodatabase';

  return {
    schema: {
      databaseName: reportName,
      serverVersion: 'ArcGIS Pro Schema Report',
      generatedAt,
      description: 'Rapport de schéma importé depuis ArcGIS Pro.',
      tables,
      relationships,
      summary: {
        totalTables: tables.length,
        totalRecords: 0,
        totalColumns,
        totalRelationships: relationships.length,
        totalSpatialTables: tables.filter(table => table.isSpatial).length,
        dataTypesDistribution,
      },
    },
    tableServices,
  };
}

export type SchemaChangeKind = 'added' | 'removed' | 'modified';
export type SchemaChangeScope = 'table' | 'column' | 'relationship';

export interface SchemaComparisonChange {
  scope: SchemaChangeScope;
  kind: SchemaChangeKind;
  table: string;
  item: string;
  details: string[];
}

export interface SchemaComparisonResult {
  beforeName: string;
  afterName: string;
  changes: SchemaComparisonChange[];
}

function findPostgresSchemaEnvelope(value: unknown, depth = 0): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || depth > 5) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findPostgresSchemaEnvelope(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.tables) && record.tables.length > 0) return record;
  const preferredKeys = [
    'omnigeo_db_report', 'schema', 'report', 'data', 'result', 'results', 'database', 'payload',
  ];
  for (const key of preferredKeys) {
    const found = findPostgresSchemaEnvelope(record[key], depth + 1);
    if (found) return found;
  }
  for (const nested of Object.values(record)) {
    const found = findPostgresSchemaEnvelope(nested, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function comparisonString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * Parses either a PostgreSQL schema report or an ArcGIS Pro Schema Report JSON
 * into the shared schema model used by the comparison report.
 */
export function parseSchemaReportForComparison(input: unknown): PostgresDatabaseSchema {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
      if (typeof value === 'string') value = JSON.parse(value);
    } catch (error) {
      throw new Error(`JSON invalide : ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Le rapport doit être un objet JSON.');
  }

  const root = value as Record<string, unknown>;
  const hasArcGisDatasets = Array.isArray(root.datasets) &&
    root.datasets.some(item => !!item && typeof item === 'object' &&
      ['DEFeatureDataset', 'esriDTTable', 'esriDTFeatureClass', 'esriDTRelationshipClass']
        .includes(String((item as Record<string, unknown>).datasetType || '')));
  if (hasArcGisDatasets) {
    return parseArcGisSchemaReport(root).schema;
  }

  const report = findPostgresSchemaEnvelope(root);
  if (!report || !Array.isArray(report.tables) || report.tables.length === 0) {
    throw new Error("Aucun tableau 'tables' reconnu (rapport PostgreSQL ou ArcGIS Pro attendu).");
  }

  const rawTables = report.tables.filter(
    (table): table is Record<string, unknown> => !!table && typeof table === 'object' && !Array.isArray(table)
  );
  const tables: PostgresTableSchema[] = rawTables.map((rawTable, tableIndex) => {
    const rawColumns = Array.isArray(rawTable.columns) ? rawTable.columns : [];
    const columns: PostgresColumnSchema[] = rawColumns
      .filter((column): column is Record<string, unknown> => !!column && typeof column === 'object' && !Array.isArray(column))
      .map((column, columnIndex) => {
        const dataType = normalizeToPostgresType(comparisonString(column.dataType, 'text'));
        const isGeometry = Boolean(column.isGeometry) || isSpatialColumn({
          name: comparisonString(column.name, `column_${columnIndex + 1}`),
          dataType,
        });
        return {
          name: comparisonString(column.name, `column_${columnIndex + 1}`),
          dataType,
          isNullable: column.isNullable !== false,
          defaultValue: column.defaultValue == null ? null : String(column.defaultValue),
          isPrimaryKey: Boolean(column.isPrimaryKey),
          isForeignKey: Boolean(column.isForeignKey || column.foreignKeyTarget),
          foreignKeyTarget: column.foreignKeyTarget && typeof column.foreignKeyTarget === 'object'
            ? column.foreignKeyTarget as PostgresColumnSchema['foreignKeyTarget']
            : undefined,
          isGeometry,
          geometryType: comparisonString(column.geometryType) || undefined,
          srid: typeof column.srid === 'number' ? column.srid : undefined,
          comment: comparisonString(column.comment) || undefined,
        };
      });
    const isSpatial = Boolean(rawTable.isSpatial) || columns.some(column => column.isGeometry);
    const declaredProvider = rawTable.spatialProvider;
    const hasArcGisType = columns.some(column => /st_geometry|esri_geometry/i.test(column.dataType));
    const spatialProvider = declaredProvider === 'postgis' || declaredProvider === 'arcgis'
      ? declaredProvider
      : isSpatial ? (hasArcGisType ? 'arcgis' : 'postgis') : undefined;
    const primaryKeys = Array.isArray(rawTable.primaryKeys)
      ? rawTable.primaryKeys.filter((key): key is string => typeof key === 'string')
      : columns.filter(column => column.isPrimaryKey).map(column => column.name);
    return {
      name: comparisonString(rawTable.name, `table_${tableIndex + 1}`),
      schema: comparisonString(rawTable.schema, 'public'),
      estimatedRows: typeof rawTable.estimatedRows === 'number' ? rawTable.estimatedRows : 0,
      sizeFormatted: comparisonString(rawTable.sizeFormatted) || undefined,
      columns,
      primaryKeys,
      foreignKeys: [],
      isSpatial,
      spatialProvider,
      comment: comparisonString(rawTable.comment) || undefined,
    };
  });

  const globalRelationships = Array.isArray(report.relationships) ? report.relationships : [];
  const rawRelationships = globalRelationships.length
    ? globalRelationships
    : rawTables.flatMap(rawTable => {
      const sourceTable = comparisonString(rawTable.name);
      const sourceSchema = comparisonString(rawTable.schema, 'public');
      const tableRelationships = Array.isArray(rawTable.foreignKeys)
        ? rawTable.foreignKeys.filter((relationship): relationship is Record<string, unknown> =>
          !!relationship && typeof relationship === 'object' && !Array.isArray(relationship))
          .map(relationship => ({ ...relationship, sourceTable: relationship.sourceTable || sourceTable }))
        : [];
      if (tableRelationships.length) return tableRelationships;
      const rawColumns = Array.isArray(rawTable.columns) ? rawTable.columns : [];
      return rawColumns.flatMap(column => {
        if (!column || typeof column !== 'object' || Array.isArray(column)) return [];
        const rawColumn = column as Record<string, unknown>;
        const target = rawColumn.foreignKeyTarget;
        if (!target || typeof target !== 'object' || Array.isArray(target)) return [];
        const targetReference = target as Record<string, unknown>;
        const targetName = comparisonString(targetReference.table);
        const targetSchema = comparisonString(targetReference.schema);
        if (!targetName || !comparisonString(targetReference.column)) return [];
        return [{
          id: `fk_${sourceTable}_${comparisonString(rawColumn.name)}`,
          constraintName: `fk_${sourceTable}_${comparisonString(rawColumn.name)}`,
          sourceTable: `${sourceSchema}.${sourceTable}`,
          sourceColumn: comparisonString(rawColumn.name),
          targetTable: targetSchema ? `${targetSchema}.${targetName}` : targetName,
          targetColumn: comparisonString(targetReference.column),
        }];
      });
    });
  const relationships: PostgresRelationship[] = rawRelationships
    .filter((relationship): relationship is Record<string, unknown> =>
      !!relationship && typeof relationship === 'object' && !Array.isArray(relationship))
    .map((relationship, index) => ({
      id: comparisonString(relationship.id, `relationship_${index + 1}`),
      constraintName: comparisonString(relationship.constraintName, `relationship_${index + 1}`),
      sourceTable: comparisonString(relationship.sourceTable),
      sourceColumn: comparisonString(relationship.sourceColumn),
      targetTable: comparisonString(relationship.targetTable),
      targetColumn: comparisonString(relationship.targetColumn),
      cardinality: relationship.cardinality as PostgresRelationship['cardinality'],
      sourceCardinality: comparisonString(relationship.sourceCardinality) || undefined,
      targetCardinality: comparisonString(relationship.targetCardinality) || undefined,
      updateRule: comparisonString(relationship.updateRule) || undefined,
      deleteRule: comparisonString(relationship.deleteRule) || undefined,
      management: relationship.management === 'arcgis' || relationship.management === 'sql' ||
        relationship.management === 'application' ? relationship.management : undefined,
    }));

  tables.forEach(table => {
    table.foreignKeys = relationships.filter(relationship =>
      relationship.sourceTable === table.name ||
      relationship.sourceTable.toLowerCase() === `${table.schema}.${table.name}`.toLowerCase()
    );
  });
  return {
    databaseName: comparisonString(report.databaseName, 'PostgreSQL'),
    serverVersion: comparisonString(report.serverVersion) || undefined,
    generatedAt: comparisonString(report.generatedAt, new Date(0).toISOString()),
    tables,
    relationships,
    summary: computeDatabaseSummary(tables, relationships),
  };
}

function comparisonTableKey(table: PostgresTableSchema): string {
  return `${table.schema || 'public'}.${table.name}`.toLowerCase();
}

function comparisonReferenceResolver(tables: PostgresTableSchema[]): (reference: string) => string {
  const byReference = new Map<string, string | null>();
  tables.forEach(table => {
    byReference.set(comparisonTableKey(table), comparisonTableKey(table));
    const name = table.name.toLowerCase();
    byReference.set(name, byReference.has(name) ? null : comparisonTableKey(table));
  });
  return reference => {
    const normalized = reference.trim().replace(/^["']|["']$/g, '').toLowerCase();
    const exact = byReference.get(normalized);
    if (exact) return exact;
    return byReference.get(normalized.split('.').pop() || normalized) || normalized;
  };
}

export function compareSchemaReports(
  before: PostgresDatabaseSchema,
  after: PostgresDatabaseSchema,
  lang: 'fr' | 'en' = 'fr'
): SchemaComparisonResult {
  const changes: SchemaComparisonChange[] = [];
  const isFr = lang === 'fr';
  const oldTables = new Map(before.tables.map(table => [comparisonTableKey(table), table]));
  const newTables = new Map(after.tables.map(table => [comparisonTableKey(table), table]));
  const oldResolve = comparisonReferenceResolver(before.tables);
  const newResolve = comparisonReferenceResolver(after.tables);
  const tableLabel = (table: PostgresTableSchema) => `${table.schema || 'public'}.${table.name}`;
  const sortedKeys = (keys: Iterable<string>) => Array.from(keys).sort();

  sortedKeys(newTables.keys()).forEach(key => {
    const table = newTables.get(key)!;
    if (!oldTables.has(key)) {
      changes.push({
        scope: 'table',
        kind: 'added',
        table: tableLabel(table),
        item: table.name,
        details: [`${table.columns.length} ${table.columns.length === 1 ? 'champ' : 'champs'}`],
      });
    }
  });
  sortedKeys(oldTables.keys()).forEach(key => {
    const table = oldTables.get(key)!;
    if (!newTables.has(key)) {
      changes.push({
        scope: 'table',
        kind: 'removed',
        table: tableLabel(table),
        item: table.name,
        details: [`${table.columns.length} ${table.columns.length === 1 ? 'champ' : 'champs'}`],
      });
    }
  });

  sortedKeys(oldTables.keys()).filter(key => newTables.has(key)).forEach(key => {
    const oldTable = oldTables.get(key)!;
    const newTable = newTables.get(key)!;
    const oldColumns = new Map(oldTable.columns.map(column => [column.name.toLowerCase(), column]));
    const newColumns = new Map(newTable.columns.map(column => [column.name.toLowerCase(), column]));
    sortedKeys(newColumns.keys()).forEach(columnKey => {
      const column = newColumns.get(columnKey)!;
      if (!oldColumns.has(columnKey)) {
        changes.push({
          scope: 'column',
          kind: 'added',
          table: tableLabel(newTable),
          item: column.name,
          details: [column.dataType],
        });
        return;
      }
      const oldColumn = oldColumns.get(columnKey)!;
      const details: string[] = [];
      if (oldColumn.dataType !== column.dataType) details.push(`${isFr ? 'Type' : 'Type'}: ${oldColumn.dataType} → ${column.dataType}`);
      if (oldColumn.isNullable !== column.isNullable) details.push(`${isFr ? 'Nullabilité' : 'Nullability'}: ${oldColumn.isNullable ? 'NULL' : 'NOT NULL'} → ${column.isNullable ? 'NULL' : 'NOT NULL'}`);
      if (oldColumn.defaultValue !== column.defaultValue) details.push(`${isFr ? 'Valeur par défaut' : 'Default value'}: ${oldColumn.defaultValue ?? '—'} → ${column.defaultValue ?? '—'}`);
      if (oldColumn.isPrimaryKey !== column.isPrimaryKey) details.push(`${isFr ? 'Clé primaire' : 'Primary key'}: ${oldColumn.isPrimaryKey ? (isFr ? 'oui' : 'yes') : (isFr ? 'non' : 'no')} → ${column.isPrimaryKey ? (isFr ? 'oui' : 'yes') : (isFr ? 'non' : 'no')}`);
      if (oldColumn.isForeignKey !== column.isForeignKey) details.push(`${isFr ? 'Clé étrangère' : 'Foreign key'}: ${oldColumn.isForeignKey ? (isFr ? 'oui' : 'yes') : (isFr ? 'non' : 'no')} → ${column.isForeignKey ? (isFr ? 'oui' : 'yes') : (isFr ? 'non' : 'no')}`);
      const oldTarget = oldColumn.foreignKeyTarget
        ? `${oldColumn.foreignKeyTarget.schema ? `${oldColumn.foreignKeyTarget.schema}.` : ''}${oldColumn.foreignKeyTarget.table}.${oldColumn.foreignKeyTarget.column}`
        : '';
      const newTarget = column.foreignKeyTarget
        ? `${column.foreignKeyTarget.schema ? `${column.foreignKeyTarget.schema}.` : ''}${column.foreignKeyTarget.table}.${column.foreignKeyTarget.column}`
        : '';
      if (oldTarget !== newTarget) details.push(`${isFr ? 'Cible de clé étrangère' : 'Foreign key target'}: ${oldTarget || '—'} → ${newTarget || '—'}`);
      if (oldColumn.comment !== column.comment) details.push(`${isFr ? 'Description' : 'Description'}: ${oldColumn.comment || '—'} → ${column.comment || '—'}`);
      if (details.length) {
        changes.push({ scope: 'column', kind: 'modified', table: tableLabel(newTable), item: column.name, details });
      }
    });
    sortedKeys(oldColumns.keys()).forEach(columnKey => {
      const column = oldColumns.get(columnKey)!;
      if (!newColumns.has(columnKey)) {
        changes.push({
          scope: 'column',
          kind: 'removed',
          table: tableLabel(oldTable),
          item: column.name,
          details: [column.dataType],
        });
      }
    });
    if (oldTable.isSpatial !== newTable.isSpatial || oldTable.spatialProvider !== newTable.spatialProvider) {
      changes.push({
        scope: 'table',
        kind: 'modified',
        table: tableLabel(newTable),
        item: newTable.name,
        details: [`${isFr ? 'Nature spatiale' : 'Spatial type'}: ${oldTable.spatialProvider || (oldTable.isSpatial ? (isFr ? 'spatiale' : 'spatial') : (isFr ? 'tabulaire' : 'tabular'))} → ${newTable.spatialProvider || (newTable.isSpatial ? (isFr ? 'spatiale' : 'spatial') : (isFr ? 'tabulaire' : 'tabular'))}`],
      });
    }
    if (oldTable.comment !== newTable.comment) {
      changes.push({
        scope: 'table',
        kind: 'modified',
        table: tableLabel(newTable),
        item: newTable.name,
        details: [`${isFr ? 'Description' : 'Description'}: ${oldTable.comment || '—'} → ${newTable.comment || '—'}`],
      });
    }
  });

  const relationshipKey = (relationship: PostgresRelationship, resolve: (reference: string) => string) =>
    `${resolve(relationship.sourceTable)}.${relationship.sourceColumn.toLowerCase()}->` +
    `${resolve(relationship.targetTable)}.${relationship.targetColumn.toLowerCase()}|${relationship.constraintName.toLowerCase()}`;
  const oldRelationships = new Map(before.relationships.map(relationship => [relationshipKey(relationship, oldResolve), relationship]));
  const newRelationships = new Map(after.relationships.map(relationship => [relationshipKey(relationship, newResolve), relationship]));
  sortedKeys(newRelationships.keys()).forEach(key => {
    const relationship = newRelationships.get(key)!;
    const table = `${newResolve(relationship.sourceTable)} → ${newResolve(relationship.targetTable)}`;
    if (!oldRelationships.has(key)) {
      changes.push({
        scope: 'relationship',
        kind: 'added',
        table,
        item: `${relationship.sourceColumn} → ${relationship.targetColumn}`,
        details: [relationship.constraintName],
      });
      return;
    }
    const previous = oldRelationships.get(key)!;
    if (previous.cardinality !== relationship.cardinality ||
        previous.sourceCardinality !== relationship.sourceCardinality ||
        previous.targetCardinality !== relationship.targetCardinality ||
        previous.deleteRule !== relationship.deleteRule ||
        previous.updateRule !== relationship.updateRule) {
      changes.push({
        scope: 'relationship',
        kind: 'modified',
        table,
        item: `${relationship.sourceColumn} → ${relationship.targetColumn}`,
        details: [
          `${isFr ? 'Cardinalité' : 'Cardinality'}: ${previous.cardinality || '—'} → ${relationship.cardinality || '—'}`,
          `${isFr ? 'Règle de suppression' : 'Delete rule'}: ${previous.deleteRule || '—'} → ${relationship.deleteRule || '—'}`,
          `${isFr ? 'Règle de mise à jour' : 'Update rule'}: ${previous.updateRule || '—'} → ${relationship.updateRule || '—'}`,
        ],
      });
    }
  });
  sortedKeys(oldRelationships.keys()).forEach(key => {
    const relationship = oldRelationships.get(key)!;
    if (!newRelationships.has(key)) {
      changes.push({
        scope: 'relationship',
        kind: 'removed',
        table: `${oldResolve(relationship.sourceTable)} → ${oldResolve(relationship.targetTable)}`,
        item: `${relationship.sourceColumn} → ${relationship.targetColumn}`,
        details: [relationship.constraintName],
      });
    }
  });

  return {
    beforeName: before.databaseName,
    afterName: after.databaseName,
    changes,
  };
}

export function generateSchemaComparisonHtml(
  before: PostgresDatabaseSchema,
  after: PostgresDatabaseSchema,
  lang: 'fr' | 'en' = 'fr',
  labels: { before?: string; after?: string } = {}
): string {
  const isFr = lang === 'fr';
  const result = compareSchemaReports(before, after, lang);
  const names = {
    before: labels.before || before.databaseName,
    after: labels.after || after.databaseName,
  };
  const counts = {
    added: result.changes.filter(change => change.kind === 'added').length,
    removed: result.changes.filter(change => change.kind === 'removed').length,
    modified: result.changes.filter(change => change.kind === 'modified').length,
  };
  const scopeLabels: Record<SchemaChangeScope, string> = isFr
    ? { table: 'Tables', column: 'Champs', relationship: 'Relations' }
    : { table: 'Tables', column: 'Columns', relationship: 'Relationships' };
  const kindLabels: Record<SchemaChangeKind, string> = isFr
    ? { added: 'Ajout', removed: 'Suppression', modified: 'Modification' }
    : { added: 'Added', removed: 'Removed', modified: 'Modified' };
  const scopeOrder: SchemaChangeScope[] = ['table', 'column', 'relationship'];
  const sections = scopeOrder.map(scope => {
    const rows = result.changes.filter(change => change.scope === scope);
    if (!rows.length) return '';
    return `<section><h2>${scopeLabels[scope]} <span>${rows.length}</span></h2>
      <div class="table-wrap"><table><thead><tr><th>${isFr ? 'État' : 'Status'}</th><th>${isFr ? 'Table / relation' : 'Table / relation'}</th><th>${isFr ? 'Élément' : 'Item'}</th><th>${isFr ? 'Détails' : 'Details'}</th></tr></thead><tbody>
      ${rows.map(change => `<tr><td><span class="status ${change.kind}">${kindLabels[change.kind]}</span></td><td>${escapeHtml(change.table)}</td><td class="mono">${escapeHtml(change.item)}</td><td>${change.details.map(detail => escapeHtml(detail)).join('<br>')}</td></tr>`).join('')}
      </tbody></table></div></section>`;
  }).join('');
  const title = isFr ? 'Rapport de comparaison des schémas' : 'Schema comparison report';

  return `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style>
*{box-sizing:border-box}body{margin:0;padding:36px;background:#f3f6fa;color:#172033;font:14px/1.5 Arial,sans-serif}
main{max-width:1180px;margin:auto}.hero{background:#10243a;color:white;border-radius:16px;padding:28px 32px}
h1{margin:0 0 8px;font-size:26px}.subtitle{color:#c4d2e2}.versions{display:flex;gap:12px;flex-wrap:wrap;margin-top:18px}
.version{background:#ffffff16;border:1px solid #ffffff27;border-radius:8px;padding:9px 12px}.arrow{color:#83c9ff;padding:0 5px}
.summary{display:grid;grid-template-columns:repeat(3,minmax(120px,1fr));gap:12px;margin:18px 0}
.metric,section{background:white;border:1px solid #dfe6ef;border-radius:12px;padding:17px}
.metric strong{display:block;font-size:24px}.metric.added strong{color:#16834a}.metric.removed strong{color:#c93636}.metric.modified strong{color:#ae7200}
section{margin:14px 0}h2{display:flex;justify-content:space-between;align-items:center;font-size:17px;margin:0 0 13px}
h2 span{font-size:12px;background:#eef2f7;border-radius:20px;padding:3px 9px}.table-wrap{overflow:auto}
table{width:100%;border-collapse:collapse;min-width:680px}th,td{text-align:left;padding:10px;border-bottom:1px solid #e8edf3;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#596579;background:#f8fafc}
.status{display:inline-block;border-radius:5px;padding:3px 7px;font-size:11px;font-weight:bold;white-space:nowrap}
.status.added{background:#e5f7ed;color:#167544}.status.removed{background:#fdeaea;color:#ae2525}.status.modified{background:#fff3d4;color:#8b5a00}
.mono{font-family:Consolas,monospace}.empty{padding:22px;text-align:center;color:#536176;background:white;border-radius:12px}
footer{color:#778397;font-size:11px;margin:22px 2px}@media(max-width:600px){body{padding:14px}.hero{padding:22px}.summary{grid-template-columns:1fr}}
</style></head><body><main>
<header class="hero"><h1>${escapeHtml(title)}</h1><div class="subtitle">${isFr ? 'Ajouts, suppressions et modifications détectés entre deux exports JSON.' : 'Additions, removals, and modifications detected between two JSON exports.'}</div>
<div class="versions"><div class="version"><strong>${isFr ? 'Version précédente' : 'Previous version'}:</strong> ${escapeHtml(names.before)}</div><span class="arrow">→</span><div class="version"><strong>${isFr ? 'Version actuelle' : 'Current version'}:</strong> ${escapeHtml(names.after)}</div></div></header>
<div class="summary"><div class="metric added"><strong>${counts.added}</strong>${kindLabels.added}</div><div class="metric removed"><strong>${counts.removed}</strong>${kindLabels.removed}</div><div class="metric modified"><strong>${counts.modified}</strong>${kindLabels.modified}</div></div>
${result.changes.length ? sections : `<div class="empty">${isFr ? 'Aucune différence de structure détectée.' : 'No schema differences detected.'}</div>`}
<footer>${isFr ? 'Rapport généré par OmniGEO.' : 'Report generated by OmniGEO.'} ${new Date().toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}</footer>
</main></body></html>`;
}

/**
 * Normalizes any database type to official canonical PostgreSQL naming.
 * (e.g. character varying(n), integer, double precision, timestamp with time zone, boolean, geometry(Type, SRID))
 */
export function normalizeToPostgresType(rawType: string): string {
  if (!rawType) return 'text';
  const trimmed = rawType.trim();
  const lower = trimmed.toLowerCase();

  // PostGIS geometry: geometry(Type, SRID) or geography(Type, SRID)
  const geomMatch = lower.match(/(?:geometry|geography)\s*\(\s*([a-zA-Z0-9_]+)(?:\s*,\s*(\d+))?\s*\)/i);
  if (geomMatch) {
    const geomType = geomMatch[1];
    const srid = geomMatch[2] || '4326';
    return `geometry(${geomType}, ${srid})`;
  }
  if (lower === 'geometry') return 'geometry(Geometry, 4326)';
  if (lower === 'geography') return 'geography(Geometry, 4326)';

  // Character varying & char
  const varcharMatch = lower.match(/^(?:character\s+varying|varchar)\s*\(\s*(\d+)\s*\)/i);
  if (varcharMatch) {
    return `character varying(${varcharMatch[1]})`;
  }
  if (lower === 'varchar' || lower === 'character varying') {
    return 'character varying';
  }
  const charMatch = lower.match(/^(?:character|char)\s*\(\s*(\d+)\s*\)/i);
  if (charMatch) {
    return `character(${charMatch[1]})`;
  }
  if (lower === 'char' || lower === 'character') {
    return 'character(1)';
  }
  if (lower === 'string' || lower === 'text') {
    return 'text';
  }

  // Exact Numerics
  const numericMatch = lower.match(/^(?:numeric|decimal)\s*\(\s*(\d+)(?:\s*,\s*(\d+))?\s*\)/i);
  if (numericMatch) {
    const scale = numericMatch[2] !== undefined ? numericMatch[2] : '0';
    return `numeric(${numericMatch[1]}, ${scale})`;
  }
  if (lower === 'numeric' || lower === 'decimal' || lower === 'number') {
    return 'numeric';
  }
  if (lower === 'int4' || lower === 'int' || lower === 'integer') {
    return 'integer';
  }
  if (lower === 'int8' || lower === 'bigint') {
    return 'bigint';
  }
  if (lower === 'int2' || lower === 'smallint') {
    return 'smallint';
  }
  if (lower === 'serial' || lower === 'serial4') {
    return 'serial';
  }
  if (lower === 'bigserial' || lower === 'serial8') {
    return 'bigserial';
  }
  if (lower === 'smallserial' || lower === 'serial2') {
    return 'smallserial';
  }
  if (lower === 'float8' || lower === 'double precision' || lower === 'double' || lower === 'float') {
    return 'double precision';
  }
  if (lower === 'float4' || lower === 'real') {
    return 'real';
  }

  // Boolean
  if (lower === 'bool' || lower === 'boolean') {
    return 'boolean';
  }

  // Temporal
  if (lower.includes('timestamptz') || lower.includes('timestamp with time zone')) {
    return 'timestamp with time zone';
  }
  if (lower.includes('timestamp') || lower === 'datetime') {
    return 'timestamp without time zone';
  }
  if (lower === 'date') {
    return 'date';
  }
  if (lower.includes('timetz') || lower.includes('time with time zone')) {
    return 'time with time zone';
  }
  if (lower === 'time' || lower.includes('time without time zone')) {
    return 'time without time zone';
  }
  if (lower.includes('interval')) {
    return 'interval';
  }

  // Special types
  if (lower === 'jsonb') return 'jsonb';
  if (lower === 'json') return 'json';
  if (lower === 'uuid') return 'uuid';
  if (lower === 'bytea' || lower === 'blob' || lower === 'binary') return 'bytea';
  if (lower === 'cidr' || lower === 'inet' || lower === 'macaddr') return lower;

  return trimmed;
}

/**
 * Production-ready PostgreSQL metadata extractor query.
 * Can be run directly in pgAdmin 4 or psql to produce a full JSON document.
 * Formats data types into strict canonical PostgreSQL naming.
 */
export const POSTGRES_EXTRACTOR_SQL = `-- ==============================================================================
-- OmniGeo Global Database Report Extractor Query
-- Execute this query in pgAdmin 4 (Query Tool) or psql.
-- It returns a single JSON document containing all tables, columns, canonical PostgreSQL types, 
-- constraints, foreign-key relationships, and row estimates.
-- ==============================================================================

WITH tables_metadata AS (
  SELECT 
    t.table_schema,
    t.table_name,
    COALESCE(c.reltuples::bigint, 0) AS estimated_rows,
    pg_size_pretty(pg_total_relation_size(quote_ident(t.table_schema) || '.' || quote_ident(t.table_name))) AS size_pretty,
    obj_description(c.oid, 'pg_class') AS table_comment
  FROM information_schema.tables t
  JOIN pg_class c ON c.relname = t.table_name
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.table_schema
  WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
    AND t.table_type = 'BASE TABLE'
),
fk_constraints AS (
  SELECT DISTINCT
    tc.constraint_name,
    tc.table_schema AS source_schema,
    tc.table_name AS source_table,
    kcu.column_name AS source_column,
    ccu.table_schema AS target_schema,
    ccu.table_name AS target_table,
    ccu.column_name AS target_column,
    rc.update_rule,
    rc.delete_rule,
    (col.is_nullable = 'YES') AS source_nullable,
    EXISTS (
      SELECT 1
      FROM information_schema.table_constraints utc
      JOIN information_schema.key_column_usage ukcu
        ON utc.constraint_name = ukcu.constraint_name
        AND utc.table_schema = ukcu.table_schema
      WHERE utc.constraint_type IN ('UNIQUE', 'PRIMARY KEY')
        AND utc.table_schema = tc.table_schema
        AND utc.table_name = tc.table_name
        AND ukcu.column_name = kcu.column_name
    ) AS source_is_unique
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name
    AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage ccu
    ON ccu.constraint_name = tc.constraint_name
    AND ccu.table_schema = tc.table_schema
  JOIN information_schema.referential_constraints rc
    ON tc.constraint_name = rc.constraint_name
  JOIN information_schema.columns col
    ON col.table_schema = tc.table_schema
    AND col.table_name = tc.table_name
    AND col.column_name = kcu.column_name
  WHERE tc.constraint_type = 'FOREIGN KEY'
),
columns_metadata AS (
  SELECT 
    c.table_schema,
    c.table_name,
    c.column_name,
    c.ordinal_position,
    c.data_type,
    c.udt_name,
    CASE 
      WHEN c.udt_name = 'geometry' THEN 'geometry(Geometry, 4326)'
      WHEN c.udt_name = 'st_geometry' THEN 'sde.st_geometry'
      WHEN c.character_maximum_length IS NOT NULL AND c.data_type = 'character varying' THEN 'character varying(' || c.character_maximum_length || ')'
      WHEN c.character_maximum_length IS NOT NULL AND c.data_type = 'character' THEN 'character(' || c.character_maximum_length || ')'
      WHEN c.numeric_precision IS NOT NULL AND c.data_type = 'numeric' THEN 'numeric(' || c.numeric_precision || ',' || COALESCE(c.numeric_scale, 0) || ')'
      ELSE c.data_type
    END AS formatted_type,
    (c.is_nullable = 'YES') AS is_nullable,
    c.column_default,
    EXISTS (
      SELECT 1 FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
      WHERE tc.constraint_type = 'PRIMARY KEY' 
        AND tc.table_schema = c.table_schema 
        AND tc.table_name = c.table_name 
        AND kcu.column_name = c.column_name
    ) AS is_primary_key,
    fk.target_table AS fk_target_table,
    fk.target_column AS fk_target_column,
    fk.target_schema AS fk_target_schema,
    (
      c.udt_name IN ('geometry', 'geography', 'st_geometry')
      OR (c.data_type = 'USER-DEFINED' AND LOWER(c.udt_name) IN ('geometry', 'geography', 'st_geometry', 'esri_geometry'))
      OR LOWER(c.column_name) IN ('shape', 'geometry', 'geom', 'the_geom', 'wkb_geometry', 'sde_shape')
    ) AS is_geometry,
    col_description(pa.attrelid, pa.attnum) AS column_comment
  FROM information_schema.columns c
  JOIN pg_class pc ON pc.relname = c.table_name
  JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
  LEFT JOIN pg_attribute pa ON pa.attrelid = pc.oid AND pa.attname = c.column_name
  LEFT JOIN fk_constraints fk 
    ON fk.source_schema = c.table_schema 
    AND fk.source_table = c.table_name 
    AND fk.source_column = c.column_name
  WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
)
SELECT json_build_object(
  'databaseName', current_database(),
  'serverVersion', version(),
  'generatedAt', to_char(NOW(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'tables', (
    SELECT json_agg(
      json_build_object(
        'name', tm.table_name,
        'schema', tm.table_schema,
        'estimatedRows', GREATEST(tm.estimated_rows, 0),
        'sizeFormatted', tm.size_pretty,
        'comment', tm.table_comment,
        'columns', (
          SELECT json_agg(
            json_build_object(
              'name', cm.column_name,
              'dataType', cm.formatted_type,
              'isNullable', cm.is_nullable,
              'defaultValue', cm.column_default,
              'isPrimaryKey', cm.is_primary_key,
              'isForeignKey', (cm.fk_target_table IS NOT NULL),
              'foreignKeyTarget', CASE 
                WHEN cm.fk_target_table IS NOT NULL THEN json_build_object(
                  'table', cm.fk_target_table,
                  'column', cm.fk_target_column,
                  'schema', cm.fk_target_schema
                )
                ELSE NULL 
              END,
              'isGeometry', cm.is_geometry,
              'comment', cm.column_comment
            ) ORDER BY cm.ordinal_position
          )
          FROM columns_metadata cm
          WHERE cm.table_schema = tm.table_schema AND cm.table_name = tm.table_name
        )
      ) ORDER BY tm.table_name
    )
    FROM tables_metadata tm
  ),
  'relationships', (
    SELECT json_agg(
      json_build_object(
        'id', 'rel_' || fk.constraint_name || '_' || fk.source_table || '_' || fk.source_column || '_' || fk.target_table,
        'constraintName', fk.constraint_name,
        'management', 'sql',
        'sourceTable', fk.source_table,
        'sourceColumn', fk.source_column,
        'targetTable', fk.target_table,
        'targetColumn', fk.target_column,
        'updateRule', fk.update_rule,
        'deleteRule', fk.delete_rule,
        'cardinality', CASE WHEN fk.source_is_unique THEN '1:1' ELSE '1:N' END,
        'mandatory', NOT fk.source_nullable,
        'sourceCardinality', CASE
          WHEN fk.source_is_unique AND fk.source_nullable THEN '0..1'
          WHEN fk.source_is_unique THEN '1..1'
          WHEN fk.source_nullable THEN '0..n'
          ELSE '1..n'
        END,
        'targetCardinality', CASE WHEN fk.source_nullable THEN '0..1' ELSE '1..1' END
      )
    )
    FROM fk_constraints fk
  )
) AS omnigeo_db_report;`;

/**
 * Lightweight automated Python script to fetch metadata directly via psycopg2.
 */
export function generatePythonReportScript(connStr = 'postgresql://postgres:password@localhost:5432/gisdb'): string {
  return `# ==============================================================================
# OmniGeo PostgreSQL Database Inspector & Report Generator
# Run: pip install psycopg2-binary
# Usage: python omnigeo_db_report.py "${connStr}"
# ==============================================================================

import sys
import json
import psycopg2
from psycopg2.extras import RealDictCursor

connection_url = sys.argv[1] if len(sys.argv) > 1 else "${connStr}"

print(f"[*] Connecting to PostgreSQL: {connection_url}")

EXTRACTOR_QUERY = """${POSTGRES_EXTRACTOR_SQL.replace(/`/g, '\\`')}"""

try:
    conn = psycopg2.connect(connection_url)
    cur = conn.cursor(cursor_factory=RealDictCursor)
    cur.execute(EXTRACTOR_QUERY)
    result = cur.fetchone()
    report_json = result['omnigeo_db_report']
    
    out_filename = f"{report_json.get('databaseName', 'database')}_schema_report.json"
    with open(out_filename, 'w', encoding='utf-8') as f:
        json.dump(report_json, f, indent=2, ensure_ascii=False)
        
    print(f"[OK] Successfully generated report data: {out_filename}")
    print(f"[OK] You can paste or drag this JSON into OmniGeo to view and download both Data Dictionary and MPD HTML reports!")
    cur.close()
    conn.close()
except Exception as e:
    print(f"[!] Error inspecting PostgreSQL database: {e}")
    sys.exit(1)
`;
}

/**
 * Detects whether a column represents a spatial geometry field:
 * 1) PostGIS / SQL-MM spatial types (geometry, geography, st_geometry, point, polygon, linestring...)
 * 2) ArcGIS / SDE / non-PostGIS fallback by field name ("geometry", "shape", "geom", "the_geom", "wkb_geometry")
 *    while excluding measurement/metadata fields like shape_length, shape_area, geometry_type.
 */
const SPATIAL_MEASUREMENT_OR_META_REGEX =
  /^(shape_(len|length|area|stlength|starea|perimeter)|st_(area|length)|geom(etry)?_(type|len|length|area|valid|srid|wkt|text|json|hash)|shape_(type|valid|srid))$/i;

export function isPostgisType(typeStr: string): boolean {
  const lower = (typeStr || '').toLowerCase();
  return (
    (lower.includes('geometry') && !lower.includes('st_geometry') && !lower.includes('esri_geometry')) ||
    lower.includes('geography') ||
    /\b(point|linestring|polygon|multipoint|multilinestring|multipolygon|geometrycollection)\b/i.test(lower)
  );
}

export function isArcgisSpatialColumn(col: { name?: string; dataType?: string }): boolean {
  const lowerType = (col.dataType || '').toLowerCase();
  if (lowerType.includes('st_geometry') || lowerType.includes('esri_geometry') || lowerType.includes('sde.')) {
    return true;
  }
  const colName = (col.name || '').trim().toLowerCase();
  if (!colName || SPATIAL_MEASUREMENT_OR_META_REGEX.test(colName)) {
    return false;
  }
  // Exact common spatial column names (ArcGIS SDE uses "shape", others use "geometry", "geom", "the_geom", "wkb_geometry")
  if (/^(shape|geometry|geom|the_geom|wkb_geometry|sde_shape|esri_shape|geom_wkb|shape_geom)$/.test(colName)) {
    return true;
  }
  // Prefixed/suffixed geometry or shape columns (excluding numeric/metric fields like shape_area / geom_len)
  if (/(^|_)(shape|geometry)$/.test(colName) && !/(area|len|length|perim|type|srid|valid|count|id|code|name|label)$/.test(colName)) {
    return true;
  }
  return false;
}

export function isSpatialColumn(col: {
  name?: string;
  dataType?: string;
  isGeometry?: boolean;
  geometryType?: string;
}): boolean {
  if (col.isGeometry) return true;
  if (isPostgisType(col.dataType || '')) return true;
  if (isArcgisSpatialColumn(col)) return true;
  return false;
}

export function detectSpatialProvider(table: PostgresTableSchema): 'postgis' | 'arcgis' | null {
  if (table.spatialProvider) return table.spatialProvider;
  const cols = table.columns || [];
  const hasArcGisStorageType = cols.some(c => {
    const type = (c.dataType || '').toLowerCase();
    return type.includes('st_geometry') || type.includes('esri_geometry') || type.startsWith('sde.');
  });
  if (hasArcGisStorageType) return 'arcgis';
  if (cols.some(c => isPostgisType(c.dataType || ''))) {
    return 'postgis';
  }
  return null;
}

export function isTableSpatial(table: PostgresTableSchema): boolean {
  return table.isSpatial || detectSpatialProvider(table) !== null;
}

/**
 * Builds schema metadata summary from tables and relationships.
 */
export function computeDatabaseSummary(
  tables: PostgresTableSchema[],
  relationships: PostgresRelationship[]
): PostgresDatabaseSchema['summary'] {
  let totalRecords = 0;
  let totalColumns = 0;
  let totalSpatialTables = 0;
  const dataTypesDistribution: Record<string, number> = {};

  for (const t of (tables || [])) {
    totalRecords += t.estimatedRows || 0;
    if (isTableSpatial(t)) totalSpatialTables++;
    for (const c of (t.columns || [])) {
      totalColumns++;
      const typeCategory = isSpatialColumn(c) ? 'Spatial (GIS)' : categorizeDataType(c.dataType || 'text');
      dataTypesDistribution[typeCategory] = (dataTypesDistribution[typeCategory] || 0) + 1;
    }
  }

  return {
    totalTables: (tables || []).length,
    totalRecords,
    totalColumns,
    totalRelationships: (relationships || []).length,
    totalSpatialTables,
    dataTypesDistribution,
  };
}

export function categorizeDataType(typeStr: string, colName?: string): string {
  const lower = (typeStr || '').toLowerCase();
  if (
    lower.includes('geom') ||
    lower.includes('geog') ||
    lower.includes('st_geometry') ||
    lower.includes('esri_geometry') ||
    lower.includes('point') ||
    lower.includes('polygon') ||
    lower.includes('linestring') ||
    (colName ? isArcgisSpatialColumn({ name: colName, dataType: typeStr }) : false)
  ) {
    return 'Spatial (GIS)';
  }
  if (lower.includes('int') || lower.includes('serial') || lower.includes('numeric') || lower.includes('decimal') || lower.includes('float') || lower.includes('double') || lower.includes('real')) {
    return 'Numeric';
  }
  if (lower.includes('char') || lower.includes('text') || lower.includes('varchar')) {
    return 'Text / String';
  }
  if (lower.includes('time') || lower.includes('date') || lower.includes('interval')) {
    return 'Temporal (Date/Time)';
  }
  if (lower.includes('bool')) {
    return 'Boolean';
  }
  if (lower.includes('json') || lower.includes('uuid') || lower.includes('bytea')) {
    return 'Special (JSON/UUID)';
  }
  return 'Other';
}

/**
 * Parses raw DDL / SQL text into a structured PostgresDatabaseSchema,
 * normalizing all data types into strict canonical PostgreSQL naming.
 */
export function parsePostgresDDL(sqlContent: string, dbName = 'imported_postgres_db'): PostgresDatabaseSchema {
  const tables: PostgresTableSchema[] = [];
  const relationships: PostgresRelationship[] = [];

  const createTableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:["`]?([a-zA-Z0-9_]+)["`]?\.)?["`]?([a-zA-Z0-9_]+)["`]?\s*\(([\s\S]*?)\);/gi;

  let match: RegExpExecArray | null;

  while ((match = createTableRegex.exec(sqlContent)) !== null) {
    const schema = match[1] || 'public';
    const tableName = match[2];
    const body = match[3];

    const columns: PostgresColumnSchema[] = [];
    const primaryKeys: string[] = [];
    let isSpatial = false;

    const lines = splitSqlColumns(body);

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      // Match PRIMARY KEY constraint
      const pkMatch = line.match(/(?:CONSTRAINT\s+["`]?([a-zA-Z0-9_]+)["`]?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i);
      if (pkMatch) {
        const pkCols = pkMatch[2].split(',').map(s => s.trim().replace(/["`]/g, ''));
        primaryKeys.push(...pkCols);
        continue;
      }

      // Match FOREIGN KEY constraint
      const fkMatch = line.match(/(?:CONSTRAINT\s+["`]?([a-zA-Z0-9_]+)["`]?\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+(?:["`]?([a-zA-Z0-9_]+)["`]?\.)?["`]?([a-zA-Z0-9_]+)["`]?\s*\(([^)]+)\)/i);
      if (fkMatch) {
        const constraintName = fkMatch[1] || `fk_${tableName}_${fkMatch[2].replace(/[^a-zA-Z0-9_]/g, '_')}`;
        const sourceCol = fkMatch[2].trim().replace(/["`]/g, '');
        const targetTable = fkMatch[4].trim();
        const targetCol = fkMatch[5].trim().replace(/["`]/g, '');

        relationships.push({
          id: `rel_${tableName}_${sourceCol}`,
          constraintName,
          sourceTable: tableName,
          sourceColumn: sourceCol,
          targetTable,
          targetColumn: targetCol,
          cardinality: '1:N',
          sourceCardinality: '0..n',
          targetCardinality: '1..1',
          management: 'sql',
        });
        continue;
      }

      // Match column definition
      const colMatch = line.match(/^["`]?([a-zA-Z0-9_]+)["`]?\s+([a-zA-Z0-9_]+(?:\s*\([^)]+\))?)([\s\S]*)$/i);
      if (colMatch) {
        const colName = colMatch[1];
        const rawColType = colMatch[2];
        const colType = normalizeToPostgresType(rawColType);
        const modifiers = colMatch[3] || '';

        const isNullable = !/NOT\s+NULL/i.test(modifiers);
        const isInlinePk = /PRIMARY\s+KEY/i.test(modifiers);
        if (isInlinePk && !primaryKeys.includes(colName)) {
          primaryKeys.push(colName);
        }

        const defaultMatch = modifiers.match(/DEFAULT\s+([^,;]+)/i);
        const defaultValue = defaultMatch ? defaultMatch[1].trim() : null;

        const inlineFkMatch = modifiers.match(/REFERENCES\s+(?:["`]?([a-zA-Z0-9_]+)["`]?\.)?["`]?([a-zA-Z0-9_]+)["`]?\s*(?:\(([^)]+)\))?/i);
        let fkTarget: PostgresColumnSchema['foreignKeyTarget'] = undefined;
        let isForeignKey = false;

        if (inlineFkMatch) {
          isForeignKey = true;
          const targetTable = inlineFkMatch[2];
          const targetCol = inlineFkMatch[3] ? inlineFkMatch[3].trim().replace(/["`]/g, '') : 'id';
          fkTarget = { table: targetTable, column: targetCol };
          relationships.push({
            id: `rel_${tableName}_${colName}`,
            constraintName: `fk_${tableName}_${colName}`,
            sourceTable: tableName,
            sourceColumn: colName,
            targetTable,
            targetColumn: targetCol,
            cardinality: '1:N',
            sourceCardinality: '0..n',
            targetCardinality: '1..1',
            management: 'sql',
          });
        }

        const isGeom = isSpatialColumn({ name: colName, dataType: rawColType }) || isSpatialColumn({ name: colName, dataType: colType });
        if (isGeom) isSpatial = true;

        columns.push({
          name: colName,
          dataType: colType,
          isNullable,
          defaultValue,
          isPrimaryKey: isInlinePk || primaryKeys.includes(colName),
          isForeignKey,
          foreignKeyTarget: fkTarget,
          isGeometry: isGeom,
        });
      }
    }

    for (const c of columns) {
      if (primaryKeys.includes(c.name)) {
        c.isPrimaryKey = true;
      }
    }

    const rowEstMatch = sqlContent.match(new RegExp(`--\\s*rows\\s*:\\s*(\\d+)`, 'i'));
    const estimatedRows = rowEstMatch ? parseInt(rowEstMatch[1], 10) : Math.floor(Math.random() * 2500) + 120;

    tables.push({
      name: tableName,
      schema,
      estimatedRows,
      sizeFormatted: `${(estimatedRows * 0.15 + 16).toFixed(1)} kB`,
      columns,
      primaryKeys,
      foreignKeys: relationships.filter(r => r.sourceTable === tableName),
      isSpatial,
      spatialProvider: isSpatial
        ? columns.some(column => /st_geometry|esri_geometry/i.test(column.dataType)) ? 'arcgis' : 'postgis'
        : undefined,
    });
  }

  // Standalone ALTER TABLE ADD CONSTRAINT FOREIGN KEY
  const alterFkRegex = /ALTER\s+TABLE\s+(?:ONLY\s+)?(?:["`]?([a-zA-Z0-9_]+)["`]?\.)?["`]?([a-zA-Z0-9_]+)["`]?\s+ADD\s+CONSTRAINT\s+["`]?([a-zA-Z0-9_]+)["`]?\s+FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+(?:["`]?([a-zA-Z0-9_]+)["`]?\.)?["`]?([a-zA-Z0-9_]+)["`]?\s*\(([^)]+)\)/gi;

  let alterMatch: RegExpExecArray | null;
  while ((alterMatch = alterFkRegex.exec(sqlContent)) !== null) {
    const sourceTable = alterMatch[2];
    const constraintName = alterMatch[3];
    const sourceCol = alterMatch[4].trim().replace(/["`]/g, '');
    const targetTable = alterMatch[6];
    const targetCol = alterMatch[7].trim().replace(/["`]/g, '');

    const relId = `rel_${sourceTable}_${sourceCol}`;
    if (!relationships.some(r => r.id === relId)) {
      const rel: PostgresRelationship = {
        id: relId,
        constraintName,
        sourceTable,
        sourceColumn: sourceCol,
        targetTable,
        targetColumn: targetCol,
        cardinality: '1:N',
        sourceCardinality: '0..n',
        targetCardinality: '1..1',
        management: 'sql',
      };
      relationships.push(rel);

      const tbl = tables.find(t => t.name === sourceTable);
      if (tbl) {
        tbl.foreignKeys.push(rel);
        const col = tbl.columns.find(c => c.name === sourceCol);
        if (col) {
          col.isForeignKey = true;
          col.foreignKeyTarget = { table: targetTable, column: targetCol };
        }
      }
    }
  }

  const summary = computeDatabaseSummary(tables, relationships);

  return {
    databaseName: dbName,
    serverVersion: 'PostgreSQL 16.2 on x86_64 (PostGIS 3.4.2)',
    generatedAt: new Date().toISOString(),
    tables,
    relationships,
    summary,
  };
}

function splitSqlColumns(body: string): string[] {
  const result: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char === '(') depth++;
    else if (char === ')') depth--;

    if (char === ',' && depth === 0) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) {
    result.push(current.trim());
  }
  return result;
}

/**
 * Builds a PostgresDatabaseSchema from active workspace datasets.
 * Automatically enforces canonical PostgreSQL types.
 */
export function buildSchemaFromDatasets(
  datasets: SpatialDataset[],
  dbName = 'omnigeo_spatial_db',
  definedRelationships: DefinedRelationship[] = []
): PostgresDatabaseSchema {
  const tables: PostgresTableSchema[] = [];
  const relationships: PostgresRelationship[] = [];
  const datasetToTableName = new Map<string, string>();

  for (const ds of datasets) {
    const tableName = ds.name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    datasetToTableName.set(ds.id, tableName);
    const columns: PostgresColumnSchema[] = [];
    const declaredPk = ds.primaryKeyColumn
      ? ds.primaryKeyColumn.toLowerCase().replace(/[^a-z0-9_]/g, '_')
      : null;

    const hasExplicitPkInFields =
      !!declaredPk &&
      ds.fields.some((f) => f.name.toLowerCase().replace(/[^a-z0-9_]/g, '_') === declaredPk);

    // Primary key column (either declared existing field or synthetic bigserial id)
    if (!hasExplicitPkInFields) {
      columns.push({
        name: declaredPk || 'id',
        dataType: 'bigserial',
        isNullable: false,
        defaultValue: "nextval('id_seq')",
        isPrimaryKey: true,
        isForeignKey: false,
        isGeometry: false,
      });
    }

    // Geometry column (omit for non-spatial attribute tables unless a shape/geometry column exists)
    const hasNativeGeom = !ds.isNonSpatial && ds.geometryType !== 'Unknown';
    let isSpatial = hasNativeGeom;
    if (hasNativeGeom) {
      const srid = ds.detectedCRS?.code.replace(/^EPSG:/i, '') || '4326';
      const geomType = ds.geometryType === 'Polygon' ? 'MultiPolygon' : ds.geometryType || 'Geometry';
      columns.push({
        name: 'geom',
        dataType: `geometry(${geomType}, ${srid})`,
        isNullable: true,
        defaultValue: null,
        isPrimaryKey: false,
        isForeignKey: false,
        isGeometry: true,
        geometryType: geomType,
        srid: parseInt(srid, 10),
      });
    }

    // Attribute columns with strict canonical types
    for (const f of ds.fields) {
      const colSlug = f.name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
      let pgType = 'character varying(255)';
      if (f.type === 'number') {
        pgType = colSlug === 'id' || colSlug.endsWith('_id') || colSlug.startsWith('id_') || colSlug === 'objectid'
          ? 'integer'
          : 'double precision';
      } else if (f.type === 'boolean') {
        pgType = 'boolean';
      } else if (f.type === 'date') {
        pgType = 'timestamp with time zone';
      }

      const isPk = !!declaredPk && colSlug === declaredPk;
      const isFkCandidate = !isPk && colSlug.endsWith('_id') && datasets.some((other) => {
        const otherName = other.name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
        return colSlug.startsWith(otherName) || otherName.includes(colSlug.replace(/_id$/, ''));
      });
      const colIsGeom = isSpatialColumn({ name: f.name, dataType: pgType });
      if (colIsGeom) {
        isSpatial = true;
      }

      columns.push({
        name: colSlug,
        dataType: pgType,
        isNullable: !isPk,
        defaultValue: null,
        isPrimaryKey: isPk,
        isForeignKey: !!isFkCandidate,
        isGeometry: colIsGeom,
      });
    }

    const pks = columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
    if (pks.length === 0 && columns.length > 0) {
      columns[0].isPrimaryKey = true;
      columns[0].isNullable = false;
      pks.push(columns[0].name);
    }

    tables.push({
      name: tableName,
      schema: ds.schemaName || 'public',
      estimatedRows: ds.featureCount,
      sizeFormatted: `${(ds.sizeBytes / 1024).toFixed(1)} kB`,
      columns,
      primaryKeys: pks,
      foreignKeys: [],
      isSpatial,
      spatialProvider: isSpatial ? 'postgis' : undefined,
      comment:
        ds.tableComment ||
        (isSpatial
          ? `Couche géospatiale importée: ${ds.originalFileName} (${ds.format.toUpperCase()})`
          : `Table tabulaire importée: ${ds.originalFileName} (${ds.format.toUpperCase()})`),
    });
  }

  const seenRelKeys = new Set<string>();

  // 1. Apply explicit relationships defined via Relationship & ID Mapper or .gdb metadata
  for (const relDef of definedRelationships) {
    if (!relDef.enabled) continue;
    const targetTableName = datasetToTableName.get(relDef.parentDatasetId);
    const sourceTableName = datasetToTableName.get(relDef.childDatasetId);
    if (!targetTableName || !sourceTableName) continue;

    const sourceTable = tables.find((t) => t.name === sourceTableName);
    const targetTable = tables.find((t) => t.name === targetTableName);
    if (!sourceTable || !targetTable) continue;

    const fkColSlug = relDef.fkColumnName.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const pkColSlug = (relDef.parentPkColumn || targetTable.primaryKeys[0] || 'id')
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_');

    let col = sourceTable.columns.find((c) => c.name === fkColSlug);
    if (!col) {
      col = {
        name: fkColSlug,
        dataType: 'integer',
        isNullable: true,
        defaultValue: null,
        isPrimaryKey: false,
        isForeignKey: true,
        foreignKeyTarget: { table: targetTable.name, column: pkColSlug },
        isGeometry: false,
      };
      sourceTable.columns.push(col);
    } else {
      col.isForeignKey = true;
      col.foreignKeyTarget = { table: targetTable.name, column: pkColSlug };
    }

    const relKey = `${sourceTable.name}.${fkColSlug}->${targetTable.name}.${pkColSlug}`;
    seenRelKeys.add(relKey);

    const pgRel: PostgresRelationship = {
      id: relDef.id || `rel_${sourceTable.name}_${fkColSlug}`,
      constraintName: relDef.constraintName || `fk_${sourceTable.name}_${fkColSlug}`,
      sourceTable: sourceTable.name,
      sourceColumn: fkColSlug,
      targetTable: targetTable.name,
      targetColumn: pkColSlug,
      cardinality: relDef.cardinality,
      sourceCardinality: relDef.sourceCardinality,
      targetCardinality: relDef.targetCardinality,
      management: 'application',
    };
    relationships.push(pgRel);
    sourceTable.foreignKeys.push(pgRel);
  }

  // 2. Fallback cross-table foreign key inference from column names
  for (const t of tables) {
    for (const c of t.columns) {
      if ((c.name.endsWith('_id') || c.name.startsWith('id_') || c.name.endsWith('_fk')) && !c.isPrimaryKey) {
        const stem = c.name.replace(/^id_/, '').replace(/_id$/, '').replace(/_fk$/, '');
        const target = tables.find(
          (other) =>
            other.name !== t.name &&
            (other.name === stem || other.name.startsWith(stem) || stem.includes(other.name.replace(/s$/, '')))
        );
        if (target) {
          const targetPk = target.primaryKeys[0] || 'id';
          const relKey = `${t.name}.${c.name}->${target.name}.${targetPk}`;
          if (seenRelKeys.has(relKey)) continue;
          seenRelKeys.add(relKey);
          c.isForeignKey = true;
          c.foreignKeyTarget = { table: target.name, column: targetPk };
          const rel: PostgresRelationship = {
            id: `rel_${t.name}_${c.name}`,
            constraintName: `fk_${t.name}_${c.name}`,
            sourceTable: t.name,
            sourceColumn: c.name,
            targetTable: target.name,
            targetColumn: targetPk,
            management: 'application',
          };
          relationships.push(rel);
          t.foreignKeys.push(rel);
        }
      }
    }
  }

  const summary = computeDatabaseSummary(tables, relationships);

  return {
    databaseName: dbName,
    serverVersion: 'PostgreSQL 16.2 / PostGIS 3.4',
    generatedAt: new Date().toISOString(),
    description: 'Architecture PostgreSQL générée à partir des couches géospatiales actives de l’atelier.',
    tables,
    relationships,
    summary,
  };
}

/**
 * High-fidelity sample databases for instant demonstration.
 * All types strictly use canonical PostgreSQL naming:
 * character varying(n), bigint, integer, numeric(p,s), double precision, timestamp with time zone, date, geometry(Type, SRID).
 */
export const SAMPLE_POSTGRES_DATABASES: Record<string, PostgresDatabaseSchema> = {
  cadastre: {
    databaseName: 'cadastre_maroc_sud',
    serverVersion: 'PostgreSQL 16.3 on x86_64, compiled by gcc, PostGIS 3.4.2 (EPSG:4261)',
    generatedAt: new Date().toISOString(),
    description: "Système d'Information Géographique Cadastral & Foncier de la Conservation Foncière (Zone Sud Maroc)",
    tables: [
      {
        name: 'parcelles_cadastrales',
        schema: 'cadastre',
        estimatedRows: 14520,
        sizeFormatted: '48.2 MB',
        isSpatial: true,
        primaryKeys: ['id_parcelle'],
        comment: 'Service : Conservation Foncière & Cadastre | Unités cadastrales géoréférencées avec assiette foncière',
        columns: [
          { name: 'id_parcelle', dataType: 'bigint', isNullable: false, defaultValue: "nextval('cadastre.parcelle_seq')", isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'numero_titre', dataType: 'character varying(64)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'indice_parcelle', dataType: 'character varying(16)', isNullable: true, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'contenance_ha', dataType: 'numeric(12,4)', isNullable: false, defaultValue: '0.0000', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'code_commune_fk', dataType: 'character varying(10)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'communes_territoriales', column: 'code_commune' }, isGeometry: false },
          { name: 'zone_plu_fk', dataType: 'character varying(20)', isNullable: true, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'zonage_urbanisme_plu', column: 'code_zone' }, isGeometry: false },
          { name: 'date_immatriculation', dataType: 'date', isNullable: true, defaultValue: 'CURRENT_DATE', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'geom', dataType: 'geometry(MultiPolygon, 4261)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'MultiPolygon', srid: 4261, comment: 'Projection Sud_Maroc Degrés (Merchich EPSG:4261)' },
        ],
        foreignKeys: [
          { id: 'rel_parc_commune', constraintName: 'fk_parcelles_commune', sourceTable: 'parcelles_cadastrales', sourceColumn: 'code_commune_fk', targetTable: 'communes_territoriales', targetColumn: 'code_commune', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
          { id: 'rel_parc_plu', constraintName: 'fk_parcelles_plu', sourceTable: 'parcelles_cadastrales', sourceColumn: 'zone_plu_fk', targetTable: 'zonage_urbanisme_plu', targetColumn: 'code_zone', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
        ],
      },
      {
        name: 'proprietaires',
        schema: 'cadastre',
        estimatedRows: 9840,
        sizeFormatted: '12.4 MB',
        isSpatial: false,
        primaryKeys: ['id_proprietaire'],
        comment: 'Service : Droits Réels & Propriétaires | Personnes physiques et morales titulaires de droits immobiliers',
        columns: [
          { name: 'id_proprietaire', dataType: 'bigserial', isNullable: false, defaultValue: "nextval('proprietaires_seq')", isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'cin_rc', dataType: 'character varying(32)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'nom_complet', dataType: 'character varying(150)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'type_personne', dataType: 'character varying(20)', isNullable: false, defaultValue: "'PHYSIQUE'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'adresse_domicile', dataType: 'text', isNullable: true, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'telephone_contact', dataType: 'character varying(25)', isNullable: true, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'created_at', dataType: 'timestamp with time zone', isNullable: false, defaultValue: 'now()', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
        ],
        foreignKeys: [],
      },
      {
        name: 'droits_proprietaires_parcelles',
        schema: 'cadastre',
        estimatedRows: 17800,
        sizeFormatted: '8.6 MB',
        isSpatial: false,
        primaryKeys: ['id_droit'],
        comment: 'Service : Droits Réels & Propriétaires | Table associative N:M quote-part et usufruit sur parcelle',
        columns: [
          { name: 'id_droit', dataType: 'bigserial', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'id_parcelle_fk', dataType: 'bigint', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'parcelles_cadastrales', column: 'id_parcelle' }, isGeometry: false },
          { name: 'id_proprietaire_fk', dataType: 'bigint', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'proprietaires', column: 'id_proprietaire' }, isGeometry: false },
          { name: 'quote_part_numerateur', dataType: 'integer', isNullable: false, defaultValue: '1', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'quote_part_denominateur', dataType: 'integer', isNullable: false, defaultValue: '1', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'type_droit', dataType: 'character varying(30)', isNullable: false, defaultValue: "'PLEINE_PROPRIETE'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
        ],
        foreignKeys: [
          { id: 'rel_droits_parcelle', constraintName: 'fk_droits_parcelle', sourceTable: 'droits_proprietaires_parcelles', sourceColumn: 'id_parcelle_fk', targetTable: 'parcelles_cadastrales', targetColumn: 'id_parcelle', cardinality: '1:N', sourceCardinality: '1..n', targetCardinality: '1..1' },
          { id: 'rel_droits_prop', constraintName: 'fk_droits_proprietaire', sourceTable: 'droits_proprietaires_parcelles', sourceColumn: 'id_proprietaire_fk', targetTable: 'proprietaires', targetColumn: 'id_proprietaire', cardinality: '1:N', sourceCardinality: '1..n', targetCardinality: '1..1' },
        ],
      },
      {
        name: 'communes_territoriales',
        schema: 'cadastre',
        estimatedRows: 42,
        sizeFormatted: '3.1 MB',
        isSpatial: true,
        primaryKeys: ['code_commune'],
        comment: 'Service : Aménagement du Territoire & Urbanisme | Découpage administratif officiel des communes',
        columns: [
          { name: 'code_commune', dataType: 'character varying(10)', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'nom_commune_fr', dataType: 'character varying(100)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'nom_commune_ar', dataType: 'character varying(100)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'province_prefecture', dataType: 'character varying(80)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'population_recensement', dataType: 'integer', isNullable: true, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'geom_frontiere', dataType: 'geometry(MultiPolygon, 4261)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'MultiPolygon', srid: 4261 },
        ],
        foreignKeys: [],
      },
      {
        name: 'zonage_urbanisme_plu',
        schema: 'cadastre',
        estimatedRows: 125,
        sizeFormatted: '5.2 MB',
        isSpatial: true,
        primaryKeys: ['code_zone'],
        comment: "Service : Aménagement du Territoire & Urbanisme | Zones réglementaires du Plan d'Aménagement",
        columns: [
          { name: 'code_zone', dataType: 'character varying(20)', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'libelle_zone', dataType: 'character varying(150)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'coefficient_occupation_sol', dataType: 'numeric(4,2)', isNullable: true, defaultValue: '0.40', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'hauteur_max_metres', dataType: 'numeric(6,2)', isNullable: true, defaultValue: '15.00', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'geom_zone', dataType: 'geometry(MultiPolygon, 4261)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'MultiPolygon', srid: 4261 },
        ],
        foreignKeys: [],
      },
      {
        name: 'bornes_topographiques',
        schema: 'cadastre',
        estimatedRows: 58000,
        sizeFormatted: '22.0 MB',
        isSpatial: true,
        primaryKeys: ['id_borne'],
        comment: 'Service : Conservation Foncière & Cadastre | Sommets et bornes cadastrales relevées par géomètre',
        columns: [
          { name: 'id_borne', dataType: 'bigserial', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'numero_borne', dataType: 'character varying(20)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'id_parcelle_fk', dataType: 'bigint', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'parcelles_cadastrales', column: 'id_parcelle' }, isGeometry: false },
          { name: 'materiau_borne', dataType: 'character varying(40)', isNullable: true, defaultValue: "'BORNE_BETON'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'altitude_z_metres', dataType: 'numeric(8,3)', isNullable: true, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'geom_point', dataType: 'geometry(Point, 4261)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'Point', srid: 4261 },
        ],
        foreignKeys: [
          { id: 'rel_bornes_parcelle', constraintName: 'fk_bornes_parcelle', sourceTable: 'bornes_topographiques', sourceColumn: 'id_parcelle_fk', targetTable: 'parcelles_cadastrales', targetColumn: 'id_parcelle', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
        ],
      },
    ],
    relationships: [
      { id: 'rel_parc_commune', constraintName: 'fk_parcelles_commune', sourceTable: 'parcelles_cadastrales', sourceColumn: 'code_commune_fk', targetTable: 'communes_territoriales', targetColumn: 'code_commune', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
      { id: 'rel_parc_plu', constraintName: 'fk_parcelles_plu', sourceTable: 'parcelles_cadastrales', sourceColumn: 'zone_plu_fk', targetTable: 'zonage_urbanisme_plu', targetColumn: 'code_zone', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
      { id: 'rel_droits_parcelle', constraintName: 'fk_droits_parcelle', sourceTable: 'droits_proprietaires_parcelles', sourceColumn: 'id_parcelle_fk', targetTable: 'parcelles_cadastrales', targetColumn: 'id_parcelle', cardinality: '1:N', sourceCardinality: '1..n', targetCardinality: '1..1' },
      { id: 'rel_droits_prop', constraintName: 'fk_droits_proprietaire', sourceTable: 'droits_proprietaires_parcelles', sourceColumn: 'id_proprietaire_fk', targetTable: 'proprietaires', targetColumn: 'id_proprietaire', cardinality: '1:N', sourceCardinality: '1..n', targetCardinality: '1..1' },
      { id: 'rel_bornes_parcelle', constraintName: 'fk_bornes_parcelle', sourceTable: 'bornes_topographiques', sourceColumn: 'id_parcelle_fk', targetTable: 'parcelles_cadastrales', targetColumn: 'id_parcelle', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
    ],
    summary: {
      totalTables: 6,
      totalRecords: 100327,
      totalColumns: 38,
      totalRelationships: 5,
      totalSpatialTables: 4,
      dataTypesDistribution: {
        'Spatial (PostGIS)': 4,
        'Numeric': 14,
        'Text / String': 16,
        'Temporal (Date/Time)': 3,
        'Other': 1,
      },
    },
  },
  water_network: {
    databaseName: 'reseau_eau_potable_postgis',
    serverVersion: 'PostgreSQL 16.2 / PostGIS 3.4.1 (EPSG:2154 Lambert-93)',
    generatedAt: new Date().toISOString(),
    description: "SIG Technique Exploitation & Gestion Patrimoniale du Réseau d'Alimentation en Eau Potable (AEP)",
    tables: [
      {
        name: 'conduites_canalisations',
        schema: 'reseau_eau',
        estimatedRows: 24800,
        sizeFormatted: '38.5 MB',
        isSpatial: true,
        primaryKeys: ['id_conduite'],
        comment: "Service : Exploitation Réseau AEP | Tronçons de canalisation d'adduction et distribution",
        columns: [
          { name: 'id_conduite', dataType: 'bigserial', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'code_troncon', dataType: 'character varying(40)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'diametre_nominal_mm', dataType: 'integer', isNullable: false, defaultValue: '150', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'materiau_conduite', dataType: 'character varying(30)', isNullable: false, defaultValue: "'FONTE_DUCTILE'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'annee_pose', dataType: 'integer', isNullable: true, defaultValue: '2015', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'pression_nominale_bar', dataType: 'numeric(4,1)', isNullable: true, defaultValue: '16.0', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'id_station_fk', dataType: 'bigint', isNullable: true, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'stations_pompage', column: 'id_station' }, isGeometry: false },
          { name: 'geom_line', dataType: 'geometry(LineString, 2154)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'LineString', srid: 2154 },
        ],
        foreignKeys: [
          { id: 'rel_cond_station', constraintName: 'fk_conduite_station', sourceTable: 'conduites_canalisations', sourceColumn: 'id_station_fk', targetTable: 'stations_pompage', targetColumn: 'id_station', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
        ],
      },
      {
        name: 'stations_pompage',
        schema: 'reseau_eau',
        estimatedRows: 38,
        sizeFormatted: '1.2 MB',
        isSpatial: true,
        primaryKeys: ['id_station'],
        comment: "Service : Ouvrages Hydrauliques & Pompage | Usines d'exhaure et surpresseurs",
        columns: [
          { name: 'id_station', dataType: 'bigserial', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'nom_station', dataType: 'character varying(100)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'capacite_m3_jour', dataType: 'numeric(10,2)', isNullable: false, defaultValue: '5000.00', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'type_ouvrage', dataType: 'character varying(40)', isNullable: false, defaultValue: "'SURPRESSEUR'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'geom_station', dataType: 'geometry(Point, 2154)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'Point', srid: 2154 },
        ],
        foreignKeys: [],
      },
      {
        name: 'vannes_sectionnement',
        schema: 'reseau_eau',
        estimatedRows: 4200,
        sizeFormatted: '4.8 MB',
        isSpatial: true,
        primaryKeys: ['id_vanne'],
        comment: 'Service : Exploitation Réseau AEP | Organes de coupure et régulation de débit',
        columns: [
          { name: 'id_vanne', dataType: 'bigserial', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'id_conduite_fk', dataType: 'bigint', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'conduites_canalisations', column: 'id_conduite' }, isGeometry: false },
          { name: 'etat_actuel', dataType: 'character varying(20)', isNullable: false, defaultValue: "'OUVERTE'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'sens_fermeture', dataType: 'character varying(10)', isNullable: true, defaultValue: "'HORAIRE'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'geom_vanne', dataType: 'geometry(Point, 2154)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'Point', srid: 2154 },
        ],
        foreignKeys: [
          { id: 'rel_vanne_conduite', constraintName: 'fk_vanne_conduite', sourceTable: 'vannes_sectionnement', sourceColumn: 'id_conduite_fk', targetTable: 'conduites_canalisations', targetColumn: 'id_conduite', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
        ],
      },
      {
        name: 'interventions_fuites',
        schema: 'reseau_eau',
        estimatedRows: 5120,
        sizeFormatted: '8.4 MB',
        isSpatial: true,
        primaryKeys: ['id_intervention'],
        comment: 'Service : Maintenance & Interventions | Journal des réparations et casses réseau',
        columns: [
          { name: 'id_intervention', dataType: 'bigserial', isNullable: false, defaultValue: null, isPrimaryKey: true, isForeignKey: false, isGeometry: false },
          { name: 'id_conduite_fk', dataType: 'bigint', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: true, foreignKeyTarget: { table: 'conduites_canalisations', column: 'id_conduite' }, isGeometry: false },
          { name: 'date_signalement', dataType: 'timestamp with time zone', isNullable: false, defaultValue: 'now()', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'volume_estime_perte_m3', dataType: 'numeric(8,2)', isNullable: true, defaultValue: '25.00', isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'statut_reparation', dataType: 'character varying(30)', isNullable: false, defaultValue: "'CLOTUREE'", isPrimaryKey: false, isForeignKey: false, isGeometry: false },
          { name: 'geom_incident', dataType: 'geometry(Point, 2154)', isNullable: false, defaultValue: null, isPrimaryKey: false, isForeignKey: false, isGeometry: true, geometryType: 'Point', srid: 2154 },
        ],
        foreignKeys: [
          { id: 'rel_fuite_conduite', constraintName: 'fk_fuite_conduite', sourceTable: 'interventions_fuites', sourceColumn: 'id_conduite_fk', targetTable: 'conduites_canalisations', targetColumn: 'id_conduite', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
        ],
      },
    ],
    relationships: [
      { id: 'rel_cond_station', constraintName: 'fk_conduite_station', sourceTable: 'conduites_canalisations', sourceColumn: 'id_station_fk', targetTable: 'stations_pompage', targetColumn: 'id_station', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
      { id: 'rel_vanne_conduite', constraintName: 'fk_vanne_conduite', sourceTable: 'vannes_sectionnement', sourceColumn: 'id_conduite_fk', targetTable: 'conduites_canalisations', targetColumn: 'id_conduite', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
      { id: 'rel_fuite_conduite', constraintName: 'fk_fuite_conduite', sourceTable: 'interventions_fuites', sourceColumn: 'id_conduite_fk', targetTable: 'conduites_canalisations', targetColumn: 'id_conduite', cardinality: '1:N', sourceCardinality: '0..n', targetCardinality: '1..1' },
    ],
    summary: {
      totalTables: 4,
      totalRecords: 34158,
      totalColumns: 23,
      totalRelationships: 3,
      totalSpatialTables: 4,
      dataTypesDistribution: {
        'Spatial (PostGIS)': 4,
        'Numeric': 8,
        'Text / String': 9,
        'Temporal (Date/Time)': 2,
      },
    },
  },
};

export interface TableProfileSheetData {
  service: string;
  tableName: string;
  nature: string;
  description: string;
  purpose: string;
  technicalIdentifier: string;
  identifiantMetier: string;
  transversal: string;
  rattachement: string;
  champsTemporels: string;
  champsQuantitatifs: string;
  nombreEnregistrements: string;
  controles: string;
  etatValidation: string;
}

/**
 * Determines if a PostgreSQL table is a business/domain table ("table métier")
 * as opposed to internal PostgreSQL, PostGIS, ArcSDE, or GDB system/registry/delta tables.
 */
export function isBusinessTable(table: PostgresTableSchema): boolean {
  const name = (table.name || '').toLowerCase();
  const schema = (table.schema || 'public').toLowerCase();

  if (['pg_catalog', 'information_schema', 'topology', 'tiger', 'tiger_data'].includes(schema)) {
    return false;
  }

  if (
    name.startsWith('sde_') ||
    name.startsWith('gdb_') ||
    name.startsWith('st_') ||
    name.startsWith('rel_sde_') ||
    name.startsWith('pg_') ||
    name.startsWith('sql_') ||
    name.startsWith('keyset_') ||
    name.startsWith('tmp_') ||
    name.startsWith('temp_') ||
    name.endsWith('_tmp') ||
    name.endsWith('_temp')
  ) {
    return false;
  }

  // ArcSDE versioned delta / spatial index / auxiliary tables (a123, d123, i123, f123, s123, s123_idx$)
  if (/^[adifs]\d+(_idx\$?)?$/i.test(name)) {
    return false;
  }

  if ([
    'spatial_ref_sys',
    'geometry_columns',
    'geography_columns',
    'raster_columns',
    'raster_overviews',
    'layer',
    'topology',
    'sde_metadata',
    'sde_table_registry',
    'sde_column_registry',
    'sde_geometry_columns',
    'sde_layers',
    'sde_states',
    'sde_versions',
    'sde_version',
    'sde_version_history',
    'sde_process_information',
    'sde_server_config',
    'sde_dbtune',
    'schema_migrations',
    'flyway_schema_history',
    'spatial_index',
  ].includes(name)) {
    return false;
  }

  return true;
}

/**
 * Extracts a universal grouping label ("Service", "Famille", "Domaine", etc.)
 * from a PostgreSQL table comment.
 * Examples supported:
 *  - "Service : Gestion et Développement des Ressources en Eau" -> "Gestion et Développement des Ressources en Eau"
 *  - "Service : Eau Potable | Description..." -> "Eau Potable"
 *  - "Domaine : Foncier & Cadastre" -> "Foncier & Cadastre"
 *  - "Module - Ressources Humaines" -> "Ressources Humaines"
 *  - Shared concise comment across multiple tables -> comment itself
 */
export function extractGroupFromComment(
  comment?: string | null,
  allTables: PostgresTableSchema[] = []
): string | null {
  if (!comment || typeof comment !== 'string') return null;
  const trimmed = comment.trim();
  if (!trimmed) return null;

  // 1. Explicit structured label in comment (Service :, Famille :, Domaine :, Module :, Direction :, Catégorie :, etc.)
  const labelRegex = /(?:^|\n|\|)\s*(?:Service|Famille|Family|Domaine|Domain|Direction|Département|Departement|Department|Module|Thème|Theme|Catégorie|Categorie|Category|Groupe|Group|Unité|Unite|Unit|Division|Section|Pôle|Pole|Branche)\s*[:=\-]\s*([^\n|;]+)/i;
  const labelMatch = trimmed.match(labelRegex);
  if (labelMatch && labelMatch[1]) {
    const val = labelMatch[1].trim().replace(/[.\s]+$/, '');
    if (val.length > 0) return val;
  }

  // 2. Delimited prefix format: "Group Name | Description" or "Group Name — Description"
  const pipeOrDashParts = trimmed.split(/\s*(?:\||—|\n)\s*/);
  if (pipeOrDashParts.length >= 2) {
    const firstPart = pipeOrDashParts[0].trim();
    if (firstPart.length >= 2 && firstPart.length <= 75) {
      return firstPart;
    }
  }

  // 3. Generic "Key : Value" on single short line
  const colonMatch = trimmed.match(/^([^:\n]{2,35})\s*:\s*([^\n.;]{2,80})$/);
  if (colonMatch && !/^https?$/i.test(colonMatch[1].trim())) {
    return colonMatch[2].trim();
  }

  // 4. Shared identical comment used across >= 2 tables (universal convention)
  const normalized = trimmed.replace(/\s+/g, ' ').trim();
  if (normalized.length <= 85) {
    const sameCommentCount = allTables.filter(
      t => (t.comment || '').replace(/\s+/g, ' ').trim().toLowerCase() === normalized.toLowerCase()
    ).length;
    if (sameCommentCount >= 2) {
      return normalized;
    }
  }

  // 5. Concise single-phrase comment without full-sentence punctuation
  if (normalized.length <= 55 && !normalized.includes('. ')) {
    return normalized.replace(/\.+$/, '');
  }

  return null;
}

/**
 * Classifies a table universally across ANY PostgreSQL database:
 * 1. System / Technical tables -> "Tables Système & Techniques"
 * 2. Table `comment` (e.g., "Service : Gestion et Développement des Ressources en Eau")
 * 3. Shared naming prefix among >= 2 business tables (e.g., `rh_*`, `sig_*`, `bilan_*`)
 * 4. Non-generic PostgreSQL schema name (if other than public/sde/dbo/gis/data)
 * 5. Default fallback ("Autres Tables Métiers")
 */
export function classifyTableFamily(
  table: PostgresTableSchema,
  allTables: PostgresTableSchema[] = [],
  lang: 'fr' | 'en' = 'fr',
  serviceOverride?: string
): string {
  const isFr = lang === 'fr';

  if (serviceOverride?.trim()) return serviceOverride.trim();
  if (!isBusinessTable(table)) {
    return isFr ? 'Tables Système & Techniques' : 'System & Technical Tables';
  }

  // Priority 1: Extract directly from PostgreSQL table comment (e.g., "Service : ...")
  const commentGroup = extractGroupFromComment(table.comment, allTables);
  if (commentGroup) {
    return commentGroup;
  }

  const name = (table.name || '').toLowerCase();
  const schema = (table.schema || 'public').toLowerCase();

  // Priority 2: Shared naming prefix across >= 2 business tables without comment group
  const parts = name.split('_').filter(Boolean);
  if (parts.length >= 2 && parts[0].length >= 3 && !['tbl', 'tab', 'dim', 'fact', 'vue', 'view'].includes(parts[0])) {
    const prefix = parts[0];
    const siblingCount = allTables.filter(
      t => isBusinessTable(t) && !extractGroupFromComment(t.comment, allTables) && (t.name || '').toLowerCase().startsWith(prefix + '_')
    ).length;
    if (siblingCount >= 2) {
      const titlePrefix = prefix.charAt(0).toUpperCase() + prefix.slice(1);
      return isFr ? `Groupe ${titlePrefix}` : `${titlePrefix} Group`;
    }
  }

  // Priority 3: Fallback to non-generic schema name
  if (schema && !['public', 'sde', 'dbo', 'gis', 'data'].includes(schema)) {
    const formattedSchema = schema
      .split('_')
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    return isFr ? `Schéma ${formattedSchema}` : `${formattedSchema} Schema`;
  }

  return isFr ? 'Autres Tables Métiers' : 'Other Business Tables';
}

export const DATA_DICTIONARY_SERVICES = [
  'Socle transversal et référentiels communs',
  'Domaine Public Hydraulique – Aides et Redevances',
  "Qualité de l'eau",
  'Affaires juridiques et contentieux',
  'Suivi et Évaluation',
  'Gestion et Développement des Ressources en Eau',
  'Planification',
  'STAH – Travaux et Ouvrages Hydrauliques',
];

export function getTableMetadataKey(table: Pick<PostgresTableSchema, 'name' | 'schema'>): string {
  return `${table.schema || 'public'}.${table.name}`;
}

export function getColumnMetadataKey(
  table: Pick<PostgresTableSchema, 'name' | 'schema'>,
  columnName: string
): string {
  return `${getTableMetadataKey(table)}.${columnName}`;
}

export function getRelationshipMetadataKey(rel: PostgresRelationship): string {
  return `${rel.sourceTable}.${rel.sourceColumn}->${rel.targetTable}.${rel.targetColumn}`;
}

function stripTableRefQuotes(value: string): string {
  return value.trim().replace(/["`']/g, '');
}

export function createTableReferenceResolver(
  tables: PostgresTableSchema[]
): (reference: string) => PostgresTableSchema | undefined {
  const exactMap = new Map<string, PostgresTableSchema>();
  const unqualifiedMap = new Map<string, PostgresTableSchema | null>();

  for (const table of tables || []) {
    const schemaName = stripTableRefQuotes(table.schema || 'public').toLowerCase();
    const tableName = stripTableRefQuotes(table.name || '').toLowerCase();
    if (!tableName) continue;
    const fullKey = `${schemaName}.${tableName}`;
    exactMap.set(fullKey, table);

    if (unqualifiedMap.has(tableName)) {
      if (unqualifiedMap.get(tableName) !== table) {
        unqualifiedMap.set(tableName, null);
      }
    } else {
      unqualifiedMap.set(tableName, table);
    }
  }

  return (reference: string): PostgresTableSchema | undefined => {
    if (!reference) return undefined;
    const cleaned = stripTableRefQuotes(reference).toLowerCase();
    if (!cleaned) return undefined;
    const exact = exactMap.get(cleaned);
    if (exact) return exact;

    const parts = cleaned.split('.').map(part => stripTableRefQuotes(part)).filter(Boolean);
    if (parts.length >= 2) {
      const schemaTable = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
      const match = exactMap.get(schemaTable);
      if (match) return match;
    }

    const unqualified = parts[parts.length - 1] || cleaned;
    return unqualifiedMap.get(unqualified) || undefined;
  };
}

export function collectEffectiveRelationships(
  tables: PostgresTableSchema[],
  primaryRelationships: PostgresRelationship[] = [],
  extraRelationships: PostgresRelationship[] = []
): PostgresRelationship[] {
  const resolveTable = createTableReferenceResolver(tables);
  const relMap = new Map<string, PostgresRelationship>();

  const canonicalRefKey = (ref: string): string => {
    const resolved = resolveTable(ref);
    return resolved ? getTableMetadataKey(resolved).toLowerCase() : stripTableRefQuotes(ref).toLowerCase();
  };

  const upsert = (rel: PostgresRelationship) => {
    if (!rel.sourceTable || !rel.targetTable) return;
    const srcKey = canonicalRefKey(rel.sourceTable);
    const tgtKey = canonicalRefKey(rel.targetTable);
    const srcCol = (rel.sourceColumn || '').trim().toLowerCase();
    const tgtCol = (rel.targetColumn || '').trim().toLowerCase();
    const dedupKey = `${srcKey}.${srcCol}->${tgtKey}.${tgtCol}`;
    if (!relMap.has(dedupKey)) {
      relMap.set(dedupKey, rel);
    }
  };

  for (const rel of primaryRelationships || []) upsert(rel);
  for (const rel of extraRelationships || []) upsert(rel);

  for (const table of tables || []) {
    const tableRef = getTableMetadataKey(table);
    for (const fk of table.foreignKeys || []) {
      upsert({
        ...fk,
        sourceTable: fk.sourceTable || tableRef,
      });
    }
    for (const col of table.columns || []) {
      if ((col.isForeignKey || col.foreignKeyTarget) && col.foreignKeyTarget?.table) {
        const targetRef = col.foreignKeyTarget.schema
          ? `${col.foreignKeyTarget.schema}.${col.foreignKeyTarget.table}`
          : col.foreignKeyTarget.table;
        upsert({
          id: `fk_${table.name}_${col.name}`,
          constraintName: `fk_${table.name}_${col.name}`,
          sourceTable: tableRef,
          sourceColumn: col.name,
          targetTable: targetRef,
          targetColumn: col.foreignKeyTarget.column || 'id',
          management: 'sql',
        });
      }
    }
  }

  return Array.from(relMap.values());
}

function sanitizeArchiveName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50) || 'Groupe';
}

function buildUniqueSheetName(rawName: string, usedNames: Set<string>): string {
  const base = rawName.replace(/[:\\/?*[\]]/g, '_').slice(0, 28) || 'Table';
  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    candidate = base.slice(0, 31 - suffix.length) + suffix;
    counter++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Computes structured table profile metadata matching the normalized data dictionary card.
 * (1- Fiche descriptive par table)
 */
export function computeTableProfile(
  table: PostgresTableSchema,
  schema: PostgresDatabaseSchema,
  lang: 'fr' | 'en' = 'fr',
  metadata?: HtmlTableMetadata
): TableProfileSheetData {
  const isFr = lang === 'fr';

  // 1. Service / Groupe extrait du commentaire en priorité, sinon schéma PostgreSQL
  const extractedService = extractGroupFromComment(table.comment, schema.tables || []);
  const service = metadata?.service.trim() || extractedService || (table.schema || 'public');

  // 2. Table name
  const tableName = `${table.schema ? table.schema + '.' : ''}${table.name}`;

  // 3. Nature
  let nature = isFr ? 'Donnée tabulaire' : 'Tabular data';
  const spatialProvider = detectSpatialProvider(table);
  if (spatialProvider) {
    const geomCol = (table.columns || []).find(c => isSpatialColumn(c));
    if (spatialProvider === 'postgis') {
      const geomType = geomCol?.geometryType || (geomCol?.dataType.match(/\(([A-Za-z0-9_]+)/)?.[1]) || 'Geometry';
      const srid = geomCol?.srid || (geomCol?.dataType.match(/\d{4,5}/)?.[0]) || '4326';
      nature = isFr
        ? `Donnée spatiale PostGIS (${geomType}, EPSG:${srid})`
        : `Spatial vector data PostGIS (${geomType}, EPSG:${srid})`;
    } else {
      const colLabel = geomCol?.name ? `champ "${geomCol.name}"` : 'ArcGIS / SDE';
      const colLabelEn = geomCol?.name ? `field "${geomCol.name}"` : 'ArcGIS / SDE';
      nature = isFr
        ? `Donnée spatiale ArcGIS / SIG (${colLabel})`
        : `Spatial layer ArcGIS / GIS (${colLabelEn})`;
    }
  } else if (table.isSpatial || (table.columns || []).some(column => isSpatialColumn(column))) {
      nature = isFr ? 'Donnée spatiale (moteur non identifié)' : 'Spatial data (provider unknown)';
  }
  if (metadata?.nature.trim()) nature = metadata.nature.trim();

  // 4. Keep technical primary keys separate from business identifiers.
  const pkCols = table.primaryKeys && table.primaryKeys.length > 0
    ? table.primaryKeys.join(', ')
    : (table.columns || []).find(c => c.isPrimaryKey)?.name
    || (isFr ? 'Non défini (Aucune clé primaire explicite)' : 'Not defined (no explicit primary key)');
  const technicalIdentifier = metadata?.technicalIdentifier.trim() || pkCols;
  const identifiantMetier = metadata?.businessIdentifier.trim() || (isFr ? 'Non renseigné' : 'Not documented');

  // 5. Rattachement (Clés étrangères)
  const allSchemaTables = schema.tables || [];
  const resolveTable = createTableReferenceResolver(allSchemaTables);
  const currentTableKey = getTableMetadataKey(table).toLowerCase();
  const effectiveRels = collectEffectiveRelationships(allSchemaTables, schema.relationships || []);
  const rels = effectiveRels.filter(r => {
    const src = resolveTable(r.sourceTable);
    const tgt = resolveTable(r.targetTable);
    const srcMatches = src
      ? getTableMetadataKey(src).toLowerCase() === currentTableKey
      : stripTableRefQuotes(r.sourceTable).toLowerCase() === table.name.toLowerCase() ||
        stripTableRefQuotes(r.sourceTable).toLowerCase() === tableName.toLowerCase();
    const tgtMatches = tgt
      ? getTableMetadataKey(tgt).toLowerCase() === currentTableKey
      : stripTableRefQuotes(r.targetTable).toLowerCase() === table.name.toLowerCase() ||
        stripTableRefQuotes(r.targetTable).toLowerCase() === tableName.toLowerCase();
    return srcMatches || tgtMatches;
  });
  let rattachement = isFr ? 'Aucune relation documentée' : 'No relationship documented';
  if (rels.length > 0) {
    rattachement = rels.map(r => {
      const card = r.cardinality ? ` (${r.cardinality})` : '';
      return `${r.sourceTable}.${r.sourceColumn} → ${r.targetTable}.${r.targetColumn}${card}`;
    }).join(' ; ');
  } else {
    const fkCols = (table.columns || []).filter(c => c.isForeignKey);
    if (fkCols.length > 0) {
      rattachement = fkCols.map(c => c.name).join(', ');
    }
  }

  // 6. Champs temporels
  const temporalCols = (table.columns || []).filter(c => {
    const dt = (c.dataType || '').toLowerCase();
    const nm = c.name.toLowerCase();
    return dt.includes('date') || dt.includes('time') || dt.includes('year') || dt.includes('interval')
      || /date|annee|year|mois|month|jour|day|time|horodate|timestamp|created|updated|debut|fin/i.test(nm);
  });
  const champsTemporels = temporalCols.length > 0
    ? temporalCols.map(c => c.name).join(', ')
    : (isFr ? 'Aucun' : 'None');

  // 7. Champs quantitatifs
  const quantCols = (table.columns || []).filter(c => {
    const dt = (c.dataType || '').toLowerCase();
    const nm = c.name.toLowerCase();
    if (c.isPrimaryKey || c.isForeignKey || c.isGeometry) return false;
    if (/^(id|gid|code|uuid|guid|matricule)/i.test(nm)) return false;
    return dt.includes('int') || dt.includes('numeric') || dt.includes('decimal')
      || dt.includes('real') || dt.includes('double') || dt.includes('float')
      || /cote|volume|debit|surface|hauteur|longueur|larg|capacite|taux|montant|valeur|prix|pente|aire|area|length|density|quantite|stock|mesure|solde/i.test(nm);
  });
  const champsQuantitatifs = quantCols.length > 0
    ? quantCols.map(c => c.name).join(', ') + (quantCols.length > 7 ? ' (etc.)' : '')
    : (isFr ? 'Aucun' : 'None');

  // 8. Nombre d'enregistrements
  const nombreEnregistrements = table.estimatedRows !== undefined && table.estimatedRows !== null && table.estimatedRows > 0
    ? table.estimatedRows.toLocaleString()
    : '';

  // 9. Contrôles
  const controles = isFr
    ? 'À renseigner selon les rapports de contrôle'
    : 'To be specified according to audit control reports';

  // 10. État de validation
  const etatValidation = isFr
    ? 'À confirmer selon le périmètre contrôlé'
    : 'To be confirmed according to controlled perimeter';

  return {
    service,
    tableName,
    nature,
    description: metadata?.description.trim() || table.comment || '',
    purpose: metadata?.purpose.trim() || '',
    technicalIdentifier,
    identifiantMetier,
    transversal: metadata?.transversal
      ? (isFr ? 'Oui — donnée partagée entre plusieurs services' : 'Yes — shared across services')
      : (isFr ? 'Non' : 'No'),
    rattachement,
    champsTemporels,
    champsQuantitatifs,
    nombreEnregistrements,
    controles,
    etatValidation,
  };
}

/**
 * Generates an Excel (.xlsx) workbook for a specific subset of tables (a single family or whole DB).
 * Features renamed headers per table:
 * - Banner per table: "FICHE TABLE : schema.table"
 * - Section 1: "1- Fiche descriptive — <tableName>" with headers ("Rubrique" | "Spécification / Valeur")
 * - Section 2: "2- Dictionnaire physique des champs — <tableName>" with unified headers
 */
export function buildFamilyExcelWorkbook(
  tables: PostgresTableSchema[],
  schema: PostgresDatabaseSchema,
  familyTitle: string,
  lang: 'fr' | 'en' = 'fr'
): Uint8Array {
  const isFr = lang === 'fr';
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>();

  const summaryRows: any[][] = [];
  summaryRows.push([
    isFr ? `DICTIONNAIRE DE DONNÉES — SERVICE / GROUPE : ${familyTitle.toUpperCase()}` : `DATA DICTIONARY — SERVICE / GROUP: ${familyTitle.toUpperCase()}`,
    '', '', '', '', ''
  ]);
  summaryRows.push([
    isFr ? `Base de données : ${schema.databaseName} | Tables : ${tables.length} | Généré le ${new Date().toLocaleDateString()}` : `Database: ${schema.databaseName} | Tables: ${tables.length} | Generated on ${new Date().toLocaleDateString()}`,
    '', '', '', '', ''
  ]);
  summaryRows.push(['', '', '', '', '', '']);

  const buildTableRows = (table: PostgresTableSchema, targetRows: any[][]) => {
    const profile = computeTableProfile(table, schema, lang);

    // Explicitly renamed table header banner
    targetRows.push([
      isFr ? `TABLE : ${profile.tableName}` : `TABLE: ${profile.tableName}`,
      isFr ? `Classification : ${isBusinessTable(table) ? 'Table Métier' : 'Table Technique'}` : `Classification: ${isBusinessTable(table) ? 'Business Table' : 'Technical Table'}`,
      '', '', '', ''
    ]);

    // Section 1: Profile Sheet
    targetRows.push([
      isFr ? `1- Fiche descriptive : ${table.name}` : `1- Table Profile: ${table.name}`,
      ''
    ]);
    targetRows.push([
      isFr ? 'Rubrique' : 'Property',
      isFr ? 'Spécification / Valeur' : 'Specification / Value'
    ]);
    targetRows.push([isFr ? 'Service' : 'Service', profile.service]);
    targetRows.push([isFr ? 'Table' : 'Table', profile.tableName]);
    targetRows.push([isFr ? 'Nature' : 'Nature', profile.nature]);
    targetRows.push([isFr ? 'Description fonctionnelle' : 'Functional description', profile.description]);
    targetRows.push([isFr ? 'Identifiant technique' : 'Technical identifier', profile.technicalIdentifier]);
    targetRows.push([isFr ? 'Identifiant métier' : 'Business identifier', profile.identifiantMetier]);
    targetRows.push([isFr ? 'Caractère transversal' : 'Cross-service data', profile.transversal]);
    targetRows.push([isFr ? 'Rattachement' : 'Foreign Key Links', profile.rattachement]);
    targetRows.push([isFr ? 'Champs temporels' : 'Temporal Fields', profile.champsTemporels]);
    targetRows.push([isFr ? 'Champs quantitatifs' : 'Quantitative Fields', profile.champsQuantitatifs]);
    targetRows.push([isFr ? "Nombre d'enregistrements" : 'Record Count', profile.nombreEnregistrements]);
    targetRows.push([isFr ? 'Contrôles' : 'Integrity Controls', profile.controles]);
    targetRows.push([isFr ? 'État de validation' : 'Validation Status', profile.etatValidation]);
    targetRows.push(['', '', '', '', '', '']);

    // Section 2: Physical Data Dictionary
    targetRows.push([
      isFr ? `2- Structure physique des champs : ${table.name}` : `2- Physical Fields Structure: ${table.name}`,
      '', '', '', '', ''
    ]);
    targetRows.push([
      isFr ? 'Nom du champ' : 'Field Name',
      isFr ? 'Type PostgreSQL' : 'PostgreSQL Type',
      isFr ? 'Nullabilité' : 'Nullability',
      isFr ? 'Contrainte / Clé' : 'Key / Constraint',
      isFr ? 'Valeur par défaut' : 'Default Value',
      isFr ? 'Description / Commentaire' : 'Description / Notes'
    ]);

    for (const col of table.columns || []) {
      const canonicalType = normalizeToPostgresType(col.dataType || 'text');
      const keyParts: string[] = [];
      if (col.isPrimaryKey) keyParts.push('PK');
      if (col.isForeignKey) {
        keyParts.push(col.foreignKeyTarget ? `FK -> ${col.foreignKeyTarget.table}.${col.foreignKeyTarget.column}` : 'FK');
      }
      if (col.isGeometry) keyParts.push(`GEOM(${col.srid || 4326})`);
      const keyRole = keyParts.length > 0 ? keyParts.join(' | ') : '-';
      const nullableStr = col.isNullable ? (isFr ? 'Optionnel (NULL)' : 'Optional (NULL)') : (isFr ? 'Obligatoire (NOT NULL)' : 'Required (NOT NULL)');
      targetRows.push([
        col.name,
        canonicalType,
        nullableStr,
        keyRole,
        col.defaultValue || '-',
        col.comment || (col.isPrimaryKey ? (isFr ? 'Identifiant unique' : 'Primary key') : '-')
      ]);
    }
  };

  for (const table of tables) {
    buildTableRows(table, summaryRows);
    summaryRows.push(['', '', '', '', '', '']);
    summaryRows.push(['--------------------------------------------------', '--------------------------------------------------', '', '', '', '']);
    summaryRows.push(['', '', '', '', '', '']);
  }

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 32 },
    { wch: 42 },
    { wch: 22 },
    { wch: 26 },
    { wch: 22 },
    { wch: 44 },
  ];
  const summarySheetName = buildUniqueSheetName(isFr ? 'Catalogue_Service' : 'Service_Catalog', usedSheetNames);
  XLSX.utils.book_append_sheet(wb, wsSummary, summarySheetName);

  // Individual sheet tab per table in this family
  for (const table of tables.slice(0, 35)) {
    const tableRows: any[][] = [];
    buildTableRows(table, tableRows);
    const tableWs = XLSX.utils.aoa_to_sheet(tableRows);
    tableWs['!cols'] = [
      { wch: 32 },
      { wch: 42 },
      { wch: 22 },
      { wch: 26 },
      { wch: 22 },
      { wch: 44 },
    ];
    const safeName = buildUniqueSheetName(table.name, usedSheetNames);
    XLSX.utils.book_append_sheet(wb, tableWs, safeName);
  }

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Uint8Array(out);
}

/**
 * Generates an Excel (.xlsx) single workbook (legacy compatibility).
 */
export function generateProfileSheetExcel(schema: PostgresDatabaseSchema, lang: 'fr' | 'en' = 'fr'): Uint8Array {
  return buildFamilyExcelWorkbook(schema.tables || [], schema, schema.databaseName, lang);
}

/**
 * Generates a ZIP archive containing individual Excel (.xlsx) files for each family of tables,
 * plus an overall index workbook (`00_Sommaire_Familles.xlsx`).
 */
export async function generateProfileSheetExcelZip(
  schema: PostgresDatabaseSchema,
  lang: 'fr' | 'en' = 'fr'
): Promise<{
  zipBytes: Uint8Array;
  familyCount: number;
  families: { family: string; fileName: string; tableCount: number }[];
}> {
  const isFr = lang === 'fr';
  const allTables = schema.tables || [];
  const familyMap = new Map<string, PostgresTableSchema[]>();

  for (const t of allTables) {
    const fam = classifyTableFamily(t, allTables, lang);
    if (!familyMap.has(fam)) {
      familyMap.set(fam, []);
    }
    familyMap.get(fam)!.push(t);
  }

  const zip = new JSZip();
  const familiesMeta: { family: string; fileName: string; tableCount: number }[] = [];
  const usedFiles = new Set<string>();

  // Sort families so business families appear first and System/Technical last
  const systemLabel = isFr ? 'Tables Système & Techniques' : 'System & Technical Tables';
  const sortedEntries = Array.from(familyMap.entries()).sort(([a], [b]) => {
    if (a === systemLabel && b !== systemLabel) return 1;
    if (b === systemLabel && a !== systemLabel) return -1;
    return a.localeCompare(b);
  });

  // Build index workbook rows
  const indexRows: any[][] = [];
  indexRows.push([
    isFr ? `SOMMAIRE DES SERVICES & GROUPES (COMMENTAIRES) — ${schema.databaseName.toUpperCase()}` : `SERVICES & GROUPS INDEX (FROM COMMENTS) — ${schema.databaseName.toUpperCase()}`,
    '', '', '', '', '', '', ''
  ]);
  indexRows.push([
    isFr ? 'Service / Groupe' : 'Service / Group',
    isFr ? 'Fichier Excel dédié' : 'Dedicated Excel File',
    isFr ? 'Schéma' : 'Schema',
    isFr ? 'Nom de la table' : 'Table Name',
    isFr ? 'Classification' : 'Classification',
    isFr ? 'Nature' : 'Nature',
    isFr ? 'Nb Champs' : 'Field Count',
    isFr ? 'Nb Enregistrements' : 'Record Count',
  ]);

  let fileIndex = 1;
  for (const [familyName, famTables] of sortedEntries) {
    const prefixNum = String(fileIndex).padStart(2, '0');
    fileIndex++;
    let baseFileName = `${prefixNum}_${sanitizeArchiveName(familyName)}_${lang}.xlsx`;
    while (usedFiles.has(baseFileName.toLowerCase())) {
      baseFileName = `${prefixNum}_${sanitizeArchiveName(familyName)}_${fileIndex}_${lang}.xlsx`;
    }
    usedFiles.add(baseFileName.toLowerCase());

    const xlsxBytes = buildFamilyExcelWorkbook(famTables, schema, familyName, lang);
    zip.file(baseFileName, xlsxBytes);
    familiesMeta.push({ family: familyName, fileName: baseFileName, tableCount: famTables.length });

    for (const t of famTables) {
      indexRows.push([
        familyName,
        baseFileName,
        t.schema || 'public',
        t.name,
        isBusinessTable(t) ? (isFr ? 'Table Métier' : 'Business Table') : (isFr ? 'Table Technique' : 'Technical Table'),
        t.isSpatial ? (isFr ? 'Couche Spatiale PostGIS' : 'PostGIS Spatial Layer') : (isFr ? 'Table Tabulaire' : 'Tabular Table'),
        (t.columns || []).length,
        t.estimatedRows || 0,
      ]);
    }
  }

  // Create 00_Sommaire_Familles.xlsx
  const indexWb = XLSX.utils.book_new();
  const indexWs = XLSX.utils.aoa_to_sheet(indexRows);
  indexWs['!cols'] = [
    { wch: 34 },
    { wch: 38 },
    { wch: 16 },
    { wch: 32 },
    { wch: 18 },
    { wch: 24 },
    { wch: 14 },
    { wch: 20 },
  ];
  XLSX.utils.book_append_sheet(indexWb, indexWs, isFr ? 'Sommaire_Services' : 'Services_Index');
  const indexOut = XLSX.write(indexWb, { bookType: 'xlsx', type: 'array' });
  const indexFileName = isFr ? `00_Sommaire_Services_Groupes_${lang}.xlsx` : `00_Services_Groups_Index_${lang}.xlsx`;
  zip.file(indexFileName, new Uint8Array(indexOut));

  const zipBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return {
    zipBytes,
    familyCount: familiesMeta.length,
    families: familiesMeta,
  };
}

/**
 * Generates an RFC-compliant CSV with UTF-8 BOM matching the normalized profile sheet layout.
 */
export function generateProfileSheetCsv(schema: PostgresDatabaseSchema, lang: 'fr' | 'en' = 'fr'): string {
  const isFr = lang === 'fr';
  const sep = ';';
  const lines: string[] = [];

  const escapeCsv = (str: string | number | null | undefined): string => {
    if (str === null || str === undefined) return '';
    const s = String(str);
    if (s.includes('"') || s.includes(sep) || s.includes('\n') || s.includes('\r')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  lines.push(`${escapeCsv(isFr ? `DICTIONNAIRE DE DONNÉES - ${schema.databaseName.toUpperCase()}` : `DATA DICTIONARY - ${schema.databaseName.toUpperCase()}`)}${sep}`);
  lines.push('');

  for (const table of schema.tables || []) {
    const profile = computeTableProfile(table, schema, lang);

    lines.push(`${escapeCsv(isFr ? `TABLE : ${profile.tableName}` : `TABLE: ${profile.tableName}`)}${sep}`);
    lines.push(`${escapeCsv(isFr ? `1- Fiche descriptive : ${table.name}` : `1- Table Profile: ${table.name}`)}${sep}`);
    lines.push(`${escapeCsv(isFr ? 'Rubrique' : 'Property')}${sep}${escapeCsv(isFr ? 'Spécification / Valeur' : 'Specification / Value')}`);
    lines.push(`${escapeCsv(isFr ? 'Service' : 'Service')}${sep}${escapeCsv(profile.service)}`);
    lines.push(`${escapeCsv(isFr ? 'Table' : 'Table')}${sep}${escapeCsv(profile.tableName)}`);
    lines.push(`${escapeCsv(isFr ? 'Nature' : 'Nature')}${sep}${escapeCsv(profile.nature)}`);
    lines.push(`${escapeCsv(isFr ? 'Identifiant technique' : 'Technical identifier')}${sep}${escapeCsv(profile.technicalIdentifier)}`);
    lines.push(`${escapeCsv(isFr ? 'Identifiant métier' : 'Business identifier')}${sep}${escapeCsv(profile.identifiantMetier)}`);
    lines.push(`${escapeCsv(isFr ? 'Rattachement' : 'Foreign Key Links')}${sep}${escapeCsv(profile.rattachement)}`);
    lines.push(`${escapeCsv(isFr ? 'Champs temporels' : 'Temporal Fields')}${sep}${escapeCsv(profile.champsTemporels)}`);
    lines.push(`${escapeCsv(isFr ? 'Champs quantitatifs' : 'Quantitative Fields')}${sep}${escapeCsv(profile.champsQuantitatifs)}`);
    lines.push(`${escapeCsv(isFr ? "Nombre d'enregistrements" : 'Record Count')}${sep}${escapeCsv(profile.nombreEnregistrements)}`);
    lines.push(`${escapeCsv(isFr ? 'Contrôles' : 'Integrity Controls')}${sep}${escapeCsv(profile.controles)}`);
    lines.push(`${escapeCsv(isFr ? 'État de validation' : 'Validation Status')}${sep}${escapeCsv(profile.etatValidation)}`);
    lines.push('');

    lines.push(`${escapeCsv(isFr ? `2- Structure physique des champs : ${table.name}` : `2- Physical Fields Structure: ${table.name}`)}${sep}${sep}${sep}${sep}${sep}`);
    lines.push([
      escapeCsv(isFr ? 'Nom du champ' : 'Field Name'),
      escapeCsv(isFr ? 'Type PostgreSQL' : 'PostgreSQL Type'),
      escapeCsv(isFr ? 'Nullabilité' : 'Nullability'),
      escapeCsv(isFr ? 'Contrainte / Clé' : 'Key / Constraint'),
      escapeCsv(isFr ? 'Valeur par défaut' : 'Default Value'),
      escapeCsv(isFr ? 'Description / Commentaire' : 'Description / Notes'),
    ].join(sep));

    for (const col of table.columns || []) {
      const canonicalType = normalizeToPostgresType(col.dataType || 'text');
      const keyParts: string[] = [];
      if (col.isPrimaryKey) keyParts.push('PK');
      if (col.isForeignKey) keyParts.push(col.foreignKeyTarget ? `FK -> ${col.foreignKeyTarget.table}.${col.foreignKeyTarget.column}` : 'FK');
      if (col.isGeometry) keyParts.push(`GEOM(${col.srid || 4326})`);
      const keyRole = keyParts.length > 0 ? keyParts.join(' | ') : '-';
      const nullableStr = col.isNullable ? (isFr ? 'Optionnel (NULL)' : 'Optional (NULL)') : (isFr ? 'Obligatoire (NOT NULL)' : 'Required (NOT NULL)');
      lines.push([
        escapeCsv(col.name),
        escapeCsv(canonicalType),
        escapeCsv(nullableStr),
        escapeCsv(keyRole),
        escapeCsv(col.defaultValue || '-'),
        escapeCsv(col.comment || (col.isPrimaryKey ? (isFr ? 'Identifiant unique' : 'Primary key') : '-')),
      ].join(sep));
    }

    lines.push('');
    lines.push('');
  }

  return '\uFEFF' + lines.join('\r\n');
}

export type HtmlReportFontKey =
  | 'plus-jakarta'
  | 'times-new-roman'
  | 'arial'
  | 'calibri'
  | 'georgia'
  | 'garamond'
  | 'cambria'
  | 'inter'
  | 'roboto'
  | 'jetbrains-mono';

export type ProfileRubriqueKey =
  | 'service'
  | 'tableName'
  | 'nature'
  | 'description'
  | 'purpose'
  | 'technicalIdentifier'
  | 'identifiantMetier'
  | 'transversal'
  | 'rattachement'
  | 'champsTemporels'
  | 'champsQuantitatifs'
  | 'nombreEnregistrements'
  | 'controles'
  | 'etatValidation';

export type PhysicalColumnKey =
  | 'name'
  | 'dataType'
  | 'isNullable'
  | 'keys'
  | 'defaultValue'
  | 'comment';

export interface CustomProfileRubrique {
  id: string;
  label: string;
  value: string;
  enabled: boolean;
}

export interface CustomReportSection {
  id: string;
  title: string;
  content: string;
  position: 'top' | 'bottom';
  enabled: boolean;
}

export type HtmlReportDensity = 'ultra-compact' | 'compact' | 'normal';

export interface HtmlReportConfig {
  fontFamily: HtmlReportFontKey;
  baseFontSize: number;
  keepMonospaceForCode: boolean;
  accentColor: string;
  density: HtmlReportDensity;
  twoColumnProfile: boolean;
  header: {
    showHeader: boolean;
    layout: 'left' | 'center' | 'split';
    showBrandBadge: boolean;
    brandBadgeText: string;
    customTitle: string;
    customSubtitle: string;
    organization: string;
    author: string;
    documentRef: string;
    customDate: string;
    showServerVersion: boolean;
    showPrintButton: boolean;
    logoLeft: string;
    logoRight: string;
    logoHeight: number;
    footerText: string;
  };
  sections: {
    kpis: boolean;
    typeDistribution: boolean;
    relationships: boolean;
    filterPanel: boolean;
    tableDescription: boolean;
    tableProfile: boolean;
    physicalFields: boolean;
  };
  profileRubriques: Record<ProfileRubriqueKey, boolean>;
  customProfileRubriques: CustomProfileRubrique[];
  physicalColumns: Record<PhysicalColumnKey, boolean>;
  customSections: CustomReportSection[];
  showCoverPage: boolean;
  excludeTechnicalTables: boolean;
  excludedTables: string[];
  tableMetadata: Record<string, HtmlTableMetadata>;
  columnMetadata: Record<string, HtmlColumnMetadata>;
  relationshipMetadata: Record<string, HtmlRelationshipMetadata>;
  manualRelationships: PostgresRelationship[];
}

export interface HtmlTableMetadata {
  service: string;
  description: string;
  purpose: string;
  nature: string;
  technicalIdentifier: string;
  businessIdentifier: string;
  transversal: boolean;
}

export interface HtmlColumnMetadata {
  description: string;
  unit: string;
  valueDomain: string;
  businessRule: string;
  relatedTable: string;
  relatedField: string;
}

export interface HtmlRelationshipMetadata {
  nature: string;
  cardinality: string;
  sourceCardinality: string;
  targetCardinality: string;
  mandatory: boolean | null;
  management: 'sql' | 'arcgis' | 'application';
}

export interface McdRelationshipOverride {
  cardinality?: string;
  sourceCardinality?: string;
  targetCardinality?: string;
  constraintName?: string;
}

export interface McdReportConfig {
  customTitle: string;
  customSubtitle: string;
  badgeText: string;
  organization: string;
  author: string;
  documentRef: string;
  customDate: string;
  logoLeft: string;
  logoRight: string;
  logoHeight: number;
  fontFamily: HtmlReportFontKey;
  themeMode: 'dark' | 'light';
  accentColor: string;
  businessOnly: boolean;
  excludedTables: string[];
  tableLabelOverrides: Record<string, string>;
  tableCommentOverrides: Record<string, string>;
  cardWidth: number;
  compactColumns: boolean;
  showDataTypes: boolean;
  showNotNull: boolean;
  showRowCounts: boolean;
  showServiceStrip: boolean;
  showLegend: boolean;
  showFilterBar: boolean;
  customRelationships: PostgresRelationship[];
  removedRelationshipIds: string[];
  relationshipOverrides: Record<string, McdRelationshipOverride>;
}

export function createDefaultMcdConfig(): McdReportConfig {
  return {
    customTitle: '',
    customSubtitle: '',
    badgeText: '',
    organization: '',
    author: '',
    documentRef: '',
    customDate: '',
    logoLeft: '',
    logoRight: '',
    logoHeight: 46,
    fontFamily: 'plus-jakarta',
    themeMode: 'dark',
    accentColor: '#3B82F6',
    businessOnly: true,
    excludedTables: [],
    tableLabelOverrides: {},
    tableCommentOverrides: {},
    cardWidth: 340,
    compactColumns: false,
    showDataTypes: true,
    showNotNull: true,
    showRowCounts: true,
    showServiceStrip: true,
    showLegend: true,
    showFilterBar: true,
    customRelationships: [],
    removedRelationshipIds: [],
    relationshipOverrides: {},
  };
}

export interface HtmlReportFontOption {
  key: HtmlReportFontKey;
  label: string;
  category: 'serif' | 'sans' | 'mono';
  cssStack: string;
  googleFontFamily?: string;
  offlineSafe: boolean;
}

export const HTML_REPORT_FONTS: HtmlReportFontOption[] = [
  {
    key: 'plus-jakarta',
    label: 'Plus Jakarta Sans (Moderne)',
    category: 'sans',
    cssStack: `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`,
    googleFontFamily: 'Plus+Jakarta+Sans:wght@400;500;600;700;800',
    offlineSafe: false,
  },
  {
    key: 'times-new-roman',
    label: 'Times New Roman (Classique / Officiel)',
    category: 'serif',
    cssStack: `'Times New Roman', Times, Georgia, serif`,
    offlineSafe: true,
  },
  {
    key: 'arial',
    label: 'Arial / Helvetica (Bureautique)',
    category: 'sans',
    cssStack: `Arial, Helvetica, sans-serif`,
    offlineSafe: true,
  },
  {
    key: 'calibri',
    label: 'Calibri / Segoe UI (Rapport Office)',
    category: 'sans',
    cssStack: `Calibri, 'Segoe UI', Candara, Arial, sans-serif`,
    offlineSafe: true,
  },
  {
    key: 'georgia',
    label: 'Georgia (Éditorial Serif)',
    category: 'serif',
    cssStack: `Georgia, 'Times New Roman', Times, serif`,
    offlineSafe: true,
  },
  {
    key: 'garamond',
    label: 'EB Garamond / Garamond (Académique)',
    category: 'serif',
    cssStack: `'EB Garamond', Garamond, 'Times New Roman', serif`,
    googleFontFamily: 'EB+Garamond:wght@400;500;600;700',
    offlineSafe: false,
  },
  {
    key: 'cambria',
    label: 'Cambria (Administratif)',
    category: 'serif',
    cssStack: `Cambria, Georgia, 'Times New Roman', serif`,
    offlineSafe: true,
  },
  {
    key: 'inter',
    label: 'Inter (Technique épuré)',
    category: 'sans',
    cssStack: `'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`,
    googleFontFamily: 'Inter:wght@400;500;600;700;800',
    offlineSafe: false,
  },
  {
    key: 'roboto',
    label: 'Roboto (Standard Web)',
    category: 'sans',
    cssStack: `'Roboto', Arial, sans-serif`,
    googleFontFamily: 'Roboto:wght@400;500;700',
    offlineSafe: false,
  },
  {
    key: 'jetbrains-mono',
    label: 'JetBrains Mono / Consolas (Technique)',
    category: 'mono',
    cssStack: `'JetBrains Mono', Consolas, 'Courier New', monospace`,
    googleFontFamily: 'JetBrains+Mono:wght@400;500;600;700',
    offlineSafe: false,
  },
];

export const PROFILE_RUBRIQUES_META: Array<{ key: ProfileRubriqueKey; labelFr: string; labelEn: string }> = [
  { key: 'service', labelFr: 'Service', labelEn: 'Service' },
  { key: 'tableName', labelFr: 'Table', labelEn: 'Table' },
  { key: 'nature', labelFr: 'Nature', labelEn: 'Nature' },
  { key: 'description', labelFr: 'Description fonctionnelle', labelEn: 'Functional description' },
  { key: 'purpose', labelFr: 'Finalité / rôle', labelEn: 'Purpose / role' },
  { key: 'technicalIdentifier', labelFr: 'Identifiant technique', labelEn: 'Technical identifier' },
  { key: 'identifiantMetier', labelFr: 'Identifiant métier', labelEn: 'Business identifier' },
  { key: 'transversal', labelFr: 'Caractère transversal', labelEn: 'Cross-service data' },
  { key: 'rattachement', labelFr: 'Rattachement', labelEn: 'Foreign Key Links' },
  { key: 'champsTemporels', labelFr: 'Champs temporels', labelEn: 'Temporal Fields' },
  { key: 'champsQuantitatifs', labelFr: 'Champs quantitatifs', labelEn: 'Quantitative Fields' },
  { key: 'nombreEnregistrements', labelFr: "Nombre d'enregistrements", labelEn: 'Record Count' },
  { key: 'controles', labelFr: 'Contrôles', labelEn: 'Integrity Controls' },
  { key: 'etatValidation', labelFr: 'État de validation', labelEn: 'Validation Status' },
];

export const PHYSICAL_COLUMNS_META: Array<{ key: PhysicalColumnKey; labelFr: string; labelEn: string }> = [
  { key: 'name', labelFr: 'Nom du Champ', labelEn: 'Field Name' },
  { key: 'dataType', labelFr: 'Type PostgreSQL', labelEn: 'PostgreSQL Type' },
  { key: 'isNullable', labelFr: 'Nullabilité', labelEn: 'Nullability' },
  { key: 'keys', labelFr: 'Contrainte / Clé', labelEn: 'Key / Constraint' },
  { key: 'defaultValue', labelFr: 'Valeur par Défaut', labelEn: 'Default Value' },
  { key: 'comment', labelFr: 'Description', labelEn: 'Description' },
];

export function createDefaultHtmlReportConfig(): HtmlReportConfig {
  return {
    fontFamily: 'times-new-roman',
    baseFontSize: 13,
    keepMonospaceForCode: true,
    accentColor: '#CE5311',
    density: 'compact',
    twoColumnProfile: true,
    header: {
      showHeader: true,
      layout: 'center',
      showBrandBadge: false,
      brandBadgeText: '',
      customTitle: '',
      customSubtitle: '',
      organization: '',
      author: '',
      documentRef: '',
      customDate: '',
      showServerVersion: true,
      showPrintButton: true,
      logoLeft: '',
      logoRight: '',
      logoHeight: 56,
      footerText: '',
    },
    sections: {
      kpis: true,
      typeDistribution: true,
      relationships: true,
      filterPanel: true,
      tableDescription: true,
      tableProfile: true,
      physicalFields: true,
    },
    profileRubriques: {
      service: true,
      tableName: true,
      nature: true,
      description: true,
      purpose: true,
      technicalIdentifier: true,
      identifiantMetier: true,
      transversal: true,
      rattachement: true,
      champsTemporels: true,
      champsQuantitatifs: true,
      nombreEnregistrements: true,
      controles: true,
      etatValidation: true,
    },
    customProfileRubriques: [],
    physicalColumns: {
      name: true,
      dataType: true,
      isNullable: true,
      keys: true,
      defaultValue: true,
      comment: true,
    },
    customSections: [],
    showCoverPage: true,
    excludeTechnicalTables: true,
    excludedTables: [],
    tableMetadata: {},
    columnMetadata: {},
    relationshipMetadata: {},
    manualRelationships: [],
  };
}

function sanitizeImageUrl(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\/[^\s"'<>]+$/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function sanitizeHexColor(hex: string, fallback = '#CE5311'): string {
  return /^#[0-9a-fA-F]{6}$/.test((hex || '').trim()) ? hex.trim() : fallback;
}

/**
 * Generates an executive, publication-grade standalone HTML Data Dictionary Report.
 * Supports French ('fr') or English ('en'), plus full customization of sections,
 * profile rubriques, custom rubriques, editable header with logos, and font selection
 * (including Times New Roman).
 */
export function generateStandaloneHtmlReport(
  schema: PostgresDatabaseSchema,
  lang: 'fr' | 'en' = 'fr',
  userConfig?: Partial<HtmlReportConfig>
): string {
  const defaults = createDefaultHtmlReportConfig();
  const cfg: HtmlReportConfig = {
    ...defaults,
    ...userConfig,
    header: { ...defaults.header, ...(userConfig?.header || {}) },
    sections: { ...defaults.sections, ...(userConfig?.sections || {}) },
    profileRubriques: { ...defaults.profileRubriques, ...(userConfig?.profileRubriques || {}) },
    physicalColumns: { ...defaults.physicalColumns, ...(userConfig?.physicalColumns || {}) },
    customProfileRubriques: userConfig?.customProfileRubriques ?? defaults.customProfileRubriques,
    customSections: userConfig?.customSections ?? defaults.customSections,
    excludeTechnicalTables: userConfig?.excludeTechnicalTables ?? defaults.excludeTechnicalTables,
    excludedTables: userConfig?.excludedTables ?? defaults.excludedTables,
    tableMetadata: userConfig?.tableMetadata ?? defaults.tableMetadata,
    columnMetadata: userConfig?.columnMetadata ?? defaults.columnMetadata,
    relationshipMetadata: userConfig?.relationshipMetadata ?? defaults.relationshipMetadata,
    manualRelationships: userConfig?.manualRelationships ?? defaults.manualRelationships,
  };

  const isFr = lang === 'fr';
  const generatedTimeStr = cfg.header.customDate.trim() || new Date(schema.generatedAt).toUTCString();
  const displayTitle = cfg.header.customTitle.trim() || schema.databaseName;
  const pageTitle = cfg.header.customTitle.trim()
    ? cfg.header.customTitle.trim()
    : isFr
    ? `Dictionnaire de Données & Architecture PostgreSQL - ${schema.databaseName}`
    : `PostgreSQL Data Dictionary & Schema Architecture - ${schema.databaseName}`;

  const fontOption = HTML_REPORT_FONTS.find(f => f.key === cfg.fontFamily) || HTML_REPORT_FONTS[0];
  const baseFontSize = Math.min(18, Math.max(11, Math.round(cfg.baseFontSize || 14)));
  const logoHeight = Math.min(120, Math.max(28, Math.round(cfg.header.logoHeight || 56)));
  const accentColor = sanitizeHexColor(cfg.accentColor, '#CE5311');
  const safeLogoLeft = sanitizeImageUrl(cfg.header.logoLeft);
  const safeLogoRight = sanitizeImageUrl(cfg.header.logoRight);

  // Build Google Fonts link only if needed
  const googleFontsNeeded: string[] = [];
  if (fontOption.googleFontFamily) googleFontsNeeded.push(fontOption.googleFontFamily);
  if (cfg.keepMonospaceForCode && fontOption.key !== 'jetbrains-mono') {
    googleFontsNeeded.push('JetBrains+Mono:wght@400;500;600;700');
  }
  const googleFontsLink = googleFontsNeeded.length > 0
    ? `  <link rel="preconnect" href="https://fonts.googleapis.com">\n  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n  <link href="https://fonts.googleapis.com/css2?${googleFontsNeeded.map(f => `family=${f}`).join('&')}&display=swap" rel="stylesheet">`
    : '';

  const monoStack = cfg.keepMonospaceForCode
    ? `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
    : fontOption.cssStack;

  const allInputTables = schema.tables || [];
  const excludedTables = new Set(cfg.excludedTables);
  const allTables = allInputTables.filter(table =>
    !excludedTables.has(getTableMetadataKey(table)) &&
    !(cfg.excludeTechnicalTables && !isBusinessTable(table))
  );
  const resolveTable = createTableReferenceResolver(allTables);
  const getRelSourceKey = (rel: PostgresRelationship): string => {
    const resolved = resolveTable(rel.sourceTable);
    return resolved
      ? getTableMetadataKey(resolved).toLowerCase()
      : stripTableRefQuotes(rel.sourceTable).toLowerCase();
  };
  const getRelTargetKey = (rel: PostgresRelationship): string => {
    const resolved = resolveTable(rel.targetTable);
    return resolved
      ? getTableMetadataKey(resolved).toLowerCase()
      : stripTableRefQuotes(rel.targetTable).toLowerCase();
  };
  const findRelMetadata = (rel: PostgresRelationship): HtmlRelationshipMetadata | undefined => {
    const direct = cfg.relationshipMetadata[getRelationshipMetadataKey(rel)];
    if (direct) return direct;
    const srcTable = resolveTable(rel.sourceTable);
    const tgtTable = resolveTable(rel.targetTable);
    if (srcTable && tgtTable) {
      const qualifiedKey = `${getTableMetadataKey(srcTable)}.${rel.sourceColumn}->${getTableMetadataKey(tgtTable)}.${rel.targetColumn}`;
      if (cfg.relationshipMetadata[qualifiedKey]) return cfg.relationshipMetadata[qualifiedKey];
      const unqualifiedKey = `${srcTable.name}.${rel.sourceColumn}->${tgtTable.name}.${rel.targetColumn}`;
      if (cfg.relationshipMetadata[unqualifiedKey]) return cfg.relationshipMetadata[unqualifiedKey];
    }
    return undefined;
  };

  const effectiveRelationships = collectEffectiveRelationships(
    allTables,
    schema.relationships || [],
    cfg.manualRelationships || []
  );
  const allRelationships = effectiveRelationships
    .filter(rel => Boolean(resolveTable(rel.sourceTable) && resolveTable(rel.targetTable)))
    .map(rel => {
      const metadata = findRelMetadata(rel);
      return metadata ? {
        ...rel,
        nature: metadata.nature ?? rel.nature,
        cardinality: (metadata.cardinality || rel.cardinality || undefined) as PostgresRelationship['cardinality'],
        sourceCardinality: metadata.sourceCardinality || rel.sourceCardinality || undefined,
        targetCardinality: metadata.targetCardinality || rel.targetCardinality || undefined,
        mandatory: metadata.mandatory ?? rel.mandatory,
        management: metadata.management || rel.management,
      } : rel;
    });
  const reportSummary = {
    totalTables: allTables.length,
    totalRecords: allTables.reduce((sum, table) => sum + Math.max(0, table.estimatedRows || 0), 0),
    totalColumns: allTables.reduce((sum, table) => sum + (table.columns || []).length, 0),
    totalRelationships: allRelationships.length,
    totalSpatialTables: allTables.filter(isTableSpatial).length,
    dataTypesDistribution: allTables.reduce((distribution, table) => {
      for (const column of table.columns || []) {
        const category = categorizeDataType(normalizeToPostgresType(column.dataType || 'text'), column.name);
        distribution[category] = (distribution[category] || 0) + 1;
      }
      return distribution;
    }, {} as Record<string, number>),
  };
  const reportSchema: PostgresDatabaseSchema = {
    ...schema,
    tables: allTables,
    relationships: allRelationships,
    summary: reportSummary,
  };
  const tableAnchorId = (table: PostgresTableSchema) =>
    `tbl-${getTableMetadataKey(table).toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}`;
  const uniqueSchemas = Array.from(new Set(allTables.map(t => t.schema || 'public'))).sort();
  const uniqueFamilies = Array.from(new Set(allTables.map(t =>
    classifyTableFamily(t, allTables, lang, cfg.tableMetadata[getTableMetadataKey(t)]?.service)
  ))).sort();
  const tableFamilyFor = (table: PostgresTableSchema) =>
    classifyTableFamily(table, allTables, lang, cfg.tableMetadata[getTableMetadataKey(table)]?.service);
  const serviceGroups = uniqueFamilies.map((name, index) => {
    const groupTables = allTables.filter(table => tableFamilyFor(table) === name);
    const tableKeys = new Set(groupTables.map(table => getTableMetadataKey(table).toLowerCase()));
    const outgoingRelationships = allRelationships.filter(rel => tableKeys.has(getRelSourceKey(rel)));
    const incomingRelationships = allRelationships.filter(
      rel => !tableKeys.has(getRelSourceKey(rel)) && tableKeys.has(getRelTargetKey(rel))
    );
    const connectedRelationships = [...outgoingRelationships, ...incomingRelationships];
    const crossServiceRelationships = connectedRelationships.filter(
      rel => !(tableKeys.has(getRelSourceKey(rel)) && tableKeys.has(getRelTargetKey(rel)))
    ).length;
    return {
      name,
      index: index + 1,
      tables: groupTables,
      tableKeys,
      relationshipCount: connectedRelationships.length,
      spatialCount: groupTables.filter(isTableSpatial).length,
      crossServiceRelationships,
    };
  });

  const spatialTableCount = allTables.filter(t => isTableSpatial(t)).length;
  const hasArcGisRelationships = allRelationships.some(rel => rel.management === 'arcgis');

  const i18n = {
    brand: cfg.header.brandBadgeText.trim() || (isFr ? 'OmniGeo • Dictionnaire PostgreSQL' : 'OmniGeo • PostgreSQL Data Dictionary'),
    desc: cfg.header.customSubtitle.trim() || schema.description || (isFr
      ? 'Rapport architectural complet de la base de données relationnelle et spatiale.'
      : 'Comprehensive architectural report of the relational and spatial database schema.'),
    printBtn: isFr ? 'Imprimer / PDF' : 'Print / PDF',
    viewMpdBtn: isFr ? 'Schéma MPD' : 'MPD Schema',
    genAt: isFr ? 'Date :' : 'Date:',
    serverVer: isFr ? 'Version serveur :' : 'Server version:',
    orgLabel: isFr ? 'Organisation :' : 'Organization:',
    authorLabel: isFr ? 'Auteur :' : 'Author:',
    refLabel: isFr ? 'Référence :' : 'Reference:',
    kpiTables: isFr ? 'Tables Base' : 'Total Tables',
    kpiTablesSub: isFr ? 'Tables inventoriées' : 'Inventoried tables',
    kpiSpatial: isFr ? 'Couches Spatiales' : 'Spatial Layers',
    kpiSpatialSub: isFr ? 'PostGIS & ArcGIS (shape/geom)' : 'PostGIS & ArcGIS (shape/geom)',
    kpiRecords: isFr ? 'Enregistrements' : 'Total Records',
    kpiRecordsSub: isFr ? 'Volume estimé' : 'Estimated rows',
    kpiCols: isFr ? 'Colonnes' : 'Total Columns',
    kpiColsSub: isFr ? 'Attributs & géométries' : 'Typed attributes',
    kpiRels: hasArcGisRelationships
      ? (isFr ? 'Relations (ArcGIS)' : 'ArcGIS Relationships')
      : (isFr ? 'Relations (FK)' : 'Foreign Keys'),
    kpiRelsSub: hasArcGisRelationships
      ? (isFr ? 'Classes de relation recensées' : 'Relationship classes found')
      : (isFr ? "Intégrité référentielle" : 'Referential links'),
    kpiServices: isFr ? 'Services' : 'Services',
    kpiServicesSub: isFr ? 'Groupes métier documentés' : 'Documented business groups',
    distLabel: isFr ? 'Distribution des Types PostgreSQL :' : 'PostgreSQL Canonical Types Distribution:',
    relSectionTitle: isFr ? 'Matrice des Relations & Clés Étrangères' : 'Relational Model & Foreign Keys Matrix',
    relSectionSub: isFr ? 'Liaisons référentielles et intégrité entre les tables' : 'Referential integrity links and constraint mapping',
    activeLinks: isFr ? 'liaisons actives' : 'active relationships',
    thConstraint: isFr ? 'Classe de relation / Référence' : 'Relationship class / Reference',
    thSource: isFr ? 'Table et champ d’origine' : 'Source table and field',
    thCard: isFr ? 'Cardinalité' : 'Cardinality',
    thTarget: isFr ? 'Table et champ de destination' : 'Target table and field',
    thRule: isFr ? "Règle d'Intégrité" : 'Integrity Rule',
    noRels: isFr ? 'Aucune relation métier documentée.' : 'No business relationships documented.',
    catSectionTitle: isFr ? 'Catalogue & Dictionnaire des Tables' : 'Tables & Columns Data Dictionary',
    catSectionSub: isFr ? 'Recherche avancée et fiches détaillées par table' : 'Advanced filtering and detailed specifications per table',
    docTables: isFr ? 'tables documentées' : 'documented tables',
    searchPlaceholder: isFr ? 'Rechercher par table, colonne, type PostgreSQL, commentaire ou FK...' : 'Search by table, column, PostgreSQL type, comment or FK...',
    thColName: isFr ? 'Nom du Champ' : 'Field Name',
    thColType: isFr ? 'Type PostgreSQL' : 'PostgreSQL Type',
    thNullable: isFr ? 'Nullabilité' : 'Nullability',
    thKeys: isFr ? 'Contrainte / Clé' : 'Key / Constraint',
    thDefault: isFr ? 'Valeur par Défaut' : 'Default Value',
    thDesc: isFr ? 'Description' : 'Description',
    fieldsWord: isFr ? 'champs' : 'columns',
    recordsWord: isFr ? 'enregistrements' : 'records',
    spatialBadgePostgis: isFr ? 'COUCHE POSTGIS' : 'POSTGIS LAYER',
    spatialBadgeArcgis: isFr ? 'SPATIAL ARCGIS' : 'ARCGIS SPATIAL',
    techBadge: isFr ? 'TECHNIQUE' : 'SYSTEM',
  };

  // Determine active physical columns
  const activePhysCols: PhysicalColumnKey[] = (
    ['name', 'dataType', 'isNullable', 'keys', 'defaultValue', 'comment'] as PhysicalColumnKey[]
  ).filter(k => cfg.physicalColumns[k]);
  if (activePhysCols.length === 0) activePhysCols.push('name');

  const physColHeaderMap: Record<PhysicalColumnKey, { label: string; alignCenter?: boolean }> = {
    name: { label: i18n.thColName },
    dataType: { label: i18n.thColType },
    isNullable: { label: i18n.thNullable, alignCenter: true },
    keys: { label: i18n.thKeys },
    defaultValue: { label: i18n.thDefault },
    comment: { label: i18n.thDesc },
  };

  const activeCustomProfileRubriques = (cfg.customProfileRubriques || []).filter(
    r => r.enabled && r.label.trim().length > 0
  );

  const showBothTableBlocks = cfg.sections.tableProfile && cfg.sections.physicalFields;

  // Tables catalog rows
  const tablesHtml = serviceGroups.map(group => {
    const groupCardsHtml = group.tables.map(table => {
    const tableMetadata = cfg.tableMetadata[getTableMetadataKey(table)];
    const tableFamily = classifyTableFamily(table, allTables, lang, tableMetadata?.service);
    const isBiz = isBusinessTable(table);
    const spatialEngine = detectSpatialProvider(table);
    const tableIsSpatial = table.isSpatial || spatialEngine !== null;

    const columnsHtml = (table.columns || []).map(col => {
      const canonicalType = normalizeToPostgresType(col.dataType || 'text');
      const colSpatial = isSpatialColumn(col);
      const colArcgis = spatialEngine === 'arcgis' ||
        /st_geometry|esri_geometry|sde\./i.test(col.dataType || '');
      const category = categorizeDataType(canonicalType, col.name);
      const pkBadge = col.isPrimaryKey ? `<span class="badge badge-pk">PK</span>` : '';
      const fkBadge = col.isForeignKey && col.foreignKeyTarget
        ? `<span class="badge badge-fk" title="Liaison vers ${escapeHtml(col.foreignKeyTarget.table)}.${escapeHtml(col.foreignKeyTarget.column)}">FK &rarr; ${escapeHtml(col.foreignKeyTarget.table)}</span>`
        : '';
      const geomBadge = colSpatial
        ? `<span class="badge badge-geom" title="${colArcgis ? 'ArcGIS / GIS Geometry Field' : 'PostGIS Geometry'}">${colArcgis ? 'ARCGIS GEOM' : `${escapeHtml(col.geometryType || 'GEOMETRY')}${col.srid ? ` (${col.srid})` : ''}`}</span>`
        : '';

      const nullBadge = col.isNullable
        ? `<span class="nullable-tag tag-null">NULL</span>`
        : `<span class="nullable-tag tag-notnull">NOT NULL</span>`;

      const fkText = col.foreignKeyTarget ? `${col.foreignKeyTarget.table}.${col.foreignKeyTarget.column}` : '';
      const columnMetadata = cfg.columnMetadata[getColumnMetadataKey(table, col.name)];
      const columnDescription = [
        columnMetadata?.description || col.comment || '',
        columnMetadata?.unit ? `${isFr ? 'Unité' : 'Unit'}: ${columnMetadata.unit}` : '',
        columnMetadata?.valueDomain ? `${isFr ? 'Domaine' : 'Domain'}: ${columnMetadata.valueDomain}` : '',
        columnMetadata?.businessRule ? `${isFr ? 'Règle métier' : 'Business rule'}: ${columnMetadata.businessRule}` : '',
        columnMetadata?.relatedTable ? `${isFr ? 'Rattachement' : 'Reference'}: ${columnMetadata.relatedTable}${columnMetadata.relatedField ? `.${columnMetadata.relatedField}` : ''}` : '',
      ].filter(Boolean).join(' — ');

      const cellMap: Record<PhysicalColumnKey, string> = {
        name: `<td class="col-name font-mono font-bold" title="${escapeHtml(col.name)}">${escapeHtml(col.name)}</td>`,
        dataType: `<td class="col-type-cell" title="${escapeHtml(canonicalType)}"><span class="type-badge font-mono">${escapeHtml(canonicalType)}</span></td>`,
        isNullable: `<td class="text-center">${nullBadge}</td>`,
        keys: `<td><div class="badges-row">${pkBadge}${fkBadge}${geomBadge}</div></td>`,
        defaultValue: `<td class="col-default font-mono" title="${col.defaultValue ? escapeHtml(col.defaultValue) : ''}">${col.defaultValue ? escapeHtml(col.defaultValue) : '<span class="text-subtle">&mdash;</span>'}</td>`,
        comment: `<td class="col-comment" title="${columnDescription ? escapeHtml(columnDescription) : ''}">${columnDescription ? escapeHtml(columnDescription) : '<span class="text-subtle">&mdash;</span>'}</td>`,
      };

      return `
        <tr class="col-row"
            data-colname="${escapeHtml((col.name || '').toLowerCase())}"
            data-coltype="${escapeHtml(canonicalType.toLowerCase())}"
            data-category="${escapeHtml(category)}"
            data-pk="${col.isPrimaryKey ? '1' : '0'}"
            data-fk="${col.isForeignKey ? '1' : '0'}"
            data-notnull="${!col.isNullable ? '1' : '0'}"
            data-comment="${escapeHtml((col.comment || '').toLowerCase())}"
            data-fktarget="${escapeHtml(fkText.toLowerCase())}">
          ${activePhysCols.map(k => cellMap[k]).join('\n          ')}
        </tr>
      `;
    }).join('\n');

    const profile = computeTableProfile(table, reportSchema, lang, tableMetadata);

    // Build profile rubriques rows based on config
    const builtInProfileRows: Array<{ key: ProfileRubriqueKey; label: string; value: string; valueClass?: string }> = [
      { key: 'service', label: isFr ? 'Service' : 'Service', value: profile.service },
      { key: 'tableName', label: isFr ? 'Table' : 'Table', value: profile.tableName, valueClass: 'font-mono font-bold' },
      { key: 'nature', label: isFr ? 'Nature' : 'Nature', value: profile.nature },
      { key: 'description', label: isFr ? 'Description fonctionnelle' : 'Functional description', value: profile.description },
      { key: 'purpose', label: isFr ? 'Finalité / rôle' : 'Purpose / role', value: profile.purpose },
      { key: 'technicalIdentifier', label: isFr ? 'Identifiant technique' : 'Technical identifier', value: profile.technicalIdentifier, valueClass: 'font-mono' },
      { key: 'identifiantMetier', label: isFr ? 'Identifiant métier' : 'Business identifier', value: profile.identifiantMetier, valueClass: 'font-mono font-bold text-accent' },
      { key: 'transversal', label: isFr ? 'Caractère transversal' : 'Cross-service data', value: profile.transversal },
      { key: 'rattachement', label: isFr ? 'Rattachement' : 'Foreign Key Links', value: profile.rattachement, valueClass: 'font-mono' },
      { key: 'champsTemporels', label: isFr ? 'Champs temporels' : 'Temporal Fields', value: profile.champsTemporels, valueClass: 'font-mono' },
      { key: 'champsQuantitatifs', label: isFr ? 'Champs quantitatifs' : 'Quantitative Fields', value: profile.champsQuantitatifs, valueClass: 'font-mono' },
      { key: 'nombreEnregistrements', label: isFr ? "Nombre d'enregistrements" : 'Record Count', value: profile.nombreEnregistrements, valueClass: 'font-mono' },
      { key: 'controles', label: isFr ? 'Contrôles' : 'Integrity Controls', value: profile.controles },
      { key: 'etatValidation', label: isFr ? 'État de validation' : 'Validation Status', value: profile.etatValidation },
    ];

    const allProfileItems: Array<{ label: string; valueHtml: string; valueClass?: string }> = [
      ...builtInProfileRows
        .filter(row => cfg.profileRubriques[row.key])
        .map(row => ({
          label: row.label,
          valueHtml: row.value ? escapeHtml(row.value) : '<span class="text-subtle">&mdash;</span>',
          valueClass: row.valueClass,
        })),
      ...activeCustomProfileRubriques.map(custom => ({
        label: custom.label,
        valueHtml: custom.value.trim() ? escapeHtml(custom.value) : '<span class="text-subtle">&mdash;</span>',
      })),
    ];

    let profileTableHtml = '';
    if (cfg.twoColumnProfile && allProfileItems.length > 1) {
      const pairedRows: string[] = [];
      for (let i = 0; i < allProfileItems.length; i += 2) {
        const left = allProfileItems[i];
        const right = allProfileItems[i + 1];
        pairedRows.push(`
                <tr>
                  <td class="fiche-label-2col">${escapeHtml(left.label)}</td>
                  <td class="fiche-value-2col${left.valueClass ? ` ${left.valueClass}` : ''}">${left.valueHtml}</td>
                  ${right
                    ? `<td class="fiche-label-2col fiche-col-divider">${escapeHtml(right.label)}</td>
                  <td class="fiche-value-2col${right.valueClass ? ` ${right.valueClass}` : ''}">${right.valueHtml}</td>`
                    : `<td class="fiche-label-2col fiche-col-divider"></td><td class="fiche-value-2col"></td>`}
                </tr>`);
      }
      profileTableHtml = `
            <table class="fiche-table fiche-table-2col">
              <tbody>
                ${pairedRows.join('\n')}
              </tbody>
            </table>`;
    } else {
      const singleRows = allProfileItems
        .map(item => `
                <tr>
                  <td class="fiche-label">${escapeHtml(item.label)}</td>
                  <td class="fiche-value${item.valueClass ? ` ${item.valueClass}` : ''}">${item.valueHtml}</td>
                </tr>`)
        .join('\n');
      profileTableHtml = `
            <table class="fiche-table">
              <thead>
                <tr>
                  <th class="fiche-th-label">${isFr ? 'Rubrique' : 'Property'}</th>
                  <th class="fiche-th-value">${isFr ? 'Spécification / Valeur' : 'Specification / Value'}</th>
                </tr>
              </thead>
              <tbody>
                ${singleRows}
              </tbody>
            </table>`;
    }

    const profileBlockHtml = (cfg.sections.tableProfile && allProfileItems.length > 0) ? `
          <!-- Fiche descriptive par table -->
          <div class="fiche-box">
            <div class="fiche-box-title">${showBothTableBlocks ? '1- ' : ''}${isFr ? `Fiche descriptive : ${escapeHtml(table.name)}` : `Table Profile: ${escapeHtml(table.name)}`}</div>
            ${profileTableHtml}
          </div>` : '';

    const physicalBlockHtml = cfg.sections.physicalFields ? `
          <!-- Structure physique des champs -->
          <div class="fiche-box-title physical-title">${showBothTableBlocks ? '2- ' : ''}${isFr ? `Structure physique des champs : ${escapeHtml(table.name)}` : `Physical Fields Structure: ${escapeHtml(table.name)}`}</div>
          <div class="table-wrap table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  ${activePhysCols.map(k => {
                    const meta = physColHeaderMap[k];
                    return `<th${meta.alignCenter ? ' class="text-center"' : ''}>${escapeHtml(meta.label)}</th>`;
                  }).join('\n                  ')}
                </tr>
              </thead>
              <tbody>
                ${columnsHtml}
              </tbody>
            </table>
          </div>` : '';

    const currentTableKey = getTableMetadataKey(table).toLowerCase();
    const tableOutgoingRels = allRelationships.filter(rel => getRelSourceKey(rel) === currentTableKey);
    const tableIncomingRels = allRelationships.filter(
      rel => getRelTargetKey(rel) === currentTableKey && getRelSourceKey(rel) !== currentTableKey
    );
    const tableRelCount = tableOutgoingRels.length + tableIncomingRels.length;

    const tableRelationsStripHtml = (cfg.sections.relationships && tableRelCount > 0) ? `
          <div class="table-rels-strip">
            <span class="table-rels-label">${isFr ? `Relations (${tableRelCount})` : `Relationships (${tableRelCount})`} :</span>
            ${tableOutgoingRels.map(rel => {
              const targetTableObj = resolveTable(rel.targetTable);
              const targetLabel = targetTableObj ? `${targetTableObj.name}.${rel.targetColumn}` : `${rel.targetTable}.${rel.targetColumn}`;
              const cardText = rel.cardinality ? ` [${rel.cardinality}]` : '';
              const inner = `FK ${escapeHtml(rel.sourceColumn)} &rarr; ${escapeHtml(targetLabel)}${escapeHtml(cardText)}`;
              return targetTableObj
                ? `<a class="table-rel-chip table-rel-out" href="#${escapeHtml(tableAnchorId(targetTableObj))}">${inner}</a>`
                : `<span class="table-rel-chip table-rel-out">${inner}</span>`;
            }).join('')}
            ${tableIncomingRels.map(rel => {
              const sourceTableObj = resolveTable(rel.sourceTable);
              const sourceLabel = sourceTableObj ? `${sourceTableObj.name}.${rel.sourceColumn}` : `${rel.sourceTable}.${rel.sourceColumn}`;
              const cardText = rel.cardinality ? ` [${rel.cardinality}]` : '';
              const inner = `&larr; ${escapeHtml(sourceLabel)} &rarr; ${escapeHtml(rel.targetColumn)}${escapeHtml(cardText)}`;
              return sourceTableObj
                ? `<a class="table-rel-chip table-rel-in" href="#${escapeHtml(tableAnchorId(sourceTableObj))}">${inner}</a>`
                : `<span class="table-rel-chip table-rel-in">${inner}</span>`;
            }).join('')}
          </div>` : '';

    return `
      <section class="table-card"
               id="${escapeHtml(tableAnchorId(table))}"
               data-schema="${escapeHtml((table.schema || 'public').toLowerCase())}"
               data-family="${escapeHtml(tableFamily)}"
               data-spatial="${tableIsSpatial ? '1' : '0'}"
               data-business="${isBiz ? '1' : '0'}"
               data-rows="${table.estimatedRows || 0}"
               data-comment="${escapeHtml((table.comment || '').toLowerCase())}">
        <div class="table-card-header" onclick="toggleCardBody(this)">
          <div class="table-title-group">
            <span class="schema-badge font-mono">${escapeHtml(table.schema || 'public')}</span>
            <h3 class="table-name font-mono" title="${escapeHtml(table.name)}">${escapeHtml(table.name)}</h3>
            <span class="family-pill">${escapeHtml(tableFamily)}</span>
            ${spatialEngine === 'postgis' ? `<span class="badge badge-postgis">${i18n.spatialBadgePostgis}</span>` : ''}
            ${spatialEngine === 'arcgis' ? `<span class="badge badge-arcgis">${i18n.spatialBadgeArcgis}</span>` : ''}
            ${!isBiz ? `<span class="badge" style="background:#F1F5F9;color:#475569;border:1px solid #CBD5E1;">${i18n.techBadge}</span>` : ''}
          </div>
          <div class="table-meta-row font-mono">
            <span><strong>${(table.columns || []).length}</strong> ${i18n.fieldsWord}</span>
            <span class="meta-sep">&bull;</span>
            <span><strong>${tableRelCount}</strong> ${isFr ? (tableRelCount > 1 ? 'relations' : 'relation') : (tableRelCount !== 1 ? 'relationships' : 'relationship')}</span>
            <span class="meta-sep">&bull;</span>
            <span><strong>${(table.estimatedRows || 0).toLocaleString()}</strong> ${i18n.recordsWord}</span>
            ${table.sizeFormatted ? `<span class="meta-sep">&bull;</span><span>${escapeHtml(table.sizeFormatted)}</span>` : ''}
            <span class="collapse-chevron" style="margin-left:6px; font-weight:700; opacity:0.6;">&#9662;</span>
          </div>
        </div>
        <div class="table-card-body">
          ${cfg.sections.tableDescription && table.comment ? `<p class="table-description">${escapeHtml(table.comment)}</p>` : ''}
          ${tableRelationsStripHtml}
          ${profileBlockHtml}
          ${physicalBlockHtml}
        </div>
      </section>
    `;
    }).join('\n');
    const groupStats = isFr
      ? `${group.tables.length} tables · ${group.spatialCount} couches spatiales · ${group.relationshipCount} relations`
      : `${group.tables.length} tables · ${group.spatialCount} spatial layers · ${group.relationshipCount} relationships`;
    return `
      <section class="service-group" data-family="${escapeHtml(group.name)}">
        <div class="service-group-header">
          <span class="svc-num">S${group.index}</span>
          <div class="service-group-title">
            <h3>${escapeHtml(group.name)}</h3>
            <span class="svc-stats">${groupStats}${group.crossServiceRelationships
              ? ` · ${group.crossServiceRelationships} ${isFr ? 'liens inter-services' : 'cross-service links'}`
              : ''}</span>
          </div>
        </div>
        ${groupCardsHtml}
      </section>`;
  }).join('\n');

  // Relationships table
  const renderRelationshipRow = (rel: PostgresRelationship) => `
    <tr>
      <td class="font-mono text-muted" title="${escapeHtml(rel.constraintName)}">${escapeHtml(rel.constraintName)}<br><span class="text-subtle">${escapeHtml(rel.management === 'application' ? (isFr ? 'Logique applicative' : 'Application logic') : rel.management === 'arcgis' ? 'ArcGIS' : rel.constraintName.startsWith('manual_') ? (isFr ? 'Relation documentée' : 'Documented relationship') : 'SQL FK')}</span></td>
      <td class="font-mono font-bold" title="${escapeHtml(rel.sourceTable)}.${escapeHtml(rel.sourceColumn)}">
        ${escapeHtml(rel.sourceTable)}.<span class="text-accent">${escapeHtml(rel.sourceColumn)}</span>
      </td>
      <td class="text-center">
        <span class="cardinality-chip font-mono">${escapeHtml(rel.sourceCardinality || (isFr ? 'À valider' : 'Validate'))} &rarr; ${escapeHtml(rel.cardinality || (isFr ? 'À valider' : 'Validate'))} &rarr; ${escapeHtml(rel.targetCardinality || (isFr ? 'À valider' : 'Validate'))}</span><br><span class="text-subtle">${rel.mandatory == null ? (isFr ? 'Obligation à valider' : 'Obligation to validate') : rel.mandatory ? (isFr ? 'Obligatoire' : 'Required') : (isFr ? 'Facultatif' : 'Optional')}${rel.nature ? ` · ${escapeHtml(rel.nature)}` : ''}</span>
      </td>
      <td class="font-mono font-bold" title="${escapeHtml(rel.targetTable)}.${escapeHtml(rel.targetColumn)}">
        ${escapeHtml(rel.targetTable)}.<span class="text-success">${escapeHtml(rel.targetColumn)}</span>
      </td>
      <td class="font-mono text-muted">${rel.deleteRule ? `ON DELETE ${escapeHtml(rel.deleteRule)}` : rel.management === 'application' || rel.management === 'arcgis' || rel.constraintName.startsWith('manual_') ? (isFr ? 'Hors contrainte SQL' : 'No SQL constraint') : '—'}</td>
    </tr>
  `;
  const allGroupedTableKeys = new Set(serviceGroups.flatMap(g => Array.from(g.tableKeys)));
  const relsHtml = allRelationships.length > 0
    ? [
        ...serviceGroups.map(group => {
          const groupRelationships = allRelationships.filter(rel =>
            group.tableKeys.has(getRelSourceKey(rel))
          );
          if (!groupRelationships.length) return '';
          return `
            <tr class="rel-svc-row"><td colspan="5">${escapeHtml(group.name)} — ${groupRelationships.length} ${isFr ? 'relation(s)' : 'relationship(s)'}</td></tr>
            ${groupRelationships.map(renderRelationshipRow).join('\n')}`;
        }),
        (() => {
          const ungroupedRels = allRelationships.filter(rel => !allGroupedTableKeys.has(getRelSourceKey(rel)));
          if (!ungroupedRels.length) return '';
          return `
            <tr class="rel-svc-row"><td colspan="5">${isFr ? 'Autres relations' : 'Other relationships'} — ${ungroupedRels.length}</td></tr>
            ${ungroupedRels.map(renderRelationshipRow).join('\n')}`;
        })(),
      ].join('\n')
    : `<tr><td colspan="5" class="text-center text-muted" style="padding: 24px;">${i18n.noRels}</td></tr>`;

  // Type breakdown cards
  const typeDistributionHtml = Object.entries(reportSummary.dataTypesDistribution).map(([category, count]) => `
    <div class="dist-item">
      <span class="dist-name font-mono">${escapeHtml(category)}</span>
      <span class="dist-count font-mono font-bold">${count}</span>
    </div>
  `).join('\n');

  // Custom free-text sections (top & bottom)
  const renderCustomSection = (sec: CustomReportSection) => {
    const paragraphs = (sec.content || '')
      .split(/\n{2,}/)
      .map(p => p.trim())
      .filter(Boolean)
      .map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
      .join('\n');
    return `
    <section class="custom-section-card">
      <h2 class="custom-section-title">${escapeHtml(sec.title)}</h2>
      <div class="custom-section-body">${paragraphs || `<p class="text-subtle">&mdash;</p>`}</div>
    </section>`;
  };

  const topCustomSectionsHtml = (cfg.customSections || [])
    .filter(s => s.enabled && s.position === 'top' && s.title.trim())
    .map(renderCustomSection)
    .join('\n');

  const bottomCustomSectionsHtml = (cfg.customSections || [])
    .filter(s => s.enabled && s.position === 'bottom' && s.title.trim())
    .map(renderCustomSection)
    .join('\n');

  const tocHtml = allTables.length ? `
    <nav class="report-toc" aria-label="${isFr ? 'Table des matières' : 'Table of contents'}">
      <h2 class="section-title">${isFr ? 'Table des matières — regroupée par service' : 'Table of contents — grouped by service'}</h2>
      <p class="toc-legend">${isFr
        ? '↑ = tables parentes référencées · ↓ = tables enfants qui référencent cette table. Les couches sont issues des classes d’entités ArcGIS.'
        : '↑ = referenced parent tables · ↓ = child tables referencing this table. Layers are identified from ArcGIS feature classes.'}</p>
      ${serviceGroups.map(group => `
        <div class="toc-svc">
          <h3><span class="svc-num">S${group.index}</span>${escapeHtml(group.name)}
            <span class="svc-stats">${group.tables.length} ${isFr ? 'tables' : 'tables'} · ${group.spatialCount} ${isFr ? 'couches spatiales' : 'spatial layers'} · ${group.relationshipCount} ${isFr ? 'relations' : 'relationships'}</span>
          </h3>
          <ol>${group.tables.map(table => {
            const tableKey = getTableMetadataKey(table).toLowerCase();
            const parentCount = new Set(allRelationships
              .filter(rel => getRelSourceKey(rel) === tableKey)
              .map(rel => getRelTargetKey(rel))).size;
            const childCount = new Set(allRelationships
              .filter(rel => getRelTargetKey(rel) === tableKey)
              .map(rel => getRelSourceKey(rel))).size;
            const tableKind = isTableSpatial(table) ? (isFr ? 'Couche' : 'Layer') : (isFr ? 'Table' : 'Table');
            return `<li><a href="#${escapeHtml(tableAnchorId(table))}">${escapeHtml(table.schema || 'public')}.${escapeHtml(table.name)}</a>
              <span class="toc-tag">${tableKind} · ↑${parentCount} ↓${childCount}</span>
            </li>`;
          }).join('')}
          </ol>
        </div>`).join('')}
    </nav>` : '';

  // Header metadata items
  const headerMetaItems: string[] = [];
  if (cfg.header.organization.trim()) {
    headerMetaItems.push(`<span>${escapeHtml(i18n.orgLabel)} <strong>${escapeHtml(cfg.header.organization.trim())}</strong></span>`);
  }
  if (cfg.header.author.trim()) {
    headerMetaItems.push(`<span>${escapeHtml(i18n.authorLabel)} <strong>${escapeHtml(cfg.header.author.trim())}</strong></span>`);
  }
  if (cfg.header.documentRef.trim()) {
    headerMetaItems.push(`<span>${escapeHtml(i18n.refLabel)} <strong>${escapeHtml(cfg.header.documentRef.trim())}</strong></span>`);
  }
  headerMetaItems.push(`<span>${escapeHtml(i18n.genAt)} <strong>${escapeHtml(generatedTimeStr)}</strong></span>`);
  if (cfg.header.showServerVersion) {
    headerMetaItems.push(`<span>${escapeHtml(i18n.serverVer)} <strong>${escapeHtml(schema.serverVersion || 'PostgreSQL 16+')}</strong></span>`);
  }

  const printButtonHtml = cfg.header.showPrintButton ? `
        <div class="header-actions">
          <button class="btn-action" onclick="window.print()">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
            ${escapeHtml(i18n.printBtn)}
          </button>
        </div>` : '';

  const logoLeftImg = safeLogoLeft
    ? `<img src="${escapeHtml(safeLogoLeft)}" alt="Logo gauche" class="report-logo report-logo-left" />`
    : '';
  const logoRightImg = safeLogoRight
    ? `<img src="${escapeHtml(safeLogoRight)}" alt="Logo droit" class="report-logo report-logo-right" />`
    : '';

  // Two dedicated logo slots strictly ABOVE the header content
  const topLogosRowHtml = (logoLeftImg || logoRightImg) ? `
      <div class="header-logos-top">
        <div class="header-logo-slot header-logo-slot-left">${logoLeftImg}</div>
        <div class="header-logo-slot header-logo-slot-right">${logoRightImg}</div>
      </div>` : '';

  const titleBlockHtml = `
        <div class="header-title-block">
          ${cfg.header.showBrandBadge ? `<span class="badge-brand">${escapeHtml(i18n.brand)}</span>` : ''}
          <h1 class="db-title">${escapeHtml(displayTitle)}</h1>
          <p class="db-desc">${escapeHtml(i18n.desc)}</p>
        </div>`;

  let headerInnerTopHtml = '';
  if (cfg.header.layout === 'center' || cfg.header.layout === 'split') {
    headerInnerTopHtml = `
      ${topLogosRowHtml}
      <div class="header-top header-layout-center">
        ${titleBlockHtml}
        ${printButtonHtml}
      </div>`;
  } else {
    headerInnerTopHtml = `
      ${topLogosRowHtml}
      <div class="header-top header-layout-left">
        <div class="header-left-brand">
          ${titleBlockHtml}
        </div>
        <div class="header-right-slot">
          ${printButtonHtml}
        </div>
      </div>`;
  }

  const headerHtml = cfg.header.showHeader ? `
    <!-- Header -->
    <header class="report-header">
      ${headerInnerTopHtml}
      <div class="header-meta-bar">
        ${headerMetaItems.join('\n        ')}
      </div>
    </header>` : '';

  const coverPageHtml = cfg.showCoverPage ? `
    <section class="cover-page">
      <div class="cover-logos">${logoLeftImg}${logoRightImg}</div>
      <div class="cover-content">
        ${cfg.header.showBrandBadge ? `<span class="badge-brand">${escapeHtml(i18n.brand)}</span>` : ''}
        <h1>${escapeHtml(displayTitle)}</h1>
        <p class="cover-subtitle">${escapeHtml(i18n.desc)}</p>
        <div class="cover-rule"></div>
        <dl>
          ${cfg.header.organization.trim() ? `<div><dt>${escapeHtml(i18n.orgLabel)}</dt><dd>${escapeHtml(cfg.header.organization)}</dd></div>` : ''}
          ${cfg.header.author.trim() ? `<div><dt>${escapeHtml(i18n.authorLabel)}</dt><dd>${escapeHtml(cfg.header.author)}</dd></div>` : ''}
          ${cfg.header.documentRef.trim() ? `<div><dt>${escapeHtml(i18n.refLabel)}</dt><dd>${escapeHtml(cfg.header.documentRef)}</dd></div>` : ''}
          <div><dt>${escapeHtml(i18n.genAt)}</dt><dd>${escapeHtml(generatedTimeStr)}</dd></div>
        </dl>
      </div>
    </section>` : '';

  const kpiHtml = cfg.sections.kpis ? `
    <!-- KPI Summary Grid -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-title">${escapeHtml(i18n.kpiTables)}</div>
        <div class="kpi-val">${reportSummary.totalTables}</div>
        <div class="kpi-sub">${escapeHtml(i18n.kpiTablesSub)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">${escapeHtml(i18n.kpiSpatial)}</div>
        <div class="kpi-val text-success">${spatialTableCount}</div>
        <div class="kpi-sub">${escapeHtml(i18n.kpiSpatialSub)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">${escapeHtml(i18n.kpiRecords)}</div>
        <div class="kpi-val">${reportSummary.totalRecords.toLocaleString()}</div>
        <div class="kpi-sub">${escapeHtml(i18n.kpiRecordsSub)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">${escapeHtml(i18n.kpiCols)}</div>
        <div class="kpi-val">${reportSummary.totalColumns}</div>
        <div class="kpi-sub">${escapeHtml(i18n.kpiColsSub)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">${escapeHtml(i18n.kpiRels)}</div>
        <div class="kpi-val text-report-accent">${reportSummary.totalRelationships}</div>
        <div class="kpi-sub">${escapeHtml(i18n.kpiRelsSub)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">${escapeHtml(i18n.kpiServices)}</div>
        <div class="kpi-val">${serviceGroups.length}</div>
        <div class="kpi-sub">${escapeHtml(i18n.kpiServicesSub)}</div>
      </div>
    </div>` : '';

  const typeDistHtml = cfg.sections.typeDistribution ? `
    <!-- Data Types Distribution -->
    <div class="dist-box">
      <span class="dist-label">${escapeHtml(i18n.distLabel)}</span>
      ${typeDistributionHtml}
    </div>` : '';

  const relationshipsHtml = cfg.sections.relationships ? `
    <!-- Relationships Section -->
    <div class="section-header">
      <div>
        <h2 class="section-title">${escapeHtml(i18n.relSectionTitle)}</h2>
        <p class="section-subtitle">${escapeHtml(i18n.relSectionSub)}</p>
      </div>
      <span class="font-mono text-muted" style="font-size: 12px;">${allRelationships.length} ${escapeHtml(i18n.activeLinks)}</span>
    </div>

    <div class="table-card" style="margin-bottom: 36px;">
      <div class="table-responsive">
        <table class="data-table relationships-table" style="width:100%;table-layout:fixed;">
          <thead>
            <tr>
              <th>${escapeHtml(i18n.thConstraint)}</th>
              <th>${escapeHtml(i18n.thSource)}</th>
              <th class="text-center">${escapeHtml(i18n.thCard)}</th>
              <th>${escapeHtml(i18n.thTarget)}</th>
              <th>${escapeHtml(i18n.thRule)}</th>
            </tr>
          </thead>
          <tbody>
            ${relsHtml}
          </tbody>
        </table>
      </div>
    </div>` : '';

  const filterPanelHtml = cfg.sections.filterPanel ? `
    <!-- Advanced Multi-Criteria Search & Filter Panel -->
    <div class="filter-panel" id="search-filter-panel">
      <div class="filter-top-row">
        <input type="text" class="search-input" id="tableFilter" placeholder="${escapeHtml(i18n.searchPlaceholder)}" oninput="filterReport()">
        <span class="match-counter" id="matchCounter">${allTables.length} / ${allTables.length} ${isFr ? 'tables' : 'tables'}</span>
        <button type="button" class="btn-filter-mini" onclick="toggleAllCards(true)">${isFr ? 'Tout déplier' : 'Expand All'}</button>
        <button type="button" class="btn-filter-mini" onclick="toggleAllCards(false)">${isFr ? 'Tout replier' : 'Collapse All'}</button>
        <button type="button" class="btn-filter-mini" onclick="resetFilters()">${isFr ? 'Réinitialiser' : 'Reset'}</button>
      </div>

      <div class="filter-controls-row">
        <div class="filter-group">
          <label for="filterSchema">${isFr ? 'Schéma' : 'Schema'}</label>
          <select id="filterSchema" class="filter-select" onchange="filterReport()">
            <option value="all">${isFr ? `Tous les schémas (${uniqueSchemas.length})` : `All Schemas (${uniqueSchemas.length})`}</option>
            ${uniqueSchemas.map(s => `<option value="${escapeHtml(s.toLowerCase())}">${escapeHtml(s)}</option>`).join('')}
          </select>
        </div>

        <div class="filter-group">
          <label for="filterFamily">${isFr ? 'Service / Groupe (Commentaire)' : 'Service / Group (Comment)'}</label>
          <select id="filterFamily" class="filter-select" onchange="filterReport()">
            <option value="all">${isFr ? `Tous les services/groupes (${uniqueFamilies.length})` : `All Services/Groups (${uniqueFamilies.length})`}</option>
            ${uniqueFamilies.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('')}
          </select>
        </div>

        <div class="filter-group">
          <label for="filterScope">${isFr ? 'Classification / Nature' : 'Table Scope'}</label>
          <select id="filterScope" class="filter-select" onchange="filterReport()">
            <option value="all">${isFr ? 'Toutes les tables' : 'All Tables'}</option>
            <option value="business">${isFr ? 'Tables métiers uniquement' : 'Business Tables Only'}</option>
            <option value="spatial">${isFr ? 'Couches spatiales' : 'Spatial Layers'}</option>
            <option value="tabular">${isFr ? 'Tables tabulaires uniquement' : 'Tabular Tables Only'}</option>
            <option value="system">${isFr ? 'Tables techniques / système' : 'Technical / System Tables'}</option>
          </select>
        </div>

        <div class="filter-group">
          <label for="filterColType">${isFr ? 'Type de champ PostgreSQL' : 'PostgreSQL Field Type'}</label>
          <select id="filterColType" class="filter-select" onchange="filterReport()">
            <option value="all">${isFr ? 'Tous les types' : 'All Types'}</option>
            <option value="Spatial (GIS)">Spatial (geometry / geography)</option>
            <option value="Numeric">${isFr ? 'Numérique (int, numeric, double)' : 'Numeric (int, numeric, double)'}</option>
            <option value="Text / String">${isFr ? 'Texte (varchar, text)' : 'Text (varchar, text)'}</option>
            <option value="Temporal (Date/Time)">${isFr ? 'Temporel (date, timestamp)' : 'Temporal (date, timestamp)'}</option>
            <option value="Boolean">${isFr ? 'Booléen (boolean)' : 'Boolean'}</option>
            <option value="Special (JSON/UUID)">${isFr ? 'Spécial (jsonb, uuid, bytea)' : 'Special (jsonb, uuid, bytea)'}</option>
          </select>
        </div>

        <div class="filter-group">
          <label for="filterConstraint">${isFr ? 'Contraintes & Clés' : 'Keys & Constraints'}</label>
          <select id="filterConstraint" class="filter-select" onchange="filterReport()">
            <option value="all">${isFr ? 'Toutes les colonnes' : 'All Columns'}</option>
            <option value="pk">${isFr ? 'Clés Primaires (PK)' : 'Primary Keys (PK)'}</option>
            <option value="fk">${isFr ? 'Clés Étrangères (FK)' : 'Foreign Keys (FK)'}</option>
            <option value="notnull">${isFr ? 'Obligatoires (NOT NULL)' : 'Required (NOT NULL)'}</option>
          </select>
        </div>
      </div>

      <div class="filter-bottom-row">
        <div class="filter-toggles">
          <label class="filter-checkbox">
            <input type="checkbox" id="filterHideEmpty" onchange="filterReport()">
            <span>${isFr ? 'Masquer les tables vides (0 enregistrement)' : 'Hide empty tables (0 rows)'}</span>
          </label>
          <label class="filter-checkbox">
            <input type="checkbox" id="filterMatchingColsOnly" onchange="filterReport()">
            <span>${isFr ? 'Afficher uniquement les champs correspondants lors du filtrage' : 'Show matching columns only when filtering'}</span>
          </label>
        </div>
        <div class="filter-status-actions">
          <span class="text-muted" id="colMatchSummary"></span>
        </div>
      </div>
    </div>

    <div class="empty-filter-state" id="emptyFilterState">
      <p style="font-size: 14px; font-weight: 600; margin-bottom: 10px;">
        ${isFr ? 'Aucune table ou colonne ne correspond aux critères sélectionnés.' : 'No tables or columns match the selected filters.'}
      </p>
      <button type="button" class="btn-action" onclick="resetFilters()">
        ${isFr ? 'Réinitialiser tous les filtres' : 'Reset all filters'}
      </button>
    </div>` : '';

  const footerHtml = cfg.header.footerText.trim() ? `
    <footer class="report-footer">
      <span>${escapeHtml(cfg.header.footerText.trim())}</span>
    </footer>` : '';

  const density = cfg.density || 'compact';
  const sp = density === 'ultra-compact'
    ? {
        bodyPad: '10px 14px',
        blockGap: '10px',
        headerPad: '12px 16px',
        cardRadius: '10px',
        kpiPad: '8px 12px',
        kpiValSize: '20px',
        cardHeaderPad: '7px 12px',
        ficheMargin: '6px 12px',
        ficheTitlePad: '5px 12px',
        cellPad: '3px 9px',
        sectionMargin: '14px 0 8px 0',
        titleSize: '20px',
        tableTitleSize: '14px',
      }
    : density === 'compact'
    ? {
        bodyPad: '16px 20px',
        blockGap: '14px',
        headerPad: '16px 22px',
        cardRadius: '12px',
        kpiPad: '11px 14px',
        kpiValSize: '23px',
        cardHeaderPad: '10px 16px',
        ficheMargin: '10px 16px',
        ficheTitlePad: '6px 16px',
        cellPad: '5px 12px',
        sectionMargin: '18px 0 10px 0',
        titleSize: '22px',
        tableTitleSize: '15px',
      }
    : {
        bodyPad: '28px',
        blockGap: '22px',
        headerPad: '24px 28px',
        cardRadius: '16px',
        kpiPad: '16px 18px',
        kpiValSize: '26px',
        cardHeaderPad: '14px 22px',
        ficheMargin: '14px 22px',
        ficheTitlePad: '9px 20px',
        cellPad: '8px 18px',
        sectionMargin: '26px 0 14px 0',
        titleSize: '25px',
        tableTitleSize: '17px',
      };

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
${googleFontsLink}
  <style>
    :root {
      --bg: #F8FAFC;
      --card-bg: #FFFFFF;
      --text: #0F172A;
      --text-muted: #64748B;
      --text-subtle: #94A3B8;
      --border: #E2E8F0;
      --border-dark: #CBD5E1;
      --primary: #1E293B;
      --accent: #2563EB;
      --accent-subtle: #EFF6FF;
      --report-accent: ${accentColor};
      --success: #059669;
      --success-subtle: #ECFDF5;
      --warning: ${accentColor};
      --warning-subtle: #FEF6EC;
      --purple: #7C3AED;
      --purple-subtle: #F5F3FF;
      --font-sans: ${fontOption.cssStack};
      --font-mono: ${monoStack};
      --logo-height: ${logoHeight}px;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background-color: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: ${baseFontSize}px;
      line-height: 1.42;
      padding: ${sp.bodyPad};
    }

    .container {
      max-width: 1320px;
      margin: 0 auto;
    }

    header.report-header {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-top: 4px solid var(--report-accent);
      border-radius: ${sp.cardRadius};
      padding: ${sp.headerPad};
      margin-bottom: ${sp.blockGap};
      box-shadow: 0 2px 12px -2px rgba(0, 0, 0, 0.03);
    }

    /* Two dedicated logo slots ABOVE header content */
    .header-logos-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 20px;
      padding-bottom: 12px;
      margin-bottom: 12px;
      border-bottom: 1px solid var(--border);
    }
    .header-logo-slot {
      display: flex;
      align-items: center;
      min-height: 24px;
    }
    .header-logo-slot-left { justify-content: flex-start; }
    .header-logo-slot-right { justify-content: flex-end; }

    .report-logo {
      max-height: var(--logo-height);
      max-width: 220px;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }

    .header-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 14px;
      margin-bottom: 12px;
    }

    .header-layout-left .header-left-brand {
      flex: 1;
      min-width: 0;
    }
    .header-layout-left .header-right-slot {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    .header-layout-center {
      flex-direction: column;
      align-items: center;
      text-align: center;
    }
    .header-layout-center .db-desc {
      margin-left: auto;
      margin-right: auto;
    }

    .badge-brand {
      background: var(--report-accent);
      color: #FFFFFF;
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 700;
      padding: 3px 8px;
      border-radius: 5px;
      display: inline-block;
      margin-bottom: 6px;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }

    h1.db-title {
      font-size: ${sp.titleSize};
      font-weight: 800;
      letter-spacing: -0.02em;
      color: #141F1D;
      margin-bottom: 4px;
      line-height: 1.2;
    }

    p.db-desc {
      color: var(--text-muted);
      font-size: 0.95em;
      max-width: 780px;
    }

    .header-meta-bar {
      font-size: 11px;
      color: var(--text-muted);
      font-family: var(--font-mono);
      border-top: 1px solid var(--border);
      padding-top: 8px;
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px 16px;
    }

    .header-actions {
      display: flex;
      gap: 8px;
    }

    button.btn-action {
      background: #FFFFFF;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 5px 12px;
      font-size: 12px;
      font-weight: 600;
      font-family: var(--font-sans);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: all 0.15s ease;
      color: #141F1D;
    }
    button.btn-action:hover {
      background: #EBF3E8;
      border-color: #C2D2C2;
    }

    /* Custom Free-Text Sections */
    .custom-section-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-left: 4px solid var(--report-accent);
      border-radius: ${sp.cardRadius};
      padding: ${sp.cardHeaderPad};
      margin-bottom: ${sp.blockGap};
    }
    .custom-section-title {
      font-size: 15px;
      font-weight: 700;
      color: #141F1D;
      margin-bottom: 6px;
    }
    .custom-section-body p {
      color: var(--text);
      margin-bottom: 6px;
      line-height: 1.5;
    }
    .custom-section-body p:last-child { margin-bottom: 0; }

    /* KPI Cards */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 10px;
      margin-bottom: ${sp.blockGap};
    }

    .kpi-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: ${sp.cardRadius};
      padding: ${sp.kpiPad};
    }
    .kpi-title {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      margin-bottom: 3px;
    }
    .kpi-val {
      font-size: ${sp.kpiValSize};
      font-weight: 800;
      font-family: var(--font-mono);
      color: #141F1D;
      line-height: 1.05;
    }
    .kpi-sub {
      font-size: 10px;
      color: var(--text-muted);
      margin-top: 3px;
    }

    /* Distribution Pills */
    .dist-box {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: ${sp.cardRadius};
      padding: 8px 14px;
      margin-bottom: ${sp.blockGap};
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .dist-label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      margin-right: 4px;
    }
    .dist-item, .dist-pill {
      background: #F7FAF5;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 11px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .dist-name { color: #324E48; }
    .dist-count { color: var(--primary); }

    /* Quick Filter & Search Panel */
    .filter-panel {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: ${sp.cardRadius};
      padding: 10px 14px;
      margin-bottom: ${sp.blockGap};
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .filter-top-row {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-wrap: wrap;
    }
    .search-input {
      flex: 1;
      min-width: 220px;
      background: #F7FAF5;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 12px;
      outline: none;
      font-family: var(--font-sans);
    }
    .search-input:focus {
      border-color: var(--report-accent);
      background: #FFFFFF;
    }
    .filter-controls-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .filter-group {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 140px;
      flex: 1;
    }
    .filter-group label {
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-muted);
      font-family: var(--font-mono);
    }
    .filter-select {
      background: #F7FAF5;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 11px;
      font-family: var(--font-sans);
      color: var(--text);
      outline: none;
      cursor: pointer;
    }
    .filter-bottom-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-top: 6px;
      border-top: 1px solid var(--border);
      font-size: 11px;
    }
    .filter-toggles {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 14px;
    }
    .filter-checkbox {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      color: #324E48;
      font-weight: 500;
      user-select: none;
    }
    .filter-checkbox input {
      accent-color: var(--report-accent);
      width: 13px;
      height: 13px;
      cursor: pointer;
    }
    .filter-status-actions { display: flex; align-items: center; gap: 8px; }
    .match-counter {
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 700;
      padding: 3px 8px;
      border-radius: 5px;
      background: var(--accent-subtle);
      color: var(--accent);
      border: 1px solid #BFDBFE;
    }
    .btn-filter-mini {
      background: #F7FAF5;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      font-family: var(--font-sans);
      cursor: pointer;
      color: #324E48;
    }
    .btn-filter-mini:hover { background: #F1F5F9; border-color: var(--border-dark); }
    .family-pill {
      font-size: 10px;
      font-weight: 600;
      background: #F1F5F9;
      color: #475569;
      border: 1px solid #CBD5E1;
      padding: 1px 6px;
      border-radius: 4px;
    }
    .empty-filter-state {
      display: none;
      text-align: center;
      padding: 28px 18px;
      background: var(--card-bg);
      border: 1px dashed var(--border-dark);
      border-radius: ${sp.cardRadius};
      color: var(--text-muted);
      margin-bottom: ${sp.blockGap};
    }
    .table-card-header { cursor: pointer; }
    .table-card.collapsed .table-card-body { display: none; }
    .table-card.collapsed .collapse-chevron { transform: rotate(-90deg); display: inline-block; }

    /* Table Cards */
    .table-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: ${sp.cardRadius};
      margin-bottom: ${sp.blockGap};
      overflow: hidden;
    }
    .table-card-header {
      background: #FAFCF9;
      border-bottom: 1px solid var(--border);
      padding: ${sp.cardHeaderPad};
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .table-title-group {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 7px;
    }
    .table-meta-row {
      font-size: 11px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .schema-badge {
      background: #E3EAE1;
      color: #324E48;
      font-size: 9px;
      font-weight: 700;
      font-family: var(--font-mono);
      padding: 1px 5px;
      border-radius: 4px;
      text-transform: uppercase;
    }
    h3.table-name {
      font-size: ${sp.tableTitleSize};
      font-weight: 700;
      color: #141F1D;
    }
    .table-description {
      padding: 6px 16px 0 16px;
      color: var(--text-muted);
      font-size: 0.9em;
      font-style: italic;
    }
    .table-rels-strip {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 8px 16px 2px 16px;
      font-size: 10.5px;
      font-family: var(--font-mono);
    }
    .table-rels-label {
      font-weight: 700;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.03em;
      font-size: 10px;
    }
    .table-rel-chip {
      display: inline-flex;
      align-items: center;
      padding: 2px 7px;
      border-radius: 5px;
      text-decoration: none;
      font-weight: 600;
      border: 1px solid var(--border);
      transition: background 0.15s ease;
    }
    .table-rel-out {
      background: #F5F3FF;
      color: #6D28D9;
      border-color: #DDD6FE;
    }
    .table-rel-in {
      background: #ECFDF5;
      color: #047857;
      border-color: #A7F3D0;
    }
    a.table-rel-chip:hover { filter: brightness(0.95); text-decoration: underline; }

    /* Fiche Par Table (Section 1) */
    .fiche-box {
      margin: ${sp.ficheMargin};
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow: hidden;
      background: var(--card-bg);
    }
    .fiche-box-title {
      font-size: 0.88em;
      font-weight: 700;
      color: var(--report-accent);
      padding: ${sp.ficheTitlePad};
      letter-spacing: -0.01em;
      border-bottom: 1px solid var(--border);
      background: #FAFCF9;
    }
    .fiche-box-title.physical-title {
      border-top: 1px solid var(--border);
    }
    .fiche-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    .fiche-table th {
      padding: ${sp.cellPad};
      border-bottom: 1px solid var(--border);
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      font-weight: 700;
      text-align: left;
      background: #F8FAFC;
      color: #475569;
    }
    .fiche-table th.fiche-th-label {
      width: 220px;
      border-right: 1px solid var(--border);
    }
    .fiche-table td {
      padding: ${sp.cellPad};
      border-bottom: 1px solid var(--border);
      font-size: 0.9em;
      vertical-align: middle;
      line-height: 1.35;
    }
    .fiche-table tr:last-child td { border-bottom: none; }
    .fiche-label {
      width: 220px;
      font-weight: 700;
      color: #141F1D;
      background: rgba(0, 0, 0, 0.02);
      border-right: 1px solid var(--border);
    }
    .fiche-value {
      color: #324E48;
      word-break: break-word;
    }
    /* Space-saving 2-column profile table */
    .fiche-table-2col .fiche-label-2col {
      width: 16%;
      font-weight: 700;
      color: #141F1D;
      background: rgba(0, 0, 0, 0.02);
      border-right: 1px solid var(--border);
    }
    .fiche-table-2col .fiche-value-2col {
      width: 34%;
      color: #324E48;
      word-break: break-word;
    }
    .fiche-table-2col .fiche-col-divider {
      border-left: 1px solid var(--border-dark);
    }

    /* Tables */
    .table-responsive { overflow-x: auto; }
    table.data-table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
      font-size: 0.9em;
    }
    table.data-table th {
      background: #F7FAF5;
      color: #475E59;
      font-weight: 700;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: ${sp.cellPad};
      border-bottom: 1px solid var(--border);
    }
    table.data-table td {
      padding: ${sp.cellPad};
      border-bottom: 1px solid #E8EDE7;
      vertical-align: middle;
    }
    table.data-table tr:last-child td { border-bottom: none; }
    table.data-table tr:hover td { background: #F8FAF7; }

    /* Badges */
    .badges-row { display: flex; gap: 3px; align-items: center; flex-wrap: wrap; }
    .badge {
      font-family: var(--font-mono);
      font-size: 9px;
      font-weight: 700;
      padding: 1px 5px;
      border-radius: 3px;
      display: inline-block;
      line-height: 1.25;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      white-space: nowrap;
    }
    .badge-pk { background: #FBE6CA; color: #AB4012; border: 1px solid #F3AA56; }
    .badge-fk { background: #EDE9FE; color: #6D28D9; border: 1px solid #C4B5FD; }
    .badge-geom { background: #ECFDF5; color: #047857; border: 1px solid #6EE7B7; }
    .badge-postgis { background: #047857; color: #FFFFFF; font-size: 9px; font-weight: 800; padding: 1px 6px; border-radius: 4px; }
    .badge-arcgis { background: #0369A1; color: #FFFFFF; font-size: 9px; font-weight: 800; padding: 1px 6px; border-radius: 4px; }

    .type-badge {
      display: inline-block;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 0.88em;
      color: #1E293B;
      background: #F1F5F9;
      border: 1px solid #CBD5E1;
      padding: 1px 5px;
      border-radius: 4px;
    }

    .nullable-tag {
      font-family: var(--font-mono);
      font-size: 9px;
      font-weight: 700;
      padding: 1px 4px;
      border-radius: 3px;
      display: inline-block;
    }
    .tag-null { color: var(--text-subtle); background: transparent; }
    .tag-notnull { color: #DC2626; background: #FEF2F2; border: 1px solid #FCA5A5; }

    .cardinality-chip {
      display: inline-block;
      background: var(--bg);
      border: 1px solid var(--border);
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10px;
      color: var(--text);
    }

    .relationships-table th, .relationships-table td {
      white-space: normal;
      overflow-wrap: anywhere;
      vertical-align: top;
      line-height: 1.45;
    }

    .report-toc {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: ${sp.cardRadius};
      padding: 18px 22px;
      margin: 0 0 ${sp.blockGap};
      break-after: page;
    }
    .toc-legend { color: var(--text-muted); font-size: 11px; margin: 8px 0 14px; }
    .toc-svc { margin-top: 12px; break-inside: avoid; }
    .toc-svc h3 {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 7px;
      color: var(--primary);
      font-size: 13px;
      padding-bottom: 5px;
      border-bottom: 1px solid var(--border);
    }
    .svc-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 24px;
      padding: 2px 6px;
      border-radius: 4px;
      background: var(--accent-subtle);
      color: var(--accent);
      font: 700 10px var(--font-mono);
    }
    .svc-stats { color: var(--text-muted); font: 500 10px var(--font-mono); }
    .report-toc ol {
      columns: 2;
      column-gap: 32px;
      margin: 14px 0 0;
      padding-left: 22px;
    }
    .report-toc li { break-inside: avoid; padding: 3px 4px; }
    .report-toc a { color: var(--accent); text-decoration: none; overflow-wrap: anywhere; }
    .report-toc a:hover { text-decoration: underline; }
    .toc-tag {
      display: inline-block;
      margin-left: 4px;
      padding: 1px 5px;
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--text-muted);
      font: 500 9px var(--font-mono);
    }
    .service-group { margin: 0 0 22px; }
    .service-group-header {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 14px;
      margin: 0 0 10px;
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-left: 4px solid var(--report-accent);
      border-radius: 8px;
      break-after: avoid;
    }
    .service-group-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
    .service-group-title h3 { color: var(--primary); font-size: 14px; }
    .rel-svc-row td { background: var(--accent-subtle); color: var(--primary); font-weight: 800; font-size: 11px; }
    .cover-page {
      min-height: 78vh;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 38px;
      margin-bottom: ${sp.blockGap};
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-top: 6px solid var(--report-accent);
      border-radius: ${sp.cardRadius};
      break-after: page;
    }
    .cover-logos { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
    .cover-logos img { max-height: var(--logo-height); max-width: 180px; object-fit: contain; }
    .cover-content { max-width: 850px; margin: auto; padding: 55px 0; }
    .cover-content h1 { font-size: clamp(30px, 5vw, 52px); line-height: 1.12; margin: 18px 0; }
    .cover-subtitle { color: var(--text-muted); font-size: 1.15em; max-width: 700px; }
    .cover-rule { width: 90px; height: 4px; background: var(--report-accent); margin: 28px 0; }
    .cover-content dl { display: grid; gap: 8px; }
    .cover-content dl div { display: flex; gap: 8px; }
    .cover-content dt { font-weight: 700; }

    .font-mono { font-family: var(--font-mono); }
    .font-bold { font-weight: 700; }
    .text-center { text-align: center; }
    .text-muted { color: var(--text-muted); }
    .text-subtle { color: var(--text-subtle); }
    .text-accent { color: var(--accent); }
    .text-report-accent { color: var(--report-accent); }
    .text-success { color: var(--success); }
    .text-truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* Section Headers */
    .section-header {
      margin: ${sp.sectionMargin};
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      flex-wrap: wrap;
      gap: 8px;
    }
    .section-title {
      font-size: 17px;
      font-weight: 800;
      letter-spacing: -0.01em;
      color: #141F1D;
    }
    .section-subtitle {
      font-size: 0.88em;
      color: var(--text-muted);
    }

    /* Footer */
    footer.report-footer {
      margin-top: 20px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      text-align: center;
      font-size: 11px;
      color: var(--text-muted);
    }

    @media (max-width: 720px) {
      body { padding: 10px; }
      .header-layout-left { flex-direction: column; }
      .fiche-table th.fiche-th-label, .fiche-label { width: 130px; }
      .fiche-table-2col .fiche-label-2col { width: 22%; }
      .fiche-table-2col .fiche-value-2col { width: 28%; }
      .report-toc ol { columns: 1; }
    }

    @media print {
      body { background: #FFFFFF; padding: 0; font-size: ${Math.max(9, baseFontSize - 2)}px; }
      .container { max-width: 100%; }
      .cover-page { min-height: 95vh; margin: 0; border-radius: 0; }
      .header-actions, .filter-panel, .empty-filter-state { display: none !important; }
      .table-card { break-inside: avoid; border-color: #CCCCCC; box-shadow: none; margin-bottom: 10px; }
      header.report-header, .custom-section-card { box-shadow: none; border-color: #CCCCCC; }
    }
  </style>
</head>
<body>
  <div class="container">
    ${coverPageHtml}
    ${headerHtml}
    ${topCustomSectionsHtml}
    ${kpiHtml}
    ${tocHtml}
    ${typeDistHtml}
    ${relationshipsHtml}

    <!-- Tables Catalog Section -->
    <div class="section-header">
      <div>
        <h2 class="section-title">${escapeHtml(i18n.catSectionTitle)}</h2>
        <p class="section-subtitle">${escapeHtml(i18n.catSectionSub)}</p>
      </div>
      <span class="font-mono text-muted" style="font-size: 12px;">${allTables.length} ${escapeHtml(i18n.docTables)}</span>
    </div>

    ${filterPanelHtml}

    <!-- Tables List -->
    <div id="tablesContainer">
      ${tablesHtml}
    </div>

    ${bottomCustomSectionsHtml}
    ${footerHtml}
  </div>

  <script>
    function toggleCardBody(headerEl) {
      const card = headerEl.closest('.table-card');
      if (card) card.classList.toggle('collapsed');
    }

    function toggleAllCards(expand) {
      document.querySelectorAll('.table-card[id^="tbl-"]').forEach(card => {
        if (expand) card.classList.remove('collapsed');
        else card.classList.add('collapsed');
      });
    }

    function resetFilters() {
      const inputEl = document.getElementById('tableFilter');
      if (!inputEl) return;
      inputEl.value = '';
      document.getElementById('filterSchema').value = 'all';
      document.getElementById('filterFamily').value = 'all';
      document.getElementById('filterScope').value = 'all';
      document.getElementById('filterColType').value = 'all';
      document.getElementById('filterConstraint').value = 'all';
      document.getElementById('filterHideEmpty').checked = false;
      document.getElementById('filterMatchingColsOnly').checked = false;
      filterReport();
    }

    function filterReport() {
      const inputEl = document.getElementById('tableFilter');
      if (!inputEl) return;
      const q = (inputEl.value || '').toLowerCase().trim();
      const schemaVal = document.getElementById('filterSchema').value;
      const familyVal = document.getElementById('filterFamily').value;
      const scopeVal = document.getElementById('filterScope').value;
      const colTypeVal = document.getElementById('filterColType').value;
      const constraintVal = document.getElementById('filterConstraint').value;
      const hideEmpty = document.getElementById('filterHideEmpty').checked;
      const matchingColsOnly = document.getElementById('filterMatchingColsOnly').checked;

      const cards = document.querySelectorAll('.table-card[id^="tbl-"]');
      const totalTables = cards.length;
      let visibleTables = 0;
      let visibleCols = 0;

      const hasColFilter = Boolean(q || colTypeVal !== 'all' || constraintVal !== 'all');

      cards.forEach(card => {
        const cSchema = card.getAttribute('data-schema') || '';
        const cFamily = card.getAttribute('data-family') || '';
        const cSpatial = card.getAttribute('data-spatial') === '1';
        const cBiz = card.getAttribute('data-business') === '1';
        const cRows = parseInt(card.getAttribute('data-rows') || '0', 10);
        const cComment = card.getAttribute('data-comment') || '';
        const tableName = (card.querySelector('h3.table-name')?.textContent || '').toLowerCase();

        // Table-level filters
        if (schemaVal !== 'all' && cSchema !== schemaVal) { card.style.display = 'none'; return; }
        if (familyVal !== 'all' && cFamily !== familyVal) { card.style.display = 'none'; return; }
        if (scopeVal === 'business' && !cBiz) { card.style.display = 'none'; return; }
        if (scopeVal === 'spatial' && !cSpatial) { card.style.display = 'none'; return; }
        if (scopeVal === 'tabular' && cSpatial) { card.style.display = 'none'; return; }
        if (scopeVal === 'system' && cBiz) { card.style.display = 'none'; return; }
        if (hideEmpty && cRows <= 0) { card.style.display = 'none'; return; }

        const tableTextMatch = !q || tableName.includes(q) || cComment.includes(q) || cFamily.toLowerCase().includes(q) || cSchema.includes(q);
        const rows = card.querySelectorAll('.col-row');
        let matchingRowsInCard = 0;

        rows.forEach(r => {
          const colName = r.getAttribute('data-colname') || (r.querySelector('.col-name')?.textContent || '').toLowerCase();
          const colType = r.getAttribute('data-coltype') || (r.querySelector('.type-badge')?.textContent || '').toLowerCase();
          const colCat = r.getAttribute('data-category') || '';
          const isPk = r.getAttribute('data-pk') === '1';
          const isFk = r.getAttribute('data-fk') === '1';
          const isNotNull = r.getAttribute('data-notnull') === '1';
          const colComment = r.getAttribute('data-comment') || '';
          const fkTarget = r.getAttribute('data-fktarget') || '';

          const matchesType = colTypeVal === 'all' || colCat === colTypeVal;
          const matchesConstraint =
            constraintVal === 'all' ||
            (constraintVal === 'pk' && isPk) ||
            (constraintVal === 'fk' && isFk) ||
            (constraintVal === 'notnull' && isNotNull);
          const matchesQuery =
            !q ||
            colName.includes(q) ||
            colType.includes(q) ||
            colComment.includes(q) ||
            fkTarget.includes(q);

          const isColMatch = matchesType && matchesConstraint && matchesQuery;
          if (isColMatch) matchingRowsInCard++;

          if (!hasColFilter) {
            r.style.display = '';
          } else if (matchingColsOnly) {
            r.style.display = isColMatch ? '' : 'none';
          } else if (colTypeVal !== 'all' || constraintVal !== 'all') {
            r.style.display = isColMatch ? '' : 'none';
          } else {
            r.style.display = tableTextMatch ? '' : (isColMatch ? '' : 'none');
          }
        });

        const colCriteriaRequired = colTypeVal !== 'all' || constraintVal !== 'all';
        const showCard = colCriteriaRequired
          ? (matchingRowsInCard > 0 && (tableTextMatch || matchingRowsInCard > 0))
          : (tableTextMatch || matchingRowsInCard > 0);

        if (showCard) {
          card.style.display = '';
          visibleTables++;
          rows.forEach(r => { if (r.style.display !== 'none') visibleCols++; });
        } else {
          card.style.display = 'none';
        }
      });

      document.querySelectorAll('.service-group').forEach(group => {
        const hasVisibleTable = Array.from(group.querySelectorAll('.table-card[id^="tbl-"]'))
          .some(card => card.style.display !== 'none');
        group.style.display = hasVisibleTable ? '' : 'none';
      });

      const counterEl = document.getElementById('matchCounter');
      if (counterEl) {
        counterEl.textContent = visibleTables + ' / ' + totalTables + ' ${isFr ? 'tables' : 'tables'}';
      }
      const colSummaryEl = document.getElementById('colMatchSummary');
      if (colSummaryEl) {
        colSummaryEl.textContent = visibleCols + ' ${isFr ? 'champs affichés' : 'fields visible'}';
      }
      const emptyEl = document.getElementById('emptyFilterState');
      if (emptyEl) {
        emptyEl.style.display = visibleTables === 0 ? 'block' : 'none';
      }
    }

    document.addEventListener('DOMContentLoaded', () => { filterReport(); });
  </script>
</body>
</html>`;
}

/**
 * Generates an interactive, standalone HTML document containing the
 * Modèle Physique de Données (MPD) / Physical Data Model ERD (MCD).
 * Filters out system/technical tables by default (`businessOnly = true`) so the MCD
 * displays strictly business tables ("tables métiers") without visual overload.
 */
export function generatePhysicalDataModelHtml(
  schema: PostgresDatabaseSchema,
  lang: 'fr' | 'en' = 'fr',
  options: { businessOnly?: boolean } = { businessOnly: true }
): string {
  const isFr = lang === 'fr';
  const businessOnly = options.businessOnly !== false;
  const title = isFr 
    ? `Modèle Physique & Conceptuel (MCD/MPD) - PostgreSQL ${schema.databaseName}`
    : `Physical & Conceptual Data Model (MCD/MPD) - PostgreSQL ${schema.databaseName}`;

  const allTables = schema.tables || [];
  const rawTables = businessOnly ? allTables.filter(isBusinessTable) : allTables;
  const includedTableKeys = new Set(rawTables.map(getTableMetadataKey));
  const tableByReference = new Map<string, PostgresTableSchema | null>();
  rawTables.forEach(table => {
    tableByReference.set(getTableMetadataKey(table).toLowerCase(), table);
    const nameKey = table.name.toLowerCase();
    tableByReference.set(nameKey, tableByReference.has(nameKey) ? null : table);
  });
  const resolveTableReference = (reference: string): PostgresTableSchema | undefined => {
    const normalized = reference.trim().replace(/^["']|["']$/g, '').toLowerCase();
    const exact = tableByReference.get(normalized);
    if (exact) return exact;
    const unqualified = normalized.split('.').pop() || normalized;
    return tableByReference.get(unqualified) || undefined;
  };
  const filteredRelationships = (schema.relationships || []).flatMap(relationship => {
    const source = resolveTableReference(relationship.sourceTable || '');
    const target = resolveTableReference(relationship.targetTable || '');
    if (!source || !target) return [];
    const sourceKey = getTableMetadataKey(source);
    const targetKey = getTableMetadataKey(target);
    if (!includedTableKeys.has(sourceKey) || !includedTableKeys.has(targetKey)) return [];
    return [{
      ...relationship,
      sourceTable: sourceKey,
      targetTable: targetKey,
    }];
  });
  const hiddenTechnicalCount = allTables.length - rawTables.length;

  const uniqueSchemas = Array.from(new Set(rawTables.map(t => t.schema || 'public'))).sort();
  const uniqueServices = Array.from(
    new Set(rawTables.map(t => classifyTableFamily(t, allTables, lang)))
  ).sort();

  const defaultCardWidth = 340;
  const colGap = 130;
  const rowGap = 50;
  const numCols = Math.min(Math.max(Math.ceil(Math.sqrt(Math.max(rawTables.length, 1) * 1.5)), 2), 4);
  const colHeights = new Array(numCols).fill(40);

  const tablesJson = JSON.stringify(rawTables.map((t, idx) => {
    let minCol = 0;
    for (let c = 1; c < numCols; c++) {
      if (colHeights[c] < colHeights[minCol]) minCol = c;
    }
    const cols = t.columns || [];
    const estHeight = 58 + (cols.length * 28) + 24;
    const x = 50 + minCol * (defaultCardWidth + colGap);
    const y = colHeights[minCol];
    colHeights[minCol] += estHeight + rowGap;
    const serviceGroup = classifyTableFamily(t, allTables, lang);

    return {
      id: getTableMetadataKey(t),
      name: t.name || `table_${idx}`,
      schema: t.schema || 'public',
      comment: t.comment || '',
      serviceGroup,
      isSpatial: isTableSpatial(t),
      spatialProvider: detectSpatialProvider(t),
      estimatedRows: t.estimatedRows || 0,
      width: defaultCardWidth,
      columns: cols.map(c => ({
        name: c.name || 'unnamed_col',
        dataType: normalizeToPostgresType(c.dataType || 'text'),
        isPrimaryKey: !!c.isPrimaryKey,
        isForeignKey: !!c.isForeignKey,
        foreignKeyTarget: c.foreignKeyTarget,
        isNullable: c.isNullable !== false,
        isGeometry: !!c.isGeometry,
        srid: c.srid,
      })),
      x,
      y,
    };
  }));

  const relsJson = JSON.stringify(filteredRelationships.map((r, rIdx) => ({
    id: r.id ? `${r.id}_${rIdx}` : `rel_${r.sourceTable}_${r.sourceColumn}_${rIdx}`,
    constraintName: r.constraintName || `fk_${r.sourceTable}_${r.sourceColumn}_${rIdx}`,
    sourceTable: r.sourceTable || '',
    sourceColumn: r.sourceColumn || '',
    targetTable: r.targetTable || '',
    targetColumn: r.targetColumn || '',
    cardinality: r.cardinality || '',
    sourceCardinality: r.sourceCardinality || '',
    targetCardinality: r.targetCardinality || '',
  })));

  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #090D16;
      --board-bg: #0B1120;
      --card-bg: #111827;
      --card-border: #1F2937;
      --header-bg: #1A2234;
      --text: #F3F4F6;
      --text-muted: #9CA3AF;
      --accent: #3B82F6;
      --pk-color: #E96A17;
      --fk-color: #A855F7;
      --geom-color: #10B981;
      --line-color: #3B82F6;
      --grid-dot: #1E293B;
      --font-sans: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    body.light-theme {
      --bg: #F8FAFC;
      --board-bg: #F1F5F9;
      --card-bg: #FFFFFF;
      --card-border: #CBD5E1;
      --header-bg: #F8FAFC;
      --text: #0F172A;
      --text-muted: #64748B;
      --accent: #2563EB;
      --pk-color: #CE5311;
      --fk-color: #7C3AED;
      --geom-color: #059669;
      --line-color: #2563EB;
      --grid-dot: #CBD5E1;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      font-family: var(--font-sans);
      background: var(--bg);
      color: var(--text);
      user-select: none;
      -webkit-font-smoothing: antialiased;
    }

    .font-mono { font-family: var(--font-mono); }

    /* Top navigation bar */
    header.mpd-navbar {
      height: 56px;
      background: var(--card-bg);
      border-bottom: 1px solid var(--card-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 18px;
      z-index: 50;
      position: relative;
    }

    .brand-title-group {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .badge-mpd {
      background: var(--header-bg);
      color: var(--accent);
      border: 1px solid var(--card-border);
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 700;
      padding: 3px 8px;
      border-radius: 4px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      white-space: nowrap;
    }
    h1.db-title {
      font-size: 15px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .db-meta {
      font-size: 11px;
      color: var(--text-muted);
      font-family: var(--font-mono);
      white-space: nowrap;
    }

    .nav-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    /* Width control group */
    .width-ctrl-group {
      display: flex;
      align-items: center;
      gap: 8px;
      background: var(--header-bg);
      border: 1px solid var(--card-border);
      padding: 4px 10px;
      border-radius: 6px;
      font-size: 11px;
    }
    .width-label {
      font-weight: 600;
      color: var(--text-muted);
      white-space: nowrap;
    }
    .width-slider {
      width: 75px;
      cursor: pointer;
    }
    .width-presets {
      display: flex;
      gap: 2px;
      align-items: center;
    }
    .btn-preset {
      background: transparent;
      border: 1px solid var(--card-border);
      color: var(--text-muted);
      font-size: 10px;
      font-family: var(--font-mono);
      font-weight: 600;
      padding: 2px 5px;
      border-radius: 3px;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .btn-preset:hover, .btn-preset.active {
      background: var(--accent);
      color: #FFFFFF;
      border-color: var(--accent);
    }

    button.btn-ctrl {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      color: var(--text);
      padding: 5px 10px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: all 0.15s ease;
      font-family: var(--font-sans);
    }
    button.btn-ctrl:hover {
      background: var(--header-bg);
      border-color: var(--accent);
    }

    /* Filter Sub-Bar */
    .mpd-filterbar {
      height: 44px;
      background: var(--header-bg);
      border-bottom: 1px solid var(--card-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 0 18px;
      z-index: 45;
      position: relative;
      font-size: 11px;
    }
    .mpd-filter-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 1;
      min-width: 0;
    }
    .filter-input, .filter-select {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      color: var(--text);
      border-radius: 6px;
      padding: 4px 9px;
      font-size: 11px;
      font-family: var(--font-sans);
      outline: none;
    }
    .filter-input {
      min-width: 210px;
      flex: 1;
      max-width: 320px;
    }
    .filter-select {
      max-width: 260px;
      cursor: pointer;
    }
    .filter-input:focus, .filter-select:focus {
      border-color: var(--accent);
    }
    .table-entity.filtered-hidden {
      display: none !important;
    }
    .entity-service-strip {
      padding: 4px 12px;
      font-size: 10px;
      color: var(--text-muted);
      border-bottom: 1px solid rgba(98, 130, 124, 0.14);
      background: rgba(59, 130, 246, 0.04);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Diagram board viewport */
    #board-viewport {
      width: 100%;
      height: calc(100% - 100px);
      position: relative;
      overflow: hidden;
      background-color: var(--board-bg);
      background-image: radial-gradient(var(--grid-dot) 1.5px, transparent 1.5px);
      background-size: 24px 24px;
      cursor: grab;
    }
    #board-viewport:active {
      cursor: grabbing;
    }

    /* Transform container for zoom & pan */
    #diagram-plane {
      position: absolute;
      top: 0;
      left: 0;
      width: 4000px;
      height: 3000px;
      transform-origin: 0 0;
    }

    /* SVG connections layer */
    svg#connections-svg {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 10;
    }

    /* Relationship path styling */
    .rel-line {
      fill: none;
      stroke: var(--line-color);
      stroke-width: 2.2;
      stroke-linecap: round;
      stroke-linejoin: round;
      transition: stroke 0.15s ease, stroke-width 0.15s ease;
      pointer-events: stroke;
      cursor: pointer;
    }
    .rel-line:hover, .rel-line.highlighted {
      stroke: #3B82F6;
      stroke-width: 4;
      filter: drop-shadow(0 0 6px rgba(59, 130, 246, 0.6));
    }

    .cardinality-badge {
      fill: var(--card-bg);
      stroke: var(--card-border);
      stroke-width: 1;
      rx: 4;
    }
    .cardinality-text {
      fill: var(--text);
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 700;
      text-anchor: middle;
      dominant-baseline: central;
      pointer-events: none;
    }

    /* Entity Table Cards */
    .table-entity {
      position: absolute;
      width: 340px;
      min-width: 240px;
      max-width: 850px;
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 8px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
      z-index: 20;
      cursor: default;
      transition: box-shadow 0.15s ease, border-color 0.15s ease;
      box-sizing: border-box;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .table-entity:hover, .table-entity.selected {
      border-color: var(--accent);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
      z-index: 30;
    }
    .table-entity.highlight-rel {
      border-color: #3B82F6;
      box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.5);
    }

    /* Draggable Right-Edge Resize Handle on Table Cards */
    .card-resize-handle {
      position: absolute;
      top: 0;
      right: 0;
      width: 8px;
      height: 100%;
      cursor: ew-resize;
      z-index: 25;
      background: transparent;
      transition: background 0.15s ease;
    }
    .card-resize-handle:hover, .table-entity.resizing .card-resize-handle {
      background: rgba(59, 130, 246, 0.45);
    }

    .entity-header {
      background: var(--header-bg);
      border-bottom: 1px solid var(--card-border);
      padding: 9px 12px;
      cursor: move;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      box-sizing: border-box;
      overflow: hidden;
      min-width: 0;
    }
    .entity-header-left {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      overflow: hidden;
      flex: 1;
    }
    .schema-tag {
      font-family: var(--font-mono);
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      background: rgba(98, 130, 124, 0.25);
      padding: 2px 5px;
      border-radius: 3px;
      color: var(--text-muted);
      flex-shrink: 0;
    }
    .entity-name {
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 700;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      flex: 1;
    }

    .entity-badges {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .badge-postgis {
      font-size: 9px;
      font-weight: 700;
      font-family: var(--font-mono);
      background: rgba(16, 185, 129, 0.2);
      color: var(--geom-color);
      border: 1px solid rgba(16, 185, 129, 0.4);
      padding: 1px 4px;
      border-radius: 3px;
      text-transform: uppercase;
    }
    .badge-arcgis {
      font-size: 9px;
      font-weight: 700;
      font-family: var(--font-mono);
      background: rgba(14, 165, 233, 0.2);
      color: #38BDF8;
      border: 1px solid rgba(14, 165, 233, 0.4);
      padding: 1px 4px;
      border-radius: 3px;
      text-transform: uppercase;
    }
    .badge-rows {
      font-size: 10px;
      font-family: var(--font-mono);
      color: var(--text-muted);
    }

    .entity-columns {
      padding: 4px 0;
      max-height: 480px;
      overflow-y: auto;
      box-sizing: border-box;
      width: 100%;
    }
    .column-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 12px;
      font-size: 11px;
      border-bottom: 1px solid rgba(98, 130, 124, 0.08);
      position: relative;
      box-sizing: border-box;
      width: 100%;
      overflow: hidden;
    }
    .column-row:last-child {
      border-bottom: none;
    }
    .column-row:hover {
      background: rgba(59, 130, 246, 0.06);
    }

    .col-left {
      display: flex;
      align-items: center;
      gap: 6px;
      overflow: hidden;
      flex: 1;
      min-width: 0;
    }
    .tag-key {
      font-family: var(--font-mono);
      font-size: 9px;
      font-weight: 800;
      padding: 1px 4px;
      border-radius: 3px;
      line-height: 1.2;
      flex-shrink: 0;
    }
    .tag-pk {
      background: rgba(233, 106, 23, 0.2);
      color: var(--pk-color);
      border: 1px solid rgba(233, 106, 23, 0.4);
    }
    .tag-fk {
      background: rgba(168, 85, 247, 0.2);
      color: var(--fk-color);
      border: 1px solid rgba(168, 85, 247, 0.4);
    }
    .col-name {
      font-family: var(--font-mono);
      font-weight: 600;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      flex: 1;
      min-width: 0;
    }
    .col-name.pk-col {
      color: var(--pk-color);
      font-weight: 700;
    }

    .col-right {
      display: flex;
      align-items: center;
      gap: 6px;
      font-family: var(--font-mono);
      font-size: 11px;
      flex-shrink: 0;
      max-width: 50%;
      overflow: hidden;
    }
    .col-type {
      color: var(--text-muted);
      font-size: 11px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .col-nn {
      font-size: 8px;
      font-weight: 800;
      color: #EF4444;
      background: rgba(239, 68, 68, 0.15);
      padding: 1px 3px;
      border-radius: 2px;
      flex-shrink: 0;
    }

    /* Floating Tool controls on canvas */
    .canvas-hud {
      position: absolute;
      bottom: 24px;
      right: 24px;
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      box-shadow: 0 4px 16px rgba(0, 0, 0,0.3);
      z-index: 60;
    }
    .canvas-hud button {
      width: 34px;
      height: 34px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: none;
      color: var(--text);
      border-radius: 6px;
      cursor: pointer;
      font-size: 16px;
      font-weight: bold;
    }
    .canvas-hud button:hover {
      background: var(--header-bg);
    }

    /* Legend Box */
    .legend-box {
      position: absolute;
      bottom: 24px;
      left: 24px;
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 12px 16px;
      display: flex;
      gap: 16px;
      align-items: center;
      font-size: 12px;
      font-family: var(--font-mono);
      box-shadow: 0 4px 16px rgba(0, 0, 0,0.3);
      z-index: 60;
    }
    .legend-item {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    @media print {
      header.mpd-navbar, .canvas-hud, .legend-box { display: none !important; }
      body { background: #FFFFFF; color: #000; overflow: visible; }
      #board-viewport { width: 100%; height: auto; overflow: visible; background: #FFF; }
      #diagram-plane { transform: none !important; }
      .table-entity { break-inside: avoid; box-shadow: none; border-color: #999; }
    }
  </style>
</head>
<body>

  <!-- Top Navigation Bar -->
  <header class="mpd-navbar">
    <div class="brand-title-group">
      <span class="badge-mpd">${isFr ? 'MCD / MPD (Tables Métiers)' : 'MCD / ERD (Business Tables)'}</span>
      <h1 class="db-title">${escapeHtml(schema.databaseName)}</h1>
      <span id="mpd-meta-counter" class="db-meta">(${rawTables.length} ${isFr ? 'tables métiers' : 'business tables'}${hiddenTechnicalCount > 0 ? (isFr ? ` • ${hiddenTechnicalCount} tech. masquées` : ` • ${hiddenTechnicalCount} tech. hidden`) : ''} &bull; ${filteredRelationships.length} ${isFr ? 'relations' : 'relationships'})</span>
    </div>

    <div class="nav-actions">
      <!-- Table Width Controls -->
      <div class="width-ctrl-group">
        <span class="width-label">${isFr ? 'Largeur :' : 'Width :'}</span>
        <input 
          type="range" 
          id="global-width-slider" 
          class="width-slider" 
          min="260" 
          max="650" 
          value="340" 
          oninput="setGlobalTableWidth(this.value)" 
          title="${isFr ? 'Ajuster la largeur des tables' : 'Adjust table width'}" 
        />
        <span id="global-width-val" class="font-mono">340px</span>
        <div class="width-presets">
          <button class="btn-preset" data-w="280" onclick="setGlobalTableWidth(280)">280</button>
          <button class="btn-preset active" data-w="340" onclick="setGlobalTableWidth(340)">340</button>
          <button class="btn-preset" data-w="440" onclick="setGlobalTableWidth(440)">440</button>
          <button class="btn-preset" data-w="560" onclick="setGlobalTableWidth(560)">560</button>
          <button class="btn-preset" onclick="autoFitAllWidths()" title="${isFr ? 'Ajuster automatiquement à la longueur des colonnes' : 'Auto-fit width to columns'}">Auto</button>
        </div>
      </div>

      <!-- Auto Layout (No Overlap) Button -->
      <button class="btn-ctrl" onclick="autoLayoutNoOverlap()" title="${isFr ? 'Réorganiser proprement toutes les tables sans aucun chevauchement' : 'Pack tables neatly with zero overlap'}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>
        <span>${isFr ? 'Auto-Disposition' : 'Auto-Layout'}</span>
      </button>

      <button class="btn-ctrl" onclick="toggleTheme()">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>
        <span id="theme-text">${isFr ? 'Thème' : 'Theme'}</span>
      </button>

      <button class="btn-ctrl" onclick="resetZoom()">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="22" y1="12" x2="18" y2="12"></line><line x1="6" y1="12" x2="2" y2="12"></line><line x1="12" y1="6" x2="12" y2="2"></line><line x1="12" y1="22" x2="12" y2="18"></line></svg>
        <span>${isFr ? 'Centrer' : 'Reset View'}</span>
      </button>

      <button class="btn-ctrl" onclick="window.print()">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
        <span>${isFr ? 'Imprimer / PDF' : 'Print / PDF'}</span>
      </button>
    </div>
  </header>

  <!-- Filter Sub-Bar by Comment (Service / Group), Schema & Search -->
  <div class="mpd-filterbar">
    <div class="mpd-filter-group">
      <input
        type="text"
        id="mpd-search-input"
        class="filter-input"
        placeholder="${isFr ? 'Rechercher table, champ ou commentaire...' : 'Search table, field or comment...'}"
        oninput="applyMpdFilters()"
      />
      <select id="mpd-comment-filter" class="filter-select" onchange="applyMpdFilters()">
        <option value="all">${isFr ? `Tous les Services / Commentaires (${uniqueServices.length})` : `All Services / Comments (${uniqueServices.length})`}</option>
        ${uniqueServices.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
      </select>
      <select id="mpd-schema-filter" class="filter-select" onchange="applyMpdFilters()">
        <option value="all">${isFr ? `Tous les schémas (${uniqueSchemas.length})` : `All schemas (${uniqueSchemas.length})`}</option>
        ${uniqueSchemas.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
      </select>
      <button class="btn-ctrl" onclick="resetMpdFilters()">${isFr ? 'Réinitialiser' : 'Reset'}</button>
    </div>
    <div id="mpd-visible-summary" class="font-mono text-muted" style="color: var(--text-muted); white-space: nowrap;"></div>
  </div>

  <!-- Interactive Board Viewport -->
  <div id="board-viewport">
    <div id="diagram-plane">
      <!-- SVG Connectors Layer -->
      <svg id="connections-svg">
        <defs>
          <marker id="arrow-target" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--line-color)"></path>
          </marker>
        </defs>
        <g id="lines-group"></g>
      </svg>

      <!-- Tables Layer -->
      <div id="tables-layer"></div>
    </div>

    <!-- HUD Zoom Controls -->
    <div class="canvas-hud">
      <button onclick="zoomIn()" title="Zoom In">+</button>
      <button onclick="zoomOut()" title="Zoom Out">&minus;</button>
      <button onclick="resetZoom()" title="Reset Zoom">1:1</button>
    </div>

    <!-- Legend -->
    <div class="legend-box">
      <div class="legend-item">
        <span class="tag-key tag-pk">PK</span>
        <span>${isFr ? 'Clé Primaire' : 'Primary Key'}</span>
      </div>
      <div class="legend-item">
        <span class="tag-key tag-fk">FK</span>
        <span>${isFr ? 'Clé Étrangère' : 'Foreign Key'}</span>
      </div>
      <div class="legend-item">
        <span style="display:inline-block; width: 14px; height: 3px; background: var(--line-color); border-radius: 2px;"></span>
        <span>${isFr ? 'Lien 1:N' : '1:N Relationship'}</span>
      </div>
      <div class="legend-item">
        <span class="col-nn">NN</span>
        <span>NOT NULL</span>
      </div>
    </div>
  </div>

  <script>
    const tablesData = ${tablesJson};
    tablesData.forEach(t => {
      t.initialX = t.x;
      t.initialY = t.y;
    });
    const relsData = ${relsJson};

    let scale = 0.95;
    let panX = 40;
    let panY = 30;
    let isDraggingBoard = false;
    let dragStartX = 0;
    let dragStartY = 0;

    const viewport = document.getElementById('board-viewport');
    const plane = document.getElementById('diagram-plane');
    const tablesLayer = document.getElementById('tables-layer');
    const linesGroup = document.getElementById('lines-group');

    // Render table cards
    function renderTables() {
      tablesLayer.innerHTML = '';
      tablesData.forEach((table) => {
        const card = document.createElement('div');
        card.className = 'table-entity';
        card.id = 'entity-' + table.id;
        card.style.left = table.x + 'px';
        card.style.top = table.y + 'px';
        card.style.width = (table.width || 340) + 'px';

        const colsHtml = table.columns.map(c => {
          const pkBadge = c.isPrimaryKey ? '<span class="tag-key tag-pk">PK</span>' : '';
          const fkBadge = c.isForeignKey ? '<span class="tag-key tag-fk">FK</span>' : '';
          const nnBadge = !c.isNullable ? '<span class="col-nn">NN</span>' : '';

          return \`
            <div class="column-row" id="col-\${table.id}-\${c.name}">
              <div class="col-left">
                \${pkBadge}
                \${fkBadge}
                <span class="col-name \${c.isPrimaryKey ? 'pk-col' : ''}" title="\${c.name}">\${c.name}</span>
              </div>
              <div class="col-right">
                <span class="col-type" title="\${c.dataType}">\${c.dataType}</span>
                \${nnBadge}
              </div>
            </div>
          \`;
        }).join('');

        const serviceStripHtml = (table.comment || table.serviceGroup)
          ? \`<div class="entity-service-strip" title="\${escapeHtmlJs(table.comment || table.serviceGroup)}">\${escapeHtmlJs(table.comment || table.serviceGroup)}</div>\`
          : '';

        card.innerHTML = \`
          <div class="entity-header">
            <div class="entity-header-left">
              <span class="schema-tag">\${table.schema}</span>
              <span class="entity-name" title="\${table.name}">\${table.name}</span>
            </div>
            <div class="entity-badges">
              \${table.spatialProvider === 'postgis'
                ? '<span class="badge-postgis">POSTGIS</span>'
                : table.spatialProvider === 'arcgis'
                  ? '<span class="badge-arcgis">ARCGIS</span>'
                  : ''}
              <span class="badge-rows">\${(table.estimatedRows || 0).toLocaleString()} r.</span>
            </div>
          </div>
          \${serviceStripHtml}
          <div class="entity-columns">
            \${colsHtml}
          </div>
          <div class="card-resize-handle" title="${isFr ? 'Glisser pour ajuster la largeur' : 'Drag to resize width'}"></div>
        \`;

        // Make table header draggable
        const header = card.querySelector('.entity-header');
        initTableDrag(header, table, card);

        // Make card right edge resizable
        const resizeHandle = card.querySelector('.card-resize-handle');
        initTableResize(resizeHandle, table, card);

        // Highlight relations on hover
        card.addEventListener('mouseenter', () => highlightConnected(table.id, true));
        card.addEventListener('mouseleave', () => highlightConnected(table.id, false));

        tablesLayer.appendChild(card);
      });

      applyMpdFilters();
    }

    function escapeHtmlJs(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    let visibleTableNames = new Set(tablesData.map(t => t.id));

    function isMpdFilterActive() {
      const q = (document.getElementById('mpd-search-input')?.value || '').trim();
      const serviceFilter = document.getElementById('mpd-comment-filter')?.value || 'all';
      const schemaFilter = document.getElementById('mpd-schema-filter')?.value || 'all';
      return serviceFilter !== 'all' || schemaFilter !== 'all' || Boolean(q);
    }

    function getVisibleTables() {
      return tablesData.filter(t => visibleTableNames.has(t.id));
    }

    function orderTablesByConnectivity(list) {
      if (list.length <= 2) return list.slice();
      const idSet = new Set(list.map(t => t.id));
      const adj = new Map();
      list.forEach(t => adj.set(t.id, new Set()));
      relsData.forEach(rel => {
        if (idSet.has(rel.sourceTable) && idSet.has(rel.targetTable) && rel.sourceTable !== rel.targetTable) {
          adj.get(rel.sourceTable)?.add(rel.targetTable);
          adj.get(rel.targetTable)?.add(rel.sourceTable);
        }
      });

      const byId = new Map(list.map(t => [t.id, t]));
      const sortedSeeds = list.slice().sort((a, b) => (adj.get(b.id)?.size || 0) - (adj.get(a.id)?.size || 0));
      const visited = new Set();
      const ordered = [];

      sortedSeeds.forEach(seed => {
        if (visited.has(seed.id)) return;
        const queue = [seed.id];
        visited.add(seed.id);
        while (queue.length > 0) {
          const currId = queue.shift();
          const tbl = byId.get(currId);
          if (tbl) ordered.push(tbl);
          const neighbors = Array.from(adj.get(currId) || [])
            .filter(nid => !visited.has(nid))
            .sort((a, b) => (adj.get(b)?.size || 0) - (adj.get(a)?.size || 0));
          neighbors.forEach(nid => {
            visited.add(nid);
            queue.push(nid);
          });
        }
      });
      return ordered;
    }

    function fitVisibleTablesToViewport() {
      const visible = getVisibleTables();
      if (!visible.length) return;

      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      visible.forEach(table => {
        const card = document.getElementById('entity-' + table.id);
        const w = table.width || (card ? card.offsetWidth : 340) || 340;
        const h = (card && card.offsetHeight) ? card.offsetHeight : (58 + table.columns.length * 28 + 24);
        if (table.x < minX) minX = table.x;
        if (table.y < minY) minY = table.y;
        if (table.x + w > maxX) maxX = table.x + w;
        if (table.y + h > maxY) maxY = table.y + h;
      });

      if (!isFinite(minX)) return;
      const vpW = Math.max(viewport.clientWidth || window.innerWidth || 1200, 320);
      const vpH = Math.max(viewport.clientHeight || (window.innerHeight - 100) || 640, 260);
      const boxW = Math.max(maxX - minX, 1);
      const boxH = Math.max(maxY - minY, 1);
      const pad = 36;
      const fitScale = Math.min((vpW - pad * 2) / boxW, (vpH - pad * 2) / boxH, 1.0);
      scale = Math.max(0.28, Math.min(fitScale, 1.0));
      panX = Math.round((vpW - boxW * scale) / 2 - minX * scale);
      panY = Math.round(Math.max(20, (vpH - boxH * scale) / 2 - minY * scale));
      updateTransform();
    }

    function layoutVisibleTables(options) {
      const opts = options || {};
      const visible = getVisibleTables();
      if (!visible.length) {
        renderConnections();
        return;
      }

      const compact = opts.compact !== false;
      const ordered = orderTablesByConnectivity(visible);
      const vpW = Math.max(viewport.clientWidth || window.innerWidth || 1200, 480);
      const vpH = Math.max(viewport.clientHeight || (window.innerHeight - 100) || 640, 360);

      const colGap = compact ? (ordered.length <= 6 ? 62 : 74) : 110;
      const rowGap = compact ? 28 : 44;

      let numCols = 2;
      if (ordered.length === 1) {
        numCols = 1;
      } else if (ordered.length === 2) {
        numCols = 2;
      } else if (ordered.length <= 6) {
        numCols = Math.min(ordered.length, 3);
      } else {
        const ratio = vpW / Math.max(vpH, 360);
        numCols = Math.min(ordered.length, Math.min(5, Math.max(2, Math.round(Math.sqrt(ordered.length * ratio * 0.9)))));
      }

      const colHeights = new Array(numCols).fill(28);
      const colMaxWidths = new Array(numCols).fill(0);
      const placements = [];

      ordered.forEach(table => {
        let minCol = 0;
        for (let c = 1; c < numCols; c++) {
          if (colHeights[c] < colHeights[minCol]) minCol = c;
        }
        const card = document.getElementById('entity-' + table.id);
        const w = table.width || (card ? card.offsetWidth : 340) || 340;
        const h = (card && card.offsetHeight) ? card.offsetHeight : (58 + table.columns.length * 28 + 24);
        placements.push({ table, card, col: minCol, y: colHeights[minCol], w, h });
        colHeights[minCol] += h + rowGap;
        if (w > colMaxWidths[minCol]) colMaxWidths[minCol] = w;
      });

      const colStartX = [32];
      for (let c = 1; c < numCols; c++) {
        colStartX[c] = colStartX[c - 1] + (colMaxWidths[c - 1] || 340) + colGap;
      }

      placements.forEach(item => {
        item.table.x = colStartX[item.col];
        item.table.y = item.y;
        if (item.card) {
          item.card.style.left = item.table.x + 'px';
          item.card.style.top = item.table.y + 'px';
        }
      });

      if (opts.fitView !== false) {
        fitVisibleTablesToViewport();
      }
      renderConnections();
    }

    function applyMpdFilters() {
      const q = (document.getElementById('mpd-search-input')?.value || '').trim().toLowerCase();
      const serviceFilter = document.getElementById('mpd-comment-filter')?.value || 'all';
      const schemaFilter = document.getElementById('mpd-schema-filter')?.value || 'all';

      visibleTableNames = new Set();
      tablesData.forEach(t => {
        let match = true;
        if (serviceFilter !== 'all' && t.serviceGroup !== serviceFilter) match = false;
        if (match && schemaFilter !== 'all' && t.schema !== schemaFilter) match = false;
        if (match && q) {
          const hitTable = t.name.toLowerCase().includes(q) ||
                           (t.comment || '').toLowerCase().includes(q) ||
                           (t.serviceGroup || '').toLowerCase().includes(q) ||
                           (t.columns || []).some(c => c.name.toLowerCase().includes(q) || c.dataType.toLowerCase().includes(q));
          if (!hitTable) match = false;
        }
        const card = document.getElementById('entity-' + t.id);
        if (card) {
          card.classList.toggle('filtered-hidden', !match);
        }
        if (match) visibleTableNames.add(t.id);
      });

      const activeRelsCount = relsData.filter(
        r => visibleTableNames.has(r.sourceTable) && visibleTableNames.has(r.targetTable)
      ).length;
      const summaryEl = document.getElementById('mpd-visible-summary');
      if (summaryEl) {
        summaryEl.textContent = \`\${visibleTableNames.size} / \${tablesData.length} ${isFr ? 'tables' : 'tables'} • \${activeRelsCount} ${isFr ? 'relations' : 'relations'}\`;
      }

      if (serviceFilter !== 'all' || schemaFilter !== 'all' || Boolean(q)) {
        layoutVisibleTables({ compact: true, fitView: true });
      } else {
        tablesData.forEach(t => {
          t.x = t.initialX;
          t.y = t.initialY;
          const card = document.getElementById('entity-' + t.id);
          if (card) {
            card.style.left = t.x + 'px';
            card.style.top = t.y + 'px';
          }
        });
        renderConnections();
      }
    }

    function resetMpdFilters() {
      const s = document.getElementById('mpd-search-input');
      const c = document.getElementById('mpd-comment-filter');
      const sc = document.getElementById('mpd-schema-filter');
      if (s) s.value = '';
      if (c) c.value = 'all';
      if (sc) sc.value = 'all';
      applyMpdFilters();
      resetZoom();
    }

    // Render SVG connector lines
    function renderConnections() {
      linesGroup.innerHTML = '';

      relsData.forEach(rel => {
        if (!visibleTableNames.has(rel.sourceTable) || !visibleTableNames.has(rel.targetTable)) return;
        const sourceCard = document.getElementById('entity-' + rel.sourceTable);
        const targetCard = document.getElementById('entity-' + rel.targetTable);
        if (!sourceCard || !targetCard) return;

        const sourceTable = tablesData.find(t => t.id === rel.sourceTable);
        const targetTable = tablesData.find(t => t.id === rel.targetTable);
        if (!sourceTable || !targetTable) return;

        // Calculate card coordinates and centers
        const sourceColEl = document.getElementById('col-' + sourceTable.id + '-' + rel.sourceColumn);
        const targetColEl = document.getElementById('col-' + targetTable.id + '-' + rel.targetColumn);

        const sWidth = sourceTable.width || sourceCard.offsetWidth || 340;
        const sHeight = sourceCard.offsetHeight || 220;
        const tWidth = targetTable.width || targetCard.offsetWidth || 340;
        const tHeight = targetCard.offsetHeight || 220;

        let sY = sourceTable.y + (sourceColEl ? sourceColEl.offsetTop + 14 : sHeight / 2);
        let tY = targetTable.y + (targetColEl ? targetColEl.offsetTop + 14 : tHeight / 2);

        // Choose left or right anchor based on relative positions
        let sX, tX;
        let sAnchorSide = 'right';
        let tAnchorSide = 'left';

        if (sourceTable.x + sWidth < targetTable.x) {
          sX = sourceTable.x + sWidth;
          tX = targetTable.x;
          sAnchorSide = 'right';
          tAnchorSide = 'left';
        } else if (targetTable.x + tWidth < sourceTable.x) {
          sX = sourceTable.x;
          tX = targetTable.x + tWidth;
          sAnchorSide = 'left';
          tAnchorSide = 'right';
        } else {
          // Overlapping horizontally
          sX = sourceTable.x + sWidth;
          tX = targetTable.x + tWidth;
          sAnchorSide = 'right';
          tAnchorSide = 'right';
        }

        // Draw smooth orthogonal curve
        const dx = Math.abs(tX - sX);
        const offset = Math.min(Math.max(dx * 0.45, 40), 120);
        const c1X = sAnchorSide === 'right' ? sX + offset : sX - offset;
        const c2X = tAnchorSide === 'left' ? tX - offset : tX + offset;

        const pathD = \`M \${sX} \${sY} C \${c1X} \${sY}, \${c2X} \${tY}, \${tX} \${tY}\`;

        // Line element
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', pathD);
        path.setAttribute('class', 'rel-line');
        path.setAttribute('id', 'rel-' + rel.id);
        path.setAttribute('marker-end', 'url(#arrow-target)');
        linesGroup.appendChild(path);

        // Render cardinality badge & endpoints only if available
        const midX = (sX + tX) / 2;
        const midY = (sY + tY) / 2;

        if (rel.cardinality) {
          const badgeGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          badgeGroup.setAttribute('class', 'card-badge-group');

          const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          rect.setAttribute('x', midX - 22);
          rect.setAttribute('y', midY - 11);
          rect.setAttribute('width', 44);
          rect.setAttribute('height', 22);
          rect.setAttribute('class', 'cardinality-badge');

          const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          text.setAttribute('x', midX);
          text.setAttribute('y', midY);
          text.setAttribute('class', 'cardinality-text');
          text.textContent = rel.cardinality;

          badgeGroup.appendChild(rect);
          badgeGroup.appendChild(text);
          linesGroup.appendChild(badgeGroup);
        }

        if (rel.sourceCardinality) {
          const sText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          sText.setAttribute('x', sAnchorSide === 'right' ? sX + 16 : sX - 16);
          sText.setAttribute('y', sY - 8);
          sText.setAttribute('class', 'cardinality-text font-mono');
          sText.style.fill = 'var(--accent)';
          sText.textContent = rel.sourceCardinality;
          linesGroup.appendChild(sText);
        }

        if (rel.targetCardinality) {
          const tText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          tText.setAttribute('x', tAnchorSide === 'left' ? tX - 18 : tX + 18);
          tText.setAttribute('y', tY - 8);
          tText.setAttribute('class', 'cardinality-text font-mono');
          tText.style.fill = 'var(--pk-color)';
          tText.textContent = rel.targetCardinality;
          linesGroup.appendChild(tText);
        }
      });
    }

    function highlightConnected(tableName, active) {
      relsData.forEach(rel => {
        if (rel.sourceTable === tableName || rel.targetTable === tableName) {
          const line = document.getElementById('rel-' + rel.id);
          if (line) {
            line.classList.toggle('highlighted', active);
          }
          const other = rel.sourceTable === tableName ? rel.targetTable : rel.sourceTable;
          const card = document.getElementById('entity-' + other);
          if (card) {
            card.classList.toggle('highlight-rel', active);
          }
        }
      });
    }

    // Draggable tables logic
    function initTableDrag(handle, table, card) {
      let isDragging = false;
      let startX, startY;

      handle.addEventListener('mousedown', (e) => {
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        card.style.zIndex = '50';
        e.stopPropagation();
      });

      window.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        const dx = (e.clientX - startX) / scale;
        const dy = (e.clientY - startY) / scale;
        table.x += dx;
        table.y += dy;
        card.style.left = table.x + 'px';
        card.style.top = table.y + 'px';
        startX = e.clientX;
        startY = e.clientY;
        renderConnections();
      });

      window.addEventListener('mouseup', () => {
        if (isDragging) {
          isDragging = false;
          card.style.zIndex = '20';
        }
      });
    }

    // Draggable card right-edge width resize
    function initTableResize(handle, table, card) {
      let isResizing = false;
      let startX, startWidth;

      handle.addEventListener('mousedown', (e) => {
        isResizing = true;
        startX = e.clientX;
        startWidth = table.width || card.offsetWidth || 340;
        card.classList.add('resizing');
        card.style.zIndex = '55';
        document.body.style.cursor = 'ew-resize';
        e.stopPropagation();
        e.preventDefault();
      });

      window.addEventListener('mousemove', (e) => {
        if (!isResizing) return;
        const dx = (e.clientX - startX) / scale;
        const newWidth = Math.min(Math.max(startWidth + dx, 240), 850);
        table.width = Math.round(newWidth);
        card.style.width = table.width + 'px';
        renderConnections();
      });

      window.addEventListener('mouseup', () => {
        if (isResizing) {
          isResizing = false;
          card.classList.remove('resizing');
          document.body.style.cursor = '';
          card.style.zIndex = '20';
        }
      });
    }

    // Set global width across all tables
    function setGlobalTableWidth(w) {
      const width = parseInt(w, 10);
      const slider = document.getElementById('global-width-slider');
      const label = document.getElementById('global-width-val');
      if (slider) slider.value = width;
      if (label) label.textContent = width + 'px';

      document.querySelectorAll('.btn-preset').forEach(b => {
        b.classList.toggle('active', parseInt(b.getAttribute('data-w'), 10) === width);
      });

      tablesData.forEach(table => {
        table.width = width;
        const card = document.getElementById('entity-' + table.id);
        if (card) card.style.width = width + 'px';
      });
      renderConnections();
    }

    // Automatically fit each table's width to its longest column text
    function autoFitAllWidths() {
      tablesData.forEach(table => {
        let maxChars = table.name.length + 8;
        table.columns.forEach(c => {
          const chars = (c.name || '').length + (c.dataType || '').length + 8;
          if (chars > maxChars) maxChars = chars;
        });
        const fitted = Math.min(Math.max(maxChars * 8.5 + 46, 270), 800);
        table.width = Math.round(fitted);
        const card = document.getElementById('entity-' + table.id);
        if (card) card.style.width = table.width + 'px';
      });
      renderConnections();
    }

    // Reorganize visible tables into compact non-overlapping columns and fit viewport
    function autoLayoutNoOverlap() {
      layoutVisibleTables({ compact: true, fitView: true });
    }

    // Canvas pan & zoom
    function updateTransform() {
      plane.style.transform = \`translate(\${panX}px, \${panY}px) scale(\${scale})\`;
    }

    viewport.addEventListener('mousedown', (e) => {
      if (e.target.closest('.table-entity')) return;
      isDraggingBoard = true;
      dragStartX = e.clientX - panX;
      dragStartY = e.clientY - panY;
    });

    window.addEventListener('mousemove', (e) => {
      if (!isDraggingBoard) return;
      panX = e.clientX - dragStartX;
      panY = e.clientY - dragStartY;
      updateTransform();
    });

    window.addEventListener('mouseup', () => {
      isDraggingBoard = false;
    });

    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
      const mouseX = e.clientX - viewport.getBoundingClientRect().left;
      const mouseY = e.clientY - viewport.getBoundingClientRect().top;

      const newScale = Math.min(Math.max(scale * zoomFactor, 0.3), 2.5);
      panX = mouseX - (mouseX - panX) * (newScale / scale);
      panY = mouseY - (mouseY - panY) * (newScale / scale);
      scale = newScale;

      updateTransform();
    });

    function zoomIn() {
      scale = Math.min(scale * 1.2, 2.5);
      updateTransform();
    }
    function zoomOut() {
      scale = Math.max(scale / 1.2, 0.3);
      updateTransform();
    }
    function resetZoom() {
      if (isMpdFilterActive()) {
        fitVisibleTablesToViewport();
      } else {
        scale = 0.95;
        panX = 40;
        panY = 30;
        updateTransform();
      }
    }

    function toggleTheme() {
      document.body.classList.toggle('light-theme');
    }

    // Initial render
    updateTransform();
    renderTables();
  </script>
</body>
</html>`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
