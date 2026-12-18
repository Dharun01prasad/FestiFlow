import { expect, test } from '@jest/globals';
import { makeWinterMarketEvent } from '@festiflow/contracts';
import type { Pass, Ticket } from '@festiflow/contracts';
import { countdown, groupProof, redemptionPayload, viewPass } from '../src/lib/passView';

const event = makeWinterMarketEvent();
const stall = event.stalls.find((s) => s.kind !== 'activity')!;
function pass(status: Ticket['status'], over: Partial<Pass> = {}): Pass {
  const ticket: Ticket = { id: 't1', eventId: event.id, stallId: stall.id, laneId: null, number: 'C24', sequence: 24, status, joinedAt: '2026-12-19T10:00:00.000Z', calledAt: null, expiresAt: null, resolvedAt: null, version: 1 };
  return { ticket, ahead: 3, etaSeconds: 600, advice: { kind: 'roam', secondsAvailable: 600, requiredSeconds: 300, activityStallId: null, reason: '' }, serverTime: '2026-12-19T10:00:00.000Z', ...over };
}

test('called ticket is urgent, announced and shows the redemption code', () => {
  const v = viewPass(pass('called'), event, false);
  expect(v.tone).toBe('urgent');
  expect(v.showRedemption).toBe(true);
  expect(v.announce).toContain('C24 is called');
});

test('redeemed ticket is terminal and never shows the code again', () => {
  const v = viewPass(pass('redeemed'), event, false);
  expect(v.terminal).toBe(true);
  expect(v.showRedemption).toBe(false);
  expect(v.detail).toContain('cannot be used again');
});

test('stale waiting pass suppresses walking advice', () => {
  const v = viewPass(pass('waiting'), event, true);
  expect(v.headline).toContain('last known');
  expect(v.detail).toContain('no walking advice');
  expect(v.tone).toBe('alert');
});

test('roam advice gives an estimate', () => {
  expect(viewPass(pass('waiting'), event, false).detail).toContain('About 10 minutes');
});

test('return-now advice is announced', () => {
  const v = viewPass(pass('waiting', { advice: { kind: 'return-now', secondsAvailable: 120, requiredSeconds: 180, activityStallId: null, reason: '' } }), event, false);
  expect(v.announce).toContain('head back');
});

test('countdown, payload and proof grouping', () => {
  expect(countdown('2026-12-19T10:02:05.000Z', Date.parse('2026-12-19T10:00:00.000Z'))).toBe('2:05');
  expect(countdown('2026-12-19T10:00:00.000Z', Date.parse('2026-12-19T10:01:00.000Z'))).toBe('0:00');
  expect(redemptionPayload('t1', 'ABCD')).toBe('FF1:t1:ABCD');
  expect(groupProof('ABCDEFGHJKMNPQRS')).toBe('ABCD EFGH JKMN PQRS');
});
