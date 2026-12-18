import type { Clock, QueueEngine, Snapshot } from '@festiflow/contracts';

/** The caller owns the monotonic event version. Observations are collected separately. */
export async function queueSnapshot(
  engine: QueueEngine, eventId: string, version: number, clock: Clock,
): Promise<Snapshot> {
  const queues = await engine.queueCounts(eventId);
  return { eventId, version, source: 'live', seed: null, sampledAt: clock.now().toISOString(), queues, zones: [] };
}
