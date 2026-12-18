/**
 * Canvas 2D drawing for the venue scene. Used for the fast 2D view, and as the
 * label/marker overlay on top of the WebGL isometric view.
 */
import type { FestiEvent, Zone } from '@festiflow/contracts';
import { isoLift, toScreen, transformFor } from '../../lib/camera.ts';
import type { Camera, Projection, Transform, Viewport } from '../../lib/camera.ts';

export type SceneMode = 'synthetic' | 'live';

export interface SceneInput {
  event: FestiEvent;
  projection: Projection;
  camera: Camera;
  viewport: Viewport;
  mode: SceneMode;
  /** Synthetic only: agentCount * 2 positions (venue metres). Live mode never has individual positions. */
  positions: Float32Array | null;
  /** Synthetic only: activity index per agent at the nearest tick. */
  activities: Uint8Array | null;
  agentCount: number;
  queues: Map<string, number>;
  zones: Map<string, number>;
  /** Text burned into the scene so a screenshot can never be mistaken for the other mode. */
  watermark: string;
  highlightStallId: string | null;
}

export const ACTIVITY_COLOURS = ['#6B7A8F', '#2F6DB5', '#C0392B', '#1F7A4D', '#B36B00', '#98A3AF'];
const ZONE_FILL: Record<string, string> = { entrance: '#E3E8EF', path: '#EEF2F6', stage: '#E8E1F2', queue: '#FBE7D3', activity: '#DDEEDF' };
const BLOCK_HEIGHT: Record<string, number> = { queue: 2.6, activity: 3.2, stage: 1.2, entrance: 0, path: 0 };

export function zoneCentre(z: Zone): [number, number] {
  const xs = z.polygon.map((p) => p[0]);
  const ys = z.polygon.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function liveFill(count: number, max: number): string {
  if (count <= 0 || max <= 0) return '#F4F7FA';
  const a = 0.18 + 0.6 * Math.min(1, count / max);
  return `rgba(47, 109, 181, ${a.toFixed(3)})`;
}

function path(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}

/** Ground, zones and (synthetic) agents. Skipped when WebGL draws the base. */
export function drawBase(ctx: CanvasRenderingContext2D, s: SceneInput): Transform {
  const t = transformFor(s.projection, s.viewport, s.camera);
  ctx.fillStyle = s.mode === 'synthetic' ? '#F7F5FB' : '#F5F9F7';
  ctx.fillRect(0, 0, s.viewport.width, s.viewport.height);
  const maxZone = Math.max(1, ...s.zones.values());
  // Painter's order for iso: far (high x+y... drawn first) by centre depth.
  const zones = [...s.event.zones].sort((a, b) => depth(s.projection, b) - depth(s.projection, a));
  for (const z of zones) {
    const fill = s.mode === 'live' ? liveFill(s.zones.get(z.id) ?? 0, maxZone) : ZONE_FILL[z.kind] ?? '#EEE';
    const ground = z.polygon.map(([x, y]) => toScreen(s.projection, t, x, y));
    path(ctx, ground);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = '#9AA9B8';
    ctx.lineWidth = 1;
    ctx.stroke();
    const h = s.projection === 'iso' ? BLOCK_HEIGHT[z.kind] ?? 0 : 0;
    if (h > 0) drawBlock(ctx, s, t, z, h, fill);
  }
  if (s.mode === 'synthetic' && s.positions && s.activities) {
    const r = Math.max(1.2, Math.min(3.2, t.k * 0.28));
    for (let c = 0; c < ACTIVITY_COLOURS.length; c++) {
      ctx.fillStyle = ACTIVITY_COLOURS[c]!;
      ctx.beginPath();
      for (let i = 0; i < s.agentCount; i++) {
        if (s.activities[i] !== c) continue;
        const [sx, sy] = toScreen(s.projection, t, s.positions[i * 2]!, s.positions[i * 2 + 1]!);
        ctx.moveTo(sx + r, sy);
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
  return t;
}

function depth(p: Projection, z: Zone): number {
  const [x, y] = zoneCentre(z);
  return p === 'iso' ? x + y : 0;
}

/** Simple extruded stall block for the isometric view (front faces only). */
function drawBlock(ctx: CanvasRenderingContext2D, s: SceneInput, t: Transform, z: Zone, h: number, fill: string) {
  const lift = isoLift(h);
  const n = z.polygon.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = z.polygon[i]!;
    const [bx, by] = z.polygon[(i + 1) % n]!;
    // Front-facing edges in this iso view face the viewer (south and west sides).
    const facing = (by === ay && ay === Math.min(...z.polygon.map((p) => p[1]))) || (bx === ax && ax === Math.min(...z.polygon.map((p) => p[0])));
    if (!facing) continue;
    const quad: Array<[number, number]> = [toScreen(s.projection, t, ax, ay), toScreen(s.projection, t, bx, by), toScreen(s.projection, t, bx, by, lift), toScreen(s.projection, t, ax, ay, lift)];
    path(ctx, quad);
    ctx.fillStyle = shade(fill, by === ay ? 0.86 : 0.78);
    ctx.fill();
    ctx.strokeStyle = '#8796A6';
    ctx.stroke();
  }
  path(ctx, z.polygon.map(([x, y]) => toScreen(s.projection, t, x, y, lift)));
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = '#8796A6';
  ctx.stroke();
}

function shade(colour: string, f: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour);
  if (!m) return colour;
  const c = [m[1], m[2], m[3]].map((h) => Math.round(parseInt(h!, 16) * f));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/** Labels, queue markers and the mode watermark. Always drawn with Canvas 2D. */
export function drawOverlay(ctx: CanvasRenderingContext2D, s: SceneInput, clear: boolean): void {
  const t = transformFor(s.projection, s.viewport, s.camera);
  if (clear) ctx.clearRect(0, 0, s.viewport.width, s.viewport.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const z of s.event.zones) {
    const [cx, cy] = zoneCentre(z);
    const lift = s.projection === 'iso' ? isoLift(BLOCK_HEIGHT[z.kind] ?? 0) : 0;
    // 2D: label along the zone's top edge so visitors and markers never cover it.
    const topY = Math.max(...z.polygon.map((p) => p[1]));
    const [sx, sy0] = toScreen(s.projection, t, cx, s.projection === '2d' ? topY : cy, lift);
    const sy = s.projection === '2d' ? sy0 + 12 : sy0;
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillStyle = '#14212E';
    ctx.fillText(z.name.replace(' (indoors)', ''), sx, sy);
    if (s.mode === 'live') {
      const n = s.zones.get(z.id) ?? 0;
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillStyle = '#334455';
      ctx.fillText(`${n} opted-in`, sx, sy + 14);
    }
  }
  // Queue markers: a pin above each queue stall with its waiting count.
  for (const stall of s.event.stalls) {
    if (stall.kind !== 'queue') continue;
    const z = s.event.zones.find((zz) => zz.id === stall.zoneId);
    if (!z) continue;
    const [cx, cy] = zoneCentre(z);
    const lift = s.projection === 'iso' ? isoLift((BLOCK_HEIGHT[z.kind] ?? 0) + 2.2) : 0;
    // 2D: the pin sits just outside the stall's top edge, pointing at it.
    const topY = Math.max(...z.polygon.map((p) => p[1]));
    const [sx, sy0] = toScreen(s.projection, t, cx, s.projection === '2d' ? topY : cy, lift);
    const sy = s.projection === '2d' ? sy0 - 22 : sy0;
    const n = s.queues.get(stall.id) ?? 0;
    const label = `${n} waiting`;
    ctx.font = '700 13px system-ui, sans-serif';
    const w = ctx.measureText(label).width + 16;
    const hl = s.highlightStallId === stall.id;
    ctx.fillStyle = hl ? '#B3261E' : '#0F2A43';
    roundRect(ctx, sx - w / 2, sy - 12, w, 24, 12);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx - 6, sy + 11);
    ctx.lineTo(sx + 6, sy + 11);
    ctx.lineTo(sx, sy + 18);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(label, sx, sy);
  }
  // Mode watermark: top-left band, impossible to crop out without losing the scene's corner.
  const synthetic = s.mode === 'synthetic';
  ctx.font = '800 13px system-ui, sans-serif';
  const wm = s.watermark;
  const w = ctx.measureText(wm).width + 20;
  ctx.fillStyle = synthetic ? '#5B2A86' : '#1F6F4A';
  ctx.textAlign = 'left';
  roundRect(ctx, 10, 10, w, 26, 6);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(wm, 20, 23);
  if (synthetic) {
    ctx.save();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = '#5B2A86';
    ctx.font = '900 48px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.translate(s.viewport.width / 2, s.viewport.height / 2);
    ctx.rotate(-0.35);
    ctx.fillText('SYNTHETIC', 0, 0);
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
