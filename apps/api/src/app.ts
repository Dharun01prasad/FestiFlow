/**
 * FestiFlow API application: sessions, events, queue handlers and live snapshots.
 * Stateless per request: all state lives in the QueueStore and the KvStore, except the
 * local-only simulation driver, which keeps its timer in the running process.
 *
 * Platform handlers (accounts, organisations, vendor desk, passes) are in platform.ts and
 * the simulation in simulation.ts. Both receive the Core built here.
 */
import { randomBytes } from 'node:crypto';
import { eventCodeOf,
  DEFAULT_STALL_OPS,
  DEMO_EVENT_ID,
  E2E_EVENT_ID,
  FestiError,
  IF_VERSION_HEADER,
  MAX_ACTIVE_PASSES,
  OBSERVATION_TTL_SECONDS,
  ROLE_COOKIES,
  ROLE_HEADER,
  crockfordEncode,
  isSeededEvent,
  makeWinterMarketEvent,
  parseCallNextBody,
  parseCompareBody,
  parseJoinQueueBody,
  parseObservationBody,
  parseRedeemBody,
  requireId,
  secondsBetween,
  toVenueMetres,
  walkSecondsBetween,
} from '@festiflow/contracts';
import type {
  Clock,
  EventSummary,
  FestiEvent,
  HealthBody,
  JoinResult,
  Pass,
  PassView,
  QueueModule,
  QueueStore,
  Role,
  RuntimeModeName,
  SessionPrincipal,
  SimulationModule,
  Snapshot,
  StaffCode,
  Stall,
  StallOps,
  StallPin,
  StallStatus,
  Ticket,
  TicketRecord,
  VenueGeoAnchor,
} from '@festiflow/contracts';
import type { KvStore } from './kv.ts';
import { createRouter } from './router.ts';
import type { RouteContext, RouteHandler } from './router.ts';
import { platformHandlers } from './platform.ts';
import { locationHandlers } from './location.ts';
import { createSimulation } from './simulation.ts';

export const SESSION_TTL_SECONDS = 12 * 60 * 60;
/** Account sessions last longer than anonymous ones. */
export const ACCOUNT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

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
  /** Simulation tick in ms (default 1500). 0 disables the timer; tests call tick() by hand. */
  simulationTickMs?: number;
  /** Allow the demo simulation outside local mode (aws demo deployments). It then advances on requests, not a timer. */
  enableSimulation?: boolean;
  /** Randomness for the simulation (tests inject a seeded source). */
  random?: () => number;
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

export const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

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

export interface MintedCode { role: 'organiser' | 'vendor'; eventId: string; stallId: string | null }

/** Where a visitor's pass lives. The proof is kept for the owner until the ticket resolves. */
export interface PassIndexRow { ticketId: string; eventId: string; stallId: string; proof: string | null; joinedAt: string }
export interface TicketOwner { visitorKey: string; name: string | null; simulated: boolean }
export interface Visitor { key: string; name: string | null; simulated: boolean }
/** KV `stallpin#{eventId}/{stallId}`: a stall's pinned place (not a person). */
export type StoredPin = Omit<StallPin, 'x' | 'y'>;

/** Stable key for a visitor: their account, or the anonymous session. */
export const visitorKeyOf = (p: SessionPrincipal) => (p.userId ? `u_${p.userId}` : p.sessionId);
/** The queue engine allows one active ticket per (event, session); a per-stall session lets a visitor hold one pass per stall. */
export const engineSession = (visitorKey: string, stallId: string) => `${visitorKey}~${stallId}`;

export type Core = ReturnType<typeof buildCore>;

function buildCore(cfg: AppConfig) {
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

  /** Keep one co-organiser code and one vendor invite code per queue stall; drop codes for removed stalls. */
  async function syncStaffCodes(event: FestiEvent): Promise<StaffCode[]> {
    const existing = (await cfg.kv.get<StaffCode[]>('eventcodes', event.id)) ?? [];
    const queueStalls = event.stalls.filter((s) => s.kind === 'queue');
    const next: StaffCode[] = [];
    const org = existing.find((c) => c.role === 'organiser');
    next.push({ code: org?.code ?? mintStaffCode('organiser'), role: 'organiser', stallId: null, label: 'Co-organiser' });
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

  // ------------------------------------------------------------ sessions

  function headerRole(ctx: RouteContext): Role {
    const r = ctx.headers[ROLE_HEADER];
    return r === 'vendor' || r === 'organiser' ? r : 'guest';
  }

  /** Bearer token (mobile) first, otherwise the cookie of the role asked for (or named in the role header). */
  function tokenFrom(ctx: RouteContext, role: Role = headerRole(ctx)): string | null {
    const auth = ctx.headers.authorization;
    if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
    return parseCookies(ctx.headers.cookie)[ROLE_COOKIES[role]] ?? null;
  }

  async function principalOf(ctx: RouteContext, role?: Role): Promise<SessionPrincipal> {
    const token = tokenFrom(ctx, role);
    if (!token || !TOKEN_RE.test(token)) throw new FestiError('UNAUTHENTICATED', 'Sign in or join first');
    const p = await cfg.kv.get<SessionPrincipal>('session', token);
    if (!p) throw new FestiError('UNAUTHENTICATED', 'Your session has ended. Please sign in again.');
    // A removed vendor loses access straight away.
    if (p.userId) {
      const u = await cfg.kv.get<{ removedAt: string | null }>('user', p.userId);
      if (!u || u.removedAt) {
        await cfg.kv.delete('session', token);
        throw new FestiError('UNAUTHENTICATED', 'This account no longer has access. Ask your organiser.');
      }
    }
    return p;
  }

  async function requireRole(ctx: RouteContext, role: Role): Promise<SessionPrincipal> {
    const p = await principalOf(ctx, role);
    if (p.role !== role) throw new FestiError('FORBIDDEN', `This action needs the ${role === 'guest' ? 'visitor' : role} role`);
    return p;
  }

  async function createSession(principal: Omit<SessionPrincipal, 'sessionId'>) {
    const token = randomBytes(32).toString('base64url');
    const p: SessionPrincipal = { ...principal, sessionId: `s_${randomBytes(12).toString('base64url')}` };
    const ttl = p.userId ? ACCOUNT_SESSION_TTL_SECONDS : SESSION_TTL_SECONDS;
    await cfg.kv.put('session', token, p, ttl);
    const cookie = `${ROLE_COOKIES[p.role]}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttl}${cfg.secureCookies ? '; Secure' : ''}`;
    return { body: { principal: p, token }, headers: { 'set-cookie': cookie } };
  }

  function clearCookie(role: Role) {
    return `${ROLE_COOKIES[role]}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cfg.secureCookies ? '; Secure' : ''}`;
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

  // ------------------------------------------------------------ stalls

  async function stallOps(eventId: string, stallId: string): Promise<StallOps> {
    return { ...DEFAULT_STALL_OPS, ...((await cfg.kv.get<StallOps>(`stallops#${eventId}`, stallId)) ?? {}) };
  }

  /** Live per-stall status for visitors, vendors and organisers. */
  async function stallStatuses(event: FestiEvent, nowIso: string): Promise<StallStatus[]> {
    const out: StallStatus[] = [];
    for (const s of event.stalls) {
      const lanes = event.lanes.filter((l) => l.stallId === s.id && s.laneIds.includes(l.id));
      const open = lanes.filter((l) => l.open);
      const serviceSeconds = (open[0] ?? lanes[0])?.serviceSeconds ?? 0;
      const ops = await stallOps(event.id, s.id);
      if (s.kind !== 'queue') {
        out.push({ stallId: s.id, name: s.name, ticketPrefix: s.ticketPrefix, kind: s.kind, zoneId: s.zoneId, waiting: 0, called: 0, counters: 0, openCounters: 0, serviceSeconds: 0, estWaitSeconds: null, accepting: false, closedReason: null, ops });
        continue;
      }
      const tickets = await cfg.queueStore.listStallTickets(event.id, s.id);
      const waiting = tickets.filter((t) => t.status === 'waiting').length;
      const called = tickets.filter((t) => t.status === 'called').length;
      const est = cfg.queue.estimateWaitSeconds({ ahead: waiting + called, openLanes: open.length, serviceSeconds });
      const estWaitSeconds = est === null ? null : est + ops.delaySeconds;
      let closedReason: string | null = null;
      if (ops.paused) closedReason = 'Paused: not taking new guests right now.';
      else if (!open.length) closedReason = 'No counter is open.';
      else if (ops.closesAt && Date.parse(nowIso) >= Date.parse(ops.closesAt)) closedReason = 'Closed for today.';
      else if (ops.closesAt && estWaitSeconds !== null && Date.parse(nowIso) + estWaitSeconds * 1000 > Date.parse(ops.closesAt)) closedReason = 'Last orders: the queue is full until closing time.';
      out.push({ stallId: s.id, name: s.name, ticketPrefix: s.ticketPrefix, kind: s.kind, zoneId: s.zoneId, waiting, called, counters: lanes.length, openCounters: open.length, serviceSeconds, estWaitSeconds, accepting: closedReason === null, closedReason, ops });
    }
    return out;
  }

  // ------------------------------------------------------------ events: ownership and listing

  async function orgOfEvent(eventId: string): Promise<string | null> {
    return cfg.kv.get<string>('eventorg', eventId);
  }

  /** Organiser accounts act on their organisation's events; legacy staff-code organisers on their one event. */
  async function requireOrganiserOf(ctx: RouteContext, eventId: string): Promise<SessionPrincipal> {
    const p = await requireRole(ctx, 'organiser');
    if (p.orgId ? (await orgOfEvent(eventId)) === p.orgId : p.eventId === eventId) return p;
    throw new FestiError('FORBIDDEN', 'This event belongs to another organisation');
  }

  function summaryOf(event: FestiEvent, orgName: string | null, demo: boolean): EventSummary {
    return { id: event.id, name: event.name, orgName, timezone: event.timezone, startsAt: event.startsAt, endsAt: event.endsAt, queueStalls: event.stalls.filter((s) => s.kind === 'queue').length, code: eventCodeOf(event.id), demo };
  }

  async function indexEvent(event: FestiEvent): Promise<void> {
    const orgId = await orgOfEvent(event.id);
    const org = orgId ? await cfg.kv.get<{ name: string; demo: boolean }>('org', orgId) : null;
    await cfg.kv.put('eventindex', event.id, summaryOf(event, org?.name ?? null, org?.demo ?? false));
  }

  // ------------------------------------------------------------ visitor passes

  /** Stall pins with venue metres from the event's anchor. Pins are dropped when the event has no anchor. */
  async function stallPins(event: FestiEvent): Promise<Record<string, StallPin>> {
    if (!event.geo) return {};
    const out: Record<string, StallPin> = {};
    for (const { sk, value } of await cfg.kv.list<StoredPin>(`stallpin#${event.id}`)) {
      if (!event.stalls.some((s) => s.id === sk)) continue;
      const [x, y] = toVenueMetres(event.geo, value.lat, value.lng);
      out[sk] = { ...value, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    }
    return out;
  }

  /**
   * The warm place with the shortest walk from this stall. From 2.1 walking times come from where
   * stalls were pinned on the day; organiser-drawn layouts no longer give walking times. The seeded
   * fixture events keep their fixture walking times.
   */
  function nearestActivity(event: FestiEvent, stall: Stall, pins: Record<string, StallPin>) {
    let best: { id: string; name: string; there: number; back: number } | null = null;
    const here = pins[stall.id];
    const walk = (from: string, to: string) => event.walkingTimes.find((w) => w.fromZoneId === from && w.toZoneId === to)?.seconds;
    for (const a of event.stalls.filter((s) => s.kind === 'activity' && s.id !== stall.id)) {
      let there: number | undefined, back: number | undefined;
      const pa = pins[a.id];
      if (here && pa) there = back = walkSecondsBetween([here.x, here.y], [pa.x, pa.y]);
      else if (isSeededEvent(event.id) && a.zoneId !== stall.zoneId) { there = walk(stall.zoneId, a.zoneId); back = walk(a.zoneId, stall.zoneId); }
      if (there === undefined || back === undefined) continue;
      if (!best || there + back < best.there + best.back) best = { id: a.id, name: a.name, there, back };
    }
    return best;
  }

  /** Add the stall's delay to the estimate and base the advice on the nearest warm place. */
  async function viewOf(event: FestiEvent, pass: Pass, row: PassIndexRow | null): Promise<PassView> {
    const t = pass.ticket;
    const stall = event.stalls.find((s) => s.id === t.stallId);
    const ops = await stallOps(event.id, t.stallId);
    const near = stall ? nearestActivity(event, stall, await stallPins(event)) : null;
    const eta = t.status === 'waiting' && pass.etaSeconds !== null ? pass.etaSeconds + ops.delaySeconds : pass.etaSeconds;
    const advice = cfg.queue.adviseReturn({
      ticket: t, now: pass.serverTime, secondsAvailable: near ? eta : null,
      toActivitySeconds: near?.there ?? 0, fromActivitySeconds: near?.back ?? 0,
      bufferSeconds: event.returnBufferSeconds, activityStallId: near?.id ?? '',
    });
    return {
      pass: { ...pass, etaSeconds: eta, advice },
      eventId: event.id, eventName: event.name, stallName: stall?.name ?? t.stallId,
      counterName: t.laneId ? event.lanes.find((l) => l.id === t.laneId)?.name ?? null : null,
      proof: row?.proof ?? null, ops, activityName: near?.name ?? null,
    };
  }

  /** The visitor's active passes. Resolved tickets are dropped from the index, with their proofs. */
  async function activePasses(visitorKey: string): Promise<Array<{ row: PassIndexRow; pass: Pass; event: FestiEvent }>> {
    const rows = await cfg.kv.list<PassIndexRow>(`vpass#${visitorKey}`);
    const out: Array<{ row: PassIndexRow; pass: Pass; event: FestiEvent }> = [];
    for (const { value: row } of rows) {
      let pass: Pass | null = null;
      let event: FestiEvent | null = null;
      try {
        const e = await engineFor(row.eventId);
        event = e.event;
        pass = await e.engine.getPass(row.eventId, engineSession(visitorKey, row.stallId));
      } catch { /* event or stall removed */ }
      if (pass && event && pass.ticket.id === row.ticketId) out.push({ row, pass, event });
      else await cfg.kv.delete(`vpass#${visitorKey}`, row.ticketId);
    }
    return out.sort((a, b) => a.row.joinedAt.localeCompare(b.row.joinedAt));
  }

  /** Join one stall's queue as a visitor. One pass per stall, at most MAX_ACTIVE_PASSES at once. */
  async function joinAs(visitor: Visitor, eventId: string, stallId: string, requestId: string): Promise<JoinResult> {
    const { engine, event, clock } = await engineFor(eventId);
    const stall = event.stalls.find((s) => s.id === stallId);
    if (!stall) throw new FestiError('NOT_FOUND', 'Unknown stall.');
    const status = (await stallStatuses({ ...event, stalls: [stall] }, clock.now().toISOString()))[0]!;
    const active = await activePasses(visitor.key);
    const here = active.some((a) => a.row.eventId === eventId && a.row.stallId === stallId);
    // A retried join for a pass that already exists replays through the engine; only new stalls are checked.
    if (!here) {
      if (status.kind === 'queue' && !status.accepting) throw new FestiError('BAD_REQUEST', `${stall.name}: ${status.closedReason}`);
      if (active.length >= MAX_ACTIVE_PASSES) throw new FestiError('ALREADY_ACTIVE', `You already hold ${MAX_ACTIVE_PASSES} passes. Use or leave one before joining another queue.`);
    }
    const res = await engine.join({ requestId, eventId, stallId, sessionId: engineSession(visitor.key, stallId) });
    const t = res.pass.ticket;
    await cfg.kv.put<PassIndexRow>(`vpass#${visitor.key}`, t.id, { ticketId: t.id, eventId, stallId, proof: res.proof, joinedAt: t.joinedAt });
    await cfg.kv.put<TicketOwner>('ticketowner', t.id, { visitorKey: visitor.key, name: visitor.name, simulated: visitor.simulated });
    return res;
  }

  async function cancelAs(visitorKey: string, ticketId: string, requestId: string, expected: { expectedVersion?: number }): Promise<Ticket> {
    const row = await cfg.kv.get<PassIndexRow>(`vpass#${visitorKey}`, ticketId);
    if (!row) throw new FestiError('FORBIDDEN', 'This pass belongs to someone else.');
    const { engine } = await engineFor(row.eventId);
    const ticket = await engine.cancel({ requestId, ticketId, sessionId: engineSession(visitorKey, row.stallId), ...expected });
    await cfg.kv.delete(`vpass#${visitorKey}`, ticketId);
    return ticket;
  }

  /** After a redeem or no-show the owner's stored proof is deleted. */
  async function forgetProofOf(ticketId: string): Promise<void> {
    const owner = await cfg.kv.get<TicketOwner>('ticketowner', ticketId);
    if (owner) await cfg.kv.delete(`vpass#${owner.visitorKey}`, ticketId);
  }

  // ------------------------------------------------------------ snapshot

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
    if (!local) throw new FestiError('FORBIDDEN', 'Sample roles, the simulation and the demo clock are disabled in aws mode');
  };

  return {
    cfg, local, base, seeded, clockOffset, eventOf, requestClock, engineFor, createSession, clearCookie, principalOf, requireRole,
    requireOrganiserOf, tokenFrom, headerRole, scoped, syncStaffCodes, sampleCodesFor, stallOps, stallStatuses, orgOfEvent,
    summaryOf, indexEvent, stallPins, activePasses, joinAs, cancelAs, forgetProofOf, viewOf, publicTicket, liveSnapshot, localOnly, expectedVersion,
  };
}

export function createApp(cfg: AppConfig) {
  const core = buildCore(cfg);
  const { local, eventOf, requestClock, engineFor, createSession, requireRole, requireOrganiserOf, principalOf, tokenFrom, headerRole, scoped, expectedVersion, localOnly } = core;
  const simulation = createSimulation(core);

  const handlers: Partial<Record<string, RouteHandler>> = {
    health: async () => ({
      body: { ok: true, contractVersion: 1, mode: cfg.mode, modules: cfg.moduleKinds, store: cfg.kv.kind, demoClock: local } satisfies HealthBody,
    }),

    /** Anonymous visitor session. Resumes the caller's visitor session while it is valid. */
    guestSession: async (ctx) => {
      const b = (ctx.body ?? {}) as { eventId?: unknown };
      const eventId = b.eventId === undefined || b.eventId === null ? null : requireId(b.eventId, 'eventId');
      if (eventId) await eventOf(eventId);
      const token = tokenFrom(ctx, 'guest');
      if (token && TOKEN_RE.test(token)) {
        const p = await cfg.kv.get<SessionPrincipal>('session', token);
        if (p && p.role === 'guest') return { body: { principal: p, token } };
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
      const role = headerRole(ctx);
      const token = tokenFrom(ctx, role);
      if (token && TOKEN_RE.test(token)) await cfg.kv.delete('session', token);
      return { body: { signedOut: true }, headers: { 'set-cookie': core.clearCookie(role) } };
    },

    staffCodes: async (ctx) => {
      const eventId = ctx.params.eventId!;
      await requireOrganiserOf(ctx, eventId);
      if (isSeededEvent(eventId)) return { body: { staffCodes: core.sampleCodesFor(eventId) } };
      return { body: { staffCodes: (await cfg.kv.get<StaffCode[]>('eventcodes', eventId)) ?? [] } };
    },

    event: async (ctx) => ({ body: { event: await eventOf(ctx.params.eventId!) } }),

    joinQueue: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const { stallId } = parseJoinQueueBody(ctx.body);
      const res = await core.joinAs({ key: visitorKeyOf(p), name: p.name ?? null, simulated: false }, ctx.params.eventId!, stallId, scoped(p, ctx.requestId));
      return { status: 201, body: res };
    },

    /** Legacy single pass (mobile app): the earliest active pass, for the session's event if it has one. Never includes the proof. */
    myPass: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const active = await core.activePasses(visitorKeyOf(p));
      const mine = active.find((a) => !p.eventId || a.row.eventId === p.eventId);
      return { body: { pass: mine ? (await core.viewOf(mine.event, mine.pass, null)).pass : null } };
    },

    cancel: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      return { body: { ticket: await core.cancelAs(visitorKeyOf(p), ctx.params.ticketId!, scoped(p, ctx.requestId), expectedVersion(ctx)) } };
    },

    callNext: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      if (p.stallId !== ctx.params.stallId) throw new FestiError('FORBIDDEN', 'You can only call guests at your own stall');
      const { laneId } = parseCallNextBody(ctx.body);
      const { engine } = await engineFor(p.eventId!);
      return { body: { ticket: await engine.callNext({ requestId: scoped(p, ctx.requestId), eventId: p.eventId!, stallId: p.stallId, laneId }) } };
    },

    calledTickets: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      if (p.stallId !== ctx.params.stallId) throw new FestiError('FORBIDDEN', 'You can only view your own stall');
      const all = await cfg.queueStore.listStallTickets(p.eventId!, p.stallId);
      return { body: { tickets: all.filter((t) => t.status === 'called').map(core.publicTicket) } };
    },

    redeem: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      const { proof } = parseRedeemBody(ctx.body);
      const { engine } = await engineFor(p.eventId!);
      const ticket = await engine.redeem({ requestId: scoped(p, ctx.requestId), ticketId: ctx.params.ticketId!, stallId: p.stallId!, proof: normaliseProof(proof), ...expectedVersion(ctx) });
      await core.forgetProofOf(ticket.id);
      return { body: { ticket } };
    },

    expire: async (ctx) => {
      const p = await requireRole(ctx, 'vendor');
      const { engine } = await engineFor(p.eventId!);
      const ticket = await engine.expire({ requestId: scoped(p, ctx.requestId), ticketId: ctx.params.ticketId!, stallId: p.stallId!, ...expectedVersion(ctx) });
      await core.forgetProofOf(ticket.id);
      return { body: { ticket } };
    },

    snapshot: async (ctx) => {
      await requireOrganiserOf(ctx, ctx.params.eventId!);
      return { body: { snapshot: await core.liveSnapshot(ctx.params.eventId!) } };
    },

    compare: async (ctx) => {
      const eventId = ctx.params.eventId!;
      await requireOrganiserOf(ctx, eventId);
      const body = parseCompareBody(ctx.body);
      const snapshot = await core.liveSnapshot(eventId);
      const comparison = cfg.simulation.comparePlans(await eventOf(eventId), { eventId, snapshot, baselinePlanId: body.baselinePlanId, plans: body.plans });
      return { body: { comparison } };
    },

    observations: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      const eventId = ctx.params.eventId!;
      if (p.eventId && p.eventId !== eventId) throw new FestiError('FORBIDDEN', 'Your session belongs to another event');
      const o = parseObservationBody(ctx.body);
      const event = await eventOf(eventId);
      if (!event.zones.some((z) => z.id === o.zoneId)) throw new FestiError('BAD_REQUEST', 'Unknown zone');
      const now = (await requestClock()).now().toISOString();
      const age = secondsBetween(o.observedAt, now);
      // Stale or future-dated readings are dropped, not stored.
      if (age > OBSERVATION_TTL_SECONDS || age < -5) return { body: { accepted: false, observation: null } };
      const observation = { eventId, zoneId: o.zoneId, observedAt: o.observedAt };
      // Keyed by visitor: at most one current zone per guest, no history, no coordinates.
      await cfg.kv.put(`obs#${eventId}`, visitorKeyOf(p), { zoneId: o.zoneId, observedAt: o.observedAt }, OBSERVATION_TTL_SECONDS);
      return { body: { accepted: true, observation } };
    },

    withdrawObservations: async (ctx) => {
      const p = await requireRole(ctx, 'guest');
      await cfg.kv.delete(`obs#${ctx.params.eventId!}`, visitorKeyOf(p));
      return { body: { withdrawn: true } };
    },

    demoClock: async (ctx) => {
      localOnly();
      await principalOf(ctx);
      const b = (ctx.body ?? {}) as { advanceSeconds?: unknown; setIso?: unknown };
      let off = await core.clockOffset();
      if (typeof b.setIso === 'string') {
        const target = Date.parse(b.setIso);
        if (Number.isNaN(target)) throw new FestiError('BAD_REQUEST', 'setIso must be an ISO timestamp');
        off = Math.round((target - core.base.now().getTime()) / 1000);
      } else if (typeof b.advanceSeconds === 'number' && Number.isFinite(b.advanceSeconds) && Math.abs(b.advanceSeconds) <= 86400) {
        off += Math.round(b.advanceSeconds);
      } else {
        throw new FestiError('BAD_REQUEST', 'Send advanceSeconds (|n| <= 86400) or setIso');
      }
      await cfg.kv.put('demo', 'clock-offset', off);
      return { body: { now: new Date(core.base.now().getTime() + off * 1000).toISOString(), offsetSeconds: off } };
    },

    ...platformHandlers(core),
    ...locationHandlers(core),
    ...simulation.handlers,
  };

  // Without a timer (Lambda), pages that poll move the simulation along.
  for (const name of ['desk', 'orgOverview', 'liveMap', 'myPasses', 'eventStatus', 'orgVisitors'] as const) {
    const h = handlers[name];
    if (h) handlers[name] = async (ctx) => { await simulation.tickOnRequest(); return h(ctx); };
  }

  const router = createRouter({ clock: core.base, clockFor: requestClock, mode: cfg.mode, handlers });
  return Object.assign(router, { simulation });
}
