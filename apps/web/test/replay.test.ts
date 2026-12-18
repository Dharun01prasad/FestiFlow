import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SURGE_CONFIG, makeWinterMarketEvent } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { advance, packRun, positionsAt, sampleAt, summaryAt } from '../src/lib/replay.ts';
import { DEFAULT_CAMERA, clampCamera, panBy, toScreen, transformFor, zoomAt } from '../src/lib/camera.ts';

const event = makeWinterMarketEvent();
const run = simulationModule.simulate(event, SURGE_CONFIG);
const packed = packRun(run);

test('packing keeps every frame, agent and aggregate', () => {
  assert.equal(packed.frameCount, run.frames.length);
  assert.equal(packed.agentCount, 1000);
  const f = run.frames[100]!;
  assert.equal(packed.xy[(100 * 1000 + 7) * 2], Math.fround(f.agents[7]!.x));
  const s = summaryAt(packed, f.tSeconds);
  assert.deepEqual(s.queues, f.snapshot.queues.map((q) => ({ stallId: q.stallId, waiting: q.waiting })));
});

test('interpolation is frame-rate independent', () => {
  // 60 fps for 10 s at 30x vs 7 fps for the same wall time land on the same t and positions.
  let a = 0; for (let i = 0; i < 600; i++) a = advance(packed, a, 1000 / 60, 30).t;
  let b = 0; for (let i = 0; i < 70; i++) b = advance(packed, b, 1000 / 7, 30).t;
  assert.ok(Math.abs(a - 300) < 1e-6 && Math.abs(b - 300) < 1e-6, `${a} ${b}`);
  const pa = new Float32Array(2000), pb = new Float32Array(2000);
  positionsAt(packed, a, pa); positionsAt(packed, b, pb);
  assert.deepEqual(pa, pb);
});

test('midpoint interpolation and snapping', () => {
  const t = 102.5; // halfway between ticks 100 and 105
  const { i, j, alpha } = sampleAt(packed, t);
  assert.deepEqual([i, j], [20, 21]);
  assert.ok(Math.abs(alpha - 0.5) < 1e-9);
  const out = new Float32Array(2000);
  positionsAt(packed, t, out);
  const x0 = packed.xy[i * 2000]!, x1 = packed.xy[j * 2000]!;
  assert.ok(Math.abs(out[0]! - (x0 + x1) / 2) < 1e-4);
  positionsAt(packed, 101, out, true);
  assert.equal(out[0], x0);
});

test('playback clamps and ends', () => {
  const r = advance(packed, packed.durationSeconds - 1, 1000, 60);
  assert.deepEqual(r, { t: packed.durationSeconds, ended: true });
  assert.equal(advance(packed, 0, 10_000, 1).t, 0.25, 'a stalled tab cannot jump more than 250 ms of wall time');
});

test('camera: zoom keeps the point under the cursor fixed and pan is clamped', () => {
  const vp = { width: 800, height: 500 };
  for (const p of ['2d', 'iso'] as const) {
    const before = toScreen(p, transformFor(p, vp, DEFAULT_CAMERA), 30, 20);
    const cam = zoomAt(p, vp, DEFAULT_CAMERA, 2, before[0], before[1]);
    const after = toScreen(p, transformFor(p, vp, cam), 30, 20);
    assert.ok(Math.abs(after[0] - before[0]) < 1e-6 && Math.abs(after[1] - before[1]) < 1e-6, p);
    const panned = panBy(p, vp, DEFAULT_CAMERA, 500, 500);
    assert.ok(Math.abs(panned.panU) < 1e-6 && Math.abs(panned.panV) < 1e-6, 'no panning off the venue at zoom 1');
    const zoomedPan = panBy(p, vp, { ...DEFAULT_CAMERA, zoom: 4 }, 100_000, 0);
    assert.deepEqual(zoomedPan, clampCamera(p, zoomedPan));
  }
});
