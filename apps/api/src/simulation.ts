/**
 * Simulation (local and demo modes only). One button sets up a demo organisation with an
 * organiser, two vendors and a visitor account, plus a live demo market, then keeps it busy:
 * simulated visitors join queues, simulated staff call and serve them, a few cancel and a
 * few never come back. Everything goes through the real queue engine and the same API
 * logic as real people, so every screen shows the platform working.
 *
 * Simulated tickets are labelled "Simulated visitor" everywhere. The simulation only ever
 * touches its own demo event. It is refused in aws mode.
 */
import { FestiError, PRESENCE_TTL_SECONDS, SIMULATION_EVENT_ID, cellOf, eventFromSetup, fromVenueMetres, makeWinterMarketEvent, polygonCentre, setupFromEvent } from '@festiflow/contracts';
import type { DemoAccount, DemoAccountKey, FestiEvent, SimulationStatus } from '@festiflow/contracts';
import type { Core, StoredPin } from './app.ts';
import { demoSession, ensureDemoRecords } from './platform.ts';
import type { RouteHandler } from './router.ts';

export const SIM_ORG_ID = 'demo-org';
export const SIM_EVENT_ID = SIMULATION_EVENT_ID;
const DEMO_PASSWORD = 'winter-demo-2026';
/** A made-up venue location for the demo market (any point works; nothing is looked up). */
export const SIM_GEO = { originLat: 12.9716, originLng: 77.5946, rotationDeg: 0 } as const;
/**
 * Where the simulated vendors "pinned" their stalls on the day. Hot cocoa and the bakery set up
 * on each other's side of the market, so the organiser's live map visibly follows the pins.
 * Santa photos is left unpinned so the demo vendor can pin it.
 */
const SIM_PINS: Record<string, string> = { cocoa: 'z-bakery', bakery: 'z-cocoa', postcards: 'z-postcards' };
/** Simulated people walking around (not in a queue), for the crowd heat map. */
const STROLLERS = 9;

const ACCOUNTS: ReadonlyArray<DemoAccount & { userId: string; stallId: string | null }> = [
  { key: 'organiser', role: 'organiser', name: 'Olivia (organiser)', email: 'organiser@demo.festiflow', password: DEMO_PASSWORD, label: 'Organiser dashboard', userId: 'demo-organiser', stallId: null },
  { key: 'vendor-cocoa', role: 'vendor', name: 'Cara (Hot cocoa)', email: 'cocoa@demo.festiflow', password: DEMO_PASSWORD, label: 'Vendor desk: Hot cocoa', userId: 'demo-vendor-cocoa', stallId: 'cocoa' },
  { key: 'vendor-photos', role: 'vendor', name: 'Pete (Santa photos)', email: 'photos@demo.festiflow', password: DEMO_PASSWORD, label: 'Vendor desk: Santa photos', userId: 'demo-vendor-photos', stallId: 'photos' },
  { key: 'visitor', role: 'visitor', name: 'Vik (visitor)', email: 'visitor@demo.festiflow', password: DEMO_PASSWORD, label: 'Visitor app', userId: 'demo-visitor', stallId: null },
];

/** How many people the simulation keeps waiting at each stall. */
const TARGET_WAITING: Record<string, number> = { cocoa: 8, photos: 5, bakery: 4 };

/** The demo market: the sample layout plus a bakery, faster service, and today's hours. */
export function demoEvent(nowMs: number): FestiEvent {
  const setup = setupFromEvent(makeWinterMarketEvent(SIM_EVENT_ID));
  setup.name = 'Winter Market (simulation)';
  setup.startsAt = new Date(nowMs - 3600_000).toISOString();
  setup.endsAt = new Date(nowMs + 8 * 3600_000).toISOString();
  setup.trainedWorkers = 5;
  setup.geo = { ...SIM_GEO };
  // Organisers lay out only an entrance and stalls, so the demo market does too (no walkway or stage).
  const keep = (k: string) => k === 'entrance' || k === 'queue' || k === 'activity';
  const dropped = new Set(setup.zones.filter((z) => !keep(z.kind)).map((z) => z.id));
  setup.zones = setup.zones.filter((z) => keep(z.kind));
  setup.walkingTimes = setup.walkingTimes.filter((w) => !dropped.has(w.fromZoneId) && !dropped.has(w.toZoneId));
  setup.zones.push({ id: 'z-bakery', name: 'Bakery queue', kind: 'queue', sheltered: false, polygon: [[26, 0], [36, 0], [36, 10], [26, 10]] });
  for (const st of setup.stalls) {
    if (st.id === 'cocoa') st.lanes.forEach((l) => { l.open = true; l.serviceSeconds = 45; });
    if (st.id === 'photos') st.lanes.forEach((l, i) => { l.open = i === 0; l.serviceSeconds = 60; });
  }
  setup.stalls.splice(2, 0, { id: 'bakery', name: 'Gingerbread bakery', ticketPrefix: 'G', kind: 'queue', zoneId: 'z-bakery', lanes: [{ id: 'bakery-1', name: 'Bakery counter', open: true, serviceSeconds: 50 }] });
  setup.walkingTimes.push(
    { fromZoneId: 'z-bakery', toZoneId: 'z-postcards', seconds: 150 }, { fromZoneId: 'z-postcards', toZoneId: 'z-bakery', seconds: 150 },
    { fromZoneId: 'z-entrance', toZoneId: 'z-bakery', seconds: 75 }, { fromZoneId: 'z-bakery', toZoneId: 'z-entrance', seconds: 75 },
  );
  return eventFromSetup(SIM_EVENT_ID, 1, setup);
}

interface BotTicket { key: string; proof: string; noShow: boolean; arriveAtMs: number | null; cancelAtMs: number | null }

/**
 * Persisted in the app store (KV `sim/state`, bots under `simbot/{ticketId}`), so the simulation
 * works the same on one local process and on stateless Lambda invocations.
 */
interface SimState {
  running: boolean; startedAt: string | null; autoServe: boolean;
  stats: { joined: number; served: number; noShows: number; cancelled: number };
  laneBusyUntil: Record<string, number>; seq: number; lastTickAt: number;
}
const freshState = (): SimState => ({ running: false, startedAt: null, autoServe: true, stats: { joined: 0, served: 0, noShows: 0, cancelled: 0 }, laneBusyUntil: {}, seq: 0, lastTickAt: 0 });

/** On AWS (no timer) the simulation advances when pages poll, at most this often. */
const REQUEST_TICK_MS = 2500;

export function createSimulation(core: Core) {
  const rand = core.cfg.random ?? Math.random;
  const allowed = core.local || core.cfg.enableSimulation === true;
  // Lambda freezes between requests, so a timer only runs on a long-lived local process.
  const tickMs = core.local ? (core.cfg.simulationTickMs ?? 1500) : 0;
  const kv = core.cfg.kv;
  let timer: ReturnType<typeof setInterval> | null = null;
  const loadState = async () => (await kv.get<SimState>('sim', 'state')) ?? freshState();
  const saveState = (st: SimState) => kv.put('sim', 'state', st);
  const requireAllowed = () => {
    if (!allowed) throw new FestiError('FORBIDDEN', 'The simulation is turned off on this server.');
  };

  async function ensureDemo(): Promise<void> {
    const nowMs = (await core.requestClock()).now().getTime();
    await ensureDemoRecords(core, {
      org: { id: SIM_ORG_ID, name: 'Winter Market Co. (demo)' },
      event: demoEvent(nowMs),
      users: ACCOUNTS.map((a) => ({
        id: a.userId, role: a.role, name: a.name, email: a.email, password: a.password,
        orgId: a.role === 'visitor' ? null : SIM_ORG_ID, eventId: a.stallId ? SIM_EVENT_ID : null, stallId: a.stallId, demo: true,
      })),
    });
    const event = await core.eventOf(SIM_EVENT_ID);
    for (const [stallId, zoneId] of Object.entries(SIM_PINS)) {
      const zone = event.zones.find((z) => z.id === zoneId);
      if (!zone || (await core.cfg.kv.get(`stallpin#${SIM_EVENT_ID}`, stallId))) continue;
      const [x, y] = polygonCentre(zone.polygon);
      const { lat, lng } = fromVenueMetres(SIM_GEO, x, y);
      await core.cfg.kv.put(`stallpin#${SIM_EVENT_ID}`, stallId, { lat, lng, accuracyM: 6, pinnedAt: new Date(nowMs).toISOString(), pinnedBy: 'simulation' } satisfies StoredPin);
    }
  }

  /** Simulated phones share a coarse cell, like real ones: near their stall, at the warm place, or strolling. */
  async function simulatePresence(event: FestiEvent, nowMs: number, bots: Map<string, BotTicket>): Promise<void> {
    const pins = await core.stallPins(event);
    const centre = (id: string): [number, number] | null => {
      const pin = pins[id];
      if (pin) return [pin.x, pin.y];
      const zone = event.zones.find((z) => z.id === event.stalls.find((s) => s.id === id)?.zoneId);
      return zone ? polygonCentre(zone.polygon) : null;
    };
    const jitter = (p: [number, number], r: number) => cellOf(p[0] + (rand() * 2 - 1) * r, p[1] + (rand() * 2 - 1) * r);
    const at = new Date(nowMs).toISOString();
    const put = (key: string, cell: string | null) => (cell ? core.cfg.kv.put(`presence#${SIM_EVENT_ID}`, key, { cell, at, simulated: true }, PRESENCE_TTL_SECONDS) : Promise.resolve());
    const warm = centre('postcards');
    for (const t of await Promise.all(event.stalls.filter((s) => s.kind === 'queue').map((s) => core.cfg.queueStore.listStallTickets(event.id, s.id)))) {
      for (const ticket of t.filter((x) => x.status === 'waiting' || x.status === 'called')) {
        const bot = bots.get(ticket.id);
        if (!bot) continue;
        // About a third of waiting visitors go to the warm place; the rest stay near the stall.
        const here = ticket.status === 'waiting' && warm && (ticket.sequence % 3 === 0) ? warm : centre(ticket.stallId);
        if (here) await put(bot.key, jitter(here, 4));
      }
    }
    // Strollers walk in small groups: one at the entrance, one browsing in front of each of the two
    // busiest stalls (about 8 m out from the counter), so the heat map has something to show.
    const entrance = event.zones.find((z) => z.kind === 'entrance');
    const front = (id: string): [number, number] | null => { const c = centre(id); return c ? [c[0], Math.min(35, c[1] + 8)] : null; };
    const spots = [entrance ? polygonCentre(entrance.polygon) : null, front('cocoa'), front('photos')];
    for (let i = 0; i < STROLLERS; i++) {
      const spot = spots[i % spots.length];
      // Snap to the middle of its 10 m square so a group isn't split across a square boundary.
      if (spot) await put(`sim_stroller_${i}`, jitter([Math.floor(spot[0] / 10) * 10 + 5, Math.floor(spot[1] / 10) * 10 + 5], 2.5));
    }
  }

  async function status(): Promise<SimulationStatus> {
    let waitingNow = 0;
    const state = allowed ? await loadState() : freshState();
    if (allowed) {
      const e = await core.cfg.kv.get<FestiEvent>('event', SIM_EVENT_ID);
      if (e) for (const s of await core.stallStatuses(e, (await core.requestClock()).now().toISOString())) waitingNow += s.waiting;
    }
    return {
      available: allowed, running: state.running, eventId: allowed ? SIM_EVENT_ID : null, startedAt: state.startedAt,
      autoServe: state.autoServe, stats: { ...state.stats, waitingNow },
      accounts: allowed ? ACCOUNTS.map(({ userId: _u, stallId: _s, ...a }) => a) : [],
    };
  }

  /** One step of the simulation. Safe to call by hand (tests) or from the timer. */
  async function tick(): Promise<void> {
    if (!allowed) return;
    // One step at a time across processes: a short lock in the shared store.
    if (!(await kv.putIfAbsent('sim', 'lock', { at: Date.now() }, 20))) return;
    try {
      const state = await loadState();
      if (!state.running) return;
      const botRows = await kv.list<BotTicket>('simbot');
      const bots = new Map(botRows.map((r) => [r.sk, r.value]));
      const dirty = new Set<string>();
      const dropped = new Set<string>();
      const setBot = (id: string, b: BotTicket) => { bots.set(id, b); dirty.add(id); dropped.delete(id); };
      const dropBot = (id: string) => { bots.delete(id); dropped.add(id); dirty.delete(id); };
      const { event, engine, clock } = await core.engineFor(SIM_EVENT_ID);
      const nowMs = clock.now().getTime();
      const statuses = await core.stallStatuses(event, new Date(nowMs).toISOString());
      for (const stall of event.stalls.filter((s) => s.kind === 'queue')) {
        const st = statuses.find((s) => s.stallId === stall.id)!;
        // Arrivals: keep a realistic queue going.
        if (st.accepting && st.waiting < (TARGET_WAITING[stall.id] ?? 4) && rand() < 0.45) {
          const key = `sim_${++state.seq}`;
          try {
            const res = await core.joinAs({ key, name: null, simulated: true }, event.id, stall.id, `sim-join-${key}`);
            setBot(res.pass.ticket.id, { key, proof: res.proof, noShow: rand() < 0.06, arriveAtMs: null, cancelAtMs: rand() < 0.05 ? nowMs + 10_000 + rand() * 60_000 : null });
            state.stats.joined++;
          } catch { /* stall closed in the meantime */ }
        }
        const tickets = await core.cfg.queueStore.listStallTickets(event.id, stall.id);
        // A few simulated visitors give up.
        for (const t of tickets.filter((x) => x.status === 'waiting')) {
          const bot = bots.get(t.id);
          if (bot?.cancelAtMs && nowMs >= bot.cancelAtMs) {
            try { await core.cancelAs(bot.key, t.id, `sim-cancel-${t.id}`, {}); state.stats.cancelled++; } catch { /* already moved on */ }
            dropBot(t.id);
          }
        }
        if (!state.autoServe) continue;
        // Simulated staff at every open counter.
        for (const lane of event.lanes.filter((l) => l.stallId === stall.id && l.open && stall.laneIds.includes(l.id))) {
          const called = tickets.find((t) => t.status === 'called' && t.laneId === lane.id);
          if (called) {
            const bot = bots.get(called.id);
            if (bot && !bot.noShow && bot.arriveAtMs !== null && nowMs >= bot.arriveAtMs) {
              try {
                await engine.redeem({ requestId: `sim-redeem-${called.id}`, ticketId: called.id, stallId: stall.id, proof: bot.proof });
                await core.forgetProofOf(called.id);
                state.stats.served++;
              } catch { /* resolved elsewhere */ }
              dropBot(called.id);
              state.laneBusyUntil[lane.id] = nowMs + lane.serviceSeconds * 1000 * (0.7 + rand() * 0.6);
            } else if (called.expiresAt && nowMs >= Date.parse(called.expiresAt)) {
              // Nobody came (a simulated no-show, or a real visitor who missed the call).
              try {
                await engine.expire({ requestId: `sim-expire-${called.id}`, ticketId: called.id, stallId: stall.id });
                await core.forgetProofOf(called.id);
                state.stats.noShows++;
              } catch { /* resolved elsewhere */ }
              dropBot(called.id);
            }
          } else if (nowMs >= (state.laneBusyUntil[lane.id] ?? 0) && tickets.some((t) => t.status === 'waiting')) {
            try {
              const t = await engine.callNext({ requestId: `sim-call-${lane.id}-${++state.seq}`, eventId: event.id, stallId: stall.id, laneId: lane.id });
              const bot = t && bots.get(t.id);
              if (t && bot) setBot(t.id, { ...bot, arriveAtMs: nowMs + (4 + rand() * 12) * 1000 });
            } catch { /* a person at the desk called first */ }
          }
        }
      }
      await simulatePresence(event, nowMs, bots);
      for (const id of dirty) await kv.put('simbot', id, bots.get(id)!, 6 * 3600);
      for (const id of dropped) await kv.delete('simbot', id);
      // Another request may have stopped the simulation meanwhile: keep its running flag.
      const latest = await loadState();
      await saveState({ ...state, running: latest.running, autoServe: latest.autoServe, lastTickAt: nowMs });
    } finally {
      await kv.delete('sim', 'lock');
    }
  }

  /** Without a timer (AWS), advance the simulation when someone is looking, at most every few seconds. */
  async function tickOnRequest(): Promise<void> {
    if (!allowed || tickMs > 0) return;
    const st = await kv.get<SimState>('sim', 'state');
    const nowMs = (await core.requestClock()).now().getTime();
    if (st?.running && nowMs - st.lastTickAt >= REQUEST_TICK_MS) await tick().catch((e) => console.error(JSON.stringify({ level: 'error', message: `simulation tick: ${String(e)}` })));
  }

  function startTimer() {
    if (timer || tickMs <= 0) return;
    timer = setInterval(() => { void tick().catch((e) => console.error(JSON.stringify({ level: 'error', message: `simulation tick: ${String(e)}` }))); }, tickMs);
    timer.unref?.();
  }
  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  const handlers: Record<string, RouteHandler> = {
    simulation: async () => {
      await tickOnRequest();
      return { body: await status() };
    },

    simulationControl: async (ctx) => {
      requireAllowed();
      const b = (ctx.body ?? {}) as { action?: unknown; autoServe?: unknown };
      const state = await loadState();
      if (typeof b.autoServe === 'boolean') { state.autoServe = b.autoServe; await saveState(state); }
      if (b.action === 'start') {
        await ensureDemo();
        if (!state.running) {
          await saveState({ ...state, running: true, startedAt: (await core.requestClock()).now().toISOString() });
          startTimer();
          await tick();
        }
      } else if (b.action === 'stop') {
        await saveState({ ...state, running: false });
        stopTimer();
      } else if (b.action !== undefined) {
        throw new FestiError('BAD_REQUEST', 'action must be start or stop');
      }
      return { body: await status() };
    },

    demoSignIn: async (ctx) => {
      requireAllowed();
      const key = (ctx.body as { account?: unknown } | null)?.account as DemoAccountKey | undefined;
      const a = ACCOUNTS.find((x) => x.key === key);
      if (!a) throw new FestiError('BAD_REQUEST', 'Unknown demo account');
      await ensureDemo();
      return demoSession(core, a.userId);
    },
  };

  return { handlers, tick, tickOnRequest, status, stop: () => { stopTimer(); } };
}
