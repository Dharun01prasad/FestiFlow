/**
 * @festiflow/simulation — OWNER: Codex J (branch prefix feat/sim-).
 *
 * Replace these placeholders with the real implementation of SimulationModule
 * from @festiflow/contracts. Keep every export below, with these exact
 * signatures, and flip implementationStatus to 'implemented' when the
 * conformance suite passes:  npm run test:conformance
 *
 * Pure, deterministic, dependency-free. No AWS, DOM or network imports.
 * Placeholders throw NOT_IMPLEMENTED. They must never return fake data.
 */
import { notImplemented } from '@festiflow/contracts';
import type {
  CompareRequest,
  Comparison,
  FestiEvent,
  ImplementationStatus,
  Seconds,
  SimulationConfig,
  SimulationFrame,
  SimulationModule,
  SimulationRun,
  Snapshot,
} from '@festiflow/contracts';

export const implementationStatus: ImplementationStatus = 'placeholder';

export function comparePlans(_event: FestiEvent, _request: CompareRequest): Comparison {
  return notImplemented('simulation.comparePlans');
}

export function simulate(_event: FestiEvent, _config: SimulationConfig): SimulationRun {
  return notImplemented('simulation.simulate');
}

export function snapshotFromFrame(
  _event: FestiEvent,
  _config: SimulationConfig,
  _frame: Pick<SimulationFrame, 'tSeconds' | 'agents'>,
  _version: number,
): Snapshot {
  return notImplemented('simulation.snapshotFromFrame');
}

export function walkingSeconds(_event: FestiEvent, _fromZoneId: string, _toZoneId: string): Seconds | null {
  return notImplemented('simulation.walkingSeconds');
}

/** Compile-time check that this module satisfies the frozen port. Keep it. */
export const simulationModule: SimulationModule = {
  get implementationStatus() {
    return implementationStatus;
  },
  comparePlans,
  simulate,
  snapshotFromFrame,
  walkingSeconds,
};
