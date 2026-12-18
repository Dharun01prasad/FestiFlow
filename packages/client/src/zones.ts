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
  | { zoneId: null; reason: 'inaccurate' | 'stale' | 'outside' | 'no-anchor' };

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

export function locateZone(event: FestiEvent, r: LocationReading, nowMs: number): ZoneResult {
  if (!event.geo) return { zoneId: null, reason: 'no-anchor' };
  if (r.accuracy === null || !(r.accuracy <= MAX_OBSERVATION_ACCURACY_METRES)) return { zoneId: null, reason: 'inaccurate' };
  if (nowMs - r.timestamp > OBSERVATION_TTL_SECONDS * 1000 || r.timestamp - nowMs > 5000) return { zoneId: null, reason: 'stale' };
  const [x, y] = toVenueMetres(event.geo, r.latitude, r.longitude);
  // Specific zones before the walkway.
  const ordered = [...event.zones.filter((z) => z.kind !== 'path'), ...event.zones.filter((z) => z.kind === 'path')];
  const zone = ordered.find((z) => inPolygon(x, y, z.polygon));
  return zone ? { zoneId: zone.id } : { zoneId: null, reason: 'outside' };
}
