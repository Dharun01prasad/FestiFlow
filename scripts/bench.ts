// Reproducible local benchmark: `npm run bench` (add FESTIFLOW_DYNAMODB_ENDPOINT for DynamoDB Local).
// Fixed seeds and inputs. Prints one JSON report and a short table. No network beyond loopback.
import { spawnSync } from 'node:child_process';
import { cpus, platform, arch } from 'node:os';
import { makeWinterMarketEvent } from '@festiflow/contracts';
import { benchmarkSimulation } from '@festiflow/simulation';

const runs = Number(process.env.FESTIFLOW_BENCH_RUNS ?? 10);
const event = makeWinterMarketEvent();
const nowMs = () => performance.now();

// 1. Simulation and comparison (Codex J's benchmarkSimulation).
const simulation = benchmarkSimulation(event, runs, nowMs);

// 2. Queue engine (Codex D's bench script), memory and optionally DynamoDB Local.
const q = spawnSync(process.execPath, ['packages/queue/test/bench.ts'], { encoding: 'utf8', env: process.env });
// A failing queue benchmark (e.g. a history read past the 10 s deadline, or a refused
// non-loopback endpoint) must fail the root command. Child stderr is not echoed.
let queue: unknown = null;
let queueFailed = q.status !== 0;
try { queue = JSON.parse(q.stdout.trim().split('\n').pop() ?? 'null'); } catch { queueFailed = true; }
if (queue === null || typeof queue !== 'object' || 'error' in (queue as object)) queueFailed = true;
if (queueFailed) queue = { ...(queue && typeof queue === 'object' ? queue : {}), failed: true, exitCode: q.status };

const report = {
  generatedAt: new Date().toISOString(),
  machine: { node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model ?? 'unknown', cpuCount: cpus().length },
  runs,
  simulation,
  queue,
};
console.log(JSON.stringify(report));
const s = report.simulation;
console.error(`\nFestiFlow benchmark (${runs} runs, seed ${s.seed}, ${s.visitorCount} visitors, ${s.durationSeconds} s at ${s.tickSeconds} s ticks) on ${report.machine.cpu}, Node ${report.machine.node}`);
console.error(`  simulate        p50 ${s.simulateMs.p50.toFixed(1)} ms   p95 ${s.simulateMs.p95.toFixed(1)} ms`);
console.error(`  comparePlans    p50 ${s.comparePlansMs.p50.toFixed(3)} ms p95 ${s.comparePlansMs.p95.toFixed(3)} ms`);
const stores = (queue as { stores?: Array<{ kind: string; latency: Record<string, { p50Ms: number; p95Ms: number }> }> } | null)?.stores ?? [];
for (const st of stores) console.error(`  queue/${st.kind.padEnd(8)} ${Object.entries(st.latency).map(([k, v]) => `${k} ${v.p50Ms}/${v.p95Ms}`).join('  ')} (p50/p95 ms)`);
if (queueFailed) {
  console.error(`  queue benchmark FAILED (exit ${q.status}); see packages/queue/test/bench.ts. The report above is incomplete.`);
  process.exitCode = 1;
}
