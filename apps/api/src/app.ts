/**
 * FestiFlow API application: session binding, handlers and live snapshots.
 * Stateless per request: all state lives in the QueueStore and the KvStore.
 */
import { randomBytes } from 'node:crypto';
import {
  DEMO_EVENT_ID,
  E2E_EVENT_ID,
  FestiError,
  IF_VERSION_HEADER,
  OBSERVATION_TTL_SECONDS,
  SESSION_COOKIE,
  crockfordEncode,
  makeWinterMarketEvent,
  parseCallNextBody,
  parseCompareBody,
  parseJoinQueueBody,
  parseObservationBody,
  parseRedeemBody,
  requireId,
  secondsBetween,
} from '@festiflow/contracts';
import type {
  Clock,
  FestiEvent,
  HealthBody,
  QueueModule,
  QueueStore,
  Role,
  RuntimeModeName,
  SessionPrincipal,
  SimulationModule,
  Snapshot,
  Ticket,
  TicketRecord,
  VenueGeoAnchor,
} from '@festiflow/contracts';
import type { KvStore } from './kv.ts';
import { createRouter } from './router.ts';
import type { RouteContext, RouteHandler } from './router.ts';

export const SESSION_TTL_SECONDS = 12 * 60 * 60;

/**
 * Isolated sample staff codes. Only honoured when mode !== 'aws'. They grant
 * staff roles on the demo and e2e events and are documented as local-only.
 */
export const SAMPLE_STAFF_CODES: Readonly<Record<string, { role: Exclude<Role, 'guest'>; stallId: string | null }>> = {
  'demo-vendor-cocoa': { role: 'vendor', stallId: 'cocoa' },
  'demo-vendor-photos': { role: 'vendor', stallId: 'photos' },
  'demo-organiser': { role: 'organiser', stallId: null },
};

export interface AppConfig {
  mode: RuntimeModeName;
  queue: QueueModule;
  simulation: SimulationModule;
  moduleKinds: HealthBody['modules'];
  queueStore: QueueStore;
  kv: KvStore;
  /** Real time source. The demo clock offset (local/demo only) is added on top. */
  baseClock?: Clock;
  /** Proof generator injected into the engine. Default: 16 Crockford base32 characters. */
  newProof?: () => string;
  /** Stable server-only proof secret (contract rev 1.1). Passed to the engine; never logged. */
  proofSecret?: string;
  /** Organiser-configured venue location (lat, lng, rotation) for on-device zone mapping. */
  venueGeo?: VenueGeoAnchor;
  /** Mark cookies Secure (true behind HTTPS). */
  secureCookies?: boolean;
}

/** 16 Crockford base32 characters (80 random bits). */
export function crockfordProof(): string {
  return crockfordEncode(randomBytes(10));
}

/** Normalise typed proofs: uppercase, strip spaces/dashes, map ambiguous letters. */
export function normaliseProof(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function createApp(cfg: AppConfig) {
  const events = new Map<string, FestiEvent>([DEMO_EVENT_ID, E2E_EVENT_ID].map((id) => [id, { ...makeWinterMarketEvent(id), ...(cfg.venueGeo ? { geo: cfg.venueGeo } : {}) }]));
  const base = cfg.baseClock ?? { now: () => new Date() };
  const local = cfg.mode !== 'aws';
  const newProof = cfg.newProof ?? (() => crockfordProof());

  async function clockOffset(): Promise<number> {
    return local ? ((await cfg.kv.get<number>('demo', 'clock-offset')) ?? 0) : 0;
  }
  async function requestClock(): Promise<Clock> {
    const off = await clockOffset();
    return { now: () => new Date(base.now().getTime() + off * 1000) };
  }

  function eventOf(id: string): FestiEvent {
    const e = events.get(id);
    if (!e) throw new FestiError('NOT_FOUND', `Unknown event ${id}`);
    return e;
  }

  function tokenFrom(ctx: RouteContext): string | null {
    const auth = ctx.headers.authorization;
    if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
    return parseCookies(ctx.headers.cookie)[SESSION_COOKIE] ?? null;
  }

  async function principalOf(ctx: RouteContext): Promise<SessionPrincipal> {
    const token = tokenFrom(ctx);
    if (!token || !TOKEN_RE.test(token)) throw new FestiError('UNAUTHENTICATED', 'Sign in or join first');
    const p = await cfg.kv.get<SessionPrincipal>('session', token);
    if (!p) throw new FestiError('UNAUTHENTICATED', 'Session expired; please join again');
    return p;
  }

  async function requireRole(ctx: RouteContext, role: Role): Promise<SessionPrincipal> {
    const p = await principalOf(ctx);
    if (p.role !== role) throw new FestiError('FORBIDDEN', `This action needs the ${role} role`);
    return p;
  }

  async function createSession(principal: Omit<SessionPrincipal, 'sessionId'>) {
    const token = randomBytes(32).toString('base64url');
    const p: SessionPrincipal = { ...principal, sessionId: `s_${randomBytes(12).toString('base64url')}` };
    await cfg.kv.put('session', token, p, SESSION_TTL_SECONDS);
    const cookie = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${cfg.secureCookies ? '; Secure' : ''}`;
    return { body: { principal: p, token }, headers: { 'set-cookie': cookie } };
  }

  async function engineFor(eventId: string) {
    const event = eventOf(eventId);
    const clock = await requestClock();
    return { event, clock, engine: cfg.queue.createQueueEngine({ event, store: cfg.queueStore, clock, ...(cfg.proofSecret ? { proofSecret: cfg.proofSecret } : { newProof }) }) };
  }

  /** Idempotency keys are scoped to the session so one client cannot replay another's result. */
  const scoped = (p: SessionPrincipal, requestId: string) => `${p.sessionId}:${requestId}`;

  /**
   * Parse if-match-version. It is passed to the engine (expectedVersion) so the check happens
   * after idempotent receipt replay and atomically with the write, never as a separate read here.
   */
  function expectedVersion(ctx: RouteContext): { expectedVersion?: number } {
    const raw = ctx.headers[IF_VERSION_HEADER];
    if (raw === undefined || raw === '') return {};
    const v = Number(raw);
    if (!Number.isSafeInteger(v) || v < 1) throw new FestiError('BAD_REQUEST', `${IF_VERSION_HEADER} must be a positive integer`);
    return { expectedVersion: v };
  }

  function publicTicket(r: TicketRecord): Ticket {
    const { sessionId: _s, proofHash: _p, ...t } = r;
    return t;
  }

  async function liveSnapshot(eventId: string): Promise<Snapshot> {
    const { engine, clock } = await engineFor(eventId);
    const event = eventOf(eventId);
    const now = clock.now();
    const queues = await engine.queueCounts(eventId);
    const obs = await cfg.kv.list<{ zoneId: string; observedAt: string }>(`obs#${eventId}`);
    const nowIso = now.toISOString();
    const fresh = obs.filter((o) => secondsBetween(o.value.observedAt, nowIso) <= OBSERVATION_TTL_SECONDS);
    return {
      eventId,
      version: now.getTime(),
      source: 'live',
      seed: null,
      sampledAt: nowIso,
      queues,
      zones: event.zones.map((z) => ({ zoneId: z.id, count: fresh.filter((o) => o.value.zoneId === z.id).length, basis: 'opt-in-observations' as const })),
    };
  }

  const localOnly = () => {
    if (!local) throw new FestiError('FORBIDDEN', 'Sample roles and the demo clock are disabled in aws mode');
  };

  const handlers: Partial<Record<string, RouteHandler>> = {
    health: async () => ({
      body: { ok: true, contractVersion: 1, mode: cfg.mode, modules: cfg.moduleKinds, store: cfg.kv.kind, demoClock: local } satisfies HealthBody,
    }),

    guestSession: async (ctx) => {
      const b = (ctx.body ?? {}) as { eventId?: unknown };
      const eventId = requireId(b.eventId, 'eventId');
      eventOf(eventId);
      // Resume an existing guest session for the same event instead of minting a new identity.
      const token = tokenFrom(ctx);
      if (token && TOKEN_RE.test(token)) {
        const p = await cfg.kv.get<SessionPrincipal>('session', token);
        if (p && p.role === 'guest' && p.eventId === eventId) return { body: { principal: p, token } };
      }
      return createSession({ role: 'guest', eventId, stallId: null });
    },

    staffSession: async (ctx) => {
      localOnly();
      const b = (ctx.body ?? {}) as { code?: unknown; eventId?: unknown };
      const code = typeof b.code === 'string' ? b.code.trim() : '';
      const sample = SAMPLE_STAFF_CODES[code];
      if (!sample) throw new FestiError('UNAUTHENTICATED', 'Unknown staff code');
      const eventId = b.eventId === undefined ? DEMO_EVENT_ID : requireId(b.eventId, 'eventId');
      eventOf(eventId);
      return createSession({ role: sample.role, eventId, stallId: sample.stallId });
    },

    me: async (ctx) => ({ body: { principal: await principalOf(ctx) } }),

    event: async (ctx) => ({ body: { event: eventOf(ctx.params.eventId!) } }),

    joinQueue: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const eventId = ctx.params.eventId!;
      if (p.eventId !== eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      const { stallId } = parseJoinQueueBody(ctx.body);
      const { engine } = await engineFor(eventId);
      return { status: 201, body: await engine.join({ requestId: scoped(p, ctx.requestId), eventId, stallId, sessionId: p.sessionId }) };
    },

    myPass: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const { engine } = await engineFor(p.eventId);
      return { body: { pass: await engine.getPass(p.eventId, p.sessionId) } };
    },

    cancel: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const { engine } = await engineFor(p.eventId);
      return { body: { ticket: await engine.cancel({ requestId: scoped(p, ctx.requestId), ticketId: ctx.params.ticketId!, sessionId: p.sessionId, ...expectedVersion(ctx) }) } };
    },

    callNext: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      if (p.stallId !== ctx.params.stallId) throw new FestiError('FORBIDDEN', 'You can only call guests at your own stall');
      const { laneId } = parseCallNextBody(ctx.body);
      const { engine } = await engineFor(p.eventId);
      return { body: { ticket: await engine.callNext({ requestId: scoped(p, ctx.requestId), eventId: p.eventId, stallId: p.stallId, laneId }) } };
    },

    calledTickets: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      if (p.stallId !== ctx.params.stallId) throw new FestiError('FORBIDDEN', 'You can only view your own stall');
      const all = await cfg.queueStore.listStallTickets(p.eventId, p.stallId);
      return { body: { tickets: all.filter((t) => t.status === 'called').map(publicTicket) } };
    },

    redeem: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      const { proof } = parseRedeemBody(ctx.body);
      const { engine } = await engineFor(p.eventId);
      return { body: { ticket: await engine.redeem({ requestId: scoped(p, ctx.requestId), ticketId: ctx.params.ticketId!, stallId: p.stallId!, proof: normaliseProof(proof), ...expectedVersion(ctx) }) } };
    },

    expire: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      const { engine } = await engineFor(p.eventId);
      return { body: { ticket: await engine.expire({ requestId: scoped(p, ctx.requestId), ticketId: ctx.params.ticketId!, stallId: p.stallId!, ...expectedVersion(ctx) }) } };
    },

    snapshot: async (ctx) => {
      const p = await requireRole(ctx, 'organiser');
      if (p.eventId !== ctx.params.eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      return { body: { snapshot: await liveSnapshot(p.eventId) } };
    },

    compare: async (ctx) => {
      const p = await requireRole(ctx, 'organiser');
      if (p.eventId !== ctx.params.eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      const body = parseCompareBody(ctx.body);
      const snapshot = await liveSnapshot(p.eventId);
      const comparison = cfg.simulation.comparePlans(eventOf(p.eventId), { eventId: p.eventId, snapshot, baselinePlanId: body.baselinePlanId, plans: body.plans });
      return { body: { comparison } };
    },

    observations: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const eventId = ctx.params.eventId!;
      if (p.eventId !== eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      const o = parseObservationBody(ctx.body);
      const event = eventOf(eventId);
      if (!event.zones.some((z) => z.id === o.zoneId)) throw new FestiError('BAD_REQUEST', 'Unknown zone');
      const now = (await requestClock()).now().toISOString();
      const age = secondsBetween(o.observedAt, now);
      // Stale or future-dated readings are dropped, not stored.
      if (age > OBSERVATION_TTL_SECONDS || age < -5) return { body: { accepted: false, observation: null } };
      const observation = { eventId, zoneId: o.zoneId, observedAt: o.observedAt };
      // Keyed by session: at most one current zone per guest, no history, no coordinates.
      await cfg.kv.put(`obs#${eventId}`, p.sessionId, { zoneId: o.zoneId, observedAt: o.observedAt }, OBSERVATION_TTL_SECONDS);
      return { body: { accepted: true, observation } };
    },

    withdrawObservations: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      await cfg.kv.delete(`obs#${ctx.params.eventId!}`, p.sessionId);
      return { body: { withdrawn: true } };
    },

    demoClock: async (ctx) => {
      localOnly();
      await principalOf(ctx);
      const b = (ctx.body ?? {}) as { advanceSeconds?: unknown; setIso?: unknown };
      let off = await clockOffset();
      if (typeof b.setIso === 'string') {
        const target = Date.parse(b.setIso);
        if (Number.isNaN(target)) throw new FestiError('BAD_REQUEST', 'setIso must be an ISO timestamp');
        off = Math.round((target - base.now().getTime()) / 1000);
      } else if (typeof b.advanceSeconds === 'number' && Number.isFinite(b.advanceSeconds) && Math.abs(b.advanceSeconds) <= 86400) {
        off += Math.round(b.advanceSeconds);
      } else {
        throw new FestiError('BAD_REQUEST', 'Send advanceSeconds (|n| <= 86400) or setIso');
      }
      await cfg.kv.put('demo', 'clock-offset', off);
      return { body: { now: new Date(base.now().getTime() + off * 1000).toISOString(), offsetSeconds: off } };
    },
  };

  return createRouter({ clock: base, clockFor: requestClock, mode: cfg.mode, handlers });
}
