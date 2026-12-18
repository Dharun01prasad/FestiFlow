import type { Comparison, CompareRequest, JoinResult, Observation, Pass, Snapshot, Ticket } from './types.ts';

/** All routes live under /api. Path params are written {name}. */
export const API_PREFIX = '/api';

/** Header carrying the client-generated idempotency/request id (UUID). */
export const REQUEST_ID_HEADER = 'x-request-id';
/** Optional client deadline in milliseconds; the server may shorten it. */
export const DEADLINE_HEADER = 'x-deadline-ms';
/** Optimistic concurrency on mutations: the ticket version the client last saw. */
export const IF_VERSION_HEADER = 'if-match-version';
/** Server time on every response, for clock-skew-free countdowns. */
export const SERVER_TIME_HEADER = 'x-server-time';

export const ROUTES = {
  joinQueue: { method: 'POST', path: '/events/{eventId}/tickets' },
  myPass: { method: 'GET', path: '/me/pass' },
  callNext: { method: 'POST', path: '/stalls/{stallId}/next' },
  redeem: { method: 'POST', path: '/tickets/{ticketId}/redeem' },
  expire: { method: 'POST', path: '/tickets/{ticketId}/expire' },
  cancel: { method: 'POST', path: '/tickets/{ticketId}/cancel' },
  snapshot: { method: 'GET', path: '/events/{eventId}/snapshot' },
  compare: { method: 'POST', path: '/events/{eventId}/compare' },
  observations: { method: 'POST', path: '/events/{eventId}/observations' },
  health: { method: 'GET', path: '/health' },
} as const;

export type RouteName = keyof typeof ROUTES;

// Request bodies. Identity (session, role, stall) comes from the server-bound session, never the body.
export interface JoinQueueBody { stallId: string }
export interface CallNextBody { laneId: string }
export interface RedeemBody { proof: string }
export type EmptyBody = Record<string, never>;
export interface CompareBody { baselinePlanId: string; plans: CompareRequest['plans']; snapshotVersion?: number }
export interface ObservationBody { zoneId: string; observedAt: string }

// Response bodies.
export interface RouteResponses {
  joinQueue: JoinResult;
  myPass: { pass: Pass | null };
  callNext: { ticket: Ticket | null };
  redeem: { ticket: Ticket };
  expire: { ticket: Ticket };
  cancel: { ticket: Ticket };
  snapshot: { snapshot: Snapshot };
  compare: { comparison: Comparison };
  observations: { accepted: boolean; observation: Observation | null };
  health: { ok: true; contractVersion: number; mode: 'local' | 'aws' };
}

/** Substitute {params} into a route path. Throws on a missing param. */
export function buildPath(path: string, params: Record<string, string> = {}): string {
  return path.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const value = params[key];
    if (value === undefined || value === '') throw new Error(`Missing path param ${key}`);
    return encodeURIComponent(value);
  });
}

/** Match a concrete path against a template. Returns params or null. */
export function matchPath(template: string, actual: string): Record<string, string> | null {
  const t = template.split('/').filter(Boolean);
  const a = actual.split('/').filter(Boolean);
  if (t.length !== a.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < t.length; i++) {
    const seg = t[i]!;
    const val = a[i]!;
    const m = /^\{(\w+)\}$/.exec(seg);
    if (m) params[m[1]!] = decodeURIComponent(val);
    else if (seg !== val) return null;
  }
  return params;
}
