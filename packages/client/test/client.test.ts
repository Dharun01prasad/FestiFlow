import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, createClient, initialPollState, pollFailed, pollSucceeded } from '../src/index.ts';
import type { FetchLike } from '../src/index.ts';

function fakeFetch(status: number, body: unknown, seen: Array<{ url: string; init: Parameters<FetchLike>[1] }>): FetchLike {
  return async (url, init) => {
    seen.push({ url, init });
    return { ok: status < 400, status, headers: { get: (n: string) => (n === 'x-server-time' ? '2026-12-19T18:00:00.000Z' : null) }, json: async () => body };
  };
}

test('builds URLs, headers and bodies from the route table', async () => {
  const seen: Array<{ url: string; init: Parameters<FetchLike>[1] }> = [];
  const c = createClient({ baseUrl: 'http://10.0.2.2:3000/', fetch: fakeFetch(200, { ticket: null }, seen), getSessionToken: () => 'tok', newRequestId: () => 'rid-1' });
  const r = await c.callNext('cocoa', { laneId: 'cocoa-1' });
  assert.equal(seen[0]!.url, 'http://10.0.2.2:3000/api/stalls/cocoa/next');
  assert.equal(seen[0]!.init.method, 'POST');
  assert.equal(seen[0]!.init.headers['x-request-id'], 'rid-1');
  assert.equal(seen[0]!.init.headers.authorization, 'Bearer tok');
  assert.equal(seen[0]!.init.body, JSON.stringify({ laneId: 'cocoa-1' }));
  assert.equal(r.serverTime, '2026-12-19T18:00:00.000Z');
  assert.deepEqual(r.data, { ticket: null });
});

test('maps API errors and network failures', async () => {
  const c = createClient({ baseUrl: 'http://localhost:3000', fetch: fakeFetch(409, { error: { code: 'LANE_BUSY', message: 'busy', requestId: 'r9' } }, []) });
  await assert.rejects(c.callNext('cocoa', { laneId: 'cocoa-1' }), (e: unknown) => e instanceof ApiError && e.code === 'LANE_BUSY' && e.status === 409 && e.requestId === 'r9');
  const down = createClient({ baseUrl: 'http://localhost:3000', fetch: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(down.health(), (e: unknown) => e instanceof ApiError && e.code === 'NETWORK');
  assert.throws(() => createClient({ baseUrl: 'localhost:3000' }));
});

test('two failed polls mark the pass stale; success resets', () => {
  let s = pollSucceeded(initialPollState<number>(), 1, '2026-12-19T18:00:00.000Z');
  s = pollFailed(s);
  assert.equal(s.stale, false);
  s = pollFailed(s);
  assert.equal(s.stale, true);
  assert.equal(s.last, 1);
  assert.equal(s.lastOkAt, '2026-12-19T18:00:00.000Z');
  s = pollSucceeded(s, 2, '2026-12-19T18:00:10.000Z');
  assert.equal(s.stale, false);
  assert.equal(s.failures, 0);
});
