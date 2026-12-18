// The same API flows against the real @festiflow/queue and @festiflow/simulation, once implemented.
import { test } from 'node:test';
import { queueModule } from '@festiflow/queue';
import { simulationModule } from '@festiflow/simulation';
import { mockSimulationModule, mockQueueModule } from '@festiflow/mocks';
import { harness, registerApiFlowTests } from './harness.ts';

const q = queueModule.implementationStatus === 'implemented';
const s = simulationModule.implementationStatus === 'implemented';
if (q) {
  // Real queue; simulation real if available (compare test needs it), else the labelled mock.
  registerApiFlowTests(s ? 'real queue + real simulation' : 'real queue + mock simulation', () => harness({ queue: queueModule, simulation: s ? simulationModule : mockSimulationModule, kinds: s ? 'real' : 'mock' }));
} else {
  test('API flows against real @festiflow/queue', { skip: '@festiflow/queue is still a placeholder' }, () => {});
}
if (s && !q) registerApiFlowTests('mock queue + real simulation', () => harness({ queue: mockQueueModule, simulation: simulationModule }));
