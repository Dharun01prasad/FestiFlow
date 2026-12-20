// Platform (contract 2.0): accounts, organisations, several passes, vendor desk, organiser lists, simulation.
// Runs against the real queue and simulation modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventCodeFrom, eventCodeOf, createManualClock, fromVenueMetres, makeWinterMarketEvent, setupFromEvent } from '@festiflow/contracts';
import type { EventSetup, VenueGeoAnchor } from '@festiflow/contracts';
import { queueModule } from '@festiflow/queue';
import { simulationModule } from '@festiflow/simulation';
import { createApp } from '../src/app.ts';
import { createMemoryKv } from '../src/kv.ts';

function make(mode: 'local-dev' | 'aws' = 'local-dev') {
  const clock = createManualClock('2026-12-19T18:00:00.000Z');
  let seed = 42;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  const kv = createMemoryKv(() => clock.now().getTime());
  const app = createApp({
    mode, queue: queueModule, simulation: simulationModule, moduleKinds: { queue: 'real', simulation: 'real' },
    queueStore: queueModule.createMemoryQueueStore(), kv, baseClock: clock,
    simulationTickMs: 0, random,
  });
  let n = 0;
  async function call(method: string, path: string, o: { token?: string; body?: unknown; cookie?: string; role?: string; headers?: Record<string, string> } = {}) {
    const res = await app({
      method, path,
      headers: {
        'x-request-id': `req-${++n}-abcdefgh`,
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
        ...(o.cookie ? { cookie: o.cookie } : {}),
        ...(o.role ? { 'x-festiflow-role': o.role } : {}),
        ...o.headers,
      },
      body: o.body === undefined ? null : JSON.stringify(o.body),
    });
    return { status: res.status, headers: res.headers, json: JSON.parse(res.body) };
  }
  return { app, call, clock, kv };
}
type H = ReturnType<typeof make>;

const GEO: VenueGeoAnchor = { originLat: 13.0, originLng: 80.2, rotationDeg: 0 };
const at = (x: number, y: number) => fromVenueMetres(GEO, x, y);

function setup(geo: VenueGeoAnchor | null = null): EventSetup {
  const s = setupFromEvent(makeWinterMarketEvent('template'));
  return {
    ...s, name: 'Harbour Night Market', trainedWorkers: 4,
    stalls: [
      { id: 'dumplings', name: 'Dumplings', ticketPrefix: 'D', kind: 'queue', zoneId: 'z-cocoa', lanes: [
        { id: 'dumplings-1', name: 'Counter 1', open: true, serviceSeconds: 60 },
        { id: 'dumplings-2', name: 'Counter 2', open: false, serviceSeconds: 60 },
      ] },
      { id: 'cider', name: 'Hot cider', ticketPrefix: 'H', kind: 'queue', zoneId: 'z-photos', lanes: [{ id: 'cider-1', name: 'Cider tap', open: true, serviceSeconds: 30 }] },
      { id: 'library', name: 'Library', ticketPrefix: 'Y', kind: 'activity', zoneId: 'z-postcards', lanes: [] },
      { id: 'stage-tent', name: 'Stage tent', ticketPrefix: 'F', kind: 'activity', zoneId: 'z-stage', lanes: [] },
    ],
    geo,
  };
}

async function signUp(h: H, body: Record<string, unknown>) {
  const r = await h.call('POST', '/api/auth/signup', { body: { password: 'snowflake-42', ...body } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json as { token: string; account: { id: string; orgId: string | null; stallId: string | null; eventId: string | null } };
}

async function world(h: H, geo: VenueGeoAnchor | null = null) {
  const org = await signUp(h, { role: 'organiser', name: 'Maya', email: 'maya@harbour.example', organisation: 'Harbour Events' });
  const created = await h.call('POST', '/api/events', { token: org.token, body: setup(geo) });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const eventId = created.json.event.id as string;
  const inviteFor = (stallId: string) => created.json.staffCodes.find((c: { stallId: string | null }) => c.stallId === stallId).code as string;
  const vendor = await signUp(h, { role: 'vendor', name: 'Dev', email: 'dev@harbour.example', inviteCode: inviteFor('dumplings').toLowerCase() });
  return { org, eventId, inviteFor, vendor };
}

test('organiser sign-up creates an organisation; email is unique per role; sign-in checks the password', async () => {
  const h = make();
  const org = await signUp(h, { role: 'organiser', name: 'Maya', email: 'Maya@Harbour.example ', organisation: 'Harbour Events' });
  assert.ok(org.account.orgId);
  const dup = await h.call('POST', '/api/auth/signup', { body: { role: 'organiser', name: 'M', email: 'maya@harbour.example', password: 'another-pass', organisation: 'Other' } });
  assert.equal(dup.status, 400);
  assert.match(dup.json.error.message, /already/);
  // The same email can hold a visitor account.
  await signUp(h, { role: 'visitor', name: 'Maya', email: 'maya@harbour.example' });
  assert.equal((await h.call('POST', '/api/auth/signup', { body: { role: 'organiser', name: 'X', email: 'x@y.z', password: 'short', organisation: 'Org' } })).status, 400);
  const bad = await h.call('POST', '/api/auth/signin', { body: { role: 'organiser', email: 'maya@harbour.example', password: 'wrong-password' } });
  assert.equal(bad.status, 401);
  const ok = await h.call('POST', '/api/auth/signin', { body: { role: 'organiser', email: 'MAYA@harbour.example', password: 'snowflake-42' } });
  assert.equal(ok.status, 200);
  assert.match(ok.headers['set-cookie']!, /^ff_session_org=/);
  assert.equal(ok.json.account.orgName, 'Harbour Events');
  assert.ok(!JSON.stringify(ok.json).includes('passwordHash'));
  const overview = await h.call('GET', '/api/org', { token: ok.json.token });
  assert.equal(overview.json.org.name, 'Harbour Events');
  assert.deepEqual(overview.json.events, []);
});

test('sign-in locks for 15 minutes after five wrong passwords', async () => {
  const h = make();
  await signUp(h, { role: 'visitor', name: 'Ira', email: 'ira@example.org' });
  for (let i = 0; i < 5; i++) assert.equal((await h.call('POST', '/api/auth/signin', { body: { role: 'visitor', email: 'ira@example.org', password: 'nope-nope' } })).status, 401);
  const locked = await h.call('POST', '/api/auth/signin', { body: { role: 'visitor', email: 'ira@example.org', password: 'snowflake-42' } });
  assert.equal(locked.status, 403);
  h.clock.advanceSeconds(15 * 60 + 1);
  assert.equal((await h.call('POST', '/api/auth/signin', { body: { role: 'visitor', email: 'ira@example.org', password: 'snowflake-42' } })).status, 200);
});

test('one browser holds visitor, vendor and organiser sessions in separate cookies', async () => {
  const h = make();
  const { org, vendor } = await world(h);
  const visitor = await signUp(h, { role: 'visitor', name: 'Vik', email: 'vik@example.org' });
  const cookie = `ff_session=${visitor.token}; ff_session_vendor=${vendor.token}; ff_session_org=${org.token}`;
  const as = async (role: string) => (await h.call('GET', '/api/me', { cookie, role })).json;
  assert.equal((await as('guest')).account.name, 'Vik');
  assert.equal((await as('vendor')).account.stallName, 'Dumplings');
  assert.equal((await as('organiser')).account.orgName, 'Harbour Events');
  // Role-specific endpoints read their own cookie whatever the header says.
  assert.equal((await h.call('GET', '/api/desk', { cookie })).status, 200);
  assert.equal((await h.call('GET', '/api/org', { cookie })).status, 200);
  assert.equal((await h.call('GET', '/api/me/passes', { cookie })).status, 200);
});

test('a vendor needs a valid invite code and only sees their own stall', async () => {
  const h = make();
  const { eventId, vendor } = await world(h);
  assert.equal(vendor.account.stallId, 'dumplings');
  assert.equal(vendor.account.eventId, eventId);
  const bad = await h.call('POST', '/api/auth/signup', { body: { role: 'vendor', name: 'Z', email: 'z@example.org', password: 'snowflake-42', inviteCode: 'VEN-0000-0000-0000' } });
  assert.equal(bad.status, 400);
  const desk = await h.call('GET', '/api/desk', { token: vendor.token });
  assert.equal(desk.json.stall.id, 'dumplings');
  assert.equal(desk.json.waiting, 0);
  assert.equal((await h.call('POST', '/api/stalls/cider/next', { token: vendor.token, body: { laneId: 'cider-1' } })).status, 403);
});

test('visitors hold up to three passes, one per stall; proofs stay with the owner until used', async () => {
  const h = make();
  const { eventId, vendor, org } = await world(h);
  const second = await h.call('POST', '/api/events', { token: org.token, body: { ...setup(), name: 'Second market' } });
  const v = await signUp(h, { role: 'visitor', name: 'Vik', email: 'vik@example.org' });
  const join = (ev: string, stallId: string) => h.call('POST', `/api/events/${ev}/tickets`, { token: v.token, body: { stallId } });
  const d = await join(eventId, 'dumplings');
  assert.equal(d.status, 201);
  assert.equal((await join(eventId, 'cider')).status, 201);
  assert.equal((await join(eventId, 'dumplings')).json.error.code, 'ALREADY_ACTIVE');
  assert.equal((await join(second.json.event.id, 'cider')).status, 201);
  const fourth = await join(second.json.event.id, 'dumplings');
  assert.equal(fourth.json.error.code, 'ALREADY_ACTIVE');
  assert.match(fourth.json.error.message, /3 passes/);

  const mine = await h.call('GET', '/api/me/passes', { token: v.token });
  assert.equal(mine.json.passes.length, 3);
  assert.equal(mine.json.passes[0].proof, d.json.proof);
  assert.equal(mine.json.passes[0].stallName, 'Dumplings');
  // Another visitor cannot see or cancel these passes.
  const other = await signUp(h, { role: 'visitor', name: 'Ola', email: 'ola@example.org' });
  assert.equal((await h.call('GET', '/api/me/passes', { token: other.token })).json.passes.length, 0);
  assert.equal((await h.call('POST', `/api/tickets/${d.json.pass.ticket.id}/cancel`, { token: other.token, body: {} })).status, 403);

  // Called and redeemed: the pass and its stored proof are gone.
  const called = await h.call('POST', '/api/stalls/dumplings/next', { token: vendor.token, body: { laneId: 'dumplings-1' } });
  assert.equal(called.json.ticket.number, 'D1');
  const view = (await h.call('GET', '/api/me/passes', { token: v.token })).json.passes[0];
  assert.equal(view.pass.ticket.status, 'called');
  assert.equal(view.counterName, 'Counter 1');
  assert.equal((await h.call('POST', `/api/tickets/${d.json.pass.ticket.id}/redeem`, { token: vendor.token, body: { proof: view.proof } })).json.ticket.status, 'redeemed');
  const after = await h.call('GET', '/api/me/passes', { token: v.token });
  assert.equal(after.json.passes.length, 2);
  assert.ok(!JSON.stringify(after.json).includes(d.json.proof));
  // With a pass used, a new stall can be joined again.
  assert.equal((await join(second.json.event.id, 'dumplings')).status, 201);
});

test('vendor desk: pause, closing time, delay and counters shape what visitors see', async () => {
  const h = make();
  const { eventId, vendor } = await world(h);
  const g = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
  const g2 = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
  await h.call('POST', `/api/events/${eventId}/tickets`, { token: g, body: { stallId: 'dumplings' } });
  await h.call('POST', `/api/events/${eventId}/tickets`, { token: g2, body: { stallId: 'dumplings' } });

  // Running 5 minutes behind: added to every estimate.
  let desk = await h.call('PUT', '/api/desk', { token: vendor.token, body: { delaySeconds: 300, note: 'Cash only' } });
  assert.equal(desk.status, 200, JSON.stringify(desk.json));
  const pass = (await h.call('GET', '/api/me/passes', { token: g2 })).json.passes[0];
  assert.equal(pass.pass.ahead, 1);
  assert.equal(pass.pass.etaSeconds, 60 + 300);
  assert.equal(pass.ops.note, 'Cash only');
  let status = (await h.call('GET', `/api/events/${eventId}/status`)).json.stalls.find((s: { stallId: string }) => s.stallId === 'dumplings');
  assert.equal(status.estWaitSeconds, 2 * 60 + 300);

  // Paused: people waiting keep their place, nobody new joins.
  await h.call('PUT', '/api/desk', { token: vendor.token, body: { paused: true } });
  const g3 = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
  const refused = await h.call('POST', `/api/events/${eventId}/tickets`, { token: g3, body: { stallId: 'dumplings' } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error.message, /Paused/);
  await h.call('PUT', '/api/desk', { token: vendor.token, body: { paused: false, delaySeconds: 0 } });

  // Two waiting at 60 s on one counter: someone joining now is served around 18:02, after a 18:01:30 close.
  await h.call('PUT', '/api/desk', { token: vendor.token, body: { closesAt: '2026-12-19T18:01:30.000Z' } });
  status = (await h.call('GET', `/api/events/${eventId}/status`)).json.stalls.find((s: { stallId: string }) => s.stallId === 'dumplings');
  assert.equal(status.accepting, false);
  assert.match(status.closedReason, /Last orders/);
  await h.call('PUT', '/api/desk', { token: vendor.token, body: { closesAt: null } });

  // Open the second counter and speed up: the event changes version and the wait halves.
  desk = await h.call('PUT', '/api/desk', { token: vendor.token, body: { openLaneIds: ['dumplings-1', 'dumplings-2'], serviceSeconds: 40 } });
  assert.equal(desk.status, 200, JSON.stringify(desk.json));
  assert.deepEqual(desk.json.lanes.map((l: { open: boolean; serviceSeconds: number }) => [l.open, l.serviceSeconds]), [[true, 40], [true, 40]]);
  assert.equal(desk.json.estClearSeconds, 40);
  const ev = (await h.call('GET', `/api/events/${eventId}`)).json.event;
  assert.equal(ev.version, 2);
  // Trained staff limit: 4 trained, cider uses 1, dumplings 2; fine. A bad counter id is refused.
  assert.equal((await h.call('PUT', '/api/desk', { token: vendor.token, body: { openLaneIds: ['cider-1'] } })).status, 400);
  assert.equal((await h.call('PUT', '/api/desk', { token: vendor.token, body: { delaySeconds: -5 } })).status, 400);
});

test('walking advice comes from pinned stalls (nearest warm place), not from the drawn layout', async () => {
  const h = make();
  const { org, eventId, vendor } = await world(h, GEO);
  const g = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
  for (let i = 0; i < 6; i++) {
    const t = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
    await h.call('POST', `/api/events/${eventId}/tickets`, { token: t, body: { stallId: 'dumplings' } });
  }
  await h.call('POST', `/api/events/${eventId}/tickets`, { token: g, body: { stallId: 'dumplings' } });
  // Nothing pinned yet: no walking advice from the sketch.
  let p = (await h.call('GET', '/api/me/passes', { token: g })).json.passes[0];
  assert.equal(p.activityName, null);
  assert.equal(p.pass.advice.kind, 'unavailable');

  // The vendor pins the stall at (10, 10); the organiser places both warm places. The library is listed first but is far away.
  assert.equal((await h.call('PUT', '/api/desk/pin', { token: vendor.token, body: { ...at(10, 10), accuracyM: 8 } })).status, 200);
  assert.equal((await h.call('PUT', `/api/org/events/${eventId}/pins/library`, { token: org.token, body: { x: 55, y: 35 } })).status, 200);
  assert.equal((await h.call('PUT', `/api/org/events/${eventId}/pins/stage-tent`, { token: org.token, body: { x: 22, y: 15 } })).status, 200);
  p = (await h.call('GET', '/api/me/passes', { token: g })).json.passes[0];
  assert.equal(p.activityName, 'Stage tent');
  assert.equal(p.pass.advice.activityStallId, 'stage-tent');
  assert.equal(p.pass.advice.kind, 'roam');
  // 13 m straight line x 1.3 detour / 0.8 m/s = 21 s each way, plus the 60 s buffer back.
  assert.equal(p.pass.advice.requiredSeconds, 21 + 21 + 60);
});

test('vendor pins the stall once, from inside the venue and with an accurate reading; organiser can reset it', async () => {
  const h = make();
  const { org, eventId, vendor } = await world(h, GEO);
  const pin = (body: unknown) => h.call('PUT', '/api/desk/pin', { token: vendor.token, body });
  assert.equal((await h.call('GET', '/api/desk', { token: vendor.token })).json.pin, null);
  assert.equal((await h.call('GET', '/api/desk', { token: vendor.token })).json.venueLocated, true);
  const vague = await pin({ ...at(10, 10), accuracyM: 45 });
  assert.equal(vague.status, 400);
  assert.match(vague.json.error.message, /accurate to about 45 m/);
  assert.equal((await pin({ ...at(200, 10), accuracyM: 5 })).status, 400, 'outside the geofence');
  const ok = await pin({ ...at(12, 8), accuracyM: 6 });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.pin.pinnedBy, 'vendor');
  assert.ok(Math.abs(ok.json.pin.x - 12) < 0.2 && Math.abs(ok.json.pin.y - 8) < 0.2);
  // Static: a second pin is refused, even from somewhere else.
  const again = await pin({ ...at(40, 30), accuracyM: 6 });
  assert.equal(again.status, 409);

  // The public map shows the drawn centre and the pin.
  const map = (await h.call('GET', `/api/events/${eventId}/map`)).json;
  const d = map.stalls.find((s: { stallId: string }) => s.stallId === 'dumplings');
  assert.ok(d.pin && d.movedMetres !== null);
  assert.equal(map.stalls.find((s: { stallId: string }) => s.stallId === 'cider').pin, null);

  // Another organisation cannot reset it; the event's organiser can, and the vendor pins again.
  const rival = await signUp(h, { role: 'organiser', name: 'R', email: 'r@example.org', organisation: 'Rival' });
  assert.equal((await h.call('DELETE', `/api/org/events/${eventId}/pins/dumplings`, { token: rival.token })).status, 403);
  assert.equal((await h.call('DELETE', `/api/org/events/${eventId}/pins/dumplings`, { token: org.token })).status, 200);
  assert.equal((await pin({ ...at(40, 30), accuracyM: 6 })).status, 200);
});

test('without a venue location nothing can be pinned and presence is refused', async () => {
  const h = make();
  const { eventId, vendor } = await world(h);
  assert.equal((await h.call('GET', '/api/desk', { token: vendor.token })).json.venueLocated, false);
  assert.equal((await h.call('PUT', '/api/desk/pin', { token: vendor.token, body: { ...at(10, 10), accuracyM: 5 } })).status, 403);
  const g = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
  assert.equal((await h.call('PUT', `/api/events/${eventId}/presence`, { token: g, body: { shareId: sid(9), cell: 'c1-1', observedAt: '2026-12-19T18:00:00.000Z' } })).status, 403);
});

const sid = (n: number) => `p_${String(n).padStart(2, '0')}abcdefghijklmnopqrstuvwxyz`;

test('presence takes only a share code and a coarse cell; filed under the code, never the account; k=3; cells expire', async () => {
  const h = make();
  const { org, eventId } = await world(h, GEO);
  const now = () => h.clock.now().toISOString();
  const guests: string[] = [];
  for (let i = 0; i < 5; i++) guests.push((await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string);
  const put = (token: string, body: unknown) => h.call('PUT', `/api/events/${eventId}/presence`, { token, body });

  // Coordinates are refused outright, so is a cell outside the grid, a stale time or a missing/weak share code.
  assert.equal((await put(guests[0]!, { shareId: sid(0), cell: 'c1-1', observedAt: now(), lat: 13, lng: 80 })).status, 400);
  assert.equal((await put(guests[0]!, { shareId: sid(0), cell: 'c99-1', observedAt: now() })).status, 400);
  assert.equal((await put(guests[0]!, { shareId: sid(0), cell: 'c1-1', observedAt: '2026-12-19T17:00:00.000Z' })).status, 400, 'stale');
  assert.equal((await put(guests[0]!, { cell: 'c1-1', observedAt: now() })).status, 400, 'no share code');
  assert.equal((await put(guests[0]!, { shareId: 'p_short', cell: 'c1-1', observedAt: now() })).status, 400, 'weak share code');
  // Only a visitor session may send presence.
  assert.ok([401, 403].includes((await put(org.token, { shareId: sid(7), cell: 'c1-1', observedAt: now() })).status));

  for (let i = 0; i < 3; i++) assert.equal((await put(guests[i]!, { shareId: sid(i), cell: 'c1-1', observedAt: now() })).status, 200);
  for (let i = 3; i < 5; i++) assert.equal((await put(guests[i]!, { shareId: sid(i), cell: 'c4-2', observedAt: now() })).status, 200);
  // Sending again with the same code moves the visitor; it never adds a second entry.
  await put(guests[0]!, { shareId: sid(0), cell: 'c1-1', observedAt: now() });

  // The store files cells under share codes only: nothing in a presence row points at a session or account.
  const rows = await h.kv.list<Record<string, unknown>>(`presence#${eventId}`);
  assert.deepEqual(rows.map((r) => r.sk).sort(), [0, 1, 2, 3, 4].map(sid));
  for (const r of rows) assert.deepEqual(Object.keys(r.value).sort(), ['at', 'cell']);
  for (const g of guests) assert.ok(!JSON.stringify(rows).includes(g));

  let live = (await h.call('GET', `/api/org/events/${eventId}/live`, { token: org.token })).json;
  assert.deepEqual(live.heat, [{ cell: 'c1-1', col: 1, row: 1, count: 3 }]);
  assert.equal(live.hiddenCells, 1, 'the cell with 2 people is hidden');
  assert.equal(live.sharing, 5);
  assert.equal(live.minCount, 3);
  assert.ok(!JSON.stringify(live).includes('"lat":13'), 'no visitor coordinates anywhere');
  assert.ok(!JSON.stringify(live).includes('p_'), 'no share codes reach the organiser');
  // Visitors cannot read the live map.
  assert.ok([401, 403].includes((await h.call('GET', `/api/org/events/${eventId}/live`, { token: guests[0] })).status));

  // Stopping sharing withdraws that code's cell at once; the rest expire after 90 s.
  assert.equal((await h.call('DELETE', `/api/events/${eventId}/presence`, { token: guests[0] })).status, 400, 'needs the code');
  await h.call('DELETE', `/api/events/${eventId}/presence`, { token: guests[0], body: { shareId: sid(0) } });
  live = (await h.call('GET', `/api/org/events/${eventId}/live`, { token: org.token })).json;
  assert.deepEqual(live.heat, []);
  assert.equal(live.sharing, 4);
  h.clock.advanceSeconds(91);
  live = (await h.call('GET', `/api/org/events/${eventId}/live`, { token: org.token })).json;
  assert.equal(live.sharing, 0);
});

test('one account cannot flood the heat map with fresh share codes', async () => {
  const h = make();
  const { eventId } = await world(h, GEO);
  const g = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
  const put = (n: number) => h.call('PUT', `/api/events/${eventId}/presence`, { token: g, body: { shareId: sid(n), cell: 'c1-1', observedAt: h.clock.now().toISOString() } });
  for (let i = 0; i < 12; i++) assert.equal((await put(i)).status, 200);
  const blocked = await put(12);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.json.error.code, 'RATE_LIMITED');
  h.clock.advanceSeconds(61);
  assert.equal((await put(13)).status, 200, 'allowed again after a minute');
  // The rate counter holds a number only.
  const rate = await h.kv.list<Record<string, unknown>>(`presrate#${eventId}`);
  for (const r of rate) assert.deepEqual(Object.keys(r.value).sort(), ['n', 'since']);
});

test('organiser sees vendors, invite codes and visitors; removing a vendor ends their access', async () => {
  const h = make();
  const { org, eventId, vendor } = await world(h);
  const visitor = await signUp(h, { role: 'visitor', name: 'Vik', email: 'vik@example.org' });
  await h.call('POST', `/api/events/${eventId}/tickets`, { token: visitor.token, body: { stallId: 'cider' } });
  const anon = (await h.call('POST', '/api/sessions/guest', { body: {} })).json.token as string;
  await h.call('POST', `/api/events/${eventId}/tickets`, { token: anon, body: { stallId: 'cider' } });

  const vendors = await h.call('GET', '/api/org/vendors', { token: org.token });
  assert.deepEqual(vendors.json.vendors.map((v: { name: string; stallName: string }) => `${v.name}@${v.stallName}`), ['Dev@Dumplings']);
  assert.ok(vendors.json.inviteCodes.some((c: { stallId: string }) => c.stallId === 'cider'));
  const visitors = await h.call('GET', '/api/org/visitors', { token: org.token });
  assert.deepEqual(visitors.json.visitors.map((v: { number: string; visitor: string }) => `${v.number}:${v.visitor}`), ['H1:Vik', 'H2:Guest']);
  const overview = await h.call('GET', '/api/org', { token: org.token });
  assert.equal(overview.json.totals.waiting, 2);
  assert.equal(overview.json.totals.vendors, 1);

  // Another organisation cannot see or remove them.
  const rival = await signUp(h, { role: 'organiser', name: 'R', email: 'r@example.org', organisation: 'Rival' });
  assert.equal((await h.call('DELETE', `/api/org/vendors/${vendor.account.id}`, { token: rival.token })).status, 404);
  assert.equal((await h.call('GET', `/api/events/${eventId}/snapshot`, { token: rival.token })).status, 403);

  assert.equal((await h.call('DELETE', `/api/org/vendors/${vendor.account.id}`, { token: org.token })).status, 200);
  assert.equal((await h.call('GET', '/api/desk', { token: vendor.token })).status, 401);
  assert.equal((await h.call('GET', '/api/org/vendors', { token: org.token })).json.vendors.length, 0);
});

test('simulation: demo accounts, simulated visitors joining and being served, labelled as simulated', async () => {
  const h = make();
  const start = await h.call('POST', '/api/demo/simulation', { body: { action: 'start' } });
  assert.equal(start.status, 200, JSON.stringify(start.json));
  assert.equal(start.json.running, true);
  assert.deepEqual(start.json.accounts.map((a: { key: string }) => a.key), ['organiser', 'vendor-cocoa', 'vendor-photos', 'visitor']);
  for (let i = 0; i < 120; i++) {
    h.clock.advanceSeconds(2);
    await h.app.simulation.tick();
  }
  const s = (await h.call('GET', '/api/demo/simulation')).json;
  assert.ok(s.stats.joined > 10, JSON.stringify(s.stats));
  assert.ok(s.stats.served > 5, JSON.stringify(s.stats));
  assert.ok(s.stats.waitingNow > 0);

  // The demo accounts work like real ones.
  const organiser = await h.call('POST', '/api/demo/signin', { body: { account: 'organiser' } });
  assert.match(organiser.headers['set-cookie']!, /^ff_session_org=/);
  const overview = await h.call('GET', '/api/org', { token: organiser.json.token });
  assert.equal(overview.json.events[0].id, 'winter-market-live');
  assert.equal(overview.json.events[0].stalls.filter((x: { kind: string }) => x.kind === 'queue').length, 3);
  // Live map: stalls pinned by the simulated vendors (cocoa and bakery swapped sides, photos unpinned), crowd heat from simulated phones.
  const live = (await h.call('GET', '/api/org/events/winter-market-live/live', { token: organiser.json.token })).json;
  const pinned = Object.fromEntries(live.map.stalls.map((st: { stallId: string; pin: unknown; movedMetres: number | null }) => [st.stallId, st.pin ? st.movedMetres : null]));
  assert.equal(pinned.photos, null);
  assert.ok(pinned.cocoa > 10 && pinned.bakery > 10, 'cocoa and bakery were pinned away from where they were drawn');
  assert.ok(live.sharing > 0 && live.heat.length >= 3, `heat squares: ${live.heat.length}`);
  // The demo market is laid out like an organiser's: entrance and stalls only.
  assert.deepEqual([...new Set(live.map.zones.map((z: { kind: string }) => z.kind))].sort(), ['activity', 'entrance', 'queue']);
  assert.ok(live.heat.every((c: { count: number }) => c.count >= 3));
  const visitors = await h.call('GET', '/api/org/visitors', { token: organiser.json.token });
  assert.ok(visitors.json.visitors.every((v: { simulated: boolean; visitor: string }) => v.simulated && v.visitor === 'Simulated visitor'));
  const cocoa = await h.call('POST', '/api/demo/signin', { body: { account: 'vendor-cocoa' } });
  assert.equal((await h.call('GET', '/api/desk', { token: cocoa.json.token })).json.stall.name, 'Hot cocoa');
  const pw = await h.call('POST', '/api/auth/signin', { body: { role: 'visitor', email: 'visitor@demo.festiflow', password: 'winter-demo-2026' } });
  assert.equal(pw.status, 200);
  const me = await h.call('POST', '/api/events/winter-market-live/tickets', { token: pw.json.token, body: { stallId: 'bakery' } });
  assert.equal(me.status, 201, JSON.stringify(me.json));

  const stop = await h.call('POST', '/api/demo/simulation', { body: { action: 'stop' } });
  assert.equal(stop.json.running, false);
});

test('aws mode refuses the simulation and demo sign-in', async () => {
  const h = make('aws');
  assert.equal((await h.call('POST', '/api/demo/simulation', { body: { action: 'start' } })).status, 403);
  assert.equal((await h.call('POST', '/api/demo/signin', { body: { account: 'organiser' } })).status, 403);
  const s = await h.call('GET', '/api/demo/simulation');
  assert.equal(s.json.available, false);
  assert.deepEqual(s.json.accounts, []);
});

test('aws demo deployment: simulation enabled, no timer, advances on requests across instances sharing one store', async () => {
  const clock = createManualClock('2026-12-19T18:00:00.000Z');
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
  const kv = createMemoryKv(() => clock.now().getTime());
  const queueStore = queueModule.createMemoryQueueStore();
  // Two "Lambda instances": separate app objects, shared DynamoDB-like stores.
  const mk = () => createApp({
    mode: 'aws', queue: queueModule, simulation: simulationModule, moduleKinds: { queue: 'real', simulation: 'real' },
    queueStore, kv, baseClock: clock, random, enableSimulation: true, proofSecret: 'test-secret-test-secret-test-secret', secureCookies: true,
  });
  const a = mk(), b = mk();
  let n = 0;
  const call = async (app: typeof a, method: string, path: string, body?: unknown, token?: string) => {
    const res = await app({ method, path, headers: { 'x-request-id': `aws-${++n}-abcdefgh`, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? null : JSON.stringify(body) });
    return { status: res.status, json: JSON.parse(res.body) };
  };
  const started = await call(a, 'POST', '/api/demo/simulation', { action: 'start' });
  assert.equal(started.status, 200);
  assert.equal(started.json.available, true);
  assert.equal(started.json.running, true);
  // Instance b sees the same running simulation and moves it along when polled.
  for (let i = 0; i < 12; i++) {
    clock.advanceSeconds(3);
    await call(i % 2 ? a : b, 'GET', '/api/demo/simulation');
  }
  const st = (await call(b, 'GET', '/api/demo/simulation')).json;
  assert.ok(st.stats.joined > 3, `joined ${st.stats.joined}`);
  // Demo sign-in works there too; sample staff codes and the demo clock stay local-only.
  assert.equal((await call(b, 'POST', '/api/demo/signin', { account: 'organiser' })).status, 200);
  assert.equal((await call(b, 'POST', '/api/demo/clock', { advanceSeconds: 60 })).status, 403);
  assert.equal((await call(a, 'POST', '/api/sessions/staff', { code: 'demo-vendor-cocoa' })).status, 403);
  // Stopping from one instance stops it for all.
  await call(b, 'POST', '/api/demo/simulation', { action: 'stop' });
  assert.equal((await call(a, 'GET', '/api/demo/simulation')).json.running, false);
});

test('event codes: every event has one; visitors open an event by code (any case, with or without FF-), not from a list', async () => {
  const h = make();
  const { org, eventId } = await world(h);
  const overview = (await h.call('GET', '/api/org', { token: org.token })).json;
  const code = overview.events.find((e: { id: string }) => e.id === eventId).code as string;
  assert.match(code, /^FF-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/);
  assert.equal(code, eventCodeOf(eventId));
  for (const typed of [code, code.toLowerCase(), code.slice(3), ` ff ${code.slice(3).toLowerCase()} `]) {
    const r = await h.call('GET', `/api/event-codes/${encodeURIComponent(typed)}`);
    assert.equal(r.status, 200, typed);
    assert.equal(r.json.event.id, eventId);
    assert.equal(r.json.event.code, code);
  }
  assert.equal((await h.call('GET', '/api/event-codes/FF-222222')).status, code === 'FF-222222' ? 200 : 404);
  assert.equal((await h.call('GET', '/api/event-codes/nonsense!')).status, 400);
  // The public status carries the code too.
  assert.equal((await h.call('GET', `/api/events/${eventId}/status`)).json.event.code, code);
});

test('event code parsing: QR links, bare codes and noise', () => {
  const c = eventCodeOf('winter-market-live');
  assert.equal(eventCodeFrom(`https://example.org/e/${c}`), c);
  assert.equal(eventCodeFrom(`https://example.org/e/${c.toLowerCase()}?utm=poster`), c);
  assert.equal(eventCodeFrom(c.slice(3)), c);
  assert.equal(eventCodeFrom('https://example.org/join/x?stall=y'), null);
  assert.equal(eventCodeFrom('FF1:abc:def'), null);
  assert.notEqual(eventCodeOf('a'), eventCodeOf('b'));
});
