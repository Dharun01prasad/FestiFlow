import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWinterMarketEvent } from '@festiflow/contracts';
import { checkEndpoint, isPrivateHost, locateZone, parseJoinLink, toVenueMetres } from '../src/index.ts';

test('private hosts and endpoint policy', () => {
  for (const h of ['10.0.2.2', '192.168.1.20', '172.16.0.5', '172.31.255.1', '10.1.2.3', 'localhost', '127.0.0.1']) assert.ok(isPrivateHost(h), h);
  for (const h of ['8.8.8.8', '172.32.0.1', '192.169.0.1', 'example.com', '999.1.1.1']) assert.ok(!isPrivateHost(h), h);
  assert.deepEqual(checkEndpoint('http://192.168.1.20:5173/anything'), { ok: true, baseUrl: 'http://192.168.1.20:5173' });
  assert.equal(checkEndpoint('http://example.com').ok, false);
  assert.equal(checkEndpoint('https://abc.ngrok-free.app').ok, false, 'public tunnels refused even with https');
  assert.equal(checkEndpoint('https://festiflow.example.org').ok, true);
  assert.equal(checkEndpoint('http://user:pw@192.168.1.2').ok, false);
  assert.equal(checkEndpoint('ftp://192.168.1.2').ok, false);
});

test('join links', () => {
  const j = parseJoinLink('http://10.0.2.2:5173/join/winter-market-2026?stall=cocoa')!;
  assert.deepEqual({ baseUrl: j.baseUrl, eventId: j.eventId, stallId: j.stallId, ok: j.endpoint.ok }, { baseUrl: 'http://10.0.2.2:5173', eventId: 'winter-market-2026', stallId: 'cocoa', ok: true });
  assert.equal(parseJoinLink('http://10.0.2.2:5173/join/winter-market-2026')!.stallId, null);
  assert.equal(parseJoinLink('http://10.0.2.2:5173/pass'), null);
  assert.equal(parseJoinLink('not a url'), null);
  assert.equal(parseJoinLink('http://evil.example/join/x')!.endpoint.ok, false);
});

test('on-device zones: accurate fresh readings map to a zone; others are dropped', () => {
  const geo = { originLat: 12.9716, originLng: 77.5946, rotationDeg: 0 };
  const ev = { ...makeWinterMarketEvent(), geo };
  const now = 1_800_000_000_000;
  // Postcard table centre is (16, 34) metres: north 34 m, east 16 m.
  const lat = geo.originLat + 34 / 111_195;
  const lng = geo.originLng + 16 / (111_195 * Math.cos((geo.originLat * Math.PI) / 180));
  const [x, y] = toVenueMetres(geo, lat, lng);
  assert.ok(Math.abs(x - 16) < 0.2 && Math.abs(y - 34) < 0.2, `${x},${y}`);
  assert.deepEqual(locateZone(ev, { latitude: lat, longitude: lng, accuracy: 2, timestamp: now }, now), { zoneId: 'z-postcards' });
  // A 10 m disk in a 12 m zone reaches its edges: ambiguous, dropped.
  assert.deepEqual(locateZone(ev, { latitude: lat, longitude: lng, accuracy: 10, timestamp: now }, now), { zoneId: null, reason: 'boundary' });
  assert.deepEqual(locateZone(ev, { latitude: lat, longitude: lng, accuracy: 80, timestamp: now }, now), { zoneId: null, reason: 'inaccurate' });
  assert.deepEqual(locateZone(ev, { latitude: lat, longitude: lng, accuracy: null, timestamp: now }, now), { zoneId: null, reason: 'inaccurate' });
  assert.deepEqual(locateZone(ev, { latitude: lat, longitude: lng, accuracy: 10, timestamp: now - 61_000 }, now), { zoneId: null, reason: 'stale' });
  assert.deepEqual(locateZone(ev, { latitude: geo.originLat + 0.01, longitude: lng, accuracy: 10, timestamp: now }, now), { zoneId: null, reason: 'outside' });
  assert.deepEqual(locateZone(makeWinterMarketEvent(), { latitude: lat, longitude: lng, accuracy: 10, timestamp: now }, now), { zoneId: null, reason: 'no-anchor' });
  // Rotation: venue rotated 90° clockwise from east.
  const rot = { ...geo, rotationDeg: 90 };
  const [rx, ry] = toVenueMetres(rot, geo.originLat - 10 / 111_195, geo.originLng);
  assert.ok(Math.abs(rx - 10) < 0.1 && Math.abs(ry) < 0.1, `${rx},${ry}`);
});

test('URL parsing without the URL class (React Native safe)', () => {
  assert.deepEqual(checkEndpoint('http://user:pw@192.168.1.5:3000'), { ok: false, reason: 'Credentials in URLs are not allowed.' });
  assert.deepEqual(checkEndpoint('HTTP://192.168.1.5:3000/some/path?x=1#y'), { ok: true, baseUrl: 'http://192.168.1.5:3000' });
  assert.deepEqual(checkEndpoint('https://[::1]:3000'), { ok: true, baseUrl: 'https://[::1]:3000' });
  assert.equal(checkEndpoint('http://[::1]:3000').ok, false, 'plain HTTP is IPv4-private only');
  assert.equal(checkEndpoint('ftp://192.168.1.5').ok, false);
  assert.equal(checkEndpoint('not a url').ok, false);
  assert.equal(checkEndpoint('https://x.ngrok-free.app').ok, false);
  const link = parseJoinLink('http://10.0.2.2:5173/join/winter-market/?x=1&stall=hot%2Dcocoa#frag');
  assert.equal(link?.eventId, 'winter-market');
  assert.equal(link?.stallId, 'hot-cocoa');
  assert.equal(parseJoinLink('http://10.0.2.2:5173/join/a?stall=bad%20id')?.stallId, null);
  assert.equal(parseJoinLink('http://10.0.2.2:5173/join/a/b'), null);
});

test('on-device zones: the accuracy disk must sit strictly inside one zone', () => {
  const geo = { originLat: 12.9716, originLng: 77.5946, rotationDeg: 0 };
  const ev = { ...makeWinterMarketEvent(), geo };
  const now = 1_800_000_000_000;
  const at = (x: number, y: number, accuracy: number) => locateZone(ev, {
    latitude: geo.originLat + y / 111_195,
    longitude: geo.originLng + x / (111_195 * Math.cos((geo.originLat * Math.PI) / 180)),
    accuracy, timestamp: now,
  }, now);
  assert.deepEqual(at(16, 5, 2), { zoneId: 'z-cocoa' });
  assert.deepEqual(at(16, 9.5, 2), { zoneId: null, reason: 'boundary' }, 'cocoa/plaza edge (reported by simulation review)');
  assert.deepEqual(at(30, 17, 2), { zoneId: 'z-plaza' });
  assert.deepEqual(at(30, 24, 2), { zoneId: null, reason: 'boundary' }, 'plaza edge');
  assert.deepEqual(at(45, 26, 2), { zoneId: null, reason: 'boundary' }, 'stage touches the plaza');
  assert.deepEqual(at(50, 32, 2), { zoneId: 'z-stage' });
  assert.deepEqual(at(30, 5, 2), { zoneId: null, reason: 'outside' });
  assert.deepEqual(at(16, 5, 0), { zoneId: 'z-cocoa' });
});
