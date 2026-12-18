#!/usr/bin/env node
// `npm run aws:local`: execute the staffing comparison Lambda in the official AWS Lambda
// Node.js 22 runtime container with AWS SAM CLI. Local only: no AWS account, no deployment,
// no charges. Prints the result and a redacted Lambda request ID for the demo recording.
//
// Needs Docker and AWS SAM CLI (`sam` on PATH, or SAM_CLI=/path/to/sam).
import { spawnSync } from 'node:child_process';

const isWin = process.platform === 'win32';
const sam = process.env.SAM_CLI ?? 'sam';
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', shell: isWin, ...opts });

const redact = (id) => (id && id.length > 12 ? `${id.slice(0, 8)}…${id.slice(-4)}` : '(none)');

if (run('docker', ['info', '--format', '{{.ServerVersion}}']).status !== 0) {
  console.error('Docker is not running. Start Docker Desktop and retry.');
  process.exit(1);
}
const ver = run(sam, ['--version']);
if (ver.status !== 0) {
  console.error('AWS SAM CLI not found. Install it or set SAM_CLI to its path.');
  process.exit(1);
}

const build = run(isWin ? 'npm.cmd' : 'npm', ['run', 'build', '-w', '@festiflow/api'], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const started = Date.now();
const r = run(sam, ['local', 'invoke', '-t', 'infra/template.yaml', 'CompareFunction', '-e', 'infra/events/compare.json'], {
  env: { ...process.env, SAM_CLI_TELEMETRY: '0' },
});
const out = `${r.stdout}\n${r.stderr}`;
const requestId = /RequestId:\s*([0-9a-f-]{36})/i.exec(out)?.[1] ?? null;
const duration = /\tDuration:\s*([\d.]+)\s*ms/.exec(out)?.[1] ?? null;
const billed = /Billed Duration:\s*(\d+)\s*ms/.exec(out)?.[1] ?? null;
const jsonLine = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
let result = null;
try { result = jsonLine ? JSON.parse(jsonLine) : null; } catch { /* reported below */ }

if (r.status !== 0 || !result) {
  console.error(out.split(/\r?\n/).slice(-20).join('\n'));
  console.error('sam local invoke failed.');
  process.exit(1);
}
const c = result.comparison;
const rec = c?.results?.find((x) => x.planId === c.recommendedPlanId);
console.log(`
AWS Lambda runtime (local, via ${ver.stdout.trim()}) · CompareFunction · no deployment, no charges
  Lambda request ID: ${redact(requestId)}   (redacted)
  Duration: ${duration ?? '?'} ms (billed-equivalent ${billed ?? '?'} ms, not charged) · wall time incl. container start: ${((Date.now() - started) / 1000).toFixed(1)} s
  ok: ${result.ok} · recommended: ${c?.recommendedPlanId} · benefit: ${rec?.benefitSeconds ?? '?'} s
  downside: ${(rec?.downsides ?? []).map((d) => `${d.stallId} ${d.baselineSeconds}s → ${d.planSeconds}s`).join(', ') || 'none'}
  input: infra/events/compare.json (synthetic 60/20 snapshot, seed ${c?.seed ?? '?'})
`);
