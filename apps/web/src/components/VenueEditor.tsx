/**
 * Drag-and-drop venue layout on the 60 x 40 m grid. Areas are rectangles: drag to move,
 * drag the corner handle to resize, or select one and use the arrow keys (Shift + arrows
 * resizes). Every change is also editable as numbers in the panel beside the map.
 */
import { useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { VENUE_BOUNDS } from '@festiflow/contracts';
import { clampArea } from '../lib/eventSetup.ts';
import type { AreaForm, StallForm } from '../lib/eventSetup.ts';

const W = VENUE_BOUNDS.width;
const H = VENUE_BOUNDS.height;
const PAD = 1.5;

const FILL: Record<string, string> = {
  entrance: 'var(--zone-entrance)',
  path: 'var(--zone-path)',
  stage: 'var(--zone-stage)',
  queue: 'var(--zone-queue)',
  activity: 'var(--zone-activity)',
};

type Drag = { id: string; mode: 'move' | 'resize'; startX: number; startY: number; orig: AreaForm };

export function VenueEditor({ areas, stalls, selected, onSelect, onChange }: {
  areas: AreaForm[];
  stalls: StallForm[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (area: AreaForm) => void;
}) {
  const svg = useRef<SVGSVGElement | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  /** Pointer position in venue metres (y grows upwards). */
  function toVenue(e: { clientX: number; clientY: number }): [number, number] {
    const el = svg.current!;
    const r = el.getBoundingClientRect();
    const sx = (W + PAD * 2) / r.width;
    const sy = (H + PAD * 2) / r.height;
    return [(e.clientX - r.left) * sx - PAD, H - ((e.clientY - r.top) * sy - PAD)];
  }

  function start(e: ReactPointerEvent, a: AreaForm, mode: Drag['mode']) {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const [x, y] = toVenue(e);
    onSelect(a.id);
    setDrag({ id: a.id, mode, startX: x, startY: y, orig: a });
  }

  function move(e: ReactPointerEvent) {
    if (!drag) return;
    const [x, y] = toVenue(e);
    const dx = x - drag.startX, dy = y - drag.startY;
    const o = drag.orig;
    if (drag.mode === 'move') onChange(clampArea({ ...o, x: o.x + dx, y: o.y + dy }));
    // The handle sits on the top-right corner: width grows right, height grows up.
    else onChange(clampArea({ ...o, w: Math.min(W - o.x, o.w + dx), h: Math.min(H - o.y, o.h + dy) }));
  }

  function onKey(e: ReactKeyboardEvent, a: AreaForm) {
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    onChange(clampArea(e.shiftKey ? { ...a, w: a.w + d[0], h: a.h + d[1] } : { ...a, x: a.x + d[0], y: a.y + d[1] }));
  }

  const grid: number[] = [];
  for (let i = 0; i <= W; i += 5) grid.push(i);
  const gridY: number[] = [];
  for (let i = 0; i <= H; i += 5) gridY.push(i);

  return (
    <div className="venue-editor">
      <svg
        ref={svg}
        viewBox={`${-PAD} ${-PAD} ${W + PAD * 2} ${H + PAD * 2}`}
        onPointerMove={move}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onPointerDown={() => onSelect(null)}
        role="group"
        aria-label={`Venue layout, ${W} by ${H} metres. Select an area, then use the arrow keys to move it or Shift and arrows to resize it.`}
        data-testid="venue-editor"
      >
        <rect x={0} y={0} width={W} height={H} className="ve-ground" />
        {grid.map((x) => <line key={`gx${x}`} x1={x} y1={0} x2={x} y2={H} className={x % 10 === 0 ? 've-grid ve-grid-major' : 've-grid'} />)}
        {gridY.map((y) => <line key={`gy${y}`} x1={0} y1={H - y} x2={W} y2={H - y} className={y % 10 === 0 ? 've-grid ve-grid-major' : 've-grid'} />)}
        {areas.map((a) => {
          const here = stalls.filter((s) => s.zoneId === a.id);
          const sel = a.id === selected;
          const top = H - (a.y + a.h);
          const label = a.name || 'Unnamed area';
          const fs = Math.max(0.9, Math.min(1.5, (a.w * 0.9) / Math.max(4, label.length * 0.6)));
          return (
            <g
              key={a.id}
              className={`ve-area${sel ? ' ve-selected' : ''}`}
              tabIndex={0}
              role="button"
              aria-pressed={sel}
              aria-label={`${label}, ${a.kind}${a.sheltered ? ', sheltered' : ''}, ${a.w} by ${a.h} metres at ${a.x}, ${a.y}${here.length ? `. Stalls: ${here.map((s) => s.name).join(', ')}` : ''}`}
              onFocus={() => onSelect(a.id)}
              onKeyDown={(e) => onKey(e, a)}
              data-testid={`area-${a.name}`}
            >
              <rect x={a.x} y={top} width={a.w} height={a.h} fill={FILL[a.kind]} className="ve-rect" onPointerDown={(e) => start(e, a, 'move')} rx={0.4} />
              <text x={a.x + a.w / 2} y={top + a.h / 2 - (here.length ? 0.6 : 0)} textAnchor="middle" dominantBaseline="middle" fontSize={fs} className="ve-label">{label}</text>
              {here.length > 0 && (
                <text x={a.x + a.w / 2} y={top + a.h / 2 + 1.3} textAnchor="middle" dominantBaseline="middle" fontSize={Math.min(1.1, fs * 0.8)} className="ve-sub">
                  {here.map((s) => s.ticketPrefix || '?').join(' · ')}
                </text>
              )}
              {a.sheltered && <text x={a.x + 0.6} y={top + 1.4} fontSize={1} className="ve-sub">❄ sheltered</text>}
              {sel && <rect x={a.x + a.w - 1} y={top - 0.2} width={1.2} height={1.2} className="ve-handle" onPointerDown={(e) => start(e, a, 'resize')} aria-hidden="true" />}
            </g>
          );
        })}
        <text x={0} y={H + 1.2} fontSize={1} className="ve-axis">0 m</text>
        <text x={W} y={H + 1.2} fontSize={1} textAnchor="end" className="ve-axis">{W} m</text>
        <text x={-0.4} y={0.8} fontSize={1} textAnchor="end" className="ve-axis">{H}</text>
      </svg>
      <p className="fine">Each grid square is 5 m. The bottom-left corner is the venue origin (0, 0); it is the point the location anchor refers to.</p>
    </div>
  );
}
