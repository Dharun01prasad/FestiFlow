// Shared API harness and flow tests, run against mocks (app.test.ts) and real modules (app-real.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_EVENT_ID, PLAN_2_2, PLAN_3_1, createManualClock } from '@festiflow/contracts';
import type { QueueModule, SimulationModule } from '@festiflow/contracts';
import { mockQueueModule, mockSimulationModule } from '@festiflow/mocks';
import { createApp } from '../src/app.ts';
import { createMemoryKv } from '../src/kv.ts';

export function harness(opts: { queue?: QueueModule; simulation?: SimulationModule; mode?: 'local-dev' | 'demo' | 'aws'; kinds?: 'mock' | 'real' } = {}) {
  const queue = opts.queue ?? mockQueueModule;
  const simulation = opts.simulation ?? mockSimulationModule;
  const clock = createManualClock('2026-12-19T18:00:00.000Z');
  const kind = opts.kinds ?? 'mock';
  const app = createApp({
    mode: opts.mode ?? 'local-dev', queue, simulation, moduleKinds: { queue: kind, simulation: kind },
    queueStore: queue.createMemoryQueueStore(), kv: createMemoryKv(() => clock.now().getTime()), baseClock: clock,
  });
  let n = 0;
  async function call(method: string, path: string, o: { token?: string; body?: unknown; requestId?: string; headers?: Record<string, string> } = {}) {
    const res = await app({
      method, path,
      headers: { 'x-request-id': o.requestId ?? `req-${++n}-abcdefgh`, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...o.headers },
      body: o.body === undefined ? null : JSON.stringify(o.body),
    });
    return { status: res.status, headers: res.headers, json: JSON.parse(res.body) };
  }
  async function guest(eventId = DEMO_EVENT_ID) {
    const r = await call('POST', '/api/sessions/guest', { body: { eventId } });
    assert.equal(r.status, 200);
    return r.json.token as string;
  }
  async function staff(code: string) {
    const r = await call('POST', '/api/sessions/staff', { body: { code } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.token as string;
  }
  return { app, call, guest, staff, clock };
}

export function registerApiFlowTests(label: string, make: () => ReturnType<typeof harness>) {
  test(`[${label}] guest join -> vendor call -> redeem once across two sessions`, async () => {
    const h = make();
    const g = await h.guest();
    const v = await h.staff('demo-vendor-cocoa');
    const join = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g, body: { stallId: 'cocoa' } });
    assert.equal(join.status, 201, JSON.stringify(join.json));
    const { pass, proof } = join.json;
    assert.equal(pass.ticket.number, 'C1');
    assert.match(proof, /^[0-9A-HJKMNP-TV-Z]{16}$/);

    const mine = await h.call('GET', '/api/me/pass', { token: g });
    assert.equal(mine.json.pass.ticket.id, pass.ticket.id);
    assert.ok(!JSON.stringify(mine.json).includes(proof), 'pass must not repeat the proof');

    const called = await h.call('POST', '/api/stalls/cocoa/next', { token: v, body: { laneId: 'cocoa-1' } });
    assert.equal(called.json.ticket.status, 'called');
    const list = await h.call('GET', '/api/stalls/cocoa/called', { token: v });
    assert.deepEqual(list.json.tickets.map((t: { id: string }) => t.id), [pass.ticket.id]);
    assert.ok(!JSON.stringify(list.json).includes('sessionId'));

    const after = await h.call('GET', '/api/me/pass', { token: g });
    assert.equal(after.json.pass.advice.kind, 'go-to-counter');

    const typed = proof.slice(0, 4).toLowerCase() + ' ' + proof.slice(4, 8) + '-' + proof.slice(8);
    const r1 = await h.call('POST', `/api/tickets/${pass.ticket.id}/redeem`, { token: v, body: { proof: typed }, requestId: 'redeem-once-1' });
    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    assert.equal(r1.json.ticket.status, 'redeemed');
    const retry = await h.call('POST', `/api/tickets/${pass.ticket.id}/redeem`, { token: v, body: { proof }, requestId: 'redeem-once-1' });
    assert.deepEqual(retry.json, r1.json, 'identical request id returns the same result');
    const dup = await h.call('POST', `/api/tickets/${pass.ticket.id}/redeem`, { token: v, body: { proof } });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'INVALID_TRANSITION');
    assert.equal((await h.call('GET', '/api/me/pass', { token: g })).json.pass, null);
  });

  test(`[${label}] roles come from the server session, not the request`, async () => {
    const h = make();
    const g = await h.guest();
    const spoof = await h.call('POST', '/api/stalls/cocoa/next', { token: g, body: { laneId: 'cocoa-1', role: 'vendor' }, headers: { 'x-role': 'vendor' } });
    assert.equal(spoof.status, 403);
    const photos = await h.staff('demo-vendor-photos');
    assert.equal((await h.call('POST', '/api/stalls/cocoa/next', { token: photos, body: { laneId: 'cocoa-1' } })).status, 403, 'vendor scoped to own stall');
    assert.equal((await h.call('GET', '/api/stalls/cocoa/called', { token: photos })).status, 403);
    assert.equal((await h.call('GET', `/api/events/${DEMO_EVENT_ID}/snapshot`, { token: photos })).status, 403, 'snapshot is organiser-only');
    assert.equal((await h.call('GET', '/api/me/pass')).status, 401);
    assert.equal((await h.call('GET', '/api/me/pass', { token: 'x'.repeat(43) })).status, 401);
    assert.equal((await h.call('POST', '/api/sessions/staff', { body: { code: 'organiser' } })).status, 401);
  });

  test(`[${label}] wrong stall redeem, one pass per stall, cancel by owner only`, async () => {
    const h = make();
    const g = await h.guest();
    const g2 = await h.guest();
    const pv = await h.staff('demo-vendor-photos');
    const j = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g, body: { stallId: 'cocoa' } });
    // A second queue at another stall is allowed (contract 2.0); a second pass at the same stall is not.
    assert.equal((await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g, body: { stallId: 'photos' } })).status, 201);
    assert.equal((await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g, body: { stallId: 'cocoa' } })).json.error.code, 'ALREADY_ACTIVE');
    const cv = await h.staff('demo-vendor-cocoa');
    await h.call('POST', '/api/stalls/cocoa/next', { token: cv, body: { laneId: 'cocoa-1' } });
    const wrong = await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/redeem`, { token: pv, body: { proof: j.json.proof } });
    assert.equal(wrong.json.error.code, 'WRONG_STALL');
    assert.equal((await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/cancel`, { token: g2, body: {} })).json.error.code, 'FORBIDDEN');
    const c = await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/cancel`, { token: g, body: {} });
    assert.equal(c.json.ticket.status, 'cancelled');
  });

  test(`[${label}] call window: invalid two minutes after the call, then expire and call next`, async () => {
    const h = make();
    const g = await h.guest();
    const g2 = await h.guest();
    const v = await h.staff('demo-vendor-cocoa');
    const j = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g, body: { stallId: 'cocoa' } });
    await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g2, body: { stallId: 'cocoa' } });
    h.clock.set('2026-12-19T18:06:00.000Z');
    const called = await h.call('POST', '/api/stalls/cocoa/next', { token: v, body: { laneId: 'cocoa-1' } });
    assert.equal(called.json.ticket.expiresAt, '2026-12-19T18:08:00.000Z');
    assert.equal((await h.call('POST', '/api/stalls/cocoa/next', { token: v, body: { laneId: 'cocoa-1' } })).json.error.code, 'LANE_BUSY');
    h.clock.set('2026-12-19T18:08:00.000Z');
    const late = await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/redeem`, { token: v, body: { proof: j.json.proof } });
    assert.equal(late.status, 410);
    assert.equal((await h.call('POST', `/api/tickets/${j.json.pass.ticket.id}/expire`, { token: v, body: {} })).json.ticket.status, 'expired');
    assert.equal((await h.call('POST', '/api/stalls/cocoa/next', { token: v, body: { laneId: 'cocoa-1' } })).json.ticket.number, 'C2');
  });

  test(`[${label}] organiser snapshot and compare use live counts`, async () => {
    const h = make();
    const o = await h.staff('demo-organiser');
    for (let i = 0; i < 6; i++) {
      const g = await h.guest();
      await h.call('POST', `/api/events/${DEMO_EVENT_ID}/tickets`, { token: g, body: { stallId: i < 5 ? 'cocoa' : 'photos' } });
    }
    const snap = await h.call('GET', `/api/events/${DEMO_EVENT_ID}/snapshot`, { token: o });
    assert.equal(snap.json.snapshot.source, 'live');
    assert.equal(snap.json.snapshot.seed, null);
    assert.equal(snap.json.snapshot.queues.find((q: { stallId: string }) => q.stallId === 'cocoa').waiting, 5);
    const cmp = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/compare`, { token: o, body: { baselinePlanId: PLAN_2_2.id, plans: [PLAN_2_2, PLAN_3_1] } });
    assert.equal(cmp.status, 200, JSON.stringify(cmp.json));
    assert.equal(cmp.json.comparison.source, 'live');
    const base = cmp.json.comparison.results.find((r: { planId: string }) => r.planId === PLAN_2_2.id);
    assert.equal(base.stalls.find((s: { stallId: string }) => s.stallId === 'cocoa').demand, 5);
  });

  test(`[${label}] observations: zone only, TTL 60 s, withdrawal`, async () => {
    const h = make();
    const g = await h.guest();
    const o = await h.staff('demo-organiser');
    const bad = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/observations`, { token: g, body: { zoneId: 'z-cocoa', observedAt: '2026-12-19T18:00:00.000Z', latitude: 12.9 } });
    assert.equal(bad.status, 400);
    const stale = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/observations`, { token: g, body: { zoneId: 'z-cocoa', observedAt: '2026-12-19T17:58:00.000Z' } });
    assert.equal(stale.json.accepted, false);
    const ok = await h.call('POST', `/api/events/${DEMO_EVENT_ID}/observations`, { token: g, body: { zoneId: 'z-postcards', observedAt: '2026-12-19T18:00:00.000Z' } });
    assert.equal(ok.json.accepted, true);
    const count = async () => (await h.call('GET', `/api/events/${DEMO_EVENT_ID}/snapshot`, { token: o })).json.snapshot.zones.find((z: { zoneId: string }) => z.zoneId === 'z-postcards');
    assert.deepEqual(await count(), { zoneId: 'z-postcards', count: 1, basis: 'opt-in-observations' });
    h.clock.advanceSeconds(61);
    assert.equal((await count()).count, 0, 'expired after 60 s');
    h.clock.set('2026-12-19T18:05:00.000Z');
    await h.call('POST', `/api/events/${DEMO_EVENT_ID}/observations`, { token: g, body: { zoneId: 'z-postcards', observedAt: '2026-12-19T18:05:00.000Z' } });
    assert.equal((await count()).count, 1);
    await h.call('DELETE', `/api/events/${DEMO_EVENT_ID}/observations`, { token: g });
    assert.equal((await count()).count, 0, 'withdrawal removes immediately');
  });
}
