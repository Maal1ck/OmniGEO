/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  AttributeJoinOptions,
  JoinExecutionSummary,
  SpatialJoinOptions,
  executeAttributeJoin,
  executeSpatialJoin,
} from './spatialJoinEngine';

type PendingTask = {
  resolve: (value: JoinExecutionSummary) => void;
  reject: (reason?: unknown) => void;
};

let workerInstance: Worker | null = null;
let workerFailed = false;
let nextRequestId = 1;
const pendingTasks = new Map<number, PendingTask>();

function getGeoWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  try {
    const worker = new Worker(new URL('./workers/geoWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: JoinExecutionSummary; error?: string }>) => {
      const data = event.data;
      if (!data) return;
      const pending = pendingTasks.get(data.id);
      if (!pending) return;
      pendingTasks.delete(data.id);
      if (data.ok && data.result) {
        pending.resolve(data.result);
      } else {
        pending.reject(new Error(data.error || 'Worker task failed.'));
      }
    };

    worker.onerror = (event) => {
      const err = new Error(event.message || 'Geospatial worker crashed.');
      pendingTasks.forEach((pending) => pending.reject(err));
      pendingTasks.clear();
      worker.terminate();
      workerInstance = null;
      workerFailed = true;
    };

    workerInstance = worker;
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

function runWorkerTask(
  type: 'attribute_join' | 'spatial_join',
  payload: AttributeJoinOptions | SpatialJoinOptions
): Promise<JoinExecutionSummary> {
  const worker = getGeoWorker();
  if (!worker) {
    return new Promise((resolve, reject) => {
      try {
        resolve(
          type === 'attribute_join'
            ? executeAttributeJoin(payload as AttributeJoinOptions)
            : executeSpatialJoin(payload as SpatialJoinOptions)
        );
      } catch (err) {
        reject(err);
      }
    });
  }

  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    pendingTasks.set(id, { resolve, reject });
    try {
      worker.postMessage({ id, type, payload });
    } catch (err) {
      pendingTasks.delete(id);
      reject(err);
    }
  });
}

// Small datasets run fast synchronously; large datasets offload to the Web Worker to avoid structured-clone overhead on tiny inputs.
const WORKER_FEATURE_THRESHOLD = 1500;

export async function executeAttributeJoinAsync(options: AttributeJoinOptions): Promise<JoinExecutionSummary> {
  const totalFeatures =
    (options.targetDataset.geojson?.features?.length || 0) +
    (options.sourceDataset.geojson?.features?.length || 0);
  if (totalFeatures < WORKER_FEATURE_THRESHOLD) {
    return executeAttributeJoin(options);
  }
  return runWorkerTask('attribute_join', options);
}

export async function executeSpatialJoinAsync(options: SpatialJoinOptions): Promise<JoinExecutionSummary> {
  const totalFeatures =
    (options.targetDataset.geojson?.features?.length || 0) +
    (options.sourceDataset.geojson?.features?.length || 0);
  if (totalFeatures < WORKER_FEATURE_THRESHOLD) {
    return executeSpatialJoin(options);
  }
  return runWorkerTask('spatial_join', options);
}
