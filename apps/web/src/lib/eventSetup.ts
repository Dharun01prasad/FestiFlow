/**
 * Organiser setup form model. Pure functions (no DOM) so they are unit-tested.
 *
 * The form keeps areas as rectangles on the 60 x 40 m venue grid and stalls with a counter
 * count, how many counters are open, and one service time. toSetup() turns it into the
 * contract's EventSetup; fromEvent() loads an existing event back into the form.
 */
import { VENUE_BOUNDS, parseEventSetup, setupFromEvent } from '@festiflow/contracts';
import type { EventSetup, FestiEvent, StallKind, VenueGeoAnchor, WalkingTime, ZoneKind } from '@festiflow/contracts';

export interface AreaForm {
  id: string;
  name: string;
  kind: ZoneKind;
  sheltered: boolean;
  /** Bottom-left corner and size in metres; y grows towards the top of the map. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StallForm {
  id: string;
  name: string;
  ticketPrefix: string;
  kind: StallKind;
  zoneId: string;
  counters: number;
  openCounters: number;
  serviceSeconds: number;
  /** Counter ids already saved, kept stable so called tickets keep their counter. */
  laneIds: string[];
}

export interface SetupForm {
  name: string;
  timezone: string;
  /** Wall-clock times in the event time zone, as from <input type="datetime-local">. */
  startsLocal: string;
  endsLocal: string;
  callWindowSeconds: number;
  returnBufferSeconds: number;
  trainedWorkers: number;
  areas: AreaForm[];
  stalls: StallForm[];
  /** Organiser overrides of the automatic walking time, keyed "from->to". */
  walkOverrides: Record<string, number>;
  geo: VenueGeoAnchor | null;
}

/** Ids for items not saved yet; replaced by readable ids on save. */
export const NEW_ID = /^new-/;
let counter = 0;
export function newId(): string {
  counter += 1;
  return `new-${Date.now().toString(36)}-${counter}`;
}

export const WALK = {
  /** Unhurried walking speed in a crowd, metres per second. */
  speed: 0.8,
  /** Paths are rarely straight lines between area centres. */
  detour: 1.3,
  min: 10,
  round: 5,
} as const;

export function centre(a: Pick<AreaForm, 'x' | 'y' | 'w' | 'h'>): [number, number] {
  return [a.x + a.w / 2, a.y + a.h / 2];
}

/** Default walking time between two areas: centre-to-centre distance with a detour factor. */
export function autoWalkSeconds(a: AreaForm, b: AreaForm): number {
  const [ax, ay] = centre(a);
  const [bx, by] = centre(b);
  const metres = Math.hypot(ax - bx, ay - by) * WALK.detour;
  return Math.max(WALK.min, Math.ceil(metres / WALK.speed / WALK.round) * WALK.round);
}

export const walkKey = (from: string, to: string) => `${from}->${to}`;

export function walkSeconds(form: SetupForm, from: AreaForm, to: AreaForm): { seconds: number; auto: boolean } {
  const o = form.walkOverrides[walkKey(from.id, to.id)];
  return o === undefined ? { seconds: autoWalkSeconds(from, to), auto: true } : { seconds: o, auto: false };
}

/** Every ordered pair of areas gets a walking time, so any route has a direct estimate. */
export function walkingTimes(form: SetupForm): WalkingTime[] {
  const out: WalkingTime[] = [];
  for (const a of form.areas) for (const b of form.areas) if (a.id !== b.id) out.push({ fromZoneId: a.id, toZoneId: b.id, seconds: walkSeconds(form, a, b).seconds });
  return out;
}

/** Pairs a guest actually walks: from each queue stall's area to each warm activity area and back. */
export function guestRoutes(form: SetupForm): Array<{ from: AreaForm; to: AreaForm }> {
  const area = (id: string) => form.areas.find((a) => a.id === id);
  const queues = [...new Set(form.stalls.filter((s) => s.kind === 'queue').map((s) => s.zoneId))].map(area).filter((a): a is AreaForm => !!a);
  const acts = [...new Set(form.stalls.filter((s) => s.kind === 'activity').map((s) => s.zoneId))].map(area).filter((a): a is AreaForm => !!a);
  const out: Array<{ from: AreaForm; to: AreaForm }> = [];
  for (const q of queues) for (const t of acts) if (q.id !== t.id) out.push({ from: q, to: t }, { from: t, to: q });
  return out;
}

export function clampArea(a: AreaForm): AreaForm {
  const w = Math.min(VENUE_BOUNDS.width, Math.max(1, Math.round(a.w)));
  const h = Math.min(VENUE_BOUNDS.height, Math.max(1, Math.round(a.h)));
  const x = Math.min(VENUE_BOUNDS.width - w, Math.max(0, Math.round(a.x)));
  const y = Math.min(VENUE_BOUNDS.height - h, Math.max(0, Math.round(a.y)));
  return { ...a, x, y, w, h };
}

export function overlaps(a: AreaForm, b: AreaForm): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Pairs of overlapping areas. A phone standing in an overlap can't be placed in one area. */
export function overlappingAreas(form: SetupForm): Array<[AreaForm, AreaForm]> {
  const out: Array<[AreaForm, AreaForm]> = [];
  form.areas.forEach((a, i) => form.areas.slice(i + 1).forEach((b) => { if (overlaps(a, b)) out.push([a, b]); }));
  return out;
}

function slug(name: string, fallback: string): string {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || fallback;
}

function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** Replace temporary ids with readable ones (from names). Saved ids never change. */
export function assignIds(form: SetupForm): SetupForm {
  const zoneMap = new Map<string, string>();
  const takenZones = new Set(form.areas.filter((a) => !NEW_ID.test(a.id)).map((a) => a.id));
  const areas = form.areas.map((a) => {
    if (!NEW_ID.test(a.id)) return a;
    const id = uniqueId(`z-${slug(a.name, 'area')}`, takenZones);
    zoneMap.set(a.id, id);
    return { ...a, id };
  });
  const z = (id: string) => zoneMap.get(id) ?? id;
  const takenStalls = new Set(form.stalls.filter((s) => !NEW_ID.test(s.id)).map((s) => s.id));
  const stalls = form.stalls.map((s) => ({ ...s, zoneId: z(s.zoneId), id: NEW_ID.test(s.id) ? uniqueId(slug(s.name, 'stall'), takenStalls) : s.id }));
  const walkOverrides: Record<string, number> = {};
  for (const [k, v] of Object.entries(form.walkOverrides)) {
    const [from, to] = k.split('->') as [string, string];
    walkOverrides[walkKey(z(from), z(to))] = v;
  }
  return { ...form, areas, stalls, walkOverrides };
}

export function toSetup(input: SetupForm): EventSetup {
  const form = assignIds(input);
  const takenLanes = new Set(form.stalls.flatMap((s) => s.laneIds));
  return {
    name: form.name.trim(),
    timezone: form.timezone,
    startsAt: zonedToUtc(form.startsLocal, form.timezone),
    endsAt: zonedToUtc(form.endsLocal, form.timezone),
    callWindowSeconds: form.callWindowSeconds,
    returnBufferSeconds: form.returnBufferSeconds,
    trainedWorkers: form.trainedWorkers,
    zones: form.areas.map((a) => ({ id: a.id, name: a.name.trim(), kind: a.kind, sheltered: a.sheltered, polygon: [[a.x, a.y], [a.x + a.w, a.y], [a.x + a.w, a.y + a.h], [a.x, a.y + a.h]] })),
    stalls: form.stalls.map((s) => {
      const n = s.kind === 'queue' ? s.counters : 0;
      const lanes = Array.from({ length: n }, (_, i) => ({
        id: s.laneIds[i] ?? uniqueId(`${s.id}-${i + 1}`, takenLanes),
        name: `${s.name.trim()} counter ${i + 1}`,
        open: i < s.openCounters,
        serviceSeconds: s.serviceSeconds,
      }));
      return { id: s.id, name: s.name.trim(), ticketPrefix: s.ticketPrefix.trim().toUpperCase(), kind: s.kind, zoneId: s.zoneId, lanes };
    }),
    walkingTimes: walkingTimes(form),
    geo: form.geo,
  };
}

/** The first problem the server would report, or null. Same validator as the API. */
export function problem(form: SetupForm): string | null {
  try {
    parseEventSetup(toSetup(form));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function fromEvent(e: FestiEvent): SetupForm {
  const s = setupFromEvent(e);
  const areas: AreaForm[] = s.zones.map((z) => {
    const xs = z.polygon.map((p) => p[0]);
    const ys = z.polygon.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { id: z.id, name: z.name, kind: z.kind, sheltered: z.sheltered, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  });
  const form: SetupForm = {
    name: s.name,
    timezone: s.timezone,
    startsLocal: utcToZoned(s.startsAt, s.timezone),
    endsLocal: utcToZoned(s.endsAt, s.timezone),
    callWindowSeconds: s.callWindowSeconds,
    returnBufferSeconds: s.returnBufferSeconds,
    trainedWorkers: s.trainedWorkers,
    areas,
    stalls: s.stalls.map((st) => ({
      id: st.id, name: st.name, ticketPrefix: st.ticketPrefix, kind: st.kind, zoneId: st.zoneId,
      counters: st.lanes.length, openCounters: st.lanes.filter((l) => l.open).length,
      serviceSeconds: st.lanes[0]?.serviceSeconds ?? 120, laneIds: st.lanes.map((l) => l.id),
    })),
    walkOverrides: {},
    geo: s.geo,
  };
  // A stored walking time that differs from the automatic one is an organiser override.
  for (const w of s.walkingTimes) {
    const a = areas.find((x) => x.id === w.fromZoneId), b = areas.find((x) => x.id === w.toZoneId);
    if (a && b && autoWalkSeconds(a, b) !== w.seconds) form.walkOverrides[walkKey(a.id, b.id)] = w.seconds;
  }
  return form;
}

/** A copy of an event's layout as a new, unsaved event (every id regenerated on save). */
/** A new event's layout is only the entrance and stall areas; walkways and stages are not copied. */
const LAYOUT_KINDS = new Set<ZoneKind>(['entrance', 'queue', 'activity']);

export function copyAsNew(e: FestiEvent, name: string): SetupForm {
  const all = fromEvent(e);
  const kept = all.areas.filter((a) => LAYOUT_KINDS.has(a.kind) || all.stalls.some((s) => s.zoneId === a.id));
  const keptIds = new Set(kept.map((a) => a.id));
  const f = { ...all, areas: kept, walkOverrides: Object.fromEntries(Object.entries(all.walkOverrides).filter(([k]) => k.split('->').every((id) => keptIds.has(id)))) };
  const zoneIds = new Map(f.areas.map((a) => [a.id, newId()]));
  const z = (id: string) => zoneIds.get(id) ?? id;
  const walkOverrides: Record<string, number> = {};
  for (const [k, v] of Object.entries(f.walkOverrides)) {
    const [from, to] = k.split('->') as [string, string];
    walkOverrides[walkKey(z(from), z(to))] = v;
  }
  return {
    ...f,
    name,
    areas: f.areas.map((a) => ({ ...a, id: z(a.id) })),
    stalls: f.stalls.map((s) => ({ ...s, id: newId(), zoneId: z(s.zoneId), laneIds: [] })),
    walkOverrides,
  };
}

export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** A small starting layout: the entrance, one queue stall and one warm place to wait. */
export function blankForm(now: Date = new Date(), timezone: string = browserTimezone()): SetupForm {
  const start = new Date(now.getTime() + 24 * 3600_000);
  start.setUTCMinutes(0, 0, 0);
  const entrance = newId(), food = newId(), warm = newId();
  return {
    name: '',
    timezone,
    startsLocal: utcToZoned(start.toISOString(), timezone),
    endsLocal: utcToZoned(new Date(start.getTime() + 4 * 3600_000).toISOString(), timezone),
    callWindowSeconds: 120,
    returnBufferSeconds: 60,
    trainedWorkers: 4,
    areas: [
      { id: entrance, name: 'Entrance', kind: 'entrance', sheltered: false, x: 0, y: 15, w: 5, h: 10 },
      { id: food, name: 'Food queue', kind: 'queue', sheltered: false, x: 10, y: 2, w: 14, h: 10 },
      { id: warm, name: 'Warm tent', kind: 'activity', sheltered: true, x: 10, y: 28, w: 14, h: 10 },
    ],
    stalls: [
      { id: newId(), name: 'Food stall', ticketPrefix: 'F', kind: 'queue', zoneId: food, counters: 2, openCounters: 1, serviceSeconds: 120, laneIds: [] },
      { id: newId(), name: 'Warm tent', ticketPrefix: 'W', kind: 'activity', zoneId: warm, counters: 0, openCounters: 0, serviceSeconds: 120, laneIds: [] },
    ],
    walkOverrides: {},
    geo: null,
  };
}

// ---------------------------------------------------------------- time zones

function parts(date: Date, timeZone: string): Record<string, number> {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return out;
}

function offsetMs(date: Date, timeZone: string): number {
  const p = parts(date, timeZone);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!) - Math.floor(date.getTime() / 1000) * 1000;
}

/** "2026-12-24T18:00" in timeZone -> ISO UTC. Returns "" for an unparseable input. */
export function zonedToUtc(local: string, timeZone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return '';
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  try {
    let t = guess - offsetMs(new Date(guess), timeZone);
    const second = guess - offsetMs(new Date(t), timeZone);
    if (second !== t) t = second;
    return new Date(t).toISOString();
  } catch {
    return '';
  }
}

/** ISO UTC -> "2026-12-24T18:00" wall time in timeZone. */
export function utcToZoned(iso: string, timeZone: string): string {
  try {
    const p = parts(new Date(iso), timeZone);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${p.year}-${pad(p.month!)}-${pad(p.day!)}T${pad(p.hour! % 24)}:${pad(p.minute!)}`;
  } catch {
    return '';
  }
}
