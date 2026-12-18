import { PLAN_2_2, PLAN_3_1, SURGE_CONFIG } from '@festiflow/contracts';
import type { FestiEvent, SimulationFrame } from '@festiflow/contracts';
import { comparePlans } from './compare.ts';
import { check, count, seconds } from './line.ts';
import { simulate } from './surge.ts';
import { pairedSurge, summarizeTrace } from './trace.ts';

function percentiles(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (q: number) => sorted[Math.ceil(q * sorted.length) - 1]!;
  return { p50: rank(0.5), p95: rank(0.95) };
}

// Count UTF-8 bytes one frame at a time. No dependency on Buffer, DOM or TextEncoder.
function frameBytes(frames: readonly SimulationFrame[]) {
  let largest = 0;
  let total = 2 + Math.max(0, frames.length - 1); // array brackets and separators
  for (const frame of frames) {
    const json = JSON.stringify(frame);
    let bytes = json.length;
    for (let i = 0; i < json.length; i++) {
      const code = json.charCodeAt(i);
      if (code < 0x80) continue;
      if (code < 0x800) bytes++;
      else {
        bytes += 2;
        if (code >= 0xd800 && code <= 0xdbff) i++;
      }
    }
    total += bytes;
    largest = Math.max(largest, bytes);
  }
  return { largest, total };
}

/** Independent of platform timers. Caller provides a monotonic millisecond clock. */
export function benchmarkSimulation(event: FestiEvent, runs: number, nowMs: () => number) {
  check(count(runs) > 0, 'Expected at least one timed run');
  const plans = [PLAN_2_2, PLAN_3_1];
  const config = SURGE_CONFIG;
  const simulation: number[] = [], comparison: number[] = [];
  // Use the same 120 s demand for both plans on every run. Exclude serialization from timings.
  const comparisonAtSeconds = 120;
  function measure() {
    const start = nowMs();
    const run = simulate(event, config);
    simulation.push(seconds(nowMs() - start));
    const snapshot = run.frames[comparisonAtSeconds / config.tickSeconds]!.snapshot;
    const request = { eventId: event.id, baselinePlanId: plans[0]!.id, plans, snapshot };
    const before = nowMs();
    const result = comparePlans(event, request);
    comparison.push(seconds(nowMs() - before));
    return { run, result };
  }
  for (let i = 1; i < runs; i++) measure();
  const { run, result } = measure();
  return {
    source: 'rehearsal' as const, seed: config.seed, visitorCount: config.visitorCount, runs,
    durationSeconds: config.durationSeconds, tickSeconds: config.tickSeconds, frameCount: run.frames.length,
    simulateMs: percentiles(simulation), comparePlansMs: percentiles(comparison),
    frameJsonBytes: frameBytes(run.frames), comparisonAtSeconds, recommendedPlanId: result.recommendedPlanId,
    plans: pairedSurge(event, config, plans).map(trace => summarizeTrace(trace, config.durationSeconds)),
  };
}
