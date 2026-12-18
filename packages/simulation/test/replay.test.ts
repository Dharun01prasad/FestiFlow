import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_2_2, PLAN_3_1, REPLAY_SCENARIOS, SURGE_CONFIG, ZONE, makeWinterMarketEvent } from '@festiflow/contracts';
import {
  benchmarkSimulation, comparePlans, frameAt, pairedReplay, pairedSurge, simulate,
  summarizeTrace, totalsAt, visitorTrace,
} from '../src/index.ts';

const event = makeWinterMarketEvent();
const plans = [PLAN_2_2, PLAN_3_1];
const config = SURGE_CONFIG;

test('paired minute curves reproduce all fixture clearances and keep each queue balanced', t => {
  for (const { request } of REPLAY_SCENARIOS) {
    const demand = Object.fromEntries(request.snapshot.queues.map(q => [q.stallId, q.waiting]));
    const comparison = comparePlans(event, request);
    const start = performance.now();
    const pair = pairedReplay(event, config.seed, plans, { demand });
    const ms = performance.now() - start;
    t.diagnostic(`${Object.values(demand).join('/')} paired replay: ${ms.toFixed(3)} ms`);
    assert.ok(ms < 50);
    assert.deepEqual(pair, pairedReplay(event, config.seed, plans, { demand }));
    assert.equal(pair.source, 'rehearsal');
    for (const [i, result] of pair.results.entries()) {
      assert.equal(result.clearSeconds, comparison.results[i]!.clearSeconds);
      assert.equal(result.minutes.length, 41);
      for (const { minute, stalls } of result.minutes) {
        for (const s of stalls) {
          const n = demand[s.stallId]!;
          const workers = plans[i]!.workers[s.stallId]!;
          assert.equal(s.completed, Math.min(n, minute * workers));
          assert.equal(s.waiting, Math.max(0, n - (minute + 1) * workers));
          assert.equal(s.waiting + s.serving + s.completed, n);
        }
      }
    }
  }
});

test('staggered arrival seconds, unstaffed demand and zero-demand queues', () => {
  const arrivals = [90, 60, 0];
  const options = { demand: { cocoa: arrivals }, serviceSeconds: { cocoa: 90, photos: 60 }, minutes: 2 };
  const result = pairedReplay(event, 1, [PLAN_2_2, { id: 'none', label: 'Closed', workers: {} }], options);
  const [base, closed] = result.results;
  assert.deepEqual(arrivals, [90, 60, 0]);
  assert.equal(base!.clearSeconds, 180);
  assert.equal(closed!.clearSeconds, null);
  assert.deepEqual(base!.minutes[2]!.stalls[0], { stallId: 'cocoa', waiting: 0, serving: 2, completed: 1 });
  assert.equal(closed!.minutes[1]!.stalls[0]!.waiting, 2);
  assert.equal(closed!.minutes[2]!.stalls[1]!.waiting, 0);
  assert.throws(() => pairedReplay(event, 1, plans, { demand: { missing: 3 } }), { code: 'BAD_REQUEST' });
  assert.throws(() => pairedReplay(event, 1, plans, { demand: { photos: [-1] } }), { code: 'BAD_REQUEST' });
  assert.throws(() => pairedReplay(event, 1, [PLAN_2_2, PLAN_2_2]), { code: 'BAD_REQUEST' });
});

test('same release, routes, travel and service samples for both plans, with no worker overlap', () => {
  const [a, b] = pairedSurge(event, config, plans);
  assert.ok(a && b);
  assert.deepEqual(a, visitorTrace(event, config));
  assert.deepEqual(a!.destinations, b!.destinations);
  const inputs = (v: typeof a) => v!.visitors.map(p =>
    [p.id, p.stallId, p.entrySeconds, p.travelSeconds, p.arrivalSeconds, p.serviceSeconds, p.dx, p.dy]);
  assert.deepEqual(inputs(a), inputs(b));
  assert.notDeepEqual(inputs(a), inputs(visitorTrace(event, { ...config, seed: 7 })));
  assert.notDeepEqual(a!.visitors, b!.visitors);
  for (const trace of [a!, b!]) {
    const free = new Map<string, number>();
    for (const v of trace.visitors) {
      assert.equal(v.completionSeconds, v.startSeconds! + v.serviceSeconds);
      assert.equal(v.waitSeconds, v.startSeconds! - v.arrivalSeconds!);
      if (v.worker === null) continue;
      const key = v.stallId + '/' + v.worker;
      assert.ok(v.startSeconds! >= (free.get(key) ?? 0));
      free.set(key, v.completionSeconds!);
    }
    const summary = summarizeTrace(trace, config.durationSeconds);
    assert.equal(totalsAt(trace, summary.clearSeconds!).completed, config.visitorCount);
    const waits = trace.visitors.filter(v => v.worker !== null).map(v => v.waitSeconds!).sort((x, y) => x - y);
    assert.equal(summary.p90WaitSeconds, waits[Math.ceil(0.9 * waits.length) - 1]);
    assert.ok(Math.abs(summary.meanWaitSeconds! - waits.reduce((x, y) => x + y, 0) / waits.length) < 1e-8);
  }
});

test('every sampled frame conserves visitors and matches the compact trace', () => {
  const trace = visitorTrace(event, config);
  const run = simulate(event, config);
  for (const frame of run.frames) {
    const totals = totalsAt(trace, frame.tSeconds);
    const n = totals.travelling + totals.waiting + totals.serving + totals.completed + totals.stranded;
    assert.equal(n, totals.admitted);
    assert.equal(n, 1000);
    assert.equal(frame.snapshot.queues.reduce((sum, q) => sum + q.waiting, 0), totals.waiting);
    assert.equal(frame.agents.filter(a => a.activity === 'leaving').length, totals.completed);
    assert.equal(frame.agents.filter(a => a.activity === 'walking').length, totals.travelling);
    assert.equal(frame.agents.filter(a => a.activity === 'served' || a.activity === 'browsing').length, totals.serving);
  }
  assert.equal(frameAt(run, 30, 2), run.frames[12]);
  assert.equal(frameAt(run, 100, 0, 60), run.frames[12]);
  assert.equal(frameAt(run, 2, 1, 60), run.frames[12]);
  assert.equal(frameAt(run, 0), run.frames[0]);
  assert.equal(frameAt(run, 2000), run.frames.at(-1));
  assert.throws(() => frameAt(run, 0, -1), { code: 'BAD_REQUEST' });
});

test('disconnected paths keep stranded visitors separate; reachable unstaffed demand waits', () => {
  const isolated = { ...event, walkingTimes: event.walkingTimes.filter(w => w.fromZoneId !== ZONE.stage) };
  const trace = visitorTrace(isolated, config);
  const report = summarizeTrace(trace, 1800);
  assert.equal(report.stranded, 1000);
  assert.equal(report.clearSeconds, null);
  assert.equal(report.p90WaitSeconds, null);
  assert.equal(report.meanWaitSeconds, null);
  assert.deepEqual(report.disconnectedStallIds, ['cocoa', 'photos', 'postcards']);
  const unstaffed = visitorTrace(event, { ...config, plan: { ...config.plan, workers: {} } });
  assert.ok(totalsAt(unstaffed, 1800).waiting > 0);
  assert.equal(totalsAt(unstaffed, 1800).stranded, 0);
  const empty = summarizeTrace(visitorTrace(event, { ...config, visitorCount: 0 }), 0);
  assert.equal(empty.clearSeconds, 0);
  assert.equal(empty.waitSamples, 0);
  assert.throws(() => benchmarkSimulation(event, 0, () => 0), { code: 'BAD_REQUEST' });
});
