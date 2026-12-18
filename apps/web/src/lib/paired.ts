/**
 * Paired drain curves: the same demand under two staffing plans, minute by minute.
 * Uses exactly the comparePlans model (contract ports.ts): no arrivals, no travel,
 * each worker serves one guest per serviceSeconds. Stall clears at
 * ceil(demand / workers) * serviceSeconds; a stall with demand and no workers never clears.
 */
import type { Plan, Snapshot } from '@festiflow/contracts';

export interface PairedSeries { planId: string; label: string; points: Array<{ minute: number; waiting: number }>; clearSeconds: number | null }

export function remainingAt(demand: number, workers: number, serviceSeconds: number, tSeconds: number): number {
  if (demand <= 0) return 0;
  if (workers <= 0) return demand;
  return Math.max(0, demand - workers * Math.floor(tSeconds / serviceSeconds));
}

export function clearSeconds(demand: number, workers: number, serviceSeconds: number): number | null {
  if (demand <= 0) return 0;
  if (workers <= 0) return null;
  return Math.ceil(demand / workers) * serviceSeconds;
}

export function pairedSeries(snapshot: Snapshot, plans: Plan[], horizonMinutes?: number): PairedSeries[] {
  const queues = snapshot.queues.map((q) => ({ stallId: q.stallId, demand: q.waiting + q.called, service: q.serviceSeconds }));
  const clears = plans.map((p) => {
    const per = queues.map((q) => clearSeconds(q.demand, p.workers[q.stallId] ?? 0, q.service));
    return per.some((c) => c === null) ? null : Math.max(0, ...(per as number[]));
  });
  const finite = clears.filter((c): c is number => c !== null);
  const horizon = horizonMinutes ?? Math.max(10, Math.ceil((Math.max(0, ...finite) / 60) * 1.1));
  return plans.map((p, i) => ({
    planId: p.id,
    label: p.label,
    clearSeconds: clears[i]!,
    points: Array.from({ length: horizon + 1 }, (_, m) => ({
      minute: m,
      waiting: queues.reduce((sum, q) => sum + remainingAt(q.demand, p.workers[q.stallId] ?? 0, q.service, m * 60), 0),
    })),
  }));
}
