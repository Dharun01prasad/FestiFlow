/**
 * Queue conformance suite. Runs against any QueueModule.
 * OWNER: lead. Workers may read and run it; changes go through the lead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import {
  CROCKFORD_ALPHABET,
  LANE,
  PROOF_VECTOR,
  crockfordEncode,
  QUEUE_SCENARIO,
  QUEUE_SCENARIO_PROOFS,
  STALL,
  isFestiError,
  createManualClock,
  makeQueueScenarioRecords,
  makeWinterMarketEvent,
} from '@festiflow/contracts';
import type { ErrorCode, ManualClock, QueueEngine, QueueModule, QueueStore, TicketRecord } from '@festiflow/contracts';

const code = (c: ErrorCode) => (e: unknown) => {
  assert.ok(isFestiError(e), `expected FestiError ${c}, got ${String(e)}`);
  assert.equal((e as { code: string }).code, c);
  return true;
};

export async function seedQueueScenario(mod: Pick<QueueModule, 'hashProof'>, store: QueueStore): Promise<TicketRecord[]> {
  // Advance the stall sequence past the seeded tickets so the next join is C25.
  for (let i = 0; i < 24; i++) await store.nextSequence(QUEUE_SCENARIO.eventId, STALL.cocoa);
  const records = makeQueueScenarioRecords({
    C22: await mod.hashProof(QUEUE_SCENARIO_PROOFS.C22),
    C23: await mod.hashProof(QUEUE_SCENARIO_PROOFS.C23),
    C24: await mod.hashProof(QUEUE_SCENARIO_PROOFS.C24),
  });
  for (const r of records) await store.createTicket(r);
  return records;
}

let rid = 0;
const reqId = () => `req-${++rid}-${Date.now().toString(36)}`;

export interface QueueSuiteOptions {
  label: string;
  module: QueueModule;
  /** Store factory; defaults to module.createMemoryQueueStore. */
  makeStore?: () => QueueStore | Promise<QueueStore>;
  /** Pass false to skip the pure-function checks (e.g. when only testing a store). */
  pure?: boolean;
  /** Whether the proofSecret test is still a todo for this module (default true). */
  proofSecretTodo?: boolean;
}

export function runQueueStoreConformance(label: string, makeStore: () => QueueStore | Promise<QueueStore>): void {
  // Unique ids per test so the suite can run repeatedly against one persistent table (DynamoDB Local).
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  let n = 0;
  const fresh = () => {
    const k = `${run}-${++n}`;
    const record: TicketRecord = {
      id: `t-store-${k}`, eventId: `ev-store-${k}`, stallId: 'cocoa', laneId: null, number: 'C1', sequence: 1, status: 'waiting',
      joinedAt: '2026-12-19T18:00:00.000Z', calledAt: null, expiresAt: null, resolvedAt: null, version: 1, sessionId: `s-${k}`, proofHash: 'h',
    };
    return { k, base: record, ev: record.eventId, sid: record.sessionId };
  };

  test(`[${label}] store: create, get, list, find active`, async () => {
    const s = await makeStore();
    const { k, base, ev, sid } = fresh();
    await s.createTicket(base);
    assert.deepEqual(await s.getTicket(base.id), base);
    assert.equal(await s.getTicket('missing'), null);
    assert.deepEqual((await s.listStallTickets(ev, 'cocoa')).map((t) => t.id), [base.id]);
    assert.equal((await s.findActiveTicket(ev, sid))?.id, base.id);
    assert.equal(await s.findActiveTicket(ev, `${sid}-other`), null);
  });

  test(`[${label}] store: one active ticket per session, released on resolve`, async () => {
    const s = await makeStore();
    const { k, base, ev, sid } = fresh();
    await s.createTicket(base);
    await assert.rejects(s.createTicket({ ...base, id: `${base.id}-b`, sequence: 2, number: 'C2' }), code('ALREADY_ACTIVE'));
    await s.updateTicket({ ...base, status: 'cancelled', resolvedAt: '2026-12-19T18:01:00.000Z', version: 2 }, 1);
    assert.equal(await s.findActiveTicket(ev, sid), null);
    await s.createTicket({ ...base, id: `${base.id}-b`, sequence: 2, number: 'C2' });
  });

  test(`[${label}] store: conditional update and sequences`, async () => {
    const s = await makeStore();
    const { k, base, ev, sid } = fresh();
    await s.createTicket(base);
    await assert.rejects(s.updateTicket({ ...base, status: 'called', version: 3 }, 2), code('VERSION_CONFLICT'));
    await s.updateTicket({ ...base, status: 'called', version: 2 }, 1);
    assert.equal((await s.getTicket(base.id))?.status, 'called');
    const a = await s.nextSequence(ev, 'photos');
    const b = await s.nextSequence(ev, 'photos');
    assert.equal(a, 1);
    assert.equal(b, 2);
  });

  test(`[${label}] store: idempotency keeps the first result`, async () => {
    const s = await makeStore();
    const { k, base, ev, sid } = fresh();
    assert.equal(await s.getIdempotent(`r1-${k}`), null);
    assert.deepEqual(await s.putIdempotent(`r1-${k}`, { n: 1 }), { n: 1 });
    assert.deepEqual(await s.putIdempotent(`r1-${k}`, { n: 2 }), { n: 1 });
    assert.deepEqual(await s.getIdempotent(`r1-${k}`), { n: 1 });
  });
}

export function runQueueConformance(opts: QueueSuiteOptions): void {
  const { label, module: mod } = opts;
  const makeStore = opts.makeStore ?? (() => mod.createMemoryQueueStore());

  if (opts.pure !== false) {
    test(`[${label}] estimateWaitSeconds`, () => {
      assert.equal(mod.estimateWaitSeconds({ ahead: 2, openLanes: 1, serviceSeconds: 180 }), 360);
      assert.equal(mod.estimateWaitSeconds({ ahead: 1, openLanes: 1, serviceSeconds: 180 }), 180);
      assert.equal(mod.estimateWaitSeconds({ ahead: 3, openLanes: 2, serviceSeconds: 60 }), 120);
      assert.equal(mod.estimateWaitSeconds({ ahead: 2, openLanes: 1, serviceSeconds: 180, elapsedInServiceSeconds: 60 }), 300);
      assert.equal(mod.estimateWaitSeconds({ ahead: 0, openLanes: 1, serviceSeconds: 180 }), 0);
      assert.equal(mod.estimateWaitSeconds({ ahead: 2, openLanes: 0, serviceSeconds: 180 }), null);
    });

    test(`[${label}] adviseReturn`, () => {
      const ticket = { id: 't', eventId: 'e', stallId: STALL.cocoa, laneId: null, number: 'C24', sequence: 24, status: 'waiting' as const, joinedAt: QUEUE_SCENARIO.times.start, calledAt: null, expiresAt: null, resolvedAt: null, version: 1 };
      const base = { ticket, toActivitySeconds: 120, fromActivitySeconds: 120, bufferSeconds: 60, activityStallId: STALL.postcards, now: QUEUE_SCENARIO.times.start };
      const roam = mod.adviseReturn({ ...base, secondsAvailable: 360 });
      assert.equal(roam.kind, 'roam');
      assert.equal(roam.requiredSeconds, 300);
      assert.equal(roam.activityStallId, STALL.postcards);
      assert.equal(mod.adviseReturn({ ...base, secondsAvailable: 300 }).kind, 'roam');
      assert.equal(mod.adviseReturn({ ...base, secondsAvailable: 240 }).kind, 'stay');
      const back = mod.adviseReturn({ ...base, secondsAvailable: 180 });
      assert.equal(back.kind, 'return-now');
      assert.equal(back.requiredSeconds, 180);
      assert.equal(mod.adviseReturn({ ...base, secondsAvailable: null }).kind, 'unavailable');
      assert.equal(mod.adviseReturn({ ...base, secondsAvailable: 0, ticket: { ...ticket, status: 'called', calledAt: QUEUE_SCENARIO.times.called, expiresAt: QUEUE_SCENARIO.times.invalid } }).kind, 'go-to-counter');
      assert.equal(mod.adviseReturn({ ...base, secondsAvailable: 100, ticket: { ...ticket, status: 'redeemed' } }).kind, 'unavailable');
      for (const a of [roam, back]) assert.ok(typeof a.reason === 'string' && a.reason.length > 0);
    });

    test(`[${label}] hashProof is SHA-256 hex`, async () => {
      const h = await mod.hashProof(QUEUE_SCENARIO_PROOFS.C24);
      assert.equal(h, createHash('sha256').update(QUEUE_SCENARIO_PROOFS.C24, 'utf8').digest('hex'));
      assert.equal(h, await mod.hashProof(QUEUE_SCENARIO_PROOFS.C24));
      assert.notEqual(h, await mod.hashProof(QUEUE_SCENARIO_PROOFS.C23));
    });
  }

  async function setup(): Promise<{ engine: QueueEngine; clock: ManualClock; store: QueueStore }> {
    const store = await makeStore();
    await seedQueueScenario(mod, store);
    const clock = createManualClock(QUEUE_SCENARIO.times.start);
    const engine = mod.createQueueEngine({ event: makeWinterMarketEvent(QUEUE_SCENARIO.eventId), store, clock });
    return { engine, clock, store };
  }
  const ev = QUEUE_SCENARIO.eventId;

  test(`[${label}] scenario: C24 pass, roam then return-now, private fields hidden`, async () => {
    const { engine, clock } = await setup();
    const p = await engine.getPass(ev, 's-guest-24');
    assert.ok(p);
    assert.equal(p.ticket.number, 'C24');
    assert.equal(p.ahead, QUEUE_SCENARIO.expected.atStart.ahead);
    assert.equal(p.etaSeconds, QUEUE_SCENARIO.expected.atStart.etaSeconds);
    assert.equal(p.advice.kind, 'roam');
    assert.equal(p.advice.requiredSeconds, 300);
    assert.equal(p.serverTime, QUEUE_SCENARIO.times.start);
    const json = JSON.stringify(p);
    assert.ok(!json.includes('sessionId') && !json.includes('proofHash') && !json.includes('s-guest-24'), 'pass leaks private fields');
    clock.set(QUEUE_SCENARIO.times.returnNow);
    const p2 = await engine.getPass(ev, 's-guest-24');
    assert.equal(p2?.ahead, 1);
    assert.equal(p2?.etaSeconds, 180);
    assert.equal(p2?.advice.kind, 'return-now');
    assert.equal(await engine.getPass(ev, 'nobody'), null);
  });

  test(`[${label}] scenario: call, lane busy, redeem, call at 18:06, invalid at 18:08`, async () => {
    const { engine, clock } = await setup();
    clock.set(QUEUE_SCENARIO.times.returnNow);
    const c23 = await engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.cocoa1 });
    assert.equal(c23?.number, 'C23');
    assert.equal(c23?.status, 'called');
    await assert.rejects(engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.cocoa1 }), code('LANE_BUSY'));
    await assert.rejects(engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.photos1 }), code('WRONG_STALL'));
    await engine.redeem({ requestId: reqId(), ticketId: c23!.id, stallId: STALL.cocoa, proof: QUEUE_SCENARIO_PROOFS.C23 });

    clock.set(QUEUE_SCENARIO.times.called);
    const c24 = await engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.cocoa1 });
    assert.equal(c24?.number, 'C24');
    assert.equal(c24?.calledAt, QUEUE_SCENARIO.expected.atCalled.calledAt);
    assert.equal(c24?.expiresAt, QUEUE_SCENARIO.expected.atCalled.expiresAt);
    const p = await engine.getPass(ev, 's-guest-24');
    assert.equal(p?.advice.kind, 'go-to-counter');
    assert.equal(p?.ahead, 0);

    clock.set('2026-12-19T18:07:00.000Z');
    await assert.rejects(engine.expire({ requestId: reqId(), ticketId: c24!.id, stallId: STALL.cocoa }), code('INVALID_TRANSITION'));
    clock.set(QUEUE_SCENARIO.times.invalid);
    await assert.rejects(engine.redeem({ requestId: reqId(), ticketId: c24!.id, stallId: STALL.cocoa, proof: QUEUE_SCENARIO_PROOFS.C24 }), code('EXPIRED'));
    const expired = await engine.expire({ requestId: reqId(), ticketId: c24!.id, stallId: STALL.cocoa });
    assert.equal(expired.status, 'expired');
    assert.equal(await engine.getPass(ev, 's-guest-24'), null);

    // Next guest may be called once.
    const j = await engine.join({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, sessionId: 's-new' });
    const next = await engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.cocoa1 });
    assert.equal(next?.id, j.pass.ticket.id);
    await assert.rejects(engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.cocoa1 }), code('LANE_BUSY'));
  });

  test(`[${label}] join: numbering, one active per session, idempotent retry`, async () => {
    const { engine } = await setup();
    const r = reqId();
    const j = await engine.join({ requestId: r, eventId: ev, stallId: STALL.cocoa, sessionId: 's-a' });
    assert.equal(j.pass.ticket.number, 'C25');
    assert.equal(j.pass.ticket.status, 'waiting');
    assert.ok(typeof j.proof === 'string' && j.proof.length >= 16, 'proof should be at least 16 chars');
    assert.equal(j.pass.ahead, 3);
    const again = await engine.join({ requestId: r, eventId: ev, stallId: STALL.cocoa, sessionId: 's-a' });
    assert.deepEqual(again, j);
    await assert.rejects(engine.join({ requestId: reqId(), eventId: ev, stallId: STALL.photos, sessionId: 's-a' }), code('ALREADY_ACTIVE'));
    await assert.rejects(engine.join({ requestId: reqId(), eventId: ev, stallId: 'nope', sessionId: 's-b' }), code('NOT_FOUND'));
    await assert.rejects(engine.join({ requestId: reqId(), eventId: ev, stallId: STALL.postcards, sessionId: 's-b' }), code('BAD_REQUEST'));
  });

  test(`[${label}] redeem: wrong stall, wrong proof, one winner, idempotent retry`, async () => {
    const { engine } = await setup();
    const c23 = await engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.cocoa1 });
    const id = c23!.id;
    await assert.rejects(engine.redeem({ requestId: reqId(), ticketId: id, stallId: STALL.photos, proof: QUEUE_SCENARIO_PROOFS.C23 }), code('WRONG_STALL'));
    await assert.rejects(engine.redeem({ requestId: reqId(), ticketId: id, stallId: STALL.cocoa, proof: 'wrong-proof' }), code('INVALID_PROOF'));
    const r1 = reqId();
    const results = await Promise.allSettled([
      engine.redeem({ requestId: r1, ticketId: id, stallId: STALL.cocoa, proof: QUEUE_SCENARIO_PROOFS.C23 }),
      engine.redeem({ requestId: reqId(), ticketId: id, stallId: STALL.cocoa, proof: QUEUE_SCENARIO_PROOFS.C23 }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(ok.length, 1, 'exactly one redeem wins');
    assert.equal(bad.length, 1);
    code('INVALID_TRANSITION')(bad[0]!.reason);
    // Retrying the winning request id returns the same ticket, if r1 was the winner.
    if (results[0]!.status === 'fulfilled') {
      const again = await engine.redeem({ requestId: r1, ticketId: id, stallId: STALL.cocoa, proof: QUEUE_SCENARIO_PROOFS.C23 });
      assert.deepEqual(again, results[0]!.value);
    }
    await assert.rejects(engine.redeem({ requestId: reqId(), ticketId: 'missing', stallId: STALL.cocoa, proof: 'xxxx' }), code('NOT_FOUND'));
  });

  test(`[${label}] cancel: owner only, frees the session`, async () => {
    const { engine } = await setup();
    const pass = await engine.getPass(ev, 's-guest-24');
    await assert.rejects(engine.cancel({ requestId: reqId(), ticketId: pass!.ticket.id, sessionId: 's-guest-23' }), code('FORBIDDEN'));
    const c = await engine.cancel({ requestId: reqId(), ticketId: pass!.ticket.id, sessionId: 's-guest-24' });
    assert.equal(c.status, 'cancelled');
    await assert.rejects(engine.cancel({ requestId: reqId(), ticketId: pass!.ticket.id, sessionId: 's-guest-24' }), code('INVALID_TRANSITION'));
    const j = await engine.join({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, sessionId: 's-guest-24' });
    assert.equal(j.pass.ticket.status, 'waiting');
  });

  test(`[${label}] queueCounts`, async () => {
    const { engine } = await setup();
    await engine.callNext({ requestId: reqId(), eventId: ev, stallId: STALL.cocoa, laneId: LANE.cocoa1 });
    const counts = await engine.queueCounts(ev);
    const cocoa = counts.find((c) => c.stallId === STALL.cocoa);
    assert.deepEqual(cocoa && { waiting: cocoa.waiting, called: cocoa.called }, { waiting: 1, called: 1 });
    assert.equal(cocoa?.servingWorkers, 1);
    assert.equal(cocoa?.serviceSeconds, 180);
    assert.ok(counts.some((c) => c.stallId === STALL.photos));
    assert.ok(!counts.some((c) => c.stallId === STALL.postcards), 'activity stalls have no queue');
  });

  // Contract rev 1.1 (additive). Marked todo until the queue package implements proofSecret;
  // the lead removes `todo` when that PR merges.
  test(`[${label}] proofSecret derivation is stable across engines (PROOF_FORMAT)`, { todo: opts.proofSecretTodo ?? true }, async () => {
    const v = PROOF_VECTOR;
    const expected = crockfordEncode(new Uint8Array(createHmac('sha256', v.proofSecret).update(`${v.ticketId}|${v.sessionId}|${v.requestId}`, 'utf8').digest().subarray(0, 10)));
    assert.equal(expected.length, 16);
    assert.ok([...expected].every((c) => CROCKFORD_ALPHABET.includes(c)));
    const store = await makeStore();
    const event = makeWinterMarketEvent(QUEUE_SCENARIO.eventId);
    const clock = createManualClock(QUEUE_SCENARIO.times.start);
    const a = mod.createQueueEngine({ event, store, clock, newId: () => v.ticketId, proofSecret: v.proofSecret });
    const r = await a.join({ requestId: v.requestId, eventId: event.id, stallId: STALL.cocoa, sessionId: v.sessionId });
    assert.equal(r.proof, expected);
    // A second engine (as in another process) sharing the store reproduces the same proof on retry.
    const b = mod.createQueueEngine({ event, store, clock, newId: () => 'unused', proofSecret: v.proofSecret });
    assert.equal((await b.join({ requestId: v.requestId, eventId: event.id, stallId: STALL.cocoa, sessionId: v.sessionId })).proof, expected);
  });
}
