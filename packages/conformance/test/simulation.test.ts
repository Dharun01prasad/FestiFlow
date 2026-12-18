// Runs the simulation suite against @festiflow/simulation once it reports 'implemented'.
import { test } from 'node:test';
import { simulationModule } from '@festiflow/simulation';
import { runSimulationConformance } from '../src/index.ts';

if (simulationModule.implementationStatus !== 'implemented') {
  test('@festiflow/simulation conformance', { skip: '@festiflow/simulation is still a placeholder (implementationStatus !== "implemented")' }, () => {});
} else {
  // multiTieTodo: fix requested in the PR #4 review; the lead flips this to required when it lands.
  runSimulationConformance({ label: '@festiflow/simulation', module: simulationModule, surgeBudgetMs: 2000, multiTieTodo: true });
}
