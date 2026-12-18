import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupProof, parsePassPayload, passPayload } from '../src/lib/passStore.ts';
import { formatDuration } from '../src/lib/serverTime.ts';

test('pass QR payload round-trips and rejects foreign codes', () => {
  const p = passPayload('t-123', 'ABCD1234EFGH5678');
  assert.equal(p, 'FF1:t-123:ABCD1234EFGH5678');
  assert.deepEqual(parsePassPayload(p), { ticketId: 't-123', proof: 'ABCD1234EFGH5678' });
  assert.equal(parsePassPayload('https://example.com'), null);
  assert.equal(parsePassPayload('FF1:t 1:abcd'), null);
});

test('proof grouping and durations', () => {
  assert.equal(groupProof('ABCD1234EFGH5678'), 'ABCD 1234 EFGH 5678');
  assert.equal(formatDuration(360), '6 min');
  assert.equal(formatDuration(116), '1 min 56 s');
  assert.equal(formatDuration(45), '45 s');
  assert.equal(formatDuration(null), '—');
});
