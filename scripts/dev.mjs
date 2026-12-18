#!/usr/bin/env node
// Starts the local API (port 3000) and the web dev server (port 5173) together.
// Local-only. Ctrl+C stops both.
import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';
const env = { ...process.env };
const procs = [
  ['api', [npm, ['run', process.env.FESTIFLOW_WATCH === '0' ? 'start' : 'dev', '-w', '@festiflow/api']]],
  ['web', [npm, ['run', 'dev', '-w', '@festiflow/web', '--', ...(process.env.WEB_HOST ? ['--host', process.env.WEB_HOST] : [])]]],
].map(([name, [cmd, args]]) => {
  const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'], shell: isWin });
  const tag = (d) => d.toString().split(/\r?\n/).filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`));
  p.stdout.on('data', tag);
  p.stderr.on('data', tag);
  p.on('exit', (code) => { console.log(`[${name}] exited ${code}`); shutdown(code ?? 0); });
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
console.log('FestiFlow local: web http://localhost:5173  api http://localhost:3000/api/health');
