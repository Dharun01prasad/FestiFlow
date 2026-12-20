/**
 * Contract 2.1: live venue map. Stall pins, coarse presence cells, geofence and walking time.
 *
 * Privacy model:
 * - Stall pins (a vendor's stall, or a warm place pinned by the organiser) are places, not people,
 *   and are stored with their coordinates.
 * - A visitor's coordinates never leave the phone. The phone projects its own reading to venue
 *   metres, checks the geofence, works out its own walking times, and sends only a coarse cell id
 *   (CELL_METRES square). The server keeps that cell for PRESENCE_TTL_SECONDS, never a history.
 * - Organisers see counts per cell, and only for cells with at least MIN_HEAT_COUNT people.
 */
import { VENUE_BOUNDS } from './fixtures.ts';
import type { IsoUtc, Seconds, VenueGeoAnchor, Zone } from './types.ts';

/** The simulation's own demo event (local/demo modes). Its pages offer a demo position, since nobody is at that venue. */
export const SIMULATION_EVENT_ID = 'winter-market-live';

export const CELL_METRES = 10;
export const CELL_COLS = Math.ceil(VENUE_BOUNDS.width / CELL_METRES);
export const CELL_ROWS = Math.ceil(VENUE_BOUNDS.height / CELL_METRES);
/** A reading this far outside the drawn venue still counts as inside (GPS error, edge stalls). */
export const GEOFENCE_MARGIN_METRES = 15;
/** Heat cells with fewer people are hidden from organisers. */
export const MIN_HEAT_COUNT = 3;
/** A stall pin needs a reading at least this accurate. */
export const PIN_MAX_ACCURACY_METRES = 30;
/** A visitor reading worse than this is not used. */
export const PRESENCE_MAX_ACCURACY_METRES = 50;
/** A presence cell is forgotten this long after the phone last sent it. */
export const PRESENCE_TTL_SECONDS = 90;
/** Crowd walking pace and detour factor (same as the v1 layout estimate). */
export const WALK_SPEED_MPS = 0.8;
export const WALK_DETOUR = 1.3;
/** Below this straight-line distance GPS error dominates: show "nearby", not minutes. */
export const NEARBY_METRES = 20;

const EARTH_R = 6_371_000;
const RAD = Math.PI / 180;

/** Project lat/lng to venue metres relative to the anchor (equirectangular; fine at venue scale). */
export function toVenueMetres(anchor: VenueGeoAnchor, lat: number, lng: number): [number, number] {
  const east = (lng - anchor.originLng) * RAD * EARTH_R * Math.cos(anchor.originLat * RAD);
  const north = (lat - anchor.originLat) * RAD * EARTH_R;
  const t = anchor.rotationDeg * RAD;
  return [east * Math.cos(t) - north * Math.sin(t), east * Math.sin(t) + north * Math.cos(t)];
}

/** Inverse of toVenueMetres. */
export function fromVenueMetres(anchor: VenueGeoAnchor, x: number, y: number): { lat: number; lng: number } {
  const t = anchor.rotationDeg * RAD;
  const east = x * Math.cos(t) + y * Math.sin(t);
  const north = -x * Math.sin(t) + y * Math.cos(t);
  return {
    lat: anchor.originLat + north / (EARTH_R * RAD),
    lng: anchor.originLng + east / (EARTH_R * RAD * Math.cos(anchor.originLat * RAD)),
  };
}

export function insideVenue(x: number, y: number, margin: number = GEOFENCE_MARGIN_METRES): boolean {
  return x >= -margin && y >= -margin && x <= VENUE_BOUNDS.width + margin && y <= VENUE_BOUNDS.height + margin;
}

/** The coarse cell for a venue position (clamped to the grid), e.g. "c2-1". Null outside the geofence. */
export function cellOf(x: number, y: number): string | null {
  if (!insideVenue(x, y)) return null;
  const col = Math.min(CELL_COLS - 1, Math.max(0, Math.floor(x / CELL_METRES)));
  const row = Math.min(CELL_ROWS - 1, Math.max(0, Math.floor(y / CELL_METRES)));
  return `c${col}-${row}`;
}

export function parseCell(id: unknown): { col: number; row: number } | null {
  if (typeof id !== 'string') return null;
  const m = /^c(\d{1,2})-(\d{1,2})$/.exec(id);
  if (!m) return null;
  const col = Number(m[1]), row = Number(m[2]);
  return col < CELL_COLS && row < CELL_ROWS ? { col, row } : null;
}

/** Walking seconds between two venue positions at crowd pace, with a detour factor. */
export function walkSecondsBetween(a: readonly [number, number], b: readonly [number, number]): Seconds {
  return Math.round((Math.hypot(a[0] - b[0], a[1] - b[1]) * WALK_DETOUR) / WALK_SPEED_MPS);
}

export function polygonCentre(polygon: Array<[number, number]>): [number, number] {
  const xs = polygon.map((p) => p[0]), ys = polygon.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

// ---------------------------------------------------------------- types

export type PinSource = 'vendor' | 'organiser' | 'simulation';

export interface StallPin {
  lat: number;
  lng: number;
  /** Venue metres, from the event's anchor. */
  x: number;
  y: number;
  accuracyM: number | null;
  pinnedAt: IsoUtc;
  pinnedBy: PinSource;
}

export interface VenueMapStall {
  stallId: string;
  name: string;
  kind: 'queue' | 'activity';
  ticketPrefix: string;
  zoneId: string;
  /** Centre of the stall's area as drawn in event setup. */
  planned: [number, number];
  pin: StallPin | null;
  /** Distance between the drawn and pinned position, when pinned. */
  movedMetres: number | null;
}

/** Public: what a visitor's phone needs to work out walking times on the device. */
export interface VenueMap {
  eventId: string;
  eventName: string;
  geo: VenueGeoAnchor | null;
  bounds: { width: number; height: number };
  cellMetres: number;
  zones: Zone[];
  stalls: VenueMapStall[];
  returnBufferSeconds: Seconds;
  sampledAt: IsoUtc;
}

export interface HeatCell { cell: string; col: number; row: number; count: number }

/** Organiser: the map, the crowd heat (aggregated) and the queues. */
export interface LiveMap {
  map: VenueMap;
  heat: HeatCell[];
  /** Phones currently sharing a cell, in total (all cells). */
  sharing: number;
  /** Cells with people but below MIN_HEAT_COUNT, hidden. */
  hiddenCells: number;
  minCount: number;
  queues: Array<{ stallId: string; waiting: number; called: number }>;
  sampledAt: IsoUtc;
}

/** Vendor: pin my stall once, from inside it. */
export interface PinBody { lat: number; lng: number; accuracyM: number }
/** Organiser: place a stall (usually a warm place) on the map, in venue metres. */
export interface OrgPinBody { x: number; y: number }
/**
 * Visitor phone: the coarse cell it is in now. `shareId` is a random code the phone makes up each
 * time location is turned on. The server files the cell under that code, never under the account,
 * so the store never says who is where.
 */
export interface PresenceBody { shareId: string; cell: string; observedAt: IsoUtc }
export interface ClearPresenceBody { shareId: string }
/** "p_" + 22 to 64 URL-safe characters (at least 128 random bits). */
export const SHARE_ID_PATTERN = /^p_[A-Za-z0-9_-]{22,64}$/;
/** Location updates one account may send per minute (a normal phone sends at most 10). */
export const PRESENCE_MAX_PER_MINUTE = 12;
