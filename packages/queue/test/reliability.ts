import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createManualClock, E2E_EVENT_ID, LANE, makeWinterMarketEvent, QUEUE_SCENARIO, STALL,
} from '@festiflow/contracts';
import type { QueueStore } from '@festiflow/contracts';
import { createQueueEngine, queueSnapshot } from '../src/index.ts';

const eventId = E2E_EVENT_ID;
const stallId = STALL.cocoa;
const join = (sessionId: string) => ({ sessionId, eventId, stallId, requestId: 'join-' + sessionId });
const call = (requestId: string) => ({ requestId, eventId, stallId, laneId: LANE.cocoa1 });

export function runReliability(label: string, fixture: () => Promise<() => QueueStore>) {
  async function setup() {
    const connect = await fixture();
    const event = makeWinterMarketEvent(eventId);
    const clock = createManualClock(QUEUE_SCENARIO.times.start);
    const restart = () => createQueueEngine({ event, clock, store: connect(), proofSecret: 'reliability-test-only' });
    return { a: restart(), b: restart(), restart, connect, clock };
  }

  test(label + ' cancellation racing a call leaves the lane and session reusable', async () => {
    const { a, b, restart } = await setup();
    const first = await a.join(join('first'));
    const second = await b.join(join('second'));
    const [cancelled, called] = await Promise.all([
      a.cancel({ ticketId: first.pass.ticket.id, sessionId: 'first', requestId: 'cancel' }),
      b.callNext(call('concurrent')),
    ]);
    assert.equal(cancelled.status, 'cancelled');
    const fresh = restart();
    assert.equal(await fresh.getPass(eventId, 'first'), null);
    // If the first guest was called before cancelling, the lane has just been released.
    const outstanding = called?.id === first.pass.ticket.id ? await fresh.callNext(call('advance')) : called;
    assert.equal(outstanding?.id, second.pass.ticket.id);
    await assert.rejects(fresh.callNext(call('double')), { code: 'LANE_BUSY' });
    const replacement = await fresh.join({ ...join('first'), requestId: 'replacement' });
    assert.equal(replacement.pass.ticket.number, 'C3');
  });

  test(label + ' redundant expiry and delayed retries cannot release a replacement call', async () => {
    const { a, b, clock, restart, connect } = await setup();
    const original = await a.join(join('first'));
    const next = await b.join(join('next'));
    const called = await a.callNext(call('old-call'));
    const old = await connect().getTicket(called!.id);
    assert.ok(old);
    clock.advanceSeconds(120);
    const expire = { ticketId: old.id, stallId, requestId: 'expire' };
    const requests = [expire, { ...expire, requestId: 'race' }];
    const result = await Promise.allSettled([a.expire(requests[0]!), b.expire(requests[1]!)]);
    const success = result.findIndex(r => r.status === 'fulfilled');
    assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(result.find(r => r.status === 'rejected')?.reason.code, 'INVALID_TRANSITION');
    const fresh = restart();
    const current = await fresh.callNext(call('new-call'));
    assert.equal(current?.id, next.pass.ticket.id);
    await fresh.join({ ...join('first'), requestId: 'rejoin' });
    clock.advanceSeconds(30);
    assert.deepEqual(await fresh.join(join('first')), original);
    assert.deepEqual(await fresh.callNext(call('old-call')), called);
    assert.equal((await fresh.expire(requests[success]!)).status, 'expired');
    await assert.rejects(connect().updateTicket({
      ...old, version: old.version + 1, status: 'cancelled', resolvedAt: clock.now().toISOString(),
    }, old.version), { code: 'VERSION_CONFLICT' });
    assert.equal((await fresh.getPass(eventId, 'first'))?.ticket.number, 'C3');
    assert.deepEqual((await fresh.getPass(eventId, 'next'))?.ticket, current);
    await assert.rejects(fresh.callNext(call('again')), { code: 'LANE_BUSY' });
  });

  test(label + ' a real join changes only live counts and retry leaves the snapshot stable', async () => {
    const { a, clock, restart } = await setup();
    const before = await queueSnapshot(a, eventId, 1, clock);
    clock.advanceSeconds(1);
    const result = await a.join(join('one'));
    const after = await queueSnapshot(a, eventId, 2, clock);
    assert.equal(before.queues[0]?.waiting, 0);
    assert.equal(after.queues[0]?.waiting, 1);
    assert.deepEqual(after.queues[1], before.queues[1]);
    assert.equal(after.source, 'live');
    assert.equal(after.seed, null);
    assert.ok(after.sampledAt > before.sampledAt);
    const fresh = restart();
    assert.deepEqual(await fresh.join(join('one')), result);
    assert.deepEqual(await queueSnapshot(fresh, eventId, 2, clock), after);
    for (const value of [result.pass.ticket.id, result.proof, 'sessionId', 'proofHash']) {
      assert.ok(!JSON.stringify(after).includes(value));
    }
  });
}
