import { BatchManifest, BatchSettings, ConversionJob, JobLogEntry, SpatialDataset, SupportedFormat } from '../types/gis';
import { reprojectGeoJSON } from './crsEngine';
import { createShapefileZip } from './shapefileBundle';
import { createGeoPackageFile } from './geopackageWriter';
import { geojsonToCSV, geojsonToKML } from './formatParsers';
import { geojsonToDXF, geojsonToGPX } from './cadParser';
import { geojsonToExcelBuffer } from './excelParser';
import { getCRSByCode } from './crsDefinitions';
import { exportDatasetsToFileGdbZip } from './fileGdbEngine';
import { hasGeometryCoordinates } from './geometryValidation';

export function resolveOutputFileName(
  inputName: string,
  targetFormat: SupportedFormat,
  targetCRS: string,
  pattern: string,
  crsMode: 'reproject' | 'assign' | 'preserve' = 'reproject'
): string {
  const crsClean = crsMode === 'preserve'
    ? 'original_crs'
    : targetCRS.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
  const knownExtensionsPattern = /(?:\.(?:xlsx?|xlsm|geojson|json|csv|gpkg|zip|kml|gpx|dxf|dwg|fgb))+$/i;
  const inputBaseName = inputName.replace(knownExtensionsPattern, '');
  let base = pattern
    .replace('{name}', inputBaseName)
    .replace('{crs}', crsClean)
    .replace('{format}', targetFormat);

  if (!base || base.trim() === '') {
    base = `${inputBaseName}_${crsClean}`;
  }

  // Extensions
  const extMap: Record<SupportedFormat, string> = {
    geojson: '.geojson',
    shapefile: '.zip',
    geopackage: '.gpkg',
    filegdb: '.gdb.zip',
    kml: '.kml',
    csv: '.csv',
    cad: '.dxf',
    gpx: '.gpx',
    excel: '.xlsx',
    flatgeobuf: '.fgb'
  };

  const outputExtension = extMap[targetFormat] || '.geojson';
  const knownExtensions = targetFormat === 'excel' ? /(?:\.(?:xlsx?|xlsm))+$/i : new RegExp(
    `${outputExtension.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
    'i'
  );
  return `${base.replace(knownExtensions, '')}${outputExtension}`;
}

/**
 * Executes a single conversion job with comprehensive step logs
 */
export async function executeConversionJob(
  job: ConversionJob,
  dataset: SpatialDataset,
  settings: BatchSettings,
  onProgress?: (progress: number, stage: string) => void
): Promise<ConversionJob> {
  const startTime = Date.now();
  const logs: JobLogEntry[] = [];
  const updatedJob: ConversionJob = {
    ...job,
    startedAt: startTime,
    status: 'running',
    progressPercent: 10,
    stage: 'Inspecting source dataset',
    logs: [...job.logs]
  };

  const addLog = (stage: JobLogEntry['stage'], level: JobLogEntry['level'], message: string, details?: string) => {
    const entry: JobLogEntry = {
      timestamp: new Date().toLocaleTimeString(),
      stage,
      level,
      message,
      details
    };
    logs.push(entry);
    updatedJob.logs.push(entry);
  };

  try {
    addLog('inspect', 'info', `Beginning processing for dataset "${dataset.name}" (${dataset.format})`);
    onProgress?.(15, 'Inspecting source dataset');

    // 1. Verify CRS
    const targetCRSCode = job.targetCRS;
    const sourceFeatures = dataset.geojson?.features
      || (dataset.geojson?.type === 'Feature' ? [dataset.geojson] : []);
    const hasSpatialGeometry = sourceFeatures.some(
      (feature: any) => hasGeometryCoordinates(feature?.geometry)
    );
    if (hasSpatialGeometry && !dataset.detectedCRS && job.crsMode === 'reproject') {
      throw new Error(
        `Cannot reproject "${dataset.name}" because its source CRS is missing. Assign the correct CRS in the Workspace first.`
      );
    }
    const sourceCRSCode = dataset.detectedCRS?.code || targetCRSCode;

    const crsOperation = !hasSpatialGeometry || job.crsMode === 'preserve'
      ? 'Preserving source coordinates; no CRS operation required'
      : job.crsMode === 'reproject'
        ? `Reprojecting from ${sourceCRSCode} to ${targetCRSCode}`
        : `Assigning CRS ${targetCRSCode}`;
    addLog('crs_transform', 'info', `CRS Operation: ${crsOperation}`);
    onProgress?.(30, hasSpatialGeometry && job.crsMode !== 'preserve' ? 'Performing CRS transformation' : 'Preserving source data');

    let workingGeoJSON = dataset.geojson;
    let featuresCount = dataset.featureCount;

    if (hasSpatialGeometry && job.crsMode === 'reproject' && sourceCRSCode !== targetCRSCode) {
      const transformRes = reprojectGeoJSON(workingGeoJSON, sourceCRSCode, targetCRSCode);
      const coordinateError = transformRes.warnings.find(warning =>
        warning.startsWith('Coordinate transform error:')
      );
      if (coordinateError) throw new Error(coordinateError);
      workingGeoJSON = transformRes.geojson;
      if (transformRes.warnings.length > 0) {
        transformRes.warnings.forEach(w => addLog('crs_transform', 'warn', w));
      }
      addLog('crs_transform', 'info', `Transformed ${transformRes.featuresTransformed} spatial features via PROJ engine.`);
    } else {
      addLog('crs_transform', 'info', 'No coordinate math required; coordinate values preserved.');
    }
    const outputCRSCode = hasSpatialGeometry
      ? (job.crsMode === 'preserve' ? sourceCRSCode : targetCRSCode)
      : dataset.detectedCRS?.code || targetCRSCode || 'EPSG:4326';

    // 2. Validate Geometries
    onProgress?.(50, 'Validating output geometries');
    addLog('validate', 'info', `Verifying ${featuresCount} geometry records for integrity`);
    
    // Check format-specific constraints
    if (job.targetFormat === 'shapefile') {
      const longFields = dataset.fields.filter(f => f.name.length > 10);
      if (longFields.length > 0) {
        addLog('validate', 'warn', `Shapefile DBF attribute limit: ${longFields.length} field names exceed 10 characters and will be truncated (${longFields.map(f => f.name).slice(0, 3).join(', ')}...).`);
      }
    }

    // 3. Dry-Run Check
    if (settings.isDryRun) {
      onProgress?.(100, 'Dry-run validation passed');
      addLog('finalize', 'info', 'Dry run complete. No files written.');
      const hasWarnings = logs.some(l => l.level === 'warn');
      return {
        ...updatedJob,
        status: hasWarnings ? 'dry_run_warning' : 'dry_run_passed',
        progressPercent: 100,
        stage: 'Dry-Run Validated',
        completedAt: Date.now(),
        durationMs: Date.now() - startTime,
        featuresProcessed: featuresCount,
        outputGeojson: workingGeoJSON,
      };
    }

    // 4. Output serialization
    onProgress?.(70, `Encoding output into ${job.targetFormat.toUpperCase()}`);
    addLog('convert', 'info', `Generating ${job.targetFormat.toUpperCase()} binary payload...`);

    let outputBlob: Blob;
    let outputSize = 0;

    switch (job.targetFormat) {
      case 'geopackage': {
        outputBlob = await createGeoPackageFile(workingGeoJSON, job.layerName || dataset.name, outputCRSCode);
        break;
      }
      case 'shapefile': {
        outputBlob = await createShapefileZip(workingGeoJSON, dataset.name, outputCRSCode);
        break;
      }
      case 'kml': {
        const kmlString = geojsonToKML(workingGeoJSON, dataset.name);
        outputBlob = new Blob([kmlString], { type: 'application/vnd.google-earth.kml+xml' });
        break;
      }
      case 'csv': {
        const csvString = geojsonToCSV(workingGeoJSON);
        outputBlob = new Blob([csvString], { type: 'text/csv;charset=utf-8' });
        break;
      }
      case 'cad': {
        const dxfString = geojsonToDXF(workingGeoJSON);
        outputBlob = new Blob([dxfString], { type: 'application/dxf;charset=utf-8' });
        break;
      }
      case 'gpx': {
        const gpxString = geojsonToGPX(workingGeoJSON, dataset.name);
        outputBlob = new Blob([gpxString], { type: 'application/gpx+xml;charset=utf-8' });
        break;
      }
      case 'excel': {
        const excelBuf = geojsonToExcelBuffer(
          workingGeoJSON,
          job.layerName || dataset.name,
          settings.excelDateFormat || 'yyyy-mm-dd',
          dataset.fields.filter(field => field.type === 'date').map(field => field.name)
        );
        outputBlob = new Blob([excelBuf.slice().buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        break;
      }
      case 'filegdb': {
        const targetCrsObj = getCRSByCode(outputCRSCode) || dataset.detectedCRS;
        const convertedDataset: SpatialDataset = {
          ...dataset,
          name: job.layerName || dataset.name,
          geojson: workingGeoJSON,
          detectedCRS: targetCrsObj,
        };
        outputBlob = await exportDatasetsToFileGdbZip([convertedDataset], job.layerName || dataset.name);
        break;
      }
      case 'geojson':
      default: {
        const jsonStr = JSON.stringify(workingGeoJSON, null, 2);
        outputBlob = new Blob([jsonStr], { type: 'application/geo+json;charset=utf-8' });
        break;
      }
    }

    outputSize = outputBlob.size;
    addLog('write', 'info', `Output artifact produced successfully: ${job.outputFileName} (${(outputSize / 1024).toFixed(1)} KB)`);

    // 5. Finalize
    onProgress?.(100, 'Completed');
    addLog('finalize', 'info', 'Job finalized and ready for export.');

    const hasWarnings = logs.some(l => l.level === 'warn');

    return {
      ...updatedJob,
      status: hasWarnings ? 'completed_warnings' : 'completed',
      progressPercent: 100,
      stage: 'Completed',
      completedAt: Date.now(),
      durationMs: Date.now() - startTime,
      featuresProcessed: featuresCount,
      outputBlob,
      outputSize,
      outputGeojson: workingGeoJSON,
    };
  } catch (err: any) {
    addLog('finalize', 'error', `Job failed with exception: ${err.message}`);
    return {
      ...updatedJob,
      status: 'failed',
      progressPercent: 100,
      stage: 'Failed',
      completedAt: Date.now(),
      durationMs: Date.now() - startTime,
      error: err.message,
    };
  }
}

/**
 * Builds the official batch manifest
 */
export function generateBatchManifest(
  jobs: ConversionJob[],
  totalDurationSeconds: number
): BatchManifest {
  const completed = jobs.filter(j => j.status === 'completed').length;
  const completedWithWarnings = jobs.filter(j => j.status === 'completed_warnings').length;
  const failed = jobs.filter(j => j.status === 'failed').length;
  const cancelled = jobs.filter(j => j.status === 'cancelled').length;

  return {
    manifestVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    generator: 'OmniGeo by Maodo v1.0.0 (Windows Native Engine)',
    summary: {
      totalJobs: jobs.length,
      completed,
      completedWithWarnings,
      failed,
      cancelled,
      totalDurationSeconds,
    },
    jobs: jobs.map(j => ({
      jobId: j.id,
      sourceFile: j.inputDatasetName,
      sourceFormat: j.inputFormat,
      sourceCRS: j.sourceCRS,
      targetFormat: j.targetFormat,
      targetCRS: j.targetCRS,
      targetFile: j.outputFileName,
      status: j.status,
      featureCount: j.featuresProcessed,
      durationMs: j.durationMs || 0,
      warnings: j.logs.filter(l => l.level === 'warn').map(l => l.message),
      errors: j.logs.filter(l => l.level === 'error').map(l => l.message),
    })),
  };
}
