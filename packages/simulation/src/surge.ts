import { VENUE_BOUNDS } from '@festiflow/contracts';
import type { AgentState, FestiEvent, SimulationConfig, SimulationFrame, SimulationRun, Zone } from '@festiflow/contracts';
import { check, count, seconds } from './line.ts';
import { phaseAt, visitorTrace } from './trace.ts';
import type { Visit } from './trace.ts';
import { snapshotFromFrame } from './snapshot.ts';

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
  const { durationSeconds, tickSeconds, visitorCount } = config;
  const ticks = seconds(durationSeconds) / seconds(tickSeconds, true);
  check(Number.isSafeInteger(ticks) && (ticks + 1) * Math.max(1, count(visitorCount)) <= 5_000_000,
    'Expected whole ticks and at most five million sampled states');
  const trace = visitorTrace(event, config);
  const points = new Map(event.zones.map(z => [z.id, centre(z)]));
  const destinations = new Map(trace.destinations.map(d => [d.stallId, d]));

  function sample(p: Visit, t: number): AgentState {
    const { id, stallId, dx, dy } = p;
    const { path, zoneId: target, kind } = destinations.get(stallId)!;
    const point = points.get(path ? target : trace.stageId)!;
    let x = point.x, y = point.y;
    let zoneId: string | null = path ? target : trace.stageId;
    let activity: AgentState['activity'];
    const phase = phaseAt(p, t);
    if (phase === 'stranded' || phase === 'pending') activity = 'arriving';
    else if (phase === 'travelling') {
      activity = 'walking';
      zoneId = t === p.entrySeconds ? trace.stageId : null;
      let elapsed = t - p.entrySeconds;
      for (const edge of path!.steps) {
        if (elapsed < edge.seconds) {
          const a = points.get(edge.fromZoneId)!, b = points.get(edge.toZoneId)!;
          x = a.x + (b.x - a.x) * elapsed / edge.seconds;
          y = a.y + (b.y - a.y) * elapsed / edge.seconds;
          break;
        }
        elapsed -= edge.seconds;
      }
    } else if (phase === 'waiting') activity = 'queueing';
    else if (phase === 'serving') activity = kind === 'activity' ? 'browsing' : 'served';
    else {
      activity = 'leaving';
      zoneId = null;
    }
    return { id, activity, zoneId, targetStallId: stallId,
      x: Math.min(VENUE_BOUNDS.width, Math.max(0, x + dx)),
      y: Math.min(VENUE_BOUNDS.height, Math.max(0, y + dy)) };
  }

  const frames: SimulationFrame[] = [];
  for (let i = 0; i <= ticks; i++) {
    const tSeconds = i * tickSeconds;
    const agents = trace.visitors.map(p => sample(p, tSeconds));
    const snapshot = snapshotFromFrame(event, config, { tSeconds, agents }, i + 1);
    frames.push({ tSeconds, agents, snapshot });
  }
  return { eventId: event.id, config, frames };
}

/** Sample the last complete tick. Set speed to zero to pause, or reset the anchor to replay. */
export function frameAt(run: SimulationRun, elapsedSeconds: number, speed = 1, anchorSeconds = 0): SimulationFrame {
  const { durationSeconds, tickSeconds } = run.config;
  const t = Math.min(durationSeconds, seconds(anchorSeconds) + seconds(elapsedSeconds) * seconds(speed));
  const index = Math.floor(t / tickSeconds);
  return run.frames[Math.min(index, run.frames.length - 1)]!;
}
