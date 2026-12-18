import { secondsBetween } from '@festiflow/contracts';
import type { EtaInput, FestiEvent, Observation, ReturnAdvice } from '@festiflow/contracts';
import { count, estimateServiceSeconds, seconds } from './line.ts';
import { walkingSeconds } from './walk.ts';
import { currentZone, fresh } from './zone.ts';

export interface ServiceEstimateInput extends EtaInput {
  completedServiceSeconds?: readonly number[];
  paused?: boolean;
}

/** Call ETA in seconds at sampling time, following the shared EtaInput convention. */
export function estimateCall(input: ServiceEstimateInput) {
  const { ahead, openLanes, serviceSeconds, elapsedInServiceSeconds = 0 } = input;
  const pace = estimateServiceSeconds(serviceSeconds, input.completedServiceSeconds ?? []);
  const lanes = count(openLanes);
  const batches = lanes === 0 ? 0 : Math.ceil(count(ahead) / lanes);
  const elapsed = Math.min(seconds(elapsedInServiceSeconds), pace.serviceSeconds);
  const etaSeconds = input.paused || lanes === 0 ? null :
    seconds(Math.max(0, batches * pace.serviceSeconds - elapsed));
  return { ...pace, etaSeconds };
}

export interface ActivityRequest {
  stallId: string;
  /** Send only a waiting pass's ETA. Called or resolved passes use the server response directly. */
  etaSeconds: number | null;
  sampledAt: string;
  now: string;
  failedPolls?: number;
  paused?: boolean;
  activitySeconds: number;
  /** Omit for configured walks without location. An empty opted-in set means unknown. */
  observations?: readonly Observation[];
}

/** Waiting guests only. Never extend a server ETA or use an old location to justify roaming. */
export function selectActivity(event: FestiEvent, input: ActivityRequest): ReturnAdvice {
  const { stallId, sampledAt, now, etaSeconds, observations } = input;
  const unavailable = (reason: string): ReturnAdvice => ({
    kind: 'unavailable', secondsAvailable: null, requiredSeconds: null, activityStallId: null, reason,
  });
  const queue = event.stalls.find(s => s.kind === 'queue' && s.id === stallId);
  if (!queue || input.paused || count(input.failedPolls ?? 0) >= 2 || !fresh(sampledAt, now) ||
      etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds < 0) {
    return unavailable('A fresh, active queue estimate is required.');
  }
  const origin = observations === undefined ? queue.zoneId : currentZone(event, observations, now);
  if (origin === null) return unavailable('Current zone is uncertain.');
  const available = Math.max(0, etaSeconds - secondsBetween(sampledAt, now));
  const buffer = seconds(event.returnBufferSeconds);
  const duration = seconds(input.activitySeconds);
  const home = walkingSeconds(event, origin, queue.zoneId);
  if (home === null) return unavailable('No configured walk back to the stall.');
  let best: ReturnAdvice | undefined;
  let walkBack = home;
  for (const activity of event.stalls) {
    if (activity.kind !== 'activity') continue;
    const out = walkingSeconds(event, origin, activity.zoneId);
    const back = walkingSeconds(event, activity.zoneId, queue.zoneId);
    if (out === null || back === null) continue;
    const needed = seconds(out + duration + back + buffer);
    if (best && needed >= best.requiredSeconds!) continue;
    if (observations === undefined) walkBack = back;
    const fits = available >= needed;
    best = {
      kind: fits ? 'roam' : 'stay', secondsAvailable: available, requiredSeconds: needed,
      activityStallId: activity.id,
      reason: fits ? 'The walk, activity and return buffer fit.' : 'There is too little time for this outing.',
    };
  }
  // Without location, a guest could already be at the suggested activity.
  const mayBeAway = origin !== queue.zoneId || (observations === undefined && best !== undefined);
  const returnTime = seconds(walkBack + buffer);
  if (mayBeAway && available <= returnTime) {
    return { kind: 'return-now', secondsAvailable: available, requiredSeconds: returnTime,
      activityStallId: best?.activityStallId ?? null, reason: 'Head back now to allow for the walk and return buffer.' };
  }
  return best ?? unavailable('No configured round trip is available.');
}
