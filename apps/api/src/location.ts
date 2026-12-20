/**
 * Contract 2.1 handlers: the venue map with stall pins, visitors' coarse presence cells and the
 * organiser's live map. A visitor's coordinates never reach this server: presence accepts exactly
 * `{ cell, observedAt }` and refuses anything else. See packages/contracts/src/location.ts.
 */
import { PRESENCE_MAX_PER_MINUTE, SHARE_ID_PATTERN,
  CELL_METRES, FestiError, MIN_HEAT_COUNT, PIN_MAX_ACCURACY_METRES, PRESENCE_TTL_SECONDS, VENUE_BOUNDS,
  fromVenueMetres, insideVenue, parseCell, polygonCentre, toVenueMetres,
} from '@festiflow/contracts';
import type { FestiEvent, HeatCell, LiveMap, PinSource, VenueMap } from '@festiflow/contracts';
import { visitorKeyOf } from './app.ts';
import type { Core, StoredPin } from './app.ts';
import type { RouteHandler } from './router.ts';

interface StoredPresence { cell: string; at: string; simulated?: boolean }

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function locationTools(core: Core) {
  const { cfg } = core;
  const now = async () => (await core.requestClock()).now().toISOString();

  async function mapOf(event: FestiEvent): Promise<VenueMap> {
    const pins = await core.stallPins(event);
    return {
      eventId: event.id, eventName: event.name, geo: event.geo ?? null, bounds: { ...VENUE_BOUNDS }, cellMetres: CELL_METRES,
      zones: event.zones, returnBufferSeconds: event.returnBufferSeconds, sampledAt: await now(),
      stalls: event.stalls.map((s) => {
        const zone = event.zones.find((z) => z.id === s.zoneId);
        const planned = zone ? polygonCentre(zone.polygon) : [0, 0] as [number, number];
        const pin = pins[s.id] ?? null;
        return {
          stallId: s.id, name: s.name, kind: s.kind, ticketPrefix: s.ticketPrefix, zoneId: s.zoneId, planned, pin,
          movedMetres: pin ? Math.round(Math.hypot(pin.x - planned[0], pin.y - planned[1])) : null,
        };
      }),
    };
  }

  /**
   * Save a stall pin from a device reading. Vendors pin once; organisers (and the simulation) may
   * overwrite. Readings must be accurate and inside the venue's geofence.
   */
  async function pinFromReading(event: FestiEvent, stallId: string, body: unknown, by: PinSource): Promise<void> {
    if (!event.geo) throw new FestiError('FORBIDDEN', 'Your organiser has not set the venue location yet, so stalls cannot be pinned.');
    const b = (body ?? {}) as { lat?: unknown; lng?: unknown; accuracyM?: unknown };
    if (!finite(b.lat) || !finite(b.lng) || Math.abs(b.lat) > 90 || Math.abs(b.lng) > 180) throw new FestiError('BAD_REQUEST', 'lat and lng must be valid coordinates.');
    if (!finite(b.accuracyM) || b.accuracyM < 0) throw new FestiError('BAD_REQUEST', 'accuracyM is required.');
    if (b.accuracyM > PIN_MAX_ACCURACY_METRES) {
      throw new FestiError('BAD_REQUEST', `Your location is only accurate to about ${Math.round(b.accuracyM)} m. Stand in the open for a few seconds and try again.`);
    }
    const [x, y] = toVenueMetres(event.geo, b.lat, b.lng);
    if (!insideVenue(x, y)) throw new FestiError('BAD_REQUEST', 'You seem to be outside the venue. Pin your stall while you are standing in it.');
    if (by === 'vendor' && (await cfg.kv.get<StoredPin>(`stallpin#${event.id}`, stallId))) {
      throw new FestiError('INVALID_TRANSITION', 'Your stall is already pinned. If it is wrong, ask your organiser to reset it.');
    }
    const pin: StoredPin = { lat: b.lat, lng: b.lng, accuracyM: Math.round(b.accuracyM), pinnedAt: await now(), pinnedBy: by };
    await cfg.kv.put(`stallpin#${event.id}`, stallId, pin);
  }

  return { mapOf, pinFromReading };
}

export function locationHandlers(core: Core): Record<string, RouteHandler> {
  const { cfg } = core;
  const { mapOf } = locationTools(core);
  const now = async () => (await core.requestClock()).now().toISOString();

  async function organiserEvent(ctx: Parameters<RouteHandler>[0]) {
    const eventId = ctx.params.eventId!;
    await core.requireOrganiserOf(ctx, eventId);
    return core.eventOf(eventId);
  }

  function stallOf(event: FestiEvent, stallId: string) {
    const s = event.stalls.find((x) => x.id === stallId);
    if (!s) throw new FestiError('NOT_FOUND', 'No such stall in this event.');
    return s;
  }

  return {
    eventMap: async (ctx) => ({ body: await mapOf(await core.eventOf(ctx.params.eventId!)) }),

    presence: async (ctx) => {
      const p = await core.requireRole(ctx, 'guest');
      const event = await core.eventOf(ctx.params.eventId!);
      if (!event.geo) throw new FestiError('FORBIDDEN', 'This event has no venue location.');
      const b = (ctx.body ?? {}) as Record<string, unknown>;
      const extra = Object.keys(b).filter((k) => k !== 'shareId' && k !== 'cell' && k !== 'observedAt');
      if (extra.length) throw new FestiError('BAD_REQUEST', 'Only { shareId, cell, observedAt } is accepted. Coordinates are never sent.', { fields: extra });
      if (typeof b.shareId !== 'string' || !SHARE_ID_PATTERN.test(b.shareId)) throw new FestiError('BAD_REQUEST', 'shareId must be a random code like "p_" followed by 22+ characters.');
      const cell = parseCell(b.cell);
      if (!cell) throw new FestiError('BAD_REQUEST', 'cell must be a venue cell id like "c2-1".');
      const at = typeof b.observedAt === 'string' ? Date.parse(b.observedAt) : NaN;
      const nowMs = Date.parse(await now());
      if (!Number.isFinite(at) || nowMs - at > PRESENCE_TTL_SECONDS * 1000 || at - nowMs > 30_000) throw new FestiError('BAD_REQUEST', 'observedAt must be a recent time.');
      // Rate limit per account. This counter holds a number only: no cell, no share code.
      const rateKey = `presrate#${event.id}`, who = visitorKeyOf(p);
      const rate = await cfg.kv.get<{ n: number; since: number }>(rateKey, who);
      const fresh = !rate || nowMs - rate.since >= 60_000;
      if (!fresh && rate.n >= PRESENCE_MAX_PER_MINUTE) throw new FestiError('RATE_LIMITED', 'Too many location updates. Try again in a minute.');
      await cfg.kv.put(rateKey, who, fresh ? { n: 1, since: nowMs } : { n: rate.n + 1, since: rate.since }, 60);
      // Filed under the phone's random share code, never the account.
      await cfg.kv.put(`presence#${event.id}`, b.shareId, { cell: b.cell as string, at: new Date(at).toISOString() } satisfies StoredPresence, PRESENCE_TTL_SECONDS);
      return { body: { ok: true, expiresInSeconds: PRESENCE_TTL_SECONDS } };
    },

    clearPresence: async (ctx) => {
      await core.requireRole(ctx, 'guest');
      const b = (ctx.body ?? {}) as Record<string, unknown>;
      if (typeof b.shareId !== 'string' || !SHARE_ID_PATTERN.test(b.shareId)) throw new FestiError('BAD_REQUEST', 'Send the shareId to withdraw.');
      await cfg.kv.delete(`presence#${ctx.params.eventId!}`, b.shareId);
      return { body: { ok: true } };
    },

    liveMap: async (ctx) => {
      const event = await organiserEvent(ctx);
      const counts = new Map<string, number>();
      for (const { value } of await cfg.kv.list<StoredPresence>(`presence#${event.id}`)) counts.set(value.cell, (counts.get(value.cell) ?? 0) + 1);
      const heat: HeatCell[] = [];
      let hiddenCells = 0;
      for (const [cell, count] of counts) {
        const c = parseCell(cell);
        if (!c) continue;
        if (count < MIN_HEAT_COUNT) { hiddenCells++; continue; }
        heat.push({ cell, col: c.col, row: c.row, count });
      }
      const snap = await core.liveSnapshot(event.id);
      const body: LiveMap = {
        map: await mapOf(event), heat, sharing: [...counts.values()].reduce((a, b) => a + b, 0), hiddenCells, minCount: MIN_HEAT_COUNT,
        queues: snap.queues.map((q) => ({ stallId: q.stallId, waiting: q.waiting, called: q.called })), sampledAt: await now(),
      };
      return { body };
    },

    setPin: async (ctx) => {
      const event = await organiserEvent(ctx);
      const stall = stallOf(event, ctx.params.stallId!);
      if (!event.geo) throw new FestiError('FORBIDDEN', 'Set the venue location in event setup first.');
      const b = (ctx.body ?? {}) as { x?: unknown; y?: unknown };
      if (!finite(b.x) || !finite(b.y) || !insideVenue(b.x, b.y, 0)) throw new FestiError('BAD_REQUEST', `x and y must be inside the ${VENUE_BOUNDS.width} × ${VENUE_BOUNDS.height} m map.`);
      const { lat, lng } = fromVenueMetres(event.geo, b.x, b.y);
      await cfg.kv.put(`stallpin#${event.id}`, stall.id, { lat, lng, accuracyM: null, pinnedAt: await now(), pinnedBy: 'organiser' } satisfies StoredPin);
      return { body: await mapOf(event) };
    },

    resetPin: async (ctx) => {
      const event = await organiserEvent(ctx);
      const stall = stallOf(event, ctx.params.stallId!);
      await cfg.kv.delete(`stallpin#${event.id}`, stall.id);
      return { body: await mapOf(event) };
    },
  };
}
