/**
 * Platform handlers (contract 2.0): accounts, organisations, events, visitor passes,
 * the vendor desk and the organiser's lists. Built on the Core from app.ts.
 */
import { eventCodeOf, normaliseEventCode,
  ACCOUNT_LIMITS,
  ACTIVE_TICKET_STATUSES,
  FestiError,
  IF_VERSION_HEADER,
  MAX_ACTIVE_PASSES,
  OPS_LIMITS,
  SESSION_ROLE,
  eventFromSetup,
  isAccountRole,
  isIsoUtc,
  isSeededEvent,
  normaliseEmail,
  parseEventSetup,
  setupFromEvent,
  signUpProblem,
} from '@festiflow/contracts';
import type {
  Account,
  AccountRole,
  DeskOpsBody,
  DeskView,
  EventSummary,
  FestiEvent,
  OrgEvent,
  SessionPrincipal,
  SignUpBody,
  StaffCode,
  StallOps,
  VendorRow,
  VisitorRow,
} from '@festiflow/contracts';
import { emailKey, hashPassword, newId, verifyPassword } from './accounts.ts';
import type { OrgRecord, UserRecord } from './accounts.ts';
import type { Core, MintedCode, TicketOwner } from './app.ts';
import { eventIdFor, visitorKeyOf } from './app.ts';
import type { RouteContext, RouteHandler } from './router.ts';
import { locationTools } from './location.ts';

export function platformHandlers(core: Core): Record<string, RouteHandler> {
  const { cfg } = core;
  const kv = cfg.kv;
  const now = async () => (await core.requestClock()).now().toISOString();
  const pins = locationTools(core);

  // ------------------------------------------------------------ accounts

  async function accountOf(u: UserRecord): Promise<Account> {
    const org = u.orgId ? await kv.get<OrgRecord>('org', u.orgId) : null;
    let eventName: string | null = null, stallName: string | null = null;
    if (u.eventId) {
      const e = await core.eventOf(u.eventId).catch(() => null);
      eventName = e?.name ?? null;
      stallName = e?.stalls.find((s) => s.id === u.stallId)?.name ?? null;
    }
    return { id: u.id, role: u.role, name: u.name, email: u.email, orgId: u.orgId, orgName: org?.name ?? null, eventId: u.eventId, eventName, stallId: u.stallId, stallName, demo: u.demo, createdAt: u.createdAt };
  }

  function principalFor(u: UserRecord): Omit<SessionPrincipal, 'sessionId'> {
    return {
      role: SESSION_ROLE[u.role], eventId: u.role === 'vendor' ? u.eventId : null, stallId: u.role === 'vendor' ? u.stallId : null,
      userId: u.id, name: u.name, ...(u.orgId ? { orgId: u.orgId } : {}), ...(u.demo ? { demo: true } : {}),
    };
  }

  async function signInAs(u: UserRecord) {
    const s = await core.createSession(principalFor(u));
    return { body: { ...s.body, account: await accountOf(u) }, headers: s.headers };
  }

  /** Create a user; the email is claimed atomically so two sign-ups cannot share it. */
  async function createUser(u: Omit<UserRecord, 'id' | 'createdAt' | 'removedAt' | 'lastSeenAt'> & { id?: string }): Promise<UserRecord> {
    const record: UserRecord = { ...u, id: u.id ?? newId('u'), createdAt: await now(), removedAt: null, lastSeenAt: null };
    if (!(await kv.putIfAbsent('email', emailKey(u.role, u.email), record.id))) {
      throw new FestiError('BAD_REQUEST', `There is already a ${u.role} account for ${u.email}. Sign in instead.`);
    }
    await kv.put('user', record.id, record);
    if (record.role === 'vendor' && record.orgId) await kv.put(`orgvendors#${record.orgId}`, record.id, { userId: record.id });
    return record;
  }

  async function createOrg(name: string, ownerUserId: string, demo = false, id = newId('org')): Promise<OrgRecord> {
    const org: OrgRecord = { id, name, ownerUserId, createdAt: await now(), demo };
    await kv.put('org', org.id, org);
    return org;
  }

  async function registerEvent(event: FestiEvent, orgId: string): Promise<void> {
    await kv.put('event', event.id, event);
    await kv.put('eventorg', event.id, orgId);
    await kv.put(`orgevents#${orgId}`, event.id, { eventId: event.id });
    await core.indexEvent(event);
  }

  // ------------------------------------------------------------ organiser helpers

  async function orgEvents(orgId: string): Promise<FestiEvent[]> {
    const rows = await kv.list<{ eventId: string }>(`orgevents#${orgId}`);
    const out: FestiEvent[] = [];
    for (const r of rows) {
      const e = await kv.get<FestiEvent>('event', r.value.eventId);
      if (e) out.push(e);
    }
    return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.name.localeCompare(b.name));
  }

  async function requireOrgAccount(ctx: RouteContext): Promise<SessionPrincipal & { orgId: string }> {
    const p = await core.requireRole(ctx, 'organiser');
    if (!p.orgId) throw new FestiError('FORBIDDEN', 'Sign in with an organiser account to manage an organisation.');
    return p as SessionPrincipal & { orgId: string };
  }

  async function orgVendorRows(orgId: string): Promise<VendorRow[]> {
    const rows = await kv.list<{ userId: string }>(`orgvendors#${orgId}`);
    const out: VendorRow[] = [];
    for (const r of rows) {
      const u = await kv.get<UserRecord>('user', r.value.userId);
      if (!u || u.removedAt || !u.eventId || !u.stallId) continue;
      const e = await core.eventOf(u.eventId).catch(() => null);
      out.push({
        userId: u.id, name: u.name, email: u.email, eventId: u.eventId, eventName: e?.name ?? 'Removed event',
        stallId: u.stallId, stallName: e?.stalls.find((s) => s.id === u.stallId)?.name ?? 'Removed stall',
        joinedAt: u.createdAt, lastSeenAt: u.lastSeenAt, demo: u.demo,
      });
    }
    return out.sort((a, b) => a.eventName.localeCompare(b.eventName) || a.stallName.localeCompare(b.stallName) || a.name.localeCompare(b.name));
  }

  // ------------------------------------------------------------ vendor desk

  async function requireVendorDesk(ctx: RouteContext) {
    const p = await core.requireRole(ctx, 'vendor');
    if (!p.eventId || !p.stallId) throw new FestiError('FORBIDDEN', 'Your account is not assigned to a stall.');
    const event = await core.eventOf(p.eventId);
    const stall = event.stalls.find((s) => s.id === p.stallId && s.kind === 'queue');
    if (!stall) throw new FestiError('NOT_FOUND', 'Your stall was removed from the event. Ask your organiser.');
    return { p, event, stall };
  }

  async function deskView(event: FestiEvent, stallId: string): Promise<DeskView> {
    const stall = event.stalls.find((s) => s.id === stallId)!;
    const nowIso = await now();
    const tickets = await cfg.queueStore.listStallTickets(event.id, stallId);
    const status = (await core.stallStatuses({ ...event, stalls: [stall] }, nowIso))[0]!;
    const waiting = tickets.filter((t) => t.status === 'waiting');
    const nextUp = [];
    for (const t of waiting.slice(0, 10)) {
      const owner = await kv.get<TicketOwner>('ticketowner', t.id);
      nextUp.push({ ticketId: t.id, number: t.number, joinedAt: t.joinedAt, name: owner?.simulated ? 'Simulated visitor' : owner?.name ?? null });
    }
    const est = cfg.queue.estimateWaitSeconds({ ahead: waiting.length, openLanes: status.openCounters, serviceSeconds: status.serviceSeconds });
    return {
      eventId: event.id, eventName: event.name, timezone: event.timezone, stall,
      lanes: event.lanes.filter((l) => stall.laneIds.includes(l.id)), ops: status.ops,
      waiting: waiting.length, called: tickets.filter((t) => t.status === 'called').map(core.publicTicket), nextUp,
      stats: {
        joined: tickets.length, served: tickets.filter((t) => t.status === 'redeemed').length,
        noShows: tickets.filter((t) => t.status === 'expired').length, cancelled: tickets.filter((t) => t.status === 'cancelled').length,
      },
      estClearSeconds: est === null ? null : est + (waiting.length ? status.ops.delaySeconds : 0),
      callWindowSeconds: event.callWindowSeconds,
      pin: (await core.stallPins(event))[stallId] ?? null, venueLocated: Boolean(event.geo), sampledAt: nowIso,
    };
  }

  /** Change counters or time per guest through the same validation as the setup form. */
  async function updateStallLanes(event: FestiEvent, stallId: string, b: DeskOpsBody): Promise<FestiEvent> {
    const setup = setupFromEvent(event);
    const st = setup.stalls.find((s) => s.id === stallId)!;
    if (b.openLaneIds !== undefined) {
      if (!Array.isArray(b.openLaneIds) || b.openLaneIds.some((id) => typeof id !== 'string' || !st.lanes.some((l) => l.id === id))) {
        throw new FestiError('BAD_REQUEST', 'openLaneIds must list counters of your stall.');
      }
      for (const l of st.lanes) l.open = b.openLaneIds.includes(l.id);
    }
    if (b.serviceSeconds !== undefined) {
      if (typeof b.serviceSeconds !== 'number' || !Number.isFinite(b.serviceSeconds)) throw new FestiError('BAD_REQUEST', 'serviceSeconds must be a number.');
      for (const l of st.lanes) l.serviceSeconds = Math.round(b.serviceSeconds);
    }
    const next = eventFromSetup(event.id, event.version + 1, parseEventSetup(setup));
    await kv.put('event', event.id, next);
    return next;
  }

  // ------------------------------------------------------------ handlers

  return {
    signUp: async (ctx) => {
      const b = (ctx.body ?? {}) as Partial<SignUpBody>;
      const problem = signUpProblem(b);
      if (problem) throw new FestiError('BAD_REQUEST', problem);
      const role = b.role!;
      const email = normaliseEmail(b.email!);
      const name = b.name!.trim();
      const passwordHash = await hashPassword(b.password!);
      const code = (b.inviteCode ?? '').trim().toUpperCase();
      if (role === 'vendor' || (role === 'organiser' && code)) {
        const minted = code.length <= 32 ? await kv.get<MintedCode>('staffcode', code) : null;
        if (!minted || minted.role !== (role === 'vendor' ? 'vendor' : 'organiser')) throw new FestiError('BAD_REQUEST', role === 'vendor' ? 'That invite code is not valid. Check it with your organiser.' : 'That co-organiser code is not valid.');
        const orgId = await core.orgOfEvent(minted.eventId);
        if (!orgId) throw new FestiError('BAD_REQUEST', 'That invite code is not linked to an organisation.');
        const u = await createUser({ role, name, email, passwordHash, orgId, eventId: role === 'vendor' ? minted.eventId : null, stallId: role === 'vendor' ? minted.stallId : null, demo: false });
        return { status: 201, ...(await signInAs(u)) };
      }
      const id = newId('u');
      let orgId: string | null = null;
      if (role === 'organiser') orgId = (await createOrg(b.organisation!.trim(), id)).id;
      const u = await createUser({ id, role, name, email, passwordHash, orgId, eventId: null, stallId: null, demo: false });
      return { status: 201, ...(await signInAs(u)) };
    },

    signIn: async (ctx) => {
      const b = (ctx.body ?? {}) as { role?: unknown; email?: unknown; password?: unknown };
      if (!isAccountRole(b.role)) throw new FestiError('BAD_REQUEST', 'Choose organiser, vendor or visitor.');
      const role: AccountRole = b.role;
      const email = normaliseEmail(typeof b.email === 'string' ? b.email : '');
      const password = typeof b.password === 'string' ? b.password.slice(0, ACCOUNT_LIMITS.password.max) : '';
      const failKey = emailKey(role, email);
      const fails = (await kv.get<number>('signin-fail', failKey)) ?? 0;
      if (fails >= ACCOUNT_LIMITS.failedSignIns) throw new FestiError('FORBIDDEN', 'Too many attempts. Wait 15 minutes and try again.');
      const userId = email ? await kv.get<string>('email', failKey) : null;
      const u = userId ? await kv.get<UserRecord>('user', userId) : null;
      const ok = await verifyPassword(password, u?.passwordHash ?? null);
      if (!u || !ok) {
        await kv.put('signin-fail', failKey, fails + 1, ACCOUNT_LIMITS.coolDownSeconds);
        throw new FestiError('UNAUTHENTICATED', `Wrong email or password for a ${role} account.`);
      }
      if (u.removedAt) throw new FestiError('FORBIDDEN', 'Your organiser removed this vendor account. Ask them for a new invite code.');
      await kv.delete('signin-fail', failKey);
      return signInAs(u);
    },

    me: async (ctx) => {
      const p = await core.principalOf(ctx);
      const u = p.userId ? await kv.get<UserRecord>('user', p.userId) : null;
      return { body: { principal: p, account: u ? await accountOf(u) : null } };
    },

    // ---- events

    createEvent: async (ctx) => {
      const p = await requireOrgAccount(ctx);
      const setup = parseEventSetup(ctx.body);
      // A retried create (same session and request id) returns the event it already made.
      const receiptKey = core.scoped(p, ctx.requestId);
      const prior = await kv.get<string>('create-receipt', receiptKey);
      let event = prior ? await kv.get<FestiEvent>('event', prior) : null;
      if (!event) {
        event = eventFromSetup(eventIdFor(setup.name), 1, setup);
        await registerEvent(event, p.orgId);
        await kv.put('create-receipt', receiptKey, event.id, 24 * 60 * 60);
      }
      const staffCodes = await core.syncStaffCodes(event);
      return { status: 201, body: { event, staffCodes } };
    },

    updateEvent: async (ctx) => {
      const eventId = ctx.params.eventId!;
      if (isSeededEvent(eventId)) throw new FestiError('FORBIDDEN', 'The seeded sample event is read-only.');
      await core.requireOrganiserOf(ctx, eventId);
      const current = await core.eventOf(eventId);
      const { expectedVersion: v } = core.expectedVersion(ctx);
      if (v === undefined) throw new FestiError('BAD_REQUEST', `${IF_VERSION_HEADER} is required to change an event`);
      if (v !== current.version) throw new FestiError('VERSION_CONFLICT', 'This event was changed somewhere else (perhaps a vendor changed counters). Reload it and make your changes again.');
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
      await kv.put('event', eventId, next);
      await core.indexEvent(next);
      return { body: { event: next, staffCodes: await core.syncStaffCodes(next) } };
    },

    listEvents: async () => {
      const rows = await kv.list<EventSummary>('eventindex');
      // Rows indexed before contract 2.3 have no code: it's derived from the id, so add it on read.
      const events = rows.map((r) => ({ ...r.value, code: eventCodeOf(r.value.id) })).sort((a, b) => Number(a.demo) - Number(b.demo) || a.startsAt.localeCompare(b.startsAt) || a.name.localeCompare(b.name));
      return { body: { events } };
    },

    resolveEventCode: async (ctx) => {
      const code = normaliseEventCode(decodeURIComponent(ctx.params.code ?? ''));
      if (!code) throw new FestiError('BAD_REQUEST', 'An event code looks like FF-7K3QX2.');
      const hit = (await kv.list<EventSummary>('eventindex')).find((r) => eventCodeOf(r.value.id) === code);
      if (!hit) throw new FestiError('NOT_FOUND', 'No event has that code. Check it against the poster.');
      return { body: { event: { ...hit.value, code } } };
    },

    eventStatus: async (ctx) => {
      const event = await core.eventOf(ctx.params.eventId!);
      const orgId = await core.orgOfEvent(event.id);
      const org = orgId ? await kv.get<OrgRecord>('org', orgId) : null;
      const nowIso = await now();
      return { body: { event: core.summaryOf(event, org?.name ?? null, org?.demo ?? false), stalls: await core.stallStatuses(event, nowIso), sampledAt: nowIso } };
    },

    // ---- visitor

    myPasses: async (ctx) => {
      const p = await core.requireRole(ctx, 'guest');
      const active = await core.activePasses(visitorKeyOf(p));
      const passes = [];
      for (const a of active) passes.push(await core.viewOf(a.event, a.pass, a.row));
      return { body: { passes, max: MAX_ACTIVE_PASSES } };
    },

    // ---- vendor

    desk: async (ctx) => {
      const { p, event, stall } = await requireVendorDesk(ctx);
      if (p.userId) {
        const u = await kv.get<UserRecord>('user', p.userId);
        const nowIso = await now();
        if (u && (!u.lastSeenAt || Date.parse(nowIso) - Date.parse(u.lastSeenAt) > 60_000)) await kv.put('user', u.id, { ...u, lastSeenAt: nowIso });
      }
      return { body: await deskView(event, stall.id) };
    },

    deskPin: async (ctx) => {
      const { event, stall } = await requireVendorDesk(ctx);
      await pins.pinFromReading(event, stall.id, ctx.body, 'vendor');
      return { body: await deskView(event, stall.id) };
    },

    deskOps: async (ctx) => {
      const { event, stall } = await requireVendorDesk(ctx);
      const b = (ctx.body ?? {}) as DeskOpsBody;
      const ops: StallOps = await core.stallOps(event.id, stall.id);
      if (b.paused !== undefined) {
        if (typeof b.paused !== 'boolean') throw new FestiError('BAD_REQUEST', 'paused must be true or false.');
        ops.paused = b.paused;
      }
      if (b.closesAt !== undefined) {
        if (b.closesAt !== null && !isIsoUtc(b.closesAt)) throw new FestiError('BAD_REQUEST', 'closesAt must be an ISO time or null.');
        ops.closesAt = b.closesAt;
      }
      if (b.delaySeconds !== undefined) {
        const d = b.delaySeconds;
        if (typeof d !== 'number' || !Number.isFinite(d) || d < OPS_LIMITS.delaySeconds.min || d > OPS_LIMITS.delaySeconds.max) throw new FestiError('BAD_REQUEST', 'The delay must be between 0 and 180 minutes.');
        ops.delaySeconds = Math.round(d);
      }
      if (b.note !== undefined) {
        if (b.note !== null && (typeof b.note !== 'string' || b.note.length > OPS_LIMITS.note)) throw new FestiError('BAD_REQUEST', `Keep the note under ${OPS_LIMITS.note} characters.`);
        ops.note = b.note && b.note.trim() ? b.note.trim() : null;
      }
      let ev = event;
      if (b.openLaneIds !== undefined || b.serviceSeconds !== undefined) {
        if (isSeededEvent(event.id)) throw new FestiError('FORBIDDEN', 'The seeded sample event is read-only.');
        ev = await updateStallLanes(event, stall.id, b);
      }
      await kv.put(`stallops#${event.id}`, stall.id, ops);
      return { body: await deskView(ev, stall.id) };
    },

    // ---- organiser

    orgOverview: async (ctx) => {
      const p = await requireOrgAccount(ctx);
      const org = await kv.get<OrgRecord>('org', p.orgId);
      if (!org) throw new FestiError('NOT_FOUND', 'Organisation not found.');
      const nowIso = await now();
      const events: OrgEvent[] = [];
      let waiting = 0, called = 0, servedToday = 0;
      for (const e of await orgEvents(org.id)) {
        const stalls = await core.stallStatuses(e, nowIso);
        events.push({ ...core.summaryOf(e, org.name, org.demo), version: e.version, stalls });
        for (const s of stalls) { waiting += s.waiting; called += s.called; }
        for (const s of e.stalls.filter((x) => x.kind === 'queue')) {
          servedToday += (await cfg.queueStore.listStallTickets(e.id, s.id)).filter((t) => t.status === 'redeemed').length;
        }
      }
      const vendors = (await orgVendorRows(org.id)).length;
      return { body: { org: { id: org.id, name: org.name, demo: org.demo }, events, totals: { waiting, called, servedToday, vendors }, sampledAt: nowIso } };
    },

    orgVendors: async (ctx) => {
      const p = await requireOrgAccount(ctx);
      const inviteCodes: Array<StaffCode & { eventId: string; eventName: string }> = [];
      for (const e of await orgEvents(p.orgId)) {
        const codes = (await kv.get<StaffCode[]>('eventcodes', e.id)) ?? (await core.syncStaffCodes(e));
        for (const c of codes) inviteCodes.push({ ...c, eventId: e.id, eventName: e.name });
      }
      return { body: { vendors: await orgVendorRows(p.orgId), inviteCodes } };
    },

    removeVendor: async (ctx) => {
      const p = await requireOrgAccount(ctx);
      const u = await kv.get<UserRecord>('user', ctx.params.userId!);
      if (!u || u.role !== 'vendor' || u.orgId !== p.orgId) throw new FestiError('NOT_FOUND', 'No such vendor in your organisation.');
      // Free the email so the person can be invited again; existing sessions stop at their next request.
      await kv.put('user', u.id, { ...u, removedAt: await now() });
      await kv.delete('email', emailKey('vendor', u.email));
      await kv.delete(`orgvendors#${p.orgId}`, u.id);
      return { body: { removed: true } };
    },

    orgVisitors: async (ctx) => {
      const p = await requireOrgAccount(ctx);
      const nowIso = await now();
      const rows: VisitorRow[] = [];
      for (const e of await orgEvents(p.orgId)) {
        for (const s of e.stalls.filter((x) => x.kind === 'queue')) {
          for (const t of await cfg.queueStore.listStallTickets(e.id, s.id)) {
            // Everyone still in a queue, plus anyone finished in the last two hours.
            if (!ACTIVE_TICKET_STATUSES.includes(t.status) && (!t.resolvedAt || Date.parse(nowIso) - Date.parse(t.resolvedAt) > 2 * 3600_000)) continue;
            const owner = await kv.get<TicketOwner>('ticketowner', t.id);
            rows.push({
              ticketId: t.id, number: t.number, eventId: e.id, eventName: e.name, stallId: s.id, stallName: s.name, status: t.status,
              joinedAt: t.joinedAt, calledAt: t.calledAt, resolvedAt: t.resolvedAt,
              visitor: owner?.simulated ? 'Simulated visitor' : owner?.name ?? 'Guest', simulated: owner?.simulated ?? false,
            });
          }
        }
      }
      const rank = (s: string) => (s === 'called' ? 0 : s === 'waiting' ? 1 : 2);
      rows.sort((a, b) => rank(a.status) - rank(b.status) || (rank(a.status) < 2 ? a.joinedAt.localeCompare(b.joinedAt) : (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? '')));
      return { body: { visitors: rows.slice(0, 500) } };
    },
  };
}

/** Used by the simulation to create its demo organisation, accounts and event. */
export async function ensureDemoRecords(core: Core, build: { org: { id: string; name: string }; users: Array<Omit<UserRecord, 'createdAt' | 'removedAt' | 'lastSeenAt' | 'passwordHash'> & { password: string }>; event: FestiEvent }): Promise<void> {
  const kv = core.cfg.kv;
  const nowIso = (await core.requestClock()).now().toISOString();
  if (!(await kv.get('org', build.org.id))) {
    await kv.put<OrgRecord>('org', build.org.id, { id: build.org.id, name: build.org.name, ownerUserId: build.users[0]!.id, createdAt: nowIso, demo: true });
  }
  if (!(await kv.get('event', build.event.id))) {
    await kv.put('event', build.event.id, build.event);
    await kv.put('eventorg', build.event.id, build.org.id);
    await kv.put(`orgevents#${build.org.id}`, build.event.id, { eventId: build.event.id });
    await core.indexEvent(build.event);
    await core.syncStaffCodes(build.event);
  }
  for (const u of build.users) {
    const existing = await kv.get<UserRecord>('user', u.id);
    if (existing && !existing.removedAt) continue;
    const { password, ...rest } = u;
    const record: UserRecord = { ...rest, passwordHash: await hashPassword(password), createdAt: nowIso, removedAt: null, lastSeenAt: null };
    await kv.put('user', record.id, record);
    await kv.put('email', emailKey(record.role, record.email), record.id);
    if (record.role === 'vendor' && record.orgId) await kv.put(`orgvendors#${record.orgId}`, record.id, { userId: record.id });
  }
}

export async function demoSession(core: Core, userId: string) {
  const u = await core.cfg.kv.get<UserRecord>('user', userId);
  if (!u) throw new FestiError('NOT_FOUND', 'Start the simulation first.');
  const s = await core.createSession({
    role: SESSION_ROLE[u.role], eventId: u.role === 'vendor' ? u.eventId : null, stallId: u.role === 'vendor' ? u.stallId : null,
    userId: u.id, name: u.name, ...(u.orgId ? { orgId: u.orgId } : {}), demo: true,
  });
  const org = u.orgId ? await core.cfg.kv.get<OrgRecord>('org', u.orgId) : null;
  const e = u.eventId ? await core.eventOf(u.eventId).catch(() => null) : null;
  const account: Account = {
    id: u.id, role: u.role, name: u.name, email: u.email, orgId: u.orgId, orgName: org?.name ?? null, eventId: u.eventId, eventName: e?.name ?? null,
    stallId: u.stallId, stallName: e?.stalls.find((s) => s.id === u.stallId)?.name ?? null, demo: true, createdAt: u.createdAt,
  };
  return { body: { ...s.body, account }, headers: s.headers };
}
