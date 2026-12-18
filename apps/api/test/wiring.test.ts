import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockQueueModule, mockSimulationModule } from '@festiflow/mocks';
import { queueModule } from '@festiflow/queue';
import { assertWiring, isMockModule } from '../src/wiring.ts';

test('mocks are recognised by marker', () => {
  assert.ok(isMockModule(mockQueueModule));
  assert.ok(isMockModule(mockSimulationModule));
  assert.ok(!isMockModule(queueModule));
});

test('mocks and placeholders are refused outside local-dev', () => {
  assert.throws(() => assertWiring('demo', { queue: mockQueueModule }), /mock modules \[queue\]/);
  assert.throws(() => assertWiring('aws', { simulation: mockSimulationModule }), /Refusing/);
  if (queueModule.implementationStatus === 'placeholder') {
    assert.throws(() => assertWiring('aws', { queue: queueModule }), /unimplemented modules \[queue\]/);
  }
  assert.deepEqual(assertWiring('local-dev', { queue: mockQueueModule }), { mocks: ['queue'] });
});
