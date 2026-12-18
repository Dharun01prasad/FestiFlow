import { expect, jest, test } from '@jest/globals';
import { act, render, screen } from '@testing-library/react-native';
import type { Pass } from '@festiflow/contracts';

const mockClearProof = jest.fn(async (_id: string) => {});
jest.mock('../src/lib/storage', () => ({
  getProof: async () => 'ABCDEFGHJKMNPQRS',
  clearProof: (id: string) => mockClearProof(id),
  getZoneOptIn: async () => false,
  setZoneOptIn: async () => {},
}));
jest.mock('expo-location', () => ({}));

const mockCalledPass: Pass = {
  ticket: { id: 't24', eventId: 'e', stallId: 'cocoa', laneId: 'l1', number: 'C24', sequence: 24, status: 'called', joinedAt: '2026-12-19T18:00:00.000Z', calledAt: '2026-12-19T18:06:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', resolvedAt: null, version: 2 },
  ahead: 0, etaSeconds: 0, advice: { kind: 'go-to-counter', secondsAvailable: 0, requiredSeconds: null, activityStallId: null, reason: '' }, serverTime: '2026-12-19T18:06:00.000Z',
};
const mockResponses: Array<Pass | null> = [mockCalledPass, null];
jest.mock('../src/lib/api', () => ({
  clientFor: () => ({ myPass: async () => ({ data: { pass: mockResponses.length > 1 ? mockResponses.shift()! : mockResponses[0]! }, serverTime: null }), cancel: async () => ({}) }),
  unwrap: async (p: Promise<{ data: unknown }>) => (await p).data,
  serverNow: () => Date.now(),
  describe: (e: unknown) => String(e),
}));

import { PassScreen } from '../src/screens/PassScreen';

test('the one-time code is shown while called and deleted when the pass disappears', async () => {
  jest.useFakeTimers();
  await render(<PassScreen baseUrl="http://192.168.1.20:5173" event={null} onJoinAgain={() => {}} onForget={() => {}} />);
  await act(async () => { await jest.advanceTimersByTimeAsync(10); });
  expect(screen.getByTestId('ticket-number').props.children).toBe('C24');
  expect(screen.getByTestId('proof').props.children).toBe('ABCD EFGH JKMN PQRS');
  await act(async () => { await jest.advanceTimersByTimeAsync(5100); });
  expect(mockClearProof).toHaveBeenCalledWith('t24');
  expect(screen.getByText('Ticket C24 is no longer active')).toBeTruthy();
  jest.useRealTimers();
});
