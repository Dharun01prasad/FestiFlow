import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHARE_ID_PATTERN } from '@festiflow/contracts';
import { newShareId } from '../src/lib/shareId.ts';

test('share codes are random, well-formed and never repeat', () => {
  const ids = new Set(Array.from({ length: 200 }, () => newShareId()));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, SHARE_ID_PATTERN);
});
