import { VENUE_BOUNDS } from '@festiflow/contracts';
import type { AgentState, FestiEvent, SimulationConfig, SimulationFrame, SimulationRun, Zone } from '@festiflow/contracts';
import { validatePlan } from './compare.ts';
import { check, count, scheduleLine, seconds } from './line.ts';
import { route } from './walk.ts';
import { snapshotFromFrame } from './snapshot.ts';

function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function centre({ polygon }: Zone) {
  check(polygon.length >= 3, 'Missing zone polygon');
  let x = 0, y = 0;
  for (const [a, b] of polygon) {
    check(a >= 0 && a <= VENUE_BOUNDS.width && b >= 0 && b <= VENUE_BOUNDS.height, 'Invalid venue coordinates');
    x += a;
    y += b;
  }
  return { x: x / polygon.length, y: y / polygon.length };
}

export function simulate(event: FestiEvent, config: SimulationConfig): SimulationRun {
  const { durationSeconds, tickSeconds, visitorCount, plan } = config;
  validatePlan(event, plan);
  const ticks = seconds(durationSeconds) / seconds(tickSeconds, true);
  check(Number.isSafeInteger(ticks) && (ticks + 1) * Math.max(1, count(visitorCount)) <= 5_000_000,
    'Expected whole ticks and at most five million sampled states');
  const stage = event.zones.find(z => z.kind === 'stage');
  check(!!stage && event.stalls.length > 0, 'Need a stage and destinations');
  const points = new Map(event.zones.map(z => [z.id, centre(z)]));
  const destinations = event.stalls.map(stall => ({ stall, path: route(event, stage.id, stall.zoneId) }));
  const random = generator(config.seed);
  const people = Array.from({ length: visitorCount }, (_, id) => {
    const { stall, path } = destinations[Math.floor(random() * destinations.length)]!;
    return { id, stall, path, dx: random() * 4 - 2, dy: random() * 4 - 2,
      arrivalSeconds: path?.seconds ?? null, startSeconds: null as number | null, endSeconds: null as number | null };
  });

  // Assign once at exact times. Changing the frame interval cannot change service order.
  for (const { stall } of destinations) {
    const line = people.filter(p => p.stall === stall && p.path !== null);
    if (stall.kind === 'activity') {
      for (const p of line) {
        p.startSeconds = p.arrivalSeconds;
        p.endSeconds = p.arrivalSeconds! + 60;
      }
      continue;
    }
    const visits = line.map(p => ({ id: p.id, arrivalSeconds: p.arrivalSeconds!,
      serviceSeconds: config.serviceSeconds[stall.id]! }));
    for (const v of scheduleLine(visits, plan.workers[stall.id] ?? 0).visits) {
      const p = people[v.id]!;
      p.startSeconds = v.startSeconds;
      p.endSeconds = v.completionSeconds;
    }
  }

  function sample(p: typeof people[number], t: number): AgentState {
    const { id, stall, path, dx, dy } = p;
    const point = points.get(path ? stall.zoneId : stage!.id)!;
    let x = point.x, y = point.y;
    let zoneId: string | null = path ? stall.zoneId : stage!.id;
    let activity: AgentState['activity'];
    if (!path) activity = 'arriving';
    else if (t < path.seconds) {
      activity = 'walking';
      zoneId = t === 0 ? stage!.id : null;
      let elapsed = t;
      for (const edge of path.steps) {
        if (elapsed < edge.seconds) {
          const a = points.get(edge.fromZoneId)!, b = points.get(edge.toZoneId)!;
          x = a.x + (b.x - a.x) * elapsed / edge.seconds;
          y = a.y + (b.y - a.y) * elapsed / edge.seconds;
          break;
        }
        elapsed -= edge.seconds;
      }
    } else if (p.startSeconds === null || t < p.startSeconds) activity = 'queueing';
    else if (t < p.endSeconds!) activity = stall.kind === 'activity' ? 'browsing' : 'served';
    else {
      activity = 'leaving';
      zoneId = null;
    }
    return { id, activity, zoneId, targetStallId: stall.id,
      x: Math.min(VENUE_BOUNDS.width, Math.max(0, x + dx)),
      y: Math.min(VENUE_BOUNDS.height, Math.max(0, y + dy)) };
  }

  const frames: SimulationFrame[] = [];
  for (let i = 0; i <= ticks; i++) {
    const tSeconds = i * tickSeconds;
    const agents = people.map(p => sample(p, tSeconds));
    const snapshot = snapshotFromFrame(event, config, { tSeconds, agents }, i + 1);
    frames.push({ tSeconds, agents, snapshot });
  }
  return { eventId: event.id, config, frames };
}
