/**
 * Compact, render-ready form of a SimulationRun, and time sampling that is
 * independent of how fast the screen redraws.
 *
 * A packed run holds every frame's agent positions in one Float32Array and
 * activities in one Uint8Array, so it can be transferred from a Web Worker
 * without copying. Playback time is simulation seconds (a float); the renderer
 * asks for the state at any t and gets positions interpolated between the two
 * surrounding ticks. 30 fps or 144 fps show the same scene at the same t.
 */
import type { AgentActivity, FestiEvent, SimulationRun } from '@festiflow/contracts';

export const ACTIVITIES: readonly AgentActivity[] = ['arriving', 'walking', 'queueing', 'served', 'browsing', 'leaving'];

export interface PackedRun {
  seed: number;
  startAt: string;
  planId: string;
  tickSeconds: number;
  durationSeconds: number;
  frameCount: number;
  agentCount: number;
  /** frameCount * agentCount * 2 (x, y) in venue metres. */
  xy: Float32Array;
  /** frameCount * agentCount activity indexes into ACTIVITIES. */
  activity: Uint8Array;
  /** Queue stall ids in event order. */
  stallIds: string[];
  /** frameCount * stallIds.length waiting counts (from the frame's aggregate snapshot). */
  waiting: Int32Array;
  /** Zone ids in event order. */
  zoneIds: string[];
  /** frameCount * zoneIds.length synthetic zone counts. */
  zoneCounts: Int32Array;
}

export function packRun(run: SimulationRun): PackedRun {
  const frames = run.frames;
  const frameCount = frames.length;
  const agentCount = frames[0]?.agents.length ?? 0;
  const stallIds = frames[0]?.snapshot.queues.map((q) => q.stallId) ?? [];
  const zoneIds = frames[0]?.snapshot.zones.map((z) => z.zoneId) ?? [];
  const xy = new Float32Array(frameCount * agentCount * 2);
  const activity = new Uint8Array(frameCount * agentCount);
  const waiting = new Int32Array(frameCount * stallIds.length);
  const zoneCounts = new Int32Array(frameCount * zoneIds.length);
  const actIndex = new Map(ACTIVITIES.map((a, i) => [a, i]));
  frames.forEach((f, fi) => {
    if (f.agents.length !== agentCount) throw new Error(`Frame ${fi} has ${f.agents.length} agents, expected ${agentCount}`);
    f.agents.forEach((a, ai) => {
      const o = fi * agentCount + ai;
      xy[o * 2] = a.x;
      xy[o * 2 + 1] = a.y;
      activity[o] = actIndex.get(a.activity) ?? 0;
    });
    stallIds.forEach((id, si) => { waiting[fi * stallIds.length + si] = f.snapshot.queues.find((q) => q.stallId === id)?.waiting ?? 0; });
    zoneIds.forEach((id, zi) => { zoneCounts[fi * zoneIds.length + zi] = f.snapshot.zones.find((z) => z.zoneId === id)?.count ?? 0; });
  });
  return {
    seed: run.config.seed,
    startAt: run.config.startAt,
    planId: run.config.plan.id,
    tickSeconds: run.config.tickSeconds,
    durationSeconds: frames[frameCount - 1]?.tSeconds ?? 0,
    frameCount, agentCount, xy, activity, stallIds, waiting, zoneIds, zoneCounts,
  };
}

/** Buffers to transfer from a worker. */
export const transferables = (p: PackedRun): ArrayBuffer[] => [p.xy.buffer, p.activity.buffer, p.waiting.buffer, p.zoneCounts.buffer] as ArrayBuffer[];

export function clampTime(p: PackedRun, t: number): number {
  return Math.min(Math.max(0, t), p.durationSeconds);
}

/** Frame index below t and the blend factor towards the next frame. */
export function sampleAt(p: PackedRun, t: number): { i: number; j: number; alpha: number } {
  const tc = clampTime(p, t);
  const exact = tc / p.tickSeconds;
  const i = Math.min(Math.floor(exact), p.frameCount - 1);
  const j = Math.min(i + 1, p.frameCount - 1);
  return { i, j, alpha: j === i ? 0 : exact - i };
}

/**
 * Write interpolated positions for time t into `out` (agentCount * 2).
 * With `snap` (reduced motion) positions jump to the nearest tick instead.
 */
export function positionsAt(p: PackedRun, t: number, out: Float32Array, snap = false): void {
  const { i, j, alpha } = sampleAt(p, t);
  const n = p.agentCount;
  const a = i * n * 2;
  const b = j * n * 2;
  if (snap || alpha === 0) {
    const src = alpha >= 0.5 && snap ? b : a;
    out.set(p.xy.subarray(src, src + n * 2));
    return;
  }
  for (let k = 0; k < n * 2; k++) out[k] = p.xy[a + k]! + (p.xy[b + k]! - p.xy[a + k]!) * alpha;
}

/** Activity at the nearest tick (activities are discrete, never blended). */
export function activityAt(p: PackedRun, t: number, agent: number): AgentActivity {
  const { i, j, alpha } = sampleAt(p, t);
  const f = alpha >= 0.5 ? j : i;
  return ACTIVITIES[p.activity[f * p.agentCount + agent]!]!;
}

export interface FrameSummary {
  tSeconds: number;
  queues: Array<{ stallId: string; waiting: number }>;
  zones: Array<{ zoneId: string; count: number }>;
}

/** Aggregate counts at the tick at or below t: what the text list and markers show. */
export function summaryAt(p: PackedRun, t: number): FrameSummary {
  const { i } = sampleAt(p, t);
  return {
    tSeconds: i * p.tickSeconds,
    queues: p.stallIds.map((stallId, si) => ({ stallId, waiting: p.waiting[i * p.stallIds.length + si]! })),
    zones: p.zoneIds.map((zoneId, zi) => ({ zoneId, count: p.zoneCounts[i * p.zoneIds.length + zi]! })),
  };
}

/** Advance playback by a wall-clock delta. Pure: speed is simulated seconds per real second. */
export function advance(p: PackedRun, t: number, dtMs: number, speed: number): { t: number; ended: boolean } {
  const next = t + (Math.max(0, Math.min(dtMs, 250)) / 1000) * speed;
  if (next >= p.durationSeconds) return { t: p.durationSeconds, ended: true };
  return { t: next, ended: false };
}

export function formatSimTime(startAt: string, tSeconds: number): string {
  const d = new Date(Date.parse(startAt) + Math.round(tSeconds) * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
}

export function formatOffset(tSeconds: number): string {
  const s = Math.round(tSeconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function zoneName(event: FestiEvent, id: string): string {
  return event.zones.find((z) => z.id === id)?.name ?? id;
}
export function stallName(event: FestiEvent, id: string): string {
  return event.stalls.find((s) => s.id === id)?.name ?? id;
}
