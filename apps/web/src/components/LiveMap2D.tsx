/**
 * Organiser live map, 2D: the venue as pinned on the day, the drawn plan as dashed outlines,
 * crowd heat per 10 m square (aggregated, small counts hidden) and queue sizes at each stall.
 */
import { useRef } from 'react';
import type { LiveMap } from '@festiflow/contracts';
import { ZONE_EDGE, ZONE_FILL, liveLayout } from '../lib/liveLayout.ts';

export function LiveMap2D({ live, placing, onPlace }: { live: LiveMap; placing: string | null; onPlace: (x: number, y: number) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const { width: W, height: H } = live.map.bounds;
  const cell = live.map.cellMetres;
  const { zones, stalls } = liveLayout(live.map);
  const max = Math.max(1, ...live.heat.map((h) => h.count));
  const waiting = new Map(live.queues.map((q) => [q.stallId, q.waiting + q.called]));
  const Y = (y: number) => H - y;

  function click(e: React.MouseEvent<SVGSVGElement>) {
    if (!placing || !svg.current) return;
    const pt = svg.current.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.current.getScreenCTM()!.inverse());
    const x = Math.round(Math.min(W, Math.max(0, p.x)) * 10) / 10, y = Math.round(Math.min(H, Math.max(0, H - p.y)) * 10) / 10;
    onPlace(x, y);
  }

  return (
    <svg ref={svg} className={`live-map ${placing ? 'is-placing' : ''}`} viewBox={`-3 -3 ${W + 6} ${H + 6}`} onClick={click} role="img"
      aria-label={`Live venue map, ${W} by ${H} metres. ${live.heat.length} busy squares, ${stalls.filter((s) => s.pinned).length} of ${stalls.length} stalls pinned.`} data-testid="live-map-2d">
      <rect x={0} y={0} width={W} height={H} className="lm-ground" />
      {Array.from({ length: Math.floor(W / cell) + 1 }, (_, i) => <line key={`x${i}`} x1={i * cell} y1={0} x2={i * cell} y2={H} className="lm-grid" />)}
      {Array.from({ length: Math.floor(H / cell) + 1 }, (_, i) => <line key={`y${i}`} x1={0} y1={Y(i * cell)} x2={W} y2={Y(i * cell)} className="lm-grid" />)}
      {zones.filter((z) => z.moved).map((z) => (
        <polygon key={`plan-${z.zone.id}`} points={z.zone.polygon.map(([x, y]) => `${x},${Y(y)}`).join(' ')} className="lm-plan" />
      ))}
      {zones.map((z) => (
        <g key={z.zone.id}>
          <polygon points={z.polygon.map(([x, y]) => `${x},${Y(y)}`).join(' ')} fill={ZONE_FILL[z.zone.kind]} stroke={ZONE_EDGE[z.zone.kind]} fillOpacity={0.75} strokeWidth={0.25} />
          {z.zone.kind !== 'queue' && z.zone.kind !== 'activity' && (
            <text x={z.polygon.reduce((a, p) => a + p[0], 0) / z.polygon.length} y={Y(Math.max(...z.polygon.map((p) => p[1]))) + 2} className="lm-zone-label" textAnchor="middle">{z.zone.name}</text>
          )}
        </g>
      ))}
      {live.heat.map((h) => (
        <g key={h.cell} data-testid={`heat-${h.cell}`}>
          <rect x={h.col * cell} y={Y((h.row + 1) * cell)} width={cell} height={cell} fill="#ef4444" fillOpacity={0.18 + 0.42 * (h.count / max)} className="lm-heat" />
          <text x={h.col * cell + cell - 0.6} y={Y((h.row + 1) * cell) + 1.8} className="lm-heat-count" textAnchor="end">{h.count}</text>
        </g>
      ))}
      {stalls.map((s) => (
        <g key={s.stallId} data-testid={`map-stall-${s.stallId}`}>
          {s.pinned && (s.movedMetres ?? 0) > 3 && <line x1={s.planned[0]} y1={Y(s.planned[1])} x2={s.at[0]} y2={Y(s.at[1])} className="lm-moved" />}
          <circle cx={s.at[0]} cy={Y(s.at[1])} r={1.9} className={`lm-stall ${s.kind} ${s.pinned ? 'pinned' : 'unpinned'} ${placing === s.stallId ? 'placing' : ''}`} />
          <text x={s.at[0]} y={Y(s.at[1]) + 0.75} className="lm-prefix" textAnchor="middle">{s.kind === 'activity' ? '☕' : s.prefix}</text>
          <text x={s.at[0]} y={Y(s.at[1]) + 4.1} className="lm-stall-label" textAnchor="middle">{s.name}{s.pinned ? '' : ' (not pinned)'}</text>
          {s.kind === 'queue' && (waiting.get(s.stallId) ?? 0) > 0 && (
            <g><rect x={s.at[0] + 1.3} y={Y(s.at[1]) - 3.4} width={3.6} height={2.2} rx={1.1} className="lm-badge" /><text x={s.at[0] + 3.1} y={Y(s.at[1]) - 1.8} className="lm-badge-text" textAnchor="middle">{waiting.get(s.stallId)}</text></g>
          )}
        </g>
      ))}
    </svg>
  );
}
