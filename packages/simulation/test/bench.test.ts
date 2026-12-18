import assert from 'node:assert/strict';
import { cpus, platform, arch } from 'node:os';
import { test } from 'node:test';
import { makeWinterMarketEvent, SURGE_CONFIG } from '@festiflow/contracts';
import { benchmarkSimulation, simulate } from '../src/index.ts';

test('rehearsal benchmark uses fixed demand and a monotonic clock', t => {
  const event = makeWinterMarketEvent();
  const runs = Number(process.env.FESTIFLOW_BENCH_RUNS ?? 3);
  const result = benchmarkSimulation(event, runs, () => performance.now());
  assert.equal(result.frameCount, 361);
  assert.equal(result.visitorCount, 1000);
  assert.ok(result.simulateMs.p95 >= result.simulateMs.p50);
  assert.ok(result.comparePlansMs.p95 >= result.comparePlansMs.p50);
  assert.equal(result.plans.length, 2);
  for (const p of result.plans) {
    assert.equal(p.admitted, p.travelling + p.waiting + p.serving + p.completed + p.stranded);
    assert.equal(p.stranded, 0);
  }
  t.diagnostic(JSON.stringify({ node: process.version, platform: platform(), arch: arch(),
    cpu: cpus()[0]?.model.trim(), ...result }));
  if (global.gc) {
    global.gc();
    const before = process.memoryUsage().heapUsed;
    const run = simulate(event, SURGE_CONFIG);
    global.gc();
    const delta = process.memoryUsage().heapUsed - before;
    t.diagnostic(`Approximate retained heap delta for ${run.frames.length} frames: ${delta} bytes`);
    assert.equal(Buffer.byteLength(JSON.stringify(run.frames)), result.frameJsonBytes.total);
  }
});
