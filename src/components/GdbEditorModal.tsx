/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Database,
  Table2,
  Columns,
  FileText,
  Plus,
  Trash2,
  Copy,
  Download,
  Save,
  Search,
  Replace,
  Check,
  Filter,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  CheckSquare,
  Calculator,
  MapPin,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { SpatialDataset, AttributeField, DefinedRelationship, SupportedFormat } from '../types/gis';
import { computeGeoJSONBounds, validateDatasetGeometries, detectGeometryType } from '../core/geometryValidation';
import { extractSchemaFields } from '../core/formatParsers';
import { exportDatasetsToFileGdbZip } from '../core/fileGdbEngine';
import { getCRSByCode } from '../core/crsDefinitions';
import {
  detectXYColumnsFromDataset,
  syncSingleFeatureGeometryFromXY,
  syncFeaturesGeometryFromXY,
  countXYGeometryMismatches,
  isBoundsOutOfGeographicRange,
} from '../core/coordinateSync';
import {
  TableQueryConfig,
  FilterOperator,
  createDefaultTableQueryConfig,
  queryAndSortFeatureIndices,
  EXPORT_FORMAT_OPTIONS,
  exportFeatureSubset,
} from '../core/tableQueryEngine';
import { useI18n } from '../core/i18n';
import { useTheme } from '../core/theme';

const getCellText = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value);

const matchesFindValue = (cellValue: unknown, findValue: string): boolean => {
  const cellText = getCellText(cellValue);
  return findValue === ''
    ? cellText === ''
    : cellText.toLowerCase().includes(findValue.toLowerCase());
};

interface GdbEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  dataset: SpatialDataset | null;
  allDatasets: SpatialDataset[];
  relationships?: DefinedRelationship[];
  onSaveDataset: (updated: SpatialDataset) => void;
  initialFocusedRowIndex?: number | null;
}

export const GdbEditorModal: React.FC<GdbEditorModalProps> = ({
  isOpen,
  onClose,
  dataset,
  allDatasets,
  relationships = [],
  onSaveDataset,
  initialFocusedRowIndex = null,
}) => {
  const { lang } = useI18n();
  const { theme } = useTheme();
  const isFr = lang === 'fr';

  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(null);
  const [editorTab, setEditorTab] = useState<'grid' | 'schema' | 'metadata'>('grid');

  // Local working draft of selected dataset
  const [draftName, setDraftName] = useState('');
  const [draftSchema, setDraftSchema] = useState('public');
  const [draftComment, setDraftComment] = useState('');
  const [draftPk, setDraftPk] = useState('OBJECTID');
  const [draftFields, setDraftFields] = useState<AttributeField[]>([]);
  const [draftFeatures, setDraftFeatures] = useState<any[]>([]);

  // Data Grid UI states: strong search, multi-rule filter, sort & row selection
  const [queryConfig, setQueryConfig] = useState<TableQueryConfig>(() => createDefaultTableQueryConfig());
  const [showQueryBuilder, setShowQueryBuilder] = useState(false);
  const [selectedRowIndices, setSelectedRowIndices] = useState<Set<number>>(new Set());
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 25;

  // Bulk find & replace + bulk update on selected/filtered/all rows
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [replaceColumn, setReplaceColumn] = useState('');
  const [findValue, setFindValue] = useState('');
  const [replaceWith, setReplaceWith] = useState('');
  const [editScope, setEditScope] = useState<'selected' | 'filtered' | 'all'>('filtered');
  const [bulkActionMode, setBulkActionMode] = useState<'replace' | 'set_value' | 'prefix_suffix' | 'case' | 'math'>('replace');
  const [bulkPrefix, setBulkPrefix] = useState('');
  const [bulkSuffix, setBulkSuffix] = useState('');
  const [bulkCaseMode, setBulkCaseMode] = useState<'upper' | 'lower' | 'title' | 'trim'>('upper');
  const [bulkMathOp, setBulkMathOp] = useState<'add' | 'sub' | 'mul' | 'div' | 'round'>('add');
  const [bulkMathOperand, setBulkMathOperand] = useState('1');
  const [replaceResult, setReplaceResult] = useState('');

  // Export subset states
  const [exportFormat, setExportFormat] = useState<SupportedFormat>('geojson');
  const [exportScope, setExportScope] = useState<'selected' | 'filtered' | 'all'>('filtered');
  const [isExportingSubset, setIsExportingSubset] = useState(false);

  // Schema add column
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<'string' | 'number' | 'boolean' | 'date'>('string');
  const [newColDefault, setNewColDefault] = useState('');
  const [newColAutoIncrement, setNewColAutoIncrement] = useState(false);

  const [isExportingGdb, setIsExportingGdb] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // X/Y column <-> Map geometry synchronization & safe CRS override
  const [coordXCol, setCoordXCol] = useState('');
  const [coordYCol, setCoordYCol] = useState('');
  const [autoSyncXY, setAutoSyncXY] = useState(true);
  const [draftCRSCode, setDraftCRSCode] = useState<string>('');
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && dataset) {
      setActiveDatasetId(dataset.id);
    }
  }, [isOpen, dataset]);

  const currentSource = useMemo(() => {
    if (!activeDatasetId) return dataset;
    return allDatasets.find((d) => d.id === activeDatasetId) || dataset;
  }, [activeDatasetId, allDatasets, dataset]);

  useEffect(() => {
    if (!currentSource) return;
    setDraftName(currentSource.name || '');
    setDraftSchema(currentSource.schemaName || 'public');
    setDraftComment(currentSource.tableComment || '');
    setDraftPk(
      currentSource.primaryKeyColumn ||
        currentSource.fields[0]?.name ||
        'OBJECTID'
    );
    setDraftFields(currentSource.fields.map((f) => ({ ...f })));
    setDraftFeatures(
      (currentSource.geojson?.features || []).map((f: any) => ({
        ...f,
        properties: { ...(f.properties || {}) },
        geometry: f.geometry ? JSON.parse(JSON.stringify(f.geometry)) : null,
      }))
    );
    setReplaceColumn(currentSource.fields[0]?.name || '');
    setReplaceResult('');
    setNewColAutoIncrement(false);
    setPage(0);
    setQueryConfig(createDefaultTableQueryConfig());
    setSelectedRowIndices(new Set());
    setShowSelectedOnly(false);
    setSavedNotice(null);
    setSyncNotice(null);
    const detectedXY = detectXYColumnsFromDataset(
      currentSource.fields,
      currentSource.geojson?.features || [],
    );
    setCoordXCol(detectedXY?.xCol || '');
    setCoordYCol(detectedXY?.yCol || '');
    const canAutoSync =
      Boolean(detectedXY) &&
      (currentSource.isNonSpatial ||
        currentSource.geometryType === 'Point' ||
        currentSource.geometryType === 'Unknown');
    setAutoSyncXY(canAutoSync);
    setDraftCRSCode(currentSource.detectedCRS?.code || '');
    if (currentSource.isNonSpatial) {
      setExportFormat('csv');
    }
    if (
      initialFocusedRowIndex !== null &&
      initialFocusedRowIndex !== undefined &&
      initialFocusedRowIndex >= 0 &&
      initialFocusedRowIndex < (currentSource.geojson?.features?.length || 0)
    ) {
      setEditorTab('grid');
      setFocusedRowIndex(initialFocusedRowIndex);
      setSelectedRowIndices(new Set([initialFocusedRowIndex]));
      setPage(Math.floor(initialFocusedRowIndex / pageSize));
    } else {
      setFocusedRowIndex(null);
    }
  }, [currentSource, initialFocusedRowIndex]);

  // Smoothly scroll focused row into view when opened from the map
  useEffect(() => {
    if (!isOpen || focusedRowIndex === null || editorTab !== 'grid') return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`gdb-editor-row-${focusedRowIndex}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [isOpen, focusedRowIndex, editorTab, page]);

  // Automatically default editScope and exportScope to 'selected' whenever rows are checked
  useEffect(() => {
    if (selectedRowIndices.size > 0) {
      setEditScope('selected');
      setExportScope('selected');
    } else {
      setEditScope('filtered');
      setExportScope('filtered');
    }
  }, [selectedRowIndices.size]);

  const filteredRowIndices = useMemo(() => {
    const indices = queryAndSortFeatureIndices(draftFeatures, draftFields, queryConfig);
    if (showSelectedOnly) {
      return indices.filter((idx) => selectedRowIndices.has(idx));
    }
    return indices;
  }, [draftFeatures, draftFields, queryConfig, showSelectedOnly, selectedRowIndices]);

  // Indices targeted by bulk edit operations
  const targetEditRowIndices = useMemo(() => {
    if (editScope === 'selected') {
      return Array.from(selectedRowIndices).filter((idx) => idx >= 0 && idx < draftFeatures.length);
    }
    if (editScope === 'filtered') {
      return filteredRowIndices;
    }
    return draftFeatures.map((_, idx) => idx);
  }, [editScope, selectedRowIndices, filteredRowIndices, draftFeatures]);

  const matchingReplaceCells = useMemo(() => {
    if (!replaceColumn) return 0;
    return targetEditRowIndices.reduce(
      (count, rowIdx) =>
        matchesFindValue(draftFeatures[rowIdx]?.properties?.[replaceColumn], findValue)
          ? count + 1
          : count,
      0
    );
  }, [draftFeatures, findValue, replaceColumn, targetEditRowIndices]);

  const activeCRSInfo = useMemo(
    () => (draftCRSCode ? getCRSByCode(draftCRSCode) : null) || currentSource?.detectedCRS || null,
    [draftCRSCode, currentSource],
  );

  const xyMismatchCount = useMemo(() => {
    if (!coordXCol || !coordYCol || draftFeatures.length === 0) return 0;
    return countXYGeometryMismatches(draftFeatures, coordXCol, coordYCol);
  }, [draftFeatures, coordXCol, coordYCol]);

  const draftBounds = useMemo(() => {
    if (!currentSource || draftFeatures.length === 0) return null;
    if (currentSource.isNonSpatial && xyMismatchCount === 0) return null;
    return computeGeoJSONBounds({ type: 'FeatureCollection', features: draftFeatures });
  }, [draftFeatures, currentSource, xyMismatchCount]);

  const hasGeographicCRSMismatch = useMemo(() => {
    if (!activeCRSInfo?.isGeographic || !draftBounds) return false;
    return isBoundsOutOfGeographicRange(draftBounds);
  }, [activeCRSInfo, draftBounds]);

  if (!isOpen || !currentSource) return null;

  const totalPages = Math.max(1, Math.ceil(filteredRowIndices.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const visibleIndices = filteredRowIndices.slice(
    safePage * pageSize,
    safePage * pageSize + pageSize
  );

  const toggleRowSelection = (rowIdx: number) => {
    setSelectedRowIndices((prev) => {
      const next = new Set(prev);
      if (next.has(rowIdx)) next.delete(rowIdx);
      else next.add(rowIdx);
      return next;
    });
  };

  const selectAllFilteredRows = () => {
    setSelectedRowIndices((prev) => {
      const next = new Set(prev);
      filteredRowIndices.forEach((idx) => next.add(idx));
      return next;
    });
  };

  const invertFilteredSelection = () => {
    setSelectedRowIndices((prev) => {
      const next = new Set(prev);
      for (const idx of filteredRowIndices) {
        if (next.has(idx)) next.delete(idx);
        else next.add(idx);
      }
      return next;
    });
  };

  const clearRowSelection = () => {
    setSelectedRowIndices(new Set());
    setShowSelectedOnly(false);
  };

  const toggleSortField = (fieldName: string) => {
    setQueryConfig((prev) => {
      if (prev.sortField !== fieldName) {
        return { ...prev, sortField: fieldName, sortDirection: 'asc' };
      }
      if (prev.sortDirection === 'asc') {
        return { ...prev, sortField: fieldName, sortDirection: 'desc' };
      }
      return { ...prev, sortField: null, sortDirection: 'asc' };
    });
  };

  const addFilterRule = () => {
    const defaultField = draftFields[0]?.name || '__any__';
    setQueryConfig((prev) => ({
      ...prev,
      rules: [
        ...prev.rules,
        {
          id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          field: defaultField,
          operator: 'contains',
          value: '',
        },
      ],
    }));
    setShowQueryBuilder(true);
  };

  const updateFilterRule = (
    id: string,
    patch: Partial<{ field: string; operator: FilterOperator; value: string }>
  ) => {
    setQueryConfig((prev) => ({
      ...prev,
      rules: prev.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
    setPage(0);
  };

  const removeFilterRule = (id: string) => {
    setQueryConfig((prev) => ({
      ...prev,
      rules: prev.rules.filter((r) => r.id !== id),
    }));
    setPage(0);
  };

  const buildUpdatedDataset = (): SpatialDataset => {
    let workingFeatures = draftFeatures;
    let syncedOnSave = 0;

    if (autoSyncXY && coordXCol && coordYCol) {
      const syncResult = syncFeaturesGeometryFromXY(draftFeatures, coordXCol, coordYCol);
      workingFeatures = syncResult.features;
      syncedOnSave = syncResult.updatedCount;
    }

    const geojson = {
      type: 'FeatureCollection',
      features: workingFeatures,
    };
    const nextGeomType = detectGeometryType(geojson);
    const hasValidGeometry = nextGeomType !== 'Unknown';
    const nextIsNonSpatial = hasValidGeometry ? false : currentSource.isNonSpatial;

    const assignedCRS = (draftCRSCode ? getCRSByCode(draftCRSCode) : null) || currentSource.detectedCRS;
    const crsChanged = Boolean(
      assignedCRS && assignedCRS.code !== currentSource.detectedCRS?.code
    );
    const crsCode = assignedCRS?.code || 'EPSG:4326';
    const bounds = nextIsNonSpatial
      ? ([0, 0, 0, 0] as [number, number, number, number])
      : computeGeoJSONBounds(geojson);
    const derivedFields = extractSchemaFields(geojson);
    // Merge user-declared schema fields with any new/empty fields so empty columns aren't dropped
    const mergedFields: AttributeField[] = draftFields.map((df) => {
      const found = derivedFields.find((f) => f.name === df.name);
      return found ? { ...found, type: df.type } : df;
    });
    const validationIssues = nextIsNonSpatial
      ? []
      : validateDatasetGeometries(geojson, crsCode);

    if (syncedOnSave > 0) {
      setDraftFeatures(workingFeatures);
    }

    return {
      ...currentSource,
      name: draftName.trim() || currentSource.name,
      schemaName: draftSchema.trim() || 'public',
      tableComment: draftComment.trim() || undefined,
      primaryKeyColumn: draftPk.trim() || undefined,
      featureCount: workingFeatures.length,
      fields: mergedFields,
      bounds,
      geojson,
      isNonSpatial: nextIsNonSpatial,
      geometryType: hasValidGeometry ? nextGeomType : currentSource.geometryType,
      detectedCRS: assignedCRS || null,
      crsStatus: crsChanged ? 'verified' : currentSource.crsStatus,
      validationIssues,
      status: validationIssues.some((i) => i.severity === 'error')
        ? 'invalid'
        : validationIssues.length > 0
        ? 'warning'
        : 'ready',
    };
  };

  const handleSyncAllXYToGeometry = () => {
    if (!coordXCol || !coordYCol) return;
    const syncResult = syncFeaturesGeometryFromXY(draftFeatures, coordXCol, coordYCol);
    setDraftFeatures(syncResult.features);
    setSyncNotice(
      syncResult.updatedCount > 0
        ? isFr
          ? `${syncResult.updatedCount.toLocaleString()} point(s) repositionné(s) depuis ${coordXCol} / ${coordYCol}. Cliquez sur « Appliquer à l’Atelier » pour mettre à jour la carte.`
          : `Repositioned ${syncResult.updatedCount.toLocaleString()} point(s) from ${coordXCol} / ${coordYCol}. Click "Save to Workspace" to update the map.`
        : isFr
        ? `Toutes les géométries correspondent déjà à ${coordXCol} / ${coordYCol}.`
        : `All Point geometries already match ${coordXCol} / ${coordYCol}.`
    );
  };

  const handleSave = () => {
    const updated = buildUpdatedDataset();
    onSaveDataset(updated);
    const outOfRangeAfterSave =
      Boolean(updated.detectedCRS?.isGeographic) &&
      !updated.isNonSpatial &&
      isBoundsOutOfGeographicRange(updated.bounds);
    setSavedNotice(
      outOfRangeAfterSave
        ? isFr
          ? `Modifications enregistrées pour « ${updated.name} ». Attention : les coordonnées dépassent ±180/±90° pour ${updated.detectedCRS?.code} — assignez un SCR projeté (ex. EPSG:26192).`
          : `Saved "${updated.name}". Note: coordinates exceed ±180/±90° for ${updated.detectedCRS?.code} — assign a projected CRS (e.g., EPSG:26192).`
        : isFr
        ? `Modifications enregistrées et carte synchronisée pour « ${updated.name} ».`
        : `Saved edits and updated map coordinates for "${updated.name}".`
    );
    setTimeout(() => setSavedNotice(null), 5000);
  };

  const handleExportGdbZip = async (scope: 'current' | 'all_gdb') => {
    setIsExportingGdb(true);
    try {
      const updatedCurrent = buildUpdatedDataset();
      onSaveDataset(updatedCurrent);

      const targetLayers =
        scope === 'all_gdb'
          ? allDatasets.map((d) => (d.id === updatedCurrent.id ? updatedCurrent : d))
          : [updatedCurrent];

      const archiveBase =
        updatedCurrent.gdbSourceName?.replace(/\.gdb$/i, '') ||
        updatedCurrent.name ||
        'edited_geodatabase';

      const blob = await exportDatasetsToFileGdbZip(targetLayers, archiveBase, relationships);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${archiveBase}_edited.gdb.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setIsExportingGdb(false);
    }
  };

  const updateCell = (rowIdx: number, fieldName: string, rawVal: string, type: AttributeField['type']) => {
    setDraftFeatures((prev) => {
      const next = [...prev];
      const baseFeat = { ...next[rowIdx], properties: { ...(next[rowIdx].properties || {}) } };
      if (rawVal === '') {
        baseFeat.properties[fieldName] = null;
      } else if (type === 'number') {
        const parsed = Number(rawVal);
        baseFeat.properties[fieldName] = Number.isFinite(parsed) ? parsed : rawVal;
      } else if (type === 'boolean') {
        baseFeat.properties[fieldName] = rawVal.toLowerCase() === 'true' || rawVal === '1';
      } else {
        baseFeat.properties[fieldName] = rawVal;
      }

      if (
        autoSyncXY &&
        coordXCol &&
        coordYCol &&
        (fieldName === coordXCol || fieldName === coordYCol)
      ) {
        next[rowIdx] = syncSingleFeatureGeometryFromXY(baseFeat, coordXCol, coordYCol).feature;
      } else {
        next[rowIdx] = baseFeat;
      }
      return next;
    });
  };

  const handleAddRow = () => {
    const emptyProps: Record<string, any> = {};
    for (const f of draftFields) {
      if (f.name === draftPk) {
        emptyProps[f.name] = draftFeatures.length + 1;
      } else {
        emptyProps[f.name] = null;
      }
    }
    const templateGeom =
      !currentSource.isNonSpatial && draftFeatures[0]?.geometry
        ? JSON.parse(JSON.stringify(draftFeatures[0].geometry))
        : null;
    setDraftFeatures((prev) => [
      ...prev,
      { type: 'Feature', properties: emptyProps, geometry: templateGeom },
    ]);
  };

  const handleCloneRow = (rowIdx: number) => {
    const src = draftFeatures[rowIdx];
    if (!src) return;
    const clonedProps = { ...(src.properties || {}) };
    if (draftPk && clonedProps[draftPk] !== undefined && typeof clonedProps[draftPk] === 'number') {
      clonedProps[draftPk] = draftFeatures.length + 1;
    }
    setDraftFeatures((prev) => [
      ...prev.slice(0, rowIdx + 1),
      {
        type: 'Feature',
        properties: clonedProps,
        geometry: src.geometry ? JSON.parse(JSON.stringify(src.geometry)) : null,
      },
      ...prev.slice(rowIdx + 1),
    ]);
  };

  const handleDeleteRow = (rowIdx: number) => {
    setDraftFeatures((prev) => prev.filter((_, idx) => idx !== rowIdx));
    setSelectedRowIndices((prev) => {
      const next = new Set<number>();
      prev.forEach((idx) => {
        if (idx < rowIdx) next.add(idx);
        else if (idx > rowIdx) next.add(idx - 1);
      });
      return next;
    });
  };

  const handleDeleteSelectedRows = () => {
    if (selectedRowIndices.size === 0) return;
    setDraftFeatures((prev) => prev.filter((_, idx) => !selectedRowIndices.has(idx)));
    setSelectedRowIndices(new Set());
    setShowSelectedOnly(false);
    setPage(0);
  };

  const handleExportEditorSubset = async () => {
    setIsExportingSubset(true);
    try {
      const updated = buildUpdatedDataset();
      onSaveDataset(updated);
      let targetIndices: number[];
      let suffix = 'all';
      if (exportScope === 'selected' && selectedRowIndices.size > 0) {
        targetIndices = filteredRowIndices.filter((idx) => selectedRowIndices.has(idx));
        if (targetIndices.length === 0) targetIndices = Array.from(selectedRowIndices);
        suffix = `selected_${targetIndices.length}`;
      } else if (exportScope === 'filtered') {
        targetIndices = filteredRowIndices;
        suffix = `filtered_${targetIndices.length}`;
      } else {
        targetIndices = draftFeatures.map((_, idx) => idx);
        suffix = `all_${targetIndices.length}`;
      }
      const currentFeatures = updated.geojson.features;
      const subsetFeatures = targetIndices.map((idx) => currentFeatures[idx]).filter(Boolean);
      await exportFeatureSubset(updated, subsetFeatures, exportFormat, suffix);
    } finally {
      setIsExportingSubset(false);
    }
  };

  const coerceFieldValue = (rawText: string, type: AttributeField['type']): unknown => {
    if (rawText === '') return null;
    if (type === 'number') {
      const parsed = Number(rawText);
      return Number.isFinite(parsed) ? parsed : rawText;
    }
    if (type === 'boolean') {
      return rawText.toLowerCase() === 'true' || rawText === '1';
    }
    return rawText;
  };

  const handleBulkReplace = () => {
    const field = draftFields.find((item) => item.name === replaceColumn);
    if (!field) {
      setReplaceResult(isFr ? 'Sélectionnez une colonne cible.' : 'Select a target column.');
      return;
    }

    const targetSet = new Set(targetEditRowIndices);
    if (targetSet.size === 0) {
      setReplaceResult(
        isFr
          ? 'Aucune ligne dans le périmètre sélectionné.'
          : 'No rows in the current target scope.'
      );
      return;
    }

    const escapedFindValue = findValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const findPattern = findValue === '' ? null : new RegExp(escapedFindValue, 'gi');
    let matchedCells = 0;
    let changedCells = 0;

    const isCoordEdit =
      autoSyncXY &&
      Boolean(coordXCol) &&
      Boolean(coordYCol) &&
      (replaceColumn === coordXCol || replaceColumn === coordYCol);
    let movedGeoms = 0;

    const updatedFeatures = draftFeatures.map((feature, rowIdx) => {
      if (!targetSet.has(rowIdx)) return feature;

      const currentValue = feature?.properties?.[replaceColumn];
      const currentText = getCellText(currentValue);
      let nextValue: unknown = currentValue;

      if (bulkActionMode === 'replace') {
        if (!matchesFindValue(currentValue, findValue)) return feature;
        matchedCells++;
        const replacedText = findPattern
          ? currentText.replace(findPattern, () => replaceWith)
          : replaceWith;
        nextValue = coerceFieldValue(replacedText, field.type);
      } else if (bulkActionMode === 'set_value') {
        matchedCells++;
        nextValue = coerceFieldValue(replaceWith, field.type);
      } else if (bulkActionMode === 'prefix_suffix') {
        matchedCells++;
        const combined = `${bulkPrefix}${currentText}${bulkSuffix}`;
        nextValue = coerceFieldValue(combined, field.type);
      } else if (bulkActionMode === 'case') {
        matchedCells++;
        let transformed = currentText;
        if (bulkCaseMode === 'upper') transformed = currentText.toUpperCase();
        else if (bulkCaseMode === 'lower') transformed = currentText.toLowerCase();
        else if (bulkCaseMode === 'trim') transformed = currentText.trim().replace(/\s+/g, ' ');
        else if (bulkCaseMode === 'title') {
          transformed = currentText
            .toLowerCase()
            .replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
        }
        nextValue = coerceFieldValue(transformed, field.type);
      } else if (bulkActionMode === 'math') {
        const numVal = Number(currentValue);
        const operand = Number(bulkMathOperand);
        if (!Number.isFinite(numVal) || !Number.isFinite(operand)) return feature;
        matchedCells++;
        if (bulkMathOp === 'add') nextValue = numVal + operand;
        else if (bulkMathOp === 'sub') nextValue = numVal - operand;
        else if (bulkMathOp === 'mul') nextValue = numVal * operand;
        else if (bulkMathOp === 'div') nextValue = operand !== 0 ? numVal / operand : numVal;
        else if (bulkMathOp === 'round') {
          const factor = Math.pow(10, Math.max(0, Math.min(10, Math.round(operand))));
          nextValue = Math.round(numVal * factor) / factor;
        }
      }

      if (Object.is(currentValue, nextValue)) return feature;
      changedCells++;
      const updatedFeature = {
        ...feature,
        properties: { ...(feature.properties || {}), [replaceColumn]: nextValue },
      };
      if (isCoordEdit) {
        const synced = syncSingleFeatureGeometryFromXY(updatedFeature, coordXCol, coordYCol);
        if (synced.updated) movedGeoms++;
        return synced.feature;
      }
      return updatedFeature;
    });

    if (changedCells > 0) setDraftFeatures(updatedFeatures);
    const scopeLabel =
      editScope === 'selected'
        ? isFr
          ? 'lignes sélectionnées'
          : 'selected rows'
        : editScope === 'filtered'
        ? isFr
          ? 'lignes filtrées'
          : 'filtered rows'
        : isFr
        ? 'toutes les lignes'
        : 'all rows';

    const geomNote =
      movedGeoms > 0
        ? isFr
          ? ` • ${movedGeoms.toLocaleString()} point(s) repositionné(s)`
          : ` • ${movedGeoms.toLocaleString()} map point(s) repositioned`
        : '';

    setReplaceResult(
      changedCells > 0
        ? isFr
          ? `${changedCells} cellule(s) modifiée(s) sur ${targetSet.size} (${scopeLabel})${geomNote}.`
          : `Updated ${changedCells} cell${changedCells === 1 ? '' : 's'} across ${targetSet.size} (${scopeLabel})${geomNote}.`
        : matchedCells > 0
        ? isFr
          ? 'Correspondances trouvées, mais aucune valeur n’a changé.'
          : 'Matches found, but no values changed.'
        : isFr
        ? 'Aucune correspondance trouvée dans ce périmètre.'
        : 'No matches found in this scope.'
    );
  };

  const handleAddColumn = () => {
    const clean = newColName.trim().replace(/\s+/g, '_');
    if (!clean) return;
    if (draftFields.some((f) => f.name.toLowerCase() === clean.toLowerCase())) return;
    let typedDefault: any = newColDefault === '' ? null : newColDefault;
    if (newColDefault !== '' && newColType === 'number') {
      const n = Number(newColDefault);
      if (Number.isFinite(n)) typedDefault = n;
    } else if (newColDefault !== '' && newColType === 'boolean') {
      typedDefault = newColDefault.toLowerCase() === 'true' || newColDefault === '1';
    }
    const sampleValue = newColAutoIncrement ? (draftFeatures.length > 0 ? 1 : null) : typedDefault;
    setDraftFields((prev) => [
      ...prev,
      { name: clean, type: newColType, sampleValues: sampleValue !== null ? [sampleValue] : [] },
    ]);
    setDraftFeatures((prev) =>
      prev.map((f, index) => ({
        ...f,
        properties: {
          ...(f.properties || {}),
          [clean]: newColAutoIncrement ? index + 1 : typedDefault,
        },
      }))
    );
    setNewColName('');
    setNewColDefault('');
    setNewColAutoIncrement(false);
  };

  const handleRenameColumn = (oldName: string, nextNameRaw: string) => {
    const nextName = nextNameRaw.trim();
    if (!nextName || nextName === oldName) return;
    if (draftFields.some((f) => f.name === nextName)) return;
    setDraftFields((prev) =>
      prev.map((f) => (f.name === oldName ? { ...f, name: nextName } : f))
    );
    setDraftFeatures((prev) =>
      prev.map((f) => {
        const props = { ...(f.properties || {}) };
        props[nextName] = props[oldName];
        delete props[oldName];
        return { ...f, properties: props };
      })
    );
    if (draftPk === oldName) setDraftPk(nextName);
    if (coordXCol === oldName) setCoordXCol(nextName);
    if (coordYCol === oldName) setCoordYCol(nextName);
  };

  const handleChangeColumnType = (colName: string, nextType: AttributeField['type']) => {
    setDraftFields((prev) =>
      prev.map((f) => (f.name === colName ? { ...f, type: nextType } : f))
    );
  };

  const handleDeleteColumn = (colName: string) => {
    setDraftFields((prev) => prev.filter((f) => f.name !== colName));
    setDraftFeatures((prev) =>
      prev.map((f) => {
        const props = { ...(f.properties || {}) };
        delete props[colName];
        return { ...f, properties: props };
      })
    );
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md animate-in fade-in-0 duration-150">
      <div className={`relative flex flex-col w-full max-w-6xl max-h-[94vh] rounded-2xl border shadow-2xl overflow-hidden ${
        theme === 'light'
          ? 'bg-[#F7FAF5] border-[#D4DFD3] text-stone-900'
          : 'bg-[#0D1413] border-stone-800 text-stone-100'
      }`}>
        {/* Top Bar */}
        <div className={`px-6 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${
          theme === 'light' ? 'bg-white border-[#D4DFD3]' : 'bg-[#101917] border-stone-800'
        }`}>
          <div className="flex items-center space-x-3">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/30">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-sm font-display font-bold">
                  {isFr ? 'Éditeur FileGDB (.gdb) & Table' : 'FileGDB (.gdb) & Table Editor'}
                </h2>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30 uppercase">
                  {currentSource.format.toUpperCase()}
                </span>
              </div>
              <p className="text-[11px] font-mono text-stone-400 mt-0.5">
                {draftFeatures.length.toLocaleString()} {isFr ? 'lignes' : 'rows'} &bull; {draftFields.length} {isFr ? 'colonnes' : 'columns'} &bull; {activeCRSInfo?.code || 'Tabular'}
              </p>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            {allDatasets.length > 1 && (
              <select
                value={currentSource.id}
                onChange={(e) => setActiveDatasetId(e.target.value)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-mono border focus:outline-none cursor-pointer ${
                  theme === 'light'
                    ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900'
                    : 'bg-stone-900 border-stone-700 text-stone-200'
                }`}
              >
                {allDatasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.featureCount})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleSave}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-stone-950 text-xs font-bold transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isFr ? 'Appliquer à l’Atelier' : 'Save to Workspace'}</span>
            </button>

            <button
              type="button"
              disabled={isExportingGdb}
              onClick={() => handleExportGdbZip(allDatasets.length > 1 ? 'all_gdb' : 'current')}
              title={allDatasets.length > 1
                ? (isFr ? 'Exporter toutes les couches de l’espace de travail en une archive .gdb.zip' : 'Export all workspace layers into one .gdb.zip archive')
                : (isFr ? 'Exporter cette couche en archive .gdb.zip' : 'Export this layer as a .gdb.zip archive')}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {isExportingGdb
                  ? (isFr ? 'Export .gdb...' : 'Packing...')
                  : allDatasets.length > 1
                    ? (isFr ? 'Tout exporter (.gdb.zip)' : 'Export all layers (.gdb.zip)')
                    : (isFr ? 'Exporter la couche (.gdb.zip)' : 'Export this layer (.gdb.zip)')}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-100 hover:bg-stone-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-[10px] leading-relaxed text-stone-500">
            {isFr
              ? 'GeoPackage (.gpkg) conserve les géométries dans un fichier. File Geodatabase est téléchargée comme archive ZIP (.gdb.zip). CSV et Excel exportent uniquement les attributs.'
              : 'GeoPackage (.gpkg) keeps feature geometry in one database file. File Geodatabase downloads as a ZIP archive (.gdb.zip). CSV and Excel contain attributes only.'}
          </p>
        </div>

        {/* Saved notice */}
        {savedNotice && (
          <div className="px-6 py-2 bg-emerald-950/60 border-b border-emerald-700/40 text-emerald-300 text-xs font-semibold flex items-center space-x-2">
            <Check className="w-4 h-4" />
            <span>{savedNotice}</span>
          </div>
        )}

        {/* Sub-Tabs */}
        <div className={`px-6 py-2 border-b flex items-center space-x-2 text-xs font-semibold ${
          theme === 'light' ? 'bg-[#EBF3E8] border-[#D4DFD3]' : 'bg-[#101817] border-stone-800'
        }`}>
          <button
            type="button"
            onClick={() => setEditorTab('grid')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              editorTab === 'grid'
                ? 'bg-amber-600 text-stone-950 font-bold'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            <span>{isFr ? 'Données & Attributs' : 'Data & Attributes'}</span>
          </button>

          <button
            type="button"
            onClick={() => setEditorTab('schema')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              editorTab === 'schema'
                ? 'bg-amber-600 text-stone-950 font-bold'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Columns className="w-3.5 h-3.5" />
            <span>{isFr ? `Colonnes (${draftFields.length})` : `Columns (${draftFields.length})`}</span>
          </button>

          <button
            type="button"
            onClick={() => setEditorTab('metadata')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              editorTab === 'metadata'
                ? 'bg-amber-600 text-stone-950 font-bold'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{isFr ? 'Métadonnées & Commentaire (Service)' : 'Metadata & Comment (Service)'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {editorTab === 'grid' && (
            <>
              {/* Top Search, Filter, Selection & Export Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  {/* Search Column Selector */}
                  <select
                    value={queryConfig.searchColumn}
                    onChange={(e) => {
                      setQueryConfig((prev) => ({ ...prev, searchColumn: e.target.value }));
                      setPage(0);
                    }}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-mono border focus:outline-none ${
                      theme === 'light'
                        ? 'bg-white border-[#C2D2C2] text-stone-900'
                        : 'bg-stone-900 border-stone-800 text-stone-200'
                    }`}
                  >
                    <option value="__all__">{isFr ? 'Toutes les colonnes' : 'All columns'}</option>
                    {draftFields.map((f) => (
                      <option key={f.name} value={f.name}>{f.name}</option>
                    ))}
                  </select>

                  {/* Search Input */}
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={queryConfig.globalSearch}
                      onChange={(e) => {
                        setQueryConfig((prev) => ({ ...prev, globalSearch: e.target.value }));
                        setPage(0);
                      }}
                      placeholder={isFr ? 'Rechercher dans les lignes...' : 'Search rows...'}
                      className={`w-full rounded-lg pl-8 pr-3 py-1.5 text-xs border focus:outline-none focus:border-amber-500 ${
                        theme === 'light'
                          ? 'bg-white border-[#C2D2C2] text-stone-900'
                          : 'bg-stone-900 border-stone-800 text-stone-100'
                      }`}
                    />
                  </div>

                  {/* Fuzzy Toggle */}
                  <button
                    type="button"
                    onClick={() => {
                      setQueryConfig((prev) => ({ ...prev, fuzzySearch: !prev.fuzzySearch }));
                      setPage(0);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
                      queryConfig.fuzzySearch
                        ? 'bg-amber-500/20 border-amber-500 text-amber-400 font-bold'
                        : 'bg-stone-900 border-stone-700 text-stone-400 hover:text-stone-200'
                    }`}
                    title={isFr ? 'Recherche floue tolérant les fautes de frappe et accents' : 'Fuzzy search tolerating typos & accents'}
                  >
                    ~ {isFr ? 'Flou' : 'Fuzzy'}
                  </button>

                  {/* Multi-Rule Query Builder Toggle */}
                  <button
                    type="button"
                    onClick={() => setShowQueryBuilder((v) => !v)}
                    className={`flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      showQueryBuilder || queryConfig.rules.length > 0
                        ? 'bg-amber-500/20 border-amber-500 text-amber-400 font-bold'
                        : 'bg-stone-900 border-stone-700 text-stone-300 hover:bg-stone-800'
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Filtres avancés' : 'Query Rules'}</span>
                    {queryConfig.rules.length > 0 && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-500 text-stone-950 text-[10px] font-mono font-bold">
                        {queryConfig.rules.length}
                      </span>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFindReplace((v) => !v)}
                    className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      showFindReplace
                        ? 'border-amber-500 bg-amber-500/20 text-amber-300 font-bold'
                        : 'border-stone-700 bg-stone-900 hover:bg-stone-800 text-stone-200'
                    }`}
                  >
                    <Calculator className="w-3.5 h-3.5 text-amber-400" />
                    <span>
                      {isFr ? 'Édition en masse / Remplacer' : 'Bulk Edit / Replace'}
                      {selectedRowIndices.size > 0 ? ` (${selectedRowIndices.size})` : ''}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleAddRow}
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-700 text-amber-300 text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isFr ? 'Ajouter Ligne' : 'Add Row'}</span>
                  </button>
                </div>
              </div>

              {/* X/Y -> Map Geometry Synchronization Bar */}
              {(currentSource.isNonSpatial || currentSource.geometryType === 'Point' || currentSource.geometryType === 'Unknown' || Boolean(coordXCol && coordYCol)) && (
                <div className={`px-3.5 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs font-mono ${
                  theme === 'light'
                    ? 'bg-white border-[#D4DFD3] text-stone-800'
                    : 'bg-[#101917] border-stone-800 text-stone-200'
                }`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-sans font-semibold text-emerald-500">
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{isFr ? 'Synchroniser X/Y → Carte' : 'Sync X/Y → Map'}</span>
                    </span>
                    <select
                      value={coordXCol}
                      onChange={(e) => setCoordXCol(e.target.value)}
                      className={`rounded-md px-2 py-1 text-[11px] border ${
                        theme === 'light'
                          ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900'
                          : 'bg-stone-900 border-stone-700 text-stone-100'
                      }`}
                      title="X / Longitude / Easting column"
                    >
                      <option value="">{isFr ? 'Colonne X…' : 'X column…'}</option>
                      {draftFields.map((f) => (
                        <option key={`xy-x-${f.name}`} value={f.name}>X: {f.name}</option>
                      ))}
                    </select>
                    <select
                      value={coordYCol}
                      onChange={(e) => setCoordYCol(e.target.value)}
                      className={`rounded-md px-2 py-1 text-[11px] border ${
                        theme === 'light'
                          ? 'bg-[#F7FAF5] border-[#C2D2C2] text-stone-900'
                          : 'bg-stone-900 border-stone-700 text-stone-100'
                      }`}
                      title="Y / Latitude / Northing column"
                    >
                      <option value="">{isFr ? 'Colonne Y…' : 'Y column…'}</option>
                      {draftFields.map((f) => (
                        <option key={`xy-y-${f.name}`} value={f.name}>Y: {f.name}</option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-sans cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoSyncXY}
                        onChange={(e) => setAutoSyncXY(e.target.checked)}
                        className="accent-emerald-500 rounded"
                      />
                      <span>{isFr ? 'Auto sur édition' : 'Auto on edit'}</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {xyMismatchCount > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-500 text-[10px] font-semibold">
                        {xyMismatchCount.toLocaleString()} {isFr ? 'non synchronisé(s)' : 'out of sync'}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={!coordXCol || !coordYCol}
                      onClick={handleSyncAllXYToGeometry}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-600/50 bg-emerald-600/15 hover:bg-emerald-600/25 disabled:opacity-40 text-emerald-500 text-[11px] font-sans font-semibold cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{isFr ? 'Repositionner' : 'Apply to Map'}</span>
                    </button>
                  </div>
                </div>
              )}

              {syncNotice && (
                <div className="px-3.5 py-2 rounded-xl border border-emerald-600/40 bg-emerald-950/30 text-emerald-300 text-xs flex items-center justify-between gap-2">
                  <span>{syncNotice}</span>
                  <button
                    type="button"
                    onClick={() => setSyncNotice(null)}
                    className="text-emerald-400 hover:text-emerald-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Geographic CRS Mismatch Warning & Safe Assign Override */}
              {hasGeographicCRSMismatch && (
                <div className="px-3.5 py-2.5 rounded-xl border border-amber-500/50 bg-amber-500/10 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <div className={theme === 'light' ? 'text-stone-800' : 'text-amber-100'}>
                      <span className="font-semibold">
                        {isFr
                          ? `Les coordonnées dépassent ±180°/±90° pour ${activeCRSInfo?.code}.`
                          : `Coordinates exceed ±180°/±90° for ${activeCRSInfo?.code}.`}
                      </span>{' '}
                      <span className="opacity-85">
                        {isFr
                          ? 'Assignez le vrai SCR projeté (sans reprojection) pour éviter les erreurs non finies :'
                          : 'Assign the true projected CRS (without reprojecting) to prevent non-finite transform errors:'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { code: 'EPSG:26192', label: 'EPSG:26192 (Sud Maroc)' },
                      { code: 'EPSG:26191', label: 'EPSG:26191 (Nord Maroc)' },
                      { code: 'EPSG:32629', label: 'EPSG:32629 (UTM 29N)' },
                    ].map((opt) => (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => setDraftCRSCode(opt.code)}
                        className="px-2 py-1 rounded-md border border-amber-500/60 bg-amber-500/20 hover:bg-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-mono font-semibold cursor-pointer"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Selection Bar & Multi-Format Export */}
              <div className={`px-3.5 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs font-mono ${
                theme === 'light' ? 'bg-[#EBF3E8] border-[#D4DFD3] text-stone-700' : 'bg-[#101917] border-stone-800 text-stone-300'
              }`}>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedRowIndices.size > 0 && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/40 font-bold flex items-center gap-1">
                      <CheckSquare className="w-3.5 h-3.5" />
                      <span>
                        {selectedRowIndices.size} {isFr ? 'ligne(s) sélectionnée(s)' : 'row(s) selected'}
                      </span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={selectAllFilteredRows}
                    className="px-2 py-0.5 rounded border border-stone-700 hover:border-amber-500/60 hover:text-amber-300 transition-colors cursor-pointer"
                  >
                    {isFr ? `Sélectionner filtrées (${filteredRowIndices.length})` : `Select Filtered (${filteredRowIndices.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={invertFilteredSelection}
                    className="px-2 py-0.5 rounded border border-stone-700 hover:border-amber-500/60 hover:text-amber-300 transition-colors cursor-pointer"
                  >
                    {isFr ? 'Inverser' : 'Invert'}
                  </button>

                  {selectedRowIndices.size > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={clearRowSelection}
                        className="px-2 py-0.5 rounded border border-stone-700 text-stone-400 hover:text-stone-200 transition-colors cursor-pointer"
                      >
                        {isFr ? 'Désélectionner' : 'Clear Selection'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteSelectedRows}
                        className="flex items-center space-x-1 px-2 py-0.5 rounded border border-rose-800/60 bg-rose-950/40 text-rose-300 hover:bg-rose-900/50 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{isFr ? `Supprimer sélection (${selectedRowIndices.size})` : `Delete Selected (${selectedRowIndices.size})`}</span>
                      </button>
                      <label className="flex items-center space-x-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showSelectedOnly}
                          onChange={(e) => {
                            setShowSelectedOnly(e.target.checked);
                            setPage(0);
                          }}
                          className="accent-amber-500 rounded"
                        />
                        <span>{isFr ? 'Afficher sélection uniquement' : 'Show selected only'}</span>
                      </label>
                    </>
                  )}
                </div>

                {/* Subset Export Controls */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={exportScope}
                    onChange={(e) => setExportScope(e.target.value as 'selected' | 'filtered' | 'all')}
                    className="rounded px-2 py-1 text-[11px] bg-stone-900 border border-stone-700 text-stone-200"
                  >
                    <option value="selected" disabled={selectedRowIndices.size === 0}>
                      {isFr ? `Exporter sélection (${selectedRowIndices.size})` : `Export Selected (${selectedRowIndices.size})`}
                    </option>
                    <option value="filtered">
                      {isFr ? `Exporter filtrées (${filteredRowIndices.length})` : `Export Filtered (${filteredRowIndices.length})`}
                    </option>
                    <option value="all">
                      {isFr ? `Exporter tout (${draftFeatures.length})` : `Export All (${draftFeatures.length})`}
                    </option>
                  </select>

                  <select
                    value={exportFormat}
                    onChange={(e) => setExportFormat(e.target.value as SupportedFormat)}
                    className="rounded px-2 py-1 text-[11px] bg-stone-900 border border-stone-700 text-stone-200"
                  >
                    {EXPORT_FORMAT_OPTIONS.filter((opt) => !currentSource.isNonSpatial || opt.supportsNonSpatial).map((opt) => (
                      <option key={opt.format} value={opt.format}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={isExportingSubset}
                    onClick={handleExportEditorSubset}
                    className="flex items-center space-x-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>{isExportingSubset ? '...' : (isFr ? 'Enregistrer et exporter' : 'Save & Export')}</span>
                  </button>
                </div>
              </div>

              {/* Advanced Multi-Rule Query Builder */}
              {showQueryBuilder && (
                <div className="p-3 rounded-xl border border-stone-700 bg-stone-900/70 space-y-2.5 text-xs font-mono">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-amber-400 uppercase text-[10px]">
                        {isFr ? 'Moteur de Requêtes & Filtres :' : 'Query & Filter Builder:'}
                      </span>
                      <select
                        value={queryConfig.ruleLogic}
                        onChange={(e) =>
                          setQueryConfig((prev) => ({ ...prev, ruleLogic: e.target.value as 'AND' | 'OR' }))
                        }
                        className="rounded px-2 py-1 text-[11px] bg-[#0D1413] border border-stone-700 text-amber-300"
                      >
                        <option value="AND">{isFr ? 'Toutes les règles (ET / AND)' : 'Match ALL rules (AND)'}</option>
                        <option value="OR">{isFr ? 'Au moins une règle (OU / OR)' : 'Match ANY rule (OR)'}</option>
                      </select>
                      <label className="flex items-center space-x-1 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={queryConfig.caseSensitive}
                          onChange={(e) =>
                            setQueryConfig((prev) => ({ ...prev, caseSensitive: e.target.checked }))
                          }
                          className="accent-amber-500"
                        />
                        <span>{isFr ? 'Sensible à la casse' : 'Case sensitive'}</span>
                      </label>
                      {queryConfig.fuzzySearch && (
                        <label className="flex items-center space-x-1.5 text-[11px]">
                          <span>{isFr ? 'Seuil flou:' : 'Fuzzy threshold:'}</span>
                          <input
                            type="range"
                            min="0.6"
                            max="0.95"
                            step="0.05"
                            value={queryConfig.fuzzyThreshold}
                            onChange={(e) =>
                              setQueryConfig((prev) => ({ ...prev, fuzzyThreshold: Number(e.target.value) }))
                            }
                            className="w-20 accent-amber-500"
                          />
                          <span className="text-amber-400">{Math.round(queryConfig.fuzzyThreshold * 100)}%</span>
                        </label>
                      )}
                    </div>

                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        onClick={addFilterRule}
                        className="flex items-center space-x-1 px-2.5 py-1 rounded bg-amber-600 text-stone-950 font-bold text-[11px] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>{isFr ? 'Ajouter critère' : 'Add Rule'}</span>
                      </button>
                      {queryConfig.rules.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setQueryConfig((prev) => ({ ...prev, rules: [] }))}
                          className="px-2 py-1 rounded border border-stone-700 text-stone-400 hover:text-stone-200 text-[11px] cursor-pointer"
                        >
                          {isFr ? 'Effacer' : 'Clear Rules'}
                        </button>
                      )}
                    </div>
                  </div>

                  {queryConfig.rules.length === 0 ? (
                    <div className="text-[11px] text-stone-400">
                      {isFr
                        ? 'Aucun critère actif. Ajoutez un ou plusieurs critères pour cibler précisément les lignes à sélectionner ou modifier.'
                        : 'No filter rules active. Add one or more rules to isolate exact rows to select or edit.'}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {queryConfig.rules.map((rule) => (
                        <div key={rule.id} className="flex flex-wrap items-center gap-1.5">
                          <select
                            value={rule.field}
                            onChange={(e) => updateFilterRule(rule.id, { field: e.target.value })}
                            className="rounded px-2 py-1 text-[11px] bg-[#0D1413] border border-stone-700 text-stone-200"
                          >
                            <option value="__any__">{isFr ? 'N’importe quelle colonne' : 'Any Column'}</option>
                            {draftFields.map((f) => (
                              <option key={f.name} value={f.name}>
                                {f.name} ({f.type})
                              </option>
                            ))}
                          </select>

                          <select
                            value={rule.operator}
                            onChange={(e) =>
                              updateFilterRule(rule.id, { operator: e.target.value as FilterOperator })
                            }
                            className="rounded px-2 py-1 text-[11px] bg-[#0D1413] border border-stone-700 text-amber-300"
                          >
                            <option value="contains">{isFr ? 'Contient' : 'Contains'}</option>
                            <option value="not_contains">{isFr ? 'Ne contient pas' : 'Does not contain'}</option>
                            <option value="equals">{isFr ? 'Égal à (=)' : 'Equals (=)'}</option>
                            <option value="exact_equals">{isFr ? 'Correspond exactement à' : 'Exact match'}</option>
                            <option value="not_equals">{isFr ? 'Différent de (≠)' : 'Not equal (≠)'}</option>
                            <option value="starts_with">{isFr ? 'Commence par' : 'Starts with'}</option>
                            <option value="ends_with">{isFr ? 'Se termine par' : 'Ends with'}</option>
                            <option value="fuzzy">{isFr ? 'Correspondance floue (~)' : 'Fuzzy match (~)'}</option>
                            <option value="gt">{isFr ? 'Supérieur à (>)' : 'Greater than (>)'}</option>
                            <option value="gte">{isFr ? 'Supérieur ou égal (≥)' : 'Greater or equal (≥)'}</option>
                            <option value="lt">{isFr ? 'Inférieur à (<)' : 'Less than (<)'}</option>
                            <option value="lte">{isFr ? 'Inférieur ou égal (≤)' : 'Less or equal (≤)'}</option>
                            <option value="regex">{isFr ? 'Expression régulière (Regex)' : 'Regular Expression (Regex)'}</option>
                            <option value="is_empty">{isFr ? 'Est vide / NULL' : 'Is Empty / NULL'}</option>
                            <option value="is_not_empty">{isFr ? 'N’est pas vide' : 'Is Not Empty'}</option>
                          </select>

                          {rule.operator !== 'is_empty' && rule.operator !== 'is_not_empty' && (
                            <input
                              type="text"
                              value={rule.value}
                              onChange={(e) => updateFilterRule(rule.id, { value: e.target.value })}
                              placeholder={isFr ? 'Valeur à chercher...' : 'Value to match...'}
                              className="rounded px-2.5 py-1 text-[11px] bg-[#0D1413] border border-stone-700 text-stone-100 flex-1 min-w-[150px]"
                            />
                          )}

                          <button
                            type="button"
                            onClick={() => removeFilterRule(rule.id)}
                            className="p-1 rounded hover:bg-rose-950/60 text-stone-400 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Scoped Bulk Edit & Find/Replace Panel (Applies to Selected Rows Only, Filtered Rows, or All Rows) */}
              {showFindReplace && (
                <div className="p-3.5 rounded-xl border border-amber-600/40 bg-amber-950/20 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-500/20">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold uppercase text-[11px] text-amber-400">
                        {isFr ? 'Périmètre des modifications :' : 'Apply edits to:'}
                      </span>
                      <button
                        type="button"
                        disabled={selectedRowIndices.size === 0}
                        onClick={() => setEditScope('selected')}
                        className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border transition-colors cursor-pointer disabled:opacity-40 ${
                          editScope === 'selected'
                            ? 'bg-amber-500 text-stone-950 font-bold border-amber-400'
                            : 'bg-stone-900 text-stone-300 border-stone-700'
                        }`}
                      >
                        {isFr
                          ? `Lignes sélectionnées uniquement (${selectedRowIndices.size})`
                          : `Selected Rows Only (${selectedRowIndices.size})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditScope('filtered')}
                        className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border transition-colors cursor-pointer ${
                          editScope === 'filtered'
                            ? 'bg-amber-500 text-stone-950 font-bold border-amber-400'
                            : 'bg-stone-900 text-stone-300 border-stone-700'
                        }`}
                      >
                        {isFr
                          ? `Lignes filtrées (${filteredRowIndices.length})`
                          : `Filtered Rows (${filteredRowIndices.length})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditScope('all')}
                        className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border transition-colors cursor-pointer ${
                          editScope === 'all'
                            ? 'bg-amber-500 text-stone-950 font-bold border-amber-400'
                            : 'bg-stone-900 text-stone-300 border-stone-700'
                        }`}
                      >
                        {isFr
                          ? `Toutes les lignes (${draftFeatures.length})`
                          : `All Rows (${draftFeatures.length})`}
                      </button>
                    </div>

                    {/* Operation Type Switcher */}
                    <div className="flex items-center space-x-1.5">
                      <span className="text-[10px] font-mono text-stone-400 uppercase">
                        {isFr ? 'Mode :' : 'Mode:'}
                      </span>
                      <select
                        value={bulkActionMode}
                        onChange={(e) => {
                          setBulkActionMode(e.target.value as typeof bulkActionMode);
                          setReplaceResult('');
                        }}
                        className="rounded-lg px-2.5 py-1 bg-stone-900 border border-stone-700 text-amber-300 font-mono text-xs"
                      >
                        <option value="replace">{isFr ? 'Rechercher & Remplacer' : 'Find & Replace'}</option>
                        <option value="set_value">{isFr ? 'Affecter une valeur fixe' : 'Set Constant Value'}</option>
                        <option value="prefix_suffix">{isFr ? 'Ajouter Préfixe / Suffixe' : 'Add Prefix / Suffix'}</option>
                        <option value="case">{isFr ? 'Casse & Nettoyage texte' : 'Text Case & Trim'}</option>
                        <option value="math">{isFr ? 'Calcul numérique (+, -, ×, ÷)' : 'Math Operation (+, -, ×, ÷)'}</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-end gap-2.5">
                    <div>
                      <label className="block text-[10px] font-mono text-stone-400 mb-1">
                        {isFr ? 'Colonne cible' : 'Target column'}
                      </label>
                      <select
                        value={replaceColumn}
                        aria-label={isFr ? 'Colonne cible' : 'Target column'}
                        onChange={(e) => {
                          setReplaceColumn(e.target.value);
                          setReplaceResult('');
                        }}
                        className="rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                      >
                        {draftFields.map((f) => (
                          <option key={f.name} value={f.name}>
                            {f.name} ({f.type})
                          </option>
                        ))}
                      </select>
                    </div>

                    {bulkActionMode === 'replace' && (
                      <>
                        <div>
                          <label className="block text-[10px] font-mono text-stone-400 mb-1">
                            {isFr ? 'Texte à chercher (vide = cellules vides)' : 'Find text (empty = blank cells)'}
                          </label>
                          <input
                            type="text"
                            value={findValue}
                            aria-label={isFr ? 'Texte à chercher' : 'Find text'}
                            onChange={(e) => {
                              setFindValue(e.target.value);
                              setReplaceResult('');
                            }}
                            className="rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-stone-400 mb-1">
                            {isFr ? 'Remplacer par' : 'Replace with'}
                          </label>
                          <input
                            type="text"
                            value={replaceWith}
                            aria-label={isFr ? 'Remplacer par' : 'Replace with'}
                            onChange={(e) => {
                              setReplaceWith(e.target.value);
                              setReplaceResult('');
                            }}
                            className="rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                          />
                        </div>
                      </>
                    )}

                    {bulkActionMode === 'set_value' && (
                      <div className="flex-1 min-w-[200px]">
                        <label className="block text-[10px] font-mono text-stone-400 mb-1">
                          {isFr ? 'Nouvelle valeur (vide = NULL)' : 'New value (empty = NULL)'}
                        </label>
                        <input
                          type="text"
                          value={replaceWith}
                          onChange={(e) => {
                            setReplaceWith(e.target.value);
                            setReplaceResult('');
                          }}
                          placeholder={isFr ? 'Valeur à appliquer...' : 'Value to assign...'}
                          className="w-full rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                        />
                      </div>
                    )}

                    {bulkActionMode === 'prefix_suffix' && (
                      <>
                        <div>
                          <label className="block text-[10px] font-mono text-stone-400 mb-1">
                            {isFr ? 'Préfixe' : 'Prefix'}
                          </label>
                          <input
                            type="text"
                            value={bulkPrefix}
                            onChange={(e) => setBulkPrefix(e.target.value)}
                            className="rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-stone-400 mb-1">
                            {isFr ? 'Suffixe' : 'Suffix'}
                          </label>
                          <input
                            type="text"
                            value={bulkSuffix}
                            onChange={(e) => setBulkSuffix(e.target.value)}
                            className="rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                          />
                        </div>
                      </>
                    )}

                    {bulkActionMode === 'case' && (
                      <div>
                        <label className="block text-[10px] font-mono text-stone-400 mb-1">
                          {isFr ? 'Transformation' : 'Transformation'}
                        </label>
                        <select
                          value={bulkCaseMode}
                          onChange={(e) => setBulkCaseMode(e.target.value as typeof bulkCaseMode)}
                          className="rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                        >
                          <option value="upper">{isFr ? 'MAJUSCULES (UPPERCASE)' : 'UPPERCASE'}</option>
                          <option value="lower">{isFr ? 'minuscules (lowercase)' : 'lowercase'}</option>
                          <option value="title">{isFr ? 'Nom Propre (Title Case)' : 'Title Case'}</option>
                          <option value="trim">{isFr ? 'Supprimer espaces superflus (Trim)' : 'Trim extra spaces'}</option>
                        </select>
                      </div>
                    )}

                    {bulkActionMode === 'math' && (
                      <>
                        <div>
                          <label className="block text-[10px] font-mono text-stone-400 mb-1">
                            {isFr ? 'Opération' : 'Operation'}
                          </label>
                          <select
                            value={bulkMathOp}
                            onChange={(e) => setBulkMathOp(e.target.value as typeof bulkMathOp)}
                            className="rounded-lg px-2.5 py-1.5 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                          >
                            <option value="add">{isFr ? 'Additionner (+)' : 'Add (+)'}</option>
                            <option value="sub">{isFr ? 'Soustraire (-)' : 'Subtract (-)'}</option>
                            <option value="mul">{isFr ? 'Multiplier (×)' : 'Multiply (×)'}</option>
                            <option value="div">{isFr ? 'Diviser (÷)' : 'Divide (÷)'}</option>
                            <option value="round">{isFr ? 'Arrondir à N décimales' : 'Round to N decimals'}</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-stone-400 mb-1">
                            {isFr ? 'Valeur / Décimales' : 'Value / Decimals'}
                          </label>
                          <input
                            type="number"
                            step="any"
                            value={bulkMathOperand}
                            onChange={(e) => setBulkMathOperand(e.target.value)}
                            className="rounded-lg px-2.5 py-1.5 w-28 bg-stone-900 border border-stone-700 text-stone-100 font-mono"
                          />
                        </div>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={handleBulkReplace}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold cursor-pointer"
                    >
                      {editScope === 'selected'
                        ? isFr
                          ? `Appliquer aux ${selectedRowIndices.size} sélectionnées`
                          : `Apply to ${selectedRowIndices.size} Selected`
                        : editScope === 'filtered'
                        ? isFr
                          ? `Appliquer aux ${filteredRowIndices.length} filtrées`
                          : `Apply to ${filteredRowIndices.length} Filtered`
                        : isFr
                        ? 'Appliquer à Tout'
                        : 'Apply to All'}
                    </button>
                  </div>

                  <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400" aria-live="polite">
                    <span>
                      {bulkActionMode === 'replace'
                        ? isFr
                          ? `${matchingReplaceCells} cellule(s) correspondante(s) sur ${targetEditRowIndices.length} ligne(s) ciblée(s).`
                          : `${matchingReplaceCells} matching cell${matchingReplaceCells === 1 ? '' : 's'} across ${targetEditRowIndices.length} target row${targetEditRowIndices.length === 1 ? '' : 's'}.`
                        : isFr
                        ? `${targetEditRowIndices.length} ligne(s) ciblée(s) pour la modification.`
                        : `${targetEditRowIndices.length} row${targetEditRowIndices.length === 1 ? '' : 's'} targeted for update.`}
                    </span>
                    {replaceResult && (
                      <span role="status" className="font-semibold text-amber-300">
                        {replaceResult}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="overflow-x-auto rounded-xl border border-stone-800">
                <table className="w-full text-left text-xs font-mono border-collapse">
                  <thead className="bg-stone-900/90 text-stone-400 text-[10px] uppercase border-b border-stone-800">
                    <tr>
                      <th className="py-2 px-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={
                            visibleIndices.length > 0 &&
                            visibleIndices.every((idx) => selectedRowIndices.has(idx))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedRowIndices((prev) => {
                                const next = new Set(prev);
                                visibleIndices.forEach((idx) => next.add(idx));
                                return next;
                              });
                            } else {
                              setSelectedRowIndices((prev) => {
                                const next = new Set(prev);
                                visibleIndices.forEach((idx) => next.delete(idx));
                                return next;
                              });
                            }
                          }}
                          className="accent-amber-500 rounded cursor-pointer"
                          aria-label={isFr ? 'Sélectionner la page' : 'Select page rows'}
                        />
                      </th>
                      <th className="py-2 px-3 w-12 text-center">#</th>
                      {draftFields.map((f) => {
                        const isSorted = queryConfig.sortField === f.name;
                        return (
                          <th
                            key={f.name}
                            onClick={() => toggleSortField(f.name)}
                            className="py-2 px-3 min-w-[140px] cursor-pointer select-none hover:bg-amber-500/10 transition-colors"
                            title={isFr ? 'Cliquer pour trier' : 'Click to sort'}
                          >
                            <div className="flex items-center space-x-1">
                              <span
                                className={
                                  isSorted
                                    ? 'text-amber-400 font-bold underline'
                                    : f.name === draftPk
                                    ? 'text-amber-400 font-bold'
                                    : 'text-stone-200'
                                }
                              >
                                {f.name}
                              </span>
                              {f.name === draftPk && (
                                <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                                  PK
                                </span>
                              )}
                              {isSorted ? (
                                queryConfig.sortDirection === 'asc' ? (
                                  <ArrowUp className="w-3 h-3 text-amber-400" />
                                ) : (
                                  <ArrowDown className="w-3 h-3 text-amber-400" />
                                )
                              ) : (
                                <ArrowUpDown className="w-3 h-3 text-stone-600" />
                              )}
                            </div>
                          </th>
                        );
                      })}
                      {!currentSource.isNonSpatial && (
                        <th className="py-2 px-3 min-w-[150px]">
                          {isFr ? 'Géométrie' : 'Geometry'}
                        </th>
                      )}
                      <th className="py-2 px-3 w-20 text-right">{isFr ? 'Actions' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/70">
                    {visibleIndices.map((rowIdx) => {
                      const feat = draftFeatures[rowIdx];
                      const props = feat?.properties || {};
                      const geom = feat?.geometry;
                      const isSelected = selectedRowIndices.has(rowIdx);
                      const isFocused = focusedRowIndex === rowIdx;
                      return (
                        <tr
                          id={`gdb-editor-row-${rowIdx}`}
                          key={`row-${rowIdx}`}
                          onClick={() => setFocusedRowIndex(rowIdx)}
                          className={
                            isFocused
                              ? theme === 'light'
                                ? 'bg-[#3ecf8e]/18 hover:bg-[#3ecf8e]/24 ring-1 ring-inset ring-[#3ecf8e]/70'
                                : 'bg-[#3ecf8e]/16 hover:bg-[#3ecf8e]/22 ring-1 ring-inset ring-[#3ecf8e]/65'
                              : isSelected
                              ? 'bg-amber-500/15 hover:bg-amber-500/20'
                              : 'hover:bg-white/[0.02]'
                          }
                        >
                          <td className="py-1.5 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleRowSelection(rowIdx)}
                              className="accent-amber-500 rounded cursor-pointer"
                              aria-label={`Select row ${rowIdx + 1}`}
                            />
                          </td>
                          <td
                            className={`py-1.5 px-3 text-center font-semibold ${
                              isFocused
                                ? 'text-[#24b47e] border-l-2 border-[#3ecf8e]'
                                : 'text-stone-500'
                            }`}
                          >
                            {rowIdx + 1}
                          </td>
                          {draftFields.map((f) => {
                            const val = props[f.name];
                            const display = val === null || val === undefined ? '' : String(val);
                            return (
                              <td key={`${rowIdx}-${f.name}`} className="py-1 px-2">
                                <input
                                  type="text"
                                  value={display}
                                  onChange={(e) => updateCell(rowIdx, f.name, e.target.value, f.type)}
                                  className={`w-full px-2 py-1 rounded border border-transparent focus:border-amber-500/70 focus:outline-none text-xs ${
                                    theme === 'light'
                                      ? 'bg-white/70 text-stone-900 focus:bg-white'
                                      : 'bg-stone-900/50 text-stone-200 focus:bg-stone-900'
                                  }`}
                                />
                              </td>
                            );
                          })}
                          {!currentSource.isNonSpatial && (
                            <td className="py-1.5 px-3 text-[11px] text-emerald-400">
                              {geom ? (
                                geom.type === 'Point' && Array.isArray(geom.coordinates)
                                  ? `Point(${Number(geom.coordinates[0]).toFixed(5)}, ${Number(geom.coordinates[1]).toFixed(5)})`
                                  : `${geom.type}`
                              ) : (
                                <span className="text-stone-500">NULL</span>
                              )}
                            </td>
                          )}
                          <td className="py-1.5 px-3 text-right">
                            <div className="flex items-center justify-end space-x-1">
                              <button
                                type="button"
                                onClick={() => handleCloneRow(rowIdx)}
                                title={isFr ? 'Dupliquer ligne' : 'Clone row'}
                                className="p-1 rounded hover:bg-stone-800 text-stone-400 hover:text-amber-300 cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteRow(rowIdx)}
                                title={isFr ? 'Supprimer ligne' : 'Delete row'}
                                className="p-1 rounded hover:bg-rose-950/60 text-stone-400 hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {visibleIndices.length === 0 && (
                      <tr>
                        <td
                          colSpan={draftFields.length + (currentSource.isNonSpatial ? 3 : 4)}
                          className="py-8 text-center text-stone-500"
                        >
                          {isFr ? 'Aucun enregistrement trouvé.' : 'No rows found.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between text-xs font-mono text-stone-400">
                  <span>
                    {isFr ? 'Page' : 'Page'} {safePage + 1} / {totalPages} ({filteredRowIndices.length} {isFr ? 'lignes' : 'rows'})
                  </span>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      disabled={safePage === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="px-2.5 py-1 rounded border border-stone-700 disabled:opacity-40 cursor-pointer"
                    >
                      {isFr ? 'Précédent' : 'Previous'}
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages - 1}
                      onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                      className="px-2.5 py-1 rounded border border-stone-700 disabled:opacity-40 cursor-pointer"
                    >
                      {isFr ? 'Suivant' : 'Next'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {editorTab === 'schema' && (
            <div className="space-y-4">
              {/* Add column bar */}
              <div className="p-4 rounded-xl border border-stone-800 bg-stone-900/60 flex flex-wrap items-end gap-3 text-xs">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-stone-400 mb-1">
                    {isFr ? 'Nouveau Champ' : 'New Field Name'}
                  </label>
                  <input
                    type="text"
                    value={newColName}
                    onChange={(e) => setNewColName(e.target.value)}
                    placeholder="code_secteur"
                    className="rounded-lg px-3 py-1.5 bg-[#0D1413] border border-stone-700 text-stone-100 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-stone-400 mb-1">
                    {isFr ? 'Type' : 'Data Type'}
                  </label>
                  <select
                    value={newColType}
                    onChange={(e) => {
                      const nextType = e.target.value as typeof newColType;
                      setNewColType(nextType);
                      if (nextType !== 'number') setNewColAutoIncrement(false);
                    }}
                    className="rounded-lg px-3 py-1.5 bg-[#0D1413] border border-stone-700 text-stone-100 font-mono"
                  >
                    <option value="string">string (varchar)</option>
                    <option value="number">number (numeric / int)</option>
                    <option value="boolean">boolean</option>
                    <option value="date">date / timestamp</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 pb-1.5 text-stone-300">
                  <input
                    type="checkbox"
                    checked={newColAutoIncrement}
                    disabled={newColType !== 'number'}
                    onChange={(e) => setNewColAutoIncrement(e.target.checked)}
                    className="rounded border-stone-700 bg-[#0D1413] text-amber-500 disabled:opacity-40"
                  />
                  <span>{isFr ? 'Numérotation automatique (1, 2, 3...)' : 'Auto-increment (1, 2, 3...)'}</span>
                </label>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-stone-400 mb-1">
                    {isFr ? 'Valeur initiale (optionnel)' : 'Initial value (optional)'}
                  </label>
                  <input
                    type="text"
                    value={newColDefault}
                    onChange={(e) => setNewColDefault(e.target.value)}
                    disabled={newColAutoIncrement}
                    className="rounded-lg px-3 py-1.5 bg-[#0D1413] border border-stone-700 text-stone-100 font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddColumn}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isFr ? 'Ajouter Colonne' : 'Add Column'}</span>
                </button>
              </div>

              {/* Existing columns editor */}
              <div className="rounded-xl border border-stone-800 overflow-hidden">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-stone-900 text-[10px] uppercase text-stone-400 border-b border-stone-800">
                    <tr>
                      <th className="py-2.5 px-4">{isFr ? 'Nom du champ' : 'Field Name'}</th>
                      <th className="py-2.5 px-4">{isFr ? 'Type' : 'Type'}</th>
                      <th className="py-2.5 px-4">{isFr ? 'Clé Primaire' : 'Primary Key'}</th>
                      <th className="py-2.5 px-4 text-right">{isFr ? 'Supprimer' : 'Delete'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/70">
                    {draftFields.map((col) => (
                      <tr key={col.name} className="hover:bg-white/[0.02]">
                        <td className="py-2 px-4">
                          <input
                            type="text"
                            defaultValue={col.name}
                            onBlur={(e) => handleRenameColumn(col.name, e.target.value)}
                            className="w-full max-w-xs px-2.5 py-1 rounded bg-stone-900 border border-stone-700 text-stone-100"
                          />
                        </td>
                        <td className="py-2 px-4">
                          <select
                            value={col.type}
                            onChange={(e) => handleChangeColumnType(col.name, e.target.value as any)}
                            className="px-2.5 py-1 rounded bg-stone-900 border border-stone-700 text-stone-200"
                          >
                            <option value="string">string</option>
                            <option value="number">number</option>
                            <option value="boolean">boolean</option>
                            <option value="date">date</option>
                            <option value="object">object</option>
                          </select>
                        </td>
                        <td className="py-2 px-4">
                          <button
                            type="button"
                            onClick={() => setDraftPk(col.name)}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                              draftPk === col.name
                                ? 'bg-amber-500/20 text-amber-400 border-amber-500/50'
                                : 'bg-stone-900 text-stone-500 border-stone-700 hover:text-stone-300'
                            }`}
                          >
                            {draftPk === col.name ? 'PK ACTIVE' : (isFr ? 'Définir PK' : 'Set PK')}
                          </button>
                        </td>
                        <td className="py-2 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteColumn(col.name)}
                            className="p-1 rounded hover:bg-rose-950/60 text-stone-400 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {editorTab === 'metadata' && (
            <div className="max-w-2xl space-y-4 text-xs">
              <div className="p-4 rounded-xl border border-stone-800 bg-stone-900/50 space-y-3">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-stone-400 mb-1">
                    {isFr ? 'Nom de la Table / Couche' : 'Table / Layer Name'}
                  </label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    className="w-full rounded-lg px-3 py-2 bg-[#0D1413] border border-stone-700 text-stone-100 font-mono"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-stone-400 mb-1">
                      {isFr ? 'Schéma PostgreSQL / SDE' : 'Schema Name'}
                    </label>
                    <input
                      type="text"
                      value={draftSchema}
                      onChange={(e) => setDraftSchema(e.target.value)}
                      placeholder="public"
                      className="w-full rounded-lg px-3 py-2 bg-[#0D1413] border border-stone-700 text-stone-100 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-stone-400 mb-1">
                      {isFr ? 'Colonne Clé Primaire (PK)' : 'Primary Key Column (PK)'}
                    </label>
                    <select
                      value={draftPk}
                      onChange={(e) => setDraftPk(e.target.value)}
                      className="w-full rounded-lg px-3 py-2 bg-[#0D1413] border border-stone-700 text-stone-100 font-mono"
                    >
                      {draftFields.map((f) => (
                        <option key={f.name} value={f.name}>{f.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-mono uppercase text-stone-400 mb-1">
                    {isFr
                      ? 'Commentaire / Service (utilisé pour le filtrage Dictionnaire & MCD/MPD)'
                      : 'Table Comment / Service (used for Dictionary & MCD/MPD filtering)'}
                  </label>
                  <textarea
                    rows={3}
                    value={draftComment}
                    onChange={(e) => setDraftComment(e.target.value)}
                    placeholder="Service : Gestion et Développement des Ressources en Eau"
                    className="w-full rounded-lg px-3 py-2 bg-[#0D1413] border border-stone-700 text-stone-100 font-sans"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {[
                      'Service : Gestion et Développement des Ressources en Eau',
                      'Service : Conservation Foncière & Cadastre',
                      'Service : Urbanisme & Aménagement',
                      'Service : Réseaux & Infrastructures',
                    ].map((tpl) => (
                      <button
                        key={tpl}
                        type="button"
                        onClick={() => setDraftComment(tpl)}
                        className="px-2 py-1 rounded bg-stone-800 hover:bg-stone-700 text-[10px] text-amber-300 border border-stone-700 cursor-pointer"
                      >
                        {tpl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
