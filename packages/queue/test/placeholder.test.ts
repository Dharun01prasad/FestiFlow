// OWNER: Codex D. Replace this file with real unit tests for the queue engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFestiError } from '@festiflow/contracts';
import * as queue from '../src/index.ts';

test('placeholder exports fail explicitly until implemented', { skip: queue.implementationStatus !== 'placeholder' }, async () => {
  const notImpl = (e: unknown) => isFestiError(e) && e.code === 'NOT_IMPLEMENTED';
  assert.throws(() => queue.createMemoryQueueStore(), notImpl);
  assert.throws(() => queue.estimateWaitSeconds({ ahead: 2, openLanes: 1, serviceSeconds: 180 }), notImpl);
  await assert.rejects(queue.hashProof('x'), notImpl);
});
