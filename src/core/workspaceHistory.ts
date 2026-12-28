import { SpatialDataset } from '../types/gis';

const DATABASE_NAME = 'omnigeo-workspace';
const DATABASE_VERSION = 1;
const DATASET_STORE = 'datasets';
const VERSION_STORE = 'versions';
const META_STORE = 'meta';
export const MAX_DATASET_VERSIONS = 20;

export interface DatasetVersion {
  id: string;
  datasetId: string;
  revision: number;
  createdAt: number;
  label: string;
  parentVersionId: string | null;
  dataset: SpatialDataset;
}

interface WorkspaceDatasetRecord {
  id: string;
  dataset: SpatialDataset;
  currentVersionId: string | null;
  redoStack: string[];
}

interface WorkspaceMetadata {
  key: string;
  value: string[];
}

export interface DatasetHistoryState {
  versions: DatasetVersion[];
  currentVersionId: string | null;
  canUndo: boolean;
  canRedo: boolean;
}

let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Persistent workspace storage is unavailable in this environment.'));
  }
  if (databasePromise) return databasePromise;

  const openingPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(DATASET_STORE)) {
        database.createObjectStore(DATASET_STORE, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(VERSION_STORE)) {
        const versions = database.createObjectStore(VERSION_STORE, { keyPath: 'id' });
        versions.createIndex('datasetId', 'datasetId', { unique: false });
      }
      if (!database.objectStoreNames.contains(META_STORE)) {
        database.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open workspace storage.'));
    request.onblocked = () => reject(new Error('Workspace storage upgrade is blocked by another open OmniGeo tab.'));
  });
  const sharedPromise = openingPromise.catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  databasePromise = sharedPromise;
  return sharedPromise;
}

function transactionResult(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('Workspace storage transaction was aborted.'));
    transaction.onerror = () => reject(transaction.error || new Error('Workspace storage transaction failed.'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Workspace storage request failed.'));
  });
}

const OVERSIZED_FEATURE_LIMIT = 100_000;
const OVERSIZED_BYTE_LIMIT = 40 * 1024 * 1024;

function isOversizedDataset(dataset: SpatialDataset | undefined): boolean {
  if (!dataset) return false;
  const count = dataset.featureCount || dataset.geojson?.features?.length || 0;
  return count >= OVERSIZED_FEATURE_LIMIT || (dataset.sizeBytes || 0) >= OVERSIZED_BYTE_LIMIT;
}

export async function clearWorkspaceStorage(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (databasePromise) {
    try {
      const db = await databasePromise;
      db.close();
    } catch {
      // ignore
    }
    databasePromise = null;
  }
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(DATABASE_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
      window.setTimeout(resolve, 2000);
    } catch {
      resolve();
    }
  });
}

export async function loadWorkspaceDatasets(): Promise<SpatialDataset[]> {
  const database = await Promise.race([
    openDatabase(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Local workspace storage timed out.')), 4000)
    ),
  ]);

  const transaction = database.transaction([DATASET_STORE, META_STORE], 'readwrite');
  const completed = transactionResult(transaction);
  const datasetStore = transaction.objectStore(DATASET_STORE);
  const orderRequest = requestResult(
    transaction.objectStore(META_STORE).get('datasetOrder') as IDBRequest<WorkspaceMetadata | undefined>,
  );

  const recordsById = new Map<string, SpatialDataset>();
  const oversizedIds: string[] = [];

  await new Promise<void>((resolve, reject) => {
    const cursorReq = datasetStore.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve();
        return;
      }
      const record = cursor.value as WorkspaceDatasetRecord | undefined;
      if (record?.id && record.dataset) {
        if (isOversizedDataset(record.dataset)) {
          oversizedIds.push(record.id);
          cursor.delete();
        } else {
          recordsById.set(record.id, record.dataset);
        }
      }
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error || new Error('Could not scan local workspace storage.'));
  });

  const order = await orderRequest;
  await completed;

  if (oversizedIds.length > 0) {
    console.warn(`Skipped and cleared ${oversizedIds.length} oversized cached dataset(s) from IndexedDB.`);
  }

  const orderedIds = order?.value || [];
  const ordered = orderedIds.flatMap((id) => {
    const dataset = recordsById.get(id);
    if (!dataset) return [];
    recordsById.delete(id);
    return [dataset];
  });
  return [...ordered, ...recordsById.values()];
}

function pruneVersions(
  store: IDBObjectStore,
  versions: DatasetVersion[],
  newVersion: DatasetVersion,
): void {
  const allVersions = [...versions, newVersion];
  const keep = allVersions
    .slice()
    .sort((a, b) => b.revision - a.revision)
    .slice(0, MAX_DATASET_VERSIONS);

  if (newVersion.parentVersionId && !keep.some((version) => version.id === newVersion.parentVersionId)) {
    const parent = allVersions.find((version) => version.id === newVersion.parentVersionId);
    if (parent) keep[keep.length - 1] = parent;
  }

  const keepIds = new Set(keep.map((version) => version.id));
  for (const version of versions) {
    if (!keepIds.has(version.id)) store.delete(version.id);
  }
}

function createVersion(
  dataset: SpatialDataset,
  versions: DatasetVersion[],
  parentVersionId: string | null,
  label: string,
): DatasetVersion {
  const revision = versions.reduce((max, version) => Math.max(max, version.revision), 0) + 1;
  return {
    id: `${dataset.id}::v${revision}`,
    datasetId: dataset.id,
    revision,
    createdAt: Date.now(),
    label,
    parentVersionId,
    dataset,
  };
}

function getMaxVersionsForDataset(dataset: SpatialDataset): number {
  const count = dataset.featureCount || dataset.geojson?.features?.length || 0;
  if (count >= 100_000 || dataset.sizeBytes >= 40 * 1024 * 1024) return 2;
  if (count >= 25_000 || dataset.sizeBytes >= 10 * 1024 * 1024) return 5;
  return MAX_DATASET_VERSIONS;
}

function parseRevisionFromVersionId(versionId: string): number {
  const match = /::v(\d+)$/.exec(versionId);
  return match ? Number(match[1]) : 0;
}

function pruneVersionKeys(
  store: IDBObjectStore,
  existingKeys: IDBValidKey[],
  newVersion: DatasetVersion,
  maxKeep: number,
): void {
  const entries = existingKeys.map((key) => {
    const id = String(key);
    return { id, revision: parseRevisionFromVersionId(id) };
  });
  entries.push({ id: newVersion.id, revision: newVersion.revision });
  entries.sort((a, b) => b.revision - a.revision);

  const keep = entries.slice(0, maxKeep);
  if (newVersion.parentVersionId && !keep.some((entry) => entry.id === newVersion.parentVersionId)) {
    const parent = entries.find((entry) => entry.id === newVersion.parentVersionId);
    if (parent && keep.length > 0) keep[keep.length - 1] = parent;
  }

  const keepIds = new Set(keep.map((entry) => entry.id));
  for (const key of existingKeys) {
    if (!keepIds.has(String(key))) store.delete(key);
  }
}

export async function persistWorkspaceTransition(
  previousDatasets: SpatialDataset[],
  nextDatasets: SpatialDataset[],
  label: string,
): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction([DATASET_STORE, VERSION_STORE, META_STORE], 'readwrite');
  const completed = transactionResult(transaction);
  const datasetStore = transaction.objectStore(DATASET_STORE);
  const versionStore = transaction.objectStore(VERSION_STORE);
  const previousById = new Map(previousDatasets.map((dataset) => [dataset.id, dataset]));
  const nextById = new Map(nextDatasets.map((dataset) => [dataset.id, dataset]));

  for (const dataset of nextDatasets) {
    if (previousById.get(dataset.id) === dataset) continue;

    // Massive datasets (e.g. 340k+ row spreadsheets) crash browser/Electron tabs during
    // double IndexedDB structured cloning; keep them in memory for the active session instead.
    const rowCount = dataset.featureCount || dataset.geojson?.features?.length || 0;
    if (rowCount >= 100_000 || dataset.sizeBytes >= 40 * 1024 * 1024) {
      continue;
    }

    // Fetch only version keys instead of loading every historical GeoJSON copy into RAM
    const versionKeysRequest = versionStore.index('datasetId').getAllKeys(dataset.id);
    const recordRequest = datasetStore.get(dataset.id);
    let versionKeys: IDBValidKey[] | undefined;
    let record: WorkspaceDatasetRecord | undefined;
    let recordLoaded = false;

    const saveVersion = () => {
      if (!versionKeys || !recordLoaded) return;
      const sortedIds = versionKeys
        .map((key) => ({ id: String(key), revision: parseRevisionFromVersionId(String(key)) }))
        .sort((a, b) => b.revision - a.revision);
      const maxRevision = sortedIds[0]?.revision || 0;
      const currentVersionId = record?.currentVersionId || sortedIds[0]?.id || null;
      const version: DatasetVersion = {
        id: `${dataset.id}::v${maxRevision + 1}`,
        datasetId: dataset.id,
        revision: maxRevision + 1,
        createdAt: Date.now(),
        label,
        parentVersionId: currentVersionId,
        dataset,
      };
      versionStore.put(version);
      pruneVersionKeys(versionStore, versionKeys, version, getMaxVersionsForDataset(dataset));
      datasetStore.put({
        id: dataset.id,
        dataset,
        currentVersionId: version.id,
        redoStack: [],
      } satisfies WorkspaceDatasetRecord);
    };

    versionKeysRequest.onsuccess = () => {
      versionKeys = versionKeysRequest.result;
      saveVersion();
    };
    recordRequest.onsuccess = () => {
      record = recordRequest.result as WorkspaceDatasetRecord | undefined;
      recordLoaded = true;
      saveVersion();
    };
  }

  for (const dataset of previousDatasets) {
    if (nextById.has(dataset.id)) continue;
    datasetStore.delete(dataset.id);
    const versionsRequest = versionStore.index('datasetId').getAllKeys(dataset.id);
    versionsRequest.onsuccess = () => {
      for (const versionId of versionsRequest.result) versionStore.delete(versionId);
    };
  }

  transaction.objectStore(META_STORE).put({
    key: 'datasetOrder',
    value: nextDatasets.map((dataset) => dataset.id),
  } satisfies WorkspaceMetadata);
  await completed;
}

export async function getDatasetHistory(datasetId: string): Promise<DatasetHistoryState> {
  const database = await openDatabase();
  const transaction = database.transaction([DATASET_STORE, VERSION_STORE], 'readonly');
  const completed = transactionResult(transaction);
  const recordRequest = requestResult(
    transaction.objectStore(DATASET_STORE).get(datasetId) as IDBRequest<WorkspaceDatasetRecord | undefined>,
  );
  const versionsRequest = requestResult(
    transaction.objectStore(VERSION_STORE).index('datasetId').getAll(datasetId) as IDBRequest<DatasetVersion[]>,
  );
  const [record, versions] = await Promise.all([recordRequest, versionsRequest]);
  await completed;

  const orderedVersions = versions.sort((a, b) => b.revision - a.revision);
  const currentVersion = orderedVersions.find((version) => version.id === record?.currentVersionId);
  return {
    versions: orderedVersions,
    currentVersionId: record?.currentVersionId || null,
    canUndo: Boolean(currentVersion?.parentVersionId),
    canRedo: Boolean(record?.redoStack.length),
  };
}

export async function moveDatasetHistory(
  datasetId: string,
  direction: 'undo' | 'redo',
): Promise<SpatialDataset | null> {
  const database = await openDatabase();
  const transaction = database.transaction([DATASET_STORE, VERSION_STORE], 'readwrite');
  const completed = transactionResult(transaction);
  const datasetStore = transaction.objectStore(DATASET_STORE);
  const versionStore = transaction.objectStore(VERSION_STORE);
  let restored: SpatialDataset | null = null;

  const recordRequest = datasetStore.get(datasetId);
  recordRequest.onsuccess = () => {
    const record = recordRequest.result as WorkspaceDatasetRecord | undefined;
    if (!record?.currentVersionId) return;

    const activeRequest = versionStore.get(record.currentVersionId);
    activeRequest.onsuccess = () => {
      const activeVersion = activeRequest.result as DatasetVersion | undefined;
      const targetVersionId = direction === 'undo'
        ? activeVersion?.parentVersionId
        : record.redoStack[record.redoStack.length - 1];
      if (!targetVersionId) return;

      const targetRequest = versionStore.get(targetVersionId);
      targetRequest.onsuccess = () => {
        const target = targetRequest.result as DatasetVersion | undefined;
        if (!target) return;
        const redoStack = [...record.redoStack];
        if (direction === 'undo') redoStack.push(record.currentVersionId!);
        else redoStack.pop();
        restored = target.dataset;
        datasetStore.put({
          ...record,
          dataset: target.dataset,
          currentVersionId: target.id,
          redoStack,
        } satisfies WorkspaceDatasetRecord);
      };
    };
  };

  await completed;
  return restored;
}

export async function restoreDatasetVersion(
  datasetId: string,
  versionId: string,
): Promise<SpatialDataset> {
  const database = await openDatabase();
  const transaction = database.transaction([DATASET_STORE, VERSION_STORE], 'readwrite');
  const completed = transactionResult(transaction);
  const datasetStore = transaction.objectStore(DATASET_STORE);
  const versionStore = transaction.objectStore(VERSION_STORE);
  let restored: SpatialDataset | null = null;

  const recordRequest = datasetStore.get(datasetId);
  const targetRequest = versionStore.get(versionId);
  const versionsRequest = versionStore.index('datasetId').getAll(datasetId);
  let record: WorkspaceDatasetRecord | undefined;
  let target: DatasetVersion | undefined;
  let versions: DatasetVersion[] | undefined;

  const createRestoredVersion = () => {
    if (record === undefined || !target || !versions) return;
    if (target.datasetId !== datasetId) {
      transaction.abort();
      return;
    }
    const restoredVersion = createVersion(
      target.dataset,
      versions,
      record.currentVersionId,
      `Restored version ${target.revision}`,
    );
    versionStore.put(restoredVersion);
    pruneVersions(versionStore, versions, restoredVersion);
    datasetStore.put({
      ...record,
      dataset: target.dataset,
      currentVersionId: restoredVersion.id,
      redoStack: [],
    } satisfies WorkspaceDatasetRecord);
    restored = target.dataset;
  };

  recordRequest.onsuccess = () => {
    record = recordRequest.result as WorkspaceDatasetRecord | undefined;
    createRestoredVersion();
  };
  targetRequest.onsuccess = () => {
    target = targetRequest.result as DatasetVersion | undefined;
    createRestoredVersion();
  };
  versionsRequest.onsuccess = () => {
    versions = versionsRequest.result as DatasetVersion[];
    createRestoredVersion();
  };

  await completed;
  if (!restored) throw new Error(`Could not restore version ${versionId} for dataset ${datasetId}.`);
  return restored;
}
