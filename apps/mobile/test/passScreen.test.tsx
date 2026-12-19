import { beforeEach, expect, jest, test } from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import type { Pass } from '@festiflow/contracts';

jest.mock('expo-secure-store', () => require('./memorySecureStore'));
jest.mock('expo-location', () => ({}));

const mockCalledPass: Pass = {
  ticket: { id: 't24', eventId: 'e', stallId: 'cocoa', laneId: 'l1', number: 'C24', sequence: 24, status: 'called', joinedAt: '2026-12-19T18:00:00.000Z', calledAt: '2026-12-19T18:06:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', resolvedAt: null, version: 2 },
  ahead: 0, etaSeconds: 0, advice: { kind: 'go-to-counter', secondsAvailable: 0, requiredSeconds: null, activityStallId: null, reason: '' }, serverTime: '2026-12-19T18:06:00.000Z',
};
let mockResponses: Array<Pass | null> = [];
let mockFail = false;
jest.mock('../src/lib/api', () => ({
  clientFor: () => ({
    myPass: async () => {
      if (mockFail) throw Object.assign(new Error('offline'), { code: 'NETWORK' });
      return { data: { pass: mockResponses.length > 1 ? mockResponses.shift()! : (mockResponses[0] ?? null) }, serverTime: null };
    },
    cancel: async () => ({}),
  }),
  unwrap: async (p: Promise<{ data: unknown }>) => (await p).data,
  serverNow: () => Date.now(),
  describe: (e: unknown) => String(e),
}));

import * as mem from './memorySecureStore';
import { PassScreen } from '../src/screens/PassScreen';
import { getActiveTicket, getProof, setActiveTicket, setProof } from '../src/lib/storage';

const URL_A = 'http://192.168.1.20:5173';
beforeEach(() => { mem.__reset(); });

test('the one-time code is shown while called and deleted when the pass disappears', async () => {
  mockResponses = [mockCalledPass, null];
  await setProof('t24', 'ABCDEFGHJKMNPQRS');
  jest.useFakeTimers();
  await render(<PassScreen baseUrl="http://192.168.1.20:5173" event={null} onJoinAgain={() => {}} onForget={() => {}} />);
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(screen.getByTestId('ticket-number').props.children).toBe('C24');
  expect(screen.getByTestId('proof').props.children).toBe('ABCD EFGH JKMN PQRS');
  await act(async () => { await jest.advanceTimersByTimeAsync(5100); });
  expect(await getProof('t24')).toBeNull();
  expect(await getActiveTicket()).toBeNull();
  expect(screen.getByText('Ticket C24 is no longer active')).toBeTruthy();
  jest.useRealTimers();
});

test('a ticket resolved while the app was closed has its proof deleted on the first successful poll', async () => {
  mockResponses = [null];
  await setProof('t24', 'ABCDEFGHJKMNPQRS');
  await setActiveTicket({ baseUrl: URL_A, eventId: 'e', ticketId: 't24', number: 'C24' });
  jest.useFakeTimers();
  await render(<PassScreen baseUrl={URL_A} event={null} onJoinAgain={() => {}} onForget={() => {}} />);
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(await getProof('t24')).toBeNull();
  expect(await getActiveTicket()).toBeNull();
  expect(screen.getByText('Ticket C24 is no longer active')).toBeTruthy();
  jest.useRealTimers();
});

test('a failed poll keeps the stored proof', async () => {
  mockResponses = [];
  await setProof('t24', 'ABCDEFGHJKMNPQRS');
  await setActiveTicket({ baseUrl: URL_A, eventId: 'e', ticketId: 't24', number: 'C24' });
  mockFail = true;
  jest.useFakeTimers();
  await render(<PassScreen baseUrl={URL_A} event={null} onJoinAgain={() => {}} onForget={() => {}} />);
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(await getProof('t24')).toBe('ABCDEFGHJKMNPQRS');
  expect(await getActiveTicket()).toMatchObject({ ticketId: 't24' });
  mockFail = false;
  jest.useRealTimers();
});
