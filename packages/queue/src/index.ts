import type { ImplementationStatus, QueueModule } from '@festiflow/contracts';
import { adviseReturn, estimateWaitSeconds } from './advice.ts';
import { createDynamoQueueStore } from './dynamo.ts';
import { createQueueEngine } from './engine.ts';
import { createMemoryQueueStore } from './memory.ts';
import { hashProof } from './requests.ts';

export { adviseReturn, createDynamoQueueStore, createMemoryQueueStore, createQueueEngine, estimateWaitSeconds, hashProof };
export { queueSnapshot } from './snapshot.ts';

export const implementationStatus: ImplementationStatus = 'implemented';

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
