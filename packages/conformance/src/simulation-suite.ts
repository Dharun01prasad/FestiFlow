/**
 * Simulation conformance suite. Runs against any SimulationModule.
 * OWNER: lead. Workers may read and run it; changes go through the lead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAN_2_2,
  PLAN_3_1 as PLAN_3_1_FIXTURE,
  REPLAY_SCENARIOS,
  STALL,
  SURGE_CONFIG,
  VENUE_BOUNDS,
  ZONE,
  isFestiError,
  makeWinterMarketEvent,
} from '@festiflow/contracts';
import type { AgentState, SimulationModule } from '@festiflow/contracts';

export interface SimulationSuiteOptions {
  label: string;
  module: SimulationModule;
  /** Skip the full 1,000-agent run (e.g. for a fixture-only mock). */
  surge?: boolean;
  /** Upper bound for one 1,000-agent run in ms. */
  surgeBudgetMs?: number;
  /** Mark the rev 1.1 multi-plan tie clarification as todo for this module (default false). */
  multiTieTodo?: boolean;
}

export function runSimulationConformance(opts: SimulationSuiteOptions): void {
  const { label, module: sim } = opts;
  const event = makeWinterMarketEvent();

  for (const sc of REPLAY_SCENARIOS) {
    test(`[${label}] comparePlans: ${sc.name}`, () => {
      const { assumptions, ...core } = sim.comparePlans(event, structuredClone(sc.request));
      assert.deepEqual(core, sc.expected);
      assert.ok(Array.isArray(assumptions) && assumptions.length > 0 && assumptions.every((a) => typeof a === 'string' && a.length > 0));
    });
  }

  test(`[${label}] comparePlans: rejects plans over the trained workforce and mismatched events`, () => {
    const req = structuredClone(REPLAY_SCENARIOS[0]!.request);
    req.plans.push({ id: 'too-many', label: '4 + 2', workers: { [STALL.cocoa]: 4, [STALL.photos]: 2 } });
    assert.throws(() => sim.comparePlans(event, req), (e: unknown) => isFestiError(e) && e.code === 'BAD_REQUEST');
    const req2 = structuredClone(REPLAY_SCENARIOS[0]!.request);
    req2.eventId = 'another-event';
    assert.throws(() => sim.comparePlans(event, req2), (e: unknown) => isFestiError(e) && e.code === 'BAD_REQUEST');
  });

  test(`[${label}] comparePlans: unstaffed demand never clears`, () => {
    const req = structuredClone(REPLAY_SCENARIOS[0]!.request);
    req.plans = [PLAN_2_2, { id: 'all-cocoa', label: '4 cocoa', workers: { [STALL.cocoa]: 4 } }];
    const out = sim.comparePlans(event, req);
    const allCocoa = out.results.find((r) => r.planId === 'all-cocoa')!;
    assert.equal(allCocoa.clearSeconds, null);
    assert.equal(allCocoa.benefitSeconds, null);
    assert.equal(allCocoa.stalls.find((s) => s.stallId === STALL.photos)?.clearSeconds, null);
    assert.equal(out.recommendedPlanId, PLAN_2_2.id);
  });

  test(`[${label}] comparePlans: never recommends a slower plan when alternatives tie (rev 1.1)`, { todo: opts.multiTieTodo ?? false }, () => {
    const req = structuredClone(REPLAY_SCENARIOS[0]!.request);
    req.plans = [PLAN_2_2, { ...PLAN_3_1_FIXTURE }, { ...PLAN_3_1_FIXTURE, id: 'plan-3-1-copy', label: 'copy' }];
    const out = sim.comparePlans(event, req);
    assert.equal(out.recommendedPlanId, PLAN_3_1_FIXTURE.id, 'first fastest plan in request order');
    assert.equal(out.tie, true);
    const req2 = structuredClone(REPLAY_SCENARIOS[2]!.request);
    assert.equal(sim.comparePlans(event, req2).recommendedPlanId, PLAN_2_2.id, 'baseline kept when it ties for fastest');
  });

  test(`[${label}] walkingSeconds: direct, multi-hop, same zone, unreachable`, () => {
    assert.equal(sim.walkingSeconds(event, ZONE.cocoa, ZONE.postcards), 120);
    assert.equal(sim.walkingSeconds(event, ZONE.stage, ZONE.postcards), 210);
    assert.equal(sim.walkingSeconds(event, ZONE.cocoa, ZONE.cocoa), 0);
    assert.equal(sim.walkingSeconds(event, ZONE.cocoa, 'z-nowhere'), null);
  });

  test(`[${label}] snapshotFromFrame aggregates without positions`, () => {
    const agents: AgentState[] = [
      { id: 0, x: 12, y: 5, zoneId: ZONE.cocoa, activity: 'queueing', targetStallId: STALL.cocoa },
      { id: 1, x: 13, y: 5, zoneId: ZONE.cocoa, activity: 'queueing', targetStallId: STALL.cocoa },
      { id: 2, x: 45, y: 5, zoneId: ZONE.photos, activity: 'queueing', targetStallId: STALL.photos },
      { id: 3, x: 30, y: 15, zoneId: ZONE.plaza, activity: 'walking', targetStallId: STALL.photos },
    ];
    const snap = sim.snapshotFromFrame(event, SURGE_CONFIG, { tSeconds: 60, agents }, 13);
    assert.equal(snap.eventId, event.id);
    assert.equal(snap.version, 13);
    assert.equal(snap.source, 'rehearsal');
    assert.equal(snap.seed, SURGE_CONFIG.seed);
    assert.equal(snap.sampledAt, '2026-12-19T19:31:00.000Z');
    assert.deepEqual(snap.queues, [
      { stallId: STALL.cocoa, waiting: 2, called: 0, servingWorkers: 2, serviceSeconds: 60, serviceSecondsSource: 'assumed' },
      { stallId: STALL.photos, waiting: 1, called: 0, servingWorkers: 2, serviceSeconds: 60, serviceSecondsSource: 'assumed' },
    ]);
    assert.deepEqual(snap.zones.map((z) => z.zoneId), event.zones.map((z) => z.id));
    assert.ok(snap.zones.every((z) => z.basis === 'synthetic'));
    assert.equal(snap.zones.find((z) => z.zoneId === ZONE.cocoa)?.count, 2);
    assert.equal(snap.zones.find((z) => z.zoneId === ZONE.stage)?.count, 0);
    assert.ok(!JSON.stringify(snap).includes('"x"'), 'snapshot must not carry positions');
  });

  if (opts.surge !== false) {
    test(`[${label}] simulate: 1,000 agents, deterministic, bounded, rehearsal-labelled`, () => {
      const t0 = performance.now();
      const run = sim.simulate(event, SURGE_CONFIG);
      const ms = performance.now() - t0;
      assert.ok(ms < (opts.surgeBudgetMs ?? 5000), `surge took ${ms.toFixed(0)} ms`);
      assert.equal(run.eventId, event.id);
      assert.equal(run.frames.length, SURGE_CONFIG.durationSeconds / SURGE_CONFIG.tickSeconds + 1);
      run.frames.forEach((f, i) => {
        assert.equal(f.tSeconds, i * SURGE_CONFIG.tickSeconds);
        assert.equal(f.agents.length, SURGE_CONFIG.visitorCount);
        assert.equal(f.snapshot.version, i + 1);
        assert.equal(f.snapshot.source, 'rehearsal');
        assert.equal(f.snapshot.seed, SURGE_CONFIG.seed);
      });
      for (const f of [run.frames[0]!, run.frames[60]!, run.frames.at(-1)!]) {
        for (const a of f.agents) {
          assert.ok(a.x >= 0 && a.x <= VENUE_BOUNDS.width && a.y >= 0 && a.y <= VENUE_BOUNDS.height, `agent ${a.id} out of bounds`);
        }
      }
      const peak = Math.max(...run.frames.map((f) => f.snapshot.queues.reduce((s, q) => s + q.waiting, 0)));
      assert.ok(peak > 0, 'some agents should queue during the surge');

      const again = sim.simulate(event, SURGE_CONFIG);
      assert.deepEqual(again.frames[120], run.frames[120], 'same seed must reproduce frames');
      const other = sim.simulate(event, { ...SURGE_CONFIG, seed: 7 });
      assert.notDeepEqual(other.frames[120]!.agents, run.frames[120]!.agents, 'different seed should differ');
    });
  }
}
