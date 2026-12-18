// Explicit local run only. Each fixture owns a fresh table because the shared
// scenario uses fixed ticket IDs. Never create or delete a caller-supplied table.
import { after, test } from 'node:test';
import { fork } from 'node:child_process';
import assert from 'node:assert/strict';
import { freshTable, cleanup, endpoint, region } from './local-tables.ts';
import { runReliability } from './reliability.ts';
import { runQueueConformance, runQueueStoreConformance } from '@festiflow/conformance';
import {
  createManualClock, E2E_EVENT_ID, LANE, makeWinterMarketEvent, QUEUE_SCENARIO, STALL,
} from '@festiflow/contracts';
import { createDynamoQueueStore, createQueueEngine, queueModule } from '../src/index.ts';

after(cleanup);
const makeStore = async () => (await freshTable()).connect();
const label = 'queue DynamoDB Local';
runReliability(label, async () => (await freshTable()).connect);
runQueueStoreConformance(label, makeStore);
runQueueConformance({
  label, makeStore, proofSecretTodo: false,
  module: { ...queueModule, createQueueEngine: deps => createQueueEngine({ proofSecret: 'local-test-only', ...deps }) },
});

test('independent clients contend for the same session, receipt, lane and handover', async () => {
  const { connect } = await freshTable();
  const eventId = E2E_EVENT_ID;
  const event = makeWinterMarketEvent(eventId);
  event.lanes.find(l => l.id === LANE.cocoa2)!.open = true;
  const clock = createManualClock(QUEUE_SCENARIO.times.start);
  const engine = () => createQueueEngine({ store: connect(), event, clock, proofSecret: 'local-test-only' });
  const [a, b] = [engine(), engine()];
  const stallId = STALL.cocoa;
  const cmd = { eventId, stallId, sessionId: 'one', requestId: 'join' };
  const [joined, retried] = await Promise.all([a.join(cmd), b.join(cmd)]);
  assert.deepEqual(retried, joined);
  assert.deepEqual(await engine().getPass(eventId, cmd.sessionId), joined.pass);
  await assert.rejects(b.join({ ...cmd, sessionId: 'other' }), { code: 'BAD_REQUEST' });
  const second = { ...cmd, sessionId: 'two' };
  const race = await Promise.allSettled([
    a.join({ ...second, requestId: 'a' }), b.join({ ...second, requestId: 'b' }),
  ]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
  const loser = race.find(r => r.status === 'rejected');
  assert.equal(loser?.reason.code, 'ALREADY_ACTIVE');
  const call = { eventId, stallId, laneId: LANE.cocoa1, requestId: 'call' };
  const [first, next] = await Promise.all([
    a.callNext(call), b.callNext({ ...call, laneId: LANE.cocoa2, requestId: 'next' }),
  ]);
  assert.deepEqual([first?.number, next?.number].sort(), ['C1', 'C2']);
  const redeem = { ticketId: joined.pass.ticket.id, proof: joined.proof, stallId, expectedVersion: 2 };
  const outcomes = await Promise.allSettled(['r1', 'r2'].map(requestId => engine().redeem({ ...redeem, requestId })));
  const index = outcomes.findIndex(r => r.status === 'fulfilled');
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find(r => r.status === 'rejected')?.reason.code, 'VERSION_CONFLICT');
  const replay = await engine().redeem({ ...redeem, requestId: index === 0 ? 'r1' : 'r2' });
  assert.equal(replay.status, 'redeemed');
  assert.equal(replay.version, 3);
  assert.equal(await engine().getPass(eventId, cmd.sessionId), null);
  assert.deepEqual(await engine().join(cmd), joined);
  const misconfigured = createQueueEngine({ store: connect(), event, clock, proofSecret: 'different-test-secret' });
  await assert.rejects(misconfigured.join(cmd), { code: 'INTERNAL' });
});

test('one lane claim wins across clients and an unreachable database cannot confirm redemption', async () => {
  const { connect } = await freshTable();
  const eventId = E2E_EVENT_ID;
  const event = makeWinterMarketEvent(eventId);
  const clock = createManualClock(QUEUE_SCENARIO.times.start);
  const deps = { event, clock, proofSecret: 'local-only' };
  const a = createQueueEngine({ ...deps, store: connect() });
  const b = createQueueEngine({ ...deps, store: connect() });
  const stallId = STALL.cocoa;
  const first = await a.join({ eventId, stallId, sessionId: 'a', requestId: 'join-a' });
  await b.join({ eventId, stallId, sessionId: 'b', requestId: 'join-b' });
  const call = { eventId, stallId, laneId: LANE.cocoa1 };
  const result = await Promise.allSettled([
    a.callNext({ ...call, requestId: 'call-a' }), b.callNext({ ...call, requestId: 'call-b' }),
  ]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(result.find(r => r.status === 'rejected')?.reason.code, 'LANE_BUSY');
  const disconnected = createQueueEngine({ ...deps, store: createDynamoQueueStore({
    endpoint: 'http://127.0.0.1:0', tableName: 'queue-disconnected', region,
  }) });
  const cmd = { ticketId: first.pass.ticket.id, stallId, proof: first.proof, requestId: 'handover' };
  await assert.rejects(disconnected.redeem(cmd));
  assert.equal((await b.getPass(eventId, 'a'))?.ticket.status, 'called');
  assert.equal((await a.redeem(cmd)).status, 'redeemed');
  assert.equal((await b.callNext({ ...call, requestId: 'next' }))?.number, 'C2');
});

test('two separate Node processes recover one join and race a handover', { timeout: 20000 }, async t => {
  const { connect, tableName } = await freshTable();
  const eventId = E2E_EVENT_ID;
  const stallId = STALL.cocoa;
  const engine = createQueueEngine({
    store: connect(), event: makeWinterMarketEvent(eventId),
    clock: createManualClock(QUEUE_SCENARIO.times.start), proofSecret: 'process-fixture',
  });
  await engine.join({ eventId, stallId, requestId: 'join', sessionId: 'guest' });
  await engine.callNext({ eventId, stallId, requestId: 'call', laneId: LANE.cocoa1 });

  const children = ['one', 'two'].map(id => fork(new URL('./redeem-child.ts', import.meta.url),
    [endpoint!, tableName, id], { execArgv: [], timeout: 15000 }));
  t.after(() => { for (const child of children) if (child.exitCode === null) child.kill(); });
  let ready = 0;
  const outcomes = await Promise.all(children.map(child => new Promise<string>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', () => reject(new Error('Child exited without a result.')));
    child.on('message', message => {
      if (message === 'ready') {
        if (++ready === children.length) for (const peer of children) peer.send('redeem');
      } else resolve(String(message));
    });
  })));
  assert.deepEqual(outcomes.sort(), ['INVALID_TRANSITION', 'redeemed']);
  assert.equal((await connect().listStallTickets(eventId, stallId))[0]?.version, 3);
});
