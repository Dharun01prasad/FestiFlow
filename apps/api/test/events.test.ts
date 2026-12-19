// Organiser event setup (contract rev 1.2, organiser accounts from 2.0), against the real queue and simulation modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_EVENT_ID, makeWinterMarketEvent, setupFromEvent } from '@festiflow/contracts';
import type { EventSetup } from '@festiflow/contracts';
import { queueModule } from '@festiflow/queue';
import { simulationModule } from '@festiflow/simulation';
import { harness } from './harness.ts';

const make = () => harness({ queue: queueModule, simulation: simulationModule, kinds: 'real' });

function setup(): EventSetup {
  const s = setupFromEvent(makeWinterMarketEvent('template'));
  return {
    ...s,
    name: 'Riverside Lantern Fair',
    trainedWorkers: 6,
    stalls: [
      { id: 'noodles', name: 'Noodle bar', ticketPrefix: 'N', kind: 'queue', zoneId: 'z-cocoa', lanes: [
        { id: 'noodles-1', name: 'Noodle counter 1', open: true, serviceSeconds: 90 },
        { id: 'noodles-2', name: 'Noodle counter 2', open: true, serviceSeconds: 90 },
      ] },
      { id: 'lanterns', name: 'Lantern making', ticketPrefix: 'L', kind: 'queue', zoneId: 'z-photos', lanes: [
        { id: 'lanterns-1', name: 'Lantern table', open: true, serviceSeconds: 300 },
      ] },
      { id: 'tent', name: 'Warm tent', ticketPrefix: 'T', kind: 'activity', zoneId: 'z-postcards', lanes: [] },
    ],
    geo: { originLat: 12.9716, originLng: 77.5946, rotationDeg: 0 },
  };
}

let orgs = 0;
async function organiser(h: ReturnType<typeof make>) {
  const r = await h.call('POST', '/api/auth/signup', { body: { role: 'organiser', name: 'Asha', email: `asha${++orgs}@example.org`, password: 'correct horse battery', organisation: `Lantern Society ${orgs}` } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.token as string;
}

async function create(h: ReturnType<typeof make>, body: EventSetup = setup()) {
  const org = await organiser(h);
  const r = await h.call('POST', '/api/events', { token: org, body });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { ...(r.json as { event: { id: string; version: number; stalls: Array<{ id: string }> }; staffCodes: Array<{ code: string; role: string; stallId: string | null }> }), token: org };
}

test('creating an event needs an organiser account', async () => {
  const h = make();
  assert.equal((await h.call('POST', '/api/events', { body: setup() })).status, 401);
  const g = await h.guest();
  assert.equal((await h.call('POST', '/api/events', { token: g, body: setup() })).status, 403);
  const v = await h.staff('demo-vendor-cocoa');
  assert.equal((await h.call('POST', '/api/events', { token: v, body: setup() })).status, 403);
  // A legacy sample organiser code has no organisation, so it cannot create events.
  assert.equal((await h.call('POST', '/api/events', { token: await h.staff('demo-organiser'), body: setup() })).status, 403);
});

test('an organiser creates an event; it is public, and codes are minted per queue stall', async () => {
  const h = make();
  const c = await create(h);
  assert.match(c.event.id, /^riverside-lantern-fair-[0-9a-z]{5}$/);
  assert.equal(c.event.version, 1);
  const roles = c.staffCodes.map((s) => `${s.role}:${s.stallId}`).sort();
  assert.deepEqual(roles, ['organiser:null', 'vendor:lanterns', 'vendor:noodles']);
  for (const s of c.staffCodes) assert.match(s.code, /^(ORG|VEN)-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  const pub = await h.call('GET', `/api/events/${c.event.id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.json.event.name, 'Riverside Lantern Fair');
  assert.equal(pub.json.event.lanes[0].serviceSecondsSource, 'assumed');
  assert.deepEqual(pub.json.event.geo, { originLat: 12.9716, originLng: 77.5946, rotationDeg: 0 });
  // The event is listed publicly under the organisation.
  const list = await h.call('GET', '/api/events');
  assert.ok(list.json.events.some((e: { id: string; orgName: string }) => e.id === c.event.id && /^Lantern Society/.test(e.orgName)));
  const me = await h.call('GET', '/api/me', { token: c.token, headers: { 'x-festiflow-role': 'organiser' } });
  assert.equal(me.json.principal.role, 'organiser');
  assert.match(me.json.account.orgName, /^Lantern Society/);
});

test('the full queue works on a created event with minted vendor codes', async () => {
  const h = make();
  const c = await create(h);
  const g = await h.guest(c.event.id);
  const join = await h.call('POST', `/api/events/${c.event.id}/tickets`, { token: g, body: { stallId: 'noodles' } });
  assert.equal(join.status, 201, JSON.stringify(join.json));
  assert.equal(join.json.pass.ticket.number, 'N1');
  assert.equal(join.json.pass.etaSeconds, 0);
  const vendorCode = c.staffCodes.find((s) => s.stallId === 'noodles')!.code;
  const v = await h.staff(vendorCode.toLowerCase()); // codes are case-insensitive
  const called = await h.call('POST', '/api/stalls/noodles/next', { token: v, body: { laneId: 'noodles-1' } });
  assert.equal(called.status, 200, JSON.stringify(called.json));
  const redeem = await h.call('POST', `/api/tickets/${called.json.ticket.id}/redeem`, { token: v, body: { proof: join.json.proof } });
  assert.equal(redeem.json.ticket.status, 'redeemed');
  // Organiser snapshot and compare use the created event's stalls.
  const snap = await h.call('GET', `/api/events/${c.event.id}/snapshot`, { token: c.token });
  assert.deepEqual(snap.json.snapshot.queues.map((q: { stallId: string }) => q.stallId).sort(), ['lanterns', 'noodles']);
  const plans = [{ id: 'now', label: 'Now', workers: { noodles: 2, lanterns: 1 } }, { id: 'alt', label: 'Alt', workers: { noodles: 1, lanterns: 2 } }];
  const cmp = await h.call('POST', `/api/events/${c.event.id}/compare`, { token: c.token, body: { baselinePlanId: 'now', plans } });
  assert.equal(cmp.status, 200, JSON.stringify(cmp.json));
});

test('sample codes cannot reach a created event; minted codes cannot reach the demo', async () => {
  const h = make();
  const c = await create(h);
  const r = await h.call('POST', '/api/sessions/staff', { body: { code: 'demo-organiser', eventId: c.event.id } });
  assert.equal(r.status, 403);
  const vendorCode = c.staffCodes.find((s) => s.stallId === 'noodles')!.code;
  const v = await h.call('POST', '/api/sessions/staff', { body: { code: vendorCode, eventId: DEMO_EVENT_ID } });
  assert.equal(v.json.principal.eventId, c.event.id);
  assert.equal((await h.call('POST', '/api/sessions/staff', { body: { code: 'VEN-0000-0000-0000' } })).status, 401);
});

test('updates need the current version; the seeded demo is read-only', async () => {
  const h = make();
  const c = await create(h);
  const body = { ...setup(), name: 'Riverside Lantern Fair (late)' };
  assert.equal((await h.call('PUT', `/api/events/${c.event.id}`, { token: c.token, body })).status, 400);
  const stale = await h.call('PUT', `/api/events/${c.event.id}`, { token: c.token, body, headers: { 'if-match-version': '7' } });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error.code, 'VERSION_CONFLICT');
  const ok = await h.call('PUT', `/api/events/${c.event.id}`, { token: c.token, body, headers: { 'if-match-version': '1' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.event.version, 2);
  const org = await organiser(h);
  const demo = await h.call('PUT', `/api/events/${DEMO_EVENT_ID}`, { token: org, body, headers: { 'if-match-version': '1' } });
  assert.equal(demo.status, 403);
  // Another event's organiser cannot edit it.
  const other = await create(h);
  assert.equal((await h.call('PUT', `/api/events/${c.event.id}`, { token: other.token, body, headers: { 'if-match-version': '2' } })).status, 403);
});

test('a stall with guests waiting cannot be removed; codes follow stall changes', async () => {
  const h = make();
  const c = await create(h);
  const g = await h.guest(c.event.id);
  await h.call('POST', `/api/events/${c.event.id}/tickets`, { token: g, body: { stallId: 'lanterns' } });
  const without = { ...setup(), stalls: setup().stalls.filter((s) => s.id !== 'lanterns') };
  const blocked = await h.call('PUT', `/api/events/${c.event.id}`, { token: c.token, body: without, headers: { 'if-match-version': '1' } });
  assert.equal(blocked.status, 400);
  assert.match(blocked.json.error.message, /Lantern making.*1 guest/);
  // Noodles has no guests, so it can go; its vendor code stops working.
  const noodleCode = c.staffCodes.find((s) => s.stallId === 'noodles')!.code;
  const noNoodles = { ...setup(), stalls: setup().stalls.filter((s) => s.id !== 'noodles') };
  const ok = await h.call('PUT', `/api/events/${c.event.id}`, { token: c.token, body: noNoodles, headers: { 'if-match-version': '1' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.ok(!ok.json.staffCodes.some((s: { stallId: string }) => s.stallId === 'noodles'));
  assert.equal(ok.json.staffCodes.find((s: { role: string }) => s.role === 'organiser').code, c.staffCodes.find((s) => s.role === 'organiser')!.code);
  assert.equal((await h.call('POST', '/api/sessions/staff', { body: { code: noodleCode } })).status, 401);
});

test('invalid setups are refused with a clear message', async () => {
  const h = make();
  const org = await organiser(h);
  const cases: Array<[EventSetup, RegExp]> = [
    [{ ...setup(), stalls: setup().stalls.map((s) => ({ ...s, ticketPrefix: 'N' })) }, /Ticket prefix "N"/],
    [{ ...setup(), zones: setup().zones.map((z, i) => (i === 0 ? { ...z, polygon: [[0, 0], [61, 0], [61, 5]] as Array<[number, number]> } : z)) }, /x must be a number from 0 to 60/],
    [{ ...setup(), stalls: [setup().stalls[2]!] }, /at least one queue stall/],
    [{ ...setup(), endsAt: setup().startsAt }, /end after it starts/],
    [{ ...setup(), timezone: 'Mars/Olympus' }, /IANA time zone/],
    [{ ...setup(), stalls: setup().stalls.map((s) => (s.id === 'noodles' ? { ...s, zoneId: 'nowhere' } : s)) }, /area that does not exist/],
    [{ ...setup(), geo: { originLat: 95, originLng: 0, rotationDeg: 0 } }, /geo.originLat/],
    [{ ...setup(), trainedWorkers: 2 }, /3 open counters need 3 trained staff, but only 2/],
  ];
  for (const [body, re] of cases) {
    const r = await h.call('POST', '/api/events', { token: org, body });
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    assert.match(r.json.error.message, re);
  }
});

test('a retried create returns the same event', async () => {
  const h = make();
  const org = await organiser(h);
  const a = await h.call('POST', '/api/events', { token: org, body: setup(), requestId: 'create-once-1234' });
  const b = await h.call('POST', '/api/events', { token: org, body: setup(), requestId: 'create-once-1234' });
  assert.equal(a.json.event.id, b.json.event.id);
});

test('staff codes are visible only to that event organiser; sign out ends the session', async () => {
  const h = make();
  const c = await create(h);
  const codes = await h.call('GET', `/api/events/${c.event.id}/staff-codes`, { token: c.token });
  assert.equal(codes.json.staffCodes.length, 3);
  const org = await organiser(h);
  assert.equal((await h.call('GET', `/api/events/${c.event.id}/staff-codes`, { token: org })).status, 403);
  const demo = await h.call('GET', `/api/events/${DEMO_EVENT_ID}/staff-codes`, { token: await h.staff('demo-organiser') });
  assert.ok(demo.json.staffCodes.some((s: { code: string }) => s.code === 'demo-vendor-cocoa'));
  const out = await h.call('DELETE', '/api/sessions/current', { token: c.token });
  assert.equal(out.status, 200);
  assert.match(String(out.headers['set-cookie']), /Max-Age=0/);
  assert.equal((await h.call('GET', '/api/me', { token: c.token })).status, 401);
});
