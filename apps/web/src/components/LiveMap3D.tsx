/**
 * Organiser live map, 3D: an isometric view of the venue as pinned on the day. Areas are blocks,
 * crowd heat is a column per busy 10 m square (taller = more people), stalls are pins with
 * their queue size. Drawn with Canvas 2D (no WebGL needed). Rotate in 90° steps, zoom in and out.
 */
import { useEffect, useRef, useState } from 'react';
import type { LiveMap } from '@festiflow/contracts';
import { ZONE_EDGE, ZONE_FILL, liveLayout } from '../lib/liveLayout.ts';
import { Icon } from './ui/index.tsx';

const HEIGHT: Record<string, number> = { queue: 2.4, activity: 3, stage: 1.4, entrance: 0.4, path: 0.08 };
const COS = Math.cos(Math.PI / 6), SIN = Math.sin(Math.PI / 6);

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(n >> 16)}, ${c((n >> 8) & 255)}, ${c(n & 255)})`;
}

export function LiveMap3D({ live }: { live: LiveMap }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [turn, setTurn] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ w: 800, h: 520 });

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(320, e!.contentRect.width), h: Math.max(320, Math.min(640, e!.contentRect.width * 0.62)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr; c.height = size.h * dpr;
    c.style.width = `${size.w}px`; c.style.height = `${size.h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    const { width: W, height: H } = live.map.bounds;
    const cellM = live.map.cellMetres;
    // Venue (x, y-up) -> ground plane (u, v) with the far side (high y) at the back, rotated in 90° steps.
    const rot = (x: number, y: number): [number, number] => {
      let u = x - W / 2, v = (H - y) - H / 2;
      for (let i = 0; i < turn; i++) [u, v] = [-v, u];
      return [u, v];
    };
    const k = (Math.min(size.w / ((W + H) * COS), size.h / ((W + H) * SIN + 14)) * 0.92) * zoom;
    const ox = size.w / 2, oy = size.h / 2 + 6 * k * SIN;
    const P = (x: number, y: number, z = 0): [number, number] => {
      const [u, v] = rot(x, y);
      return [ox + (u - v) * COS * k, oy + (u + v) * SIN * k - z * k];
    };
    const depth = (x: number, y: number) => { const [u, v] = rot(x, y); return u + v; };
    const poly = (pts: Array<[number, number]>, fill: string, stroke?: string) => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
    };
    /** An axis-aligned box in venue metres. Draws the faces that face the viewer. */
    const box = (x0: number, y0: number, x1: number, y1: number, h: number, base: string, edge: string) => {
      const corners: Array<[number, number]> = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      // Side faces: each edge, drawn if it faces the viewer (its outward normal points to +u+v).
      for (let i = 0; i < 4; i++) {
        const a = corners[i]!, b = corners[(i + 1) % 4]!;
        const mid = depth((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), centre = depth((x0 + x1) / 2, (y0 + y1) / 2);
        if (mid <= centre) continue;
        const pa = P(a[0], a[1]), pb = P(b[0], b[1]), pc = P(b[0], b[1], h), pd = P(a[0], a[1], h);
        const [ua] = rot(a[0], a[1]), [ub] = rot(b[0], b[1]);
        poly([pa, pb, pc, pd], shade(base, Math.abs(ua - ub) > 0.01 ? 0.86 : 0.74), edge);
      }
      poly(corners.map(([x, y]) => P(x, y, h)), base, edge);
    };

    // Ground and the 10 m grid.
    poly([P(0, 0), P(W, 0), P(W, H), P(0, H)], '#f8fafc', '#cbd5e1');
    ctx.strokeStyle = 'rgba(148,163,184,0.45)'; ctx.lineWidth = 1;
    for (let x = cellM; x < W; x += cellM) { const a = P(x, 0), b = P(x, H); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); }
    for (let y = cellM; y < H; y += cellM) { const a = P(0, y), b = P(W, y); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); }

    const { zones, stalls } = liveLayout(live.map);
    // Drawn plan of moved areas: a dashed footprint on the ground.
    ctx.setLineDash([4, 4]);
    for (const z of zones.filter((zz) => zz.moved)) {
      const pts = z.zone.polygon.map(([x, y]) => P(x, y));
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath();
      ctx.strokeStyle = '#94a3b8'; ctx.stroke();
    }
    ctx.setLineDash([]);

    type Item = { d: number; draw: () => void };
    const items: Item[] = [];
    for (const z of zones) {
      const xs = z.polygon.map((p) => p[0]), ys = z.polygon.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const h = HEIGHT[z.zone.kind] ?? 0.5;
      const draw = () => box(x0, y0, x1, y1, h, ZONE_FILL[z.zone.kind] ?? '#e2e8f0', shade(ZONE_EDGE[z.zone.kind] ?? '#94a3b8', 1));
      // Flat areas (walkways, entrance) are ground: drawn first, never over anything standing on them.
      if (h < 0.5) draw();
      else items.push({ d: depth((x0 + x1) / 2, (y0 + y1) / 2), draw });
    }
    const max = Math.max(1, ...live.heat.map((h) => h.count));
    for (const h of live.heat) {
      const x0 = h.col * cellM + 2.5, y0 = h.row * cellM + 2.5, x1 = x0 + cellM - 5, y1 = y0 + cellM - 5;
      const tall = 2 + 10 * (h.count / max);
      const red = h.count / max > 0.66 ? '#ef4444' : h.count / max > 0.33 ? '#f97316' : '#fbbf24';
      items.push({ d: 1000 + depth((x0 + x1) / 2, (y0 + y1) / 2), draw: () => {
        ctx.globalAlpha = 0.85; box(x0, y0, x1, y1, tall, red, 'rgba(0,0,0,0.15)'); ctx.globalAlpha = 1;
        const [tx, ty] = P((x0 + x1) / 2, (y0 + y1) / 2, tall);
        ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#7f1d1d'; ctx.fillText(String(h.count), tx, ty - 4);
      } });
    }
    const waiting = new Map(live.queues.map((q) => [q.stallId, q.waiting + q.called]));
    for (const s of stalls) {
      items.push({ d: 2000 + depth(s.at[0], s.at[1]), draw: () => {
        const top = (HEIGHT[s.kind] ?? 2) + 5;
        const [bx, by] = P(s.at[0], s.at[1], HEIGHT[s.kind] ?? 2), [tx, ty] = P(s.at[0], s.at[1], top);
        ctx.strokeStyle = s.pinned ? '#4338ca' : '#94a3b8'; ctx.lineWidth = 2; ctx.setLineDash(s.pinned ? [] : [3, 3]);
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(tx, ty, 11, 0, Math.PI * 2); ctx.fillStyle = s.pinned ? (s.kind === 'activity' ? '#16a34a' : '#4f46e5') : '#ffffff'; ctx.fill();
        ctx.strokeStyle = s.pinned ? '#ffffff' : '#94a3b8'; ctx.lineWidth = 2; ctx.stroke();
        ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = s.pinned ? '#ffffff' : '#475569'; ctx.fillText(s.kind === 'activity' ? '☕' : s.prefix, tx, ty + 0.5);
        ctx.textBaseline = 'alphabetic'; ctx.font = '600 12px system-ui, sans-serif';
        const label = `${s.name}${s.kind === 'queue' && waiting.get(s.stallId) ? ` · ${waiting.get(s.stallId)} in line` : ''}`;
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.strokeText(label, tx, ty - 17);
        ctx.fillStyle = '#0f172a'; ctx.fillText(label, tx, ty - 17);
      } });
    }
    // Layers: blocks, then heat columns, then pins (each far to near), so nothing important is hidden.
    items.sort((a, b) => a.d - b.d).forEach((i) => i.draw());
  }, [live, turn, zoom, size]);

  return (
    <div className="live-3d" ref={wrap}>
      <canvas ref={canvas} role="img" aria-label={`3D view of the venue: ${live.heat.length} busy squares shown as columns, stalls shown as pins.`} data-testid="live-map-3d" />
      <div className="live-3d-tools">
        <button className="sm" onClick={() => setTurn((t) => (t + 1) % 4)} aria-label="Rotate the view"><Icon name="refresh" size={16} /> Rotate</button>
        <button className="sm" onClick={() => setZoom((z) => Math.min(2.5, z * 1.25))} aria-label="Zoom in"><Icon name="plus" size={16} /></button>
        <button className="sm" onClick={() => setZoom((z) => Math.max(0.6, z / 1.25))} aria-label="Zoom out"><Icon name="minus" size={16} /></button>
      </div>
    </div>
  );
}
