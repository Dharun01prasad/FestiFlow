import { isIsoUtc } from '@festiflow/contracts';
import type { CompareRequest, Comparison, FestiEvent, Plan, PlanResult } from '@festiflow/contracts';
import { check, count, seconds } from './line.ts';

export function validatePlan(event: FestiEvent, plan: Plan) {
  let total = 0;
  for (const [id, n] of Object.entries(plan.workers)) {
    check(event.stalls.some(s => s.id === id && s.kind === 'queue'), 'Workers require a queue stall');
    total += count(n);
  }
  check(total <= count(event.trainedWorkers), 'Plan exceeds the trained workforce');
}

/** Closed form of scheduleLine for simultaneous arrivals and a constant service time. */
export function comparePlans(event: FestiEvent, request: CompareRequest): Comparison {
  const { snapshot, baselinePlanId, plans } = request;
  const { eventId, version, source, seed, sampledAt, queues } = snapshot;
  check(eventId === event.id && request.eventId === event.id, 'Event mismatch');
  count(version);
  check(isIsoUtc(sampledAt) && (source === 'live' ? seed === null :
    source === 'rehearsal' && Number.isSafeInteger(seed)), 'Invalid snapshot metadata');
  check(plans.some(p => p.id === baselinePlanId) && new Set(plans.map(p => p.id)).size === plans.length,
    'Require unique plans including the baseline');
  check(Array.isArray(queues) && new Set(queues.map(q => q.stallId)).size === queues.length,
    'Expected distinct queues');
  const assumptions = ['All waiting and called guests arrive together. No later arrivals or travel.',
    'Each proposed worker is available immediately and serves one guest at a time.'];
  const demand = queues.map(q => {
    check(event.stalls.some(s => s.id === q.stallId && s.kind === 'queue'), 'Unknown queue');
    seconds(q.serviceSeconds, true);
    count(q.servingWorkers);
    check(q.serviceSecondsSource === 'assumed' || q.serviceSecondsSource === 'observed', 'Unknown service source');
    assumptions.push(`${q.stallId}: ${q.serviceSeconds} s per guest (${q.serviceSecondsSource}).`);
    if (!q.servingWorkers) assumptions.push(`${q.stallId} currently has no open counters. Staffing it assumes reopening.`);
    return count(count(q.waiting) + count(q.called));
  });
  const results: PlanResult[] = plans.map(plan => {
    validatePlan(event, plan);
    let clearSeconds: number | null = 0;
    const stalls = queues.map(({ stallId, serviceSeconds }, i) => {
      const n = demand[i]!;
      const workers = Object.hasOwn(plan.workers, stallId) ? plan.workers[stallId]! : 0;
      const finish = !n ? 0 : !workers ? null : seconds(Math.ceil(n / workers) * serviceSeconds);
      if (finish === null || clearSeconds === null) clearSeconds = null;
      else clearSeconds = Math.max(finish, clearSeconds);
      return { stallId, demand: n, workers, serviceSeconds, clearSeconds: finish };
    });
    if (clearSeconds === null) assumptions.push(`${plan.id} is infeasible: demand without staff.`);
    return { planId: plan.id, stalls, clearSeconds, benefitSeconds: null, downsides: [] };
  });
  const base = results.find(r => r.planId === baselinePlanId)!;
  let best = base;
  for (const result of results) {
    const finish = result.clearSeconds;
    if (finish !== null && (best.clearSeconds === null || finish < best.clearSeconds)) best = result;
    if (base.clearSeconds !== null && finish !== null) result.benefitSeconds = base.clearSeconds - finish;
    result.stalls.forEach(({ stallId, clearSeconds: planSeconds }, i) => {
      const baselineSeconds = base.stalls[i]!.clearSeconds;
      if (baselineSeconds !== null && (planSeconds === null || planSeconds > baselineSeconds)) {
        result.downsides.push({ stallId, baselineSeconds, planSeconds });
      }
    });
  }
  // Strict improvements above preserve the baseline or the first fastest alternative.
  const tie = best.clearSeconds !== null && results.some(r => r !== best && r.clearSeconds === best.clearSeconds);
  return { eventId, version, source, seed, sampledAt, baselinePlanId, tie,
    recommendedPlanId: best.planId, results, assumptions };
}
