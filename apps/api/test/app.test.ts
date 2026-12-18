// API layer tests using the labelled mocks for queue/simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_EVENT_ID } from '@festiflow/contracts';
import { normaliseProof } from '../src/app.ts';
import { harness, registerApiFlowTests } from './harness.ts';

registerApiFlowTests('mock modules', () => harness());

test('guest session resumes for the same event; sessions bind to their event', async () => {
  const h = harness();
  const first = await h.call('POST', '/api/sessions/guest', { body: { eventId: DEMO_EVENT_ID } });
  assert.match(first.headers['set-cookie']!, /^ff_session=[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax/);
  const again = await h.call('POST', '/api/sessions/guest', { body: { eventId: DEMO_EVENT_ID }, headers: { cookie: `ff_session=${first.json.token}` } });
  assert.equal(again.json.principal.sessionId, first.json.principal.sessionId);
  const e2e = await h.guest('winter-market-e2e');
  assert.equal((await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: e2e, body: { stallId: 'cocoa' } })).status, 403);
  assert.equal((await h.call('POST', '/api/sessions/guest', { body: { eventId: 'nope' } })).status, 404);
});

test('aws mode disables sample staff codes and the demo clock', async () => {
  const h = harness({ mode: 'aws' });
  assert.equal((await h.call('POST', '/api/sessions/staff', { body: { code: 'demo-organiser' } })).status, 403);
  const g = await h.guest();
  assert.equal((await h.call('POST', '/api/demo/clock', { token: g, body: { advanceSeconds: 60 } })).status, 403);
});

test('demo clock offset shifts server time in local mode', async () => {
  const h = harness();
  const o = await h.staff('demo-organiser');
  const r = await h.call('POST', '/api/demo/clock', { token: o, body: { advanceSeconds: 360 } });
  assert.equal(r.json.now, '2026-12-19T18:06:00.000Z');
  const health = await h.call('GET', '/api/health');
  assert.equal(health.headers['x-server-time'], '2026-12-19T18:06:00.000Z');
  assert.deepEqual(health.json.modules, { queue: 'mock', simulation: 'mock' });
});

test('normaliseProof tolerates spacing, case and ambiguous letters', () => {
  assert.equal(normaliseProof('ab0o il-12'), 'AB001112');
});

test('if-match-version reaches the engine; an identical retry replays its receipt', async () => {
  const h = harness();
  const g = await h.guest();
  const v = await h.staff('demo-vendor-cocoa');
  const j = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g, body: { stallId: 'cocoa' } });
  const called = await h.call('POST', '/api/stalls/cocoa/next', { token: v, body: { laneId: 'cocoa-1' } });
  const headers = { 'if-match-version': String(called.json.ticket.version) };
  const first = await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/redeem`, { token: v, body: { proof: j.json.proof }, requestId: 'redeem-retry-1', headers });
  assert.equal(first.status, 200);
  const retry = await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/redeem`, { token: v, body: { proof: j.json.proof }, requestId: 'redeem-retry-1', headers });
  assert.deepEqual(retry.json, first.json, 'lost-response retry returns the original result, not VERSION_CONFLICT');
  assert.equal((await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/cancel`, { token: g, body: {}, headers: { 'if-match-version': 'x' } })).status, 400);
});
