import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_2_2, PLAN_3_1, REPLAY_SCENARIOS, makeWinterMarketEvent } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { clearSeconds, pairedSeries, remainingAt } from '../src/lib/paired.ts';

test('drain model matches comparePlans clear times for every replay scenario', () => {
  const event = makeWinterMarketEvent();
  for (const sc of REPLAY_SCENARIOS) {
    const cmp = simulationModule.comparePlans(event, { ...sc.request, plans: [PLAN_2_2, PLAN_3_1] });
    const series = pairedSeries(sc.request.snapshot, [PLAN_2_2, PLAN_3_1]);
    for (const s of series) {
      assert.equal(s.clearSeconds, cmp.results.find((r) => r.planId === s.planId)!.clearSeconds, `${sc.name} ${s.planId}`);
      const clearMinute = s.clearSeconds! / 60;
      assert.equal(s.points.find((p) => p.minute === clearMinute)!.waiting, 0);
      assert.ok(s.points.find((p) => p.minute === clearMinute - 1)!.waiting > 0);
    }
  }
});

test('the paired comparison reverses between 60/20 and 40/40', () => {
  const [a, b] = REPLAY_SCENARIOS;
  const sa = pairedSeries(a!.request.snapshot, [PLAN_2_2, PLAN_3_1]);
  const sb = pairedSeries(b!.request.snapshot, [PLAN_2_2, PLAN_3_1]);
  assert.ok(sa[1]!.clearSeconds! < sa[0]!.clearSeconds!, '60/20: 3+1 faster');
  assert.ok(sb[0]!.clearSeconds! < sb[1]!.clearSeconds!, '40/40: 2+2 faster');
});

test('edge cases', () => {
  assert.equal(remainingAt(10, 0, 60, 6000), 10);
  assert.equal(clearSeconds(10, 0, 60), null);
  assert.equal(clearSeconds(0, 0, 60), 0);
  assert.equal(remainingAt(5, 2, 60, 59), 5);
  assert.equal(remainingAt(5, 2, 60, 120), 1);
});
