import type { FestiEvent } from '@festiflow/contracts';

/** Convert a venue polygon (metres) to an SVG points string, flipping y so north is up. */
export function polygonPoints(poly: Array<[number, number]>, height: number): string {
  return poly.map(([x, y]) => `${x},${height - y}`).join(' ');
}

export function queueStalls(event: FestiEvent) {
  return event.stalls.filter((s) => s.kind === 'queue');
}
