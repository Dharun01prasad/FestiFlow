/**
 * The venue as it is on the day: each area that holds pinned stalls is moved so its centre sits
 * on its stalls' pins. Unpinned stalls stay where they were drawn. Only the entrance and stall areas
 * are shown: walkways and stages from older events are left out.
 */
import { polygonCentre } from '@festiflow/contracts';
import type { VenueMap, Zone } from '@festiflow/contracts';

export interface LiveZone { zone: Zone; polygon: Array<[number, number]>; moved: boolean }
export interface LiveStall { stallId: string; name: string; kind: 'queue' | 'activity'; prefix: string; at: [number, number]; planned: [number, number]; pinned: boolean; movedMetres: number | null }

const SHOWN = new Set(['entrance', 'queue', 'activity']);

export function liveLayout(map: VenueMap): { zones: LiveZone[]; stalls: LiveStall[] } {
  const zones = map.zones.filter((z) => SHOWN.has(z.kind)).map((zone) => {
    const pins = map.stalls.filter((s) => s.zoneId === zone.id && s.pin).map((s) => [s.pin!.x, s.pin!.y] as const);
    if (!pins.length) return { zone, polygon: zone.polygon, moved: false };
    const c = polygonCentre(zone.polygon);
    const target = [pins.reduce((a, p) => a + p[0], 0) / pins.length, pins.reduce((a, p) => a + p[1], 0) / pins.length];
    const dx = target[0]! - c[0], dy = target[1]! - c[1];
    return { zone, polygon: zone.polygon.map(([x, y]) => [x + dx, y + dy] as [number, number]), moved: Math.hypot(dx, dy) > 1 };
  });
  const stalls = map.stalls.map((s) => ({
    stallId: s.stallId, name: s.name, kind: s.kind, prefix: s.ticketPrefix,
    at: (s.pin ? [s.pin.x, s.pin.y] : s.planned) as [number, number], planned: s.planned, pinned: Boolean(s.pin), movedMetres: s.movedMetres,
  }));
  return { zones, stalls };
}

export const ZONE_FILL: Record<string, string> = { entrance: '#e2e8f0', path: '#f1f5f9', stage: '#ede9fe', queue: '#ffedd5', activity: '#dcfce7' };
export const ZONE_EDGE: Record<string, string> = { entrance: '#94a3b8', path: '#cbd5e1', stage: '#8b5cf6', queue: '#f97316', activity: '#16a34a' };
