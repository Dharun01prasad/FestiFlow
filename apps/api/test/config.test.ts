import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configFromEnv } from '../src/config.ts';

const dynamo = { FESTIFLOW_MODE: 'local-dev', FESTIFLOW_QUEUE_TABLE: 'q', FESTIFLOW_APP_TABLE: 'a', FESTIFLOW_DYNAMODB_ENDPOINT: 'http://127.0.0.1:1' };

test('DynamoDB store requires a stable proof secret', async () => {
  await assert.rejects(configFromEnv(dynamo), /FESTIFLOW_PROOF_SECRET .* required with the DynamoDB store/);
  await assert.rejects(configFromEnv({ ...dynamo, FESTIFLOW_PROOF_SECRET: '' }), /at least 32 characters/);
  await assert.rejects(configFromEnv({ ...dynamo, FESTIFLOW_PROOF_SECRET: 'short' }), /at least 32 characters/);
});

test('memory store works without a proof secret', async () => {
  const cfg = await configFromEnv({ FESTIFLOW_MODE: 'local-dev' });
  assert.equal(cfg.proofSecret, undefined);
});
