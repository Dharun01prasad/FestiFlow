import { beforeEach, expect, jest, test } from '@jest/globals';
import { ApiError } from '@festiflow/client';
import type { JoinResult, Pass } from '@festiflow/contracts';

jest.mock('expo-secure-store', () => require('./memorySecureStore'));
let mockApi: ReturnType<typeof fakeServer>;
jest.mock('../src/lib/api', () => ({ ...(jest.requireActual('../src/lib/api') as object), clientFor: () => mockApi }));

import * as mem from './memorySecureStore';
import { joinWithRecovery, resumePendingJoin } from '../src/lib/join';
import { getActiveTicket, getPendingJoin, getProof } from '../src/lib/storage';

const scope = { baseUrl: 'http://192.168.1.20:5173', eventId: 'winter-market-2026', sessionId: 's1', stallId: 'cocoa' };
function pass(id: string, number: string): Pass {
  return { ticket: { id, eventId: scope.eventId, stallId: 'cocoa', laneId: null, number, sequence: 24, status: 'waiting', joinedAt: 'x', calledAt: null, expiresAt: null, resolvedAt: null, version: 1 }, ahead: 0, etaSeconds: 0, advice: { kind: 'stay', secondsAvailable: 0, requiredSeconds: null, activityStallId: null, reason: '' }, serverTime: 'x' };
}

/** Models the real API: receipts by request id, one active ticket per session. */
function fakeServer(opts: { loseFirstResponse?: boolean; reject?: ApiError } = {}) {
  const receipts = new Map<string, JoinResult>();
  let active: Pass | null = null;
  let lose = !!opts.loseFirstResponse;
  const ids: string[] = [];
  return {
    ids,
    resolveActive() { active = null; },
    async joinQueue(_e: string, _b: { stallId: string }, requestId?: string) {
      ids.push(requestId!);
      if (opts.reject) throw opts.reject;
      const prior = receipts.get(requestId!);
      if (prior) return { data: prior, requestId: requestId!, serverTime: null };
      if (active) throw new ApiError('ALREADY_ACTIVE', 'active', 409, requestId!);
      const r: JoinResult = { pass: pass('t24', 'C24'), proof: 'ABCDEFGHJKMNPQRS' };
      receipts.set(requestId!, r);
      active = r.pass;
      if (lose) { lose = false; throw new ApiError('TIMEOUT', 'timed out', 0, requestId!); }
      return { data: r, requestId: requestId!, serverTime: null };
    },
    async myPass() { return { data: { pass: active }, requestId: 'r', serverTime: null }; },
  };
}

let n = 0;
const ids = () => `join-test-${++n}`;
beforeEach(() => { mem.__reset(); n = 0; });

test('a lost join response is recovered by replaying the saved request id', async () => {
  mockApi = fakeServer({ loseFirstResponse: true });
  await expect(joinWithRecovery(mockApi as never, scope, ids)).rejects.toMatchObject({ code: 'TIMEOUT' });
  expect((await getPendingJoin())?.requestId).toBe('join-test-1');
  expect(await getProof('t24')).toBeNull();

  // Rescan: same endpoint, event, session and stall -> same id -> original result and proof.
  await expect(joinWithRecovery(mockApi as never, scope, ids)).resolves.toBe('joined');
  expect(mockApi.ids).toEqual(['join-test-1', 'join-test-1']);
  expect(await getProof('t24')).toBe('ABCDEFGHJKMNPQRS');
  expect(await getPendingJoin()).toBeNull();
  expect(await getActiveTicket()).toMatchObject({ ticketId: 't24', number: 'C24' });
});

test('without the saved id a rescan would hit ALREADY_ACTIVE (the bug being fixed)', async () => {
  mockApi = fakeServer({ loseFirstResponse: true });
  await expect(mockApi.joinQueue('e', { stallId: 'cocoa' }, 'a')).rejects.toMatchObject({ code: 'TIMEOUT' });
  await expect(mockApi.joinQueue('e', { stallId: 'cocoa' }, 'b')).rejects.toMatchObject({ code: 'ALREADY_ACTIVE' });
});

test('after an app restart the pending join is replayed on startup', async () => {
  mockApi = fakeServer({ loseFirstResponse: true });
  await expect(joinWithRecovery(mockApi as never, scope, ids)).rejects.toBeTruthy();
  await resumePendingJoin(scope.baseUrl, scope.eventId, scope.sessionId);
  expect(mockApi.ids).toEqual(['join-test-1', 'join-test-1']);
  expect(await getProof('t24')).toBe('ABCDEFGHJKMNPQRS');
});

test('a pending id is never reused for a different session, stall or market', async () => {
  mockApi = fakeServer({ loseFirstResponse: true });
  await expect(joinWithRecovery(mockApi as never, scope, ids)).rejects.toBeTruthy();
  mockApi = fakeServer();
  await joinWithRecovery(mockApi as never, { ...scope, sessionId: 's2' }, ids);
  expect(mockApi.ids).toEqual(['join-test-2']);
  await resumePendingJoin(scope.baseUrl, 'other-event', 's2');
  expect(await getPendingJoin()).toBeNull();
});

test('a definitive rejection clears the pending id', async () => {
  mockApi = fakeServer({ reject: new ApiError('NOT_FOUND', 'no stall', 404, 'x') });
  await expect(joinWithRecovery(mockApi as never, scope, ids)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(await getPendingJoin()).toBeNull();
});

test('a replayed receipt for a ticket that is no longer active does not keep its proof', async () => {
  mockApi = fakeServer({ loseFirstResponse: true });
  await expect(joinWithRecovery(mockApi as never, scope, ids)).rejects.toBeTruthy();
  mockApi.resolveActive(); // redeemed or cancelled before the replay
  await joinWithRecovery(mockApi as never, scope, ids);
  expect(await getProof('t24')).toBeNull();
  expect(await getActiveTicket()).toBeNull();
});
