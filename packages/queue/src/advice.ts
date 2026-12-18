import type { AdviceInput, EtaInput, ReturnAdvice, Seconds } from '@festiflow/contracts';

export function estimateWaitSeconds(input: EtaInput): Seconds | null {
  const { ahead, openLanes, serviceSeconds, elapsedInServiceSeconds = 0 } = input;
  if (openLanes <= 0) return null;
  return Math.max(0, Math.ceil(ahead / openLanes) * serviceSeconds - elapsedInServiceSeconds);
}

export function adviseReturn(input: AdviceInput): ReturnAdvice {
  const { ticket, secondsAvailable, toActivitySeconds, fromActivitySeconds, bufferSeconds, activityStallId, now } = input;
  if (ticket.status === 'called' && ticket.expiresAt && Date.parse(now) < Date.parse(ticket.expiresAt)) {
    return { kind: 'go-to-counter', secondsAvailable: 0, requiredSeconds: 0, activityStallId: null,
      reason: 'Your number was called. Show your pass at the counter.' };
  }
  if (ticket.status !== 'waiting' || secondsAvailable === null) {
    return { kind: 'unavailable', secondsAvailable: null, requiredSeconds: null, activityStallId: null,
      reason: 'No reliable return estimate is available.' };
  }
  const back = fromActivitySeconds + bufferSeconds;
  const roundTrip = toActivitySeconds + back;
  const base = { secondsAvailable, activityStallId };
  if (secondsAvailable >= roundTrip) {
    return { ...base, kind: 'roam', requiredSeconds: roundTrip,
      reason: 'The estimated wait allows a round trip with time to spare.' };
  }
  if (secondsAvailable <= back) {
    return { ...base, kind: 'return-now', requiredSeconds: back,
      reason: 'Head back now to reach the stall before your turn.' };
  }
  return { ...base, kind: 'stay', requiredSeconds: roundTrip,
    reason: 'Stay near the stall. A round trip could take too long.' };
}
