/**
 * MOCK simulation module. OWNER: lead.
 * A deliberately simple stand-in for @festiflow/simulation, used for UI
 * development and to validate the conformance suite. Straight-line walking,
 * constant speed. Never wired into a production or demo build.
 */
import { FestiError, VENUE_BOUNDS, addSeconds } from '@festiflow/contracts';
import type {
  AgentState,
  CompareRequest,
  Comparison,
  FestiEvent,
  PlanResult,
  SimulationConfig,
  SimulationFrame,
  SimulationModule,
  SimulationRun,
  Snapshot,
  StallClearance,
  Zone,
} from '@festiflow/contracts';

export function mockComparePlans(event: FestiEvent, req: CompareRequest): Comparison {
  if (req.eventId !== req.snapshot.eventId || req.eventId !== event.id) throw new FestiError('BAD_REQUEST', 'Event mismatch');
  for (const p of req.plans) {
    const total = Object.values(p.workers).reduce((a, b) => a + b, 0);
    if (total > event.trainedWorkers) throw new FestiError('BAD_REQUEST', `Plan ${p.id} uses ${total} workers; only ${event.trainedWorkers} trained`);
  }
  const base = req.plans.find((p) => p.id === req.baselinePlanId);
  if (!base) throw new FestiError('BAD_REQUEST', 'Unknown baseline plan');
  const clear = (plan: typeof base): { stalls: StallClearance[]; clearSeconds: number | null } => {
    const stalls = req.snapshot.queues.map((q) => {
      const demand = q.waiting + q.called;
      const workers = plan.workers[q.stallId] ?? 0;
      const clearSeconds = demand === 0 ? 0 : workers === 0 ? null : Math.ceil(demand / workers) * q.serviceSeconds;
      return { stallId: q.stallId, demand, workers, serviceSeconds: q.serviceSeconds, clearSeconds };
    });
    const clearSeconds = stalls.some((s) => s.clearSeconds === null) ? null : Math.max(0, ...stalls.map((s) => s.clearSeconds as number));
    return { stalls, clearSeconds };
  };
  const b = clear(base);
  const results: PlanResult[] = req.plans.map((p) => {
    const c = clear(p);
    const downsides = c.stalls
      .map((s, i) => ({ stallId: s.stallId, baselineSeconds: b.stalls[i]!.clearSeconds, planSeconds: s.clearSeconds }))
      .filter((d) => d.planSeconds === null ? d.baselineSeconds !== null : d.baselineSeconds !== null && d.planSeconds > d.baselineSeconds);
    const benefitSeconds = b.clearSeconds === null || c.clearSeconds === null ? null : b.clearSeconds - c.clearSeconds;
    return { planId: p.id, clearSeconds: c.clearSeconds, stalls: c.stalls, benefitSeconds, downsides };
  });
  const finite = results.filter((r) => r.clearSeconds !== null);
  const best = Math.min(...finite.map((r) => r.clearSeconds as number));
  const baseRes = results.find((r) => r.planId === base.id)!;
  let recommended = baseRes;
  if (baseRes.clearSeconds === null || baseRes.clearSeconds > best) recommended = finite.find((r) => r.clearSeconds === best) ?? baseRes;
  const tie = finite.filter((r) => r.clearSeconds === best).length > 1;
  return {
    eventId: req.snapshot.eventId, version: req.snapshot.version, source: req.snapshot.source, seed: req.snapshot.seed, sampledAt: req.snapshot.sampledAt,
    baselinePlanId: base.id, recommendedPlanId: recommended.planId, tie, results,
    assumptions: ['MOCK comparison', 'No later arrivals', 'No travel time', 'Service times as given in the snapshot'],
  };
}

export function mockWalkingSeconds(event: FestiEvent, from: string, to: string): number | null {
  const ids = new Set(event.zones.map((z) => z.id));
  if (!ids.has(from) || !ids.has(to)) return null;
  const dist = new Map<string, number>([[from, 0]]);
  const done = new Set<string>();
  while (true) {
    let cur: string | null = null;
    for (const [k, v] of dist) if (!done.has(k) && (cur === null || v < dist.get(cur)!)) cur = k;
    if (cur === null) return null;
    if (cur === to) return dist.get(cur)!;
    done.add(cur);
    for (const w of event.walkingTimes) {
      if (w.fromZoneId !== cur) continue;
      const nd = dist.get(cur)! + w.seconds;
      if (nd < (dist.get(w.toZoneId) ?? Infinity)) dist.set(w.toZoneId, nd);
    }
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inPolygon(x: number, y: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function zoneAt(zones: Zone[], x: number, y: number): string | null {
  // Specific zones first, the walkway last.
  const ordered = [...zones.filter((z) => z.kind !== 'path'), ...zones.filter((z) => z.kind === 'path')];
  return ordered.find((z) => inPolygon(x, y, z.polygon))?.id ?? null;
}

function centre(z: Zone): [number, number] {
  const xs = z.polygon.map((p) => p[0]);
  const ys = z.polygon.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

export function mockSnapshotFromFrame(event: FestiEvent, config: SimulationConfig, frame: Pick<SimulationFrame, 'tSeconds' | 'agents'>, version: number): Snapshot {
  return {
    eventId: event.id, version, source: 'rehearsal', seed: config.seed, sampledAt: addSeconds(config.startAt, frame.tSeconds),
    queues: event.stalls.filter((s) => s.kind === 'queue').map((s) => ({
      stallId: s.id,
      waiting: frame.agents.filter((a) => a.activity === 'queueing' && a.targetStallId === s.id).length,
      called: 0,
      servingWorkers: config.plan.workers[s.id] ?? 0,
      serviceSeconds: config.serviceSeconds[s.id] ?? 0,
      serviceSecondsSource: 'assumed' as const,
    })),
    zones: event.zones.map((z) => ({ zoneId: z.id, count: frame.agents.filter((a) => a.zoneId === z.id).length, basis: 'synthetic' as const })),
  };
}

export function mockSimulate(event: FestiEvent, config: SimulationConfig): SimulationRun {
  const rand = mulberry32(config.seed);
  const zone = (id: string) => event.zones.find((z) => z.id === id)!;
  const stage = zone(event.zones.find((z) => z.kind === 'stage')!.id);
  const exit = centre(zone(event.zones.find((z) => z.kind === 'entrance')!.id));
  const stalls = event.stalls;
  const speed = 0.6;
  type A = AgentState & { tx: number; ty: number; arrivedAt: number };
  const xs = stage.polygon.map((p) => p[0]);
  const ys = stage.polygon.map((p) => p[1]);
  const agents: A[] = [];
  for (let i = 0; i < config.visitorCount; i++) {
    const r = rand();
    const target = r < 0.6 ? stalls.find((s) => s.id === 'cocoa') : r < 0.85 ? stalls.find((s) => s.id === 'photos') : stalls.find((s) => s.kind === 'activity');
    const st = target ?? stalls[0]!;
    const [cx, cy] = centre(zone(st.zoneId));
    const x = Math.min(...xs) + rand() * (Math.max(...xs) - Math.min(...xs));
    const y = Math.min(...ys) + rand() * (Math.max(...ys) - Math.min(...ys));
    agents.push({ id: i, x, y, zoneId: null, activity: 'walking', targetStallId: st.id, tx: cx + (rand() - 0.5) * 8, ty: cy + (rand() - 0.5) * 6, arrivedAt: 0 });
  }
  const busy = new Map<string, number[]>(stalls.filter((s) => s.kind === 'queue').map((s) => [s.id, Array.from({ length: config.plan.workers[s.id] ?? 0 }, () => 0)]));
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  const frames: SimulationFrame[] = [];
  for (let t = 0; t <= config.durationSeconds; t += config.tickSeconds) {
    if (t > 0) {
      for (const a of agents) {
        if (a.activity === 'walking' || a.activity === 'leaving') {
          const dx = a.tx - a.x, dy = a.ty - a.y, d = Math.hypot(dx, dy), step = speed * config.tickSeconds;
          if (d <= step) {
            a.x = a.tx; a.y = a.ty;
            if (a.activity === 'walking') {
              const st = stalls.find((s) => s.id === a.targetStallId)!;
              a.activity = st.kind === 'queue' ? 'queueing' : 'browsing';
              a.arrivedAt = t;
            }
          } else { a.x += (dx / d) * step; a.y += (dy / d) * step; }
        }
      }
      for (const [stallId, workers] of busy) {
        const queue = agents.filter((a) => a.activity === 'queueing' && a.targetStallId === stallId).sort((p, q) => p.arrivedAt - q.arrivedAt || p.id - q.id);
        for (let w = 0; w < workers.length; w++) {
          if (workers[w]! <= t && queue.length) {
            const a = queue.shift()!;
            workers[w] = t + (config.serviceSeconds[stallId] ?? 60);
            a.activity = 'leaving'; a.tx = exit[0]; a.ty = exit[1];
          }
        }
      }
    }
    const snapAgents: AgentState[] = agents.map((a) => {
      const x = clamp(a.x, VENUE_BOUNDS.width), y = clamp(a.y, VENUE_BOUNDS.height);
      return { id: a.id, x, y, zoneId: zoneAt(event.zones, x, y), activity: a.activity, targetStallId: a.targetStallId };
    });
    for (let i = 0; i < agents.length; i++) agents[i]!.zoneId = snapAgents[i]!.zoneId;
    frames.push({ tSeconds: t, agents: snapAgents, snapshot: mockSnapshotFromFrame(event, config, { tSeconds: t, agents: snapAgents }, frames.length + 1) });
  }
  return { config, eventId: event.id, frames };
}

export const mockSimulationModule: SimulationModule = {
  [Symbol.for('festiflow.mock')]: true,
  implementationStatus: 'implemented',
  comparePlans: mockComparePlans,
  simulate: mockSimulate,
  snapshotFromFrame: mockSnapshotFromFrame,
  walkingSeconds: mockWalkingSeconds,
};
