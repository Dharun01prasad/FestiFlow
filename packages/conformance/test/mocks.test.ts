// Validates the suites themselves against the lead's mocks. Always runs.
import { mockQueueModule, mockSimulationModule } from '@festiflow/mocks';
import { runQueueConformance, runQueueStoreConformance, runSimulationConformance } from '../src/index.ts';

runQueueStoreConformance('mock store', () => mockQueueModule.createMemoryQueueStore());
runQueueConformance({ label: 'mock queue', module: mockQueueModule });
runSimulationConformance({ label: 'mock simulation', module: mockSimulationModule });
