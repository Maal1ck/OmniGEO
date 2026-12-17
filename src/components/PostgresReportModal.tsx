/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo } from 'react';
import { 
  Database, 
  X, 
  Download, 
  Copy, 
  Check, 
  Printer, 
  Search, 
  TableProperties, 
  Share2, 
  CheckCircle2, 
  AlertCircle, 
  Code2, 
  ChevronDown, 
  ChevronUp, 
  Network,
  Key,
  FileSpreadsheet,
  FileText,
  Archive,
  Upload,
  RotateCcw,
  SlidersHorizontal
} from 'lucide-react';
import { SpatialDataset, DefinedRelationship } from '../types/gis';
import { 
  PostgresDatabaseSchema, 
  PostgresTableSchema,
  PostgresColumnSchema,
  PostgresRelationship,
  POSTGRES_EXTRACTOR_SQL, 
  SAMPLE_POSTGRES_DATABASES, 
  generateStandaloneHtmlReport, 
  generatePhysicalDataModelHtml,
  generateSchemaComparisonHtml,
  normalizeToPostgresType,
  categorizeDataType,
  parsePostgresDDL, 
  buildSchemaFromDatasets,
  generatePythonReportScript,
  computeTableProfile,
  generateProfileSheetExcelZip,
  generateProfileSheetCsv,
  parseArcGisSchemaReport,
  parseSchemaReportForComparison,
  detectSpatialProvider,
  isBusinessTable,
  classifyTableFamily,
  getTableMetadataKey,
  getColumnMetadataKey,
  getRelationshipMetadataKey,
  createTableReferenceResolver,
  collectEffectiveRelationships,
  HtmlReportConfig,
  HTML_REPORT_FONTS,
  createDefaultHtmlReportConfig
} from '../core/postgresReportEngine';
import { DataDictionaryCustomizer } from './DataDictionaryCustomizer';
import { useTheme } from '../core/theme';
import { useI18n } from '../core/i18n';

const HTML_DICT_CONFIG_STORAGE_KEY = 'omnigeo_html_dict_config_v1';

function loadSavedHtmlConfig(): HtmlReportConfig {
  const defaults = createDefaultHtmlReportConfig();
  try {
    const raw = localStorage.getItem(HTML_DICT_CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...parsed,
      header: { ...defaults.header, ...(parsed?.header || {}) },
      sections: { ...defaults.sections, ...(parsed?.sections || {}) },
      profileRubriques: { ...defaults.profileRubriques, ...(parsed?.profileRubriques || {}) },
      physicalColumns: { ...defaults.physicalColumns, ...(parsed?.physicalColumns || {}) },
      customProfileRubriques: Array.isArray(parsed?.customProfileRubriques) ? parsed.customProfileRubriques : [],
      customSections: Array.isArray(parsed?.customSections) ? parsed.customSections : [],
      showCoverPage: parsed?.showCoverPage ?? defaults.showCoverPage,
      excludeTechnicalTables: parsed?.excludeTechnicalTables ?? defaults.excludeTechnicalTables,
      excludedTables: Array.isArray(parsed?.excludedTables) ? parsed.excludedTables : [],
      tableMetadata: parsed?.tableMetadata || {},
      columnMetadata: parsed?.columnMetadata || {},
      relationshipMetadata: parsed?.relationshipMetadata || {},
      manualRelationships: Array.isArray(parsed?.manualRelationships) ? parsed.manualRelationships : [],
    };
  } catch {
    return defaults;
  }
}

function findPostgresReportEnvelope(value: unknown): any | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') || trimmed.startsWith('['))) {
      try {
        return findPostgresReportEnvelope(JSON.parse(trimmed));
      } catch {
        return null;
      }
    }
  }
  if (!value || typeof value !== 'object') return null;

  if (Array.isArray(value)) {
    for (const item of value) {
      const report = findPostgresReportEnvelope(item);
      if (report) return report;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  if (Array.isArray(record.tables) && record.tables.length > 0) {
    return record;
  }

  for (const key of [
    'omnigeo_db_report',
    'data',
    'result',
    'results',
    'report',
    'schema',
  ]) {
    if (record[key] !== undefined) {
      const report = findPostgresReportEnvelope(record[key]);
      if (report) return report;
    }
  }

  for (const nested of Object.values(record)) {
    const report = findPostgresReportEnvelope(nested);
    if (report) return report;
  }

  return null;
}

interface PostgresReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  datasets: SpatialDataset[];
  definedRelationships?: DefinedRelationship[];
  onOpenRelationshipMapper?: () => void;
  onSchemaImported?: (schema: PostgresDatabaseSchema) => void;
}

export const PostgresReportModal: React.FC<PostgresReportModalProps> = ({
  isOpen,
  onClose,
  datasets,
  definedRelationships = [],
  onOpenRelationshipMapper,
  onSchemaImported,
}) => {
  const { theme } = useTheme();
  const { lang: appLang } = useI18n();

  // Report language switcher: 'fr' or 'en'
  const [reportLang, setReportLang] = useState<'fr' | 'en'>(() => (appLang === 'en' ? 'en' : 'fr'));

  // Active view tab in modal: dictionary | customize | mpd | sources | code
  const [activeTab, setActiveTab] = useState<'preview' | 'customize' | 'mpd' | 'sources' | 'code'>('preview');

  // HTML Data Dictionary customization config (rubriques, header, logos, typography)
  const [htmlConfig, setHtmlConfig] = useState<HtmlReportConfig>(() => loadSavedHtmlConfig());

  const handleUpdateHtmlConfig = (next: HtmlReportConfig) => {
    setHtmlConfig(next);
    try {
      localStorage.setItem(HTML_DICT_CONFIG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // If embedded logos exceed localStorage quota, persist without logos so other settings remain saved
      try {
        localStorage.setItem(
          HTML_DICT_CONFIG_STORAGE_KEY,
          JSON.stringify({ ...next, header: { ...next.header, logoLeft: '', logoRight: '' } })
        );
      } catch {
        // Ignore storage errors
      }
    }
  };

  // Active database schema being reported
  const [schema, setSchema] = useState<PostgresDatabaseSchema>(() => {
    if (datasets && datasets.length > 0) {
      return buildSchemaFromDatasets(datasets, 'omnigeo_spatial_production_db', definedRelationships);
    }
    return SAMPLE_POSTGRES_DATABASES.cadastre;
  });

  // Sync workspace schema when datasets/relationships update while using workspace source
  const [usingWorkspaceSource, setUsingWorkspaceSource] = useState<boolean>(
    () => !!(datasets && datasets.length > 0)
  );

  React.useEffect(() => {
    if (isOpen && datasets && datasets.length > 0 && usingWorkspaceSource) {
      setSchema(buildSchemaFromDatasets(datasets, 'omnigeo_spatial_production_db', definedRelationships));
    }
  }, [isOpen, datasets, definedRelationships, usingWorkspaceSource]);

  // Source tab states
  const [sourceMode, setSourceMode] = useState<'sql_query' | 'arcgis_json' | 'ddl_paste' | 'samples' | 'workspace' | 'python' | 'compare_json'>('sql_query');
  const [jsonInput, setJsonInput] = useState<string>('');
  const [comparisonBeforeJson, setComparisonBeforeJson] = useState('');
  const [comparisonAfterJson, setComparisonAfterJson] = useState('');
  const [comparisonBeforeName, setComparisonBeforeName] = useState('');
  const [comparisonAfterName, setComparisonAfterName] = useState('');
  const [comparisonHtml, setComparisonHtml] = useState<string | null>(null);
  const [ddlInput, setDdlInput] = useState<string>('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseSuccess, setParseSuccess] = useState<string | null>(null);

  // Search & advanced filters inside preview
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedSchemaFilter, setSelectedSchemaFilter] = useState<string>('all');
  const [selectedFamilyFilter, setSelectedFamilyFilter] = useState<string>('all');
  const [selectedScopeFilter, setSelectedScopeFilter] = useState<'all' | 'business' | 'spatial' | 'tabular' | 'system'>('all');
  const [selectedColTypeFilter, setSelectedColTypeFilter] = useState<string>('all');
  const [selectedConstraintFilter, setSelectedConstraintFilter] = useState<'all' | 'pk' | 'fk' | 'notnull'>('all');
  const [hideEmptyTables, setHideEmptyTables] = useState<boolean>(false);
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});

  // MPD interactive selected entity, comment/schema/search filters, business-only filter, & card width customizer
  const [selectedMpdTable, setSelectedMpdTable] = useState<string | null>(null);
  const [mpdCardWidth, setMpdCardWidth] = useState<number>(360);
  const [tableWidthOverrides, setTableWidthOverrides] = useState<Record<string, number>>({});
  const [mpdBusinessOnly, setMpdBusinessOnly] = useState<boolean>(true);
  const [mpdSearchQuery, setMpdSearchQuery] = useState<string>('');
  const [selectedMpdFamilyFilter, setSelectedMpdFamilyFilter] = useState<string>('all');
  const [selectedMpdSchemaFilter, setSelectedMpdSchemaFilter] = useState<string>('all');
  const [isGeneratingZip, setIsGeneratingZip] = useState<boolean>(false);

  // Copy status
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Generate HTML Data Dictionary report string in chosen language & customization config
  const standaloneDataDictHtml = useMemo(() => {
    return generateStandaloneHtmlReport(schema, reportLang, htmlConfig);
  }, [schema, reportLang, htmlConfig]);

  const dictionaryScope = useMemo(() => {
    const excluded = new Set(htmlConfig.excludedTables);
    const tables = (schema.tables || []).filter(table =>
      !excluded.has(`${table.schema || 'public'}.${table.name}`) &&
      !(htmlConfig.excludeTechnicalTables && !isBusinessTable(table))
    );
    const resolveTable = createTableReferenceResolver(tables);
    const effectiveRelationships = collectEffectiveRelationships(
      tables,
      schema.relationships || [],
      htmlConfig.manualRelationships || []
    );
    const scopedRelationships = effectiveRelationships.filter(
      rel => Boolean(resolveTable(rel.sourceTable) && resolveTable(rel.targetTable))
    );
    const dataTypesDistribution: Record<string, number> = {};
    for (const table of tables) {
      for (const column of table.columns || []) {
        const category = categorizeDataType(normalizeToPostgresType(column.dataType || 'text'), column.name);
        dataTypesDistribution[category] = (dataTypesDistribution[category] || 0) + 1;
      }
    }
    return {
      tables,
      relationships: scopedRelationships.map(rel => {
        const metadata = htmlConfig.relationshipMetadata[getRelationshipMetadataKey(rel)];
        return metadata ? {
          ...rel,
          nature: metadata.nature || rel.nature,
          cardinality: (metadata.cardinality || rel.cardinality) as PostgresRelationship['cardinality'],
          sourceCardinality: metadata.sourceCardinality || rel.sourceCardinality,
          targetCardinality: metadata.targetCardinality || rel.targetCardinality,
          mandatory: metadata.mandatory ?? rel.mandatory,
          management: metadata.management || rel.management,
        } : rel;
      }),
      totalRecords: tables.reduce((sum, table) => sum + Math.max(0, table.estimatedRows || 0), 0),
      totalColumns: tables.reduce((sum, table) => sum + (table.columns || []).length, 0),
      totalSpatialTables: tables.filter(table => table.isSpatial || table.columns.some(column => column.isGeometry)).length,
      dataTypesDistribution,
    };
  }, [schema, htmlConfig.excludeTechnicalTables, htmlConfig.excludedTables, htmlConfig.manualRelationships, htmlConfig.relationshipMetadata]);

  // Generate HTML Physical Data Model (MPD / MCD) report string in chosen language
  const standaloneMpdHtml = useMemo(() => {
    return generatePhysicalDataModelHtml(schema, reportLang, { businessOnly: mpdBusinessOnly });
  }, [schema, reportLang, mpdBusinessOnly]);

  // Download Data Dictionary HTML file handler
  const handleDownloadDataDictHtml = () => {
    const blob = new Blob([standaloneDataDictHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${schema.databaseName}_dictionnaire_donnees_${reportLang}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Dictionary view mode: 'profile' (matching user screenshot: 1- Fiche descriptive + 2- Structure physique) vs 'compact'
  const [dictionaryViewMode, setDictionaryViewMode] = useState<'profile' | 'compact'>('profile');

  // Download ZIP archive with one Excel (.xlsx) workbook per family of tables
  const handleDownloadProfileExcelZip = async () => {
    if (isGeneratingZip) return;
    setIsGeneratingZip(true);
    try {
      const { zipBytes } = await generateProfileSheetExcelZip(schema, reportLang);
      const blob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${schema.databaseName}_dictionnaire_services_${reportLang}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Error generating Excel ZIP archive:', err);
    } finally {
      setIsGeneratingZip(false);
    }
  };

  // Download Profile Sheet CSV (.csv) file handler
  const handleDownloadProfileCsv = () => {
    try {
      const csvStr = generateProfileSheetCsv(schema, reportLang);
      const blob = new Blob([csvStr], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${schema.databaseName}_fiche_dictionnaire_${reportLang}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Error generating CSV file:', err);
    }
  };

  // Download Physical Data Model (MPD) HTML file handler
  const handleDownloadMpdHtml = () => {
    const blob = new Blob([standaloneMpdHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${schema.databaseName}_modele_physique_donnees_mpd_${reportLang}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadComparisonHtml = () => {
    if (!comparisonHtml) return;
    const blob = new Blob([comparisonHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `comparaison_schemas_${reportLang}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Print in clean window
  const handlePrint = (type: 'dict' | 'mpd' = 'dict') => {
    const htmlToPrint = type === 'dict' ? standaloneDataDictHtml : standaloneMpdHtml;
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(htmlToPrint);
      printWindow.document.close();
      printWindow.focus();
      setTimeout(() => {
        printWindow.print();
      }, 400);
    }
  };

  // Handle parsing JSON from pgAdmin extractor
  const handleParseJson = () => {
    setParseError(null);
    setParseSuccess(null);
    if (!jsonInput.trim()) {
      setParseError(reportLang === 'fr' ? 'Veuillez coller le JSON retourné par pgAdmin.' : 'Please paste the JSON returned by pgAdmin.');
      return;
    }
    try {
      let parsed = JSON.parse(jsonInput.trim());
      if (typeof parsed === 'string') {
        parsed = JSON.parse(parsed);
      }
      parsed = findPostgresReportEnvelope(parsed);

      if (!parsed?.tables || !Array.isArray(parsed.tables) || parsed.tables.length === 0) {
        throw new Error(reportLang === 'fr' ? "Le JSON doit comporter un tableau de 'tables'." : "JSON must contain an array of 'tables'.");
      }

      // Compute relationships with unique IDs — preserve cardinalities only when available
      const rawRels = Array.isArray(parsed.relationships) ? parsed.relationships : [];
      const rels: PostgresRelationship[] = rawRels.map((r: any, idx: number) => ({
        id: r.id ? `${r.id}_${idx}` : `rel_${r.sourceTable || 'src'}_${r.sourceColumn || 'col'}_${idx}`,
        constraintName: r.constraintName || `fk_${r.sourceTable || 'src'}_${r.sourceColumn || 'col'}_${idx}`,
        sourceTable: r.sourceTable || '',
        sourceColumn: r.sourceColumn || '',
        targetTable: r.targetTable || '',
        targetColumn: r.targetColumn || '',
        cardinality: r.cardinality || undefined,
        sourceCardinality: r.sourceCardinality || undefined,
        targetCardinality: r.targetCardinality || undefined,
        updateRule: r.updateRule,
        deleteRule: r.deleteRule,
        nature: r.nature || undefined,
        mandatory: typeof r.mandatory === 'boolean' ? r.mandatory : undefined,
        management: r.management === 'arcgis' || r.management === 'sql' || r.management === 'application'
          ? r.management
          : 'application',
      }));

      // Compute summary and normalize tables/columns
      let totalRec = 0;
      let totalCols = 0;
      let totalSpatial = 0;
      const typeDist: Record<string, number> = {};

      const tables: PostgresTableSchema[] = (parsed.tables || []).map((t: any, tIdx: number) => {
        totalRec += typeof t.estimatedRows === 'number' ? Math.max(t.estimatedRows, 0) : 0;
        let isSp = !!t.isSpatial;

        const rawCols = Array.isArray(t.columns) ? t.columns : [];
        let hasArcGisGeometryType = false;
        const columns: PostgresColumnSchema[] = rawCols.map((c: any, cIdx: number) => {
          totalCols++;
          const canonicalType = normalizeToPostgresType(c.dataType || 'text');
          const isGeom = !!c.isGeometry || canonicalType.toLowerCase().includes('geom');
          if (/st_geometry|esri_geometry/i.test(canonicalType)) hasArcGisGeometryType = true;
          if (isGeom) isSp = true;

          const cat = categorizeDataType(canonicalType);
          typeDist[cat] = (typeDist[cat] || 0) + 1;

          return {
            name: c.name || `col_${cIdx}`,
            dataType: canonicalType,
            isNullable: c.isNullable !== false,
            defaultValue: c.defaultValue ?? null,
            isPrimaryKey: !!c.isPrimaryKey,
            isForeignKey: !!c.isForeignKey || !!c.foreignKeyTarget,
            foreignKeyTarget: c.foreignKeyTarget,
            isGeometry: isGeom,
            geometryType: c.geometryType,
            srid: c.srid,
            comment: c.comment,
          };
        });

        if (isSp) totalSpatial++;

        const primaryKeys = (t.primaryKeys && Array.isArray(t.primaryKeys))
          ? t.primaryKeys
          : columns.filter(c => c.isPrimaryKey).map(c => c.name);

        const tableForeignKeys = (t.foreignKeys && Array.isArray(t.foreignKeys))
          ? t.foreignKeys
          : rels.filter(r => r.sourceTable === t.name);

        return {
          name: t.name || `table_${tIdx}`,
          schema: t.schema || 'public',
          estimatedRows: typeof t.estimatedRows === 'number' ? Math.max(t.estimatedRows, 0) : 0,
          sizeFormatted: t.sizeFormatted || `${((columns.length * 20) / 1024).toFixed(1)} kB`,
          columns,
          primaryKeys,
          foreignKeys: tableForeignKeys,
          isSpatial: isSp,
          spatialProvider: t.spatialProvider === 'postgis' || t.spatialProvider === 'arcgis'
            ? t.spatialProvider
            : isSp ? (hasArcGisGeometryType ? 'arcgis' : 'postgis') : undefined,
          comment: t.comment,
        };
      });

      const effectiveRels = collectEffectiveRelationships(tables, rels);
      const resolveParsedTable = createTableReferenceResolver(tables);
      tables.forEach(table => {
        const key = getTableMetadataKey(table).toLowerCase();
        table.foreignKeys = effectiveRels.filter(rel => {
          const src = resolveParsedTable(rel.sourceTable);
          return src ? getTableMetadataKey(src).toLowerCase() === key : rel.sourceTable.toLowerCase() === table.name.toLowerCase();
        });
      });

      const formattedSchema: PostgresDatabaseSchema = {
        databaseName: parsed.databaseName || 'postgres_db',
        serverVersion: parsed.serverVersion || 'PostgreSQL 16+',
        generatedAt: parsed.generatedAt || new Date().toISOString(),
        tables,
        relationships: effectiveRels,
        summary: {
          totalTables: tables.length,
          totalRecords: totalRec,
          totalColumns: totalCols,
          totalRelationships: effectiveRels.length,
          totalSpatialTables: totalSpatial,
          dataTypesDistribution: typeDist,
        },
      };

      setUsingWorkspaceSource(false);
      setSchema(formattedSchema);
      onSchemaImported?.(formattedSchema);
      setParseSuccess(reportLang === 'fr' 
        ? `Base "${formattedSchema.databaseName}" chargée avec succès (${formattedSchema.tables.length} tables, ${totalCols} colonnes).`
        : `Database "${formattedSchema.databaseName}" loaded successfully (${formattedSchema.tables.length} tables, ${totalCols} columns).`);
      setActiveTab('preview');
    } catch (e) {
      setParseError(reportLang === 'fr' 
        ? `Erreur d'analyse JSON : ${e instanceof Error ? e.message : String(e)}`
        : `JSON parsing error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleParseArcGisJson = (rawInput = jsonInput) => {
    setParseError(null);
    setParseSuccess(null);
    if (!rawInput.trim()) {
      setParseError(reportLang === 'fr'
        ? 'Veuillez sélectionner ou coller le rapport JSON exporté depuis ArcGIS Pro.'
        : 'Please select or paste the JSON report exported from ArcGIS Pro.');
      return;
    }

    try {
      const parsed = JSON.parse(rawInput.trim());
      const imported = parseArcGisSchemaReport(parsed);
      const tableMetadata = { ...htmlConfig.tableMetadata };
      Object.entries(imported.tableServices).forEach(([key, service]) => {
        const existing = tableMetadata[key];
        tableMetadata[key] = {
          service,
          description: existing?.description || '',
          purpose: existing?.purpose || '',
          nature: existing?.nature || '',
          technicalIdentifier: existing?.technicalIdentifier || '',
          businessIdentifier: existing?.businessIdentifier || '',
          transversal: existing?.transversal || false,
        };
      });

      handleUpdateHtmlConfig({ ...htmlConfig, tableMetadata });
      setUsingWorkspaceSource(false);
      setSchema(imported.schema);
      onSchemaImported?.(imported.schema);
      setParseSuccess(reportLang === 'fr'
        ? `Rapport ArcGIS chargé : ${imported.schema.tables.length} tables, ${imported.schema.summary.totalColumns} champs et ${imported.schema.relationships.length} relations.`
        : `ArcGIS report loaded: ${imported.schema.tables.length} tables, ${imported.schema.summary.totalColumns} fields, and ${imported.schema.relationships.length} relationships.`);
      setActiveTab('preview');
    } catch (e) {
      setParseError(reportLang === 'fr'
        ? `Erreur d'analyse du rapport ArcGIS : ${e instanceof Error ? e.message : String(e)}`
        : `ArcGIS report parsing error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleComparisonFile = (side: 'before' | 'after', file: File) => {
    setParseError(null);
    setParseSuccess(null);
    setComparisonHtml(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setParseError(isFr
          ? 'Le fichier JSON n’a pas pu être lu comme texte.'
          : 'The JSON file could not be read as text.');
        return;
      }
      if (side === 'before') {
        setComparisonBeforeJson(reader.result);
        setComparisonBeforeName(file.name);
      } else {
        setComparisonAfterJson(reader.result);
        setComparisonAfterName(file.name);
      }
    };
    reader.onerror = () => setParseError(isFr
      ? `Erreur de lecture du fichier : ${reader.error?.message || 'lecture impossible'}`
      : `File read error: ${reader.error?.message || 'unable to read file'}`);
    reader.readAsText(file);
  };

  const handleGenerateComparison = () => {
    setParseError(null);
    setParseSuccess(null);
    setComparisonHtml(null);
    if (!comparisonBeforeJson.trim() || !comparisonAfterJson.trim()) {
      setParseError(isFr
        ? 'Sélectionnez les deux versions JSON avant de lancer la comparaison.'
        : 'Select both JSON versions before starting the comparison.');
      return;
    }
    try {
      const before = parseSchemaReportForComparison(comparisonBeforeJson);
      const after = parseSchemaReportForComparison(comparisonAfterJson);
      const html = generateSchemaComparisonHtml(before, after, reportLang, {
        before: comparisonBeforeName || before.databaseName,
        after: comparisonAfterName || after.databaseName,
      });
      setComparisonHtml(html);
      const changeCount = (html.match(/class="status (?:added|removed|modified)"/g) || []).length;
      setParseSuccess(isFr
        ? `Comparaison générée : ${changeCount} changement(s) détecté(s).`
        : `Comparison generated: ${changeCount} change(s) detected.`);
    } catch (error) {
      setParseError(isFr
        ? `Erreur de comparaison : ${error instanceof Error ? error.message : String(error)}`
        : `Comparison error: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // Handle parsing DDL
  const handleParseDdl = () => {
    setParseError(null);
    setParseSuccess(null);
    if (!ddlInput.trim()) {
      setParseError(reportLang === 'fr' ? 'Veuillez coller le script DDL (CREATE TABLE).' : 'Please paste the DDL script (CREATE TABLE).');
      return;
    }
    try {
      const parsed = parsePostgresDDL(ddlInput.trim(), 'database_ddl_import');
      if (!parsed.tables || parsed.tables.length === 0) {
        throw new Error(reportLang === 'fr' ? "Aucune table 'CREATE TABLE' détectée dans le script collé." : "No 'CREATE TABLE' statements detected.");
      }
      setUsingWorkspaceSource(false);
      setSchema(parsed);
      onSchemaImported?.(parsed);
      setParseSuccess(reportLang === 'fr' 
        ? `Schéma DDL analysé : ${parsed.tables.length} tables détectées avec succès.`
        : `DDL schema parsed: ${parsed.tables.length} tables detected successfully.`);
      setActiveTab('preview');
    } catch (e) {
      setParseError(reportLang === 'fr'
        ? `Erreur d'analyse DDL : ${e instanceof Error ? e.message : String(e)}`
        : `DDL parsing error: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // Toggle table card expand
  const toggleTableExpand = (name: string) => {
    setExpandedTables(prev => ({
      ...prev,
      [name]: prev[name] === undefined ? false : !prev[name],
    }));
  };

  // Schemas & families lists for dropdowns
  const uniqueSchemas = useMemo(() => {
    const s = new Set<string>();
    (schema.tables || []).forEach(t => {
      if (t.schema) s.add(t.schema);
    });
    return Array.from(s).sort();
  }, [schema]);

  const uniqueFamilies = useMemo(() => {
    const all = schema.tables || [];
    const f = new Set<string>();
    all.forEach(t => f.add(classifyTableFamily(t, all, reportLang, htmlConfig.tableMetadata[getTableMetadataKey(t)]?.service)));
    return Array.from(f).sort();
  }, [schema, reportLang, htmlConfig.tableMetadata]);

  // Filtered tables for preview
  const filteredTables = useMemo(() => {
    const all = schema.tables || [];
    if (!all.length) return [];
    const q = searchQuery.toLowerCase().trim();

    return all.filter(t => {
      if (selectedSchemaFilter !== 'all' && t.schema !== selectedSchemaFilter) return false;

      const family = classifyTableFamily(t, all, reportLang, htmlConfig.tableMetadata[getTableMetadataKey(t)]?.service);
      if (selectedFamilyFilter !== 'all' && family !== selectedFamilyFilter) return false;

      const isBiz = isBusinessTable(t);
      if (selectedScopeFilter === 'business' && !isBiz) return false;
      if (selectedScopeFilter === 'spatial' && !t.isSpatial) return false;
      if (selectedScopeFilter === 'tabular' && t.isSpatial) return false;
      if (selectedScopeFilter === 'system' && isBiz) return false;

      if (hideEmptyTables && (t.estimatedRows || 0) <= 0) return false;

      const cols = t.columns || [];
      if (selectedColTypeFilter !== 'all') {
        const hasType = cols.some(c => categorizeDataType(normalizeToPostgresType(c.dataType || 'text')) === selectedColTypeFilter);
        if (!hasType) return false;
      }

      if (selectedConstraintFilter === 'pk' && !cols.some(c => c.isPrimaryKey)) return false;
      if (selectedConstraintFilter === 'fk' && !cols.some(c => c.isForeignKey)) return false;
      if (selectedConstraintFilter === 'notnull' && !cols.some(c => !c.isNullable)) return false;

      if (!q) return true;
      const matchTableName = (t.name || '').toLowerCase().includes(q);
      const matchComment = (t.comment || '').toLowerCase().includes(q);
      const matchFamily = family.toLowerCase().includes(q);
      const matchCols = cols.some(c =>
        (c.name || '').toLowerCase().includes(q) ||
        (c.dataType || '').toLowerCase().includes(q) ||
        (c.comment || '').toLowerCase().includes(q) ||
        (c.foreignKeyTarget?.table || '').toLowerCase().includes(q)
      );
      return matchTableName || matchComment || matchFamily || matchCols;
    });
  }, [
    schema,
    reportLang,
    htmlConfig.tableMetadata,
    searchQuery,
    selectedSchemaFilter,
    selectedFamilyFilter,
    selectedScopeFilter,
    selectedColTypeFilter,
    selectedConstraintFilter,
    hideEmptyTables,
  ]);

  const resetPreviewFilters = () => {
    setSearchQuery('');
    setSelectedSchemaFilter('all');
    setSelectedFamilyFilter('all');
    setSelectedScopeFilter('all');
    setSelectedColTypeFilter('all');
    setSelectedConstraintFilter('all');
    setHideEmptyTables(false);
  };

  const resetMpdFilters = () => {
    setMpdSearchQuery('');
    setSelectedMpdFamilyFilter('all');
    setSelectedMpdSchemaFilter('all');
  };

  // Business-filtered & comment-filtered tables + relationships for MCD/MPD tab
  const mpdTables = useMemo(() => {
    const all = schema.tables || [];
    const base = mpdBusinessOnly ? all.filter(isBusinessTable) : all;
    const q = mpdSearchQuery.toLowerCase().trim();

    const filtered = base.filter(t => {
      if (selectedMpdSchemaFilter !== 'all' && t.schema !== selectedMpdSchemaFilter) return false;
      const family = classifyTableFamily(t, all, reportLang, htmlConfig.tableMetadata[getTableMetadataKey(t)]?.service);
      if (selectedMpdFamilyFilter !== 'all' && family !== selectedMpdFamilyFilter) return false;

      if (!q) return true;
      const hitName = (t.name || '').toLowerCase().includes(q);
      const hitComment = (t.comment || '').toLowerCase().includes(q) || family.toLowerCase().includes(q);
      const hitCol = (t.columns || []).some(
        c => (c.name || '').toLowerCase().includes(q) || (c.dataType || '').toLowerCase().includes(q)
      );
      return hitName || hitComment || hitCol;
    });

    // Order connected tables together when filtering by Service/Schema/Search so related cards gather closely
    if (selectedMpdFamilyFilter !== 'all' || selectedMpdSchemaFilter !== 'all' || q) {
      const resolveFiltered = createTableReferenceResolver(filtered);
      const adj = new Map<string, Set<string>>();
      filtered.forEach(t => adj.set(getTableMetadataKey(t).toLowerCase(), new Set()));
      collectEffectiveRelationships(all, schema.relationships || [], htmlConfig.manualRelationships || []).forEach(rel => {
        const s = resolveFiltered(rel.sourceTable);
        const tgt = resolveFiltered(rel.targetTable);
        if (s && tgt) {
          const sk = getTableMetadataKey(s).toLowerCase();
          const tk = getTableMetadataKey(tgt).toLowerCase();
          if (sk !== tk) {
            adj.get(sk)?.add(tk);
            adj.get(tk)?.add(sk);
          }
        }
      });
      const byKey = new Map(filtered.map(t => [getTableMetadataKey(t).toLowerCase(), t]));
      const seeds = filtered.slice().sort((a, b) => {
        const da = adj.get(getTableMetadataKey(a).toLowerCase())?.size || 0;
        const db = adj.get(getTableMetadataKey(b).toLowerCase())?.size || 0;
        return db - da;
      });
      const visited = new Set<string>();
      const ordered: PostgresTableSchema[] = [];
      for (const seed of seeds) {
        const seedKey = getTableMetadataKey(seed).toLowerCase();
        if (visited.has(seedKey)) continue;
        const queue = [seedKey];
        visited.add(seedKey);
        while (queue.length > 0) {
          const curr = queue.shift()!;
          const tbl = byKey.get(curr);
          if (tbl) ordered.push(tbl);
          const neighbors = Array.from(adj.get(curr) || [])
            .filter(n => !visited.has(n))
            .sort((a, b) => (adj.get(b)?.size || 0) - (adj.get(a)?.size || 0));
          for (const n of neighbors) {
            visited.add(n);
            queue.push(n);
          }
        }
      }
      return ordered;
    }

    return filtered;
  }, [schema, mpdBusinessOnly, mpdSearchQuery, selectedMpdFamilyFilter, selectedMpdSchemaFilter, reportLang, htmlConfig.tableMetadata, htmlConfig.manualRelationships]);

  const mpdRelationships = useMemo(() => {
    const resolve = createTableReferenceResolver(mpdTables);
    const effective = collectEffectiveRelationships(
      mpdTables,
      schema.relationships || [],
      htmlConfig.manualRelationships || []
    );
    return effective.flatMap(relationship => {
      const source = resolve(relationship.sourceTable);
      const target = resolve(relationship.targetTable);
      return source && target
        ? [{ ...relationship, sourceTable: source.name, targetTable: target.name }]
        : [];
    });
  }, [schema.relationships, htmlConfig.manualRelationships, mpdTables]);

  // Related tables for the selected table in MPD tab
  const mpdHighlightedRelations = useMemo(() => {
    if (!selectedMpdTable) return [];
    return mpdRelationships.filter(
      r => r.sourceTable === selectedMpdTable || r.targetTable === selectedMpdTable
    );
  }, [mpdRelationships, selectedMpdTable]);

  if (!isOpen) return null;

  const isFr = reportLang === 'fr';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md animate-in fade-in-0 duration-200">
      <div className={`relative flex flex-col w-full max-w-6xl max-h-[95vh] rounded-2xl border shadow-2xl overflow-hidden transition-colors ${
        theme === 'light' 
          ? 'bg-[#F7FAF5] border-[#D4DFD3] text-stone-900 shadow-stone-400/30' 
          : 'bg-[#0D1413] border-stone-800 text-stone-100 shadow-stone-950/90'
      }`}>
        
        {/* Modal Top Bar */}
        <div className={`px-6 py-3.5 border-b flex flex-wrap items-center justify-between gap-4 ${
          theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101917] border-stone-800'
        }`}>
          <div className="flex items-center space-x-3.5">
            <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/30 shrink-0">
              <TableProperties className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-base font-display font-bold tracking-tight">
                  {isFr ? 'Rapport PostgreSQL & Modèle Physique (MPD)' : 'PostgreSQL Report & Physical Data Model (ERD)'}
                </h2>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 uppercase">
                  {schema.databaseName}
                </span>
              </div>
              <p className="text-xs text-stone-500 font-mono mt-0.5">
                {dictionaryScope.tables.length} {isFr ? 'tables métier' : 'business tables'} &bull; {dictionaryScope.totalRecords.toLocaleString()} {isFr ? 'enregistrements' : 'records'} &bull; {dictionaryScope.relationships.length} {isFr ? 'relations' : 'relationships'}
              </p>
            </div>
          </div>

          {/* Action CTAs & Language Switcher */}
          <div className="flex items-center space-x-2">
            
            {/* Language Switcher Button (FR / EN) */}
            <div className={`flex items-center p-0.5 rounded-xl border text-xs font-semibold ${
              theme === 'light' ? 'bg-[#EBF3E8] border-[#C2D2C2]' : 'bg-stone-900 border-stone-700'
            }`}>
              <button
                onClick={() => setReportLang('fr')}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  reportLang === 'fr'
                    ? 'bg-amber-600 text-stone-950 font-bold shadow-xs'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
                title="Rapport en Français"
              >
                FR
              </button>
              <button
                onClick={() => setReportLang('en')}
                className={`px-2.5 py-1 rounded-lg transition-all ${
                  reportLang === 'en'
                    ? 'bg-amber-600 text-stone-950 font-bold shadow-xs'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
                title="Report in English"
              >
                EN
              </button>
            </div>

            <button
              onClick={() => handlePrint(activeTab === 'mpd' ? 'mpd' : 'dict')}
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                theme === 'light'
                  ? 'bg-white hover:bg-stone-100 text-stone-800 border-[#C2D2C2]'
                  : 'bg-stone-900 hover:bg-stone-800 text-stone-200 border-stone-700'
              }`}
              title="Print report or save as PDF"
            >
              <Printer className="w-3.5 h-3.5 text-stone-500" />
              <span>{isFr ? 'Imprimer / PDF' : 'Print / PDF'}</span>
            </button>

            {/* Download ZIP of Excel files grouped by Service / Comment */}
            <button
              onClick={handleDownloadProfileExcelZip}
              disabled={isGeneratingZip}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white shadow-md shadow-emerald-950/20 transition-all active:scale-95 cursor-pointer"
              title={isFr ? "Télécharger une archive ZIP contenant un fichier Excel par Service / Groupe (extrait du champ comment)" : "Download a ZIP archive containing individual Excel files per Service / Group (extracted from table comments)"}
            >
              <Archive className="w-3.5 h-3.5 text-white" />
              <span>{isGeneratingZip ? (isFr ? 'Génération...' : 'Packing...') : (isFr ? 'Excel Services (.zip)' : 'Excel Services (.zip)')}</span>
            </button>

            {/* Download Profile Sheet CSV (.csv) */}
            <button
              onClick={handleDownloadProfileCsv}
              className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-all active:scale-95 cursor-pointer ${
                theme === 'light'
                  ? 'bg-white hover:bg-stone-100 text-stone-800 border-[#C2D2C2]'
                  : 'bg-stone-900 hover:bg-stone-800 text-stone-200 border-stone-700'
              }`}
              title={isFr ? "Exporter le dictionnaire sous forme de fiches au format CSV (.csv)" : "Export data dictionary profile sheets to CSV (.csv)"}
            >
              <FileText className="w-3.5 h-3.5 text-sky-400" />
              <span>CSV</span>
            </button>

            {/* Download Data Dictionary HTML */}
            <button
              onClick={handleDownloadDataDictHtml}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-600/90 hover:bg-amber-500 text-stone-950 shadow-md transition-all active:scale-95 cursor-pointer"
              title="Download standalone HTML data dictionary"
            >
              <Download className="w-3.5 h-3.5 text-stone-950" />
              <span>{isFr ? 'Dictionnaire (HTML)' : 'Dictionary (HTML)'}</span>
            </button>

            {/* Download MPD Schematic HTML */}
            <button
              onClick={handleDownloadMpdHtml}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white shadow-md shadow-purple-950/20 transition-all active:scale-95 cursor-pointer"
              title="Download standalone HTML Physical Data Model (ERD) with relationship arrows & cardinalities"
            >
              <Network className="w-3.5 h-3.5 text-white" />
              <span>{isFr ? 'Modèle MPD (HTML)' : 'MPD Model (HTML)'}</span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-xl text-stone-400 hover:text-stone-200 hover:bg-stone-800/60 transition-colors ml-1"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* View Switcher Tabs */}
        <div className={`px-6 border-b flex items-center justify-between text-xs font-medium ${
          theme === 'light' ? 'bg-[#EBF3E8] border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
        }`}>
          <div className="flex items-center space-x-1 py-1.5">
            <button
              onClick={() => setActiveTab('preview')}
              className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg font-semibold transition-all ${
                activeTab === 'preview'
                  ? theme === 'light'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'bg-white/[0.1] text-white shadow-xs'
                  : 'text-stone-500 hover:text-stone-300'
              }`}
            >
              <TableProperties className="w-3.5 h-3.5 text-amber-500" />
              <span>{isFr ? 'Dictionnaire de Données' : 'Data Dictionary'}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-600 font-bold">
                {(schema.tables || []).length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('customize')}
              className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg font-semibold transition-all cursor-pointer ${
                activeTab === 'customize'
                  ? theme === 'light'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'bg-white/[0.1] text-white shadow-xs'
                  : 'text-stone-500 hover:text-stone-300'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-500" />
              <span>{isFr ? 'Personnaliser HTML' : 'Customize HTML'}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-500 font-bold">
                {(HTML_REPORT_FONTS.find(f => f.key === htmlConfig.fontFamily)?.label || 'Font').split(' ')[0]}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('mpd')}
              className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg font-semibold transition-all ${
                activeTab === 'mpd'
                  ? theme === 'light'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'bg-white/[0.1] text-white shadow-xs'
                  : 'text-stone-500 hover:text-stone-300'
              }`}
            >
              <Network className="w-3.5 h-3.5 text-purple-400" />
              <span>{isFr ? 'MCD / MPD (Tables Métiers)' : 'MCD / MPD (Business)'}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 font-bold">
                {mpdTables.length}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('sources')}
              className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg font-semibold transition-all ${
                activeTab === 'sources'
                  ? theme === 'light'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'bg-white/[0.1] text-white shadow-xs'
                  : 'text-stone-500 hover:text-stone-300'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-indigo-500" />
              <span>{isFr ? 'Connexion & Importation' : 'Import / Connect DB'}</span>
            </button>

            <button
              onClick={() => setActiveTab('code')}
              className={`flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg font-semibold transition-all ${
                activeTab === 'code'
                  ? theme === 'light'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'bg-white/[0.1] text-white shadow-xs'
                  : 'text-stone-500 hover:text-stone-300'
              }`}
            >
              <Code2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>{isFr ? 'Code HTML Standalone' : 'HTML Code'}</span>
            </button>
          </div>

          <div className="hidden sm:flex items-center space-x-2 text-[11px] font-mono text-stone-500">
            <span>Lang: <strong className="text-amber-500">{reportLang.toUpperCase()}</strong></span>
            <span>&bull;</span>
            <span>Server: {schema.serverVersion?.split(' ')[0] || 'PostgreSQL'}</span>
          </div>
        </div>

        {/* Modal Main Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">

          {/* TAB 1: DATA DICTIONARY PREVIEW */}
          {activeTab === 'preview' && (
            <div className="space-y-6">
              {/* Summary KPIs */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className={`p-4 rounded-xl border ${
                  theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
                }`}>
                  <span className="text-[10px] font-mono uppercase text-stone-500 font-semibold block">
                    {isFr ? 'Tables Métier' : 'Total Tables'}
                  </span>
                  <div className="text-2xl font-bold font-mono text-amber-500 mt-0.5">{dictionaryScope.tables.length}</div>
                  <span className="text-[10px] text-stone-400 mt-1 block">
                    {isFr ? 'Tables relationnelles' : 'Relational tables'}
                  </span>
                </div>

                <div className={`p-4 rounded-xl border ${
                  theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
                }`}>
                  <span className="text-[10px] font-mono uppercase text-stone-500 font-semibold block">
                    {isFr ? 'Tables spatiales' : 'Spatial Tables'}
                  </span>
                  <div className="text-2xl font-bold font-mono text-emerald-500 mt-0.5">{dictionaryScope.totalSpatialTables}</div>
                  <span className="text-[10px] text-stone-400 mt-1 block">
                    {isFr ? 'Colonnes géométriques' : 'Spatial geometries'}
                  </span>
                </div>

                <div className={`p-4 rounded-xl border ${
                  theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
                }`}>
                  <span className="text-[10px] font-mono uppercase text-stone-500 font-semibold block">
                    {isFr ? 'Enregistrements' : 'Data Records'}
                  </span>
                  <div className="text-2xl font-bold font-mono text-stone-200 mt-0.5">{dictionaryScope.totalRecords.toLocaleString()}</div>
                  <span className="text-[10px] text-stone-400 mt-1 block">
                    {isFr ? 'Volume estimé' : 'Estimated row count'}
                  </span>
                </div>

                <div className={`p-4 rounded-xl border ${
                  theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
                }`}>
                  <span className="text-[10px] font-mono uppercase text-stone-500 font-semibold block">
                    {isFr ? 'Total Champs' : 'Total Fields'}
                  </span>
                  <div className="text-2xl font-bold font-mono text-stone-200 mt-0.5">{dictionaryScope.totalColumns}</div>
                  <span className="text-[10px] text-stone-400 mt-1 block">
                    {isFr ? 'Attributs typés PostgreSQL' : 'Canonical attributes'}
                  </span>
                </div>

                <div className={`p-4 rounded-xl border ${
                  theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
                }`}>
                  <span className="text-[10px] font-mono uppercase text-stone-500 font-semibold block">
                    {isFr ? 'Relations (FK)' : 'Foreign Keys'}
                  </span>
                  <div className="text-2xl font-bold font-mono text-purple-400 mt-0.5">{dictionaryScope.relationships.length}</div>
                  <span className="text-[10px] text-stone-400 mt-1 block">
                    {isFr ? 'Liaisons d’intégrité' : 'Referential links'}
                  </span>
                </div>
              </div>

              {/* Data Types Distribution */}
              <div className={`p-3.5 rounded-xl border flex flex-wrap items-center gap-2 text-xs ${
                theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
              }`}>
                <span className="font-mono text-[11px] font-bold text-stone-500 uppercase mr-2">
                  {isFr ? 'Distribution des Types Canoniques :' : 'Canonical Types Distribution:'}
                </span>
                {Object.entries(dictionaryScope.dataTypesDistribution).map(([category, count], idx) => (
                  <span key={`dtype-pill-${category}-${idx}`} className={`px-2.5 py-1 rounded-lg border font-mono text-[11px] flex items-center space-x-1.5 ${
                    category.includes('Spatial') 
                      ? 'bg-emerald-950/40 border-emerald-600/40 text-emerald-300 font-bold'
                      : category.includes('Numeric')
                      ? 'bg-sky-950/40 border-sky-600/40 text-sky-300'
                      : category.includes('Text')
                      ? 'bg-purple-950/40 border-purple-600/40 text-purple-300'
                      : 'bg-stone-900 border-stone-700 text-stone-300'
                  }`}>
                    <span>{category}:</span>
                    <span className="font-bold">{count}</span>
                  </span>
                ))}
              </div>

              {/* Foreign Keys & Relationships Matrix Card */}
              {dictionaryScope.relationships.length > 0 && (
                <div className={`rounded-xl border overflow-hidden ${
                  theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
                }`}>
                  <div className={`px-5 py-3 border-b flex items-center justify-between ${
                    theme === 'light' ? 'bg-[#FAFCF9] border-[#D4DFD3]' : 'bg-[#15211F] border-stone-800'
                  }`}>
                    <div className="flex items-center space-x-2">
                      <Share2 className="w-4 h-4 text-purple-400" />
                      <h3 className="font-display font-bold text-xs uppercase tracking-wider">
                        {isFr ? 'Relations & Clés Étrangères (Foreign Keys)' : 'Relationships & Foreign Keys'}
                      </h3>
                    </div>
                    <span className="text-[10px] font-mono text-stone-500">
                      {dictionaryScope.relationships.length} {isFr ? 'relations documentées' : 'documented relationships'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs font-mono">
                      <thead className={`text-[10px] uppercase font-bold border-b ${
                        theme === 'light' ? 'bg-[#F7FAF5] text-stone-600 border-[#D4DFD3]' : 'bg-stone-900/60 text-stone-400 border-stone-800'
                      }`}>
                        <tr>
                          <th className="py-2.5 px-4">{isFr ? 'Mode de gestion / Référence' : 'Management / Reference'}</th>
                          <th className="py-2.5 px-4">{isFr ? 'Table et champ d’origine' : 'Source table and field'}</th>
                          <th className="py-2.5 px-4 text-center">{isFr ? 'Cardinalité' : 'Cardinality'}</th>
                          <th className="py-2.5 px-4">{isFr ? 'Table et champ de destination' : 'Target table and field'}</th>
                          <th className="py-2.5 px-4">{isFr ? "Règle d'intégrité SQL" : 'SQL integrity rule'}</th>
                        </tr>
                      </thead>
                      <tbody className={`divide-y ${theme === 'light' ? 'divide-[#E8EDE7]' : 'divide-stone-800/60'}`}>
                        {dictionaryScope.relationships.map((rel, idx) => (
                          <tr key={`rel-row-${rel.id || ''}-${rel.constraintName || ''}-${rel.sourceTable}-${rel.sourceColumn}-${rel.targetTable}-${idx}`} className="hover:bg-amber-500/5 transition-colors">
                            <td className="py-2 px-4 text-stone-500 text-[11px]">
                              {rel.management === 'sql'
                                ? rel.constraintName
                                : rel.management === 'arcgis'
                                  ? `${isFr ? 'Classe ArcGIS' : 'ArcGIS relationship'} · ${rel.constraintName}`
                                  : isFr ? 'Relation métier documentée' : 'Documented business relationship'}
                            </td>
                            <td className="py-2 px-4 font-bold text-amber-500">
                              {rel.sourceTable}.<span className="underline">{rel.sourceColumn}</span>
                            </td>
                            <td className="py-2 px-4 text-center">
                              <span className="px-2 py-0.5 rounded bg-purple-500/15 text-purple-400 border border-purple-500/30 text-[10px] font-bold">
                                {rel.sourceCardinality || (isFr ? 'À valider' : 'Validate')} → {rel.cardinality || (isFr ? 'À valider' : 'Validate')} → {rel.targetCardinality || (isFr ? 'À valider' : 'Validate')}
                              </span>
                            </td>
                            <td className="py-2 px-4 font-bold text-emerald-400">
                              {rel.targetTable}.<span className="underline">{rel.targetColumn}</span>
                            </td>
                            <td className="py-2 px-4 text-stone-500 text-[11px]">
                              {rel.mandatory == null ? (isFr ? 'Obligation à valider' : 'Obligation to validate') : rel.mandatory ? (isFr ? 'Obligatoire' : 'Required') : (isFr ? 'Facultatif' : 'Optional')}
                              {rel.deleteRule ? ` · ON DELETE ${rel.deleteRule}` : rel.management === 'sql' ? '' : ` · ${isFr ? 'Hors contrainte SQL' : 'No SQL constraint'}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Advanced Search & Multi-Criteria Filter Panel */}
              <div className={`p-4 rounded-xl border space-y-3 ${
                theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
              }`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative flex-1 min-w-[260px]">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={isFr ? 'Rechercher une table, un champ, un type PostgreSQL, commentaire ou FK...' : 'Search table, field, PostgreSQL type, comment or FK...'}
                      className={`w-full rounded-xl pl-9 pr-3 py-2 text-xs border outline-none focus:ring-2 focus:ring-amber-500/30 transition-all ${
                        theme === 'light'
                          ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900 placeholder-stone-400'
                          : 'bg-[#0C1211] border-stone-800 text-stone-100 placeholder-stone-500'
                      }`}
                    />
                  </div>

                  <div className="flex items-center space-x-2">
                    <span className="font-mono text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-500 border border-amber-500/30">
                      {filteredTables.length} / {(schema.tables || []).length} {isFr ? 'tables' : 'tables'}
                    </span>

                    {/* View Mode Switcher: Fiche par table vs Tableau Standard */}
                    <div className={`flex items-center p-0.5 rounded-xl border text-xs font-semibold ${
                      theme === 'light' ? 'bg-[#EBF3E8] border-[#C2D2C2]' : 'bg-stone-900 border-stone-800'
                    }`}>
                      <button
                        type="button"
                        onClick={() => setDictionaryViewMode('profile')}
                        className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                          dictionaryViewMode === 'profile'
                            ? 'bg-amber-600 text-stone-950 font-bold shadow-xs'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>{isFr ? 'Fiche par Table' : 'Profile Sheet'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDictionaryViewMode('compact')}
                        className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                          dictionaryViewMode === 'compact'
                            ? 'bg-amber-600 text-stone-950 font-bold shadow-xs'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        <TableProperties className="w-3.5 h-3.5" />
                        <span>{isFr ? 'Tableau Standard' : 'Standard View'}</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveTab('customize')}
                      className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                        theme === 'light'
                          ? 'bg-amber-50 hover:bg-amber-100 border-amber-400/70 text-amber-900'
                          : 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/40 text-amber-400'
                      }`}
                      title={isFr ? 'Configurer les rubriques, logos, en-tête et police (dont Times New Roman) du fichier HTML' : 'Customize HTML sections, logos, header, and font family (including Times New Roman)'}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>{isFr ? 'Personnaliser HTML' : 'Customize HTML'}</span>
                    </button>
                  </div>
                </div>

                {/* Multi-Criteria Filter Dropdowns */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-stone-500 mb-1">{isFr ? 'Schéma' : 'Schema'}</label>
                    <select
                      value={selectedSchemaFilter}
                      onChange={(e) => setSelectedSchemaFilter(e.target.value)}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-mono border focus:outline-none cursor-pointer ${
                        theme === 'light' ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900' : 'bg-[#0C1211] border-stone-800 text-stone-200'
                      }`}
                    >
                      <option value="all">{isFr ? `Tous (${uniqueSchemas.length})` : `All (${uniqueSchemas.length})`}</option>
                      {uniqueSchemas.map((s, idx) => (
                        <option key={`schema-opt-${s}-${idx}`} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-mono uppercase text-stone-500 mb-1">{isFr ? 'Service / Groupe' : 'Service / Group'}</label>
                    <select
                      value={selectedFamilyFilter}
                      onChange={(e) => setSelectedFamilyFilter(e.target.value)}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-xs border focus:outline-none cursor-pointer ${
                        theme === 'light' ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900' : 'bg-[#0C1211] border-stone-800 text-stone-200'
                      }`}
                    >
                      <option value="all">{isFr ? `Toutes (${uniqueFamilies.length})` : `All (${uniqueFamilies.length})`}</option>
                      {uniqueFamilies.map((f, idx) => (
                        <option key={`fam-opt-${f}-${idx}`} value={f}>{f}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-mono uppercase text-stone-500 mb-1">{isFr ? 'Classification' : 'Classification'}</label>
                    <select
                      value={selectedScopeFilter}
                      onChange={(e) => setSelectedScopeFilter(e.target.value as any)}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-xs border focus:outline-none cursor-pointer ${
                        theme === 'light' ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900' : 'bg-[#0C1211] border-stone-800 text-stone-200'
                      }`}
                    >
                      <option value="all">{isFr ? 'Toutes les tables' : 'All Tables'}</option>
                      <option value="business">{isFr ? 'Tables métiers uniquement' : 'Business Tables Only'}</option>
                      <option value="spatial">{isFr ? 'Couches spatiales' : 'Spatial Layers'}</option>
                      <option value="tabular">{isFr ? 'Tables tabulaires' : 'Tabular Tables'}</option>
                      <option value="system">{isFr ? 'Tables système / techniques' : 'System / Technical Tables'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-mono uppercase text-stone-500 mb-1">{isFr ? 'Type de champ' : 'Field Type'}</label>
                    <select
                      value={selectedColTypeFilter}
                      onChange={(e) => setSelectedColTypeFilter(e.target.value)}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-xs border focus:outline-none cursor-pointer ${
                        theme === 'light' ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900' : 'bg-[#0C1211] border-stone-800 text-stone-200'
                      }`}
                    >
                      <option value="all">{isFr ? 'Tous les types' : 'All Types'}</option>
                      <option value="Spatial (GIS)">Spatial (GIS)</option>
                      <option value="Numeric">{isFr ? 'Numérique' : 'Numeric'}</option>
                      <option value="Text / String">{isFr ? 'Texte' : 'Text / String'}</option>
                      <option value="Temporal (Date/Time)">{isFr ? 'Temporel' : 'Temporal'}</option>
                      <option value="Boolean">{isFr ? 'Booléen' : 'Boolean'}</option>
                      <option value="Special (JSON/UUID)">Special (JSON/UUID)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-mono uppercase text-stone-500 mb-1">{isFr ? 'Clés & Contraintes' : 'Keys & Constraints'}</label>
                    <select
                      value={selectedConstraintFilter}
                      onChange={(e) => setSelectedConstraintFilter(e.target.value as any)}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-xs border focus:outline-none cursor-pointer ${
                        theme === 'light' ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900' : 'bg-[#0C1211] border-stone-800 text-stone-200'
                      }`}
                    >
                      <option value="all">{isFr ? 'Toutes' : 'All'}</option>
                      <option value="pk">{isFr ? 'Avec Clé Primaire (PK)' : 'With Primary Key (PK)'}</option>
                      <option value="fk">{isFr ? 'Avec Clé Étrangère (FK)' : 'With Foreign Key (FK)'}</option>
                      <option value="notnull">{isFr ? 'Avec champs NOT NULL' : 'With NOT NULL fields'}</option>
                    </select>
                  </div>
                </div>

                {/* Bottom filter utilities */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-800/40 text-xs">
                  <label className="flex items-center space-x-2 cursor-pointer text-stone-400 hover:text-stone-200 select-none">
                    <input
                      type="checkbox"
                      checked={hideEmptyTables}
                      onChange={(e) => setHideEmptyTables(e.target.checked)}
                      className="rounded border-stone-600 accent-amber-500 cursor-pointer"
                    />
                    <span>{isFr ? 'Masquer les tables vides (0 enregistrement)' : 'Hide empty tables (0 rows)'}</span>
                  </label>

                  <button
                    type="button"
                    onClick={resetPreviewFilters}
                    className="flex items-center space-x-1 px-2.5 py-1 rounded-lg border border-stone-700 hover:border-amber-500/60 text-stone-300 text-[11px] font-medium transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{isFr ? 'Réinitialiser filtres' : 'Reset filters'}</span>
                  </button>
                </div>
              </div>

              {/* Table Catalog List */}
              <div className="space-y-4">
                {filteredTables.map((table, tIdx) => {
                  const isCollapsed = expandedTables[table.name] === false;
                  const tableFamily = classifyTableFamily(table, schema.tables || [], reportLang, htmlConfig.tableMetadata[getTableMetadataKey(table)]?.service);
                  const isBiz = isBusinessTable(table);
                  const spatialProvider = detectSpatialProvider(table);
                  const resolveScoped = createTableReferenceResolver(dictionaryScope.tables);
                  const currentTblKey = getTableMetadataKey(table).toLowerCase();
                  const tableRelCount = dictionaryScope.relationships.filter(rel => {
                    const s = resolveScoped(rel.sourceTable);
                    const tgt = resolveScoped(rel.targetTable);
                    return (s && getTableMetadataKey(s).toLowerCase() === currentTblKey) ||
                      (tgt && getTableMetadataKey(tgt).toLowerCase() === currentTblKey);
                  }).length;

                  return (
                    <div 
                      key={`tbl-card-${table.schema}.${table.name}-${tIdx}`}
                      className={`rounded-xl border overflow-hidden transition-all ${
                        theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
                      }`}
                    >
                      {/* Table Header Row */}
                      <div 
                        onClick={() => toggleTableExpand(table.name)}
                        className={`px-5 py-3.5 border-b flex items-center justify-between cursor-pointer select-none transition-colors ${
                          theme === 'light' ? 'bg-[#FAFCF9] hover:bg-stone-50 border-[#D4DFD3]' : 'bg-[#14201D] hover:bg-[#182623] border-stone-800'
                        }`}
                      >
                        <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-stone-500/20 text-stone-400 uppercase">
                            {table.schema || 'public'}
                          </span>
                          <span className="font-mono font-bold text-sm text-amber-500">
                            {table.name}
                          </span>
                          <span className="text-[10px] font-sans font-semibold px-2 py-0.5 rounded bg-slate-500/15 text-slate-300 border border-slate-500/30">
                            {tableFamily}
                          </span>
                          {spatialProvider === 'postgis' && (
                            <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 uppercase">
                              {isFr ? 'COUCHE POSTGIS' : 'POSTGIS LAYER'}
                            </span>
                          )}
                          {spatialProvider === 'arcgis' && (
                            <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/30 uppercase">
                              {isFr ? 'COUCHE ARCGIS' : 'ARCGIS LAYER'}
                            </span>
                          )}
                          {table.isSpatial && !spatialProvider && (
                            <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-500/20 text-slate-300 border border-slate-500/30 uppercase">
                              {isFr ? 'COUCHE SPATIALE' : 'SPATIAL LAYER'}
                            </span>
                          )}
                          {!isBiz && (
                            <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded bg-stone-700/60 text-stone-300 uppercase">
                              {isFr ? 'TECHNIQUE' : 'SYSTEM'}
                            </span>
                          )}
                          {table.comment && (
                            <span className="hidden md:inline text-xs text-stone-400 truncate max-w-sm italic">
                              &bull; {table.comment}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center space-x-3 text-xs font-mono text-stone-400">
                          <span>{(table.columns || []).length} {isFr ? 'champs' : 'cols'}</span>
                          <span>&bull;</span>
                          <span className="text-purple-400 font-semibold">{tableRelCount} {isFr ? (tableRelCount > 1 ? 'relations' : 'relation') : (tableRelCount !== 1 ? 'relations' : 'relation')}</span>
                          <span>&bull;</span>
                          <span>{(table.estimatedRows || 0).toLocaleString()} {isFr ? 'lignes' : 'rows'}</span>
                          {table.sizeFormatted && (
                            <>
                              <span>&bull;</span>
                              <span>{table.sizeFormatted}</span>
                            </>
                          )}
                          <div className="p-1 text-stone-400">
                            {isCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                          </div>
                        </div>
                      </div>

                      {/* Columns Table & Profile Sheet */}
                      {!isCollapsed && (
                        <div>
                          {dictionaryViewMode === 'profile' && htmlConfig.sections.tableProfile && (() => {
                            const profile = computeTableProfile(
                              table,
                              { ...schema, relationships: dictionaryScope.relationships },
                              reportLang,
                              htmlConfig.tableMetadata[getTableMetadataKey(table)]
                            );
                            const builtInRows = [
                              { key: 'service' as const, label: isFr ? 'Service' : 'Service', value: profile.service, cls: 'font-sans' },
                              { key: 'tableName' as const, label: isFr ? 'Table' : 'Table', value: profile.tableName, cls: theme === 'light' ? 'font-bold text-stone-900' : 'font-bold text-amber-400' },
                              { key: 'nature' as const, label: isFr ? 'Nature' : 'Nature', value: profile.nature, cls: 'font-sans' },
                              { key: 'description' as const, label: isFr ? 'Description fonctionnelle' : 'Functional description', value: profile.description, cls: 'font-sans' },
                              { key: 'purpose' as const, label: isFr ? 'Finalité / rôle' : 'Purpose / role', value: profile.purpose, cls: 'font-sans' },
                              { key: 'technicalIdentifier' as const, label: isFr ? 'Identifiant technique' : 'Technical identifier', value: profile.technicalIdentifier, cls: 'font-mono' },
                              { key: 'identifiantMetier' as const, label: isFr ? 'Identifiant métier' : 'Business identifier', value: profile.identifiantMetier, cls: theme === 'light' ? 'font-bold text-amber-800' : 'font-bold text-amber-300' },
                              { key: 'transversal' as const, label: isFr ? 'Caractère transversal' : 'Cross-service data', value: profile.transversal, cls: 'font-sans' },
                              { key: 'rattachement' as const, label: isFr ? 'Rattachement' : 'Foreign Key Links', value: profile.rattachement, cls: '' },
                              { key: 'champsTemporels' as const, label: isFr ? 'Champs temporels' : 'Temporal Fields', value: profile.champsTemporels, cls: '' },
                              { key: 'champsQuantitatifs' as const, label: isFr ? 'Champs quantitatifs' : 'Quantitative Fields', value: profile.champsQuantitatifs, cls: '' },
                              { key: 'nombreEnregistrements' as const, label: isFr ? "Nombre d'enregistrements" : 'Record Count', value: profile.nombreEnregistrements, cls: theme === 'light' ? 'font-bold text-stone-900' : 'font-bold text-stone-200' },
                              { key: 'controles' as const, label: isFr ? 'Contrôles' : 'Integrity Controls', value: profile.controles, cls: 'font-sans' },
                              { key: 'etatValidation' as const, label: isFr ? 'État de validation' : 'Validation Status', value: profile.etatValidation, cls: 'font-sans' },
                            ].filter(r => htmlConfig.profileRubriques[r.key]);
                            const customRows = htmlConfig.customProfileRubriques.filter(r => r.enabled && r.label.trim());
                            if (builtInRows.length === 0 && customRows.length === 0) return null;

                            return (
                              <div className="p-5 border-b border-stone-800/80 space-y-3">
                                <div className={`text-xs font-display font-bold uppercase tracking-wider flex items-center space-x-2 ${
                                  theme === 'light' ? 'text-amber-800' : 'text-amber-400'
                                }`}>
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                                  <span>1- {isFr ? `Fiche descriptive : ${table.name}` : `Table Profile: ${table.name}`}</span>
                                </div>
                                <div className={`rounded-xl border overflow-hidden ${
                                  theme === 'light' ? 'border-[#D4DFD3] bg-white' : 'border-stone-800 bg-[#0C1211]'
                                }`}>
                                  <table className="w-full text-xs font-mono border-collapse table-fixed">
                                    <thead className={`text-[10px] uppercase font-mono font-bold border-b ${
                                      theme === 'light' ? 'bg-[#EBF3E8] text-stone-600 border-[#D4DFD3]' : 'bg-stone-900/70 text-stone-400 border-stone-800'
                                    }`}>
                                      <tr>
                                        <th className="w-52 sm:w-64 px-4 py-2 text-left border-r border-stone-800/40">{isFr ? 'Rubrique' : 'Property'}</th>
                                        <th className="px-4 py-2 text-left">{isFr ? 'Spécification / Valeur' : 'Specification / Value'}</th>
                                      </tr>
                                    </thead>
                                    <tbody className={`divide-y ${theme === 'light' ? 'divide-[#E1E8DF]' : 'divide-stone-800/80'}`}>
                                      {builtInRows.map(row => (
                                        <tr key={row.key}>
                                          <td className={`w-52 sm:w-64 px-4 py-2.5 font-sans font-bold border-r ${theme === 'light' ? 'bg-[#F7FAF5] text-stone-900 border-[#E1E8DF]' : 'bg-[#101817] text-[#F4F8F2] border-stone-800/80'}`}>{row.label}</td>
                                          <td className={`px-4 py-2.5 ${row.cls || (theme === 'light' ? 'text-stone-700' : 'text-stone-300')}`}>{row.value}</td>
                                        </tr>
                                      ))}
                                      {customRows.map(cr => (
                                        <tr key={cr.id}>
                                          <td className={`w-52 sm:w-64 px-4 py-2.5 font-sans font-bold border-r ${theme === 'light' ? 'bg-[#F7FAF5] text-stone-900 border-[#E1E8DF]' : 'bg-[#101817] text-[#F4F8F2] border-stone-800/80'}`}>{cr.label}</td>
                                          <td className={`px-4 py-2.5 font-sans ${theme === 'light' ? 'text-stone-700' : 'text-stone-300'}`}>{cr.value || '—'}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            );
                          })()}

                          {dictionaryViewMode === 'profile' && (
                            <div className={`px-5 py-2.5 font-display font-bold text-xs uppercase tracking-wider border-b ${
                              theme === 'light' ? 'bg-[#FAFCF9] text-stone-900 border-[#D4DFD3]' : 'bg-[#101817] text-[#F4F8F2] border-stone-800'
                            }`}>
                              2- {isFr ? `Structure physique des champs : ${table.name}` : `Physical Fields Structure: ${table.name}`}
                            </div>
                          )}

                          <div className="overflow-x-auto w-full">
                          <table className="w-full text-left text-xs table-fixed border-collapse">
                            <thead className={`text-[10px] uppercase font-mono font-bold border-b ${
                              theme === 'light' ? 'bg-slate-50 text-slate-600 border-slate-200' : 'bg-slate-900/60 text-slate-400 border-slate-800'
                            }`}>
                              <tr>
                                <th className="py-2.5 px-4 w-[25%] truncate">{isFr ? 'Nom du Champ' : 'Field Name'}</th>
                                <th className="py-2.5 px-4 w-[26%] truncate">{isFr ? 'Type PostgreSQL' : 'PostgreSQL Type'}</th>
                                <th className="py-2.5 px-4 w-[12%] text-center truncate">{isFr ? 'Nullabilité' : 'Nullability'}</th>
                                <th className="py-2.5 px-4 w-[22%] truncate">{isFr ? 'Contrainte / Clé' : 'Key / Constraint'}</th>
                                <th className="py-2.5 px-4 w-[15%] truncate">{isFr ? 'Valeur par Défaut' : 'Default Value'}</th>
                                {htmlConfig.physicalColumns.comment && <th className="py-2.5 px-4 min-w-56">{isFr ? 'Description / Domaine / Unité / Règle' : 'Description / Domain / Unit / Rule'}</th>}
                              </tr>
                            </thead>
                            <tbody className={`divide-y ${theme === 'light' ? 'divide-slate-100' : 'divide-slate-800/60'}`}>
                              {(table.columns || []).map((col, colIdx) => {
                                const canonicalType = normalizeToPostgresType(col.dataType || 'text');
                                const columnMetadata = htmlConfig.columnMetadata[getColumnMetadataKey(table, col.name)];
                                const description = [
                                  columnMetadata?.description || col.comment || '',
                                  columnMetadata?.unit ? `${isFr ? 'Unité' : 'Unit'}: ${columnMetadata.unit}` : '',
                                  columnMetadata?.valueDomain ? `${isFr ? 'Domaine' : 'Domain'}: ${columnMetadata.valueDomain}` : '',
                                  columnMetadata?.businessRule ? `${isFr ? 'Règle' : 'Rule'}: ${columnMetadata.businessRule}` : '',
                                  columnMetadata?.relatedTable ? `${isFr ? 'Rattachement' : 'Reference'}: ${columnMetadata.relatedTable}${columnMetadata.relatedField ? `.${columnMetadata.relatedField}` : ''}` : '',
                                ].filter(Boolean).join(' · ');

                                return (
                                  <tr key={`col-row-${table.name}-${col.name}-${colIdx}`} className="hover:bg-blue-500/5 transition-colors">
                                    <td className="py-2 px-4 font-mono font-bold text-slate-200 truncate" title={col.name}>
                                      {col.name}
                                    </td>
                                    <td className="py-2 px-4 truncate">
                                      <span className={`inline-block max-w-full truncate px-2 py-0.5 rounded font-mono text-[11px] font-semibold border ${
                                        col.isGeometry
                                          ? 'bg-emerald-950/40 text-emerald-300 border-emerald-600/40 font-bold'
                                          : canonicalType.includes('int') || canonicalType.includes('numeric')
                                          ? 'bg-sky-950/40 text-sky-300 border-sky-700/40'
                                          : 'bg-slate-800 text-slate-300 border-slate-700'
                                      }`} title={canonicalType}>
                                        {canonicalType}
                                      </span>
                                    </td>
                                    <td className="py-2 px-4 text-center font-mono text-[11px]">
                                      {col.isNullable ? (
                                        <span className="text-slate-500">NULL</span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 text-[10px] font-bold">
                                          NOT NULL
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2 px-4">
                                      <div className="flex items-center space-x-1.5 flex-wrap overflow-hidden">
                                        {col.isPrimaryKey && (
                                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/40 font-mono text-[10px] font-bold shrink-0">
                                            PK
                                          </span>
                                        )}
                                        {col.isForeignKey && col.foreignKeyTarget && (
                                          <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40 font-mono text-[10px] font-bold truncate max-w-[170px]" title={`Liaison vers ${col.foreignKeyTarget.table}.${col.foreignKeyTarget.column}`}>
                                            FK &rarr; {col.foreignKeyTarget.table}
                                          </span>
                                        )}
                                        {col.isGeometry && (
                                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono text-[10px] font-bold shrink-0">
                                            SRID {col.srid || 4326}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2 px-4 font-mono text-[11px] text-slate-400 truncate" title={col.defaultValue || ''}>
                                      {col.defaultValue || '—'}
                                    </td>
                                    {htmlConfig.physicalColumns.comment && (
                                      <td className="py-2 px-4 text-[11px] text-slate-400 whitespace-normal break-words">{description || '—'}</td>
                                    )}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                    </div>
                  );
                })}

                {filteredTables.length === 0 && (
                  <div className={`p-8 rounded-xl border border-dashed text-center space-y-3 ${
                    theme === 'light' ? 'bg-white border-[#C2D2C2] text-stone-600' : 'bg-[#101817] border-stone-800 text-stone-400'
                  }`}>
                    <p className="text-sm font-semibold">
                      {isFr ? 'Aucune table ou colonne ne correspond aux filtres sélectionnés.' : 'No tables or columns match the selected filters.'}
                    </p>
                    <button
                      type="button"
                      onClick={resetPreviewFilters}
                      className="inline-flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{isFr ? 'Réinitialiser tous les filtres' : 'Reset all filters'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 1B: CUSTOMIZE STANDALONE HTML DATA DICTIONARY */}
          {activeTab === 'customize' && (
            <DataDictionaryCustomizer
              config={htmlConfig}
              schema={schema}
              onChange={handleUpdateHtmlConfig}
              htmlPreview={standaloneDataDictHtml}
              databaseName={schema.databaseName}
              lang={reportLang}
              theme={theme}
              onDownloadHtml={handleDownloadDataDictHtml}
              onPrintHtml={() => handlePrint('dict')}
            />
          )}

          {/* TAB 2: PHYSICAL DATA MODEL (MPD / ERD SCHEMATIC VIEW) */}
          {activeTab === 'mpd' && (
            <div className="space-y-4">
              {/* Header toolbar with width controls & export */}
              <div className={`flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl border ${
                theme === 'light' 
                  ? 'bg-slate-50 border-slate-200 text-slate-800' 
                  : 'bg-slate-900/80 border-slate-800 text-slate-200'
              }`}>
                <div className="flex items-center space-x-3">
                  <Network className="w-5 h-5 text-blue-500 shrink-0" />
                  <div>
                    <h3 className="text-xs font-bold font-sans">
                      {isFr ? 'Modèle Conceptuel & Physique (MCD / MPD) — Tables Métiers' : 'Conceptual & Physical Data Model (MCD / ERD) — Business Tables'}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {isFr 
                        ? `Affichage épuré : ${mpdTables.length} tables métiers affichées sur ${(schema.tables || []).length} tables totales.`
                        : `Clean view: ${mpdTables.length} business tables shown out of ${(schema.tables || []).length} total tables.`}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Business-Only Toggle */}
                  <button
                    type="button"
                    onClick={() => setMpdBusinessOnly(prev => !prev)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ${
                      mpdBusinessOnly
                        ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                        : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                    title={isFr ? 'Masquer les tables système/techniques (sde_*, gdb_*, pg_*, index) pour ne pas surcharger le MCD' : 'Hide system/technical tables to keep the model clean'}
                  >
                    {mpdBusinessOnly
                      ? (isFr ? `Tables métiers uniquement (${mpdTables.length}/${(schema.tables || []).length})` : `Business Only (${mpdTables.length}/${(schema.tables || []).length})`)
                      : (isFr ? `Toutes les tables (${(schema.tables || []).length})` : `All Tables (${(schema.tables || []).length})`)}
                  </button>

                  {/* Card Width Slider & Presets */}
                  <div className={`flex items-center space-x-2 px-2.5 py-1 rounded-lg border text-xs ${
                    theme === 'light' ? 'bg-white border-slate-200' : 'bg-slate-800 border-slate-700'
                  }`}>
                    <span className="text-[11px] font-medium text-slate-400">{isFr ? 'Largeur :' : 'Width :'}</span>
                    <input 
                      type="range"
                      min={280}
                      max={650}
                      value={mpdCardWidth >= 900 ? 650 : mpdCardWidth}
                      onChange={(e) => setMpdCardWidth(parseInt(e.target.value, 10))}
                      className="w-20 cursor-pointer accent-blue-600"
                    />
                    <span className="font-mono text-[11px] font-bold text-blue-400 min-w-[42px]">
                      {mpdCardWidth >= 900 ? '100%' : `${mpdCardWidth}px`}
                    </span>
                    <div className="flex items-center space-x-1 pl-1 border-l border-slate-700">
                      {[
                        { label: '280', val: 280 },
                        { label: '360', val: 360 },
                        { label: '480', val: 480 },
                        { label: '100%', val: 9999 },
                      ].map(p => (
                        <button
                          key={`preset-${p.label}`}
                          onClick={() => setMpdCardWidth(p.val)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold transition-all ${
                            mpdCardWidth === p.val 
                              ? 'bg-blue-600 text-white' 
                              : 'text-slate-400 hover:text-white hover:bg-slate-700/60'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      <button
                        onClick={() => {
                          const overrides: Record<string, number> = {};
                          mpdTables.forEach(t => {
                            let maxChars = t.name.length + 8;
                            (t.columns || []).forEach(c => {
                              const chars = (c.name || '').length + (c.dataType || '').length + 8;
                              if (chars > maxChars) maxChars = chars;
                            });
                            overrides[t.name] = Math.min(Math.max(maxChars * 8.5 + 46, 280), 650);
                          });
                          setTableWidthOverrides(overrides);
                        }}
                        title={isFr ? 'Ajuster automatiquement chaque table à son contenu' : 'Auto-fit each table width to its content'}
                        className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold text-slate-400 hover:text-white hover:bg-slate-700/60"
                      >
                        Auto
                      </button>
                    </div>
                  </div>

                  {onOpenRelationshipMapper && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenRelationshipMapper();
                      }}
                      className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/40 text-purple-300 text-[11px] font-semibold cursor-pointer"
                    >
                      <Key className="w-3.5 h-3.5" />
                      <span>{isFr ? 'Gérer IDs & Relations' : 'IDs & Relationships'}</span>
                    </button>
                  )}

                  <button
                    onClick={handleDownloadMpdHtml}
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-sm transition-all cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Exporter MCD/MPD (HTML)' : 'Export MCD/ERD (HTML)'}</span>
                  </button>

                  <button
                    onClick={() => handlePrint('mpd')}
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Imprimer MPD' : 'Print MPD'}</span>
                  </button>
                </div>
              </div>

              {/* MCD / MPD Filter Bar by Comment (Service / Group), Schema & Search */}
              <div className={`p-3.5 rounded-xl border grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end ${
                theme === 'light'
                  ? 'bg-white border-slate-200 text-slate-900'
                  : 'bg-slate-900/60 border-slate-800 text-slate-200'
              }`}>
                <div className="lg:col-span-2">
                  <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                    {isFr ? 'Recherche MCD / MPD' : 'Search MCD / ERD'}
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={mpdSearchQuery}
                      onChange={(e) => setMpdSearchQuery(e.target.value)}
                      placeholder={isFr ? 'Table, champ ou commentaire...' : 'Table, column or comment...'}
                      className={`w-full rounded-lg pl-8 pr-3 py-1.5 text-xs border focus:outline-none ${
                        theme === 'light'
                          ? 'bg-slate-50 border-slate-300 text-slate-900'
                          : 'bg-slate-950 border-slate-700 text-slate-100'
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                    {isFr ? 'Service / Groupe (Commentaire)' : 'Service / Group (Comment)'}
                  </label>
                  <select
                    value={selectedMpdFamilyFilter}
                    onChange={(e) => setSelectedMpdFamilyFilter(e.target.value)}
                    className={`w-full rounded-lg px-2.5 py-1.5 text-xs border focus:outline-none cursor-pointer ${
                      theme === 'light'
                        ? 'bg-slate-50 border-slate-300 text-slate-900'
                        : 'bg-slate-950 border-slate-700 text-slate-100'
                    }`}
                  >
                    <option value="all">{isFr ? `Tous (${uniqueFamilies.length})` : `All (${uniqueFamilies.length})`}</option>
                    {uniqueFamilies.map((fam, idx) => (
                      <option key={`mpd-fam-${fam}-${idx}`} value={fam}>{fam}</option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end space-x-2">
                  <div className="flex-1">
                    <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                      {isFr ? 'Schéma' : 'Schema'}
                    </label>
                    <select
                      value={selectedMpdSchemaFilter}
                      onChange={(e) => setSelectedMpdSchemaFilter(e.target.value)}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-xs font-mono border focus:outline-none cursor-pointer ${
                        theme === 'light'
                          ? 'bg-slate-50 border-slate-300 text-slate-900'
                          : 'bg-slate-950 border-slate-700 text-slate-100'
                      }`}
                    >
                      <option value="all">{isFr ? `Tous (${uniqueSchemas.length})` : `All (${uniqueSchemas.length})`}</option>
                      {uniqueSchemas.map((s, idx) => (
                        <option key={`mpd-sch-${s}-${idx}`} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={resetMpdFilters}
                    title={isFr ? 'Réinitialiser filtres' : 'Reset filters'}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* In-app flexible non-overlapping container of Entity Cards (compact masonry lanes when Service/filter active) */}
              {(() => {
                const isMpdFiltered = selectedMpdFamilyFilter !== 'all' || selectedMpdSchemaFilter !== 'all' || Boolean(mpdSearchQuery.trim());
                const renderMpdCard = (table: PostgresTableSchema, tIdx: number) => {
                  const isSelected = selectedMpdTable === table.name;
                  const isLinkedToSelected = selectedMpdTable && mpdHighlightedRelations.some(
                    r => (r.sourceTable === table.name && r.targetTable === selectedMpdTable) ||
                         (r.targetTable === table.name && r.sourceTable === selectedMpdTable)
                  );

                  const safeForeignKeys = mpdRelationships.filter(r => r.sourceTable === table.name);
                  const safeIncomingRels = mpdRelationships.filter(r => r.targetTable === table.name && r.sourceTable !== table.name);
                  const tableService = classifyTableFamily(table, schema.tables || [], reportLang, htmlConfig.tableMetadata[getTableMetadataKey(table)]?.service);
                  const currentWidth = mpdCardWidth >= 900
                    ? '100%'
                    : isMpdFiltered
                      ? `${Math.min(tableWidthOverrides[table.name] || mpdCardWidth, 560)}px`
                      : `${tableWidthOverrides[table.name] || mpdCardWidth}px`;

                  return (
                    <div
                      key={`mpd-table-${table.schema || 'public'}.${table.name}-${tIdx}`}
                      style={{ width: isMpdFiltered && mpdCardWidth < 900 ? '100%' : currentWidth, maxWidth: currentWidth, boxSizing: 'border-box' }}
                      className={`rounded-lg border transition-all overflow-hidden flex flex-col shrink-0 ${
                        isSelected 
                          ? 'border-blue-500 ring-2 ring-blue-500/40 shadow-lg shadow-blue-950/40 bg-slate-900'
                          : isLinkedToSelected
                          ? 'border-amber-500/70 ring-1 ring-amber-500/30 bg-slate-900/90'
                          : theme === 'light'
                          ? 'bg-white border-slate-200 hover:border-slate-300 shadow-sm'
                          : 'bg-slate-900 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {/* Entity Header with individual width adjusters */}
                      <div className={`p-2.5 border-b flex items-center justify-between gap-2 overflow-hidden ${
                        isSelected 
                          ? 'bg-blue-950/50 border-blue-800/40' 
                          : theme === 'light' ? 'bg-slate-50 border-slate-200' : 'bg-slate-800/60 border-slate-800'
                      }`}>
                        <div 
                          onClick={() => setSelectedMpdTable(isSelected ? null : table.name)}
                          className="flex items-center space-x-2 min-w-0 overflow-hidden flex-1 cursor-pointer"
                        >
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-slate-700/50 text-slate-300 uppercase font-bold shrink-0">
                            {table.schema || 'public'}
                          </span>
                          <span className="font-mono font-bold text-xs text-blue-400 truncate" title={table.name}>
                            {table.name}
                          </span>
                        </div>

                        <div className="flex items-center space-x-1.5 shrink-0">
                          {detectSpatialProvider(table) === 'postgis' && (
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                              POSTGIS
                            </span>
                          )}
                          {detectSpatialProvider(table) === 'arcgis' && (
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
                              ARCGIS
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-slate-400">
                            {(table.estimatedRows || 0).toLocaleString()} r.
                          </span>

                          {/* Individual table width steppers (- / +) */}
                          {mpdCardWidth < 900 && (
                            <div className="flex items-center pl-1 space-x-0.5 border-l border-slate-700/50">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const current = tableWidthOverrides[table.name] || mpdCardWidth;
                                  setTableWidthOverrides(prev => ({
                                    ...prev,
                                    [table.name]: Math.max(260, current - 40),
                                  }));
                                }}
                                title={isFr ? 'Réduire la largeur' : 'Decrease width'}
                                className="w-4 h-4 rounded flex items-center justify-center text-[10px] font-mono font-bold text-slate-400 hover:text-white hover:bg-slate-700/60 cursor-pointer"
                              >
                                &minus;
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const current = tableWidthOverrides[table.name] || mpdCardWidth;
                                  setTableWidthOverrides(prev => ({
                                    ...prev,
                                    [table.name]: Math.min(800, current + 40),
                                  }));
                                }}
                                title={isFr ? 'Augmenter la largeur' : 'Increase width'}
                                className="w-4 h-4 rounded flex items-center justify-center text-[10px] font-mono font-bold text-slate-400 hover:text-white hover:bg-slate-700/60 cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Comment / Service strip */}
                      {(table.comment || tableService) && (
                        <div
                          className={`px-3 py-1 text-[10px] border-b truncate ${
                            theme === 'light'
                              ? 'bg-slate-50/70 border-slate-200 text-slate-600'
                              : 'bg-black/20 border-slate-800 text-slate-400'
                          }`}
                          title={table.comment || tableService}
                        >
                          {table.comment || tableService}
                        </div>
                      )}

                      {/* Columns List strictly contained */}
                      <div className="p-2 space-y-1 max-h-64 overflow-y-auto font-mono text-[11px] w-full box-sizing: border-box;">
                        {(table.columns || []).map((col, colIdx) => {
                          const canonicalType = normalizeToPostgresType(col.dataType || 'text');

                          return (
                            <div 
                              key={`mpd-col-${table.name}-${col.name}-${colIdx}`}
                              className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-white/[0.04] overflow-hidden"
                            >
                              <div className="flex items-center space-x-1.5 min-w-0 flex-1 overflow-hidden">
                                {col.isPrimaryKey ? (
                                  <span className="text-[9px] font-bold px-1 rounded bg-amber-500/20 text-amber-400 border border-amber-500/40 shrink-0">
                                    PK
                                  </span>
                                ) : col.isForeignKey ? (
                                  <span className="text-[9px] font-bold px-1 rounded bg-purple-500/20 text-purple-300 border border-purple-500/40 shrink-0">
                                    FK
                                  </span>
                                ) : (
                                  <span className="w-3 shrink-0" />
                                )}
                                <span 
                                  className={`truncate flex-1 min-w-0 ${col.isPrimaryKey ? 'font-bold text-amber-300' : 'text-slate-300'}`}
                                  title={col.name}
                                >
                                  {col.name}
                                </span>
                              </div>

                              <div className="flex items-center space-x-1.5 shrink-0 text-[10px] max-w-[50%] overflow-hidden">
                                <span className="text-slate-400 truncate" title={canonicalType}>{canonicalType}</span>
                                {!col.isNullable && (
                                  <span className="text-[8px] font-bold text-rose-400 bg-rose-500/10 px-1 rounded shrink-0">NN</span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Outgoing & Incoming relationships summary with cardinalities if available */}
                      {(safeForeignKeys.length > 0 || safeIncomingRels.length > 0) && (
                        <div className="px-3 py-2 border-t border-slate-800 bg-black/30 text-[10px] font-mono text-slate-400 space-y-1 overflow-hidden">
                          {safeForeignKeys.map((fk, fkIdx) => {
                            const hasCard = !!(fk.cardinality || fk.sourceCardinality || fk.targetCardinality);
                            return (
                              <div key={`mpd-fk-${fk.id || 'fk'}-${fk.sourceColumn}-${fk.targetTable}-${fkIdx}`} className="flex items-center justify-between gap-1.5 text-purple-300">
                                <div className="flex items-center space-x-1 min-w-0 truncate">
                                  <span className="shrink-0">FK</span>
                                  <span className="font-bold truncate" title={fk.sourceColumn}>{fk.sourceColumn}</span>
                                  <span>&rarr;</span>
                                  <span className="text-amber-400 underline truncate" title={`${fk.targetTable}.${fk.targetColumn}`}>{fk.targetTable}.{fk.targetColumn}</span>
                                </div>
                                {hasCard && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-500/15 border border-purple-500/30 text-purple-200 font-bold shrink-0 text-[9px]">
                                    {[fk.sourceCardinality, fk.cardinality, fk.targetCardinality].filter(Boolean).join(' | ')}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                          {safeIncomingRels.map((inc, incIdx) => {
                            const hasCard = !!(inc.cardinality || inc.sourceCardinality || inc.targetCardinality);
                            return (
                              <div key={`mpd-inc-${inc.id || 'inc'}-${inc.sourceTable}-${incIdx}`} className="flex items-center justify-between gap-1.5 text-emerald-300/90">
                                <div className="flex items-center space-x-1 min-w-0 truncate">
                                  <span className="shrink-0">PK</span>
                                  <span className="truncate">{inc.targetColumn}</span>
                                  <span>&larr;</span>
                                  <span className="truncate" title={`${inc.sourceTable}.${inc.sourceColumn}`}>{inc.sourceTable}.{inc.sourceColumn}</span>
                                </div>
                                {hasCard && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 font-bold shrink-0 text-[9px]">
                                    {inc.cardinality || [inc.sourceCardinality, inc.targetCardinality].filter(Boolean).join(' / ')}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                };

                if (isMpdFiltered && mpdCardWidth < 900 && mpdTables.length > 1) {
                  const laneCount = Math.min(mpdTables.length, mpdCardWidth <= 360 ? 3 : 2);
                  const lanes: Array<Array<{ table: PostgresTableSchema; idx: number }>> = Array.from({ length: laneCount }, () => []);
                  const laneWeights = new Array(laneCount).fill(0);
                  mpdTables.forEach((table, idx) => {
                    let minLane = 0;
                    for (let i = 1; i < laneCount; i++) {
                      if (laneWeights[i] < laneWeights[minLane]) minLane = i;
                    }
                    lanes[minLane].push({ table, idx });
                    laneWeights[minLane] += 4 + Math.min((table.columns || []).length, 10);
                  });

                  return (
                    <div className="grid gap-2.5 items-start" style={{ gridTemplateColumns: `repeat(${laneCount}, minmax(0, 1fr))` }}>
                      {lanes.map((lane, laneIdx) => (
                        <div key={`mpd-lane-${laneIdx}`} className="flex flex-col gap-2.5 min-w-0">
                          {lane.map(({ table, idx }) => renderMpdCard(table, idx))}
                        </div>
                      ))}
                    </div>
                  );
                }

                return (
                  <div className="flex flex-wrap gap-3 items-start justify-start">
                    {mpdTables.map((table, tIdx) => renderMpdCard(table, tIdx))}
                  </div>
                );
              })()}

              {/* Relationship Details Drawer if table selected */}
              {selectedMpdTable && (
                <div className="p-4 rounded-xl border border-purple-500/40 bg-purple-950/20 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-bold text-purple-300 flex items-center space-x-2">
                      <Key className="w-4 h-4 text-amber-400" />
                      <span>
                        {isFr ? 'Liaisons actives pour la table :' : 'Active links for table:'}{' '}
                        <span className="font-mono text-amber-400 font-bold">{selectedMpdTable}</span>
                      </span>
                    </div>
                    <button
                      onClick={() => setSelectedMpdTable(null)}
                      className="text-stone-400 hover:text-stone-200 text-xs font-mono"
                    >
                      {isFr ? 'Fermer' : 'Close'}
                    </button>
                  </div>

                  {mpdHighlightedRelations.length > 0 ? (
                    <div className="space-y-1.5">
                      {mpdHighlightedRelations.map((rel, rIdx) => {
                        const cardParts = [rel.sourceCardinality, rel.cardinality, rel.targetCardinality].filter(Boolean);
                        return (
                          <div key={`drawer-rel-${rel.id || ''}-${rel.sourceTable}-${rel.sourceColumn}-${rIdx}`} className="text-xs font-mono p-2 rounded bg-black/30 border border-purple-500/20 flex items-center justify-between">
                            <div>
                              <span className="text-amber-400 font-bold">{rel.sourceTable}.{rel.sourceColumn}</span>
                              <span className="mx-2 text-stone-500">
                                {cardParts.length > 0 ? `—[${cardParts.join(' → ')}]→` : '—→'}
                              </span>
                              <span className="text-emerald-400 font-bold">{rel.targetTable}.{rel.targetColumn}</span>
                            </div>
                            <span className="text-[11px] text-stone-500">
                              {rel.deleteRule ? `ON DELETE ${rel.deleteRule}` : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-stone-400">
                      {isFr ? 'Aucune clé étrangère reliée à cette table.' : 'No foreign key constraints attached to this table.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: DATA SOURCES & INGESTION */}
          {activeTab === 'sources' && (
            <div className="space-y-6">
              {/* Source Navigation sub-tabs */}
              <div className="flex flex-wrap gap-2 border-b border-stone-800 pb-3">
                {[
                  { id: 'sql_query' as const, label: isFr ? '1. Requête SQL d\'extraction pgAdmin (1-Clic)' : '1. SQL Extractor Query for pgAdmin' },
                  { id: 'arcgis_json' as const, label: isFr ? '2. Rapport de schéma ArcGIS Pro (JSON)' : '2. ArcGIS Pro Schema Report (JSON)' },
                  { id: 'ddl_paste' as const, label: isFr ? '3. Coller un script DDL (CREATE TABLE)' : '3. Paste DDL Script (CREATE TABLE)' },
                  { id: 'samples' as const, label: isFr ? '4. Bases de Données d\'Exemple SIG' : '4. Sample GIS Databases' },
                  { id: 'workspace' as const, label: isFr ? `5. Couches Actives de l'Atelier (${(datasets || []).length})` : `5. Active Workspace Layers (${(datasets || []).length})` },
                  { id: 'python' as const, label: isFr ? '6. Script Python d\'Inspection' : '6. Python Inspector Script' },
                  { id: 'compare_json' as const, label: isFr ? '7. Comparer deux rapports JSON' : '7. Compare two JSON reports' },
                ].map(tab => (
                  <button
                    key={`tab-btn-${tab.id}`}
                    onClick={() => setSourceMode(tab.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                      sourceMode === tab.id
                        ? 'bg-amber-600 text-stone-950 border-amber-600 font-bold'
                        : 'bg-stone-900 border-stone-800 text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {parseSuccess && (
                <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-600/50 text-emerald-200 text-xs flex items-center space-x-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{parseSuccess}</span>
                </div>
              )}

              {parseError && (
                <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-600/50 text-rose-200 text-xs flex items-center space-x-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Sub-view 1: SQL Extractor Query */}
              {sourceMode === 'sql_query' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
                    <strong>{isFr ? 'Comment inspecter votre base PostgreSQL en 1 clic :' : 'How to inspect your PostgreSQL database in 1 click:'}</strong>
                    <ol className="list-decimal ml-5 mt-1.5 space-y-1">
                      <li>{isFr ? 'Copiez la requête SQL standard ci-dessous.' : 'Copy the standard SQL query below.'}</li>
                      <li>{isFr ? 'Collez-la dans pgAdmin 4 (Outil Requête / Query Tool) ou exécutez-la dans psql sur votre base.' : 'Paste it in pgAdmin 4 (Query Tool) or run it in psql.'}</li>
                      <li>{isFr ? 'Copiez le résultat JSON retourné et collez-le ci-dessous.' : 'Copy the resulting JSON output and paste it below.'}</li>
                      <li>{isFr ? 'OmniGeo génère instantanément le dictionnaire et le modèle physique (MPD) !' : 'OmniGeo immediately generates the dictionary and physical model (MPD)!'}</li>
                    </ol>
                  </div>
                  <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200 leading-relaxed">
                    {isFr
                      ? 'Un fichier PostgreSQL .backup (format pg_dump) est une archive binaire, pas un export de métadonnées lisible directement dans le navigateur. Restaurez-le dans une base temporaire avec pg_restore, puis exécutez la requête d’extraction ci-dessous. Pour le schéma seulement, un export SQL/DDL est aussi accepté; les relations applicatives non déclarées en FK restent à documenter dans l’onglet Métier.'
                      : 'A PostgreSQL .backup (pg_dump) file is a binary archive, not metadata the browser can read directly. Restore it to a temporary database with pg_restore, then run the extractor below. For schema-only input, SQL/DDL is also supported; application relationships without SQL FKs can be documented in the Business tab.'}
                  </div>

                  <div className="relative">
                    <div className="flex items-center justify-between px-3 py-2 bg-stone-900 rounded-t-xl border border-b-0 border-stone-800 text-xs text-stone-400 font-mono">
                      <span>{isFr ? 'Requête d\'inspection officielle PostgreSQL' : 'Official PostgreSQL inspection query'}</span>
                      <button
                        onClick={() => copyText(POSTGRES_EXTRACTOR_SQL, 'extractor_sql')}
                        className="flex items-center space-x-1 px-2.5 py-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200"
                      >
                        {copiedKey === 'extractor_sql' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'extractor_sql' ? (isFr ? 'Copié !' : 'Copied!') : (isFr ? 'Copier le SQL' : 'Copy SQL')}</span>
                      </button>
                    </div>
                    <pre className="p-4 bg-[#0A0F0E] border border-stone-800 rounded-b-xl text-xs font-mono text-amber-300 max-h-48 overflow-y-auto">
                      {POSTGRES_EXTRACTOR_SQL}
                    </pre>
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-stone-300 block">
                      {isFr ? 'Collez ici le résultat JSON de la requête exécutée dans pgAdmin :' : 'Paste the JSON query result from pgAdmin here:'}
                    </label>
                    <textarea
                      value={jsonInput}
                      onChange={(e) => setJsonInput(e.target.value)}
                      placeholder='{ "databaseName": "gisdb", "tables": [...] }'
                      className="w-full h-32 p-3 bg-stone-900 border border-stone-800 rounded-xl text-xs font-mono text-stone-200 outline-none focus:border-amber-500"
                    />
                    <button
                      onClick={handleParseJson}
                      className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs transition-all shadow-md"
                    >
                      {isFr ? 'Analyser le JSON & Générer le Rapport' : 'Analyze JSON & Generate Report'}
                    </button>
                  </div>
                </div>
              )}

              {/* Sub-view 2: ArcGIS Pro Schema Report */}
              {sourceMode === 'arcgis_json' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-100 leading-relaxed">
                    {isFr
                      ? 'Importez le JSON « Schema Report » exporté depuis ArcGIS Pro. Les tables, classes d’entités, champs et classes de relation ArcGIS seront intégrés au dictionnaire.'
                      : 'Import the JSON Schema Report exported from ArcGIS Pro. Tables, feature classes, fields, and ArcGIS relationship classes will be added to the dictionary.'}
                  </div>

                  <label className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border border-dashed border-stone-600 bg-stone-900 hover:border-amber-500 text-stone-200 text-xs font-semibold cursor-pointer transition-colors">
                    <Upload className="w-4 h-4 text-amber-500" />
                    <span>{isFr ? 'Sélectionner un fichier JSON ArcGIS Pro' : 'Choose an ArcGIS Pro JSON file'}</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="sr-only"
                      onChange={event => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        setParseError(null);
                        setParseSuccess(null);
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === 'string') {
                            setJsonInput(reader.result);
                            handleParseArcGisJson(reader.result);
                          } else {
                            setParseError(isFr
                              ? 'Le fichier JSON n’a pas pu être lu comme texte.'
                              : 'The JSON file could not be read as text.');
                          }
                        };
                        reader.onerror = () => setParseError(isFr
                          ? `Erreur de lecture du fichier : ${reader.error?.message || 'lecture impossible'}`
                          : `File read error: ${reader.error?.message || 'unable to read file'}`);
                        reader.readAsText(file);
                        event.target.value = '';
                      }}
                    />
                  </label>

                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-stone-300 block">
                      {isFr ? 'Ou collez le contenu du rapport ArcGIS Pro :' : 'Or paste the ArcGIS Pro report contents:'}
                    </label>
                    <textarea
                      value={jsonInput}
                      onChange={event => setJsonInput(event.target.value)}
                      placeholder='{ "datasetType": "DEWorkspace", "datasets": [...] }'
                      className="w-full h-48 p-3 bg-stone-900 border border-stone-800 rounded-xl text-xs font-mono text-stone-200 outline-none focus:border-amber-500"
                    />
                    <button
                      onClick={() => handleParseArcGisJson()}
                      className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs transition-all shadow-md"
                    >
                      {isFr ? 'Analyser le rapport ArcGIS & Générer le Dictionnaire' : 'Analyze ArcGIS Report & Generate Dictionary'}
                    </button>
                  </div>
                </div>
              )}

              {sourceMode === 'compare_json' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-violet-500/10 border border-violet-500/30 text-xs text-violet-100 leading-relaxed">
                    {isFr
                      ? 'Importez deux exports JSON PostgreSQL ou ArcGIS Pro. Le rapport autonome relève les tables, champs, types, nullabilités, valeurs par défaut, clés et relations ajoutés, supprimés ou modifiés.'
                      : 'Import two PostgreSQL or ArcGIS Pro JSON exports. The standalone report identifies added, removed, or modified tables, columns, types, nullability, defaults, keys, and relationships.'}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {([
                      { side: 'before' as const, title: isFr ? 'Version précédente' : 'Previous version', name: comparisonBeforeName },
                      { side: 'after' as const, title: isFr ? 'Version actuelle' : 'Current version', name: comparisonAfterName },
                    ]).map(version => (
                      <label key={version.side} className="flex flex-col gap-2 p-4 rounded-xl border border-dashed border-stone-600 bg-stone-900 hover:border-violet-500 cursor-pointer transition-colors">
                        <span className="text-xs font-bold text-stone-200">{version.title}</span>
                        <span className="text-[11px] text-stone-400 truncate">
                          {version.name || (isFr ? 'Aucun fichier sélectionné' : 'No file selected')}
                        </span>
                        <span className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-stone-800 text-xs font-semibold text-stone-200">
                          <Upload className="w-4 h-4 text-violet-400" />
                          {isFr ? 'Choisir un fichier JSON' : 'Choose a JSON file'}
                        </span>
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="sr-only"
                          onChange={event => {
                            const file = event.target.files?.[0];
                            if (file) handleComparisonFile(version.side, file);
                            event.target.value = '';
                          }}
                        />
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-3 items-center">
                    <button
                      type="button"
                      onClick={handleGenerateComparison}
                      disabled={!comparisonBeforeJson || !comparisonAfterJson}
                      className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs transition-all"
                    >
                      {isFr ? 'Générer le rapport de comparaison' : 'Generate comparison report'}
                    </button>
                    {comparisonHtml && (
                      <button
                        type="button"
                        onClick={handleDownloadComparisonHtml}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-all"
                      >
                        {isFr ? 'Télécharger le rapport HTML' : 'Download HTML report'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Sub-view 2: DDL Paste */}
              {sourceMode === 'ddl_paste' && (
                <div className="space-y-4">
                  <p className="text-xs text-stone-400 leading-relaxed">
                    {isFr 
                      ? 'Collez votre script SQL de création de tables (issu d’un pg_dump -s ou d’une migration). Les types canoniques et contraintes sont extraits automatiquement.'
                      : 'Paste your CREATE TABLE DDL script (from pg_dump -s or migration scripts). Canonical PostgreSQL types and foreign keys will be parsed automatically.'}
                  </p>
                  <textarea
                    value={ddlInput}
                    onChange={(e) => setDdlInput(e.target.value)}
                    placeholder={`CREATE TABLE public.parcelles (
  id_parcelle BIGSERIAL PRIMARY KEY,
  numero_titre CHARACTER VARYING(64) NOT NULL,
  surface_ha NUMERIC(10,4),
  geom geometry(MultiPolygon, 4261),
  id_proprietaire_fk BIGINT REFERENCES public.proprietaires(id_proprietaire)
);`}
                    className="w-full h-48 p-3 bg-stone-900 border border-stone-800 rounded-xl text-xs font-mono text-amber-200 outline-none focus:border-amber-500"
                  />
                  <button
                    onClick={handleParseDdl}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs transition-all shadow-md"
                  >
                    {isFr ? 'Parser le Script DDL & Mettre à Jour le Rapport' : 'Parse DDL Script & Update Report'}
                  </button>
                </div>
              )}

              {/* Sub-view 3: Samples */}
              {sourceMode === 'samples' && (
                <div className="space-y-4">
                  <p className="text-xs text-stone-400">
                    {isFr 
                      ? 'Chargez instantanément l’un des modèles de base de données PostgreSQL / PostGIS pré-configurés :'
                      : 'Instantly load one of the pre-configured PostgreSQL / PostGIS sample databases:'}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl border border-stone-800 bg-stone-900 space-y-3">
                      <div>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-bold uppercase">
                          Cadastre &amp; Urbanisme
                        </span>
                        <h4 className="font-bold text-sm text-stone-100 mt-1">Conservation Foncière (PostGIS EPSG:4261)</h4>
                        <p className="text-xs text-stone-400 mt-0.5">
                          6 tables (parcelles, propriétaires, droits réels N:M, bornes, zonage PLU, communes). 100 000+ enregistrements.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          setSchema(SAMPLE_POSTGRES_DATABASES.cadastre);
                          setParseSuccess(isFr ? 'Modèle Cadastre et Urbanisme chargé.' : 'Cadastre and Land Registry model loaded.');
                          setActiveTab('preview');
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs"
                      >
                        {isFr ? 'Charger cet Exemple' : 'Load this Sample'}
                      </button>
                    </div>

                    <div className="p-4 rounded-xl border border-stone-800 bg-stone-900 space-y-3">
                      <div>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/20 text-sky-400 font-bold uppercase">
                          Eau &amp; Réseaux
                        </span>
                        <h4 className="font-bold text-sm text-stone-100 mt-1">Réseau d'Eau Potable AEP (PostGIS EPSG:2154)</h4>
                        <p className="text-xs text-stone-400 mt-0.5">
                          4 tables (canalisations, stations de pompage, vannes, journal des fuites). 34 000+ enregistrements.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          setSchema(SAMPLE_POSTGRES_DATABASES.water_network);
                          setParseSuccess(isFr ? 'Modèle Réseau d\'Eau Potable chargé.' : 'Water Network model loaded.');
                          setActiveTab('preview');
                        }}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs"
                      >
                        {isFr ? 'Charger cet Exemple' : 'Load this Sample'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Sub-view 4: Ingested Datasets */}
              {sourceMode === 'workspace' && (
                <div className="space-y-4">
                  <p className="text-xs text-stone-400">
                    {isFr 
                      ? 'Générez une architecture PostgreSQL PostGIS avec types canoniques reflétant directement les couches géospatiales actives :'
                      : 'Generate a PostgreSQL PostGIS schema with canonical types directly reflecting active workspace layers:'}
                  </p>
                  {(datasets && datasets.length > 0) ? (
                    <div className="space-y-3">
                      <div className="p-3 rounded-xl bg-stone-900 border border-stone-800 space-y-1">
                        <div className="text-xs font-bold text-stone-200">
                          {datasets.length} {isFr ? 'couches spatiales disponibles :' : 'spatial layers available:'}
                        </div>
                        <ul className="text-xs font-mono text-stone-400 list-disc ml-5 space-y-0.5">
                          {datasets.map((d, dIdx) => (
                            <li key={`ws-layer-${d.id || d.name}-${dIdx}`}>
                              {d.name} ({d.featureCount} entités, {d.geometryType}, {d.detectedCRS?.code || 'EPSG:4326'})
                            </li>
                          ))}
                        </ul>
                      </div>
                      <button
                        onClick={() => {
                          setUsingWorkspaceSource(true);
                          const generated = buildSchemaFromDatasets(datasets, 'omnigeo_spatial_production_db', definedRelationships);
                          setSchema(generated);
                          setParseSuccess(isFr 
                            ? `Modèle généré depuis ${datasets.length} couches de l'atelier.` 
                            : `Model generated from ${datasets.length} workspace layers.`);
                          setActiveTab('preview');
                        }}
                        className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs shadow-md"
                      >
                        {isFr ? 'Générer la Structure PostgreSQL & Visualiser' : 'Generate PostgreSQL Schema & View'}
                      </button>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 text-stone-400 text-xs">
                      {isFr 
                        ? 'Aucune couche n’est actuellement importée dans l’atelier. Importez des fichiers ou chargez une base d’exemple.' 
                        : 'No layer currently loaded in workspace. Import files or load a sample database.'}
                    </div>
                  )}
                </div>
              )}

              {/* Sub-view 5: Python Script */}
              {sourceMode === 'python' && (
                <div className="space-y-3">
                  <p className="text-xs text-stone-400 leading-relaxed">
                    {isFr 
                      ? 'Script Python prêt à l’emploi pour automatiser l’extraction depuis un terminal Linux/macOS/Windows :'
                      : 'Ready-to-use Python script to automate metadata extraction from Linux/macOS/Windows terminal:'}
                  </p>
                  <div className="relative">
                    <button
                      onClick={() => copyText(generatePythonReportScript(), 'python_script')}
                      className="absolute top-2.5 right-2.5 flex items-center space-x-1 px-2.5 py-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs z-10"
                    >
                      {copiedKey === 'python_script' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === 'python_script' ? (isFr ? 'Copié !' : 'Copied!') : (isFr ? 'Copier' : 'Copy')}</span>
                    </button>
                    <pre className="p-4 bg-[#0A0F0E] border border-stone-800 rounded-xl text-xs font-mono text-emerald-300 max-h-56 overflow-y-auto">
                      {generatePythonReportScript()}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: STANDALONE HTML CODE & DOWNLOADS */}
          {activeTab === 'code' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Card 1: Data Dictionary HTML */}
                <div className="p-5 rounded-xl border border-stone-800 bg-stone-900/90 space-y-3">
                  <div className="flex items-center space-x-2.5">
                    <div className="p-2 rounded-lg bg-amber-500/20 text-amber-400">
                      <TableProperties className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-stone-100">
                        {isFr ? 'Dictionnaire de Données (HTML)' : 'Data Dictionary (HTML)'}
                      </h4>
                      <p className="text-[11px] text-stone-400">
                        {isFr ? 'Tables, colonnes typées, contraintes, KPIs & recherche' : 'Tables, typed columns, constraints, KPIs & live search'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 pt-2">
                    <button
                      onClick={handleDownloadDataDictHtml}
                      className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isFr ? 'Télécharger .html' : 'Download .html'}</span>
                    </button>
                    <button
                      onClick={() => copyText(standaloneDataDictHtml, 'dict_html')}
                      className="px-3 py-2 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-semibold"
                    >
                      {copiedKey === 'dict_html' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Card 2: MPD Schematic HTML */}
                <div className="p-5 rounded-xl border border-purple-500/30 bg-purple-950/20 space-y-3">
                  <div className="flex items-center space-x-2.5">
                    <div className="p-2 rounded-lg bg-purple-500/20 text-purple-400">
                      <Network className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-stone-100">
                        {isFr ? 'Modèle Physique de Données (MPD HTML)' : 'Physical Data Model (MPD HTML)'}
                      </h4>
                      <p className="text-[11px] text-stone-400">
                        {isFr ? 'Diagramme relationnel SVG, flèches, cardinalités & zoom' : 'SVG relational diagram, directional arrows, cardinalities & pan/zoom'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 pt-2">
                    <button
                      onClick={handleDownloadMpdHtml}
                      className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isFr ? 'Télécharger MPD .html' : 'Download MPD .html'}</span>
                    </button>
                    <button
                      onClick={() => copyText(standaloneMpdHtml, 'mpd_html')}
                      className="px-3 py-2 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-semibold"
                    >
                      {copiedKey === 'mpd_html' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Code Preview snippet */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-stone-400">
                  <span>{isFr ? 'Aperçu du code source HTML du Dictionnaire :' : 'HTML Source preview (Data Dictionary):'}</span>
                  <span className="font-mono text-[11px] text-stone-500">{((standaloneDataDictHtml || '').length / 1024).toFixed(1)} KB</span>
                </div>
                <textarea
                  readOnly
                  value={(standaloneDataDictHtml || '').slice(0, 4000) + '\n\n/* ... (contenu complet généré prêt au téléchargement) ... */'}
                  className="w-full h-56 p-4 bg-[#080D0C] border border-stone-800 rounded-xl text-xs font-mono text-stone-400 outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className={`px-6 py-3 border-t flex items-center justify-between text-xs font-mono ${
          theme === 'light' ? 'bg-[#FAFCF9] border-[#D4DFD3] text-stone-500' : 'bg-[#101817] border-stone-800 text-stone-400'
        }`}>
          <div className="flex items-center space-x-2">
            <span>Format: <strong>HTML5 Standalone</strong></span>
            <span>&bull;</span>
            <span>Langue: <strong className="text-amber-500">{reportLang.toUpperCase()}</strong></span>
            <span>&bull;</span>
            <span>Types: <strong>PostgreSQL Standard</strong></span>
          </div>

          <div className="flex items-center space-x-3">
            <button
              onClick={handleDownloadDataDictHtml}
              className="text-amber-500 hover:underline flex items-center space-x-1 font-sans font-bold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isFr ? 'Exporter Dictionnaire' : 'Export Dictionary'}</span>
            </button>
            <span>&bull;</span>
            <button
              onClick={handleDownloadMpdHtml}
              className="text-purple-400 hover:underline flex items-center space-x-1 font-sans font-bold"
            >
              <Network className="w-3.5 h-3.5" />
              <span>{isFr ? 'Exporter MPD (ERD)' : 'Export MPD'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
