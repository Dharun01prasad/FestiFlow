#!/usr/bin/env node
// One-command local platform: `npm run demo`.
//
// Starts the local API (in-memory store, real queue module) and the web app. Nothing is
// seeded: sign up as an organiser to build your own event, or press "Simulation" in the app
// to get a demo market with demo accounts and simulated visitors. DEMO_SIMULATE=1 starts the
// simulation straight away. Nothing leaves this machine. Set DEMO_HOST=0.0.0.0 to reach the
// web app from a phone on the same private Wi-Fi (never a public tunnel).
import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const isWin = process.platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';
const API = 'http://127.0.0.1:3000';
const host = process.env.DEMO_HOST ?? '127.0.0.1';

const env = { ...process.env, FESTIFLOW_MODE: 'local-dev', FESTIFLOW_WATCH: '0' };
delete env.FESTIFLOW_QUEUE_TABLE;
delete env.FESTIFLOW_APP_TABLE;
const procs = [
  ['api', [npm, ['run', 'start', '-w', '@festiflow/api']]],
  ['web', [npm, ['run', 'dev', '-w', '@festiflow/web', '--', '--host', host, '--port', '5173', '--strictPort']]],
].map(([name, [cmd, args]]) => {
  const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'], shell: isWin });
  const tag = (d) => d.toString().split(/\r?\n/).filter(Boolean).forEach((l) => { if (process.env.DEMO_VERBOSE || /error|exited/i.test(l)) console.log(`[${name}] ${l}`); });
  p.stdout.on('data', tag);
  p.stderr.on('data', tag);
  p.on('exit', (code) => { console.log(`[${name}] exited ${code}`); shutdown(code ?? 1); });
  return p;
});
let done = false;
function shutdown(code) {
  if (done) return;
  done = true;
  for (const p of procs) { try { isWin ? spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']) : p.kill('SIGTERM'); } catch { /* gone */ } }
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function waitFor(url, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return r; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

try {
  const health = await (await waitFor(`${API}/api/health`)).json();
  if (health.modules?.queue !== 'real') throw new Error(`Expected the real queue module, got ${JSON.stringify(health.modules)}`);
  await waitFor('http://127.0.0.1:5173/');
  if (process.env.DEMO_SIMULATE === '1') {
    const r = await fetch(`${API}/api/demo/simulation`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start' }) });
    if (!r.ok) throw new Error(`Could not start the simulation: HTTP ${r.status}`);
  }
  const lan = Object.values(networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))?.address;
  const base = host === '0.0.0.0' && lan ? `http://${lan}:5173` : 'http://localhost:5173';
  console.log(`
FestiFlow is running locally (in-memory store, real queue engine). Nothing leaves this machine.

  Home:                 ${base}/
  Simulation:           ${base}/simulation   (one click: demo market, demo accounts, simulated visitors)${process.env.DEMO_SIMULATE === '1' ? '  [started]' : ''}
  Organiser sign-up:    ${base}/signup?as=organiser
  Vendor desk:          ${base}/vendor
  Visitor app:          ${base}/stalls

  Guide: docs/user-guide.md   Stop: Ctrl+C
`);
} catch (e) {
  console.error(`Demo failed: ${e instanceof Error ? e.message : e}`);
  shutdown(1);
}
