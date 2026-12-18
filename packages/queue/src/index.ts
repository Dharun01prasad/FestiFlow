import { notImplemented } from '@festiflow/contracts';
import type { DynamoQueueStoreOptions, ImplementationStatus, QueueModule, QueueStore } from '@festiflow/contracts';
import { adviseReturn, estimateWaitSeconds } from './advice.ts';
import { createQueueEngine } from './engine.ts';
import { createMemoryQueueStore } from './memory.ts';
import { hashProof } from './requests.ts';

export { adviseReturn, createMemoryQueueStore, createQueueEngine, estimateWaitSeconds, hashProof };
export { queueSnapshot } from './snapshot.ts';

export const implementationStatus: ImplementationStatus = 'implemented';

export function createDynamoQueueStore(_options: DynamoQueueStoreOptions): QueueStore {
  return notImplemented('queue.createDynamoQueueStore');
}

export const queueModule: QueueModule = {
  get implementationStatus() {
    return implementationStatus;
  },
  createQueueEngine,
  createMemoryQueueStore,
  createDynamoQueueStore,
  estimateWaitSeconds,
  adviseReturn,
  hashProof,
};
