// Runs the Playwright suite against DynamoDB Local with fresh, uniquely named tables.
// Local only. The proof secret is generated per run and kept in this process's environment.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const endpoint = process.env.FESTIFLOW_DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8000';
const suffix = `-e2e-${Date.now().toString(36)}`;
const env = {
  ...process.env,
  FESTIFLOW_DYNAMODB_ENDPOINT: endpoint,
  FESTIFLOW_TABLE_SUFFIX: suffix,
  FESTIFLOW_QUEUE_TABLE: `festiflow-queue${suffix}`,
  FESTIFLOW_APP_TABLE: `festiflow-app${suffix}`,
  FESTIFLOW_PROOF_SECRET: randomBytes(32).toString('base64url'),
  AWS_REGION: 'us-east-1',
};
const shell = process.platform === 'win32';
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', env, shell }).status ?? 1;

if (run('node', ['infra/create-local-tables.mjs']) !== 0) process.exit(1);
console.log(`e2e on DynamoDB Local ${endpoint}, tables *${suffix}`);
process.exit(run('npx', ['playwright', 'test', '-c', 'e2e/playwright.config.ts', ...process.argv.slice(2)]));
