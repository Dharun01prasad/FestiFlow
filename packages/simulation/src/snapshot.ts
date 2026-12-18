import { addSeconds, isIsoUtc } from '@festiflow/contracts';
import type { FestiEvent, SimulationConfig, SimulationFrame, Snapshot } from '@festiflow/contracts';
import { check, count, seconds } from './line.ts';
import { validatePlan } from './compare.ts';

export function snapshotFromFrame(event: FestiEvent, config: SimulationConfig,
  frame: Pick<SimulationFrame, 'tSeconds' | 'agents'>, version: number): Snapshot {
  validatePlan(event, config.plan);
  check(Number.isSafeInteger(config.seed) && isIsoUtc(config.startAt), 'Invalid seed or start time');
  const waiting = new Map<string, number>();
  const occupancy = new Map<string, number>();
  for (const a of frame.agents) {
    if (a.zoneId !== null) occupancy.set(a.zoneId, (occupancy.get(a.zoneId) ?? 0) + 1);
    if (a.activity === 'queueing' && a.targetStallId !== null) {
      waiting.set(a.targetStallId, (waiting.get(a.targetStallId) ?? 0) + 1);
    }
  }
  return {
    eventId: event.id, version: count(version), source: 'rehearsal', seed: config.seed,
    sampledAt: addSeconds(config.startAt, seconds(frame.tSeconds)),
    queues: event.stalls.filter(s => s.kind === 'queue').map(({ id }) => ({
      stallId: id, waiting: waiting.get(id) ?? 0, called: 0,
      servingWorkers: config.plan.workers[id] ?? 0,
      serviceSeconds: seconds(config.serviceSeconds[id]!, true), serviceSecondsSource: 'assumed',
    })),
    zones: event.zones.map(({ id }) => ({ zoneId: id, count: occupancy.get(id) ?? 0, basis: 'synthetic' })),
  };
}
