import { MAX_OBSERVATION_ACCURACY_METRES, OBSERVATION_TTL_SECONDS, isIsoUtc, secondsBetween } from '@festiflow/contracts';
import type { FestiEvent, Observation, Zone } from '@festiflow/contracts';

export interface LocalReading {
  x: number;
  y: number;
  accuracyMetres: number;
  observedAt: string;
}

export function fresh(stamp: string, now: string): boolean {
  if (!isIsoUtc(stamp) || !isIsoUtc(now)) return false;
  const age = secondsBetween(stamp, now);
  return age >= 0 && age < OBSERVATION_TTL_SECONDS;
}

/** Even-odd containment plus distance to every finite segment, including its endpoints. */
function classify({ polygon }: Zone, { x, y, accuracyMetres }: LocalReading) {
  if (polygon.length < 3) return 'uncertain';
  let inside = false;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i]!;
    const [bx, by] = polygon[(i + 1) % polygon.length]!;
    if (![ax, ay, bx, by].every(Number.isFinite)) return 'uncertain';
    const dx = bx - ax, dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared ? ((x - ax) * dx + (y - ay) * dy) / lengthSquared : 0;
    const t = Math.max(0, Math.min(1, fraction));
    // Projection can leave a tiny residual even on a straight edge (e.g. 3.5 / 55 * 55).
    const tolerance = 8 * Number.EPSILON * Math.max(1, Math.abs(x), Math.abs(y), Math.abs(dx), Math.abs(dy));
    if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= accuracyMetres + tolerance) return 'uncertain';
    if ((ay > y) !== (by > y) && x < ax + dx * (y - ay) / dy) inside = !inside;
  }
  return inside ? 'inside' : 'outside';
}

/** Caller provides a foreground, opted-in reading in venue metres. No coordinates escape. */
export function zoneForReading(event: FestiEvent, reading: LocalReading | null, now: string): string | null {
  if (!reading || !fresh(reading.observedAt, now)) return null;
  const { x, y, accuracyMetres } = reading;
  if (![x, y, accuracyMetres].every(Number.isFinite) ||
      accuracyMetres < 0 || accuracyMetres > MAX_OBSERVATION_ACCURACY_METRES) return null;
  let match: string | null = null;
  for (const zone of event.zones) {
    const result = classify(zone, reading);
    if (result === 'uncertain') return null;
    if (result === 'inside') {
      if (match !== null) return null;
      match = zone.id;
    }
  }
  return match;
}

/** Only consider observations for one guest, never aggregate crowd counts. */
export function currentZone(event: FestiEvent, observations: readonly Observation[], now: string): string | null {
  let zoneId: string | null = null;
  for (const o of observations) {
    if (o.eventId !== event.id || !fresh(o.observedAt, now)) continue;
    if (!event.zones.some(z => z.id === o.zoneId) || (zoneId !== null && zoneId !== o.zoneId)) return null;
    zoneId = o.zoneId;
  }
  return zoneId;
}
