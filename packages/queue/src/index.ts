/**
 * @festiflow/queue — OWNER: Codex D (branch prefix feat/queue-).
 *
 * Replace these placeholders with the real implementation of QueueModule
 * from @festiflow/contracts. Keep every export below, with these exact
 * signatures, and flip implementationStatus to 'implemented' when the
 * conformance suite passes:  npm run test:conformance
 *
 * Placeholders throw NOT_IMPLEMENTED. They must never return fake data.
 */
import { notImplemented } from '@festiflow/contracts';
import type {
  AdviceInput,
  DynamoQueueStoreOptions,
  EtaInput,
  ImplementationStatus,
  QueueEngine,
  QueueEngineDeps,
  QueueModule,
  QueueStore,
  ReturnAdvice,
  Seconds,
} from '@festiflow/contracts';

export const implementationStatus: ImplementationStatus = 'placeholder';

export function createQueueEngine(_deps: QueueEngineDeps): QueueEngine {
  return notImplemented('queue.createQueueEngine');
}

export function createMemoryQueueStore(): QueueStore {
  return notImplemented('queue.createMemoryQueueStore');
}

export function createDynamoQueueStore(_options: DynamoQueueStoreOptions): QueueStore {
  return notImplemented('queue.createDynamoQueueStore');
}

export function estimateWaitSeconds(_input: EtaInput): Seconds | null {
  return notImplemented('queue.estimateWaitSeconds');
}

export function adviseReturn(_input: AdviceInput): ReturnAdvice {
  return notImplemented('queue.adviseReturn');
}

export async function hashProof(_proof: string): Promise<string> {
  return notImplemented('queue.hashProof');
}

/** Compile-time check that this module satisfies the frozen port. Keep it. */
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
