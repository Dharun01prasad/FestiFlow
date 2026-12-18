import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWinterMarketEvent } from '@festiflow/contracts';
import { polygonPoints, queueStalls } from '../src/venue.ts';

test('polygon points flip y for SVG', () => {
  assert.equal(polygonPoints([[0, 0], [10, 40]], 40), '0,40 10,0');
});

test('queue stalls exclude the activity', () => {
  assert.deepEqual(queueStalls(makeWinterMarketEvent()).map((s) => s.id), ['cocoa', 'photos']);
});
