import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWinterMarketEvent, parseEventSetup } from '@festiflow/contracts';
import {
  autoWalkSeconds, blankForm, copyAsNew, fromEvent, guestRoutes, overlappingAreas, problem, toSetup, utcToZoned, walkKey, zonedToUtc,
} from '../src/lib/eventSetup.ts';

const NOW = new Date('2026-12-19T10:00:00.000Z');

test('wall-clock times convert in the event time zone, including DST', () => {
  assert.equal(zonedToUtc('2026-12-24T18:00', 'Asia/Kolkata'), '2026-12-24T12:30:00.000Z');
  assert.equal(utcToZoned('2026-12-24T12:30:00.000Z', 'Asia/Kolkata'), '2026-12-24T18:00');
  assert.equal(zonedToUtc('2026-07-04T20:00', 'America/New_York'), '2026-07-05T00:00:00.000Z'); // EDT
  assert.equal(zonedToUtc('2026-12-04T20:00', 'America/New_York'), '2026-12-05T01:00:00.000Z'); // EST
  assert.equal(zonedToUtc('not a time', 'UTC'), '');
});

test('a named blank event is valid; an unnamed one says what is missing', () => {
  const f = blankForm(NOW, 'Asia/Kolkata');
  assert.match(problem(f)!, /name/);
  const named = { ...f, name: 'Lantern Fair' };
  assert.equal(problem(named), null);
  const s = parseEventSetup(toSetup(named));
  assert.deepEqual(s.stalls.map((x) => x.id), ['food-stall', 'warm-tent']);
  assert.deepEqual(s.zones.map((z) => z.id), ['z-entrance', 'z-food-queue', 'z-warm-tent']);
  assert.equal(s.stalls[0]!.zoneId, 'z-food-queue');
  assert.deepEqual(s.stalls[0]!.lanes.map((l) => [l.id, l.open]), [['food-stall-1', true], ['food-stall-2', false]]);
  assert.equal(s.walkingTimes.length, 3 * 2);
});

test('automatic walking time: centre distance x 1.3 at 0.8 m/s, rounded up to 5 s, at least 10 s', () => {
  const a = { id: 'a', name: 'A', kind: 'queue' as const, sheltered: false, x: 0, y: 0, w: 2, h: 2 };
  assert.equal(autoWalkSeconds(a, { ...a, id: 'b', x: 30 }), 50); // 30 m * 1.3 / 0.8 = 48.75 -> 50
  assert.equal(autoWalkSeconds(a, { ...a, id: 'c', x: 1 }), 10);
});

test('the seeded market round-trips, and its hand-set walking times become overrides', () => {
  const e = makeWinterMarketEvent('copy-check');
  const f = fromEvent(e);
  assert.equal(f.areas.length, 6);
  assert.equal(f.walkOverrides[walkKey('z-cocoa', 'z-postcards')], 120);
  const cocoa = f.stalls.find((s) => s.id === 'cocoa')!;
  assert.deepEqual([cocoa.counters, cocoa.openCounters, cocoa.serviceSeconds], [2, 1, 180]);
  const s = toSetup(f);
  assert.equal(s.walkingTimes.find((w) => w.fromZoneId === 'z-cocoa' && w.toZoneId === 'z-postcards')!.seconds, 120);
  assert.deepEqual(s.stalls.find((x) => x.id === 'cocoa')!.lanes.map((l) => l.id), ['cocoa-1', 'cocoa-2']);
  assert.equal(problem(f), null);
});

test('copying a layout makes new ids and keeps overrides attached to the copied areas', () => {
  const copy = copyAsNew(makeWinterMarketEvent(), 'My market');
  const s = toSetup(copy);
  assert.deepEqual(s.stalls.map((x) => x.id), ['hot-cocoa', 'santa-photos', 'postcard-table']);
  assert.equal(s.walkingTimes.find((w) => w.fromZoneId === 'z-cocoa-queue' && w.toZoneId === 'z-postcard-table-indoors')!.seconds, 120);
  assert.ok(s.stalls.every((x) => x.lanes.every((l) => l.id.startsWith(x.id))));
});

test('guest routes pair queue areas with warm activity areas both ways; overlaps are reported', () => {
  const f = { ...blankForm(NOW, 'UTC'), name: 'x' };
  assert.equal(guestRoutes(f).length, 2);
  const moved = { ...f, areas: f.areas.map((a, i) => (i === 2 ? { ...a, y: 5 } : a)) };
  assert.deepEqual(overlappingAreas(moved).map(([a, b]) => [a.name, b.name]), [['Food queue', 'Warm tent']]);
});

test('layouts are only the entrance and stalls: no walkway or stage in a new event or the template', () => {
  const kinds = (f: { areas: Array<{ kind: string }> }) => [...new Set(f.areas.map((a) => a.kind))].sort();
  assert.deepEqual(kinds(blankForm(NOW)), ['activity', 'entrance', 'queue']);
  const tpl = copyAsNew(makeWinterMarketEvent('template'), 'Mine');
  assert.deepEqual(kinds(tpl), ['activity', 'entrance', 'queue']);
  // Every stall still has its area, and the copy is a valid setup.
  for (const s of tpl.stalls) assert.ok(tpl.areas.some((a) => a.id === s.zoneId));
  assert.doesNotThrow(() => parseEventSetup(toSetup(tpl)));
});
