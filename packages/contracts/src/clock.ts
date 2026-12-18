import type { Clock } from './ports.ts';

export const systemClock: Clock = { now: () => new Date() };

/** Demo/test clock. Only used where explicitly injected; never replaces production time. */
export interface ManualClock extends Clock {
  set(iso: string): void;
  advanceSeconds(seconds: number): void;
}

export function createManualClock(startIso: string): ManualClock {
  let ms = Date.parse(startIso);
  if (Number.isNaN(ms)) throw new Error(`Invalid clock start ${startIso}`);
  return {
    now: () => new Date(ms),
    set(iso) {
      const next = Date.parse(iso);
      if (Number.isNaN(next)) throw new Error(`Invalid clock time ${iso}`);
      ms = next;
    },
    advanceSeconds(seconds) {
      ms += seconds * 1000;
    },
  };
}

export function toIso(date: Date): string {
  return date.toISOString();
}

export function addSeconds(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

export function secondsBetween(fromIso: string, toIsoStr: string): number {
  return (Date.parse(toIsoStr) - Date.parse(fromIso)) / 1000;
}

export function isIsoUtc(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value) && !Number.isNaN(Date.parse(value));
}
