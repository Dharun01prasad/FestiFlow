import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_TICKET_STATUSES,
  CONTRACT_VERSION,
  FestiError,
  QUEUE_SCENARIO,
  REPLAY_SCENARIOS,
  ROUTES,
  TICKET_TRANSITIONS,
  addSeconds,
  buildPath,
  createManualClock,
  isFestiError,
  isIsoUtc,
  makeWinterMarketEvent,
  matchPath,
  notImplemented,
  parseCompareBody,
  parseObservationBody,
  parseRedeemBody,
} from '../src/index.ts';

test('contract version is 1', () => {
  assert.equal(CONTRACT_VERSION, 1);
});

test('venue fixture is internally consistent', () => {
  const ev = makeWinterMarketEvent();
  const zoneIds = new Set(ev.zones.map((z) => z.id));
  const laneIds = new Set(ev.lanes.map((l) => l.id));
  for (const s of ev.stalls) {
    assert.ok(zoneIds.has(s.zoneId), `stall ${s.id} zone`);
    for (const l of s.laneIds) assert.ok(laneIds.has(l), `stall ${s.id} lane ${l}`);
  }
  for (const w of ev.walkingTimes) {
    assert.ok(zoneIds.has(w.fromZoneId) && zoneIds.has(w.toZoneId));
    assert.ok(w.seconds > 0);
  }
  assert.equal(ev.stalls.filter((s) => s.kind === 'queue').length, 2, 'two staffed queues');
  assert.equal(ev.stalls.filter((s) => s.kind === 'activity').length, 1, 'one indoor activity');
  assert.ok(ev.zones.some((z) => z.kind === 'stage'));
  assert.equal(ev.callWindowSeconds, 120);
  assert.equal(makeWinterMarketEvent('other').stalls[0]!.eventId, 'other');
});

test('ticket transitions match the lifecycle', () => {
  assert.deepEqual(TICKET_TRANSITIONS.waiting, ['called', 'cancelled']);
  assert.deepEqual(TICKET_TRANSITIONS.called, ['redeemed', 'cancelled', 'expired']);
  assert.deepEqual(TICKET_TRANSITIONS.redeemed, []);
  assert.deepEqual([...ACTIVE_TICKET_STATUSES], ['waiting', 'called']);
});

test('queue scenario arithmetic', () => {
  const ev = makeWinterMarketEvent();
  const walk = (a: string, b: string) => ev.walkingTimes.find((w) => w.fromZoneId === a && w.toZoneId === b)!.seconds;
  const there = walk('z-cocoa', 'z-postcards');
  const back = walk('z-postcards', 'z-cocoa');
  assert.equal(there + back + ev.returnBufferSeconds, QUEUE_SCENARIO.expected.atStart.requiredSeconds);
  assert.equal(back + ev.returnBufferSeconds, QUEUE_SCENARIO.expected.atReturnNow.requiredSeconds);
  assert.equal(QUEUE_SCENARIO.expected.atStart.etaSeconds, 2 * QUEUE_SCENARIO.serviceSeconds);
  assert.equal(addSeconds(QUEUE_SCENARIO.times.called, ev.callWindowSeconds), QUEUE_SCENARIO.times.invalid);
});

test('replay expectations follow ceil(demand/workers)*service, tie keeps baseline', () => {
  const ev = makeWinterMarketEvent();
  for (const sc of REPLAY_SCENARIOS) {
    const base = sc.expected.results.find((r) => r.planId === sc.request.baselinePlanId)!;
    let best = base;
    for (const r of sc.expected.results) {
      const plan = sc.request.plans.find((p) => p.id === r.planId)!;
      assert.ok(Object.values(plan.workers).reduce((a, b) => a + b, 0) <= ev.trainedWorkers);
      for (const st of r.stalls) {
        const q = sc.request.snapshot.queues.find((x) => x.stallId === st.stallId)!;
        assert.equal(st.demand, q.waiting + q.called);
        assert.equal(st.clearSeconds, Math.ceil(st.demand / st.workers) * st.serviceSeconds, `${sc.name} ${r.planId} ${st.stallId}`);
      }
      assert.equal(r.clearSeconds, Math.max(...r.stalls.map((s) => s.clearSeconds!)));
      assert.equal(r.benefitSeconds, base.clearSeconds! - r.clearSeconds!);
      if (r.clearSeconds! < best.clearSeconds!) best = r;
    }
    assert.equal(sc.expected.recommendedPlanId, best.planId, sc.name);
    assert.equal(sc.expected.version, sc.request.snapshot.version);
  }
  assert.equal(REPLAY_SCENARIOS[0]!.expected.recommendedPlanId, 'plan-3-1');
  assert.equal(REPLAY_SCENARIOS[1]!.expected.recommendedPlanId, 'plan-2-2', 'comparison reverses');
  assert.equal(REPLAY_SCENARIOS[2]!.expected.tie, true);
});

test('routes build and match', () => {
  assert.equal(buildPath(ROUTES.redeem.path, { ticketId: 't 1' }), '/tickets/t%201/redeem');
  assert.deepEqual(matchPath(ROUTES.callNext.path, '/stalls/cocoa/next'), { stallId: 'cocoa' });
  assert.equal(matchPath(ROUTES.callNext.path, '/stalls/cocoa'), null);
  assert.throws(() => buildPath(ROUTES.redeem.path, {}));
});

test('validators reject coordinates and bad input', () => {
  assert.throws(() => parseObservationBody({ zoneId: 'z-cocoa', observedAt: '2026-12-19T18:00:00Z', lat: 1 }), /Coordinates/);
  assert.deepEqual(parseObservationBody({ zoneId: 'z-cocoa', observedAt: '2026-12-19T18:00:00Z' }), { zoneId: 'z-cocoa', observedAt: '2026-12-19T18:00:00Z' });
  assert.throws(() => parseRedeemBody({}), (e: unknown) => isFestiError(e) && e.code === 'BAD_REQUEST');
  assert.throws(() => parseCompareBody({ baselinePlanId: 'x', plans: [{ id: 'y', label: 'y', workers: {} }] }), /baselinePlanId/);
});

test('clock and placeholders', () => {
  const c = createManualClock('2026-12-19T18:00:00.000Z');
  c.advanceSeconds(90);
  assert.equal(c.now().toISOString(), '2026-12-19T18:01:30.000Z');
  assert.ok(isIsoUtc('2026-12-19T18:00:00.000Z'));
  assert.ok(!isIsoUtc('2026-12-19 18:00'));
  assert.throws(() => notImplemented('x'), (e: unknown) => e instanceof FestiError && e.code === 'NOT_IMPLEMENTED');
});

test('crockfordEncode: 10 bytes -> 16 characters, MSB first', async () => {
  const { crockfordEncode, CROCKFORD_ALPHABET } = await import('../src/index.ts');
  assert.equal(crockfordEncode(new Uint8Array(10)), '0000000000000000');
  assert.equal(crockfordEncode(new Uint8Array(10).fill(255)), 'ZZZZZZZZZZZZZZZZ');
  assert.equal(crockfordEncode(new Uint8Array([0b00001000, 0b01000000, 0, 0, 0])), '11000000');
  assert.equal(CROCKFORD_ALPHABET.length, 32);
  assert.ok(!/[ILOU]/.test(CROCKFORD_ALPHABET));
});
