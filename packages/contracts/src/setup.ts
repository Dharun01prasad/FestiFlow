/**
 * Organiser event setup (contract rev 1.2, additive; worker ports unchanged).
 *
 * An organiser describes a venue as an EventSetup: areas on the 60 x 40 m venue grid
 * (VENUE_BOUNDS), stalls with their counters, walking times, staffing and timing, and an
 * optional geo anchor so guest phones can map their own location to an area on the device.
 * The server turns a validated setup into a FestiEvent. The seeded demo and e2e events are
 * fixtures and can never be edited.
 */
import { isIsoUtc } from './clock.ts';
import { FestiError } from './errors.ts';
import { DEMO_EVENT_ID, E2E_EVENT_ID, VENUE_BOUNDS } from './fixtures.ts';
import type { FestiEvent, Lane, Seconds, StallKind, VenueGeoAnchor, WalkingTime, Zone, ZoneKind } from './types.ts';

export interface LaneSetup {
  id: string;
  name: string;
  open: boolean;
  /** Seconds for one worker to serve one guest at this counter. */
  serviceSeconds: Seconds;
}

export interface StallSetup {
  id: string;
  name: string;
  /** 1-3 capital letters printed before ticket numbers, unique in the event. */
  ticketPrefix: string;
  kind: StallKind;
  zoneId: string;
  /** Counters. A queue stall has 1-10; an activity (somewhere warm to wait) has none. */
  lanes: LaneSetup[];
}

export type ZoneSetup = Omit<Zone, 'eventId'>;

export interface EventSetup {
  name: string;
  timezone: string;
  startsAt: string;
  endsAt: string;
  callWindowSeconds: Seconds;
  returnBufferSeconds: Seconds;
  /** Trained workers the organiser can move between queue stalls. */
  trainedWorkers: number;
  zones: ZoneSetup[];
  stalls: StallSetup[];
  walkingTimes: WalkingTime[];
  geo: VenueGeoAnchor | null;
}

export type StaffCodeRole = 'organiser' | 'vendor';

export interface StaffCode {
  code: string;
  role: StaffCodeRole;
  stallId: string | null;
  /** Human label, e.g. "Organiser" or "Vendor: Hot cocoa". */
  label: string;
}

export const SETUP_LIMITS = {
  zones: 30,
  stalls: 30,
  lanesPerStall: 10,
  polygonPoints: 32,
  nameLength: 80,
  serviceSeconds: { min: 10, max: 3600 },
  callWindowSeconds: { min: 30, max: 1800 },
  returnBufferSeconds: { min: 0, max: 900 },
  walkSeconds: { min: 0, max: 3600 },
  trainedWorkers: { min: 0, max: 500 },
} as const;

const SEEDED = new Set<string>([DEMO_EVENT_ID, E2E_EVENT_ID]);
/** The seeded demo and e2e events come from fixtures and are read-only. */
export function isSeededEvent(eventId: string): boolean {
  return SEEDED.has(eventId);
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PREFIX_RE = /^[A-Z]{1,3}$/;
const ZONE_KINDS: readonly ZoneKind[] = ['entrance', 'stage', 'queue', 'activity', 'path'];
const STALL_KINDS: readonly StallKind[] = ['queue', 'activity'];

function bad(message: string, field: string): never {
  throw new FestiError('BAD_REQUEST', message, { field });
}
function obj(v: unknown, field: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) bad(`${field} must be an object`, field);
  return v as Record<string, unknown>;
}
function arr(v: unknown, field: string, max: number, min = 0): unknown[] {
  if (!Array.isArray(v) || v.length < min || v.length > max) bad(`${field} must be a list of ${min}-${max} items`, field);
  return v as unknown[];
}
function id(v: unknown, field: string): string {
  if (typeof v !== 'string' || !ID_RE.test(v)) bad(`${field} must be an id of 1-64 letters, digits, _ or -`, field);
  return v as string;
}
function text(v: unknown, field: string, max: number = SETUP_LIMITS.nameLength): string {
  if (typeof v !== 'string' || v.trim().length < 1 || v.length > max) bad(`${field} must be 1-${max} characters`, field);
  return (v as string).trim();
}
function int(v: unknown, field: string, range: { min: number; max: number }): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < range.min || v > range.max) bad(`${field} must be a whole number from ${range.min} to ${range.max}`, field);
  return v as number;
}
function num(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) bad(`${field} must be a number from ${min} to ${max}`, field);
  return v as number;
}
function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') bad(`${field} must be true or false`, field);
  return v as boolean;
}
function oneOf<T extends string>(v: unknown, field: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !values.includes(v as T)) bad(`${field} must be one of ${values.join(', ')}`, field);
  return v as T;
}
function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
function unique(values: string[], field: string, what: string) {
  const seen = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) bad(`${what} "${v}" is used more than once`, field);
    seen.add(v);
  }
}

/** Validate an organiser's setup. Throws BAD_REQUEST naming the first problem. */
export function parseEventSetup(body: unknown): EventSetup {
  const b = obj(body, 'body');
  const name = text(b.name, 'name');
  const timezone = text(b.timezone, 'timezone', 64);
  if (!validTimezone(timezone)) bad('timezone must be an IANA time zone such as Asia/Kolkata', 'timezone');
  if (!isIsoUtc(b.startsAt)) bad('startsAt must be an ISO UTC timestamp', 'startsAt');
  if (!isIsoUtc(b.endsAt)) bad('endsAt must be an ISO UTC timestamp', 'endsAt');
  const startsAt = b.startsAt as string;
  const endsAt = b.endsAt as string;
  if (Date.parse(endsAt) <= Date.parse(startsAt)) bad('The event must end after it starts', 'endsAt');

  const zones: ZoneSetup[] = arr(b.zones, 'zones', SETUP_LIMITS.zones, 1).map((raw, i) => {
    const z = obj(raw, `zones[${i}]`);
    const points = arr(z.polygon, `zones[${i}].polygon`, SETUP_LIMITS.polygonPoints, 3).map((p, j) => {
      const pair = arr(p, `zones[${i}].polygon[${j}]`, 2, 2);
      return [
        num(pair[0], `zones[${i}].polygon[${j}] x`, 0, VENUE_BOUNDS.width),
        num(pair[1], `zones[${i}].polygon[${j}] y`, 0, VENUE_BOUNDS.height),
      ] as [number, number];
    });
    if (polygonArea(points) < 1) bad(`Area "${String(z.name)}" must cover at least 1 square metre`, `zones[${i}].polygon`);
    return { id: id(z.id, `zones[${i}].id`), name: text(z.name, `zones[${i}].name`), kind: oneOf(z.kind, `zones[${i}].kind`, ZONE_KINDS), sheltered: bool(z.sheltered, `zones[${i}].sheltered`), polygon: points };
  });
  unique(zones.map((z) => z.id), 'zones', 'Area id');
  const zoneIds = new Set(zones.map((z) => z.id));

  const stalls: StallSetup[] = arr(b.stalls, 'stalls', SETUP_LIMITS.stalls, 1).map((raw, i) => {
    const s = obj(raw, `stalls[${i}]`);
    const sName = text(s.name, `stalls[${i}].name`);
    const kind = oneOf(s.kind, `stalls[${i}].kind`, STALL_KINDS);
    const zoneId = id(s.zoneId, `stalls[${i}].zoneId`);
    if (!zoneIds.has(zoneId)) bad(`Stall "${sName}" is placed in an area that does not exist`, `stalls[${i}].zoneId`);
    if (typeof s.ticketPrefix !== 'string' || !PREFIX_RE.test(s.ticketPrefix)) bad(`Stall "${sName}" needs a ticket prefix of 1-3 capital letters`, `stalls[${i}].ticketPrefix`);
    const lanes = arr(s.lanes, `stalls[${i}].lanes`, SETUP_LIMITS.lanesPerStall, kind === 'queue' ? 1 : 0).map((lr, j) => {
      const l = obj(lr, `stalls[${i}].lanes[${j}]`);
      return {
        id: id(l.id, `stalls[${i}].lanes[${j}].id`),
        name: text(l.name, `stalls[${i}].lanes[${j}].name`),
        open: bool(l.open, `stalls[${i}].lanes[${j}].open`),
        serviceSeconds: int(l.serviceSeconds, `stalls[${i}].lanes[${j}].serviceSeconds`, SETUP_LIMITS.serviceSeconds),
      };
    });
    if (kind === 'activity' && lanes.length) bad(`"${sName}" is an activity, so it has no counters`, `stalls[${i}].lanes`);
    return { id: id(s.id, `stalls[${i}].id`), name: sName, ticketPrefix: s.ticketPrefix as string, kind, zoneId, lanes };
  });
  unique(stalls.map((s) => s.id), 'stalls', 'Stall id');
  unique(stalls.map((s) => s.ticketPrefix), 'stalls', 'Ticket prefix');
  unique(stalls.flatMap((s) => s.lanes.map((l) => l.id)), 'stalls', 'Counter id');
  if (!stalls.some((s) => s.kind === 'queue')) bad('Add at least one queue stall', 'stalls');

  const walkingTimes: WalkingTime[] = arr(b.walkingTimes, 'walkingTimes', SETUP_LIMITS.zones * SETUP_LIMITS.zones).map((raw, i) => {
    const w = obj(raw, `walkingTimes[${i}]`);
    const fromZoneId = id(w.fromZoneId, `walkingTimes[${i}].fromZoneId`);
    const toZoneId = id(w.toZoneId, `walkingTimes[${i}].toZoneId`);
    if (!zoneIds.has(fromZoneId) || !zoneIds.has(toZoneId)) bad('A walking time refers to an area that does not exist', `walkingTimes[${i}]`);
    if (fromZoneId === toZoneId) bad('A walking time must connect two different areas', `walkingTimes[${i}]`);
    return { fromZoneId, toZoneId, seconds: int(w.seconds, `walkingTimes[${i}].seconds`, SETUP_LIMITS.walkSeconds) };
  });
  unique(walkingTimes.map((w) => `${w.fromZoneId}->${w.toZoneId}`), 'walkingTimes', 'Walking time');

  let geo: VenueGeoAnchor | null = null;
  if (b.geo !== null && b.geo !== undefined) {
    const g = obj(b.geo, 'geo');
    geo = { originLat: num(g.originLat, 'geo.originLat', -90, 90), originLng: num(g.originLng, 'geo.originLng', -180, 180), rotationDeg: num(g.rotationDeg, 'geo.rotationDeg', 0, 360) };
  }

  const trainedWorkers = int(b.trainedWorkers, 'trainedWorkers', SETUP_LIMITS.trainedWorkers);
  // Each open counter is staffed by one trained worker; the current plan must fit the workforce.
  const open = stalls.reduce((n, st) => n + st.lanes.filter((l) => l.open).length, 0);
  if (open > trainedWorkers) bad(`${open} open counters need ${open} trained staff, but only ${trainedWorkers} are available`, 'trainedWorkers');

  return {
    name, timezone, startsAt, endsAt,
    callWindowSeconds: int(b.callWindowSeconds, 'callWindowSeconds', SETUP_LIMITS.callWindowSeconds),
    returnBufferSeconds: int(b.returnBufferSeconds, 'returnBufferSeconds', SETUP_LIMITS.returnBufferSeconds),
    trainedWorkers,
    zones, stalls, walkingTimes, geo,
  };
}

function polygonArea(p: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j]![0] + p[i]![0]) * (p[j]![1] - p[i]![1]);
  return Math.abs(a / 2);
}

/** Build the stored event from a validated setup. Counter service times are organiser assumptions. */
export function eventFromSetup(eventId: string, version: number, s: EventSetup): FestiEvent {
  const lanes: Lane[] = s.stalls.flatMap((st) => st.lanes.map((l) => ({ id: l.id, eventId, stallId: st.id, name: l.name, open: l.open, serviceSeconds: l.serviceSeconds, serviceSecondsSource: 'assumed' as const })));
  return {
    id: eventId,
    name: s.name,
    timezone: s.timezone,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    version,
    zones: s.zones.map((z) => ({ ...z, eventId })),
    stalls: s.stalls.map((st) => ({ id: st.id, eventId, name: st.name, ticketPrefix: st.ticketPrefix, kind: st.kind, zoneId: st.zoneId, laneIds: st.lanes.map((l) => l.id) })),
    lanes,
    walkingTimes: s.walkingTimes,
    callWindowSeconds: s.callWindowSeconds,
    returnBufferSeconds: s.returnBufferSeconds,
    trainedWorkers: s.trainedWorkers,
    ...(s.geo ? { geo: s.geo } : {}),
  };
}

/** The editable form of an event (used to edit an existing event or copy a layout). */
export function setupFromEvent(e: FestiEvent): EventSetup {
  return {
    name: e.name,
    timezone: e.timezone,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    callWindowSeconds: e.callWindowSeconds,
    returnBufferSeconds: e.returnBufferSeconds,
    trainedWorkers: e.trainedWorkers,
    zones: e.zones.map(({ eventId: _e, ...z }) => ({ ...z, polygon: z.polygon.map(([x, y]) => [x, y] as [number, number]) })),
    stalls: e.stalls.map((st) => ({
      id: st.id, name: st.name, ticketPrefix: st.ticketPrefix, kind: st.kind, zoneId: st.zoneId,
      lanes: st.laneIds.map((lid) => e.lanes.find((l) => l.id === lid)).filter((l): l is Lane => !!l).map((l) => ({ id: l.id, name: l.name, open: l.open, serviceSeconds: l.serviceSeconds })),
    })),
    walkingTimes: e.walkingTimes.map((w) => ({ ...w })),
    geo: e.geo ? { ...e.geo } : null,
  };
}
