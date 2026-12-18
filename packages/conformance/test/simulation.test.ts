// Runs the simulation suite against @festiflow/simulation once it reports 'implemented'.
import { test } from 'node:test';
import { simulationModule } from '@festiflow/simulation';
import { runSimulationConformance } from '../src/index.ts';

if (simulationModule.implementationStatus !== 'implemented') {
  test('@festiflow/simulation conformance', { skip: '@festiflow/simulation is still a placeholder (implementationStatus !== "implemented")' }, () => {});
} else {
  // rev 1.1 multi-plan tie rule is required (fixed in #6).
  runSimulationConformance({ label: '@festiflow/simulation', module: simulationModule, surgeBudgetMs: 2000, multiTieTodo: false });
}
