import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWinterMarketEvent, REPLAY_SCENARIOS, SURGE_CONFIG, ZONE } from '@festiflow/contracts';
import { comparePlans, countsAtMinute, estimateServiceSeconds, outingFits, scheduleLine, simulate } from '../src/index.ts';

const event = makeWinterMarketEvent();
const request = () => structuredClone(REPLAY_SCENARIOS[0]!.request);
const arrivals = (n: number) => Array.from({ length: n }, (_, id) => ({ id, arrivalSeconds: 0, serviceSeconds: 60 }));

test('all fixtures agree with independent FIFO schedules for every stall and repeat exactly', () => {
  for (const { request: input, expected } of REPLAY_SCENARIOS) {
    const copy = structuredClone(input);
    const out = comparePlans(event, input);
    const { assumptions, ...core } = out;
    assert.deepEqual(core, expected);
    assert.deepEqual(input, copy);
    assert.deepEqual(comparePlans(event, input), out);
    assert.ok(assumptions.some(s => s.includes('assumed')));
    for (const plan of out.results) for (const stall of plan.stalls) {
      const line = scheduleLine(arrivals(stall.demand), stall.workers);
      assert.equal(stall.clearSeconds, line.clearSeconds);
      assert.deepEqual(countsAtMinute(line, line.clearSeconds! / 60),
        { waiting: 0, serving: 0, completed: stall.demand });
    }
  }
});

test('earliest worker, stable FIFO, unequal durations, late arrival and exact service boundaries', () => {
  const line = scheduleLine([[5, 200, 20], [3, 0, 120], [1, 0, 60], [2, 0, 60], [4, 90, 30]]
    .map(([id, arrival, duration]) => ({ id: id!, arrivalSeconds: arrival!, serviceSeconds: duration! })), 2);
  assert.deepEqual(line.visits.map(v => [v.id, v.worker, v.startSeconds, v.completionSeconds, v.waitSeconds]), [
    [3, 0, 0, 120, 0], [1, 1, 0, 60, 0], [2, 1, 60, 120, 60], [4, 0, 120, 150, 30], [5, 1, 200, 220, 0],
  ]);
  assert.equal(line.clearSeconds, 220);
  assert.deepEqual(countsAtMinute(line, 1), { waiting: 0, serving: 2, completed: 1 });
  assert.deepEqual(countsAtMinute(line, 2), { waiting: 0, serving: 1, completed: 3 });
});

test('paused or unstaffed queues wait indefinitely, empty lines clear immediately', () => {
  for (const line of [scheduleLine(arrivals(3), 0), scheduleLine(arrivals(3), 2, true)]) {
    assert.equal(line.feasible, false);
    assert.equal(line.clearSeconds, null);
    assert.ok(line.visits.every(v => v.waitSeconds === null && v.worker === null));
    assert.equal(countsAtMinute(line, 30).waiting, 3);
  }
  assert.equal(scheduleLine([], 0, true).clearSeconds, 0);
  const req = request();
  for (const q of req.snapshot.queues) q.waiting = 0;
  req.plans[0]!.workers = {};
  const out = comparePlans(event, req);
  assert.equal(out.tie, true);
  assert.ok(out.results.every(r => r.clearSeconds === 0));
});

test('live comparison uses called demand, labels reopening and preserves the envelope and plan order', () => {
  const req = request();
  req.plans.reverse();
  req.plans[1]!.workers = { cocoa: 2 };
  Object.assign(req.snapshot, { source: 'live', seed: null });
  Object.assign(req.snapshot.queues[1]!, { waiting: 0, called: 5, servingWorkers: 0, serviceSecondsSource: 'observed' });
  const out = comparePlans(event, req);
  assert.equal(out.seed, null);
  assert.equal(out.source, 'live');
  assert.equal(out.sampledAt, req.snapshot.sampledAt);
  assert.equal(out.results[0]!.stalls[1]!.demand, 5);
  assert.equal(out.results[1]!.clearSeconds, null);
  assert.equal(out.recommendedPlanId, req.plans[0]!.id);
  assert.ok(out.assumptions.some(s => s.includes('observed')));
  assert.ok(out.assumptions.some(s => s.includes('reopening')));
  assert.deepEqual(JSON.parse(JSON.stringify(out)), out);
});

test('invalid counts, overflow and invalid service durations fail explicitly', () => {
  for (const value of [0, -1, NaN, Infinity, Number.MAX_VALUE]) {
    const req = request();
    req.snapshot.queues[0]!.serviceSeconds = value;
    assert.throws(() => comparePlans(event, req), { code: 'BAD_REQUEST' });
  }
  for (const value of [-1, 0.5, NaN, Infinity]) {
    const req = request();
    req.plans[0]!.workers.cocoa = value;
    assert.throws(() => comparePlans(event, req), { code: 'BAD_REQUEST' });
  }
});

test('median resists outliers and limited history is explicitly assumed', () => {
  assert.deepEqual(estimateServiceSeconds(180, [90, 91]), { serviceSeconds: 180, serviceSecondsSource: 'assumed' });
  assert.deepEqual(estimateServiceSeconds(180, [500, 100, 90, 80]), { serviceSeconds: 95, serviceSecondsSource: 'observed' });
  assert.throws(() => estimateServiceSeconds(180, [0]), { code: 'BAD_REQUEST' });
});

test('C24 postcard outing includes both directed walks, the activity and the return buffer', () => {
  assert.equal(outingFits(event, ZONE.cocoa, ZONE.postcards, 360, 60), true);
  assert.equal(outingFits(event, ZONE.cocoa, ZONE.postcards, 359, 60), false);
  assert.equal(outingFits(event, ZONE.cocoa, ZONE.postcards, 180), false);
  assert.equal(outingFits(event, ZONE.cocoa, ZONE.postcards, null), false);
  const oneWay = { ...event, walkingTimes: event.walkingTimes.filter(e => e.fromZoneId !== ZONE.postcards) };
  assert.equal(outingFits(oneWay, ZONE.cocoa, ZONE.postcards, 360), false);
});

test('seeded surge within 2 s, independent of rendering interval', t => {
  const start = performance.now();
  const run = simulate(event, SURGE_CONFIG);
  const ms = performance.now() - start;
  t.diagnostic(`1,000 visitors, 361 frames: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 2000);
  const coarse = simulate(event, { ...SURGE_CONFIG, tickSeconds: 60 });
  coarse.frames.forEach((f, i) => assert.deepEqual(f.agents, run.frames[i * 12]!.agents));
  const snapshot = coarse.frames[2]!.snapshot;
  assert.equal(comparePlans(event, { ...request(), snapshot }).source, 'rehearsal');
  assert.throws(() => simulate(event, { ...SURGE_CONFIG, tickSeconds: 0 }), { code: 'BAD_REQUEST' });
});
