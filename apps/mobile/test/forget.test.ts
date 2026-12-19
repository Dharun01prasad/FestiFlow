import { beforeEach, expect, jest, test } from '@jest/globals';

jest.mock('expo-secure-store', () => require('./memorySecureStore'));
const mockWithdrawCalls: Array<{ eventId: string; tokenAtCall: string | null }> = [];
jest.mock('../src/lib/api', () => ({
  ...(jest.requireActual('../src/lib/api') as object),
  clientFor: (baseUrl: string) => ({
    withdrawObservations: async (eventId: string) => {
      const m = require('./memorySecureStore');
      mockWithdrawCalls.push({ eventId, tokenAtCall: await m.getItemAsync(`ff.token.${baseUrl.replace(/[^A-Za-z0-9._-]/g, '_')}`) });
      return { data: {}, requestId: 'r', serverTime: null };
    },
  }),
}));

import * as mem from './memorySecureStore';
import { forgetMarket } from '../src/lib/forget';
import {
  getActiveTicket, getConnection, getPendingJoin, getProof, getToken, getZoneOptIn, setActiveTicket, setConnection,
  setPendingJoin, setProof, setSession, setZoneOptIn,
} from '../src/lib/storage';

const A = 'http://192.168.1.20:5173';
const B = 'http://192.168.1.77:5173';
beforeEach(() => { mem.__reset(); mockWithdrawCalls.length = 0; });

test('zone consent is scoped to endpoint and event; a new market starts with sharing off', async () => {
  await setZoneOptIn(A, 'market-1', true);
  expect(await getZoneOptIn(A, 'market-1')).toBe(true);
  expect(await getZoneOptIn(B, 'market-1')).toBe(false);
  expect(await getZoneOptIn(A, 'market-2')).toBe(false);
});

test('forget withdraws while the session still exists, then deletes consent, proof, pending join and session', async () => {
  await setConnection(A, 'market-1');
  await setSession(A, 'tok-1', 's1');
  await setZoneOptIn(A, 'market-1', true);
  await setProof('t24', 'ABCDEFGHJKMNPQRS');
  await setActiveTicket({ baseUrl: A, eventId: 'market-1', ticketId: 't24', number: 'C24' });
  await setPendingJoin({ baseUrl: A, eventId: 'market-1', sessionId: 's1', stallId: 'cocoa', requestId: 'join-x', createdAt: 'x' });

  await forgetMarket(A, 'market-1');

  expect(mockWithdrawCalls).toEqual([{ eventId: 'market-1', tokenAtCall: 'tok-1' }]);
  expect(await getZoneOptIn(A, 'market-1')).toBe(false);
  expect(await getProof('t24')).toBeNull();
  expect(await getActiveTicket()).toBeNull();
  expect(await getPendingJoin()).toBeNull();
  expect(await getToken(A)).toBeNull();
  expect(await getConnection()).toBeNull();

  // Reconnecting to the same market after forget: sharing stays off until the guest opts in again.
  await setConnection(A, 'market-1');
  expect(await getZoneOptIn(A, 'market-1')).toBe(false);
});

test('forget without consent does not call the server', async () => {
  await setSession(A, 'tok-1', 's1');
  await forgetMarket(A, 'market-1');
  expect(mockWithdrawCalls).toEqual([]);
});

test('the pre-1.0.1 global opt-in flag is never honoured', async () => {
  await mem.setItemAsync('ff.zoneOptIn', 'yes');
  expect(await getZoneOptIn(A, 'market-1')).toBe(false);
});
