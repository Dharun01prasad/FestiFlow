import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWinterMarketEvent, ZONE, QUEUE_SCENARIO, addSeconds, REPLAY_SCENARIOS } from '@festiflow/contracts';
import { comparePlans, currentZone, estimateCall, selectActivity, zoneForReading } from '../src/index.ts';

const event = makeWinterMarketEvent();
const now = QUEUE_SCENARIO.times.start;
const reading = { x: 16, y: 5, accuracyMetres: 2, observedAt: now };
const cocoa = { eventId: event.id, zoneId: ZONE.cocoa, observedAt: now };
const postcards = { ...cocoa, zoneId: ZONE.postcards };
const line = { ahead: 2, openLanes: 1, serviceSeconds: 180 };
const request = { stallId: 'cocoa', etaSeconds: 360, sampledAt: now, now, activitySeconds: 60 };

test('rev 1.1 chooses the first fastest alternative, keeps a fastest baseline and excludes null ties', () => {
  const req = structuredClone(REPLAY_SCENARIOS[0]!.request);
  const [baseline, first] = req.plans;
  const second = { ...first!, id: 'copy' };
  req.plans = [baseline!, first!, second];
  const out = comparePlans(event, req);
  assert.deepEqual(out.results.map(r => r.clearSeconds), [1800, 1200, 1200]);
  assert.equal(out.tie, true);
  assert.equal(out.recommendedPlanId, first!.id);
  req.plans.reverse();
  assert.equal(comparePlans(event, req).recommendedPlanId, second.id);
  req.baselinePlanId = first!.id;
  assert.equal(comparePlans(event, req).recommendedPlanId, first!.id);
  for (const p of req.plans) p.workers = {};
  assert.equal(comparePlans(event, req).tie, false);
});

test('C24 fits the postcard trip at 18:00 and returns at 18:03 without location', () => {
  const eta = estimateCall(line);
  assert.deepEqual(eta, { etaSeconds: 360, serviceSeconds: 180, serviceSecondsSource: 'assumed' });
  const out = selectActivity(event, { ...request, etaSeconds: eta.etaSeconds, activitySeconds: 0 });
  const expected = QUEUE_SCENARIO.expected.atStart;
  assert.equal(out.kind, expected.advice);
  assert.equal(out.requiredSeconds, expected.requiredSeconds);
  assert.equal(out.activityStallId, QUEUE_SCENARIO.activityStallId);
  assert.equal(selectActivity(event, request).kind, 'roam');
  const later = QUEUE_SCENARIO.times.returnNow;
  const back = selectActivity(event, { ...request, sampledAt: later, now: later,
    etaSeconds: estimateCall({ ...line, ahead: 1 }).etaSeconds });
  assert.equal(back.kind, 'return-now');
  assert.equal(back.requiredSeconds, 180);
});

test('remaining service, a faster observed pace and time since polling shorten the outing window', () => {
  assert.equal(estimateCall({ ...line, elapsedInServiceSeconds: 35 }).etaSeconds, 325);
  assert.equal(estimateCall({ ...line, openLanes: 0 }).etaSeconds, null);
  assert.equal(estimateCall({ ...line, paused: true }).etaSeconds, null);
  assert.equal(estimateCall({ ...line, completedServiceSeconds: [60, 70] }).serviceSecondsSource, 'assumed');
  const fast = estimateCall({ ...line, completedServiceSeconds: [95, 90, 85] });
  assert.equal(fast.serviceSecondsSource, 'observed');
  assert.equal(selectActivity(event, { ...request, etaSeconds: fast.etaSeconds }).kind, 'return-now');
  const later = selectActivity(event, { ...request, now: addSeconds(now, 1) });
  assert.equal(later.kind, 'stay');
  assert.equal(later.secondsAvailable, 359);
});

test('suppress advice when paused, stale, uncertain or lacking a return route', () => {
  for (const change of [{ paused: true }, { etaSeconds: null }, { failedPolls: 2 },
    { now: addSeconds(now, 60) }, { sampledAt: addSeconds(now, 1) }, { observations: [] },
    { observations: [cocoa, postcards] }, { observations: [{ ...cocoa, observedAt: addSeconds(now, -60) }] }]) {
    assert.equal(selectActivity(event, { ...request, ...change }).kind, 'unavailable');
  }
  const blocked = { ...event, walkingTimes: event.walkingTimes.filter(w => w.fromZoneId !== ZONE.postcards) };
  assert.equal(selectActivity(blocked, request).kind, 'unavailable');
  assert.equal(currentZone(event, [cocoa, { ...postcards, eventId: 'another' }], now), ZONE.cocoa);
  assert.equal(currentZone(event, [cocoa, { ...postcards, observedAt: addSeconds(now, -61) }], now), ZONE.cocoa);
  const atTable = { ...request, observations: [postcards], etaSeconds: 180 };
  assert.equal(selectActivity(event, atTable).kind, 'return-now');
  assert.equal(selectActivity(event, { ...atTable, etaSeconds: 240 }).requiredSeconds, 240);
});

test('location requires the entire accuracy disk strictly inside one zone', () => {
  assert.equal(zoneForReading(event, reading, now), ZONE.cocoa);
  assert.equal(zoneForReading(event, null, now), null);
  // Exercise non-exact projections all along the 55 m plaza edge.
  for (let x = 5; x <= 60; x += 0.5) {
    assert.equal(zoneForReading(event, { ...reading, x, y: 10, accuracyMetres: 0 }, now), null);
  }
  for (const change of [{ y: 10, accuracyMetres: 0 }, { y: 9 }, { x: 12 }, { x: -1 },
    { y: 26 }, { x: NaN }, { accuracyMetres: 51 }, { accuracyMetres: -1 }, { accuracyMetres: Infinity },
    { observedAt: addSeconds(now, -60) }, { observedAt: 'unknown' }, { observedAt: addSeconds(now, 1) }]) {
    assert.equal(zoneForReading(event, { ...reading, ...change }, now), null);
  }
  const zone = event.zones.find(z => z.id === ZONE.cocoa)!;
  const overlap = { ...event, zones: [zone, { ...zone, id: 'overlap' }] };
  assert.equal(zoneForReading(overlap, reading, now), null);
});

test('concave polygons, a repeated vertex and configurable walks', () => {
  const local = structuredClone(event);
  local.zones = [local.zones[0]!];
  local.zones[0]!.polygon = [[0, 0], [10, 0], [10, 3], [3, 3], [3, 10], [0, 10], [0, 0]];
  assert.equal(zoneForReading(local, { ...reading, x: 1.5, accuracyMetres: 1 }, now), ZONE.entrance);
  assert.equal(zoneForReading(local, { ...reading, x: 5, accuracyMetres: 0 }, now), null);
  const slow = structuredClone(event);
  slow.walkingTimes.find(w => w.fromZoneId === ZONE.postcards && w.toZoneId === ZONE.cocoa)!.seconds += 1;
  assert.equal(selectActivity(slow, request).kind, 'stay');
});
