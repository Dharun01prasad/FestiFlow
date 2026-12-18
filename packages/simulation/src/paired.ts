import { STALL, SURGE_CONFIG } from '@festiflow/contracts';
import type { FestiEvent, Plan } from '@festiflow/contracts';
import { validatePlan } from './compare.ts';
import { check, count, countsAtMinute, scheduleLine, seconds } from './line.ts';

export interface ReplayOptions {
  /** Per stall, either a number of simultaneous arrivals or their arrival times in seconds. */
  demand?: Readonly<Record<string, number | readonly number[]>>;
  serviceSeconds?: Readonly<Record<string, number>>;
  minutes?: number;
}

export function checkPlans(event: FestiEvent, plans: readonly Plan[]) {
  check(plans.length >= 2 && new Set(plans.map(p => p.id)).size === plans.length,
    'Paired replay requires at least two distinct plans');
  for (const plan of plans) validatePlan(event, plan);
}

/** The same deterministic arrivals are scheduled independently for each staffing plan. */
export function pairedReplay(event: FestiEvent, seed: number, plans: readonly Plan[], options: ReplayOptions = {}) {
  checkPlans(event, plans);
  check(Number.isSafeInteger(seed), 'Invalid rehearsal seed');
  const {
    demand = { [STALL.cocoa]: 60, [STALL.photos]: 20 },
    serviceSeconds = SURGE_CONFIG.serviceSeconds, minutes = 40,
  } = options;
  const queues = event.stalls.filter(s => s.kind === 'queue');
  check(Object.keys(demand).every(id => queues.some(q => q.id === id)), 'Unknown demand stall');
  const samples = count(minutes) + 1;
  let size = 0;
  for (const value of Object.values(demand)) size += typeof value === 'number' ? count(value) : value.length;
  check(samples * (size + queues.length + 1) * plans.length <= 5_000_000, 'Replay exceeds sampling budget');

  const inputs = queues.map(({ id }) => {
    const values = Object.hasOwn(demand, id) ? demand[id]! : 0;
    const service = seconds(serviceSeconds[id]!, true);
    const times = typeof values === 'number' ? Array<number>(values).fill(0) : values;
    const arrivals = times.map((arrivalSeconds, index) => ({ id: index, arrivalSeconds, serviceSeconds: service }));
    return { stallId: id, arrivals };
  });
  const results = plans.map(plan => {
    const lines = inputs.map(({ stallId, arrivals }) => ({
      stallId, line: scheduleLine(arrivals, plan.workers[stallId] ?? 0),
    }));
    const clearSeconds = lines.reduce<number | null>((latest, { line }) =>
      latest === null || line.clearSeconds === null ? null : Math.max(latest, line.clearSeconds), 0);
    return {
      planId: plan.id, clearSeconds,
      minutes: Array.from({ length: samples }, (_, minute) => ({
        minute,
        stalls: lines.map(({ stallId, line }) => ({ stallId, ...countsAtMinute(line, minute) })),
      })),
    };
  });
  return { eventId: event.id, source: 'rehearsal' as const, seed, results };
}
