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
} from '../spatialJoinEngine';

type GeoWorkerRequest =
  | { id: number; type: 'attribute_join'; payload: AttributeJoinOptions }
  | { id: number; type: 'spatial_join'; payload: SpatialJoinOptions };

type GeoWorkerResponse =
  | { id: number; ok: true; result: JoinExecutionSummary }
  | { id: number; ok: false; error: string };

self.addEventListener('message', (event: MessageEvent<GeoWorkerRequest>) => {
  const message = event.data;
  if (!message) return;

  try {
    let result: JoinExecutionSummary;
    if (message.type === 'attribute_join') {
      result = executeAttributeJoin(message.payload);
    } else if (message.type === 'spatial_join') {
      result = executeSpatialJoin(message.payload);
    } else {
      throw new Error(`Unsupported worker task: ${(message as { type: string }).type}`);
    }

    const response: GeoWorkerResponse = { id: message.id, ok: true, result };
    self.postMessage(response);
  } catch (err) {
    const response: GeoWorkerResponse = {
      id: message.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
});
