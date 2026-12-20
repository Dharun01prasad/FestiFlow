/**
 * The visitor's own map of the event: the entrance, the stalls they hold passes at (with their
 * ticket number), warm places to wait, and their own position if they turned location on.
 * Other stalls and other people are never shown. Drawn on the phone from the public event map,
 * so it sends nothing anywhere.
 */
import type { PassView, VenueMap } from '@festiflow/contracts';
import type { Fix } from '../lib/location.ts';
import { walkFrom } from '../lib/location.ts';
import { ZONE_EDGE, ZONE_FILL, liveLayout } from '../lib/liveLayout.ts';
import { formatWait } from '../lib/serverTime.ts';

export function VisitorMap({ map, passes, fix }: { map: VenueMap; passes: PassView[]; fix: Fix | null }) {
  const { width: W, height: H } = map.bounds;
  const Y = (y: number) => H - y;
  const mine = new Map(passes.filter((p) => p.eventId === map.eventId).map((p) => [p.pass.ticket.stallId, p] as const));
  const { zones, stalls } = liveLayout(map);
  const shownStalls = stalls.filter((s) => mine.has(s.stallId) || s.kind === 'activity');
  const zoneIds = new Set(map.stalls.filter((s) => mine.has(s.stallId) || s.kind === 'activity').map((s) => s.zoneId));
  const shownZones = zones.filter((z) => z.zone.kind === 'entrance' || zoneIds.has(z.zone.id));
  const me = fix && fix.x >= -15 && fix.x <= W + 15 && fix.y >= -15 && fix.y <= H + 15 ? fix : null;
  const clampX = (x: number) => Math.min(W + 2, Math.max(-2, x));
  const clampY = (y: number) => Math.min(H + 2, Math.max(-2, y));

  return (
    <section className="card visitor-map" aria-labelledby="h-visitor-map" data-testid="visitor-map">
      <div className="card-head"><h2 id="h-visitor-map">Your map</h2><span className="muted small">{map.eventName}</span></div>
      <svg viewBox={`-4 -4 ${W + 8} ${H + 8}`} role="img"
        aria-label={`Map of ${map.eventName}: the entrance${shownStalls.length ? `, ${shownStalls.map((s) => s.name).join(', ')}` : ''}${me ? ', and you' : ''}.`}>
        <rect x={0} y={0} width={W} height={H} className="lm-ground" />
        {shownZones.map((z) => (
          <g key={z.zone.id}>
            <polygon points={z.polygon.map(([x, y]) => `${x},${Y(y)}`).join(' ')} fill={ZONE_FILL[z.zone.kind]} stroke={ZONE_EDGE[z.zone.kind]} fillOpacity={0.75} strokeWidth={0.25} />
            {z.zone.kind === 'entrance' && (
              <text x={z.polygon.reduce((a, p) => a + p[0], 0) / z.polygon.length} y={Y(Math.max(...z.polygon.map((p) => p[1]))) - 1} className="vm-label" textAnchor="middle">Entrance</text>
            )}
          </g>
        ))}
        {me && shownStalls.filter((s) => mine.has(s.stallId)).map((s) => (
          <line key={`walk-${s.stallId}`} x1={clampX(me.x)} y1={Y(clampY(me.y))} x2={s.at[0]} y2={Y(s.at[1])} className="vm-walk" />
        ))}
        {shownStalls.map((s) => {
          const p = mine.get(s.stallId);
          const walk = me && p ? walkFrom(me, map, s.stallId) : null;
          const called = p?.pass.ticket.status === 'called';
          return (
            <g key={s.stallId} data-testid={`vmap-stall-${s.stallId}`}>
              <circle cx={s.at[0]} cy={Y(s.at[1])} r={p ? 2.6 : 1.7} className={`vm-stall ${s.kind} ${called ? 'called' : ''}`} />
              <text x={s.at[0]} y={Y(s.at[1]) + 0.9} className={p ? 'vm-number' : 'lm-prefix'} textAnchor="middle">{p ? p.pass.ticket.number : '☕'}</text>
              <text x={Math.min(W - 6, Math.max(6, s.at[0]))} y={Y(s.at[1]) + (p ? 6 : 4.8)} className="vm-label" textAnchor="middle">
                {s.name}{walk ? ` · ${walk.nearby ? 'here' : `${formatWait(walk.seconds)} walk`}` : ''}
              </text>
            </g>
          );
        })}
        {me && (
          <g data-testid="vmap-me">
            <circle cx={clampX(me.x)} cy={Y(clampY(me.y))} r={Math.min(12, Math.max(2.2, me.accuracy / 2))} className="vm-accuracy" />
            <circle cx={clampX(me.x)} cy={Y(clampY(me.y))} r={1.4} className="vm-me" />
          </g>
        )}
      </svg>
      <p className="fine">
        Shows only your stalls{shownStalls.some((s) => s.kind === 'activity') ? ' and warm places to wait' : ''}.
        {me ? ' The blue dot is you; it stays on your phone.' : ' Turn on location to see where you are and how far each stall is.'}
        {stalls.some((s) => mine.has(s.stallId) && !s.pinned) ? ' A stall without a pin is shown where the organiser drew it.' : ''}
      </p>
    </section>
  );
}
