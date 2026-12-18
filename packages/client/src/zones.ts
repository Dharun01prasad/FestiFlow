/**
 * On-device coarse zone location. Coordinates never leave this function:
 * the caller sends only the resulting zone id. Readings that are inaccurate,
 * stale or outside the venue return null and must be dropped.
 */
import { MAX_OBSERVATION_ACCURACY_METRES, OBSERVATION_TTL_SECONDS } from '@festiflow/contracts';
import type { FestiEvent, VenueGeoAnchor } from '@festiflow/contracts';

export interface LocationReading {
  latitude: number;
  longitude: number;
  /** Horizontal accuracy radius in metres; null when unknown (treated as inaccurate). */
  accuracy: number | null;
  /** Epoch ms when the reading was taken. */
  timestamp: number;
}

export type ZoneResult =
  | { zoneId: string }
  | { zoneId: null; reason: 'inaccurate' | 'stale' | 'outside' | 'boundary' | 'no-anchor' };

const EARTH_R = 6_371_000;

/** Project lat/lng to venue metres relative to the anchor (equirectangular; fine at venue scale). */
export function toVenueMetres(anchor: VenueGeoAnchor, lat: number, lng: number): [number, number] {
  const rad = Math.PI / 180;
  const east = (lng - anchor.originLng) * rad * EARTH_R * Math.cos(anchor.originLat * rad);
  const north = (lat - anchor.originLat) * rad * EARTH_R;
  const t = anchor.rotationDeg * rad;
  return [east * Math.cos(t) - north * Math.sin(t), east * Math.sin(t) + north * Math.cos(t)];
}

function inPolygon(x: number, y: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Shortest distance from (x, y) to the polygon outline. */
function edgeDistance(x: number, y: number, poly: Array<[number, number]>): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j]!;
    const [bx, by] = poly[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

/** Margin absorbing floating-point residue from projection: a disk this close to an edge is ambiguous. */
const EDGE_EPSILON_M = 1e-6;

/**
 * The accuracy disk (centre, radius = reported accuracy) must lie strictly inside exactly one
 * specific zone, or inside the walkway while touching no specific zone. Anything that touches
 * a boundary is ambiguous and dropped, so a reading is never counted in the wrong zone.
 */
export function locateZone(event: FestiEvent, r: LocationReading, nowMs: number): ZoneResult {
  if (!event.geo) return { zoneId: null, reason: 'no-anchor' };
  if (r.accuracy === null || !(r.accuracy >= 0 && r.accuracy <= MAX_OBSERVATION_ACCURACY_METRES)) return { zoneId: null, reason: 'inaccurate' };
  if (nowMs - r.timestamp > OBSERVATION_TTL_SECONDS * 1000 || r.timestamp - nowMs > 5000) return { zoneId: null, reason: 'stale' };
  const [x, y] = toVenueMetres(event.geo, r.latitude, r.longitude);
  const radius = r.accuracy;
  const hits = event.zones.map((z) => {
    const inside = inPolygon(x, y, z.polygon);
    const d = edgeDistance(x, y, z.polygon);
    return { z, contains: inside && d > radius + EDGE_EPSILON_M, touches: inside || d <= radius + EDGE_EPSILON_M };
  }).filter((h) => h.touches);
  if (hits.length === 0) return { zoneId: null, reason: 'outside' };
  const specific = hits.filter((h) => h.z.kind !== 'path');
  const pool = specific.length > 0 ? specific : hits;
  if (pool.length === 1 && pool[0]!.contains) return { zoneId: pool[0]!.z.id };
  return { zoneId: null, reason: 'boundary' };
}
