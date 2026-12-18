#!/usr/bin/env node
// Verifies that a branch only changes paths its owner may edit.
// Usage: node scripts/check-ownership.mjs [base-ref] [head-ref]
// Defaults: base origin/main, head HEAD. Owner is inferred from the head branch prefix
// (feat/queue- -> queue, feat/sim- -> simulation, anything else -> lead).
import { execFileSync } from 'node:child_process';

const base = process.argv[2] ?? 'origin/main';
const head = process.argv[3] ?? 'HEAD';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const branch = process.env.FESTIFLOW_BRANCH ?? process.env.GITHUB_HEAD_REF ?? git('rev-parse', '--abbrev-ref', head);
const owner = branch.startsWith('feat/queue-') ? 'queue' : branch.startsWith('feat/sim-') ? 'simulation' : 'lead';

const WORKER_PATHS = { queue: ['packages/queue/src/', 'packages/queue/test/'], simulation: ['packages/simulation/src/', 'packages/simulation/test/'] };
// Workers may also update their own package README.
const WORKER_FILES = { queue: ['packages/queue/README.md'], simulation: ['packages/simulation/README.md'] };

const changed = git('diff', '--name-only', `${base}...${head}`).split('\n').filter(Boolean);
const violations = changed.filter((p) => {
  if (owner === 'lead') return p.startsWith('packages/queue/src/') || p.startsWith('packages/queue/test/') || p.startsWith('packages/simulation/src/') || p.startsWith('packages/simulation/test/');
  return !(WORKER_PATHS[owner].some((prefix) => p.startsWith(prefix)) || WORKER_FILES[owner].includes(p));
});

console.log(`branch ${branch} -> owner ${owner}; ${changed.length} changed path(s)`);
if (violations.length) {
  console.error(`Ownership violations (${owner} may not change these):\n  ${violations.join('\n  ')}`);
  if (owner === 'lead') console.error('Lead branches must not edit worker sources. Send the fix to the owner unless this is an approved integration fix.');
  process.exit(1);
}
console.log('ownership ok');
