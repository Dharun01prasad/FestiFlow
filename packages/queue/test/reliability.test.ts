import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createManualClock, E2E_EVENT_ID, makeWinterMarketEvent, STALL } from '@festiflow/contracts';
import { createMemoryQueueStore, createQueueEngine } from '../src/index.ts';
import { runReliability } from './reliability.ts';

runReliability('memory', async () => {
  const store = createMemoryQueueStore();
  return () => store;
});

test('a pass resolved between the claim read and stall query is not returned on refresh', async () => {
  const store = createMemoryQueueStore();
  const event = makeWinterMarketEvent(E2E_EVENT_ID);
  const clock = createManualClock(event.startsAt);
  const writer = createQueueEngine({ event, clock, store });
  const sessionId = 'guest';
  const joined = await writer.join({ eventId: event.id, stallId: STALL.cocoa, sessionId, requestId: 'join' });
  const reader = createQueueEngine({
    event, clock, store: { ...store, async listStallTickets(eventId, stallId) {
      await writer.cancel({ sessionId, ticketId: joined.pass.ticket.id, requestId: 'cancel' });
      return store.listStallTickets(eventId, stallId);
    } },
  });
  assert.equal(await reader.getPass(event.id, sessionId), null);
});
