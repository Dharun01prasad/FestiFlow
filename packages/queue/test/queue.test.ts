import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createManualClock, E2E_EVENT_ID, LANE, makeQueueScenarioRecords, makeWinterMarketEvent,
  QUEUE_SCENARIO, QUEUE_SCENARIO_PROOFS, STALL,
} from '@festiflow/contracts';
import { createMemoryQueueStore, createQueueEngine, hashProof, queueSnapshot } from '../src/index.ts';

const stallId = STALL.cocoa;
const eventId = E2E_EVENT_ID;
const join = (sessionId: string) => ({ requestId: 'join-' + sessionId, eventId, stallId, sessionId });
const call = (requestId: string, laneId: string = LANE.cocoa1) => ({ requestId, eventId, stallId, laneId });

function setup(id = eventId) {
  const store = createMemoryQueueStore();
  const clock = createManualClock(QUEUE_SCENARIO.times.start);
  const event = makeWinterMarketEvent(id);
  let serial = 0;
  const deps = { event, clock, store, newId: () => 'ticket-' + ++serial, newProof: () => 'fixture-proof-' + serial };
  return { store, event, clock, engine: createQueueEngine(deps), second: createQueueEngine(deps) };
}

test('fresh join and 25 concurrent identical retries share a private, immutable receipt', async () => {
  const { store, engine, second } = setup();
  const cmd = join('first');
  const first = await engine.join(cmd);
  assert.equal(first.pass.ticket.number, 'C1');
  const retries = await Promise.all(Array.from({ length: 25 }, () => second.join(cmd)));
  for (const retry of retries) assert.deepEqual(retry, first);
  first.pass.ticket.number = 'mutated';
  assert.equal((await engine.join(cmd)).pass.ticket.number, 'C1');
  assert.equal((await second.getPass(eventId, cmd.sessionId))?.ticket.number, 'C1');
  assert.equal((await store.listStallTickets(eventId, stallId)).length, 1);
  const receipt = JSON.stringify(await store.getIdempotent(cmd.requestId));
  assert.ok(!receipt.includes(first.proof) && !receipt.includes(cmd.sessionId));
  await assert.rejects(engine.join({ ...cmd, stallId: STALL.photos }), { code: 'BAD_REQUEST' });
  await assert.rejects(engine.join({ ...cmd, sessionId: 'second' }), { code: 'BAD_REQUEST' });
  await assert.rejects(engine.callNext(call(cmd.requestId)), { code: 'BAD_REQUEST' });
  await assert.rejects(engine.join({ ...cmd, requestId: 'new', stallId: STALL.photos }), { code: 'ALREADY_ACTIVE' });
  assert.equal((await second.join(join('second'))).pass.ticket.number, 'C2');
});

test('production proof can be replayed by the same join without plaintext storage', async () => {
  const { event, clock, store } = setup();
  const deps = { event, clock, store };
  const result = await createQueueEngine(deps).join(join('guest'));
  const record = await store.getTicket(result.pass.ticket.id);
  assert.ok(result.proof.length >= 32);
  assert.equal(record?.proofHash, await hashProof(result.proof));
  assert.deepEqual(await createQueueEngine(deps).join(join('guest')), result);
  assert.ok(!JSON.stringify([record, await store.getIdempotent('join-guest')]).includes(result.proof));
});

test('competing joins across stalls reserve one pass and keep empty call receipts stable', async () => {
  const { engine, second } = setup();
  assert.equal(await engine.callNext(call('empty')), null);
  const cmd = join('owner');
  const results = await Promise.allSettled([
    engine.join(cmd), second.join({ ...cmd, requestId: 'other-stall', stallId: STALL.photos }),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[1].reason.code, 'ALREADY_ACTIVE');
  assert.equal(await second.callNext(call('empty')), null);
  const calls = await Promise.allSettled([engine.callNext(call('first')), second.callNext(call('second'))]);
  assert.equal(calls[0].status, 'fulfilled');
  assert.equal(calls[0].value?.number, 'C1');
  assert.equal(calls[1].status, 'rejected');
  assert.equal(calls[1].reason.code, 'LANE_BUSY');
});

test('a second event cannot read or resolve the first event’s ticket', async () => {
  const { engine, clock, store } = setup();
  const other = createQueueEngine({ clock, store, event: makeWinterMarketEvent('other') });
  const cmd = join('guest');
  const { pass } = await engine.join(cmd);
  assert.equal(await other.getPass('other', cmd.sessionId), null);
  await assert.rejects(other.cancel({
    ticketId: pass.ticket.id, sessionId: cmd.sessionId, requestId: 'cross-event',
  }), { code: 'NOT_FOUND' });
  await assert.rejects(other.join({ ...cmd, eventId: 'other' }), { code: 'BAD_REQUEST' });
  await other.join({ ...cmd, eventId: 'other', requestId: 'another-event' });
  assert.deepEqual(await engine.getPass(eventId, cmd.sessionId), pass);
});

test('two lanes select different FIFO tickets at the same instant and cannot double call', async () => {
  const { event, engine, second } = setup();
  await assert.rejects(engine.callNext(call('closed', LANE.cocoa2)), { code: 'BAD_REQUEST' });
  event.lanes.find(l => l.id === LANE.cocoa2)!.open = true;
  await Promise.all([engine.join(join('a')), second.join(join('b')), engine.join(join('c'))]);
  const [a, b] = await Promise.all([engine.callNext(call('one')), second.callNext(call('two', LANE.cocoa2))]);
  assert.deepEqual([a?.number, b?.number], ['C1', 'C2']);
  assert.equal(a?.calledAt, b?.calledAt);
  assert.deepEqual(await second.callNext(call('one')), a);
  await assert.rejects(second.callNext(call('again')), { code: 'LANE_BUSY' });
  await assert.rejects(engine.cancel({ requestId: 'deny', ticketId: a!.id, sessionId: 'b' }), { code: 'FORBIDDEN' });
  await engine.cancel({ requestId: 'cancel', ticketId: a!.id, sessionId: 'a' });
  assert.equal(await second.getPass(eventId, 'a'), null);
  assert.equal((await second.callNext(call('three')))?.number, 'C3');
});

test('one redemption wins, a retry recovers it and a different request cannot hand over twice', async () => {
  const { engine, second } = setup();
  const { proof, pass } = await engine.join(join('a'));
  await engine.callNext(call('one'));
  const cmd = { requestId: 'win', ticketId: pass.ticket.id, stallId, proof };
  await assert.rejects(engine.redeem({ ...cmd, requestId: 'wrong', stallId: STALL.photos }), { code: 'WRONG_STALL' });
  await assert.rejects(engine.redeem({ ...cmd, requestId: 'bad', proof: 'invalid' }), { code: 'INVALID_PROOF' });
  const [winner, loser] = await Promise.allSettled([
    engine.redeem(cmd), second.redeem({ ...cmd, requestId: 'lose' }),
  ]);
  assert.equal(winner.status, 'fulfilled');
  assert.equal(loser.status, 'rejected');
  assert.equal(loser.reason.code, 'INVALID_TRANSITION');
  assert.deepEqual(await second.redeem(cmd), winner.value);
  await assert.rejects(engine.redeem({ ...cmd, proof: 'changed' }), { code: 'BAD_REQUEST' });
  await assert.rejects(engine.redeem({ ...cmd, requestId: 'duplicate' }), { code: 'INVALID_TRANSITION' });
});

test('C22 through C25 with expiry at the exact deadline and a single follow-up call', async () => {
  const { times, eventId } = QUEUE_SCENARIO;
  const { engine, clock, store } = setup(eventId);
  const proofs = QUEUE_SCENARIO_PROOFS;
  const records = makeQueueScenarioRecords({
    C22: await hashProof(proofs.C22), C23: await hashProof(proofs.C23), C24: await hashProof(proofs.C24),
  });
  for (let i = 0; i < 24; i++) await store.nextSequence(eventId, stallId);
  for (const t of records) await store.createTicket(t);
  const get = () => engine.getPass(eventId, 's-guest-24');
  assert.equal((await get())?.etaSeconds, 360);
  assert.equal((await get())?.advice.kind, 'roam');
  clock.advanceSeconds(60);
  assert.equal((await get())?.etaSeconds, 300);
  clock.set(times.returnNow);
  assert.equal((await get())?.advice.kind, 'return-now');
  const next = (id: string) => engine.callNext({ ...call(id), eventId });
  const c23 = await next('first');
  assert.equal(c23?.number, 'C23');
  await engine.redeem({ ticketId: c23!.id, proof: proofs.C23, stallId, requestId: 'serve' });
  clock.set(times.called);
  const c24 = await next('second');
  assert.equal(c24?.number, 'C24');
  assert.equal(c24?.expiresAt, times.invalid);
  const cmd = { ticketId: c24!.id, stallId, requestId: 'expire' };
  clock.advanceSeconds(119.999);
  await assert.rejects(engine.expire({ ...cmd, requestId: 'early' }), { code: 'INVALID_TRANSITION' });
  clock.advanceSeconds(0.001);
  await assert.rejects(engine.redeem({ ...cmd, requestId: 'late', proof: proofs.C24 }), { code: 'EXPIRED' });
  assert.equal((await get())?.advice.kind, 'unavailable');
  assert.equal((await engine.expire(cmd)).status, 'expired');
  await engine.join({ ...join('new'), eventId });
  assert.equal((await next('third'))?.number, 'C25');
  await assert.rejects(next('fourth'), { code: 'LANE_BUSY' });
});

test('a live snapshot counts a join without including private fields or synthetic observations', async () => {
  const { engine, clock } = setup();
  await engine.join(join('private-session'));
  assert.deepEqual(await queueSnapshot(engine, eventId, 7, clock), {
    eventId, version: 7, sampledAt: clock.now().toISOString(), source: 'live', seed: null, zones: [],
    queues: [
      { stallId, waiting: 1, called: 0, servingWorkers: 1, serviceSeconds: 180, serviceSecondsSource: 'assumed' },
      { stallId: STALL.photos, waiting: 0, called: 0, servingWorkers: 1, serviceSeconds: 120, serviceSecondsSource: 'assumed' },
    ],
  });
});
