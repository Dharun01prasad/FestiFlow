/**
 * FestiFlow API application: session binding, handlers and live snapshots.
 * Stateless per request: all state lives in the QueueStore and the KvStore.
 */
import { randomBytes } from 'node:crypto';
import {
  ACTIVE_TICKET_STATUSES,
  DEMO_EVENT_ID,
  E2E_EVENT_ID,
  FestiError,
  IF_VERSION_HEADER,
  OBSERVATION_TTL_SECONDS,
  SESSION_COOKIE,
  crockfordEncode,
  eventFromSetup,
  isSeededEvent,
  makeWinterMarketEvent,
  parseEventSetup,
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
  StaffCode,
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

/** Staff code minted for an organiser-created event: role prefix plus 12 Crockford characters (60 random bits). */
export function mintStaffCode(role: 'organiser' | 'vendor'): string {
  const c = crockfordEncode(randomBytes(8)).slice(0, 12);
  return `${role === 'organiser' ? 'ORG' : 'VEN'}-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8, 12)}`;
}

/** URL-safe event id from the organiser's event name plus a random suffix. */
export function eventIdFor(name: string): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'event';
  return `${slug}-${crockfordEncode(randomBytes(3)).toLowerCase()}`;
}

interface MintedCode { role: 'organiser' | 'vendor'; eventId: string; stallId: string | null }

export function createApp(cfg: AppConfig) {
  // Seeded fixture events are read-only. Organiser-created events live in the KV store.
  const seeded = new Map<string, FestiEvent>([DEMO_EVENT_ID, E2E_EVENT_ID].map((id) => [id, { ...makeWinterMarketEvent(id), ...(cfg.venueGeo ? { geo: cfg.venueGeo } : {}) }]));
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

  async function eventOf(id: string): Promise<FestiEvent> {
    const e = seeded.get(id) ?? (await cfg.kv.get<FestiEvent>('event', id));
    if (!e) throw new FestiError('NOT_FOUND', `Unknown event ${id}`);
    return e;
  }

  /** Keep one organiser code and one vendor code per queue stall; drop codes for removed stalls. */
  async function syncStaffCodes(event: FestiEvent): Promise<StaffCode[]> {
    const existing = (await cfg.kv.get<StaffCode[]>('eventcodes', event.id)) ?? [];
    const queueStalls = event.stalls.filter((s) => s.kind === 'queue');
    const next: StaffCode[] = [];
    const org = existing.find((c) => c.role === 'organiser');
    next.push({ code: org?.code ?? mintStaffCode('organiser'), role: 'organiser', stallId: null, label: 'Organiser' });
    for (const st of queueStalls) {
      const old = existing.find((c) => c.role === 'vendor' && c.stallId === st.id);
      next.push({ code: old?.code ?? mintStaffCode('vendor'), role: 'vendor', stallId: st.id, label: `Vendor: ${st.name}` });
    }
    for (const c of existing) if (!next.some((n) => n.code === c.code)) await cfg.kv.delete('staffcode', c.code);
    for (const c of next) await cfg.kv.put<MintedCode>('staffcode', c.code, { role: c.role, eventId: event.id, stallId: c.stallId });
    await cfg.kv.put('eventcodes', event.id, next);
    return next;
  }

  function sampleCodesFor(eventId: string): StaffCode[] {
    if (!local || !isSeededEvent(eventId)) return [];
    return Object.entries(SAMPLE_STAFF_CODES).map(([code, s]) => ({ code, role: s.role === 'organiser' ? 'organiser' : 'vendor', stallId: s.stallId, label: s.role === 'organiser' ? 'Organiser (sample)' : `Vendor: ${s.stallId} (sample)` }));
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
    const event = await eventOf(eventId);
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
    const { engine, clock, event } = await engineFor(eventId);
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
      await eventOf(eventId);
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
      if (sample) {
        const eventId = b.eventId === undefined ? DEMO_EVENT_ID : requireId(b.eventId, 'eventId');
        if (!isSeededEvent(eventId)) throw new FestiError('FORBIDDEN', 'Sample staff codes only work on the seeded demo event. Use the codes shown when the event was set up.');
        await eventOf(eventId);
        return createSession({ role: sample.role, eventId, stallId: sample.stallId });
      }
      // A minted code decides its own event and stall; a requested eventId is ignored.
      const minted = code.length <= 32 ? await cfg.kv.get<MintedCode>('staffcode', code.toUpperCase()) : null;
      if (!minted) throw new FestiError('UNAUTHENTICATED', 'Unknown staff code');
      await eventOf(minted.eventId);
      return createSession({ role: minted.role, eventId: minted.eventId, stallId: minted.stallId });
    },

    endSession: async (ctx) => {
      const token = tokenFrom(ctx);
      if (token && TOKEN_RE.test(token)) await cfg.kv.delete('session', token);
      return { body: { signedOut: true }, headers: { 'set-cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cfg.secureCookies ? '; Secure' : ''}` } };
    },

    createEvent: async (ctx) => {
      const p = await requireRole(ctx, 'organiser');
      const setup = parseEventSetup(ctx.body);
      // A retried create (same session and request id) returns the event it already made.
      const receiptKey = scoped(p, ctx.requestId);
      const prior = await cfg.kv.get<string>('create-receipt', receiptKey);
      let event = prior ? await cfg.kv.get<FestiEvent>('event', prior) : null;
      if (!event) {
        event = eventFromSetup(eventIdFor(setup.name), 1, setup);
        await cfg.kv.put('event', event.id, event);
        await cfg.kv.put('create-receipt', receiptKey, event.id, 24 * 60 * 60);
      }
      const staffCodes = await syncStaffCodes(event);
      const session = await createSession({ role: 'organiser', eventId: event.id, stallId: null });
      return { status: 201, body: { ...session.body, event, staffCodes }, headers: session.headers };
    },

    updateEvent: async (ctx) => {
      const p = await requireRole(ctx, 'organiser');
      const eventId = ctx.params.eventId!;
      if (p.eventId !== eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      if (isSeededEvent(eventId)) throw new FestiError('FORBIDDEN', 'The seeded demo event is read-only. Set up your own event to change stalls and staffing.');
      const current = await eventOf(eventId);
      const { expectedVersion: v } = expectedVersion(ctx);
      if (v === undefined) throw new FestiError('BAD_REQUEST', `${IF_VERSION_HEADER} is required to change an event`);
      if (v !== current.version) throw new FestiError('VERSION_CONFLICT', 'This event was changed somewhere else. Reload it and make your changes again.');
      const next = eventFromSetup(eventId, current.version + 1, parseEventSetup(ctx.body));
      // Never strand guests: a stall or counter that still holds active tickets cannot be removed.
      for (const st of current.stalls.filter((s) => s.kind === 'queue')) {
        const active = (await cfg.queueStore.listStallTickets(eventId, st.id)).filter((t) => ACTIVE_TICKET_STATUSES.includes(t.status));
        if (!active.length) continue;
        const kept = next.stalls.find((s) => s.id === st.id);
        if (!kept || kept.kind !== 'queue') throw new FestiError('BAD_REQUEST', `"${st.name}" still has ${active.length} guest${active.length === 1 ? '' : 's'} in its queue. Serve or cancel them before removing it.`);
        const stranded = active.find((t) => t.laneId && !kept.laneIds.includes(t.laneId));
        if (stranded) throw new FestiError('BAD_REQUEST', `A counter at "${st.name}" has called ${stranded.number}. Finish that guest before removing the counter.`);
      }
      await cfg.kv.put('event', eventId, next);
      return { body: { event: next, staffCodes: await syncStaffCodes(next) } };
    },

    staffCodes: async (ctx) => {
      const p = await requireRole(ctx, 'organiser');
      const eventId = ctx.params.eventId!;
      if (p.eventId !== eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      if (isSeededEvent(eventId)) return { body: { staffCodes: sampleCodesFor(eventId) } };
      return { body: { staffCodes: (await cfg.kv.get<StaffCode[]>('eventcodes', eventId)) ?? [] } };
    },

    me: async (ctx) => ({ body: { principal: await principalOf(ctx) } }),

    event: async (ctx) => ({ body: { event: await eventOf(ctx.params.eventId!) } }),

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
      const comparison = cfg.simulation.comparePlans(await eventOf(p.eventId), { eventId: p.eventId, snapshot, baselinePlanId: body.baselinePlanId, plans: body.plans });
      return { body: { comparison } };
    },

    observations: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const eventId = ctx.params.eventId!;
      if (p.eventId !== eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      const o = parseObservationBody(ctx.body);
      const event = await eventOf(eventId);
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
