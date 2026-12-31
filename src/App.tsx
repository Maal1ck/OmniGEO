import React, { useState, useEffect, useRef } from 'react';
import { 
  BatchManifest, 
  BatchSettings, 
  ConsolidationSettings, 
  ConversionJob, 
  AttributeField,
  PresetProfile, 
  QAQCReportData, 
  SchemaHarmonizerConfig, 
  SpatialDataset,
  DatasetIdConfig,
  DefinedRelationship,
} from './types/gis';
import { executeConversionJob, generateBatchManifest, resolveOutputFileName } from './core/conversionEngine';
import { PRESET_PROFILES } from './core/presets';
import { Header, NavTab } from './components/Header';
import { SideRail, RailMeta } from './components/SideRail';
import { RightCraftRail } from './components/RightCraftRail';
import { StatusBar } from './components/StatusBar';
import { CraftStudio } from './components/CraftStudio';
import { BatchWorkspace } from './components/BatchWorkspace';
import { ExploratoryStudio } from './components/ExploratoryStudio';
import { DashboardStudio } from './components/DashboardStudio';
import { MapPreview } from './components/MapPreview';
import { JobMonitor } from './components/JobMonitor';
import { SchemaEnrichmentStudio } from './components/SchemaEnrichmentStudio';
import { ShowcaseWebsite } from './components/ShowcaseWebsite';
import { CommandPalette } from './components/CommandPalette';
import { PythonCoreModal } from './components/PythonCoreModal';
import { CRSModal } from './components/CRSModal';
import { SpatialDoctorModal } from './components/SpatialDoctorModal';
import { SchemaHarmonizerModal } from './components/SchemaHarmonizerModal';
import { AuditCertificateModal } from './components/AuditCertificateModal';
import { AggregationModal } from './components/AggregationModal';
import { ConcatenationModal } from './components/ConcatenationModal';
import { PostgisModal } from './components/PostgisModal';
import { JoinModal } from './components/JoinModal';
import { PostgresReportModal } from './components/PostgresReportModal';
import { RelationshipMapperModal } from './components/RelationshipMapperModal';
import { GdbEditorModal } from './components/GdbEditorModal';
import { DataCleaningAuditModal } from './components/DataCleaningAuditModal';
import { DatasetHistoryModal } from './components/DatasetHistoryModal';
import { LicenseGateModal } from './components/LicenseGateModal';
import { DiscoveredGdbRelationship, exportDatasetsToFileGdbZip } from './core/fileGdbEngine';
import type { PostgresDatabaseSchema } from './core/postgresReportEngine';
import { generateAutoHarmonizerRules, applySchemaHarmonization } from './core/schemaHarmonizer';
import { createMultiLayerGeoPackage, generateQgisProjectXml, bundleConsolidatedHandoff } from './core/multiLayerGpkg';
import { generateQAQCReportData } from './core/auditCertificate';
import {
  appendCoordinateAndLengthColumnsToDataset,
  appendSurfaceColumnToDataset,
  SurfaceUnit,
} from './core/spatialAnalytics';
import { LicenseStatus, fetchLicenseStatus, isElectronDesktopRuntime } from './core/licenseClient';
import { useTheme } from './core/theme';
import { getCRSByCode } from './core/crsDefinitions';
import { computeGeoJSONBounds, detectGeometryType } from './core/geometryValidation';
import {
  loadWorkspaceDatasets,
  moveDatasetHistory,
  persistWorkspaceTransition,
  restoreDatasetVersion,
} from './core/workspaceHistory';

function getCombinedContainerFileName(format: 'geopackage' | 'filegdb', name: string): string {
  const extension = format === 'geopackage' ? '.gpkg' : '.gdb.zip';
  const baseName = name.trim().replace(/(?:\.gdb\.zip|\.gdb|\.gpkg)$/i, '') || 'consolidated_delivery';
  return `${baseName}${extension}`;
}

function getFieldsFromGeoJSON(geojson: any): AttributeField[] {
  const properties: Record<string, unknown>[] = (geojson?.features || [])
    .map((feature: any) => feature?.properties)
    .filter((value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object'));
  const names = new Set<string>();
  properties.forEach((value: Record<string, unknown>) => Object.keys(value).forEach((name) => names.add(name)));

  return Array.from(names, (name) => {
    const samples = properties
      .map((value: Record<string, unknown>) => value[name])
      .filter((value: unknown) => value !== null && value !== undefined)
      .slice(0, 5);
    const sample = samples[0];
    const type: AttributeField['type'] = typeof sample === 'number'
      ? 'number'
      : typeof sample === 'boolean'
        ? 'boolean'
        : sample && typeof sample === 'object'
          ? 'object'
          : 'string';
    return {
      name,
      type,
      sampleValues: samples.filter((value): value is string | number | boolean => (
        typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      )),
    };
  });
}

export default function App() {
  const { theme } = useTheme();
  const [datasets, setDatasetState] = useState<SpatialDataset[]>([]);
  const datasetsRef = useRef<SpatialDataset[]>([]);
  const workspaceWritesRef = useRef<Promise<void>>(Promise.resolve());
  const workspaceReadyRef = useRef(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [workspaceStorageError, setWorkspaceStorageError] = useState<string | null>(null);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const selectedDatasetIdRef = useRef<string | null>(null);
  selectedDatasetIdRef.current = selectedDatasetId;
  const [definedRelationships, setDefinedRelationships] = useState<DefinedRelationship[]>([]);
  const definedRelationshipsRef = useRef<DefinedRelationship[]>([]);
  definedRelationshipsRef.current = definedRelationships;
  const [historyDatasetId, setHistoryDatasetId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('workspace');
  const [craftSidebarOpen, setCraftSidebarOpen] = useState(false);
  const [postgresSchema, setPostgresSchema] = useState<PostgresDatabaseSchema | null>(null);

  interface WorkspaceUndoSnapshot {
    datasets: SpatialDataset[];
    selectedDatasetId: string | null;
    definedRelationships: DefinedRelationship[];
    label: string;
  }
  const undoStackRef = useRef<WorkspaceUndoSnapshot[]>([]);
  const [undoMeta, setUndoMeta] = useState<{ count: number; label: string | null }>({ count: 0, label: null });

  const syncUndoMeta = () => {
    const stack = undoStackRef.current;
    setUndoMeta({
      count: stack.length,
      label: stack.length > 0 ? stack[stack.length - 1].label : null,
    });
  };

  const pushUndoSnapshot = (
    label: string,
    datasetsSnapshot: SpatialDataset[] = datasetsRef.current,
    selectedIdSnapshot: string | null = selectedDatasetIdRef.current,
    relationshipsSnapshot: DefinedRelationship[] = definedRelationshipsRef.current,
  ) => {
    const stack = undoStackRef.current;
    stack.push({
      datasets: datasetsSnapshot,
      selectedDatasetId: selectedIdSnapshot,
      definedRelationships: relationshipsSnapshot,
      label,
    });
    // Keep memory bounded when working with very large datasets
    let maxRows = 0;
    for (let s = 0; s < stack.length; s++) {
      let rows = 0;
      const ds = stack[s].datasets;
      for (let d = 0; d < ds.length; d++) {
        rows += ds[d].featureCount || 0;
      }
      if (rows > maxRows) maxRows = rows;
    }
    const maxDepth = maxRows >= 100_000 ? 3 : 20;
    while (stack.length > maxDepth) {
      stack.shift();
    }
    syncUndoMeta();
  };

  const handleGlobalUndo = () => {
    const stack = undoStackRef.current;
    const entry = stack.pop();
    if (!entry) return;
    syncUndoMeta();

    const previousDatasets = datasetsRef.current;
    datasetsRef.current = entry.datasets;
    selectedDatasetIdRef.current = entry.selectedDatasetId;
    definedRelationshipsRef.current = entry.definedRelationships;

    setDatasetState(entry.datasets);
    setSelectedDatasetId(entry.selectedDatasetId);
    setDefinedRelationships(entry.definedRelationships);

    if (previousDatasets !== entry.datasets) {
      workspaceWritesRef.current = workspaceWritesRef.current
        .then(() => persistWorkspaceTransition(previousDatasets, entry.datasets, `Undo: ${entry.label}`))
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          setWorkspaceStorageError(`Undo succeeded but local save failed: ${message}`);
        });
    }
  };

  const handleGlobalUndoRef = useRef(handleGlobalUndo);
  handleGlobalUndoRef.current = handleGlobalUndo;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
          return;
        }
        if (undoStackRef.current.length > 0) {
          event.preventDefault();
          handleGlobalUndoRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    let active = true;
    const finishReady = () => {
      if (active && !workspaceReadyRef.current) {
        workspaceReadyRef.current = true;
        setWorkspaceReady(true);
      }
    };
    const safetyTimer = window.setTimeout(() => {
      if (active && !workspaceReadyRef.current) {
        setWorkspaceStorageError('Local workspace storage took too long to respond; started with an empty workspace.');
        finishReady();
      }
    }, 5000);

    loadWorkspaceDatasets()
      .then((savedDatasets) => {
        if (!active) return;
        datasetsRef.current = savedDatasets;
        setDatasetState(savedDatasets);
      })
      .catch((error: unknown) => {
        if (active) {
          const message = error instanceof Error ? error.message : String(error);
          setWorkspaceStorageError(`Could not restore the local workspace: ${message}`);
        }
      })
      .finally(() => {
        window.clearTimeout(safetyTimer);
        finishReady();
      });
    return () => {
      active = false;
      window.clearTimeout(safetyTimer);
    };
  }, []);

  const updateDatasets = (
    update: React.SetStateAction<SpatialDataset[]>,
    label = 'Workspace edit',
    skipUndo = false,
  ) => {
    if (!workspaceReadyRef.current) {
      setWorkspaceStorageError('The workspace is still loading. Please wait before changing datasets.');
      return;
    }

    const previousDatasets = datasetsRef.current;
    const nextDatasets = typeof update === 'function' ? update(previousDatasets) : update;
    if (nextDatasets === previousDatasets) return;

    if (!skipUndo) {
      pushUndoSnapshot(label, previousDatasets, selectedDatasetIdRef.current, definedRelationshipsRef.current);
    }

    datasetsRef.current = nextDatasets;
    setDatasetState(nextDatasets);
    workspaceWritesRef.current = workspaceWritesRef.current
      .then(() => persistWorkspaceTransition(previousDatasets, nextDatasets, label))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        setWorkspaceStorageError(`Workspace changes are active but could not be saved locally: ${message}`);
      });
  };
  const setDatasets: React.Dispatch<React.SetStateAction<SpatialDataset[]>> = (update) => {
    updateDatasets(update);
  };

  const handleMoveDatasetHistory = async (datasetId: string, direction: 'undo' | 'redo') => {
    await workspaceWritesRef.current;
    const restored = await moveDatasetHistory(datasetId, direction);
    if (!restored) throw new Error(`No ${direction} version is available for this dataset.`);
    pushUndoSnapshot(`Dataset ${direction}`, datasetsRef.current, selectedDatasetIdRef.current, definedRelationshipsRef.current);
    const nextDatasets = datasetsRef.current.map((dataset) => dataset.id === datasetId ? restored : dataset);
    datasetsRef.current = nextDatasets;
    setDatasetState(nextDatasets);
  };

  const handleRestoreDatasetVersion = async (datasetId: string, versionId: string) => {
    await workspaceWritesRef.current;
    const restored = await restoreDatasetVersion(datasetId, versionId);
    pushUndoSnapshot('Restore dataset version', datasetsRef.current, selectedDatasetIdRef.current, definedRelationshipsRef.current);
    const nextDatasets = datasetsRef.current.map((dataset) => dataset.id === datasetId ? restored : dataset);
    datasetsRef.current = nextDatasets;
    setDatasetState(nextDatasets);
  };


  // Conversion settings
  const [selectedPresetId, setSelectedPresetId] = useState<string>('preset-gpkg-standard');
  const [settings, setSettings] = useState<BatchSettings>({
    targetFormat: 'geopackage',
    targetCRS: 'EPSG:4326',
    crsMode: 'reproject',
    workspaceResultMode: 'replace',
    excelDateFormat: 'yyyy-mm-dd',
    namingPattern: '{name}_{crs}',
    collisionPolicy: 'rename',
    maxConcurrentWorkers: 4,
    isDryRun: false,
    layerNameTemplate: '{name}',
    validateGeometries: true,
  });

  // Advanced Groundbreaking Feature States
  const [consolidationSettings, setConsolidationSettings] = useState<ConsolidationSettings>({
    consolidateToSingleContainer: false,
    containerFormat: 'geopackage',
    containerFileName: 'consolidated_delivery.gpkg',
    generateQgisProject: true,
  });

  const [harmonizerConfig, setHarmonizerConfig] = useState<SchemaHarmonizerConfig>(() => ({
    enabled: false,
    casingMode: 'none',
    rules: [],
  }));

  const [qaqcReport, setQaqcReport] = useState<QAQCReportData | null>(null);
  const [consolidatedHandoffBlob, setConsolidatedHandoffBlob] = useState<Blob | null>(null);
  const [consolidatedContainerBlob, setConsolidatedContainerBlob] = useState<Blob | null>(null);
  const [consolidationError, setConsolidationError] = useState<string | null>(null);

  // Batch execution & jobs
  const [jobs, setJobs] = useState<ConversionJob[]>([]);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [manifest, setManifest] = useState<BatchManifest | null>(null);
  const cancelRequestedRef = useRef<boolean>(false);

  // Modals
  const [isCRSModalOpen, setIsCRSModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isPythonModalOpen, setIsPythonModalOpen] = useState(false);
  const [isDoctorOpen, setIsDoctorOpen] = useState(false);
  const [isHarmonizerOpen, setIsHarmonizerOpen] = useState(false);
  const [isCertificateOpen, setIsCertificateOpen] = useState(false);
  const [isAggregationModalOpen, setIsAggregationModalOpen] = useState(false);
  const [isConcatenationModalOpen, setIsConcatenationModalOpen] = useState(false);
  const [isPostgisModalOpen, setIsPostgisModalOpen] = useState(false);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const [isPostgresReportOpen, setIsPostgresReportOpen] = useState(false);
  const [isRelationshipMapperOpen, setIsRelationshipMapperOpen] = useState(false);
  const [isGdbEditorOpen, setIsGdbEditorOpen] = useState(false);
  const [gdbEditorDatasetId, setGdbEditorDatasetId] = useState<string | null>(null);
  const [isDataCleaningOpen, setIsDataCleaningOpen] = useState(false);
  const [dataCleaningDatasetId, setDataCleaningDatasetId] = useState<string | null>(null);
  const [idConfigs, setIdConfigs] = useState<Record<string, DatasetIdConfig>>({});
  const [discoveredGdbRelationships, setDiscoveredGdbRelationships] = useState<DiscoveredGdbRelationship[]>([]);
  const [concatenationInitialIds, setConcatenationInitialIds] = useState<string[]>([]);
  const [postgisTargetDatasetId, setPostgisTargetDatasetId] = useState<string | null>(null);
  const [joinTargetDatasetId, setJoinTargetDatasetId] = useState<string | null>(null);
  const [scriptStudioSourceId, setScriptStudioSourceId] = useState<string | null>(null);

  // Offline-first Electron desktop license state
  const [licenseStatus, setLicenseStatus] = useState<LicenseStatus | null>(null);
  const [isLicenseModalOpen, setIsLicenseModalOpen] = useState(false);
  const [isLicenseGatePreview, setIsLicenseGatePreview] = useState(false);

  useEffect(() => {
    let active = true;
    fetchLicenseStatus()
      .then((st) => {
        if (active) setLicenseStatus(st);
      })
      .catch(() => {
        // Fallback handled inside fetchLicenseStatus
      });
    return () => {
      active = false;
    };
  }, []);

  const isElectronRuntime = isElectronDesktopRuntime();
  const isLicenseBlockingGate =
    isLicenseGatePreview ||
    (isElectronRuntime && (!licenseStatus || licenseStatus.state !== 'active'));

  const handleOpenScriptStudio = (datasetId?: string) => {
    setScriptStudioSourceId(datasetId || selectedDatasetId || null);
    setActiveTab('scripts');
  };

  const handleOpenPostgresReport = () => {
    setIsPostgresReportOpen(true);
  };

  const handleOpenGdbEditor = (datasetId: string) => {
    setGdbEditorDatasetId(datasetId);
    setIsGdbEditorOpen(true);
  };

  const handleOpenDataCleaning = (datasetId?: string) => {
    setDataCleaningDatasetId(datasetId || selectedDatasetId || null);
    setIsDataCleaningOpen(true);
  };

  const handleAddDiscoveredGdbRelationships = (rels: DiscoveredGdbRelationship[]) => {
    setDiscoveredGdbRelationships((prev) => {
      const merged = [...prev];
      for (const r of rels) {
        const exists = merged.some(
          (m) =>
            m.originTable.toLowerCase() === r.originTable.toLowerCase() &&
            m.destinationTable.toLowerCase() === r.destinationTable.toLowerCase() &&
            (m.originForeignKey || '') === (r.originForeignKey || '')
        );
        if (!exists) merged.push(r);
      }
      return merged;
    });
  };

  const handleApplyRelationshipMapper = (
    updatedDatasets: SpatialDataset[],
    updatedRelationships: DefinedRelationship[]
  ) => {
    pushUndoSnapshot('Relationship mapping', datasetsRef.current, selectedDatasetIdRef.current, definedRelationshipsRef.current);
    updateDatasets(updatedDatasets, 'Relationship mapping', true);
    definedRelationshipsRef.current = updatedRelationships;
    setDefinedRelationships(updatedRelationships);
  };

  const handleUpdateRelationships: React.Dispatch<React.SetStateAction<DefinedRelationship[]>> = (update) => {
    const previous = definedRelationshipsRef.current;
    const next = typeof update === 'function' ? update(previous) : update;
    if (next === previous) return;
    pushUndoSnapshot('Relationships updated', datasetsRef.current, selectedDatasetIdRef.current, previous);
    definedRelationshipsRef.current = next;
    setDefinedRelationships(next);
  };

  const handleAddConcatenatedDataset = (newDataset: SpatialDataset) => {
    updateDatasets(prev => [newDataset, ...prev], 'Dataset concatenated');
    setSelectedDatasetId(newDataset.id);
    setActiveTab('workspace');
  };

  const handleAddJoinedDataset = (newDataset: SpatialDataset) => {
    updateDatasets(prev => [newDataset, ...prev], 'Dataset joined');
    setSelectedDatasetId(newDataset.id);
    setActiveTab('workspace');
  };

  const handleOpenConcatenationModal = (initialSelectedIds?: string[]) => {
    if (initialSelectedIds && initialSelectedIds.length > 0) {
      setConcatenationInitialIds(initialSelectedIds);
    } else {
      setConcatenationInitialIds([]);
    }
    setIsConcatenationModalOpen(true);
  };

  const handleOpenPostgisModal = (datasetId?: string) => {
    setPostgisTargetDatasetId(datasetId || selectedDatasetId || null);
    setIsPostgisModalOpen(true);
  };

  const handleOpenJoinModal = (targetDatasetId?: string) => {
    setJoinTargetDatasetId(targetDatasetId || selectedDatasetId || null);
    setIsJoinModalOpen(true);
  };

  // Surface calculation handler - appends new column to dataset
  const handleCalculateSurfaces = (unit: SurfaceUnit = 'ha') => {
    const target = datasets.find(d => d.id === selectedDatasetId) || datasets[0];
    if (!target) return;
    const { updatedDataset } = appendSurfaceColumnToDataset(target, unit);
    updateDatasets(prev => prev.map(d => d.id === updatedDataset.id ? updatedDataset : d), 'Surface calculation');
  };

  const handleAddGeometryMetrics = (): { success: boolean; error?: string } => {
    const target = datasets.find(d => d.id === selectedDatasetId) || datasets[0];
    if (!target) return { success: false };

    try {
      const result = appendCoordinateAndLengthColumnsToDataset(target);
      if (!result) return { success: false };
      updateDatasets(
        prev => prev.map(d => d.id === result.updatedDataset.id ? result.updatedDataset : d),
        'Geometry attribute calculation'
      );
      return { success: true };
    } catch (error) {
      console.error('Geometry attribute calculation failed:', error);
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  // Synchronize preset selection
  const handleSelectPreset = (preset: PresetProfile) => {
    setSelectedPresetId(preset.id);
    setSettings(prev => ({
      ...prev,
      targetFormat: preset.targetFormat,
      targetCRS: preset.targetCRS,
      crsMode: preset.crsMode,
      namingPattern: preset.namingPattern,
    }));
  };

  // Switch to Map Preview
  const handlePreviewOnMap = (dataset: SpatialDataset) => {
    setSelectedDatasetId(dataset.id);
    setActiveTab('map');
  };

  // Update a single dataset from Pre-Flight Doctor
  const handleUpdateDataset = (updated: SpatialDataset) => {
    updateDatasets(prev => prev.map(d => d.id === updated.id ? updated : d), 'Dataset edited');
  };

  const handleOpenDatasetHistory = async (datasetId: string) => {
    setSelectedDatasetId(datasetId);
    await workspaceWritesRef.current;
    setHistoryDatasetId(datasetId);
  };

  // Build jobs from datasets (all or selective subset)
  const initializeJobsFromQueue = (onlyDatasetIds?: string[]): ConversionJob[] => {
    const targetDatasets = onlyDatasetIds && onlyDatasetIds.length > 0
      ? datasets.filter(d => onlyDatasetIds.includes(d.id))
      : datasets;

    return targetDatasets.map((d) => {
      const datasetCrsMode = d.isNonSpatial || d.geometryType === 'Unknown'
        ? 'preserve'
        : settings.crsMode;
      const outputFileName = resolveOutputFileName(
        d.name,
        settings.targetFormat,
        settings.targetCRS,
        settings.namingPattern,
        datasetCrsMode
      );

      return {
        id: `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        datasetId: d.id,
        inputDatasetName: d.originalFileName,
        inputFormat: d.format,
        sourceCRS: d.detectedCRS?.code || (datasetCrsMode === 'preserve' ? 'Not applicable' : 'Unknown'),
        targetFormat: settings.targetFormat,
        targetCRS: settings.targetCRS,
        crsMode: datasetCrsMode,
        outputFileName,
        layerName: d.name,
        status: 'queued',
        progressPercent: 0,
        stage: 'Queued',
        featuresProcessed: 0,
        logs: [],
      };
    });
  };

  // Run Batch Processing (full or selective)
  const handleStartBatch = async (onlyDatasetIds?: string[], specificJobIds?: string[]) => {
    if (datasets.length === 0 || isProcessing) return;

    cancelRequestedRef.current = false;

    let initialJobs: ConversionJob[];
    let allCurrentJobs: ConversionJob[];

    if (specificJobIds && specificJobIds.length > 0) {
      initialJobs = jobs
        .filter(j => specificJobIds.includes(j.id))
        .map(j => ({
          ...j,
          status: 'queued' as const,
          progressPercent: 0,
          stage: 'Queued',
          featuresProcessed: 0,
          logs: [],
          outputBlob: undefined,
          outputGeojson: undefined,
          error: undefined,
        }));
      allCurrentJobs = jobs.map(j => {
        const found = initialJobs.find(ij => ij.id === j.id);
        return found ? found : j;
      });
    } else {
      initialJobs = initializeJobsFromQueue(onlyDatasetIds);
      allCurrentJobs = [...initialJobs];
    }

    if (initialJobs.length === 0) return;

    setConsolidatedHandoffBlob(null);
    setConsolidatedContainerBlob(null);
    setConsolidationError(null);
    setJobs(allCurrentJobs);
    setIsProcessing(true);
    setActiveTab('monitor');

    const startTime = Date.now();
    const updatedJobs = [...allCurrentJobs];

    // Worker queue with concurrency limit
    const queue = [...initialJobs];
    const maxWorkers = Math.min(settings.maxConcurrentWorkers, queue.length);

    const worker = async () => {
      while (queue.length > 0) {
        if (cancelRequestedRef.current) break;
        const job = queue.shift();
        if (!job) break;

        const dataset = datasets.find(d => d.id === job.datasetId);
        if (!dataset) continue;

        // Apply Schema Harmonization if enabled
        let workingDataset = dataset;
        if (harmonizerConfig.enabled) {
          const harmonizedGeojson = applySchemaHarmonization(dataset.geojson, dataset.id, harmonizerConfig);
          workingDataset = {
            ...dataset,
            geojson: harmonizedGeojson,
          };
        }

        // Mark as running
        job.status = 'running';
        job.stage = 'Initializing';
        setJobs([...updatedJobs]);

        const completedJob = await executeConversionJob(
          job,
          workingDataset,
          settings,
          (pct, stage) => {
            job.progressPercent = pct;
            job.stage = stage;
            setJobs([...updatedJobs]);
          }
        );

        // Update in list
        const idx = updatedJobs.findIndex(j => j.id === job.id);
        if (idx !== -1) {
          updatedJobs[idx] = completedJob;
          setJobs([...updatedJobs]);
        }
      }
    };

    // Run pool
    const workers = Array.from({ length: maxWorkers }, () => worker());
    await Promise.all(workers);

    const jobsInThisRun = new Set(initialJobs.map((job) => job.id));
    const successfulOutputs = updatedJobs.filter((job) =>
      jobsInThisRun.has(job.id) &&
      (job.status === 'completed' || job.status === 'completed_warnings') &&
      job.outputGeojson,
    );
    if (!settings.isDryRun && successfulOutputs.length > 0) {
      updateDatasets((currentDatasets) => currentDatasets.flatMap((source) => {
        const job = successfulOutputs.find((candidate) => candidate.datasetId === source.id);
        if (!job) return [source];

        const validationIssues = source.validationIssues.filter((issue) =>
          !issue.message.toLowerCase().includes('crs') &&
          !issue.message.toLowerCase().includes('spatial reference') &&
          !issue.message.toLowerCase().includes('projection'),
        );
        const outputCrs = job.crsMode === 'preserve'
          ? source.detectedCRS
          : getCRSByCode(job.targetCRS);
        const id = settings.workspaceResultMode === 'copy'
          ? `${source.id}-copy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          : source.id;
        const processed: SpatialDataset = {
          ...source,
          id,
          name: settings.workspaceResultMode === 'copy' ? `${source.name} (processed copy)` : source.name,
          originalFileName: job.outputFileName,
          format: job.targetFormat,
          sizeBytes: job.outputSize ?? source.sizeBytes,
          featureCount: job.outputGeojson.features?.length ?? source.featureCount,
          geometryType: detectGeometryType(job.outputGeojson),
          detectedCRS: outputCrs,
          crsStatus: outputCrs ? 'verified' : 'missing',
          bounds: computeGeoJSONBounds(job.outputGeojson),
          fields: getFieldsFromGeoJSON(job.outputGeojson),
          geojson: job.outputGeojson,
          sidecars: undefined,
          rawFiles: undefined,
          gdbSourceName: undefined,
          validationIssues,
          status: validationIssues.some((issue) => issue.severity === 'error')
            ? 'invalid'
            : validationIssues.some((issue) => issue.severity === 'warning')
              ? 'warning'
              : 'ready',
        };
        return settings.workspaceResultMode === 'copy' ? [source, processed] : [processed];
      }), 'Batch processing');
    }

    setIsProcessing(false);
    const durationSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
    const batchManifest = generateBatchManifest(updatedJobs, durationSec);
    setManifest(batchManifest);

    // Generate Certified QA/QC Audit Certificate
    const report = await generateQAQCReportData(updatedJobs, datasets, durationSec);
    setQaqcReport(report);

    // Add a combined container alongside the individual job outputs.
    if (consolidationSettings.consolidateToSingleContainer) {
      try {
        const layers = updatedJobs
          .filter(j => j.outputBlob && j.outputGeojson)
          .map(j => {
            const source = datasets.find(dataset => dataset.id === j.datasetId);
            return {
              job: j,
              name: j.layerName,
              geojson: j.outputGeojson,
              crsCode: j.crsMode === 'preserve'
                ? source?.detectedCRS?.code || settings.targetCRS
                : j.targetCRS,
            };
          });

        if (layers.length > 0) {
          if (consolidationSettings.containerFormat === 'geopackage') {
            const multiGpkgBlob = await createMultiLayerGeoPackage(layers, settings.targetCRS);
            setConsolidatedContainerBlob(multiGpkgBlob);
            if (consolidationSettings.generateQgisProject) {
              const layerNames = layers.map(l => l.name);
              const gpkgName = getCombinedContainerFileName('geopackage', consolidationSettings.containerFileName);
              const qgsXml = generateQgisProjectXml(gpkgName, layerNames, settings.targetCRS);
              const bundleZip = await bundleConsolidatedHandoff(
                multiGpkgBlob,
                gpkgName,
                qgsXml,
                'OmniGeo_Project'
              );
              setConsolidatedHandoffBlob(bundleZip);
            }
          } else {
            const gdbDatasets = layers.map(({ job, name, geojson }) => {
              const source = datasets.find(dataset => dataset.id === job.datasetId);
              if (!source) throw new Error(`Source dataset for "${name}" is no longer available.`);
              const outputCRSCode = job.crsMode === 'preserve'
                ? source.detectedCRS?.code
                : job.targetCRS;
              return {
                ...source,
                name,
                geojson,
                featureCount: geojson.features?.length || 0,
                geometryType: detectGeometryType(geojson),
                detectedCRS: outputCRSCode ? getCRSByCode(outputCRSCode) || source.detectedCRS : source.detectedCRS,
                bounds: computeGeoJSONBounds(geojson),
              };
            });
            const baseName = getCombinedContainerFileName('filegdb', consolidationSettings.containerFileName)
              .replace(/\.gdb\.zip$/i, '');
            const gdbBlob = await exportDatasetsToFileGdbZip(gdbDatasets, baseName);
            setConsolidatedContainerBlob(gdbBlob);
          }
        } else {
          setConsolidationError('No completed dataset files were available to combine into a container.');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('Could not complete the combined container export:', err);
        setConsolidationError(`Could not complete the combined container export: ${message}`);
      }
    }
  };

  // Download the combined container and optional QGIS project bundle
  const handleDownloadConsolidatedHandoff = () => {
    if (!consolidatedHandoffBlob) return;
    const url = URL.createObjectURL(consolidatedHandoffBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `OmniGeo_Consolidated_Handoff_${Date.now()}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadConsolidatedContainer = () => {
    if (!consolidatedContainerBlob) return;
    const fileName = getCombinedContainerFileName(
      consolidationSettings.containerFormat,
      consolidationSettings.containerFileName
    );
    const url = URL.createObjectURL(consolidatedContainerBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Cancel Batch
  const handleCancelBatch = () => {
    cancelRequestedRef.current = true;
    setJobs(prev => prev.map(j => j.status === 'running' || j.status === 'queued' ? { ...j, status: 'cancelled', stage: 'Cancelled by user' } : j));
    setIsProcessing(false);
  };

  // Retry Failed
  const handleRetryFailed = async () => {
    const failedJobs = jobs.filter(j => j.status === 'failed');
    if (!failedJobs.length) return;

    setIsProcessing(true);
    const updatedJobs = [...jobs];

    for (const job of failedJobs) {
      const dataset = datasets.find(d => d.id === job.datasetId);
      if (!dataset) continue;

      job.status = 'running';
      job.logs = [];
      setJobs([...updatedJobs]);

      const res = await executeConversionJob(job, dataset, settings);
      const idx = updatedJobs.findIndex(j => j.id === job.id);
      if (idx !== -1) updatedJobs[idx] = res;
      setJobs([...updatedJobs]);
    }

    setIsProcessing(false);
  };

  // Export Manifest
  const handleExportManifest = (format: 'json' | 'csv') => {
    if (!manifest) return;

    let content = '';
    let mime = '';
    let filename = '';

    if (format === 'json') {
      content = JSON.stringify(manifest, null, 2);
      mime = 'application/json';
      filename = `batch_manifest_${Date.now()}.json`;
    } else {
      const headers = ['jobId', 'sourceFile', 'sourceFormat', 'sourceCRS', 'targetFormat', 'targetCRS', 'targetFile', 'status', 'featureCount', 'durationMs', 'warnings', 'errors'];
      const rows = manifest.jobs.map(j => [
        j.jobId,
        `"${j.sourceFile}"`,
        j.sourceFormat,
        j.sourceCRS,
        j.targetFormat,
        j.targetCRS,
        `"${j.targetFile}"`,
        j.status,
        j.featureCount,
        j.durationMs,
        `"${j.warnings.join('; ')}"`,
        `"${j.errors.join('; ')}"`,
      ]);
      content = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
      mime = 'text/csv';
      filename = `batch_manifest_${Date.now()}.csv`;
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const selectedDataset = datasets.find(d => d.id === selectedDatasetId) || datasets[0] || null;
  const processedJobForPreview = jobs.find(j => j.datasetId === selectedDataset?.id && j.outputGeojson) || null;

  const railMeta: RailMeta = {
    datasetCount: datasets.length,
    readyCount: datasets.filter(d => d.status === 'ready').length,
    selectedName: selectedDataset?.name ?? null,
    format: settings.targetFormat,
    crs: settings.targetCRS,
    running: jobs.filter(j => j.status === 'running' || j.status === 'queued').length,
    completed: jobs.filter(j => j.status === 'completed' || j.status === 'completed_warnings').length,
    failed: jobs.filter(j => j.status === 'failed').length,
  };

  return (
    <div className={`flex flex-col h-screen w-screen overflow-hidden font-sans antialiased transition-colors duration-200 ${
      theme === 'light' ? 'bg-white text-[#171717]' : 'bg-[#1c1c1c] text-white'
    }`}>
      <div className="flex flex-1 min-h-0">
      <SideRail activeTab={activeTab} setActiveTab={setActiveTab} meta={railMeta} />
      <div className="flex flex-1 min-w-0 flex-col">
      {/* App Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        datasetCount={datasets.length}
        readyCount={datasets.filter(d => d.status === 'ready').length}
        runningJobCount={jobs.filter(j => j.status === 'running').length}
        settings={settings}
        setSettings={setSettings}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenPythonModal={() => setIsPythonModalOpen(true)}
        onOpenSpatialDoctor={() => setIsDoctorOpen(true)}
        onOpenSchemaHarmonizer={() => setIsHarmonizerOpen(true)}
        onOpenAuditCertificate={() => setIsCertificateOpen(true)}
        hasCertificate={!!qaqcReport}
        onStartBatch={handleStartBatch}
        selectedPresetId={selectedPresetId}
        onSelectPreset={handleSelectPreset}
        onOpenConcatenationModal={() => handleOpenConcatenationModal()}
        onOpenPostgisModal={() => handleOpenPostgisModal()}
        onOpenJoinModal={() => handleOpenJoinModal()}
        onOpenPostgresReport={() => handleOpenPostgresReport()}
        onOpenRelationshipMapper={() => setIsRelationshipMapperOpen(true)}
        onOpenDataCleaning={() => handleOpenDataCleaning()}
        onOpenLicenseModal={() => setIsLicenseModalOpen(true)}
        licenseStatus={licenseStatus}
        canUndo={undoMeta.count > 0}
        undoLabel={undoMeta.label}
        undoCount={undoMeta.count}
        onUndo={handleGlobalUndo}
      />

      {workspaceStorageError && (
        <div role="alert" className="flex items-center justify-between gap-4 border-b border-rose-500/30 bg-rose-950/80 px-4 py-2 text-xs text-rose-100">
          <span>{workspaceStorageError}</span>
          <button type="button" onClick={() => setWorkspaceStorageError(null)} className="shrink-0 rounded px-2 py-1 hover:bg-white/10">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Work Area Views */}
      <main className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
        {(activeTab === 'workspace' || activeTab === 'craft') && (
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <BatchWorkspace
            datasets={datasets}
            setDatasets={setDatasets}
            settings={settings}
            setSettings={setSettings}
            consolidationSettings={consolidationSettings}
            setConsolidationSettings={setConsolidationSettings}
            selectedDatasetId={selectedDatasetId}
            setSelectedDatasetId={setSelectedDatasetId}
            onPreviewOnMap={handlePreviewOnMap}
            onOpenSpatialDoctor={() => setIsDoctorOpen(true)}
            onCalculateSurfaces={handleCalculateSurfaces}
            onOpenAggregationModal={() => setIsAggregationModalOpen(true)}
            onStartBatch={handleStartBatch}
            onOpenConcatenationModal={handleOpenConcatenationModal}
            onOpenPostgisModal={handleOpenPostgisModal}
            onOpenJoinModal={handleOpenJoinModal}
            onOpenPostgresReport={handleOpenPostgresReport}
            definedRelationships={definedRelationships}
            onOpenRelationshipMapper={() => setIsRelationshipMapperOpen(true)}
            onOpenGdbEditor={handleOpenGdbEditor}
            onAddDiscoveredGdbRelationships={handleAddDiscoveredGdbRelationships}
            onOpenDataCleaning={handleOpenDataCleaning}
            onOpenScriptStudio={handleOpenScriptStudio}
            onOpenDatasetHistory={handleOpenDatasetHistory}
            onOpenTargetCRS={() => setIsCRSModalOpen(true)}
            craftSidebarOpen={craftSidebarOpen}
            onToggleCraftSidebar={() => setCraftSidebarOpen((open) => !open)}
          />
          {craftSidebarOpen && (
            <CraftStudio
              layout="compact"
              onClose={() => setCraftSidebarOpen(false)}
              datasets={datasets}
              selectedDataset={selectedDataset}
              onSelectDataset={(dataset) => setSelectedDatasetId(dataset.id)}
              setActiveTab={setActiveTab}
              settings={settings}
              setSettings={setSettings}
              consolidationSettings={consolidationSettings}
              setConsolidationSettings={setConsolidationSettings}
              onOpenSpatialDoctor={() => setIsDoctorOpen(true)}
              onOpenSchemaHarmonizer={() => setIsHarmonizerOpen(true)}
              onOpenAuditCertificate={() => setIsCertificateOpen(true)}
              onOpenPythonModal={() => setIsPythonModalOpen(true)}
              onCalculateSurfaces={handleCalculateSurfaces}
              onAddGeometryMetrics={handleAddGeometryMetrics}
              onOpenAggregationModal={() => setIsAggregationModalOpen(true)}
              onStartBatch={handleStartBatch}
              hasCertificate={!!qaqcReport}
              onOpenConcatenationModal={() => handleOpenConcatenationModal()}
              onOpenPostgisModal={() => handleOpenPostgisModal()}
              onOpenJoinModal={() => handleOpenJoinModal()}
              onOpenPostgresReport={() => handleOpenPostgresReport()}
            />
          )}
          </div>
        )}

        {activeTab === 'explore' && (
          <ExploratoryStudio
            datasets={datasets}
            selectedDatasetId={selectedDatasetId}
            onSelectDataset={(datasetId) => setSelectedDatasetId(datasetId)}
            onOpenGdbEditor={handleOpenGdbEditor}
            onOpenDataCleaning={handleOpenDataCleaning}
            onOpenMap={(datasetId) => {
              setSelectedDatasetId(datasetId);
              setActiveTab('map');
            }}
            onGoToWorkspace={() => setActiveTab('workspace')}
          />
        )}

        {activeTab === 'dashboard' && (
          <DashboardStudio
            datasets={datasets}
            selectedDatasetId={selectedDatasetId}
            onSelectDataset={(datasetId) => setSelectedDatasetId(datasetId)}
            onOpenFullMap={(datasetId) => {
              setSelectedDatasetId(datasetId);
              setActiveTab('map');
            }}
            onGoToWorkspace={() => setActiveTab('workspace')}
            onGoToExplore={() => setActiveTab('explore')}
          />
        )}

        {activeTab === 'map' && (
          <MapPreview
            dataset={selectedDataset}
            datasets={datasets}
            onSelectDataset={(d) => setSelectedDatasetId(d.id)}
            processedJob={processedJobForPreview}
            isOverlayOpen={isCRSModalOpen || isCommandPaletteOpen || isPythonModalOpen || isDoctorOpen || isHarmonizerOpen || isCertificateOpen || isAggregationModalOpen || isRelationshipMapperOpen || isGdbEditorOpen || isDataCleaningOpen}
          />
        )}

        {activeTab === 'monitor' && (
          <JobMonitor
            jobs={jobs}
            isProcessing={isProcessing}
            onStartBatch={handleStartBatch}
            onCancelBatch={handleCancelBatch}
            onRetryFailed={handleRetryFailed}
            manifest={manifest}
            onExportManifest={handleExportManifest}
            onOpenAuditCertificate={() => setIsCertificateOpen(true)}
            hasCertificate={!!qaqcReport}
            onDownloadConsolidated={handleDownloadConsolidatedHandoff}
            hasConsolidated={!!consolidatedHandoffBlob}
            onDownloadContainer={handleDownloadConsolidatedContainer}
            hasContainer={!!consolidatedContainerBlob}
            containerFormat={consolidationSettings.containerFormat}
            consolidationError={consolidationError}
          />
        )}

        {activeTab === 'scripts' && (
          <SchemaEnrichmentStudio
            datasets={datasets}
            initialSourceDatasetId={scriptStudioSourceId}
            onGoToWorkspace={() => setActiveTab('workspace')}
            postgresSchema={postgresSchema}
            onOpenPostgresReport={() => handleOpenPostgresReport()}
          />
        )}

        {activeTab === 'showcase' && (
          <ShowcaseWebsite
            onLaunchWorkbench={(tab) => {
              if (tab === 'craft') {
                setCraftSidebarOpen(true);
                setActiveTab('workspace');
              } else {
                setActiveTab(tab || 'workspace');
              }
            }}
            onOpenConcatenation={() => handleOpenConcatenationModal()}
            onOpenPostgis={() => handleOpenPostgisModal()}
            onOpenDoctor={() => setIsDoctorOpen(true)}
            onOpenCRSModal={() => setIsCRSModalOpen(true)}
            onOpenJoin={() => handleOpenJoinModal()}
            onOpenPostgresReport={() => handleOpenPostgresReport()}
          />
        )}
      </main>
      </div>
      <RightCraftRail
        datasetCount={datasets.length}
        hasSelectedDataset={!!selectedDataset}
        hasCertificate={!!qaqcReport}
        targetCRS={settings.targetCRS}
        onOpenJoinModal={() => handleOpenJoinModal()}
        onOpenConcatenationModal={() => handleOpenConcatenationModal()}
        onOpenSchemaHarmonizer={() => setIsHarmonizerOpen(true)}
        onOpenAggregationModal={() => setIsAggregationModalOpen(true)}
        onCalculateSurfaces={() => handleCalculateSurfaces('ha')}
        onAddGeometryMetrics={() => { handleAddGeometryMetrics(); }}
        onOpenTargetCRS={() => setIsCRSModalOpen(true)}
        onOpenDataCleaning={() => handleOpenDataCleaning()}
        onOpenSpatialDoctor={() => setIsDoctorOpen(true)}
        onOpenTableEditor={() => {
          if (selectedDataset) handleOpenGdbEditor(selectedDataset.id);
        }}
        onOpenAuditCertificate={() => setIsCertificateOpen(true)}
        onOpenRelationshipMapper={() => setIsRelationshipMapperOpen(true)}
        onOpenPostgresReport={() => handleOpenPostgresReport()}
        onOpenPostgisModal={() => handleOpenPostgisModal()}
        onOpenScriptStudio={() => handleOpenScriptStudio()}
        onOpenPythonModal={() => setIsPythonModalOpen(true)}
      />
      </div>
      <StatusBar meta={railMeta} crsMode={settings.crsMode} isDryRun={settings.isDryRun} workers={settings.maxConcurrentWorkers} />

      {/* Global Command Palette (Ctrl+K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        setActiveTab={setActiveTab}
        onStartBatch={handleStartBatch}
        onSetFormat={(fmt) => setSettings(s => ({ ...s, targetFormat: fmt }))}
        onSetCRS={(code) => setSettings(s => ({ ...s, targetCRS: code }))}
        onToggleDryRun={() => setSettings(s => ({ ...s, isDryRun: !s.isDryRun }))}
        onClearDatasets={() => { updateDatasets([], 'Clear all datasets'); setSelectedDatasetId(null); setJobs([]); setConsolidatedHandoffBlob(null); setConsolidatedContainerBlob(null); setQaqcReport(null); }}
        onOpenPythonModal={() => setIsPythonModalOpen(true)}
        onOpenSpatialDoctor={() => setIsDoctorOpen(true)}
        onOpenSchemaHarmonizer={() => setIsHarmonizerOpen(true)}
        onOpenAuditCertificate={() => setIsCertificateOpen(true)}
        onOpenConcatenationModal={() => handleOpenConcatenationModal()}
        onOpenPostgisModal={() => handleOpenPostgisModal()}
        onOpenJoinModal={() => handleOpenJoinModal()}
        onOpenPostgresReport={() => handleOpenPostgresReport()}
      />

      {/* Python Architecture & Packaging Modal */}
      <PythonCoreModal
        isOpen={isPythonModalOpen}
        onClose={() => setIsPythonModalOpen(false)}
      />

      {/* CRS Modal */}
      <CRSModal
        isOpen={isCRSModalOpen}
        onClose={() => setIsCRSModalOpen(false)}
        selectedCRS={settings.targetCRS}
        onSelectCRS={(crs) => setSettings(s => ({ ...s, targetCRS: crs.code }))}
      />

      {/* Feature 1: Spatial Pre-Flight Doctor Modal */}
      <SpatialDoctorModal
        isOpen={isDoctorOpen}
        onClose={() => setIsDoctorOpen(false)}
        datasets={datasets}
        onUpdateDataset={handleUpdateDataset}
        onOpenDataCleaning={handleOpenDataCleaning}
      />

      {/* Feature 4: Visual Batch Schema Harmonizer Modal */}
      <SchemaHarmonizerModal
        isOpen={isHarmonizerOpen}
        onClose={() => setIsHarmonizerOpen(false)}
        datasets={datasets}
        config={harmonizerConfig}
        setConfig={setHarmonizerConfig}
      />

      {/* Feature 5: Certified QA/QC Audit Certificate Modal */}
      <AuditCertificateModal
        isOpen={isCertificateOpen}
        onClose={() => setIsCertificateOpen(false)}
        reportData={qaqcReport}
      />

      {/* Field Aggregation & Attribute Intelligence Modal */}
      <AggregationModal
        isOpen={isAggregationModalOpen}
        onClose={() => setIsAggregationModalOpen(false)}
        dataset={selectedDataset}
        onUpdateDataset={handleUpdateDataset}
      />

      {/* Layer Concatenation & Column Mapping Tool */}
      <ConcatenationModal
        isOpen={isConcatenationModalOpen}
        onClose={() => setIsConcatenationModalOpen(false)}
        datasets={datasets}
        onAddConcatenatedDataset={handleAddConcatenatedDataset}
        initialSelectedIds={concatenationInitialIds}
      />

      {/* PostgreSQL / PostGIS Integration Assistant */}
      <PostgisModal
        isOpen={isPostgisModalOpen}
        onClose={() => setIsPostgisModalOpen(false)}
        datasets={datasets}
        defaultDatasetId={postgisTargetDatasetId}
        onOpenPostgresReport={() => handleOpenPostgresReport()}
      />

      {/* Feature: Spatial & Attribute Join Studio Modal */}
      <JoinModal
        isOpen={isJoinModalOpen}
        onClose={() => setIsJoinModalOpen(false)}
        datasets={datasets}
        onAddJoinedDataset={handleAddJoinedDataset}
        initialTargetDatasetId={joinTargetDatasetId}
      />

      {/* Global PostgreSQL Database Architecture Report Modal */}
      <PostgresReportModal
        isOpen={isPostgresReportOpen}
        onClose={() => setIsPostgresReportOpen(false)}
        datasets={datasets}
        definedRelationships={definedRelationships}
        onSchemaImported={setPostgresSchema}
        onOpenRelationshipMapper={() => {
          setIsPostgresReportOpen(false);
          setIsRelationshipMapperOpen(true);
        }}
      />

      {/* ID Generation & Foreign Key Relationship Mapper Modal */}
      <RelationshipMapperModal
        isOpen={isRelationshipMapperOpen}
        onClose={() => setIsRelationshipMapperOpen(false)}
        datasets={datasets}
        idConfigs={idConfigs}
        setIdConfigs={setIdConfigs}
        relationships={definedRelationships}
        setRelationships={handleUpdateRelationships}
        discoveredGdbRelationships={discoveredGdbRelationships}
        onApplyToWorkspace={handleApplyRelationshipMapper}
        onOpenPostgresReport={() => {
          setIsRelationshipMapperOpen(false);
          setIsPostgresReportOpen(true);
        }}
      />

      {/* File Geodatabase (.gdb) & Attribute Table Editor Modal */}
      <GdbEditorModal
        isOpen={isGdbEditorOpen}
        onClose={() => setIsGdbEditorOpen(false)}
        dataset={datasets.find((d) => d.id === gdbEditorDatasetId) || datasets[0] || null}
        allDatasets={datasets}
        relationships={definedRelationships}
        onSaveDataset={handleUpdateDataset}
      />

      {/* Attribute Data Cleaning & Numeric Audit Modal */}
      <DataCleaningAuditModal
        isOpen={isDataCleaningOpen}
        onClose={() => setIsDataCleaningOpen(false)}
        datasets={datasets}
        initialDatasetId={dataCleaningDatasetId}
        onUpdateDataset={handleUpdateDataset}
      />

      <DatasetHistoryModal
        isOpen={historyDatasetId !== null}
        datasetId={historyDatasetId}
        datasetName={datasets.find((dataset) => dataset.id === historyDatasetId)?.name || 'Dataset'}
        onClose={() => setHistoryDatasetId(null)}
        onMoveHistory={handleMoveDatasetHistory}
        onRestoreVersion={handleRestoreDatasetVersion}
      />

      {/* Offline-First Desktop License Gate & Manager */}
      {licenseStatus && (
        <LicenseGateModal
          status={licenseStatus}
          isBlockingGate={isLicenseBlockingGate}
          isOpen={isLicenseModalOpen}
          onClose={() => setIsLicenseModalOpen(false)}
          onStatusChange={setLicenseStatus}
          isGatePreviewActive={isLicenseGatePreview}
          onToggleGatePreview={() => setIsLicenseGatePreview((v) => !v)}
        />
      )}
      {!workspaceReady && (
        <div role="status" className="fixed inset-0 z-[200] flex items-center justify-center bg-[#1c1c1c] text-sm font-medium text-stone-200">
          Restoring local workspace…
        </div>
      )}
    </div>
  );
}
