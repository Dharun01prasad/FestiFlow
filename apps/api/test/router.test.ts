import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createManualClock } from '@festiflow/contracts';
import { createRouter } from '../src/router.ts';

const clock = createManualClock('2026-12-19T18:00:00.000Z');

test('routes to handlers with request id and server time', async () => {
  const handle = createRouter({ clock, mode: 'local-dev', handlers: { health: async () => ({ body: { ok: true, contractVersion: 1, mode: 'local' } }) } });
  const res = await handle({ method: 'GET', path: '/api/health', headers: { 'X-Request-Id': 'abcdef123456' }, body: null });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { ok: true, contractVersion: 1, mode: 'local' });
  assert.equal(res.headers['x-request-id'], 'abcdef123456');
  assert.equal(res.headers['x-server-time'], '2026-12-19T18:00:00.000Z');
});

test('unimplemented routes fail explicitly with 501, unknown routes 404', async () => {
  const handle = createRouter({ clock, mode: 'local-dev', handlers: {} });
  const res = await handle({ method: 'POST', path: '/api/events/winter-market-2026/compare', headers: {}, body: '{}' });
  assert.equal(res.status, 501);
  assert.equal(JSON.parse(res.body).error.code, 'NOT_IMPLEMENTED');
  assert.equal((await handle({ method: 'GET', path: '/api/nope', headers: {}, body: null })).status, 404);
  assert.equal((await handle({ method: 'DELETE', path: '/api/health', headers: {}, body: null })).status, 400);
});

test('handler errors map to contract status codes; bad JSON is 400', async () => {
  const { FestiError } = await import('@festiflow/contracts');
  const handle = createRouter({
    clock, mode: 'local-dev',
    handlers: { callNext: async () => { throw new FestiError('LANE_BUSY', 'busy'); } },
  });
  const busy = await handle({ method: 'POST', path: '/api/stalls/cocoa/next', headers: {}, body: '{"laneId":"cocoa-1"}' });
  assert.equal(busy.status, 409);
  assert.equal(JSON.parse(busy.body).error.code, 'LANE_BUSY');
  const bad = await handle({ method: 'POST', path: '/api/stalls/cocoa/next', headers: {}, body: '{oops' });
  assert.equal(bad.status, 400);
});

test('server deadline returns 504 DEADLINE_EXCEEDED', async () => {
  const handle = createRouter({ clock, mode: 'local-dev', handlers: { health: () => new Promise((r) => setTimeout(() => r({ body: {} }), 200)) } });
  const res = await handle({ method: 'GET', path: '/api/health', headers: { 'x-deadline-ms': '20' }, body: null });
  assert.equal(res.status, 504);
  assert.equal(JSON.parse(res.body).error.code, 'DEADLINE_EXCEEDED');
});
