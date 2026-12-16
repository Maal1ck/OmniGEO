import React, { useRef, useState, useEffect } from 'react';
import { 
  UploadCloud, 
  MapPin, 
  FolderPlus, 
  Trash2, 
  CheckCircle2, 
  AlertTriangle, 
  AlertCircle, 
  Search, 
  Eye, 
  Database, 
  CheckSquare, 
  Square, 
  Package, 
  Stethoscope, 
  Hexagon, 
  Milestone, 
  Layers, 
  PieChart,
  FileCode,
  Sliders,
  FolderTree,
  Check,
  X,
  Info,
  Loader2,
  Play,
  Globe,
  Edit3,
  GitMerge,
  TableProperties,
  KeyRound,
  Download,
  SlidersHorizontal,
  FileCode2,
  History,
  Sparkles,
} from 'lucide-react';
import {
  SpatialDataset,
  CRSInfo,
  DefinedRelationship,
  BatchSettings,
  ConsolidationSettings,
  SupportedFormat,
} from '../types/gis';
import { parseCSV, parseGeoJSON, parseKML, parseShapefileZipOrBuffers, parseCadFile, parseGpxFile } from '../core/formatParsers';
import { parseGeoPackage, inspectGeoPackageLayers } from '../core/geoPackageParser';
import { inspectExcelWorkbook } from '../core/excelParser';
import { reprojectGeoJSON } from '../core/crsEngine';
import { computeGeoJSONBounds, detectGeometryType } from '../core/geometryValidation';
import {
  DiscoveredGdbRelationship,
  GdbInspectionResult,
  exportDatasetsToFileGdbZip,
  getUploadedFileRelativePath,
  groupFileGdbFolderUploads,
  inspectFileGdb,
  isFileGdbFolderFiles,
  isFileGdbZipArchive,
  parseFileGdbLayers,
  registerUploadedFileRelativePath,
  splitFileGdbZipBundles,
} from '../core/fileGdbEngine';
import { ExcelCoordinateModal, PendingExcelFile } from './ExcelCoordinateModal';
import { GpkgLayerModal, PendingGpkgFile } from './GpkgLayerModal';
import { GdbLayerModal } from './GdbLayerModal';
import { CRSModal } from './CRSModal';
import { useI18n } from '../core/i18n';
import { useTheme } from '../core/theme';

export interface DataTypeFilter {
  shapefile: boolean;
  geopackage: boolean;
  filegdb: boolean;
  geojson: boolean;
  kml: boolean;
  csv: boolean;
  cad: boolean;
  gpx: boolean;
  excel: boolean;
}

interface BatchWorkspaceProps {
  datasets: SpatialDataset[];
  setDatasets: React.Dispatch<React.SetStateAction<SpatialDataset[]>>;
  settings: BatchSettings;
  setSettings: React.Dispatch<React.SetStateAction<BatchSettings>>;
  consolidationSettings: ConsolidationSettings;
  setConsolidationSettings: React.Dispatch<React.SetStateAction<ConsolidationSettings>>;
  selectedDatasetId: string | null;
  setSelectedDatasetId: (id: string | null) => void;
  onPreviewOnMap: (dataset: SpatialDataset) => void;
  onOpenSpatialDoctor?: () => void;
  onCalculateSurfaces?: (unit: any) => void;
  onOpenAggregationModal?: () => void;
  onStartBatch?: (selectedDatasetIds?: string[]) => void;
  onOpenConcatenationModal?: (initialSelectedIds?: string[]) => void;
  onOpenPostgisModal?: (datasetId?: string) => void;
  onOpenJoinModal?: (datasetId?: string) => void;
  onOpenPostgresReport?: () => void;
  definedRelationships?: DefinedRelationship[];
  onOpenRelationshipMapper?: () => void;
  onOpenGdbEditor?: (datasetId: string) => void;
  onAddDiscoveredGdbRelationships?: (rels: DiscoveredGdbRelationship[]) => void;
  onOpenDataCleaning?: (datasetId?: string) => void;
  onOpenScriptStudio?: (datasetId?: string) => void;
  onOpenDatasetHistory?: (datasetId: string) => void;
  onOpenTargetCRS?: () => void;
  craftSidebarOpen?: boolean;
  onToggleCraftSidebar?: () => void;
}

export const BatchWorkspace: React.FC<BatchWorkspaceProps> = ({
  datasets,
  setDatasets,
  settings,
  setSettings,
  consolidationSettings,
  setConsolidationSettings,
  selectedDatasetId,
  setSelectedDatasetId,
  onPreviewOnMap,
  onOpenSpatialDoctor,
  onOpenAggregationModal,
  onStartBatch,
  onOpenConcatenationModal,
  onOpenPostgisModal,
  onOpenJoinModal,
  onOpenPostgresReport,
  definedRelationships = [],
  onOpenRelationshipMapper,
  onOpenGdbEditor,
  onAddDiscoveredGdbRelationships,
  onOpenDataCleaning,
  onOpenScriptStudio,
  onOpenDatasetHistory,
  onOpenTargetCRS,
  craftSidebarOpen = false,
  onToggleCraftSidebar,
}) => {
  const { t, lang } = useI18n();
  const { theme } = useTheme();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterFormat, setFilterFormat] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessingFiles, setIsProcessingFiles] = useState(false);
  const [isExportingGdbZip, setIsExportingGdbZip] = useState(false);
  const [fileProcessingError, setFileProcessingError] = useState<string | null>(null);
  const [scanSuccessMessage, setScanSuccessMessage] = useState<string | null>(null);

  // Excel manual mapping modal state
  const [isExcelModalOpen, setIsExcelModalOpen] = useState(false);
  const [pendingExcelFile, setPendingExcelFile] = useState<PendingExcelFile | null>(null);

  // GeoPackage layer isolation modal state
  const [isGpkgModalOpen, setIsGpkgModalOpen] = useState(false);
  const [pendingGpkgFile, setPendingGpkgFile] = useState<PendingGpkgFile | null>(null);

  // File Geodatabase (.gdb / .gdb.zip) layer isolation queue state
  const [pendingGdbQueue, setPendingGdbQueue] = useState<{
    info: GdbInspectionResult;
    sourceInput: File | File[];
  }[]>([]);

  // CRS calibration modal states
  const [crsModalTarget, setCrsModalTarget] = useState<SpatialDataset | null>(null);
  const [isSingleCrsModalOpen, setIsSingleCrsModalOpen] = useState(false);
  const [isBatchCrsModalOpen, setIsBatchCrsModalOpen] = useState(false);

  const handleOpenCRSModalForDataset = (dataset: SpatialDataset) => {
    setCrsModalTarget(dataset);
    setIsSingleCrsModalOpen(true);
  };

  const buildCRSUpdatedDataset = (dataset: SpatialDataset, selectedCrs: CRSInfo): SpatialDataset => {
    if (dataset.isNonSpatial || dataset.geometryType === 'Unknown') {
      throw new Error(`${dataset.name} has no spatial geometry to reassign or reproject.`);
    }
    if (settings.crsMode === 'preserve') {
      throw new Error('Choose "Assign CRS only" or "Reproject coordinates" before changing a dataset CRS.');
    }

    let geojson = dataset.geojson;
    if (settings.crsMode === 'reproject') {
      const sourceCrs = dataset.detectedCRS?.code;
      if (!sourceCrs) {
        throw new Error(`${dataset.name} has no known source CRS. Assign its correct CRS before reprojecting.`);
      }
      const result = reprojectGeoJSON(dataset.geojson, sourceCrs, selectedCrs.code);
      const transformError = result.warnings.find((warning) => warning.startsWith('Coordinate transform error:'));
      if (transformError) throw new Error(`${dataset.name}: ${transformError}`);
      geojson = result.geojson;
    }

    const validationIssues = dataset.validationIssues.filter((issue) =>
      !issue.message.toLowerCase().includes('crs') &&
      !issue.message.toLowerCase().includes('spatial reference') &&
      !issue.message.toLowerCase().includes('projection'),
    );
    return {
      ...dataset,
      geojson,
      detectedCRS: selectedCrs,
      crsStatus: 'verified',
      bounds: computeGeoJSONBounds(geojson),
      geometryType: detectGeometryType(geojson),
      validationIssues,
      status: validationIssues.some((issue) => issue.severity === 'error')
        ? 'invalid'
        : validationIssues.some((issue) => issue.severity === 'warning')
          ? 'warning'
          : 'ready',
    };
  };

  const applyCRSUpdates = (updatedDatasets: SpatialDataset[]) => {
    if (settings.workspaceResultMode === 'copy') {
      const copies = updatedDatasets.map((dataset, index) => ({
        ...dataset,
        id: `${dataset.id}-crs-copy-${Date.now()}-${index}`,
        name: `${dataset.name} (CRS copy)`,
        originalFileName: `${dataset.name}_crs_copy`,
        rawFiles: undefined,
        sidecars: undefined,
      }));
      setDatasets((current) => [...copies, ...current]);
      if (copies[0]) setSelectedDatasetId(copies[0].id);
    } else {
      const updatesById = new Map(updatedDatasets.map((dataset) => [dataset.id, dataset]));
      setDatasets((current) => current.map((dataset) => updatesById.get(dataset.id) || dataset));
    }
  };

  const handleApplyCRSToDataset = (selectedCrs: CRSInfo) => {
    if (!crsModalTarget) return;
    try {
      applyCRSUpdates([buildCRSUpdatedDataset(crsModalTarget, selectedCrs)]);
      setSettings((current) => ({ ...current, targetCRS: selectedCrs.code }));
      setFileProcessingError(null);
      setIsSingleCrsModalOpen(false);
      setCrsModalTarget(null);
    } catch (error) {
      setFileProcessingError(error instanceof Error ? error.message : String(error));
      setIsSingleCrsModalOpen(false);
      setCrsModalTarget(null);
    }
  };

  const handleBatchApplyCRS = (selectedCrs: CRSInfo) => {
    try {
      const selectedDatasets = datasets.filter((dataset) => selectedIds.has(dataset.id) && !dataset.isNonSpatial);
      const updates = selectedDatasets.map((dataset) => buildCRSUpdatedDataset(dataset, selectedCrs));
      if (updates.length === 0) throw new Error('Select at least one spatial dataset to change its CRS.');
      applyCRSUpdates(updates);
      setSettings((current) => ({ ...current, targetCRS: selectedCrs.code }));
      setFileProcessingError(null);
      setIsBatchCrsModalOpen(false);
    } catch (error) {
      setFileProcessingError(error instanceof Error ? error.message : String(error));
      setIsBatchCrsModalOpen(false);
    }
  };

  // Subfolder confirmation modal state
  const [pendingFolderImport, setPendingFolderImport] = useState<{
    files: File[];
    folderName: string;
    rootFilesCount: number;
    subfolderFilesCount: number;
    subfolderCount: number;
  } | null>(null);
  const [alwaysPromptSubfolders, setAlwaysPromptSubfolders] = useState<boolean>(true);

  // Ingestion settings: choice of data types & subfolder recursion
  const [dataTypes, setDataTypes] = useState<DataTypeFilter>({
    shapefile: true,
    geopackage: true,
    filegdb: true,
    geojson: true,
    kml: true,
    csv: true,
    cad: true,
    gpx: true,
    excel: true,
  });
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(true);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);

  // Close filter dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(e.target as Node)) {
        setIsFilterMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Filter datasets for display table
  const filteredDatasets = datasets.filter((d) => {
    const matchesSearch = d.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.detectedCRS?.code || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.tableComment || '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesFormat = filterFormat === 'all' || d.format === filterFormat;
    const matchesStatus = filterStatus === 'all' || d.status === filterStatus;
    return matchesSearch && matchesFormat && matchesStatus;
  });

  // Calculate summary metrics
  const totalFeatures = datasets.reduce((sum, d) => sum + d.featureCount, 0);
  const totalSizeBytes = datasets.reduce((sum, d) => sum + d.sizeBytes, 0);
  const warningCount = datasets.filter(d => d.status === 'warning').length;
  const errorCount = datasets.filter(d => d.status === 'invalid').length;
  const activeTypesCount = Object.values(dataTypes).filter(Boolean).length;

  // Toggle single data type filter
  const toggleDataType = (key: keyof DataTypeFilter) => {
    setDataTypes(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllDataTypes = (enable: boolean) => {
    setDataTypes({
      shapefile: enable,
      geopackage: enable,
      filegdb: enable,
      geojson: enable,
      kml: enable,
      csv: enable,
      cad: enable,
      gpx: enable,
      excel: enable,
    });
  };

  /**
   * Recursive directory reader for drag-and-dropped folders
   */
  const extractFilesFromDataTransfer = async (dataTransfer: DataTransfer): Promise<File[]> => {
    const files: File[] = [];
    const items = Array.from(dataTransfer.items || []);

    const traverseEntry = async (entry: any, path = ''): Promise<void> => {
      if (!entry) return;
      if (entry.isFile) {
        const file: File = await new Promise((resolve, reject) => entry.file(resolve, reject));
        const relativePath = path ? `${path}/${file.name}` : file.name;
        registerUploadedFileRelativePath(file, relativePath);
        files.push(file);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readAllEntries = async (): Promise<any[]> => {
          const result: any[] = [];
          let batch: any[] = [];
          do {
            batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
            result.push(...batch);
          } while (batch.length > 0);
          return result;
        };
        const entries = await readAllEntries();
        for (const child of entries) {
          await traverseEntry(child, path ? `${path}/${entry.name}` : entry.name);
        }
      }
    };

    const entries = items
      .map(item => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null))
      .filter(Boolean);

    if (entries.length > 0) {
      for (const entry of entries) {
        await traverseEntry(entry);
      }
    } else if (dataTransfer.files) {
      files.push(...Array.from(dataTransfer.files));
    }

    return files;
  };

  /**
   * Main file processing pipeline with folder awareness & data type filters
   */
  const handleFiles = async (
    files: FileList | File[], 
    isFolderSource = false,
    forcedRecursive?: boolean
  ) => {
    const rawList = Array.from(files);
    if (rawList.length === 0) return;

    // Detect unsupported geodatabase containers or empty .gdb directory stubs dropped without traversal
    const unsupportedGdbErrors: string[] = [];
    for (const f of rawList) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.geodatabase')) {
        unsupportedGdbErrors.push(`${f.name}: Mobile Geodatabase (.geodatabase SQLite) is not yet supported; export to .gpkg or uncompressed .gdb/.gdb.zip.`);
      } else if (lower.endsWith('.mdb')) {
        unsupportedGdbErrors.push(`${f.name}: Legacy Personal Geodatabase (.mdb Microsoft Access) is not supported in browser environments; convert to .gdb or .gpkg in QGIS/ArcGIS.`);
      } else if (lower.endsWith('.gdb') && f.size === 0 && !getUploadedFileRelativePath(f).includes('/')) {
        unsupportedGdbErrors.push(`${f.name}: Your browser passed the folder stub without its internal .gdbtable files. Click "Select Folder" to pick ${f.name} or compress it as .gdb.zip.`);
      }
    }

    // If folder ingestion and forced choice is not predetermined, check for subfolders
    if (isFolderSource && forcedRecursive === undefined) {
      let rootCount = 0;
      let subfolderCount = 0;
      const subfolderDirs = new Set<string>();

      for (const file of rawList) {
        const relPath = getUploadedFileRelativePath(file);
        const lowerBase = relPath.split('/').pop()?.toLowerCase() || '';
        if (relPath.toLowerCase().includes('__macosx/') || lowerBase.startsWith('._') || lowerBase === '.ds_store') {
          continue;
        }
        const slashCount = (relPath.match(/\//g) || []).length;
        if (slashCount > 1) {
          subfolderCount++;
          const lastSlash = relPath.lastIndexOf('/');
          if (lastSlash >= 0) subfolderDirs.add(relPath.slice(0, lastSlash));
        } else {
          rootCount++;
        }
      }

      const hasOnlyGdbSubfolders =
        isFileGdbFolderFiles(rawList) &&
        subfolderDirs.size > 0 &&
        Array.from(subfolderDirs).every((dir) => /(^|\/)[^/]+\.gdb($|\/)/i.test(dir));

      // If nested subfolders were found and prompting is enabled, open the choice modal
      if (subfolderCount > 0 && alwaysPromptSubfolders && !hasOnlyGdbSubfolders) {
        const firstRel = getUploadedFileRelativePath(rawList[0]);
        const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Selected Directory';

        setPendingFolderImport({
          files: rawList,
          folderName,
          rootFilesCount: rootCount,
          subfolderFilesCount: subfolderCount,
          subfolderCount: subfolderDirs.size,
        });
        return;
      }
    }

    const effectiveRecursive = forcedRecursive !== undefined ? forcedRecursive : includeSubfolders;

    setIsProcessingFiles(true);
    setFileProcessingError(null);
    setScanSuccessMessage(null);

    const newDatasets: SpatialDataset[] = [];
    const fileErrors: string[] = [...unsupportedGdbErrors];
    const subfolderSet = new Set<string>();

    // Filter files based on user-selected data types and subfolder depth
    const eligibleFiles: File[] = [];

    for (const file of rawList) {
      const relPath = getUploadedFileRelativePath(file);
      const isInsideGdbDir = /(^|\/)[^/]+\.gdb\//i.test(relPath);

      // Skip macOS / OS metadata junk
      const lowerBase = (relPath.split('/').pop() || '').toLowerCase();
      if (
        relPath.toLowerCase().includes('__macosx/') ||
        lowerBase.startsWith('._') ||
        lowerBase === '.ds_store' ||
        lowerBase === 'thumbs.db'
      ) {
        continue;
      }

      // Handle subfolder filtering (preserve .gdb bundle contents inside root/picked gdb directories)
      if (isFolderSource && !effectiveRecursive && relPath.includes('/') && !isInsideGdbDir) {
        const slashCount = (relPath.match(/\//g) || []).length;
        if (slashCount > 1) {
          continue;
        }
      }

      const lastSlash = relPath.lastIndexOf('/');
      if (lastSlash >= 0) {
        subfolderSet.add(relPath.slice(0, lastSlash));
      }

      const fileName = lastSlash >= 0 ? relPath.slice(lastSlash + 1) : relPath;
      const lowerName = fileName.toLowerCase();
      const lastDot = fileName.lastIndexOf('.');
      const ext = lastDot >= 0 ? fileName.slice(lastDot).toLowerCase() : '';

      // Check against selected data types
      const isZipArchive = ext === '.zip' || lowerName.endsWith('.gdb.zip');
      const isGdbPart =
        isInsideGdbDir ||
        ext === '.gdbtable' ||
        ext === '.gdbtablx' ||
        ext === '.cdf' ||
        lowerName === 'gdb' ||
        lowerName === 'timestamps' ||
        lowerName.endsWith('.gdb.zip');
      const isShapePart = ['.shp', '.shx', '.dbf', '.prj', '.cpg', '.sbn', '.sbx'].includes(ext);
      const isGpkg = ext === '.gpkg';
      const isGeoJson = ['.geojson', '.json'].includes(ext);
      const isKml = ['.kml', '.kmz'].includes(ext);
      const isCsv = ['.csv'].includes(ext);
      const isCad = ['.dwg', '.dxf'].includes(ext);
      const isGpx = ext === '.gpx';
      const isExcel = ['.xlsx', '.xls'].includes(ext);

      if (isZipArchive && !dataTypes.shapefile && !dataTypes.filegdb) continue;
      if (!isZipArchive && isGdbPart && !dataTypes.filegdb) continue;
      if (isShapePart && !dataTypes.shapefile) continue;
      if (isGpkg && !dataTypes.geopackage) continue;
      if (isGeoJson && !dataTypes.geojson) continue;
      if (isKml && !dataTypes.kml) continue;
      if (isCsv && !dataTypes.csv) continue;
      if (isCad && !dataTypes.cad) continue;
      if (isGpx && !dataTypes.gpx) continue;
      if (isExcel && !dataTypes.excel) continue;

      if (
        !isZipArchive &&
        !isGdbPart &&
        !isShapePart &&
        !isGpkg &&
        !isGeoJson &&
        !isKml &&
        !isCsv &&
        !isCad &&
        !isGpx &&
        !isExcel
      ) {
        continue;
      }

      eligibleFiles.push(file);
    }

    if (eligibleFiles.length === 0) {
      setFileProcessingError(
        unsupportedGdbErrors.length > 0
          ? unsupportedGdbErrors.join('\n')
          : t.workspace.noMatchingFilesInFolder
      );
      setIsProcessingFiles(false);
      return;
    }

    // Separate File Geodatabase folder bundles from individual / shapefile-sidecar files
    const { gdbBundles, remainingFiles } = dataTypes.filegdb
      ? groupFileGdbFolderUploads(eligibleFiles)
      : { gdbBundles: [], remainingFiles: eligibleFiles };

    // Group remaining files by directory path + base name to match Shapefile sidecars
    const sidecarGroups: Record<string, { [ext: string]: File }> = {};

    for (const file of remainingFiles) {
      const relPath = (file as any).webkitRelativePath || file.name;
      const lastSlash = relPath.lastIndexOf('/');
      const dirPrefix = lastSlash >= 0 ? relPath.slice(0, lastSlash) : '';
      const fileName = lastSlash >= 0 ? relPath.slice(lastSlash + 1) : relPath;
      const lastDot = fileName.lastIndexOf('.');
      const ext = lastDot >= 0 ? fileName.slice(lastDot).toLowerCase() : '';
      const baseName = lastDot >= 0 ? fileName.slice(0, lastDot) : fileName;
      const groupKey = dirPrefix ? `${dirPrefix}/${baseName}` : baseName;

      if (['.shp', '.shx', '.dbf', '.prj', '.cpg', '.sbn', '.sbx'].includes(ext)) {
        if (!sidecarGroups[groupKey]) sidecarGroups[groupKey] = {};
        sidecarGroups[groupKey][ext] = file;
      }
    }

    try {
      // 1. Ingest grouped .gdb folders / loose .gdbtable sets
      for (const bundle of gdbBundles) {
        try {
          const info = await inspectFileGdb(bundle.files);
          if (info.discoveredRelationships.length > 0 && onAddDiscoveredGdbRelationships) {
            onAddDiscoveredGdbRelationships(info.discoveredRelationships);
          }
          if (info.layers.length > 1) {
            setPendingGdbQueue(prev => [...prev, { info, sourceInput: bundle.files }]);
          } else if (info.layers.length === 1) {
            const parsed = await parseFileGdbLayers(bundle.files);
            newDatasets.push(...parsed.datasets);
            if (parsed.discoveredRelationships.length > 0 && onAddDiscoveredGdbRelationships) {
              onAddDiscoveredGdbRelationships(parsed.discoveredRelationships);
            }
          } else {
            fileErrors.push(`${bundle.name}: No readable layers or attribute tables found inside File Geodatabase.`);
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          fileErrors.push(`${bundle.name}: ${message}`);
        }
      }

      // 2. Ingest individual files & .zip archives
      for (let i = 0; i < remainingFiles.length; i++) {
        const file = remainingFiles[i];
        const relPath = (file as any).webkitRelativePath || file.name;
        const lastSlash = relPath.lastIndexOf('/');
        const dirPrefix = lastSlash >= 0 ? relPath.slice(0, lastSlash) : '';
        const fileName = lastSlash >= 0 ? relPath.slice(lastSlash + 1) : relPath;
        const lowerName = fileName.toLowerCase();
        const lastDot = fileName.lastIndexOf('.');
        const ext = lastDot >= 0 ? fileName.slice(lastDot).toLowerCase() : '';
        const baseName = lastDot >= 0 ? fileName.slice(0, lastDot) : fileName;
        const groupKey = dirPrefix ? `${dirPrefix}/${baseName}` : baseName;
        const displayName = dirPrefix ? `${dirPrefix}/${fileName}` : file.name;

        // Skip non-.shp sidecars from creating individual rows (they are merged into the .shp dataset)
        if (['.shx', '.dbf', '.prj', '.cpg', '.sbn', '.sbx'].includes(ext)) {
          if (!sidecarGroups[groupKey]?.['.shp']) {
            fileErrors.push(`${displayName}: please ensure the companion .shp file is also included.`);
          }
          continue;
        }

        try {
          if (ext === '.shp') {
            const group = sidecarGroups[groupKey] || {};
            const shpFile = file;
            const shxFile = group['.shx'];
            const dbfFile = group['.dbf'];
            const prjFile = group['.prj'];
            const cpgFile = group['.cpg'];

            const JSZip = (await import('jszip')).default;
            const zip = new JSZip();
            zip.file(`${baseName}.shp`, await shpFile.arrayBuffer());
            if (shxFile) zip.file(`${baseName}.shx`, await shxFile.arrayBuffer());
            if (dbfFile) zip.file(`${baseName}.dbf`, await dbfFile.arrayBuffer());
            if (prjFile) zip.file(`${baseName}.prj`, await prjFile.text());
            if (cpgFile) zip.file(`${baseName}.cpg`, await cpgFile.text());

            const zipBuf = await zip.generateAsync({ type: 'arraybuffer' });
            const datasets = await parseShapefileZipOrBuffers(zipBuf, displayName, file.size);

            datasets.forEach(dataset => {
              dataset.sidecars = [
                { name: `${baseName}.shp`, extension: '.shp', size: shpFile.size, present: true, required: true },
                { name: `${baseName}.shx`, extension: '.shx', size: shxFile?.size || 0, present: !!shxFile, required: true },
                { name: `${baseName}.dbf`, extension: '.dbf', size: dbfFile?.size || 0, present: !!dbfFile, required: true },
                { name: `${baseName}.prj`, extension: '.prj', size: prjFile?.size || 0, present: !!prjFile, required: false },
                { name: `${baseName}.cpg`, extension: '.cpg', size: cpgFile?.size || 0, present: !!cpgFile, required: false },
              ];

              if (!shxFile || !dbfFile) {
                dataset.validationIssues.push({
                  severity: 'warning',
                  code: 'MISSING_SIDECAR',
                  message: `Incomplete Shapefile bundle: Missing ${!shxFile ? '.shx index ' : ''}${!dbfFile ? '.dbf attributes' : ''}.`,
                });
                dataset.status = 'warning';
              }

              newDatasets.push(dataset);
            });
          } else if (ext === '.zip' || lowerName.endsWith('.gdb.zip')) {
            if (dataTypes.filegdb && (lowerName.endsWith('.gdb.zip') || (await isFileGdbZipArchive(file)))) {
              const zipBundles = await splitFileGdbZipBundles(file);
              for (const zb of zipBundles) {
                const info = await inspectFileGdb(zb.sourceInput);
                if (info.discoveredRelationships.length > 0 && onAddDiscoveredGdbRelationships) {
                  onAddDiscoveredGdbRelationships(info.discoveredRelationships);
                }
                if (info.layers.length > 1) {
                  setPendingGdbQueue(prev => [...prev, { info, sourceInput: zb.sourceInput }]);
                } else if (info.layers.length === 1) {
                  const parsed = await parseFileGdbLayers(zb.sourceInput);
                  newDatasets.push(...parsed.datasets);
                  if (parsed.discoveredRelationships.length > 0 && onAddDiscoveredGdbRelationships) {
                    onAddDiscoveredGdbRelationships(parsed.discoveredRelationships);
                  }
                } else {
                  fileErrors.push(`${zb.name}: No readable layers found in File Geodatabase archive.`);
                }
              }
            } else if (dataTypes.shapefile && ext === '.zip') {
              const buf = await file.arrayBuffer();
              const datasets = await parseShapefileZipOrBuffers(buf, displayName, file.size);
              newDatasets.push(...datasets);
            }
          } else if (ext === '.geojson' || ext === '.json') {
            const text = await file.text();
            const dataset = parseGeoJSON(text, displayName, file.size);
            newDatasets.push(dataset);
          } else if (ext === '.gpkg') {
            const buf = await file.arrayBuffer();
            const gpkgLayers = await inspectGeoPackageLayers(buf);
            if (gpkgLayers.length > 1) {
              setPendingGpkgFile({
                file,
                buffer: buf,
                displayName,
                fileSize: file.size,
                layers: gpkgLayers,
              });
              setIsGpkgModalOpen(true);
            } else {
              const gpkgDatasets = await parseGeoPackage(buf, displayName, file.size);
              newDatasets.push(...gpkgDatasets);
            }
          } else if (ext === '.csv') {
            const text = await file.text();
            const dataset = parseCSV(text, displayName, file.size);
            newDatasets.push(dataset);
          } else if (ext === '.kml') {
            const text = await file.text();
            const dataset = parseKML(text, displayName, file.size);
            newDatasets.push(dataset);
          } else if (ext === '.kmz') {
            const JSZip = (await import('jszip')).default;
            const archive = await JSZip.loadAsync(await file.arrayBuffer());
            const kmlFile = Object.values(archive.files).find(
              entry => !entry.dir && entry.name.toLowerCase().endsWith('.kml'),
            );
            if (!kmlFile) throw new Error('The KMZ archive does not contain a KML file.');
            newDatasets.push(parseKML(await kmlFile.async('text'), displayName, file.size));
          } else if (ext === '.dwg' || ext === '.dxf') {
            const buf = await file.arrayBuffer();
            const dataset = await parseCadFile(buf, displayName, file.size);
            newDatasets.push(dataset);
          } else if (ext === '.gpx') {
            const text = await file.text();
            const dataset = parseGpxFile(text, displayName, file.size);
            newDatasets.push(dataset);
          } else if (ext === '.xlsx' || ext === '.xls') {
            const buf = await file.arrayBuffer();
            const result = inspectExcelWorkbook(buf, displayName);
            // If the workbook has multiple sheets, always allow isolating specific sheets
            if (result.sheetNames.length > 1) {
              setPendingExcelFile({
                file,
                buffer: buf,
                sheetNames: result.sheetNames,
                selectedSheet: result.selectedSheet,
                headers: result.headers,
                previewRows: result.previewRows,
                detectedXCol: result.detectedXCol,
                detectedYCol: result.detectedYCol,
                totalRowCount: result.totalRowCount,
              });
              setIsExcelModalOpen(true);
            } else if (result.dataset && !result.needsManualMapping) {
              newDatasets.push(result.dataset);
            } else {
              setPendingExcelFile({
                file,
                buffer: buf,
                sheetNames: result.sheetNames,
                selectedSheet: result.selectedSheet,
                headers: result.headers,
                previewRows: result.previewRows,
                detectedXCol: result.detectedXCol,
                detectedYCol: result.detectedYCol,
                totalRowCount: result.totalRowCount,
              });
              setIsExcelModalOpen(true);
            }
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          fileErrors.push(`${displayName}: ${message}`);
        }
      }

      if (newDatasets.length > 0) {
        setDatasets(prev => [...prev, ...newDatasets]);
        if (!selectedDatasetId && newDatasets[0]) {
          setSelectedDatasetId(newDatasets[0].id);
        }

        const folderCount = Math.max(1, subfolderSet.size);
        const summaryText = t.workspace.folderScanSummary
          .replace('{count}', String(newDatasets.length))
          .replace('{folders}', String(folderCount));
        setScanSuccessMessage(summaryText);
        setTimeout(() => setScanSuccessMessage(null), 5000);
      }

      if (fileErrors.length > 0) {
        setFileProcessingError(fileErrors.join('\n'));
      }
    } finally {
      setIsProcessingFiles(false);
    }
  };

  // Drag and Drop handling (supports dropped files and dropped folders)
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer) {
      const extractedFiles = await extractFilesFromDataTransfer(e.dataTransfer);
      await handleFiles(extractedFiles, true);
    }
  };

  // Selection
  const toggleSelectAll = () => {
    if (selectedIds.size === filteredDatasets.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredDatasets.map(d => d.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
  };

  const removeSelected = () => {
    setDatasets(prev => prev.filter(d => !selectedIds.has(d.id)));
    setSelectedIds(new Set());
    if (selectedDatasetId && selectedIds.has(selectedDatasetId)) {
      setSelectedDatasetId(null);
    }
  };

  const clearAll = () => {
    setDatasets([]);
    setSelectedIds(new Set());
    setSelectedDatasetId(null);
  };

  const renderGeometryIcon = (type: string) => {
    switch (type) {
      case 'Polygon':
      case 'MultiPolygon':
        return <Hexagon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
      case 'Point':
      case 'MultiPoint':
        return <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
      case 'LineString':
      case 'MultiLineString':
        return <Milestone className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
      default:
        return <Layers className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden bg-[#0D1413]">
      {/* Hidden inputs for file and directory selection */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".shp,.shx,.dbf,.prj,.cpg,.geojson,.json,.kml,.kmz,.csv,.gpkg,.zip,.gdb,.gdbtable,.gdbtablx,.gdb.zip,.dwg,.dxf,.gpx,.xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = '';
          void handleFiles(files, false);
        }}
      />

      <input
        ref={folderInputRef}
        type="file"
        // @ts-expect-error webkitdirectory is standard in HTML5 directory ingestion
        webkitdirectory=""
        directory=""
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = '';
          void handleFiles(files, true);
        }}
      />

      {/* Workspace Header Toolbar */}
      <div className={`relative z-40 px-4 py-2.5 border-b backdrop-blur-md flex flex-wrap items-center justify-between gap-3 ${
        theme === 'light' ? 'border-[#D4DFD3] bg-white/90' : 'border-stone-800/80 bg-[#101917]/90'
      }`}>
        {/* Left: Summary Metrics */}
        <div className="flex items-center space-x-4">
          <div>
            <div className="flex items-center space-x-2">
              <h1 className={`text-sm font-display font-bold tracking-tight flex items-center space-x-2 ${
                theme === 'light' ? 'text-stone-900' : 'text-[#F4F8F2]'
              }`}>
                <Database className="w-4 h-4 text-amber-500" />
                <span>{t.workspace.queueTitle}</span>
              </h1>
              <span className={`text-xs font-mono font-semibold px-2 py-0.5 rounded-md border ${
                theme === 'light' ? 'bg-[#FBE6CA] text-amber-900 border-amber-300' : 'bg-amber-950/70 text-amber-300 border border-amber-700/50'
              }`}>
                {datasets.length} {t.workspace.filesCount}
              </span>
            </div>
            <p className={`text-xs mt-0.5 font-mono ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>
              <span>{totalFeatures.toLocaleString()} {t.workspace.totalFeatures}</span>
              <span className={`mx-1.5 ${theme === 'light' ? 'text-stone-400' : 'text-stone-600'}`}>·</span>
              <span>{(totalSizeBytes / (1024 * 1024)).toFixed(2)} MB {t.workspace.totalSize}</span>
              {warningCount > 0 && (
                <>
                  <span className={`mx-1.5 ${theme === 'light' ? 'text-stone-400' : 'text-stone-600'}`}>·</span>
                  <span className={`${theme === 'light' ? 'text-amber-700' : 'text-amber-400'} font-semibold`}>{warningCount} {t.workspace.warningsCount}</span>
                </>
              )}
              {errorCount > 0 && (
                <>
                  <span className={`mx-1.5 ${theme === 'light' ? 'text-stone-400' : 'text-stone-600'}`}>·</span>
                  <span className={`${theme === 'light' ? 'text-rose-700' : 'text-rose-400'} font-semibold`}>{errorCount} {t.workspace.invalidCount}</span>
                </>
              )}
            </p>
          </div>
        </div>

        {/* Right: Actions & Ingestion Triggers */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onToggleCraftSidebar && (
            <button
              type="button"
              onClick={onToggleCraftSidebar}
              aria-expanded={craftSidebarOpen}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                craftSidebarOpen
                  ? theme === 'light'
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-amber-700/60 bg-amber-950/40 text-amber-300'
                  : theme === 'light'
                    ? 'border-[#D4DFD3] bg-white text-stone-700 hover:bg-[#EBF3E8]'
                    : 'border-stone-800 bg-[#121D1B] text-stone-300 hover:bg-[#182623]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{lang === 'fr' ? 'Crafts' : 'Craft tools'}</span>
            </button>
          )}

          {/* 3. Ingestion Filters & Data Types Dropdown */}
          <div className="relative z-50" ref={filterMenuRef}>
            <button
              onClick={() => setIsFilterMenuOpen(!isFilterMenuOpen)}
              title="Configure data types and subfolder scanning"
              className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                isFilterMenuOpen || activeTypesCount < 9 || !includeSubfolders
                  ? theme === 'light'
                    ? 'bg-[#FBE6CA] border-[#F3AA56] text-[#8B3315] font-bold shadow-xs'
                    : 'bg-amber-950/50 border-amber-600/60 text-amber-300 font-semibold'
                  : theme === 'light'
                    ? 'bg-white border-[#D4DFD3] text-stone-800 hover:bg-[#EBF3E8] hover:text-stone-950 shadow-xs'
                    : 'bg-[#121D1B] border-stone-800 text-stone-300 hover:bg-[#182623]'
              }`}
            >
              <Sliders className={`w-3.5 h-3.5 ${theme === 'light' ? 'text-amber-700' : 'text-amber-400'}`} />
              <span>{t.workspace.filterDataTypes}</span>
              <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                theme === 'light' ? 'bg-[#E2E9E0] text-stone-800 font-bold' : 'bg-stone-800/90 text-stone-300'
              }`}>
                {activeTypesCount}/9
              </span>
            </button>

            {isFilterMenuOpen && (
              <div
                className={`absolute right-0 top-full mt-2 w-72 max-h-[calc(100dvh-8rem)] overflow-y-auto overscroll-contain rounded-2xl border p-4 shadow-2xl z-50 animate-in fade-in-0 zoom-in-95 duration-100 ${
                  theme === 'light'
                    ? 'bg-white border-[#D4DFD3] text-stone-900 shadow-stone-400/25'
                    : 'bg-[#101917] border-stone-800 text-stone-200 shadow-stone-950/80'
                }`}
              >
                <div className={`flex items-center justify-between pb-2 border-b ${theme === 'light' ? 'border-[#E1E8DF]' : 'border-stone-800/80'}`}>
                  <span className={`font-display font-bold text-xs flex items-center space-x-1.5 ${theme === 'light' ? 'text-amber-800' : 'text-amber-400'}`}>
                    <Sliders className="w-3.5 h-3.5" />
                    <span>{t.workspace.filterDataTypes}</span>
                  </span>
                  <div className="flex items-center space-x-2 text-[10px] font-mono">
                    <button
                      onClick={() => setAllDataTypes(true)}
                      className={`${theme === 'light' ? 'text-stone-600 hover:text-amber-800' : 'text-stone-400 hover:text-amber-300'} underline cursor-pointer`}
                    >
                      All
                    </button>
                    <span className={theme === 'light' ? 'text-stone-400' : 'text-stone-600'}>·</span>
                    <button
                      onClick={() => setAllDataTypes(false)}
                      className={`${theme === 'light' ? 'text-stone-600 hover:text-amber-800' : 'text-stone-400 hover:text-amber-300'} underline cursor-pointer`}
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {/* Data Types Checkboxes */}
                <div className="py-2.5 space-y-1.5 max-h-60 overflow-y-auto">
                  {[
                    { key: 'filegdb' as const, label: 'File Geodatabase (.gdb / .gdb.zip)', desc: 'GDAL-compatible export; extract the .gdb.zip before opening in ArcGIS Pro' },
                    { key: 'geopackage' as const, label: 'GeoPackage (.gpkg)', desc: 'OGC Vector SQLite Database' },
                    { key: 'shapefile' as const, label: 'ESRI Shapefile (.shp / .zip)', desc: 'Bundled .shp, .shx, .dbf, .prj' },
                    { key: 'cad' as const, label: 'AutoCAD CAD (.dwg / .dxf)', desc: 'Engineering & surveying drawings' },
                    { key: 'gpx' as const, label: 'GPS Exchange (.gpx)', desc: 'GPS waypoints, tracks, and routes' },
                    { key: 'excel' as const, label: 'Excel Spreadsheet (.xlsx / .xls)', desc: 'Spatial Lon/Lat or non-spatial attribute tables' },
                    { key: 'geojson' as const, label: 'GeoJSON (.geojson, .json)', desc: 'RFC 7946 Standard' },
                    { key: 'kml' as const, label: 'Google Earth KML / KMZ', desc: 'Placemarks & boundaries' },
                    { key: 'csv' as const, label: 'CSV Table (.csv)', desc: 'Spatial coordinates or non-spatial attribute tables' },
                  ].map(item => (
                    <label
                      key={item.key}
                      className={`flex items-start space-x-2.5 cursor-pointer p-1.5 rounded-lg transition-colors ${
                        theme === 'light' ? 'hover:bg-[#EBF3E8]' : 'hover:bg-stone-800/40'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={dataTypes[item.key]}
                        onChange={() => toggleDataType(item.key)}
                        className={`mt-0.5 rounded text-amber-600 focus:ring-amber-500/40 cursor-pointer ${
                          theme === 'light' ? 'border-[#8DAC9D] bg-white' : 'border-stone-700 bg-[#0C1312]'
                        }`}
                      />
                      <div className="text-left">
                        <div className={`text-xs font-semibold ${theme === 'light' ? 'text-stone-900' : 'text-stone-200'}`}>{item.label}</div>
                        <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>{item.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>

                {/* Subfolder Toggle */}
                <div className={`pt-2 border-t ${theme === 'light' ? 'border-[#E1E8DF]' : 'border-stone-800/80'}`}>
                  <label className={`flex items-center justify-between cursor-pointer p-1.5 rounded-lg transition-colors ${
                    theme === 'light' ? 'hover:bg-[#EBF3E8]' : 'hover:bg-stone-800/40'
                  }`}>
                    <div className="text-left">
                      <div className={`text-xs font-semibold flex items-center space-x-1.5 ${theme === 'light' ? 'text-stone-900' : 'text-stone-200'}`}>
                        <FolderTree className={`w-3.5 h-3.5 ${theme === 'light' ? 'text-amber-700' : 'text-amber-400'}`} />
                        <span>{t.workspace.includeSubfolders}</span>
                      </div>
                      <div className={`text-[10px] ${theme === 'light' ? 'text-stone-500' : 'text-stone-400'}`}>
                        {includeSubfolders ? 'Scans all nested directory levels' : 'Scans only the root folder level'}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={includeSubfolders}
                      onChange={(e) => setIncludeSubfolders(e.target.checked)}
                      className={`rounded text-amber-600 focus:ring-amber-500/40 cursor-pointer ${
                        theme === 'light' ? 'border-[#8DAC9D] bg-white' : 'border-stone-700 bg-[#0C1312]'
                      }`}
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {datasets.length > 0 && (
            <>
              <button
                type="button"
                disabled={isExportingGdbZip}
                onClick={async () => {
                  const targetList = selectedIds.size > 0
                    ? datasets.filter(d => selectedIds.has(d.id))
                    : datasets;
                  if (targetList.length === 0) return;
                  setIsExportingGdbZip(true);
                  try {
                    const blob = await exportDatasetsToFileGdbZip(
                      targetList,
                      'omnigeo_geodatabase',
                      definedRelationships
                    );
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'omnigeo_geodatabase.gdb.zip';
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                  } finally {
                    setIsExportingGdbZip(false);
                  }
                }}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer disabled:opacity-50 ${
                  theme === 'light'
                    ? 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-300'
                    : 'bg-sky-950/40 hover:bg-sky-900/50 text-sky-300 border-sky-700/50'
                }`}
                title={selectedIds.size > 0
                  ? (lang === 'fr'
                    ? `Exporter ${selectedIds.size} couche(s) sélectionnée(s) dans une archive File Geodatabase`
                    : `Export ${selectedIds.size} selected layer(s) into one File Geodatabase ZIP archive`)
                  : (lang === 'fr'
                    ? 'Exporter toutes les couches de l’espace de travail dans une archive File Geodatabase'
                    : 'Export all workspace layers into one File Geodatabase ZIP archive')}
              >
                {isExportingGdbZip ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-sky-500" />
                )}
                <span>
                  {selectedIds.size > 0
                    ? (lang === 'fr'
                      ? `Une archive .gdb.zip · ${selectedIds.size} sélectionnée(s)`
                      : `One .gdb.zip · ${selectedIds.size} selected`)
                    : (lang === 'fr' ? 'Une archive .gdb.zip · tout' : 'One .gdb.zip · all layers')}
                </span>
              </button>

              {selectedIds.size > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-700/40 bg-emerald-950/20 p-1.5">
                  {onStartBatch && (
                    <button
                      type="button"
                      onClick={() => onStartBatch(Array.from(selectedIds))}
                      className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-display font-bold text-white shadow-sm transition-colors hover:bg-emerald-500 active:scale-[0.98]"
                      title="Run batch processing only on the checked datasets"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>Process Selected ({selectedIds.size})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsBatchCrsModalOpen(true)}
                    className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                      theme === 'light'
                        ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-300 font-bold'
                        : 'bg-amber-950/50 hover:bg-amber-900/60 text-amber-300 border-amber-700/60 font-semibold'
                    }`}
                    title={settings.crsMode === 'reproject'
                      ? 'Reproject all checked datasets to the selected target CRS'
                      : 'Assign the selected CRS to all checked datasets without changing coordinates'}
                  >
                    <Globe className="w-3.5 h-3.5 text-amber-500" />
                    <span>{settings.crsMode === 'reproject' ? 'Reproject' : 'Assign CRS'} ({selectedIds.size})</span>
                  </button>

                  <button
                    type="button"
                    onClick={removeSelected}
                    className="flex items-center space-x-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-rose-950/50 text-rose-300 border border-rose-800/60 hover:bg-rose-900/50 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t.workspace.removeSelected} ({selectedIds.size})</span>
                  </button>
                </div>
              )}
              <button
                onClick={clearAll}
                className="flex items-center space-x-1 px-3 py-1.5 rounded-xl text-xs font-medium text-stone-400 hover:text-stone-200 hover:bg-stone-800/60 transition-colors"
              >
                <span>Clear All</span>
              </button>
            </>
          )}
        </div>
      </div>

      {datasets.length > 0 && (
        <section className={`mx-3 mt-2 rounded-xl border p-3 ${
          theme === 'light' ? 'border-[#D4DFD3] bg-white' : 'border-stone-800 bg-[#101917]'
        }`}>
          <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className={`text-sm font-display font-bold ${theme === 'light' ? 'text-stone-900' : 'text-stone-100'}`}>
                Workspace processing
              </h2>
              <p className={`mt-1 text-xs ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>
                Apply conversions to the workspace or create a copy. Original files on disk are never overwritten.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedDatasetId && onOpenDatasetHistory && (
                <button
                  type="button"
                  onClick={() => onOpenDatasetHistory(selectedDatasetId)}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-800 hover:bg-[#EBF3E8]' : 'border-stone-700 bg-[#0C1312] text-stone-200 hover:bg-stone-800'}`}
                >
                  <History className="h-3.5 w-3.5" />
                  Version history
                </button>
              )}
              <button
                type="button"
                onClick={() => onStartBatch?.(selectedIds.size ? Array.from(selectedIds) : undefined)}
                disabled={!onStartBatch || datasets.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Apply to {selectedIds.size ? `${selectedIds.size} selected` : 'all datasets'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
            <label className="space-y-1">
              <span className={`block text-[10px] font-semibold uppercase tracking-wide ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>Output format</span>
              <select
                value={settings.targetFormat}
                onChange={(event) => setSettings((current) => ({ ...current, targetFormat: event.target.value as SupportedFormat }))}
                className={`w-full rounded-lg border px-2.5 py-2 text-xs ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-900' : 'border-stone-700 bg-[#0C1312] text-stone-100'}`}
              >
                {[
                  ['geopackage', 'GeoPackage'],
                  ['filegdb', 'File Geodatabase'],
                  ['shapefile', 'Shapefile'],
                  ['geojson', 'GeoJSON'],
                  ['kml', 'KML'],
                  ['csv', 'CSV'],
                  ['cad', 'CAD'],
                  ['gpx', 'GPX'],
                  ['excel', 'Excel'],
                  ['flatgeobuf', 'FlatGeobuf'],
                ].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>

            <div className="space-y-1">
              <span className={`block text-[10px] font-semibold uppercase tracking-wide ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>Target CRS</span>
              <button
                type="button"
                onClick={onOpenTargetCRS}
                className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-mono ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-900 hover:bg-[#EBF3E8]' : 'border-stone-700 bg-[#0C1312] text-stone-100 hover:bg-stone-800'}`}
              >
                {settings.targetCRS}
              </button>
            </div>

            <label className="space-y-1">
              <span className={`block text-[10px] font-semibold uppercase tracking-wide ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>Coordinate operation</span>
              <select
                value={settings.crsMode}
                onChange={(event) => setSettings((current) => ({ ...current, crsMode: event.target.value as BatchSettings['crsMode'] }))}
                className={`w-full rounded-lg border px-2.5 py-2 text-xs ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-900' : 'border-stone-700 bg-[#0C1312] text-stone-100'}`}
              >
                <option value="reproject">Reproject coordinates</option>
                <option value="assign">Assign CRS only</option>
                <option value="preserve">Preserve current CRS</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className={`block text-[10px] font-semibold uppercase tracking-wide ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>Workspace result</span>
              <select
                value={settings.workspaceResultMode}
                onChange={(event) => setSettings((current) => ({ ...current, workspaceResultMode: event.target.value as BatchSettings['workspaceResultMode'] }))}
                className={`w-full rounded-lg border px-2.5 py-2 text-xs ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-900' : 'border-stone-700 bg-[#0C1312] text-stone-100'}`}
              >
                <option value="replace">Update selected dataset</option>
                <option value="copy">Create processed copy</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className={`block text-[10px] font-semibold uppercase tracking-wide ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>Output name pattern</span>
              <input
                value={settings.namingPattern}
                onChange={(event) => setSettings((current) => ({ ...current, namingPattern: event.target.value }))}
                className={`w-full rounded-lg border px-2.5 py-2 text-xs ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-900' : 'border-stone-700 bg-[#0C1312] text-stone-100'}`}
              />
            </label>
          </div>

          <label className={`mt-2 inline-flex items-center gap-2 text-xs ${theme === 'light' ? 'text-stone-700' : 'text-stone-300'}`}>
            <input
              type="checkbox"
              checked={settings.isDryRun}
              onChange={(event) => setSettings((current) => ({ ...current, isDryRun: event.target.checked }))}
              className="rounded border-stone-500 text-amber-600 focus:ring-amber-500"
            />
            Validate only (do not change the workspace)
          </label>

          <div className={`mt-2 border-t pt-2 ${theme === 'light' ? 'border-[#E1E8DF]' : 'border-stone-800'}`}>
            <label className={`inline-flex items-center gap-2 text-xs font-medium ${theme === 'light' ? 'text-stone-700' : 'text-stone-300'}`}>
              <input
                type="checkbox"
                checked={consolidationSettings.consolidateToSingleContainer}
                onChange={(event) => setConsolidationSettings((current) => ({
                  ...current,
                  consolidateToSingleContainer: event.target.checked,
                }))}
                className="rounded border-stone-500 text-amber-600 focus:ring-amber-500"
              />
              Also create one combined container download
            </label>
            {consolidationSettings.consolidateToSingleContainer && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select
                  aria-label="Combined container format"
                  value={consolidationSettings.containerFormat}
                  onChange={(event) => {
                    const containerFormat = event.target.value as ConsolidationSettings['containerFormat'];
                    setConsolidationSettings((current) => ({
                      ...current,
                      containerFormat,
                      containerFileName: `${current.containerFileName.replace(/(?:\.gdb\.zip|\.gpkg)$/i, '') || 'consolidated_delivery'}${containerFormat === 'geopackage' ? '.gpkg' : '.gdb.zip'}`,
                    }));
                  }}
                  className={`rounded-lg border px-2.5 py-2 text-xs ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-900' : 'border-stone-700 bg-[#0C1312] text-stone-100'}`}
                >
                  <option value="geopackage">Combined GeoPackage</option>
                  <option value="filegdb">Combined File Geodatabase</option>
                </select>
                <input
                  aria-label="Combined output filename"
                  value={consolidationSettings.containerFileName}
                  onChange={(event) => setConsolidationSettings((current) => ({
                    ...current,
                    containerFileName: event.target.value,
                  }))}
                  className={`min-w-52 rounded-lg border px-2.5 py-2 text-xs ${theme === 'light' ? 'border-[#D4DFD3] bg-white text-stone-900' : 'border-stone-700 bg-[#0C1312] text-stone-100'}`}
                />
                {consolidationSettings.containerFormat === 'geopackage' && (
                  <label className={`inline-flex items-center gap-2 text-xs ${theme === 'light' ? 'text-stone-700' : 'text-stone-300'}`}>
                    <input
                      type="checkbox"
                      checked={consolidationSettings.generateQgisProject}
                      onChange={(event) => setConsolidationSettings((current) => ({
                        ...current,
                        generateQgisProject: event.target.checked,
                      }))}
                      className="rounded border-stone-500 text-amber-600 focus:ring-amber-500"
                    />
                    Include QGIS project
                  </label>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Active Ingestion Progress Bar Banner */}
      {isProcessingFiles && (
        <div role="status" className="mx-5 mt-3 rounded-xl border border-amber-600/50 bg-amber-950/40 px-4 py-2.5 text-xs text-amber-200 animate-in fade-in-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2 font-medium">
              <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
              <span>Scanning directories &amp; parsing geospatial vector datasets...</span>
            </div>
            <span className="font-mono text-[10px] text-amber-400 font-bold uppercase tracking-wider animate-pulse">
              Active Ingestion
            </span>
          </div>
          <div className="w-full h-1.5 bg-stone-900 rounded-full mt-2 overflow-hidden border border-amber-900/60 p-0.5">
            <div className="h-full bg-gradient-to-r from-amber-600 via-amber-400 to-orange-400 animate-pulse rounded-full w-2/3" />
          </div>
        </div>
      )}

      {/* Ingestion Success Feedback Banner */}
      {scanSuccessMessage && (
        <div role="status" className="mx-5 mt-3 rounded-xl border border-emerald-700/60 bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-200 animate-in fade-in-0 slide-in-from-top-1">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{scanSuccessMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setScanSuccessMessage(null)}
              className="text-emerald-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Processing Error Alert */}
      {fileProcessingError && (
        <div role="alert" className="mx-5 mt-3 rounded-xl border border-rose-700/60 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <p className="font-semibold">{t.workspace.uploadErrorTitle}</p>
                <pre className="mt-1 whitespace-pre-wrap font-sans text-rose-200/90">{fileProcessingError}</pre>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFileProcessingError(null)}
              className="shrink-0 rounded px-2 py-1 text-rose-200 hover:bg-rose-900/60"
            >
              {t.workspace.dismissUploadError}
            </button>
          </div>
        </div>
      )}

      {/* Main Drag-and-Drop Area & Table Layout */}
      <div className="relative z-10 flex-1 flex flex-col p-3 overflow-hidden gap-3">
        {/* Elevated Drag and Drop Dropzone with Ingestion Filters & Actions */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-xl p-3 transition-all text-center ${
            isDragging
              ? 'border-amber-400 bg-amber-950/40 glow-amber'
              : theme === 'light'
                ? 'border-[#C2D2C2] hover:border-amber-600 bg-white/70 hover:bg-[#FDFAF7]'
                : 'border-stone-800/90 hover:border-amber-600/50 bg-[#111A18]/60 hover:bg-[#141F1D]/70'
          }`}
        >
          <div className="flex flex-col lg:flex-row items-center justify-between gap-4 max-w-5xl mx-auto">
            {/* Left: Dropzone illustration & description */}
            <div 
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center space-x-3.5 text-left cursor-pointer group"
              title={t.workspace.selectFiles}
            >
              <div className={`p-3 rounded-xl border shadow-inner shrink-0 transition-transform group-hover:scale-105 ${
                theme === 'light'
                  ? 'bg-[#FBE6CA] text-amber-800 border-amber-300'
                  : 'bg-amber-950/70 text-amber-400 border-amber-700/50'
              }`}>
                <UploadCloud className="w-6 h-6" />
              </div>
              <div>
                <p className={`text-sm font-display font-semibold transition-colors ${
                  theme === 'light' ? 'text-stone-900 group-hover:text-amber-800' : 'text-[#F4F8F2] group-hover:text-amber-300'
                }`}>
                  {t.workspace.dropzoneTitle}
                </p>
                <p className={`text-xs mt-0.5 ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>
                  {t.workspace.dropzoneSubtitle}
                </p>
              </div>
            </div>

            {/* Center: Direct Manual File & Folder Ingestion Buttons (Sole Ingestion Action Center) */}
            <div className="flex items-center space-x-2.5 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                disabled={isProcessingFiles}
                title={t.workspace.selectFiles}
                className={`flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-display font-bold border transition-all shadow-sm active:scale-95 disabled:opacity-50 cursor-pointer ${
                  theme === 'light'
                    ? 'bg-white hover:bg-[#EBF3E8] text-stone-900 border-[#C2D2C2]'
                    : 'bg-[#1B2B28] hover:bg-[#223531] text-stone-200 hover:text-white border-stone-700/80'
                }`}
              >
                {isProcessingFiles ? (
                  <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin" />
                ) : (
                  <FileCode className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span>{t.workspace.selectFiles}</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  folderInputRef.current?.click();
                }}
                disabled={isProcessingFiles}
                title={t.workspace.selectFolder}
                className="flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-display font-bold bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-500 hover:to-amber-600 text-stone-950 shadow-md shadow-amber-950/40 transition-all active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {isProcessingFiles ? (
                  <Loader2 className="w-3.5 h-3.5 text-stone-950 animate-spin" />
                ) : (
                  <FolderTree className="w-3.5 h-3.5 text-stone-950" />
                )}
                <span>{isProcessingFiles ? t.common.loading : t.workspace.selectFolder}</span>
              </button>

              <button
                type="button"
                onClick={() => setIncludeSubfolders(!includeSubfolders)}
                title={includeSubfolders ? "Subfolders: Scanning ALL nested subdirectories. Click to scan root only." : "Subfolders: Scanning ROOT folder only. Click to include subfolders."}
                className={`flex items-center space-x-1 px-3 py-2 rounded-xl text-xs font-mono font-medium border transition-all ${
                  includeSubfolders
                    ? theme === 'light'
                      ? 'bg-[#EBF7EE] text-emerald-800 border-emerald-300 font-bold'
                      : 'bg-emerald-950/60 text-emerald-300 border-emerald-600/50 font-semibold'
                    : theme === 'light'
                      ? 'bg-stone-100 text-stone-700 border-stone-300'
                      : 'bg-[#1B2B28] text-stone-400 border-stone-700'
                }`}
              >
                <FolderTree className="w-3.5 h-3.5 shrink-0" />
                <span>Subfolders:</span>
                <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                  includeSubfolders ? 'bg-emerald-600 text-white' : 'bg-stone-700 text-stone-200'
                }`}>
                  {includeSubfolders ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            {/* Right: Interactive Format Toggle Pills (Click to enable/disable data types) */}
            <div className="flex items-center flex-wrap gap-1.5 text-[11px] font-mono">
              {[
                { key: 'filegdb' as const, label: 'FGDB', color: 'border-sky-600/40 text-sky-300' },
                { key: 'shapefile' as const, label: 'SHP', color: 'border-amber-600/40 text-amber-300' },
                { key: 'geopackage' as const, label: 'GPKG', color: 'border-amber-700/40 text-amber-200' },
                { key: 'cad' as const, label: 'DWG/DXF', color: 'border-blue-600/40 text-blue-300' },
                { key: 'gpx' as const, label: 'GPX', color: 'border-teal-600/40 text-teal-300' },
                { key: 'excel' as const, label: 'XLSX', color: 'border-emerald-500/40 text-emerald-300' },
                { key: 'geojson' as const, label: 'GEOJSON', color: 'border-emerald-600/40 text-emerald-300' },
                { key: 'kml' as const, label: 'KML', color: 'border-orange-600/40 text-orange-300' },
                { key: 'csv' as const, label: 'CSV', color: 'border-stone-700 text-stone-300' },
              ].map(chip => {
                const isEnabled = dataTypes[chip.key];
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleDataType(chip.key);
                    }}
                    title={`Click to ${isEnabled ? 'exclude' : 'include'} ${chip.label} files`}
                    className={`flex items-center space-x-1 px-2 py-0.5 rounded-md border transition-all ${
                      isEnabled
                        ? `bg-amber-950/50 ${chip.color} shadow-xs font-bold`
                        : 'bg-stone-900/60 border-stone-800 text-stone-600 opacity-60 line-through'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${isEnabled ? 'bg-amber-400' : 'bg-stone-600'}`} />
                    <span>{chip.label}</span>
                  </button>
                );
              })}

            </div>
          </div>
        </div>

        {/* Filter and Search Bar */}
        {datasets.length > 0 && (
          <div className={`flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-xl border transition-all ${
            theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-stone-900/80 border-stone-800'
          }`}>
            {/* Search */}
            <div className="relative min-w-[260px]">
              <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${
                theme === 'light' ? 'text-stone-400' : 'text-stone-400'
              }`} />
              <input
                type="text"
                placeholder={t.workspace.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`w-full rounded-lg pl-9 pr-3 py-1.5 text-xs transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500/40 border ${
                  theme === 'light'
                    ? 'bg-white border-[#C0D2C1] text-stone-900 placeholder-stone-500 focus:border-amber-600'
                    : 'bg-[#0D1413] border-stone-800 text-stone-100 placeholder-stone-500 focus:border-amber-500'
                }`}
              />
            </div>

            {/* Filter buttons */}
            <div className={`flex items-center space-x-3 text-xs ${
              theme === 'light' ? 'text-stone-600' : 'text-stone-400'
            }`}>
              <div className="flex items-center space-x-1.5 flex-wrap">
                <span className="text-[11px] font-mono text-stone-500 uppercase">Format:</span>
                {(['all', 'filegdb', 'shapefile', 'geopackage', 'cad', 'gpx', 'excel', 'geojson', 'kml', 'csv'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => setFilterFormat(fmt)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors ${
                      filterFormat === fmt
                        ? 'bg-amber-600 text-white font-bold shadow-xs'
                        : theme === 'light'
                        ? 'text-stone-700 hover:text-stone-950 hover:bg-[#E4EAE2]'
                        : 'text-stone-400 hover:text-stone-200 hover:bg-stone-800'
                    }`}
                  >
                    {fmt === 'all' ? t.workspace.allFormats : fmt === 'filegdb' ? 'FGDB' : fmt.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className={`h-4 w-px ${theme === 'light' ? 'bg-[#CCD9CB]' : 'bg-stone-800'}`} />

              <div className="flex items-center space-x-1.5">
                <span className="text-[11px] font-mono text-stone-500 uppercase">Status:</span>
                {(['all', 'ready', 'warning', 'invalid'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setFilterStatus(st)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize transition-colors ${
                      filterStatus === st
                        ? theme === 'light'
                          ? 'bg-amber-100 text-amber-900 font-bold border border-amber-300'
                          : 'bg-stone-750 text-amber-300 font-semibold border border-stone-700'
                        : theme === 'light'
                        ? 'text-stone-700 hover:text-stone-950 hover:bg-[#E4EAE2]'
                        : 'text-stone-400 hover:text-stone-200 hover:bg-stone-800'
                    }`}
                  >
                    {st === 'all' ? t.workspace.allStatuses : st}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Datasets Table */}
        <div className={`flex-1 overflow-y-auto rounded-2xl border transition-all ${
          theme === 'light'
            ? 'border-[#D4DFD3] bg-white shadow-xs'
            : 'border-stone-800/90 bg-stone-900/30 backdrop-blur-sm'
        }`}>
          {filteredDatasets.length > 0 ? (
            <table className="w-full text-left text-xs border-collapse">
              <thead className={`sticky top-0 z-10 font-semibold uppercase tracking-wider text-[11px] border-b ${
                theme === 'light'
                  ? 'bg-[#F0F6ED] border-[#D4DFD3] text-stone-700'
                  : 'bg-[#101917] border-stone-800 text-stone-400'
              }`}>
                <tr>
                  <th className="py-3 px-3.5 w-8">
                    <button onClick={toggleSelectAll} className="text-stone-400 hover:text-stone-200">
                      {selectedIds.size === filteredDatasets.length && filteredDatasets.length > 0 ? (
                        <CheckSquare className="w-4 h-4 text-amber-500" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  </th>
                  <th className="py-3 px-3.5">{t.workspace.colName}</th>
                  <th className="py-3 px-3.5">{t.workspace.colFormat}</th>
                  <th className="py-3 px-3.5">Geometry</th>
                  <th className="py-3 px-3.5">{t.workspace.colFeatures}</th>
                  <th className="py-3 px-3.5">{t.workspace.colCrs}</th>
                  <th className="py-3 px-3.5">{t.workspace.colSize}</th>
                  <th className="py-3 px-3.5">{t.workspace.colStatus}</th>
                  <th className="py-3 px-3.5 text-right">{t.workspace.colActions}</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${theme === 'light' ? 'divide-[#E5EBE3]' : 'divide-stone-800/70'}`}>
                {filteredDatasets.map((d) => {
                  const isSelected = selectedIds.has(d.id);
                  const isTarget = selectedDatasetId === d.id;

                  return (
                    <tr
                      key={d.id}
                      onClick={() => setSelectedDatasetId(d.id)}
                      className={`cursor-pointer transition-colors ${
                        isTarget
                          ? theme === 'light'
                            ? 'bg-amber-100/70 text-stone-900 font-medium'
                            : 'bg-amber-950/30 text-amber-200'
                          : theme === 'light'
                          ? 'hover:bg-[#F4F8F2] text-stone-800'
                          : 'hover:bg-stone-800/40 text-stone-300'
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-2.5 px-3.5" onClick={(e) => e.stopPropagation()}>
                        <button onClick={() => toggleSelectOne(d.id)}>
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-amber-500" />
                          ) : (
                            <Square className="w-4 h-4 text-stone-400" />
                          )}
                        </button>
                      </td>

                      {/* Name */}
                      <td className={`py-2.5 px-3.5 font-sans font-medium ${
                        theme === 'light' ? 'text-stone-900' : 'text-stone-200'
                      }`}>
                        <div className="flex items-center space-x-2">
                          <Package className="w-4 h-4 text-amber-500 shrink-0" />
                          <div className="min-w-0">
                            <span className={`block truncate max-w-[280px] font-medium ${
                              theme === 'light' ? 'text-stone-900' : 'text-[#F4F8F2]'
                            }`} title={d.name}>
                              {d.name}
                            </span>
                            {d.tableComment && (
                              <span className={`block truncate max-w-[280px] text-[10px] font-mono ${
                                theme === 'light' ? 'text-stone-500' : 'text-stone-400'
                              }`} title={d.tableComment}>
                                {d.tableComment}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Format & Sidecars */}
                      <td className="py-2.5 px-3.5 font-sans">
                        <div className="flex items-center space-x-1.5 flex-wrap">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase border ${
                            d.format === 'filegdb'
                              ? theme === 'light'
                                ? 'bg-sky-50 text-sky-900 border-sky-300'
                                : 'bg-sky-950/60 text-sky-300 border-sky-700/60'
                              : theme === 'light'
                              ? 'bg-[#E3EAE1] text-stone-800 border-[#C8D7C8]'
                              : 'bg-stone-800 text-stone-200 border-stone-700'
                          }`}>
                            {d.format === 'filegdb' ? 'FGDB' : d.format}
                          </span>
                          {d.isNonSpatial && (
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${
                              theme === 'light'
                                ? 'bg-stone-100 text-stone-700 border-stone-300'
                                : 'bg-stone-800 text-stone-400 border-stone-700'
                            }`}>
                              TABLE
                            </span>
                          )}
                          {/* Sidecar indicators for shapefiles */}
                          {d.sidecars && d.sidecars.map((sc) => (
                            <span
                              key={sc.extension}
                              title={`${sc.name}: ${sc.present ? 'Present' : 'Missing'}`}
                              className={`text-[9px] font-mono px-1 py-0.2 rounded border flex items-center space-x-0.5 ${
                                sc.present
                                  ? theme === 'light'
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                    : 'bg-emerald-950/50 border-emerald-600/40 text-emerald-300'
                                  : sc.required
                                  ? theme === 'light'
                                    ? 'bg-rose-50 border-rose-300 text-rose-800 animate-pulse'
                                    : 'bg-rose-950/60 border-rose-600/60 text-rose-300 animate-pulse'
                                  : theme === 'light'
                                  ? 'bg-stone-100 border-stone-300 text-stone-500'
                                  : 'bg-stone-800 border-stone-700 text-stone-500'
                              }`}
                            >
                              <span className={`w-1 h-1 rounded-full ${sc.present ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                              <span>{sc.extension}</span>
                            </span>
                          ))}
                        </div>
                      </td>

                      {/* Geometry */}
                      <td className={`py-2.5 px-3.5 font-sans ${theme === 'light' ? 'text-stone-700' : 'text-stone-300'}`}>
                        <div className="flex items-center space-x-1.5">
                          {renderGeometryIcon(d.geometryType)}
                          <span className={`text-[11px] ${theme === 'light' ? 'text-stone-800 font-medium' : 'text-stone-200'}`}>
                            {d.geometryType}
                          </span>
                        </div>
                      </td>

                      {/* Feature Count */}
                      <td className={`py-2.5 px-3.5 font-mono tabular-nums ${
                        theme === 'light' ? 'text-stone-900 font-medium' : 'text-stone-200'
                      }`}>
                        {d.featureCount.toLocaleString()}
                      </td>

                      {/* Interactive CRS */}
                      <td className="py-2.5 px-3.5" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenCRSModalForDataset(d)}
                            title={`CRS: ${d.detectedCRS?.code || 'None'} - ${d.detectedCRS?.name || 'Missing'}\nStatus: ${d.crsStatus}\nClick to calibrate or reassign.`}
                            className={`group inline-flex items-center space-x-1.5 font-mono text-xs px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
                              d.crsStatus === 'verified'
                                ? theme === 'light'
                                  ? 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100 hover:border-emerald-500 shadow-2xs'
                                  : 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60 hover:bg-emerald-900/60 hover:border-emerald-500 shadow-2xs'
                                : d.crsStatus === 'assumed'
                                ? theme === 'light'
                                  ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 hover:border-amber-500 shadow-2xs'
                                  : 'bg-amber-950/60 text-amber-300 border-amber-700/60 hover:bg-amber-900/60 hover:border-amber-500 shadow-2xs'
                                : theme === 'light'
                                ? 'bg-rose-50 text-rose-900 border-rose-300 hover:bg-rose-100 hover:border-rose-500 shadow-2xs animate-pulse font-bold'
                                : 'bg-rose-950/70 text-rose-300 border-rose-600/70 hover:bg-rose-900/70 hover:border-rose-500 shadow-2xs animate-pulse font-bold'
                            }`}
                          >
                            <Globe className={`w-3.5 h-3.5 shrink-0 ${
                              d.crsStatus === 'verified'
                                ? 'text-emerald-500'
                                : d.crsStatus === 'assumed'
                                ? 'text-amber-500'
                                : 'text-rose-500'
                            }`} />
                            <span className="font-semibold">
                              {d.detectedCRS?.code || 'Assign CRS'}
                            </span>
                            {d.detectedCRS?.name && (
                              <span className="hidden xl:inline text-[10px] opacity-75 max-w-[130px] truncate" title={d.detectedCRS.name}>
                                · {d.detectedCRS.name}
                              </span>
                            )}
                            <Edit3 className="w-2.5 h-2.5 opacity-40 group-hover:opacity-100 transition-opacity ml-0.5" />
                          </button>
                          <span
                            title={`CRS Status: ${d.crsStatus} (${d.crsStatus === 'verified' ? 'Verified Projection' : d.crsStatus === 'assumed' ? 'Assumed Fallback' : 'Missing CRS'})`}
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              d.crsStatus === 'verified'
                                ? 'bg-emerald-500 ring-2 ring-emerald-500/20'
                                : d.crsStatus === 'assumed'
                                ? 'bg-amber-500 ring-2 ring-amber-500/20'
                                : 'bg-rose-500 ring-2 ring-rose-500/20'
                            }`}
                          />
                        </div>
                      </td>

                      {/* Size */}
                      <td className={`py-2.5 px-3.5 font-mono text-[11px] tabular-nums ${
                        theme === 'light' ? 'text-stone-600' : 'text-stone-400'
                      }`}>
                        {(d.sizeBytes / 1024).toFixed(1)} KB
                      </td>

                      {/* Validation Status */}
                      <td className="py-2.5 px-3.5 font-sans">
                        {d.status === 'ready' ? (
                          <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-950/50 text-emerald-300 border border-emerald-600/40">
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                            <span>Valid</span>
                          </span>
                        ) : d.status === 'warning' ? (
                          <span
                            className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[11px] font-medium bg-amber-950/50 text-amber-300 border border-amber-600/40 cursor-help"
                            title={d.validationIssues.map(i => i.message).join('\n')}
                          >
                            <AlertTriangle className="w-3 h-3 text-amber-400" />
                            <span>Warning</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center space-x-1 px-2 py-0.5 rounded text-[11px] font-medium bg-rose-950/50 text-rose-300 border border-rose-600/40 cursor-help"
                            title={d.validationIssues.map(i => i.message).join('\n')}
                          >
                            <AlertCircle className="w-3 h-3 text-rose-400" />
                            <span>Invalid</span>
                          </span>
                        )}
                      </td>

                      {/* Quick Analytical & Map Actions */}
                      <td className="py-2.5 px-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end space-x-1.5">
                          {onOpenGdbEditor && (
                            <button
                              onClick={() => {
                                setSelectedDatasetId(d.id);
                                onOpenGdbEditor(d.id);
                              }}
                              title={lang === 'fr' ? 'Editer table / attributs / commentaire (.gdb)' : 'Edit table attributes, schema, & .gdb metadata'}
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-sky-400 transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {onOpenAggregationModal && (
                            <button
                              onClick={() => {
                                setSelectedDatasetId(d.id);
                                onOpenAggregationModal();
                              }}
                              title="Aggregate fields by category"
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-orange-400 transition-colors"
                            >
                              <PieChart className="w-4 h-4" />
                            </button>
                          )}
                          {onOpenDataCleaning && (
                            <button
                              onClick={() => {
                                setSelectedDatasetId(d.id);
                                onOpenDataCleaning(d.id);
                              }}
                              title={lang === 'fr' ? 'Auditer & nettoyer nombres, casse et separateurs' : 'Audit & clean malformed numbers, case, and separators'}
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-emerald-400 transition-colors cursor-pointer"
                            >
                              <SlidersHorizontal className="w-4 h-4" />
                            </button>
                          )}
                          {onOpenSpatialDoctor && (
                            <button
                              onClick={() => {
                                setSelectedDatasetId(d.id);
                                onOpenSpatialDoctor();
                              }}
                              title="Run Pre-Flight Doctor Diagnosis & Topology Repair"
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-amber-400 transition-colors"
                            >
                              <Stethoscope className="w-4 h-4" />
                            </button>
                          )}
                          {onOpenScriptStudio && (
                            <button
                              onClick={() => {
                                setSelectedDatasetId(d.id);
                                onOpenScriptStudio(d.id);
                              }}
                              title={
                                lang === 'fr'
                                  ? 'Générer un script ArcPy / SQL d\'enrichissement à partir de cette table'
                                  : 'Generate ArcPy / SQL schema enrichment script from this dataset'
                              }
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-amber-300 transition-colors cursor-pointer"
                            >
                              <FileCode2 className="w-4 h-4" />
                            </button>
                          )}
                          {onOpenPostgisModal && (
                            <button
                              onClick={() => onOpenPostgisModal(d.id)}
                              title="Export to PostgreSQL / PostGIS database"
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-indigo-400 transition-colors"
                            >
                              <Database className="w-4 h-4" />
                            </button>
                          )}
                          {datasets.length >= 2 && onOpenJoinModal && (
                            <button
                              onClick={() => onOpenJoinModal(d.id)}
                              title="Join with another layer (Attribute or Spatial)"
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-purple-400 transition-colors"
                            >
                              <GitMerge className="w-4 h-4" />
                            </button>
                          )}
                          {onOpenDatasetHistory && (
                            <button
                              onClick={() => onOpenDatasetHistory(d.id)}
                              title="Undo, redo, or restore a saved dataset version"
                              aria-label={`Version history for ${d.name}`}
                              className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-emerald-400 transition-colors"
                            >
                              <History className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            onClick={() => onPreviewOnMap(d)}
                            title="Preview dataset on interactive map"
                            className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-amber-300 transition-colors"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => {
                              setDatasets(prev => prev.filter(item => item.id !== d.id));
                              if (selectedDatasetId === d.id) setSelectedDatasetId(null);
                            }}
                            title="Remove dataset"
                            className="p-1.5 rounded-lg hover:bg-stone-800 text-stone-500 hover:text-rose-400 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="h-64 flex flex-col items-center justify-center text-center p-6 text-stone-500">
              <div className={`p-3 rounded-2xl mb-3 ${theme === 'light' ? 'bg-[#DFE7DD] text-stone-600' : 'bg-stone-900/80 text-stone-500'}`}>
                <Database className="w-8 h-8" />
              </div>
              <p className={`text-sm font-display font-semibold ${theme === 'light' ? 'text-stone-800' : 'text-stone-300'}`}>
                {lang === 'fr' ? 'Aucune couche dans l\'espace de travail' : 'No geospatial datasets in workspace'}
              </p>
              <p className={`text-xs mt-1 max-w-sm ${theme === 'light' ? 'text-stone-600' : 'text-stone-400'}`}>
                {lang === 'fr'
                  ? 'Glissez-déposez vos fichiers ou dossiers dans la zone ci-dessus pour lancer l\'ingestion.'
                  : 'Drag & drop files or folders into the ingestion area above to begin processing.'}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Excel Coordinate Column Mapper & Worksheet Isolation Modal */}
      <ExcelCoordinateModal
        isOpen={isExcelModalOpen}
        onClose={() => {
          setIsExcelModalOpen(false);
          setPendingExcelFile(null);
        }}
        pendingFile={pendingExcelFile}
        onConfirmDataset={(newDatasetOrList) => {
          const list = Array.isArray(newDatasetOrList) ? newDatasetOrList : [newDatasetOrList];
          setDatasets(prev => [...prev, ...list]);
          if (!selectedDatasetId && list[0]) {
            setSelectedDatasetId(list[0].id);
          }
          setIsExcelModalOpen(false);
          setPendingExcelFile(null);
        }}
      />

      {/* GeoPackage Multi-Layer Isolation Modal */}
      <GpkgLayerModal
        isOpen={isGpkgModalOpen}
        onClose={() => {
          setIsGpkgModalOpen(false);
          setPendingGpkgFile(null);
        }}
        pendingGpkg={pendingGpkgFile}
        onConfirmLayers={async (selectedTableNames) => {
          if (!pendingGpkgFile) return;
          try {
            const isolatedDatasets = await parseGeoPackage(
              pendingGpkgFile.buffer,
              pendingGpkgFile.displayName,
              pendingGpkgFile.fileSize,
              selectedTableNames
            );
            setDatasets(prev => [...prev, ...isolatedDatasets]);
            if (!selectedDatasetId && isolatedDatasets[0]) {
              setSelectedDatasetId(isolatedDatasets[0].id);
            }
          } catch (err) {
            console.error('Failed to import isolated GPKG layers:', err);
          } finally {
            setIsGpkgModalOpen(false);
            setPendingGpkgFile(null);
          }
        }}
      />

      {/* File Geodatabase (.gdb / .gdb.zip) Multi-Layer Inspector Modal */}
      <GdbLayerModal
        isOpen={pendingGdbQueue.length > 0}
        onClose={() => setPendingGdbQueue(prev => prev.slice(1))}
        gdbInfo={pendingGdbQueue[0]?.info || null}
        onConfirmSelection={async (selectedTableNames) => {
          const activeItem = pendingGdbQueue[0];
          if (!activeItem) return;
          try {
            const parsed = await parseFileGdbLayers(activeItem.sourceInput, selectedTableNames);
            if (parsed.datasets.length > 0) {
              setDatasets(prev => [...prev, ...parsed.datasets]);
              if (!selectedDatasetId && parsed.datasets[0]) {
                setSelectedDatasetId(parsed.datasets[0].id);
              }
            }
            if (parsed.discoveredRelationships.length > 0 && onAddDiscoveredGdbRelationships) {
              onAddDiscoveredGdbRelationships(parsed.discoveredRelationships);
            }
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            setFileProcessingError(`${activeItem.info.gdbName}: ${message}`);
          } finally {
            setPendingGdbQueue(prev => prev.slice(1));
          }
        }}
      />

      {/* Subfolder Ingestion Choice Modal */}
      {pendingFolderImport && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in-0 duration-200">
          <div className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden p-6 space-y-5 ${
            theme === 'light' 
              ? 'bg-white border-[#D4DFD3] text-stone-900 shadow-amber-950/20' 
              : 'bg-[#101917] border-stone-800 text-stone-100 shadow-stone-950/90'
          }`}>
            <div className="flex items-start justify-between">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/30">
                  <FolderTree className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-sm">
                    Folder Ingestion: Subfolders Detected
                  </h3>
                  <p className="text-xs text-stone-400 font-mono mt-0.5">
                    &ldquo;{pendingFolderImport.folderName}&rdquo; contains nested directories
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingFolderImport(null)}
                className="p-1 rounded-lg text-stone-400 hover:text-stone-200 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-stone-300 leading-relaxed">
              How would you like to process geospatial datasets inside this directory tree?
            </p>

            {/* Comparison cards */}
            <div className="grid grid-cols-2 gap-3 font-mono text-xs">
              <div className={`p-3 rounded-xl border ${
                theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0C1412] border-stone-800'
              }`}>
                <span className="text-[10px] text-stone-400 block uppercase tracking-wider">Root Level</span>
                <span className="text-base font-bold text-amber-400 block mt-0.5">
                  {pendingFolderImport.rootFilesCount}
                </span>
                <span className="text-[10px] text-stone-500 block mt-0.5">files in top folder</span>
              </div>
              <div className={`p-3 rounded-xl border ${
                theme === 'light' ? 'bg-[#F7FAF5] border-[#D4DFD3]' : 'bg-[#0C1412] border-stone-800'
              }`}>
                <span className="text-[10px] text-stone-400 block uppercase tracking-wider">Subfolders</span>
                <span className="text-base font-bold text-emerald-400 block mt-0.5">
                  {pendingFolderImport.subfolderFilesCount}
                </span>
                <span className="text-[10px] text-stone-500 block mt-0.5">
                  files across {pendingFolderImport.subfolderCount} subdirectories
                </span>
              </div>
            </div>

            {/* Action buttons */}
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  const files = pendingFolderImport.files;
                  setIncludeSubfolders(true);
                  setPendingFolderImport(null);
                  void handleFiles(files, true, true);
                }}
                className="w-full flex items-center justify-between p-3.5 rounded-xl border text-left transition-all group bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-500 hover:to-amber-600 text-stone-950 font-semibold shadow-md shadow-amber-950/30"
              >
                <div className="flex items-center space-x-3">
                  <FolderTree className="w-5 h-5 shrink-0" />
                  <div>
                    <div className="text-xs font-bold font-display">
                      Ingest Entire Directory Tree (Include Subfolders)
                    </div>
                    <div className="text-[10px] opacity-80 font-mono mt-0.5">
                      Process all {pendingFolderImport.rootFilesCount + pendingFolderImport.subfolderFilesCount} files across root and nested subfolders
                    </div>
                  </div>
                </div>
                <Check className="w-4 h-4 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  const files = pendingFolderImport.files;
                  setIncludeSubfolders(false);
                  setPendingFolderImport(null);
                  void handleFiles(files, true, false);
                }}
                className={`w-full flex items-center justify-between p-3.5 rounded-xl border text-left transition-all ${
                  theme === 'light'
                    ? 'bg-white border-[#C2D2C2] text-stone-800 hover:bg-stone-50'
                    : 'bg-[#141F1D] border-stone-700 text-stone-200 hover:bg-[#1A2825]'
                }`}
              >
                <div className="flex items-center space-x-3">
                  <Database className="w-5 h-5 text-stone-400 shrink-0" />
                  <div>
                    <div className="text-xs font-bold font-display">
                      Ingest Root Folder Only
                    </div>
                    <div className="text-[10px] text-stone-400 font-mono mt-0.5">
                      Process only the {pendingFolderImport.rootFilesCount} files in the root folder, ignoring subdirectories
                    </div>
                  </div>
                </div>
              </button>
            </div>

            <div className="pt-2 border-t border-stone-800 flex items-center justify-between text-xs">
              <label className="flex items-center space-x-2 text-[11px] text-stone-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={alwaysPromptSubfolders}
                  onChange={(e) => setAlwaysPromptSubfolders(e.target.checked)}
                  className="rounded border-stone-700 bg-stone-900 text-amber-500 focus:ring-amber-500/40"
                />
                <span>Always ask when subfolders are detected</span>
              </label>

              <button
                type="button"
                onClick={() => setPendingFolderImport(null)}
                className="text-stone-400 hover:text-stone-200 text-xs px-2.5 py-1 rounded-lg"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Dataset CRS Calibration Modal */}
      <CRSModal
        isOpen={isSingleCrsModalOpen}
        onClose={() => {
          setIsSingleCrsModalOpen(false);
          setCrsModalTarget(null);
        }}
        selectedCRS={crsModalTarget?.detectedCRS?.code || 'EPSG:4326'}
        onSelectCRS={handleApplyCRSToDataset}
      />

      {/* Batch Selected Datasets CRS Calibration Modal */}
      <CRSModal
        isOpen={isBatchCrsModalOpen}
        onClose={() => setIsBatchCrsModalOpen(false)}
        selectedCRS={settings.targetCRS}
        onSelectCRS={handleBatchApplyCRS}
      />
    </div>
  );
};
