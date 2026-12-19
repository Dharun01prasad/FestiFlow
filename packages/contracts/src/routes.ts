import type { Comparison, CompareRequest, FestiEvent, JoinResult, Observation, Pass, SessionPrincipal, Snapshot, Ticket } from './types.ts';
import type { StaffCode } from './setup.ts';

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
  // --- additive in contract 1.1 (no change to worker ports) ---
  /** Create or resume a guest session for an event. Sets an HttpOnly cookie and returns a bearer token for mobile. */
  guestSession: { method: 'POST', path: '/sessions/guest' },
  /** Local/demo only: exchange an isolated sample staff code for a staff session. Disabled in aws mode. */
  staffSession: { method: 'POST', path: '/sessions/staff' },
  /** The caller's server-bound principal. */
  me: { method: 'GET', path: '/me' },
  /** Public venue description (zones, stalls, lanes, walking times). */
  event: { method: 'GET', path: '/events/{eventId}' },
  /** Vendor desk: called tickets at the vendor's own stall (public ticket fields only). */
  calledTickets: { method: 'GET', path: '/stalls/{stallId}/called' },
  /** Opt-out: delete this guest's current zone observation immediately. */
  withdrawObservations: { method: 'DELETE', path: '/events/{eventId}/observations' },
  /** Local/demo only: advance the injected demo clock. Disabled in aws mode. */
  demoClock: { method: 'POST', path: '/demo/clock' },
  // --- additive in contract 1.2: organiser event setup (no change to worker ports) ---
  /** Organiser: create an event from an EventSetup. Returns staff codes and an organiser session for the new event. */
  createEvent: { method: 'POST', path: '/events' },
  /** Organiser of this event: replace its setup. Requires if-match-version = the event version. Seeded events are read-only. */
  updateEvent: { method: 'PUT', path: '/events/{eventId}' },
  /** Organiser of this event: the organiser and vendor staff codes. */
  staffCodes: { method: 'GET', path: '/events/{eventId}/staff-codes' },
  /** Sign out: delete the caller's session and clear the cookie. */
  endSession: { method: 'DELETE', path: '/sessions/current' },
} as const;

/** Additive revision of contract v1. Worker ports are unchanged. */
export const CONTRACT_REVISION = '1.2' as const;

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
  health: HealthBody;
  guestSession: SessionResponse;
  staffSession: SessionResponse;
  me: { principal: SessionPrincipal };
  event: { event: FestiEvent };
  calledTickets: { tickets: Ticket[] };
  demoClock: { now: string; offsetSeconds: number };
  withdrawObservations: { withdrawn: true };
  createEvent: SessionResponse & { event: FestiEvent; staffCodes: StaffCode[] };
  updateEvent: { event: FestiEvent; staffCodes: StaffCode[] };
  staffCodes: { staffCodes: StaffCode[] };
  endSession: { signedOut: true };
}

export type RuntimeModeName = 'local-dev' | 'demo' | 'aws';

export interface HealthBody {
  ok: true;
  contractVersion: number;
  mode: RuntimeModeName;
  /** Which implementations are wired. 'mock' is only possible in local-dev and must be shown in the UI. */
  modules: { queue: 'real' | 'mock'; simulation: 'real' | 'mock' };
  store: 'memory' | 'dynamodb';
  /** True when the demo clock is injected (local/demo only). */
  demoClock: boolean;
}

export interface GuestSessionBody { eventId: string }
export interface StaffSessionBody { code: string }
export interface DemoClockBody { advanceSeconds?: number; setIso?: string }
export interface SessionResponse {
  principal: SessionPrincipal;
  /** Bearer token for clients without cookies (mobile). Web relies on the HttpOnly cookie. */
  token: string;
}

/** Cookie carrying the session token on web. HttpOnly, SameSite=Lax. */
export const SESSION_COOKIE = 'ff_session';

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
