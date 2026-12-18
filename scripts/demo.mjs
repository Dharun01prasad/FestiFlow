#!/usr/bin/env node
// One-command seeded solo demo: `npm run demo`.
//
// Starts the local API (in-memory store, real queue and simulation modules) and the web app,
// then seeds the demo event so the presenter's first join is ticket C24:
// C1-C23 are joined by synthetic guests and served through the real API with the sample
// cocoa vendor. Nothing leaves this machine. Set DEMO_HOST=0.0.0.0 to reach the web app
// from a phone on the same private Wi-Fi (never a public tunnel).
import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const isWin = process.platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';
const API = 'http://127.0.0.1:3000';
const EVENT = 'winter-market-2026';
const SEED_SERVED = Number(process.env.DEMO_SERVED ?? 23);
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

let n = 0;
async function call(method, path, token, body) {
  const r = await fetch(`${API}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-request-id': `demo-seed-${String(++n).padStart(4, '0')}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${json?.error?.code ?? ''} ${json?.error?.message ?? ''}`);
  return json;
}

try {
  const health = await (await waitFor(`${API}/api/health`)).json();
  if (health.modules?.queue !== 'real' || health.modules?.simulation !== 'real') throw new Error(`Expected real modules, got ${JSON.stringify(health.modules)}`);
  await waitFor('http://127.0.0.1:5173/');

  const { event } = await call('GET', `/events/${EVENT}`);
  const lanes = event.lanes.filter((l) => l.stallId === 'cocoa' && l.open).map((l) => l.id);
  const vendor = await call('POST', '/sessions/staff', null, { code: 'demo-vendor-cocoa', eventId: EVENT });
  const organiser = await call('POST', '/sessions/staff', null, { code: 'demo-organiser', eventId: EVENT });
  const existing = await call('GET', `/events/${EVENT}/snapshot`, organiser.token);
  const already = existing.snapshot.queues.find((q) => q.stallId === 'cocoa');
  if (already && (already.waiting > 0 || already.called > 0)) throw new Error('The demo queue is not empty; restart the demo for a clean seed.');

  for (let i = 0; i < SEED_SERVED; i++) {
    const g = await call('POST', '/sessions/guest', null, { eventId: EVENT });
    const j = await call('POST', `/events/${EVENT}/tickets`, g.token, { stallId: 'cocoa' });
    const called = await call('POST', '/stalls/cocoa/next', vendor.token, { laneId: lanes[0] });
    if (called.ticket?.id !== j.pass.ticket.id) throw new Error('Seed order mismatch');
    await call('POST', `/tickets/${j.pass.ticket.id}/redeem`, vendor.token, { proof: j.proof });
  }

  // A redeemed guest counts as "in service" for the lane's service time after handover.
  // Move the local demo clock past that window so the seeded guests are finished, not in service.
  const service = Math.max(...event.lanes.filter((l) => l.stallId === 'cocoa').map((l) => l.serviceSeconds));
  await call('POST', '/demo/clock', organiser.token, { advanceSeconds: service + 5 });

  const lan = Object.values(networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address))?.address;
  const base = host === '0.0.0.0' && lan ? `http://${lan}:5173` : 'http://localhost:5173';
  console.log(`
FestiFlow seeded demo is running (local only, in-memory, real queue + simulation, seed 2026)
  ${SEED_SERVED} synthetic guests were served, so the next guest to join cocoa is C${SEED_SERVED + 1}.

  1. Visitor (phone-sized window or the Expo app):  ${base}/join/${EVENT}?stall=cocoa
  2. Vendor, on another device or window:            ${base}/vendor   (choose "Cocoa vendor", then Call next guest)
  3. Organiser cockpit:                              ${base}/organiser (choose "Organiser")
  4. 1,000-visitor surge and paired comparison:      ${base}/venue
  Script: docs/demo-script.md   Stop: Ctrl+C
`);
} catch (e) {
  console.error(`Demo failed: ${e instanceof Error ? e.message : e}`);
  shutdown(1);
}
