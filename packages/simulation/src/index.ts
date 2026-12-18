import type { ImplementationStatus, SimulationModule } from '@festiflow/contracts';
import { comparePlans } from './compare.ts';
import { simulate } from './surge.ts';
import { snapshotFromFrame } from './snapshot.ts';
import { walkingSeconds } from './walk.ts';

export { comparePlans, simulate, snapshotFromFrame, walkingSeconds };
export { frameAt } from './surge.ts';
export { pairedReplay } from './paired.ts';
export type { ReplayOptions } from './paired.ts';
export { visitorTrace, pairedSurge, totalsAt, summarizeTrace } from './trace.ts';
export type { VisitorTrace, Visit } from './trace.ts';
export { benchmarkSimulation } from './benchmark.ts';
export { countsAtMinute, estimateServiceSeconds, scheduleLine } from './line.ts';
export type { Arrival } from './line.ts';
export { outingFits } from './walk.ts';
export { currentZone, zoneForReading } from './zone.ts';
export type { LocalReading } from './zone.ts';
export { estimateCall, selectActivity } from './mobile.ts';
export type { ActivityRequest, ServiceEstimateInput } from './mobile.ts';

export const implementationStatus: ImplementationStatus = 'implemented';

export const simulationModule: SimulationModule = {
  get implementationStatus() {
    return implementationStatus;
  },
  comparePlans,
  simulate,
  snapshotFromFrame,
  walkingSeconds,
};
