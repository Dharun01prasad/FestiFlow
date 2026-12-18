import type { FestiEvent, Plan, SimulationConfig } from '@festiflow/contracts';
import { validatePlan } from './compare.ts';
import { check, count, scheduleLine, seconds } from './line.ts';
import { checkPlans } from './paired.ts';
import { route } from './walk.ts';

function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Generate all choices before assigning workers. The concert ends at second zero. */
function release(event: FestiEvent, config: SimulationConfig) {
  const stage = event.zones.find(z => z.kind === 'stage');
  check(!!stage && event.stalls.length > 0, 'Need a stage and destinations');
  check(Number.isSafeInteger(config.seed), 'Invalid rehearsal seed');
  check(count(config.visitorCount) <= 5_000_000, 'Too many visitors');
  const destinations = event.stalls.map(stall => ({
    stallId: stall.id, zoneId: stall.zoneId, kind: stall.kind,
    path: route(event, stage.id, stall.zoneId),
    serviceSeconds: stall.kind === 'activity' ? 60 : seconds(config.serviceSeconds[stall.id]!, true),
  }));
  const random = generator(config.seed);
  const visitors = Array.from({ length: config.visitorCount }, (_, id) => {
    const destination = destinations[Math.floor(random() * destinations.length)]!;
    const travelSeconds = destination.path?.seconds ?? null;
    return {
      id, entrySeconds: 0, stallId: destination.stallId, travelSeconds,
      arrivalSeconds: travelSeconds, serviceSeconds: destination.serviceSeconds,
      dx: random() * 4 - 2, dy: random() * 4 - 2,
    };
  });
  return { eventId: event.id, source: 'rehearsal' as const, seed: config.seed,
    stageId: stage.id, destinations, visitors };
}

function assign(demand: ReturnType<typeof release>, plan: Plan) {
  const visitors = demand.visitors.map(v => ({
    ...v, worker: null as number | null, startSeconds: null as number | null,
    completionSeconds: null as number | null, waitSeconds: null as number | null,
  }));
  for (const dest of demand.destinations) {
    if (!dest.path) continue;
    const line = visitors.filter(v => v.stallId === dest.stallId);
    if (dest.kind === 'activity') {
      for (const v of line) {
        v.startSeconds = v.arrivalSeconds;
        v.completionSeconds = seconds(v.arrivalSeconds! + v.serviceSeconds);
        v.waitSeconds = 0;
      }
      continue;
    }
    const arrivals = line.map(v => ({ id: v.id, arrivalSeconds: v.arrivalSeconds!, serviceSeconds: v.serviceSeconds }));
    for (const visit of scheduleLine(arrivals, plan.workers[dest.stallId] ?? 0).visits) {
      Object.assign(visitors[visit.id]!, visit);
    }
  }
  return { ...demand, planId: plan.id, visitors };
}

export type VisitorTrace = ReturnType<typeof assign>;
export type Visit = VisitorTrace['visitors'][number];

export function visitorTrace(event: FestiEvent, config: SimulationConfig): VisitorTrace {
  validatePlan(event, config.plan);
  return assign(release(event, config), config.plan);
}

export function pairedSurge(event: FestiEvent, config: SimulationConfig, plans: readonly Plan[]): VisitorTrace[] {
  checkPlans(event, plans);
  const demand = release(event, config);
  return plans.map(plan => assign(demand, plan));
}

export function phaseAt(v: Visit, t: number) {
  if (t < v.entrySeconds) return 'pending';
  if (v.arrivalSeconds === null) return 'stranded';
  if (t < v.arrivalSeconds) return 'travelling';
  if (v.startSeconds === null || t < v.startSeconds) return 'waiting';
  if (v.completionSeconds !== null && t >= v.completionSeconds) return 'completed';
  return 'serving';
}

/** Activities count as in progress under serving. An unstaffed but reachable line keeps waiting. */
export function totalsAt(trace: VisitorTrace, tSeconds: number) {
  seconds(tSeconds);
  const totals = { admitted: 0, travelling: 0, waiting: 0, serving: 0, completed: 0, stranded: 0 };
  for (const visitor of trace.visitors) {
    const phase = phaseAt(visitor, tSeconds);
    if (phase === 'pending') continue;
    totals.admitted++;
    totals[phase]++;
  }
  return totals;
}

/** Full forecast waits for queue visitors who eventually start, even beyond the sampled horizon. */
export function summarizeTrace(trace: VisitorTrace, tSeconds: number) {
  const waits = trace.visitors.flatMap(v => v.worker !== null && v.waitSeconds !== null ? [v.waitSeconds] : []);
  waits.sort((a, b) => a - b);
  const clearSeconds = trace.visitors.reduce<number | null>((last, v) =>
    last === null || v.completionSeconds === null ? null : Math.max(last, v.completionSeconds), 0);
  return {
    planId: trace.planId, tSeconds, ...totalsAt(trace, tSeconds), clearSeconds, waitSamples: waits.length,
    meanWaitSeconds: waits.length ? waits.reduce((mean, n, i) => mean + (n - mean) / (i + 1), 0) : null,
    p90WaitSeconds: waits[Math.ceil(waits.length * 0.9) - 1] ?? null,
    disconnectedStallIds: trace.destinations.filter(d => !d.path).map(d => d.stallId),
  };
}
