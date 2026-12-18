import { FestiError } from '@festiflow/contracts';

export function check(valid: boolean, message: string): asserts valid {
  if (!valid) throw new FestiError('BAD_REQUEST', message);
}

export function count(value: number): number {
  check(Number.isSafeInteger(value) && value >= 0, 'Expected a non-negative integer count');
  return value;
}

export function seconds(value: number, positive = false): number {
  check(Number.isFinite(value) && (positive ? value > 0 : value >= 0), 'Invalid duration in seconds');
  return value;
}

/** Median of at least three completed services. A short history uses the configured pace. */
export function estimateServiceSeconds(configured: number, samples: readonly number[]) {
  const sorted = samples.map(s => seconds(s, true)).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const assumed = sorted.length < 3;
  const serviceSeconds = assumed ? seconds(configured, true) : sorted.length % 2 ? sorted[mid]!
    : sorted[mid - 1]! + (sorted[mid]! - sorted[mid - 1]!) / 2;
  return { serviceSeconds, serviceSecondsSource: assumed ? 'assumed' as const : 'observed' as const };
}

export interface Arrival {
  id: number;
  arrivalSeconds: number;
  serviceSeconds: number;
}

/** Input order breaks simultaneous arrival ties. Worker indices break availability ties. */
export function scheduleLine(arrivals: readonly Arrival[], workers: number, paused = false) {
  const free = Array<number>(paused ? 0 : Math.min(count(workers), arrivals.length)).fill(0);
  const visits = [...arrivals].sort((a, b) => a.arrivalSeconds - b.arrivalSeconds).map(visit => {
    const arrival = seconds(visit.arrivalSeconds);
    const duration = seconds(visit.serviceSeconds, true);
    if (!free.length) return { ...visit, worker: null, startSeconds: null, completionSeconds: null, waitSeconds: null };
    let worker = 0;
    for (let i = 1; i < free.length; i++) if (free[i]! < free[worker]!) worker = i;
    const startSeconds = Math.max(arrival, free[worker]!);
    const completionSeconds = seconds(startSeconds + duration);
    free[worker] = completionSeconds;
    return { ...visit, worker, startSeconds, completionSeconds, waitSeconds: startSeconds - arrival };
  });
  const feasible = !visits.length || free.length > 0;
  return { feasible, clearSeconds: feasible ? free.reduce((a, b) => Math.max(a, b), 0) : null, visits };
}

/** Sample any minute, even for an indefinitely paused line. Intervals are half open. */
export function countsAtMinute(line: ReturnType<typeof scheduleLine>, minute: number) {
  const t = seconds(count(minute) * 60);
  let waiting = 0, serving = 0, completed = 0;
  for (const v of line.visits) {
    if (v.arrivalSeconds > t) break;
    if (v.startSeconds === null || t < v.startSeconds) waiting++;
    else if (v.completionSeconds !== null && t >= v.completionSeconds) completed++;
    else serving++;
  }
  return { waiting, serving, completed };
}
