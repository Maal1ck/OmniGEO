/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileCode2,
  FolderInput,
  RotateCcw,
  Search,
  Square,
  Terminal,
} from 'lucide-react';
import { SpatialDataset } from '../types/gis';
import { hasGeometryCoordinates } from '../core/geometryValidation';
import { PostgresDatabaseSchema, PostgresTableSchema } from '../core/postgresReportEngine';
import {
  ArcpyGenerationMode,
  EnrichmentColumnSpec,
  EnrichmentFieldType,
  EnrichmentScriptEngine,
  NamingConvention,
  SqlDialect,
  SqlGenerationMode,
  formatColumnName,
  generateEnrichmentScript,
  mapTypeToArcpy,
  mapTypeToSql,
  profileSourceColumns,
  sanitizeArcpyFieldName,
  sanitizeSqlName,
} from '../core/enrichmentScriptGenerator';
import { useTheme } from '../core/theme';
import { useI18n } from '../core/i18n';

interface SchemaEnrichmentStudioProps {
  datasets: SpatialDataset[];
  initialSourceDatasetId?: string | null;
  onGoToWorkspace: () => void;
  postgresSchema?: PostgresDatabaseSchema | null;
  onOpenPostgresReport?: () => void;
}

const FIELD_TYPES: { value: EnrichmentFieldType; label: string }[] = [
  { value: 'string', label: 'Text / String' },
  { value: 'smallint', label: 'SmallInt (16-bit)' },
  { value: 'integer', label: 'Integer (32-bit)' },
  { value: 'bigint', label: 'BigInt (64-bit)' },
  { value: 'double', label: 'Double / Float' },
  { value: 'date', label: 'Date' },
  { value: 'timestamp', label: 'Timestamp' },
  { value: 'boolean', label: 'Boolean' },
];

function isSpatialSourceForStudio(dataset: SpatialDataset): boolean {
  return (dataset.geojson?.features || [])
    .some((feature: any) => hasGeometryCoordinates(feature.geometry));
}

function getDatasetSrid(dataset: SpatialDataset): number | undefined {
  const match = dataset.detectedCRS?.code.match(/(?:EPSG:)?(\d+)$/i);
  return match ? Number(match[1]) : undefined;
}

export const SchemaEnrichmentStudio: React.FC<SchemaEnrichmentStudioProps> = ({
  datasets,
  initialSourceDatasetId,
  onGoToWorkspace,
  postgresSchema,
  onOpenPostgresReport,
}) => {
  const { theme } = useTheme();
  const { lang } = useI18n();
  const isFr = lang === 'fr';
  const isLight = theme === 'light';

  // Engine selection
  const [engine, setEngine] = useState<EnrichmentScriptEngine>('arcpy');

  // Source & target dataset selection
  const [sourceDatasetId, setSourceDatasetId] = useState<string>(() => {
    if (initialSourceDatasetId && datasets.some((d) => d.id === initialSourceDatasetId)) {
      return initialSourceDatasetId;
    }
    return datasets[0]?.id || '';
  });

  const [targetSourceMode, setTargetSourceMode] = useState<'external' | 'workspace' | 'postgres_report'>('external');
  const [workspaceTargetId, setWorkspaceTargetId] = useState<string>('');
  const [postgresTargetTableId, setPostgresTargetTableId] = useState<string>('');
  const previousPostgresSchemaRef = useRef(postgresSchema);
  const [pastedTargetColumns, setPastedTargetColumns] = useState<string>('');
  const [showExistingColsBox, setShowExistingColsBox] = useState<boolean>(true);

  // External target & source naming
  const [targetSchema, setTargetSchema] = useState<string>('public');
  const [targetTableName, setTargetTableName] = useState<string>('table_cible');
  const [sourceSchema, setSourceSchema] = useState<string>('public');
  const [sourceTableName, setSourceTableName] = useState<string>('');

  // ArcPy specific settings
  const [arcpyTargetPath, setArcpyTargetPath] = useState<string>('C:\\SIG\\BaseDonnees.gdb\\table_cible');
  const [arcpySourcePath, setArcpySourcePath] = useState<string>('');
  const [arcpyMode, setArcpyMode] = useState<ArcpyGenerationMode>('insert_from_source');
  const [arcpyAddMessages, setArcpyAddMessages] = useState<boolean>(true);

  // SQL specific settings
  const [sqlDialect, setSqlDialect] = useState<SqlDialect>('postgresql');
  const [sqlMode, setSqlMode] = useState<SqlGenerationMode>('insert_from_source');
  const [sqlWrapTransaction, setSqlWrapTransaction] = useState<boolean>(true);

  // Append & geometry settings
  const [embeddedRowLimit, setEmbeddedRowLimit] = useState<number>(500);
  const [sourceGeometryColumn, setSourceGeometryColumn] = useState<string>('geom');
  const [targetGeometryColumnOverride, setTargetGeometryColumnOverride] = useState<string>('');
  const [targetGeometrySRIDOverride, setTargetGeometrySRIDOverride] = useState<string>('');

  // Column customization
  const [namingConvention, setNamingConvention] = useState<NamingConvention>('keep');
  const [columnPrefix, setColumnPrefix] = useState<string>('');
  const [columnSearch, setColumnSearch] = useState<string>('');
  const [columns, setColumns] = useState<EnrichmentColumnSpec[]>([]);

  // Copy feedback
  const [copied, setCopied] = useState<boolean>(false);

  // Sync initialSourceDatasetId when navigated from workspace
  useEffect(() => {
    if (initialSourceDatasetId && datasets.some((d) => d.id === initialSourceDatasetId)) {
      setSourceDatasetId(initialSourceDatasetId);
    } else if (!datasets.some((d) => d.id === sourceDatasetId)) {
      setSourceDatasetId(datasets[0]?.id || '');
    }
  }, [initialSourceDatasetId, datasets, sourceDatasetId]);

  const sourceDataset = useMemo(
    () => datasets.find((d) => d.id === sourceDatasetId) || datasets[0] || null,
    [datasets, sourceDatasetId]
  );

  const otherDatasets = useMemo(
    () => datasets.filter((d) => d.id !== sourceDataset?.id),
    [datasets, sourceDataset]
  );

  // Keep workspace target valid
  useEffect(() => {
    if (targetSourceMode === 'workspace') {
      if (otherDatasets.length === 0) {
        setTargetSourceMode('external');
        setWorkspaceTargetId('');
      } else if (!otherDatasets.some((d) => d.id === workspaceTargetId)) {
        setWorkspaceTargetId(otherDatasets[0].id);
      }
    }
  }, [targetSourceMode, otherDatasets, workspaceTargetId]);

  const workspaceTargetDataset = useMemo(
    () => (targetSourceMode === 'workspace' ? otherDatasets.find((d) => d.id === workspaceTargetId) || null : null),
    [targetSourceMode, otherDatasets, workspaceTargetId]
  );

  const postgresTargetTable = useMemo<PostgresTableSchema | null>(() => {
    if (!postgresSchema || targetSourceMode !== 'postgres_report') return null;
    return postgresSchema.tables.find((table) => `${table.schema}.${table.name}` === postgresTargetTableId)
      || postgresSchema.tables[0]
      || null;
  }, [postgresSchema, targetSourceMode, postgresTargetTableId]);

  useEffect(() => {
    const schemaChanged = previousPostgresSchemaRef.current !== postgresSchema;
    previousPostgresSchemaRef.current = postgresSchema;
    if (!postgresSchema?.tables.length) return;
    const hasSelectedTable = postgresSchema.tables.some(
      (table) => `${table.schema}.${table.name}` === postgresTargetTableId
    );
    if (!hasSelectedTable) {
      const firstTable = postgresSchema.tables[0];
      setPostgresTargetTableId(`${firstTable.schema}.${firstTable.name}`);
    }
    if (schemaChanged) setTargetSourceMode('postgres_report');
  }, [postgresSchema, postgresTargetTableId]);

  const targetFieldNames = useMemo(() => {
    if (workspaceTargetDataset) return workspaceTargetDataset.fields.map((field) => field.name);
    if (postgresTargetTable) return postgresTargetTable.columns.map((column) => column.name);
    return pastedTargetColumns
      .split(/[\r\n,;\t]+/)
      .map((field) => field.trim().replace(/^["'`[\]]+|["'`[\]]+$/g, ''))
      .filter(Boolean);
  }, [workspaceTargetDataset, postgresTargetTable, pastedTargetColumns]);

  const existingTargetColumnSet = useMemo(
    () => new Set(targetFieldNames.map((field) => field.toLowerCase())),
    [targetFieldNames]
  );

  const targetFieldTypeMap = useMemo(() => {
    const map = new Map<string, string>();
    if (workspaceTargetDataset) {
      for (const field of workspaceTargetDataset.fields) {
        map.set(field.name.toLowerCase(), field.type);
      }
    } else if (postgresTargetTable) {
      for (const col of postgresTargetTable.columns) {
        map.set(col.name.toLowerCase(), col.dataType);
      }
    }
    return map;
  }, [workspaceTargetDataset, postgresTargetTable]);

  // Update default source paths/names when sourceDataset changes
  useEffect(() => {
    if (!sourceDataset) {
      setColumns([]);
      return;
    }

    const cleanSourceTable = sanitizeSqlName(sourceDataset.name).toLowerCase();
    setSourceTableName(cleanSourceTable);

    const ext = sourceDataset.format === 'excel' ? '.xlsx'
      : sourceDataset.format === 'csv' ? '.csv'
      : sourceDataset.format === 'shapefile' ? '.shp'
      : sourceDataset.format === 'filegdb' ? ''
      : '';
    const origName = sourceDataset.originalFileName || `${sourceDataset.name}${ext}`;
    if (sourceDataset.format === 'filegdb') {
      setArcpySourcePath(`C:\\SIG\\Source.gdb\\${sanitizeArcpyFieldName(sourceDataset.name)}`);
    } else {
      setArcpySourcePath(`C:\\SIG\\Donnees\\${origName}`);
    }

    const targetNameByLower = new Map(targetFieldNames.map((field) => [field.toLowerCase(), field]));
    const hasKnownTargetFields = targetFieldNames.length > 0;
    const profiled = profileSourceColumns(sourceDataset, existingTargetColumnSet, namingConvention, columnPrefix)
      .map((column) => {
        const isSystemOid = /^(objectid|fid|ogc_fid|shape|shape_length|shape_area|geom|geometry)$/i.test(column.sourceName);
        if (!hasKnownTargetFields) {
          return {
            ...column,
            existsInTarget: false,
            selected: !isSystemOid,
          };
        }
        const targetName = targetNameByLower.get(column.sourceName.toLowerCase())
          || targetNameByLower.get(column.targetName.toLowerCase());
        return targetName
          ? {
              ...column,
              targetName,
              existsInTarget: true,
              selected: !isSystemOid,
            }
          : {
              ...column,
              existsInTarget: false,
              selected: false,
            };
      });
    setColumns(profiled);

    setSourceGeometryColumn(
      profiled.find((column) => /^(geom|geometry|shape)$/i.test(column.sourceName))?.sourceName || 'geom'
    );
  }, [sourceDataset?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // When workspace target changes, sync target name and path
  useEffect(() => {
    if (!sourceDataset || !workspaceTargetDataset) return;
    const cleanTgt = sanitizeSqlName(workspaceTargetDataset.name).toLowerCase();
    setTargetTableName(cleanTgt);
    setArcpyTargetPath(`C:\\SIG\\BaseDonnees.gdb\\${sanitizeArcpyFieldName(workspaceTargetDataset.name)}`);
  }, [workspaceTargetDataset?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sourceDataset || !postgresTargetTable) return;
    setTargetSchema(postgresTargetTable.schema);
    setTargetTableName(sanitizeSqlName(postgresTargetTable.name).toLowerCase());
  }, [postgresTargetTable?.schema, postgresTargetTable?.name, sourceDataset?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const targetGeometryColumn = useMemo(() => {
    const schemaGeometry = postgresTargetTable?.columns.find((column) => column.isGeometry)?.name;
    if (schemaGeometry) return schemaGeometry;
    const workspaceGeometry = workspaceTargetDataset?.fields.find((field) => /^(geom|geometry|shape)$/i.test(field.name))?.name;
    if (workspaceGeometry) return workspaceGeometry;
    if (workspaceTargetDataset && !workspaceTargetDataset.isNonSpatial && workspaceTargetDataset.geometryType !== 'Unknown') {
      return 'geom';
    }
    const pastedGeometry = pastedTargetColumns
      .split(/[\r\n,;\t]+/)
      .map((column) => column.trim().replace(/^["'`[\]]+|["'`[\]]+$/g, ''))
      .find((column) => /^(geom|geometry|shape)$/i.test(column));
    return pastedGeometry || '';
  }, [postgresTargetTable, workspaceTargetDataset, pastedTargetColumns]);

  const targetGeometrySRID = useMemo(() => {
    if (targetGeometrySRIDOverride.trim()) {
      const parsed = Number(targetGeometrySRIDOverride);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    const schemaSrid = postgresTargetTable?.columns.find((column) => column.isGeometry)?.srid;
    if (schemaSrid) return schemaSrid;
    const crsCode = workspaceTargetDataset?.detectedCRS?.code;
    const match = crsCode?.match(/(?:EPSG:)?(\d+)$/i);
    return match ? Number(match[1]) : undefined;
  }, [targetGeometrySRIDOverride, postgresTargetTable, workspaceTargetDataset]);

  const targetGeometryType = postgresTargetTable?.columns.find((column) => column.isGeometry)?.geometryType
    || (workspaceTargetDataset && workspaceTargetDataset.geometryType !== 'Unknown'
      ? workspaceTargetDataset.geometryType
      : undefined);

  // Re-evaluate target matches when the chosen target schema changes.
  useEffect(() => {
    const hasKnownTargets = targetFieldNames.length > 0;
    const targetNameByLower = new Map(targetFieldNames.map((field) => [field.toLowerCase(), field]));
    setColumns((prev) =>
      prev.map((col) => {
        const isSystemOid = /^(objectid|fid|ogc_fid|shape|shape_length|shape_area|geom|geometry)$/i.test(col.sourceName);
        if (!hasKnownTargets) {
          return {
            ...col,
            targetName: col.targetName || formatColumnName(col.sourceName, namingConvention, columnPrefix),
            existsInTarget: false,
            selected: col.existsInTarget ? !isSystemOid : col.selected,
          };
        }
        const targetName = targetNameByLower.get(col.targetName.toLowerCase())
          || targetNameByLower.get(col.sourceName.toLowerCase());
        const exists = Boolean(targetName);
        const wasExisting = col.existsInTarget;
        return {
          ...col,
          targetName: targetName || col.targetName,
          existsInTarget: exists,
          selected: exists ? (wasExisting ? col.selected : !isSystemOid) : false,
        };
      })
    );
  }, [targetFieldNames]); // eslint-disable-line react-hooks/exhaustive-deps

  // Apply naming convention or prefix changes across all columns
  const applyNamingRules = (nextConvention: NamingConvention, nextPrefix: string) => {
    setNamingConvention(nextConvention);
    setColumnPrefix(nextPrefix);
    const hasKnownTargets = targetFieldNames.length > 0;
    const targetNameByLower = new Map(targetFieldNames.map((field) => [field.toLowerCase(), field]));
    setColumns((prev) =>
      prev.map((col) => {
        const isSystemOid = /^(objectid|fid|ogc_fid|shape|shape_length|shape_area|geom|geometry)$/i.test(col.sourceName);
        const formattedName = formatColumnName(col.sourceName, nextConvention, nextPrefix);
        if (!hasKnownTargets) {
          return {
            ...col,
            targetName: formattedName,
            existsInTarget: false,
          };
        }
        const matchedTarget = targetNameByLower.get(formattedName.toLowerCase())
          || targetNameByLower.get(col.sourceName.toLowerCase());
        return {
          ...col,
          targetName: matchedTarget || formattedName,
          existsInTarget: Boolean(matchedTarget),
          selected: Boolean(matchedTarget) && !isSystemOid,
        };
      })
    );
  };

  // Switch SQL schema default neatly when dialect switches
  const handleSqlDialectChange = (nextDialect: SqlDialect) => {
    setSqlDialect(nextDialect);
    if (nextDialect === 'sqlserver' && targetSchema === 'public') {
      setTargetSchema('dbo');
      if (sourceSchema === 'public') setSourceSchema('dbo');
    } else if (nextDialect === 'postgresql' && targetSchema === 'dbo') {
      setTargetSchema('public');
      if (sourceSchema === 'dbo') setSourceSchema('public');
    } else if (nextDialect === 'oracle' && (targetSchema === 'public' || targetSchema === 'dbo')) {
      setTargetSchema('');
      if (sourceSchema === 'public' || sourceSchema === 'dbo') setSourceSchema('');
    }
  };

  // Update a single column property
  const updateColumn = (sourceName: string, patch: Partial<EnrichmentColumnSpec>) => {
    const hasKnownTargets = targetFieldNames.length > 0;
    setColumns((prev) =>
      prev.map((col) => {
        if (col.sourceName !== sourceName) return col;
        const updated = { ...col, ...patch };
        if (patch.targetName !== undefined) {
          const trimmedTarget = patch.targetName.trim();
          if (hasKnownTargets) {
            updated.existsInTarget = existingTargetColumnSet.has(trimmedTarget.toLowerCase());
            if (!updated.existsInTarget) updated.selected = false;
          } else {
            updated.existsInTarget = false;
            if (!trimmedTarget) updated.selected = false;
          }
        }
        if (patch.targetType === 'string' && (!updated.length || updated.length <= 0)) {
          updated.length = Math.max(50, Math.min(255, updated.maxObservedLength || 100));
        }
        return updated;
      })
    );
  };

  const autoMapColumnsByName = () => {
    const hasKnownTargets = targetFieldNames.length > 0;
    const targetNameByLower = new Map(targetFieldNames.map((field) => [field.toLowerCase(), field]));
    setColumns((prev) =>
      prev.map((c) => {
        const isSystemOid = /^(objectid|fid|ogc_fid|shape|shape_length|shape_area|geom|geometry)$/i.test(c.sourceName);
        if (!hasKnownTargets) {
          const formatted = formatColumnName(c.sourceName, namingConvention, columnPrefix);
          return { ...c, targetName: formatted, existsInTarget: false, selected: !isSystemOid };
        }
        const formatted = formatColumnName(c.sourceName, namingConvention, columnPrefix);
        const matchedTarget = targetNameByLower.get(c.sourceName.toLowerCase())
          || targetNameByLower.get(formatted.toLowerCase());
        return matchedTarget
          ? { ...c, targetName: matchedTarget, existsInTarget: true, selected: !isSystemOid }
          : { ...c, existsInTarget: false, selected: false };
      })
    );
  };

  const selectAllColumns = () => {
    const hasKnownTargets = targetFieldNames.length > 0;
    setColumns((prev) => prev.map((c) => {
      const isSystemOid = /^(objectid|fid|ogc_fid|shape|shape_length|shape_area|geom|geometry)$/i.test(c.sourceName);
      if (isSystemOid) return { ...c, selected: false };
      if (hasKnownTargets) return { ...c, selected: c.existsInTarget };
      return { ...c, selected: Boolean(c.targetName.trim()) };
    }));
  };

  const selectNoColumns = () => {
    setColumns((prev) => prev.map((c) => ({ ...c, selected: false })));
  };

  const resetColumnsFromProfile = () => {
    if (!sourceDataset) return;
    setNamingConvention('keep');
    setColumnPrefix('');
    const hasKnownTargets = targetFieldNames.length > 0;
    const targetNameByLower = new Map(targetFieldNames.map((field) => [field.toLowerCase(), field]));
    setColumns(profileSourceColumns(sourceDataset, existingTargetColumnSet, 'keep', '').map((column) => {
      const isSystemOid = /^(objectid|fid|ogc_fid|shape|shape_length|shape_area|geom|geometry)$/i.test(column.sourceName);
      if (!hasKnownTargets) {
        return { ...column, existsInTarget: false, selected: !isSystemOid };
      }
      const targetName = targetNameByLower.get(column.sourceName.toLowerCase())
        || targetNameByLower.get(column.targetName.toLowerCase());
      return targetName
        ? { ...column, targetName, existsInTarget: true, selected: !isSystemOid }
        : { ...column, existsInTarget: false, selected: false };
    }));
  };

  const duplicateTargetNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const col of columns) {
      if (!col.selected || !col.targetName.trim()) continue;
      const key = col.targetName.trim().toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const duplicates = new Set<string>();
    for (const [key, count] of counts.entries()) {
      if (count > 1) duplicates.add(key);
    }
    return duplicates;
  }, [columns]);

  // Generate script reactively
  const generatedResult = useMemo(() => {
    if (!sourceDataset) return null;
    return generateEnrichmentScript({
      engine,
      appendOnly: true,
      sourceDataset,
      targetSchema,
      targetTableName,
      sourceSchema,
      sourceTableName,
      arcpyTargetPath,
      arcpySourcePath,
      arcpyMode,
      arcpyUseEditSession: false,
      arcpyAddMessages,
      sqlDialect,
      sqlMode,
      sqlWrapTransaction,
      sqlIncludeComments: false,
      targetJoinKey: '',
      sourceJoinKey: '',
      additionalJoinKeys: [],
      caseInsensitiveJoin: false,
      overwritePolicy: 'overwrite',
      embeddedRowLimit,
      sourceGeometryColumn,
      targetGeometryColumn: targetGeometryColumnOverride || targetGeometryColumn,
      targetGeometrySRID,
      targetGeometryType,
      targetFieldsKnown: targetSourceMode !== 'external' || targetFieldNames.length > 0,
      knownTargetFields: targetFieldNames,
      columns,
    });
  }, [
    engine,
    sourceDataset,
    targetSchema,
    targetTableName,
    sourceSchema,
    sourceTableName,
    arcpyTargetPath,
    arcpySourcePath,
    arcpyMode,
    arcpyAddMessages,
    sqlDialect,
    sqlMode,
    sqlWrapTransaction,
    embeddedRowLimit,
    sourceGeometryColumn,
    targetGeometryColumnOverride,
    targetGeometryColumn,
    targetGeometrySRID,
    targetGeometryType,
    targetSourceMode,
    targetFieldNames,
    columns,
  ]);

  const filteredColumns = useMemo(() => {
    const q = columnSearch.trim().toLowerCase();
    if (!q) return columns;
    return columns.filter(
      (c) =>
        c.sourceName.toLowerCase().includes(q) ||
        c.targetName.toLowerCase().includes(q) ||
        c.alias.toLowerCase().includes(q)
    );
  }, [columns, columnSearch]);

  const codeLines = useMemo(() => {
    if (!generatedResult) return [];
    return generatedResult.code.split('\n');
  }, [generatedResult]);

  const handleCopy = async () => {
    if (!generatedResult) return;
    try {
      await navigator.clipboard.writeText(generatedResult.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback copy
      const ta = document.createElement('textarea');
      ta.value = generatedResult.code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownload = () => {
    if (!generatedResult) return;
    const mime = generatedResult.fileExtension === 'py' ? 'text/x-python;charset=utf-8' : 'application/sql;charset=utf-8';
    const blob = new Blob([generatedResult.code], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = generatedResult.suggestedFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const isEmbeddedMode =
    (engine === 'arcpy' && arcpyMode === 'standalone_embedded') ||
    (engine === 'sql' && sqlMode === 'standalone_embedded');

  const needsExternalSourceRef =
    (engine === 'arcpy' && arcpyMode === 'insert_from_source') ||
    (engine === 'sql' && sqlMode === 'insert_from_source');

  // Shared surface styles (single-elevation, hairline borders, high contrast in both themes)
  const panelBg = isLight ? 'bg-white border-[#D4DFD3]' : 'bg-[#101917] border-white/[0.08]';
  const subSurface = isLight ? 'bg-[#F3F8F1] border-[#D4DFD3]' : 'bg-[#0D1413] border-white/[0.08]';
  const inputCls = isLight
    ? 'bg-white border-[#C2D2C2] text-stone-900 placeholder-stone-400 focus:border-amber-600 focus:outline-none'
    : 'bg-[#0C1312] border-stone-700/80 text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none';
  const mutedText = isLight ? 'text-stone-500' : 'text-stone-400';
  const labelText = isLight ? 'text-stone-700' : 'text-stone-300';

  // Empty state when no dataset is imported
  if (!sourceDataset) {
    return (
      <div className={`flex-1 flex items-center justify-center p-8 overflow-y-auto ${isLight ? 'bg-[#F3F8F1]' : 'bg-[#0D1413]'}`}>
        <div className={`max-w-xl w-full rounded-xl border p-8 ${panelBg}`}>
          <div className="flex items-center gap-3 mb-4">
            <div className={`w-10 h-10 rounded-lg border flex items-center justify-center ${
              isLight ? 'bg-[#F3F7F1] border-[#D4DFD3] text-amber-700' : 'bg-[#15201E] border-white/[0.08] text-amber-400'
            }`}>
              <FileCode2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold tracking-tight">
                {isFr ? 'Générateur de Scripts d\'Ajout (Append · ArcPy & SQL)' : 'Append & Column Mapping Script Studio (ArcPy & SQL)'}
              </h1>
              <p className={`text-xs ${mutedText}`}>
                {isFr
                  ? 'Mappez simplement les colonnes source vers la table cible et ajoutez les lignes sans jointure.'
                  : 'Map source columns directly to your target table and generate an append script without joins.'}
              </p>
            </div>
          </div>

          <div className={`rounded-lg border p-4 mb-6 space-y-2.5 text-xs ${subSurface}`}>
            <div className="flex items-start gap-2.5">
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums">01.</span>
              <p className={labelText}>
                {isFr
                  ? 'Importez la table source dans l\'espace de travail (Excel, CSV, Shapefile, GeoPackage, FileGDB ou GeoJSON).'
                  : 'Import your source file into the Workspace (Excel, CSV, Shapefile, GeoPackage, FileGDB, or GeoJSON).'}
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums">02.</span>
              <p className={labelText}>
                {isFr
                  ? 'Choisissez la table cible et associez chaque colonne source à sa colonne cible.'
                  : 'Select the target table and map each source column to its target column.'}
              </p>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-400 tabular-nums">03.</span>
              <p className={labelText}>
                {isFr
                  ? 'Téléchargez un script d\'ajout ArcPy (.py) ou SQL (.sql — PostgreSQL, SQL Server, Oracle, SQLite) prêt à exécuter.'
                  : 'Download a ready-to-run ArcPy (.py) or SQL (.sql — PostgreSQL, SQL Server, Oracle, SQLite) append script.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onGoToWorkspace}
            className="inline-flex items-center gap-2 rounded-lg bg-[#A3694A] px-4 py-2.5 text-xs font-semibold text-stone-950 hover:bg-[#B47858] transition-colors cursor-pointer"
          >
            <FolderInput className="w-4 h-4" />
            <span>{isFr ? 'Importer un fichier dans l\'Espace de Travail' : 'Import a Dataset in Workspace'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  const selectedCount = columns.filter((c) => c.selected).length;

  return (
    <div className={`flex-1 flex flex-col overflow-hidden ${isLight ? 'bg-[#F3F8F1] text-stone-900' : 'bg-[#0D1413] text-stone-100'}`}>
      {/* Top Action & Context Bar */}
      <div className={`shrink-0 border-b px-5 py-3 flex flex-wrap items-center justify-between gap-4 ${
        isLight ? 'bg-white border-[#D4DFD3]' : 'bg-[#101917] border-white/[0.08]'
      }`}>
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
            isLight ? 'bg-[#F3F7F1] border-[#D4DFD3] text-amber-700' : 'bg-[#15201E] border-white/[0.08] text-amber-400'
          }`}>
            <FileCode2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-sm font-bold tracking-tight truncate">
              {isFr ? 'Mappage & Ajout de Colonnes (Append)' : 'Column Mapping & Append Script Studio'}
            </h1>
            <div className={`flex items-center gap-2 text-[11px] font-mono tabular-nums ${mutedText}`}>
              <span>
                {selectedCount} {isFr ? 'colonnes mappées' : 'mapped columns'}
              </span>
              {targetFieldNames.length > 0 && (
                <>
                  <span>·</span>
                  <span>
                    {targetFieldNames.length} {isFr ? 'champs cible disponibles' : 'target fields available'}
                  </span>
                </>
              )}
              <span>·</span>
              <span>
                {sourceDataset.featureCount.toLocaleString()} {isFr ? 'lignes sources' : 'source rows'}
              </span>
              {generatedResult && (
                <>
                  <span>·</span>
                  <span>
                    {generatedResult.lineCount} {isFr ? 'lignes de script' : 'script lines'}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Engine Segmented Switcher */}
        <div className="flex items-center gap-3">
          <div className={`inline-flex rounded-lg border p-0.5 ${subSurface}`}>
            <button
              type="button"
              onClick={() => setEngine('arcpy')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                engine === 'arcpy'
                  ? 'bg-[#A3694A] text-stone-950 font-semibold'
                  : isLight
                    ? 'text-stone-600 hover:text-stone-950'
                    : 'text-stone-400 hover:text-stone-100'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>ArcPy (.py)</span>
            </button>
            <button
              type="button"
              onClick={() => setEngine('sql')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                engine === 'sql'
                  ? 'bg-[#A3694A] text-stone-950 font-semibold'
                  : isLight
                    ? 'text-stone-600 hover:text-stone-950'
                    : 'text-stone-400 hover:text-stone-100'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>SQL (.sql)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Two-Column Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1.18fr)_minmax(0,0.82fr)] overflow-hidden">
        {/* LEFT PANE: Configuration & Column Mapping */}
        <div className={`overflow-y-auto p-5 space-y-5 border-r ${
          isLight ? 'border-[#D4DFD3]' : 'border-white/[0.08]'
        }`}>
          {/* 1. Source & Target Definition */}
          <section className={`rounded-xl border p-4 space-y-4 ${panelBg}`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                {isFr ? '1. Table Source & Table Cible' : '1. Source & Target Tables'}
              </h2>
              <div className={`inline-flex flex-wrap rounded-md border p-0.5 text-[11px] ${subSurface}`}>
                <button
                  type="button"
                  onClick={() => setTargetSourceMode('external')}
                  aria-pressed={targetSourceMode === 'external'}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    targetSourceMode === 'external'
                      ? isLight
                        ? 'bg-white text-stone-900 font-semibold shadow-xs'
                        : 'bg-white/[0.1] text-stone-100 font-semibold'
                      : mutedText
                  }`}
                >
                  {isFr ? 'Table cible externe' : 'External target'}
                </button>
                <button
                  type="button"
                  disabled={otherDatasets.length === 0}
                  onClick={() => setTargetSourceMode('workspace')}
                  aria-pressed={targetSourceMode === 'workspace'}
                  title={
                    otherDatasets.length === 0
                      ? (isFr ? 'Importez au moins 2 tables dans l\'espace de travail pour activer la comparaison directe' : 'Import at least 2 datasets to compare directly')
                      : undefined
                  }
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    targetSourceMode === 'workspace'
                      ? isLight
                        ? 'bg-white text-stone-900 font-semibold shadow-xs'
                        : 'bg-white/[0.1] text-stone-100 font-semibold'
                      : mutedText
                  }`}
                >
                  {isFr ? 'Table du Workspace' : 'Workspace target'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (postgresSchema?.tables.length) {
                      setTargetSourceMode('postgres_report');
                    } else {
                      onOpenPostgresReport?.();
                    }
                  }}
                  aria-pressed={targetSourceMode === 'postgres_report'}
                  title={
                    postgresSchema?.tables.length
                      ? `${postgresSchema.databaseName} · ${postgresSchema.tables.length} ${isFr ? 'tables importées' : 'imported tables'}`
                      : (isFr ? 'Ouvrir le rapport PostgreSQL pour importer un schéma' : 'Open the PostgreSQL report to import a schema')
                  }
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    targetSourceMode === 'postgres_report'
                      ? isLight
                        ? 'bg-white text-stone-900 font-semibold shadow-xs'
                        : 'bg-white/[0.1] text-stone-100 font-semibold'
                      : mutedText
                  }`}
                >
                  {isFr ? 'Rapport PostgreSQL' : 'PostgreSQL report'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {/* Source Dataset */}
              <div className="space-y-1.5">
                <label className={`block text-[11px] font-medium ${labelText}`}>
                  {isFr ? 'Fichier source (lignes à insérer)' : 'Source dataset (rows to insert)'}
                </label>
                <select
                  value={sourceDataset.id}
                  onChange={(e) => setSourceDatasetId(e.target.value)}
                  className={`w-full rounded-lg border px-2.5 py-2 text-xs font-medium ${inputCls}`}
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.format.toUpperCase()} · {d.fields.length} col · {d.featureCount} lig)
                    </option>
                  ))}
                </select>
                <p className={`text-[11px] font-mono tabular-nums ${mutedText}`}>
                  {sourceDataset.originalFileName} · {sourceDataset.isNonSpatial ? (isFr ? 'Table non spatiale' : 'Non-spatial table') : sourceDataset.geometryType}
                </p>
              </div>

              {/* Workspace Target OR External Target Name */}
              {targetSourceMode === 'postgres_report' ? (
                <div className="space-y-1.5">
                  <label className={`block text-[11px] font-medium ${labelText}`}>
                    {isFr ? 'Table du rapport importé' : 'Imported report table'}
                  </label>
                  {postgresSchema?.tables.length ? (
                    <>
                      <select
                        value={postgresTargetTable ? `${postgresTargetTable.schema}.${postgresTargetTable.name}` : ''}
                        onChange={(event) => setPostgresTargetTableId(event.target.value)}
                        className={`w-full rounded-lg border px-2.5 py-2 text-xs font-medium ${inputCls}`}
                      >
                        {postgresSchema.tables.map((table) => (
                          <option key={`${table.schema}.${table.name}`} value={`${table.schema}.${table.name}`}>
                            {table.schema}.{table.name} ({table.columns.length} col)
                          </option>
                        ))}
                      </select>
                      <p className={`text-[11px] font-mono tabular-nums ${mutedText}`}>
                        {postgresSchema.databaseName} · {existingTargetColumnSet.size} {isFr ? 'colonnes disponibles' : 'columns available'}
                      </p>
                      {engine === 'arcpy' && (
                        <div className="space-y-1">
                          <label className={`block text-[11px] font-medium ${labelText}`}>
                            {isFr ? 'Chemin de la cible ArcGIS' : 'ArcGIS output target path'}
                          </label>
                          <input
                            type="text"
                            value={arcpyTargetPath}
                            onChange={(event) => {
                              setArcpyTargetPath(event.target.value);
                              const lastSegment = event.target.value.split(/[\\/]/).filter(Boolean).pop();
                              if (lastSegment) setTargetTableName(lastSegment.replace(/\.[^.]+$/, ''));
                            }}
                            placeholder="C:\SIG\BaseDonnees.gdb\parcelles"
                            className={`w-full rounded-lg border px-2.5 py-2 text-xs font-mono ${inputCls}`}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={onOpenPostgresReport}
                      className={`w-full rounded-lg border border-dashed px-3 py-2 text-start text-xs transition-colors ${
                        isLight ? 'border-[#C2D2C2] text-stone-600 hover:bg-[#F3F8F1]' : 'border-stone-700 text-stone-400 hover:bg-white/[0.03]'
                      }`}
                    >
                      {isFr ? 'Importer un rapport PostgreSQL…' : 'Import a PostgreSQL report…'}
                    </button>
                  )}
                </div>
              ) : targetSourceMode === 'workspace' ? (
                <div className="space-y-1.5">
                  <label className={`block text-[11px] font-medium ${labelText}`}>
                    {isFr ? 'Table cible (comparaison automatique du schéma)' : 'Target dataset (automatic schema diff)'}
                  </label>
                  <select
                    value={workspaceTargetId}
                    onChange={(e) => setWorkspaceTargetId(e.target.value)}
                    className={`w-full rounded-lg border px-2.5 py-2 text-xs font-medium ${inputCls}`}
                  >
                    {otherDatasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.fields.length} col · {d.featureCount} lig)
                      </option>
                    ))}
                  </select>
                  {workspaceTargetDataset && (
                    <p className={`text-[11px] font-mono tabular-nums ${mutedText}`}>
                      {existingTargetColumnSet.size} {isFr ? 'colonnes déjà présentes dans la cible' : 'existing columns detected in target'}
                    </p>
                  )}
                </div>
              ) : engine === 'sql' ? (
                <div className="grid grid-cols-[96px_1fr] gap-2">
                  <div className="space-y-1.5">
                    <label className={`block text-[11px] font-medium ${labelText}`}>
                      {isFr ? 'Schéma' : 'Schema'}
                    </label>
                    <input
                      type="text"
                      value={targetSchema}
                      onChange={(e) => setTargetSchema(e.target.value)}
                      disabled={sqlDialect === 'sqlite'}
                      placeholder={sqlDialect === 'sqlserver' ? 'dbo' : 'public'}
                      className={`w-full rounded-lg border px-2.5 py-2 text-xs font-mono disabled:opacity-40 ${inputCls}`}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className={`block text-[11px] font-medium ${labelText}`}>
                      {isFr ? 'Nom de la table cible' : 'Target table name'}
                    </label>
                    <input
                      type="text"
                      value={targetTableName}
                      onChange={(e) => setTargetTableName(e.target.value)}
                      placeholder="ma_table_cible"
                      className={`w-full rounded-lg border px-2.5 py-2 text-xs font-mono ${inputCls}`}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className={`block text-[11px] font-medium ${labelText}`}>
                    {isFr ? 'Chemin de la classe d\'entités / table cible (GDB, SDE, SHP)' : 'Target Feature Class / Table path (GDB, SDE, SHP)'}
                  </label>
                  <input
                    type="text"
                    value={arcpyTargetPath}
                    onChange={(e) => {
                      setArcpyTargetPath(e.target.value);
                      const lastSeg = e.target.value.split(/[\\/]/).filter(Boolean).pop();
                      if (lastSeg) setTargetTableName(lastSeg.replace(/\.[^.]+$/, ''));
                    }}
                    placeholder="C:\SIG\BaseDonnees.gdb\parcelles"
                    className={`w-full rounded-lg border px-2.5 py-2 text-xs font-mono ${inputCls}`}
                  />
                </div>
              )}
            </div>

            {/* Secondary path / source table row when needed */}
            {needsExternalSourceRef && (
              <div className={`grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2 border-t ${isLight ? 'border-[#E1E8DF]' : 'border-white/[0.06]'}`}>
                {engine === 'sql' ? (
                  <>
                    <div className="grid grid-cols-[96px_1fr] gap-2">
                      <div className="space-y-1">
                        <label className={`block text-[11px] font-medium ${labelText}`}>
                          {isFr ? 'Schéma source' : 'Source schema'}
                        </label>
                        <input
                          type="text"
                          value={sourceSchema}
                          onChange={(e) => setSourceSchema(e.target.value)}
                          disabled={sqlDialect === 'sqlite'}
                          placeholder={sqlDialect === 'sqlserver' ? 'dbo' : 'public'}
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono disabled:opacity-40 ${inputCls}`}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className={`block text-[11px] font-medium ${labelText}`}>
                          {isFr ? 'Table source / staging en BDD' : 'Source / staging table in DB'}
                        </label>
                        <input
                          type="text"
                          value={sourceTableName}
                          onChange={(e) => setSourceTableName(e.target.value)}
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                        />
                      </div>
                    </div>
                    {targetSourceMode === 'workspace' && (
                      <div className="grid grid-cols-[96px_1fr] gap-2">
                        <div className="space-y-1">
                          <label className={`block text-[11px] font-medium ${labelText}`}>
                            {isFr ? 'Schéma cible' : 'Target schema'}
                          </label>
                          <input
                            type="text"
                            value={targetSchema}
                            onChange={(e) => setTargetSchema(e.target.value)}
                            disabled={sqlDialect === 'sqlite'}
                            className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono disabled:opacity-40 ${inputCls}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className={`block text-[11px] font-medium ${labelText}`}>
                            {isFr ? 'Nom SQL table cible' : 'Target SQL table name'}
                          </label>
                          <input
                            type="text"
                            value={targetTableName}
                            onChange={(e) => setTargetTableName(e.target.value)}
                            className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                          />
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="space-y-1">
                      <label className={`block text-[11px] font-medium ${labelText}`}>
                        {isFr ? 'Chemin du fichier source sur disque (CSV, XLSX, GDB, SHP)' : 'Source table/file path on disk (CSV, XLSX, GDB, SHP)'}
                      </label>
                      <input
                        type="text"
                        value={arcpySourcePath}
                        onChange={(e) => setArcpySourcePath(e.target.value)}
                        placeholder="C:\SIG\Donnees\source.xlsx"
                        className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                      />
                    </div>
                    {targetSourceMode === 'workspace' && (
                      <div className="space-y-1">
                        <label className={`block text-[11px] font-medium ${labelText}`}>
                          {isFr ? 'Chemin cible ArcGIS (GDB / SDE)' : 'ArcGIS Target Path (GDB / SDE)'}
                        </label>
                        <input
                          type="text"
                          value={arcpyTargetPath}
                          onChange={(e) => setArcpyTargetPath(e.target.value)}
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Collapsible: Paste existing target columns for diffing when external */}
            {targetSourceMode === 'external' && (
              <div className={`pt-2 border-t ${isLight ? 'border-[#E1E8DF]' : 'border-white/[0.06]'}`}>
                <button
                  type="button"
                  onClick={() => setShowExistingColsBox((v) => !v)}
                  className={`flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    isLight ? 'text-stone-700 hover:text-amber-800' : 'text-stone-300 hover:text-amber-300'
                  }`}
                >
                  {showExistingColsBox ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  <span>
                    {isFr
                      ? 'Champs de la table cible (optionnel — active le menu déroulant)'
                      : 'Target table fields (optional — enables mapping dropdown)'}
                  </span>
                  {existingTargetColumnSet.size > 0 && (
                    <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
                      · {existingTargetColumnSet.size} {isFr ? 'chargés' : 'loaded'}
                    </span>
                  )}
                </button>

                {showExistingColsBox && (
                  <div className="mt-2 space-y-1.5">
                    <textarea
                      rows={2}
                      value={pastedTargetColumns}
                      onChange={(e) => setPastedTargetColumns(e.target.value)}
                      placeholder={
                        isFr
                          ? 'Optionnel : collez les colonnes de la table cible (séparées par virgule, point-virgule ou retour à la ligne) pour choisir via liste déroulante, ex: id, code_commune, nom, geom'
                          : 'Optional: paste target column names (comma, semicolon, or newline separated) to select from a dropdown, e.g. id, code_commune, name, geom'
                      }
                      className={`w-full rounded-lg border px-2.5 py-2 text-xs font-mono ${inputCls}`}
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 2. Append Mode & Options */}
          <section className={`rounded-xl border p-4 space-y-4 ${panelBg}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                {isFr ? '2. Mode d\'ajout (Append) & options' : '2. Append mode & options'}
              </h2>

              {engine === 'sql' && (
                <div className="flex items-center gap-2">
                  <span className={`text-[11px] ${mutedText}`}>{isFr ? 'Dialecte SQL :' : 'SQL Dialect:'}</span>
                  <select
                    value={sqlDialect}
                    onChange={(e) => handleSqlDialectChange(e.target.value as SqlDialect)}
                    className={`rounded-md border px-2 py-1 text-xs font-medium ${inputCls}`}
                  >
                    <option value="postgresql">PostgreSQL / PostGIS</option>
                    <option value="sqlserver">SQL Server (T-SQL)</option>
                    <option value="oracle">Oracle (PL/SQL)</option>
                    <option value="sqlite">SQLite / GeoPackage</option>
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {([
                {
                  id: 'insert_from_source',
                  title: isFr ? 'Append depuis une table source' : 'Append from source table',
                  desc: isFr ? 'Ajoute toutes les lignes depuis un chemin ou table source en BDD.' : 'Append rows directly from a disk file or database source table.',
                },
                {
                  id: 'standalone_embedded',
                  title: isFr ? 'Append avec données intégrées' : 'Append embedded rows',
                  desc: isFr ? 'Intègre directement les lignes du Workspace dans le script.' : 'Embed Workspace rows directly inside the append script.',
                },
              ] as const).map((mode) => {
                const active = engine === 'arcpy'
                  ? arcpyMode === mode.id
                  : sqlMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      if (engine === 'arcpy') setArcpyMode(mode.id);
                      else setSqlMode(mode.id);
                    }}
                    className={`text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                      active
                        ? isLight
                          ? 'border-amber-600 bg-[#F3F7F1]'
                          : 'border-amber-500/80 bg-amber-500/[0.08]'
                        : isLight
                          ? 'border-[#D4DFD3] hover:bg-[#F7FAF5]'
                          : 'border-white/[0.08] hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{mode.title}</div>
                    <div className={`text-[11px] mt-0.5 leading-snug ${mutedText}`}>{mode.desc}</div>
                  </button>
                );
              })}
            </div>

            {engine === 'sql' && isSpatialSourceForStudio(sourceDataset) && (
              <div className={`grid grid-cols-1 sm:grid-cols-3 gap-2 border-t pt-3 ${isLight ? 'border-[#E1E8DF]' : 'border-white/[0.06]'}`}>
                <label className="space-y-1">
                  <span className={`block text-[11px] font-medium ${labelText}`}>{isFr ? 'Géométrie source' : 'Source geometry field'}</span>
                  <input
                    value={sourceGeometryColumn}
                    onChange={(event) => setSourceGeometryColumn(event.target.value)}
                    placeholder="geom"
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                  />
                </label>
                <label className="space-y-1">
                  <span className={`block text-[11px] font-medium ${labelText}`}>{isFr ? 'Géométrie cible' : 'Target geometry field'}</span>
                  <input
                    value={targetGeometryColumnOverride || targetGeometryColumn}
                    onChange={(event) => setTargetGeometryColumnOverride(event.target.value)}
                    placeholder="geom"
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                  />
                </label>
                <label className="space-y-1">
                  <span className={`block text-[11px] font-medium ${labelText}`}>{isFr ? 'SRID cible' : 'Target SRID'}</span>
                  <input
                    inputMode="numeric"
                    value={targetGeometrySRIDOverride || targetGeometrySRID || ''}
                    onChange={(event) => setTargetGeometrySRIDOverride(event.target.value)}
                    placeholder={String(getDatasetSrid(sourceDataset) || '')}
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                  />
                </label>
              </div>
            )}

            {/* Embedded Row Limit */}
            {isEmbeddedMode && (
              <div className={`flex flex-wrap items-center gap-3 text-xs pt-2 border-t ${isLight ? 'border-[#E1E8DF]' : 'border-white/[0.06]'}`}>
                <label className={`text-[11px] font-medium ${labelText}`}>
                  {isFr ? 'Limite de lignes embarquées (0 = tout) :' : 'Embedded row limit (0 = all):'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={50000}
                  value={embeddedRowLimit}
                  onChange={(e) => setEmbeddedRowLimit(Math.max(0, Number(e.target.value) || 0))}
                  className={`w-24 rounded-md border px-2 py-1 text-xs font-mono tabular-nums ${inputCls}`}
                />
                <div className="flex items-center gap-1.5 text-[11px] font-mono">
                  {[100, 500, 2000, 0].map((lim) => (
                    <button
                      key={lim}
                      type="button"
                      onClick={() => setEmbeddedRowLimit(lim)}
                      className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                        embeddedRowLimit === lim
                          ? 'border-amber-500 text-amber-600 dark:text-amber-400 font-semibold'
                          : isLight
                            ? 'border-[#C2D2C2] text-stone-600 hover:text-stone-950'
                            : 'border-stone-700 text-stone-400 hover:text-stone-100'
                      }`}
                    >
                      {lim === 0 ? (isFr ? 'Tout' : 'All') : lim}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Engine Options Checkboxes */}
            <div className={`flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t text-xs ${isLight ? 'border-[#E1E8DF]' : 'border-white/[0.06]'}`}>
              {engine === 'sql' ? (
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={sqlWrapTransaction}
                    onChange={(e) => setSqlWrapTransaction(e.target.checked)}
                    className="accent-amber-600 rounded"
                  />
                  <span className={labelText}>
                    {isFr ? 'Transaction BEGIN / COMMIT' : 'Wrap in BEGIN / COMMIT'}
                  </span>
                </label>
              ) : (
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={arcpyAddMessages}
                    onChange={(e) => setArcpyAddMessages(e.target.checked)}
                    className="accent-amber-600 rounded"
                  />
                  <span className={labelText}>arcpy.AddMessage</span>
                </label>
              )}
            </div>
          </section>

          {/* 3. Column Selection & Mapping Table */}
          <section className={`rounded-xl border overflow-hidden ${panelBg}`}>
            <div className={`p-4 border-b space-y-3 ${isLight ? 'border-[#E1E8DF]' : 'border-white/[0.06]'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  {isFr ? '3. Mappage des colonnes (Source → Cible)' : '3. Column mapping (Source → Target)'}
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  <button
                    type="button"
                    onClick={autoMapColumnsByName}
                    className="font-medium text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    {isFr ? 'Auto-mapper par nom' : 'Auto-map by name'}
                  </button>
                  <span className={mutedText}>·</span>
                  <button
                    type="button"
                    onClick={selectAllColumns}
                    className={`hover:underline cursor-pointer ${labelText}`}
                  >
                    {isFr ? 'Tout sélectionner' : 'Select all'}
                  </button>
                  <span className={mutedText}>·</span>
                  <button
                    type="button"
                    onClick={selectNoColumns}
                    className={`hover:underline cursor-pointer ${labelText}`}
                  >
                    {isFr ? 'Aucun' : 'None'}
                  </button>
                  <span className={mutedText}>·</span>
                  <button
                    type="button"
                    onClick={resetColumnsFromProfile}
                    className={`inline-flex items-center gap-1 hover:underline cursor-pointer ${mutedText}`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{isFr ? 'Réinitialiser' : 'Reset'}</span>
                  </button>
                </div>
              </div>

              {/* Filter & Naming Rules Toolbar */}
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2.5">
                <div className="relative">
                  <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${mutedText}`} />
                  <input
                    type="text"
                    value={columnSearch}
                    onChange={(e) => setColumnSearch(e.target.value)}
                    placeholder={isFr ? 'Filtrer une colonne...' : 'Filter columns...'}
                    className={`w-full rounded-lg border pl-8 pr-2.5 py-1.5 text-xs ${inputCls}`}
                  />
                </div>
                <select
                  value={namingConvention}
                  onChange={(e) => applyNamingRules(e.target.value as NamingConvention, columnPrefix)}
                  title={isFr ? 'Convention de nommage des colonnes cibles' : 'Target column naming convention'}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs ${inputCls}`}
                >
                  <option value="keep">{isFr ? 'Nom : Original' : 'Case: Original'}</option>
                  <option value="snake_case">snake_case</option>
                  <option value="lowercase">{isFr ? 'minuscules' : 'lowercase'}</option>
                  <option value="UPPERCASE">{isFr ? 'MAJUSCULES' : 'UPPERCASE'}</option>
                </select>
                <input
                  type="text"
                  value={columnPrefix}
                  onChange={(e) => applyNamingRules(namingConvention, e.target.value)}
                  placeholder={isFr ? 'Préfixe (ex: ext_)' : 'Prefix (e.g. ext_)'}
                  className={`w-32 rounded-lg border px-2.5 py-1.5 text-xs font-mono ${inputCls}`}
                />
              </div>
            </div>

            {/* Data Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className={`border-b text-[11px] font-medium ${
                    isLight ? 'bg-[#F3F8F1] border-[#D4DFD3] text-stone-600' : 'bg-[#0D1413] border-white/[0.08] text-stone-400'
                  }`}>
                    <th className="py-2 pl-3 pr-2 w-8"></th>
                    <th className="py-2 px-2">{isFr ? 'Colonne source' : 'Source field'}</th>
                    <th className="py-2 px-2">{isFr ? 'Colonne cible' : 'Target field'}</th>
                    <th className="py-2 px-2">{isFr ? 'Type' : 'Type'}</th>
                    <th className="py-2 px-2 w-16">{isFr ? 'Long.' : 'Len.'}</th>
                    <th className="py-2 px-2">{isFr ? 'Alias / Commentaire' : 'Alias / Comment'}</th>
                    <th className="py-2 pl-2 pr-3 text-right">{isFr ? 'Statut' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isLight ? 'divide-[#E1E8DF]' : 'divide-white/[0.05]'}`}>
                  {filteredColumns.map((col) => {
                    const resolvedType =
                      engine === 'sql'
                        ? mapTypeToSql(col.targetType, col.length, sqlDialect)
                        : mapTypeToArcpy(col.targetType).fieldType;
                    const showLength =
                      col.targetType === 'string' &&
                      !(engine === 'sql' && sqlDialect === 'sqlite');
                    const hasTargetList = targetFieldNames.length > 0;
                    const canToggle = hasTargetList ? col.existsInTarget : Boolean(col.targetName.trim());
                    const isDuplicate = col.selected && Boolean(col.targetName.trim()) && duplicateTargetNames.has(col.targetName.trim().toLowerCase());
                    const selectValue = hasTargetList && col.existsInTarget ? col.targetName : '';

                    return (
                      <tr
                        key={col.sourceName}
                        className={`transition-colors ${
                          col.selected
                            ? isLight
                              ? 'bg-white hover:bg-[#F7FAF5]'
                              : 'bg-transparent hover:bg-white/[0.02]'
                            : isLight
                              ? 'bg-[#F7FAF5]/60 opacity-65'
                              : 'bg-white/[0.01] opacity-55'
                        }`}
                      >
                        <td className="py-2 pl-3 pr-2 align-middle">
                          <button
                            type="button"
                            onClick={() => updateColumn(col.sourceName, { selected: !col.selected })}
                            disabled={!canToggle}
                            className="text-amber-600 dark:text-amber-400 hover:opacity-80 cursor-pointer block disabled:cursor-not-allowed disabled:opacity-30"
                            aria-label={`Toggle ${col.sourceName}`}
                          >
                            {col.selected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-stone-400" />}
                          </button>
                        </td>

                        <td className="py-2 px-2 align-middle max-w-[165px]">
                          <div className="font-mono font-medium truncate" title={col.sourceName}>
                            {col.sourceName}
                          </div>
                          <div className={`text-[10px] font-mono tabular-nums truncate ${mutedText}`} title={col.sampleValues.join(' | ')}>
                            {col.nonNullCount}/{col.totalRows}
                            {col.sampleValues[0] ? ` · ${col.sampleValues[0]}` : ''}
                          </div>
                        </td>

                        <td className="py-2 px-2 align-middle min-w-[155px]">
                          {hasTargetList ? (
                            <select
                              value={selectValue}
                              onChange={(e) => {
                                const nextTarget = e.target.value;
                                if (!nextTarget) {
                                  updateColumn(col.sourceName, { selected: false, existsInTarget: false });
                                } else {
                                  updateColumn(col.sourceName, {
                                    targetName: nextTarget,
                                    existsInTarget: true,
                                    selected: true,
                                  });
                                }
                              }}
                              className={`w-full rounded border px-2 py-1 text-xs font-mono ${inputCls}`}
                            >
                              <option value="">
                                {isFr ? '-- Ignorer (ne pas mapper) --' : '-- Ignore (do not map) --'}
                              </option>
                              {targetFieldNames.map((fieldName) => {
                                const typeHint = targetFieldTypeMap.get(fieldName.toLowerCase());
                                return (
                                  <option key={fieldName} value={fieldName}>
                                    {typeHint ? `${fieldName} (${typeHint})` : fieldName}
                                  </option>
                                );
                              })}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={col.targetName}
                              onChange={(e) => updateColumn(col.sourceName, { targetName: e.target.value })}
                              placeholder={col.sourceName}
                              className={`w-full rounded border px-2 py-1 text-xs font-mono ${inputCls}`}
                            />
                          )}
                        </td>

                        <td className="py-2 px-2 align-middle min-w-[135px]">
                          <select
                            value={col.targetType}
                            onChange={(e) => updateColumn(col.sourceName, { targetType: e.target.value as EnrichmentFieldType })}
                            className={`w-full rounded border px-1.5 py-1 text-xs ${inputCls}`}
                          >
                            {FIELD_TYPES.map((ft) => (
                              <option key={ft.value} value={ft.value}>
                                {ft.label}
                              </option>
                            ))}
                          </select>
                          <div className={`text-[10px] font-mono mt-0.5 ${mutedText}`}>
                            {resolvedType}
                          </div>
                        </td>

                        <td className="py-2 px-2 align-middle">
                          {showLength ? (
                            <input
                              type="number"
                              min={1}
                              max={4000}
                              value={col.length}
                              onChange={(e) => updateColumn(col.sourceName, { length: Math.max(1, Number(e.target.value) || 50) })}
                              className={`w-16 rounded border px-1.5 py-1 text-xs font-mono tabular-nums ${inputCls}`}
                            />
                          ) : (
                            <span className={`font-mono text-[11px] ${mutedText}`}>—</span>
                          )}
                        </td>

                        <td className="py-2 px-2 align-middle min-w-[125px]">
                          <input
                            type="text"
                            value={col.alias}
                            onChange={(e) => updateColumn(col.sourceName, { alias: e.target.value })}
                            className={`w-full rounded border px-2 py-1 text-xs ${inputCls}`}
                          />
                        </td>

                        <td className="py-2 pl-2 pr-3 align-middle text-right whitespace-nowrap">
                          {isDuplicate ? (
                            <span className={`text-[11px] font-semibold ${isLight ? 'text-amber-700' : 'text-amber-400'}`}>
                              {isFr ? 'Doublon cible' : 'Duplicate'}
                            </span>
                          ) : col.selected && (!hasTargetList || col.existsInTarget) ? (
                            <span className={`text-[11px] font-semibold ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                              {isFr ? 'Mappé' : 'Mapped'}
                            </span>
                          ) : (
                            <span className={`text-[11px] font-medium ${isLight ? 'text-stone-500' : 'text-stone-400'}`}>
                              {isFr ? 'Ignoré' : 'Skipped'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {filteredColumns.length === 0 && (
                    <tr>
                      <td colSpan={7} className={`py-8 text-center text-xs ${mutedText}`}>
                        {isFr ? 'Aucune colonne ne correspond au filtre.' : 'No columns match your filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* RIGHT PANE: Live Generated Script Preview & Export */}
        <div className={`flex flex-col overflow-hidden ${isLight ? 'bg-[#121B19] text-stone-100' : 'bg-[#0A100F] text-stone-100'}`}>
          {/* Preview Header */}
          <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#0E1614]">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {engine === 'arcpy' ? (
                  <Terminal className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <Database className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
                <span className="font-mono text-xs font-semibold text-stone-100 truncate">
                  {generatedResult?.suggestedFileName || 'enrichment_script'}
                </span>
              </div>
              {generatedResult && (
                <div className="text-[11px] font-mono text-stone-400 tabular-nums mt-0.5">
                  {generatedResult.selectedColumnsCount} {isFr ? 'champs cible' : 'target fields'} · {generatedResult.lineCount} {isFr ? 'lignes de script' : 'script lines'}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                disabled={!generatedResult}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-stone-200 hover:bg-white/[0.1] transition-colors disabled:opacity-40 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? (isFr ? 'Copié' : 'Copied') : (isFr ? 'Copier' : 'Copy')}</span>
              </button>

              <button
                type="button"
                onClick={handleDownload}
                disabled={!generatedResult}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#A3694A] px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-[#B47858] transition-colors disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {isFr ? 'Télécharger' : 'Download'} .{generatedResult?.fileExtension || (engine === 'arcpy' ? 'py' : 'sql')}
                </span>
              </button>
            </div>
          </div>

          {/* Warnings Banner (only if present) */}
          {generatedResult && generatedResult.warnings.length > 0 && (
            <div className="shrink-0 px-4 py-2.5 border-b border-amber-500/20 bg-amber-950/30 text-[11px] text-amber-200/90 space-y-1">
              {generatedResult.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Code Viewer with Line Numbers */}
          <div className="flex-1 overflow-auto font-mono text-[12px] leading-relaxed p-4 select-text">
            <table className="w-full border-collapse">
              <tbody>
                {codeLines.map((line, i) => (
                  <tr key={i} className="hover:bg-white/[0.03]">
                    <td className="pr-4 text-right select-none text-stone-600 tabular-nums align-top w-10">
                      {i + 1}
                    </td>
                    <td className="whitespace-pre text-stone-200 align-top">
                      {line || ' '}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
