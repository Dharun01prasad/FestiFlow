import type { FestiEvent, WalkingTime } from '@festiflow/contracts';
import { seconds } from './line.ts';

/** Dijkstra on the small directed venue graph. Event order breaks ties. */
export function route(event: FestiEvent, from: string, to: string) {
  const pending = new Set(event.zones.map(z => z.id));
  if (!pending.has(from) || !pending.has(to)) return null;
  const distance = new Map([[from, 0]]);
  const previous = new Map<string, WalkingTime>();
  while (pending.size) {
    let here: string | undefined;
    for (const id of pending) {
      if (distance.has(id) && (here === undefined || distance.get(id)! < distance.get(here)!)) here = id;
    }
    if (here === undefined) break;
    if (here === to) {
      const steps: WalkingTime[] = [];
      for (let id = to; id !== from;) {
        const step = previous.get(id)!;
        steps.push(step);
        id = step.fromZoneId;
      }
      return { seconds: distance.get(to)!, steps: steps.reverse() };
    }
    pending.delete(here);
    for (const edge of event.walkingTimes) {
      const id = edge.toZoneId;
      if (edge.fromZoneId !== here || !pending.has(id)) continue;
      const candidate = seconds(distance.get(here)! + seconds(edge.seconds));
      if (!distance.has(id) || candidate < distance.get(id)!) {
        distance.set(id, candidate);
        previous.set(id, edge);
      }
    }
  }
  return null;
}

export function walkingSeconds(event: FestiEvent, fromZoneId: string, toZoneId: string): number | null {
  return route(event, fromZoneId, toZoneId)?.seconds ?? null;
}

export function outingFits(event: FestiEvent, from: string, activity: string,
  availableSeconds: number | null, activitySeconds = 0): boolean {
  const out = walkingSeconds(event, from, activity);
  const back = walkingSeconds(event, activity, from);
  return availableSeconds !== null && out !== null && back !== null &&
    seconds(availableSeconds) >= out + seconds(activitySeconds) + back + seconds(event.returnBufferSeconds);
}
