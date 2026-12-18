import type { FestiEvent, Snapshot } from '@festiflow/contracts';
import { VENUE_BOUNDS } from '@festiflow/contracts';

const fill: Record<string, string> = {
  entrance: 'var(--zone-entrance)',
  path: 'var(--zone-path)',
  stage: 'var(--zone-stage)',
  queue: 'var(--zone-queue)',
  activity: 'var(--zone-activity)',
};

function centre(poly: Array<[number, number]>): [number, number] {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/**
 * Small 2D venue map. Optional live counts: queue lengths per stall and opt-in
 * zone counts. Always paired with a text list for keyboard and screen readers.
 */
export function VenueMap({ event, snapshot, highlight, title }: { event: FestiEvent; snapshot?: Snapshot | null; highlight?: string[]; title?: string }) {
  const H = VENUE_BOUNDS.height;
  const queueByZone = new Map(event.stalls.map((s) => [s.zoneId, snapshot?.queues.find((q) => q.stallId === s.id)]));
  const zoneCount = new Map(snapshot?.zones.map((z) => [z.zoneId, z.count]) ?? []);
  return (
    <figure className="venue">
      <svg viewBox={`-1 -1 ${VENUE_BOUNDS.width + 2} ${H + 2}`} role="img" aria-label={title ?? `Map of ${event.name}`}>
        {event.zones.map((z) => {
          const [cx, cy] = centre(z.polygon);
          const label = z.name.replace(' (indoors)', '');
          const width = Math.max(...z.polygon.map((p) => p[0])) - Math.min(...z.polygon.map((p) => p[0]));
          const fs = Math.min(1.6, (width * 0.9) / (label.length * 0.55));
          const q = queueByZone.get(z.id);
          const hl = highlight?.includes(z.id);
          return (
            <g key={z.id}>
              <polygon points={z.polygon.map(([x, y]) => `${x},${H - y}`).join(' ')} fill={fill[z.kind]} stroke={hl ? 'var(--accent)' : 'var(--zone-stroke)'} strokeWidth={hl ? 0.7 : 0.25} />
              <text x={cx} y={H - cy - (q ? 1.2 : 0)} textAnchor="middle" className="venue-label" fontSize={fs}>{label}</text>
              {z.sheltered && <text x={cx} y={H - cy + 2.4} textAnchor="middle" className="venue-sub">sheltered</text>}
              {q && <text x={cx} y={H - cy + 2.6} textAnchor="middle" className="venue-count">{q.waiting + q.called} in queue</text>}
            </g>
          );
        })}
      </svg>
      {snapshot && (
        <figcaption>
          <span className={`source-tag source-${snapshot.source}`}>{snapshot.source === 'live' ? 'LIVE' : `SYNTHETIC · seed ${snapshot.seed}`}</span>{' '}
          Queue counts from tickets. Zone counts: {snapshot.zones.some((z) => z.basis === 'synthetic') ? 'synthetic visitors' : 'opt-in phone observations only'} ({[...zoneCount.values()].reduce((a, b) => a + b, 0)} total).
        </figcaption>
      )}
    </figure>
  );
}
