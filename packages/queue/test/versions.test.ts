import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  createManualClock, crockfordEncode, E2E_EVENT_ID, LANE, makeWinterMarketEvent,
  PROOF_VECTOR, QUEUE_SCENARIO, STALL,
} from '@festiflow/contracts';
import { createDynamoQueueStore, createMemoryQueueStore, createQueueEngine } from '../src/index.ts';

const event = makeWinterMarketEvent(E2E_EVENT_ID);
const eventId = event.id;
const stallId = STALL.cocoa;

test('persistent engines reject a missing secret or proof generator before any database call', () => {
  const store = createDynamoQueueStore({ tableName: 'offline-test', endpoint: 'http://127.0.0.1:0' });
  const deps = { event, store, clock: createManualClock(event.startsAt) };
  assert.throws(() => createQueueEngine(deps), { code: 'INTERNAL' });
  assert.throws(() => createQueueEngine({ ...deps, proofSecret: '   ' }), { code: 'INTERNAL' });
  assert.throws(() => createQueueEngine({ ...deps, proofSecret: 'test', newProof: () => 'override' }), { code: 'INTERNAL' });
});

test('rev 1.1 proof matches the contract and a new engine reproduces it after a lost response', async () => {
  const { ticketId, sessionId, requestId, proofSecret } = PROOF_VECTOR;
  const deps = { event, store: createMemoryQueueStore(), clock: createManualClock(event.startsAt), proofSecret };
  const cmd = { sessionId, requestId, eventId, stallId };
  const joined = await createQueueEngine({ ...deps, newId: () => ticketId }).join(cmd);
  const bytes = createHmac('sha256', proofSecret).update([ticketId, sessionId, requestId].join('|')).digest();
  assert.equal(joined.proof, crockfordEncode(bytes.subarray(0, 10)));
  assert.equal(joined.proof.length, 16);
  assert.deepEqual(await createQueueEngine(deps).join(cmd), joined);
  assert.ok(!JSON.stringify(await deps.store.getIdempotent(requestId)).includes(joined.proof));
});

test('expectedVersion is checked after receipt replay and before redeem, expire or cancel', async () => {
  const clock = createManualClock(QUEUE_SCENARIO.times.start);
  const engine = createQueueEngine({ event, clock, store: createMemoryQueueStore() });
  const sessionId = 'version-test';
  const { proof, pass } = await engine.join({ sessionId, eventId, stallId, requestId: 'join' });
  const ticketId = pass.ticket.id;
  await engine.callNext({ requestId: 'call', eventId, stallId, laneId: LANE.cocoa1 });
  const stale = { ticketId, expectedVersion: pass.ticket.version };
  await assert.rejects(engine.cancel({ ...stale, sessionId, requestId: 'cancel' }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(engine.expire({ ...stale, stallId, requestId: 'expire' }), { code: 'VERSION_CONFLICT' });
  await assert.rejects(engine.redeem({ ...stale, proof, stallId, requestId: 'stale' }), { code: 'VERSION_CONFLICT' });
  const cmd = { ticketId, stallId, proof, requestId: 'redeem', expectedVersion: 2 };
  const first = await engine.redeem(cmd);
  assert.equal(first.version, 3);
  clock.advanceSeconds(300);
  assert.deepEqual(await engine.redeem(cmd), first);
  await assert.rejects(engine.redeem({ ...cmd, expectedVersion: 3 }), { code: 'BAD_REQUEST' });
});
