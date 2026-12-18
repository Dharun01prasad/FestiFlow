/**
 * Venue projection and camera. Venue metres (x east, y north) map to a plane
 * (u right, v down), either top-down ("2d") or isometric ("iso"); the camera
 * fits the venue to the canvas, then applies zoom and pan.
 */
import { VENUE_BOUNDS } from '@festiflow/contracts';

export type Projection = '2d' | 'iso';

const ISO_U = Math.SQRT1_2;
const ISO_V = Math.SQRT1_2 * 0.5;

export function project(p: Projection, x: number, y: number): [number, number] {
  if (p === '2d') return [x, VENUE_BOUNDS.height - y];
  return [(x - y) * ISO_U, -(x + y) * ISO_V];
}

/** Vertical lift on screen-plane units for an isometric height in metres. */
export const isoLift = (metres: number) => metres * 0.8;

export interface Camera { zoom: number; panU: number; panV: number }
export const DEFAULT_CAMERA: Camera = { zoom: 1, panU: 0, panV: 0 };
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;

export interface Viewport { width: number; height: number }

export function planeBounds(p: Projection) {
  const corners = [[0, 0], [VENUE_BOUNDS.width, 0], [0, VENUE_BOUNDS.height], [VENUE_BOUNDS.width, VENUE_BOUNDS.height]].map(([x, y]) => project(p, x!, y!));
  const us = corners.map((c) => c[0]);
  const vs = corners.map((c) => c[1]);
  const minU = Math.min(...us), maxU = Math.max(...us), minV = Math.min(...vs) - (p === 'iso' ? isoLift(4) : 0), maxV = Math.max(...vs);
  return { minU, maxU, minV, maxV, cu: (minU + maxU) / 2, cv: (minV + maxV) / 2, w: maxU - minU, h: maxV - minV };
}

/** Pixels per plane unit at zoom 1, leaving a margin. */
export function fitScale(p: Projection, vp: Viewport, margin = 24): number {
  const b = planeBounds(p);
  return Math.max(0.01, Math.min((vp.width - margin * 2) / b.w, (vp.height - margin * 2) / b.h));
}

export interface Transform { k: number; ox: number; oy: number }

/** screen = plane * k + offset */
export function transformFor(p: Projection, vp: Viewport, cam: Camera): Transform {
  const b = planeBounds(p);
  const k = fitScale(p, vp) * cam.zoom;
  return { k, ox: vp.width / 2 - (b.cu + cam.panU) * k, oy: vp.height / 2 - (b.cv + cam.panV) * k };
}

export function toScreen(p: Projection, t: Transform, x: number, y: number, lift = 0): [number, number] {
  const [u, v] = project(p, x, y);
  return [u * t.k + t.ox, (v - lift) * t.k + t.oy];
}

export function clampCamera(p: Projection, cam: Camera): Camera {
  const b = planeBounds(p);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cam.zoom));
  // Keep the venue centre reachable: pan at most half the venue at zoom 1, more when zoomed in.
  const limU = (b.w / 2) * (1 - 1 / zoom) + 1e-9;
  const limV = (b.h / 2) * (1 - 1 / zoom) + 1e-9;
  return { zoom, panU: Math.max(-limU, Math.min(limU, cam.panU)), panV: Math.max(-limV, Math.min(limV, cam.panV)) };
}

/** Zoom by a factor keeping the plane point under (sx, sy) fixed on screen. */
export function zoomAt(p: Projection, vp: Viewport, cam: Camera, factor: number, sx: number, sy: number): Camera {
  const before = transformFor(p, vp, cam);
  const u = (sx - before.ox) / before.k;
  const v = (sy - before.oy) / before.k;
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, cam.zoom * factor));
  const b = planeBounds(p);
  const k = fitScale(p, vp) * zoom;
  // Solve sx = u*k + vp.width/2 - (cu + panU)*k for panU.
  const panU = u - b.cu - (sx - vp.width / 2) / k;
  const panV = v - b.cv - (sy - vp.height / 2) / k;
  return clampCamera(p, { zoom, panU, panV });
}

export function panBy(p: Projection, vp: Viewport, cam: Camera, dxPx: number, dyPx: number): Camera {
  const k = fitScale(p, vp) * cam.zoom;
  return clampCamera(p, { ...cam, panU: cam.panU - dxPx / k, panV: cam.panV - dyPx / k });
}
