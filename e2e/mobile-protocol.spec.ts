// The guest app's network path (apps/mobile) against the real API, with a vendor device on the same protocol.
// It drives the same @festiflow/client calls the Expo app makes: join-link parsing, endpoint policy,
// Bearer session, join, /me/pass polling, zone observations and withdrawal.
// This is a protocol-level check from Node. It is NOT an Android device test (see apps/mobile/README.md).
import { expect, test } from '@playwright/test';
import { ApiError, checkEndpoint, createClient, parseJoinLink } from '@festiflow/client';

const EVENT = 'winter-market-e2e';

test('mobile client joins with a Bearer session; the vendor redeems its one-time proof', async ({ baseURL }) => {
  // 1. The phone scans the stall's join QR. The API base is the link origin (Vite proxies /api).
  const link = parseJoinLink(`${baseURL}/join/${EVENT}?stall=photos`);
  expect(link).not.toBeNull();
  const endpoint = checkEndpoint(link!.baseUrl);
  expect(endpoint.ok).toBe(true);
  expect(checkEndpoint('https://festiflow.trycloudflare.com').ok).toBe(false);

  let token: string | null = null;
  const phone = createClient({ baseUrl: link!.baseUrl, getSessionToken: () => token });

  // 2. Server-bound guest session as a Bearer token (no cookies on the phone).
  const session = await phone.guestSession({ eventId: link!.eventId });
  expect(session.data.principal.role).toBe('guest');
  token = session.data.token;

  // 3. Join; the one-time proof is returned once and kept on the device.
  const joined = await phone.joinQueue(link!.eventId, { stallId: link!.stallId! });
  const { proof } = joined.data;
  const number = joined.data.pass.ticket.number;
  expect(number).toMatch(/^P\d+$/);
  expect(proof).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/);

  // Re-joining is refused; the active pass is recovered from /me/pass, without the proof.
  await expect(phone.joinQueue(link!.eventId, { stallId: 'photos' })).rejects.toMatchObject({ code: 'ALREADY_ACTIVE' });
  const recovered = await phone.myPass();
  expect(recovered.data.pass?.ticket.number).toBe(number);
  expect(JSON.stringify(recovered.data)).not.toContain(proof);

  // 4. Opt-in zone sharing: only a zone id is accepted, coordinates are refused, opt-out withdraws.
  await phone.observe(EVENT, { zoneId: 'z-plaza', observedAt: new Date().toISOString() });
  const withCoords = await fetch(`${link!.baseUrl}/api/events/${EVENT}/observations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ zoneId: 'z-plaza', observedAt: new Date().toISOString(), lat: 12.97, lng: 77.59 }),
  });
  expect(withCoords.status).toBe(400);
  await phone.withdrawObservations(EVENT);

  // 5. The photo vendor's device (sample staff code on the seeded e2e event, Bearer token) calls the next guest.
  let vendorToken: string | null = null;
  const vendor = createClient({ baseUrl: link!.baseUrl, getSessionToken: () => vendorToken, role: 'vendor' });
  vendorToken = (await vendor.staffSession({ code: 'demo-vendor-photos', eventId: EVENT })).data.token;
  const called = await vendor.callNext('photos', { laneId: 'photos-1' });
  expect(called.data.ticket?.number).toBe(number);

  // 6. The phone's next poll shows the call with an expiry for the countdown.
  await expect.poll(async () => (await phone.myPass()).data.pass?.ticket.status, { timeout: 10_000 }).toBe('called');
  expect((await phone.myPass()).data.pass?.ticket.expiresAt).toBeTruthy();

  // 7. The vendor enters the code shown on the phone: redeemed once.
  const redeemed = await vendor.redeem(joined.data.pass.ticket.id, { proof });
  expect(redeemed.data.ticket.status).toBe('redeemed');

  // 8. The phone sees the ticket resolved (the app then deletes the proof); a replay is refused.
  await expect.poll(async () => (await phone.myPass()).data.pass?.ticket.status ?? 'none', { timeout: 10_000 }).not.toBe('called');
  const ticketId = joined.data.pass.ticket.id;
  const replay = await vendor.redeem(ticketId, { proof }).then(() => null, (e: ApiError) => ({ status: e.status, code: e.code }));
  expect(replay).toEqual({ status: 409, code: 'INVALID_TRANSITION' });

  // A guest Bearer token cannot act as a vendor.
  await expect(phone.callNext('photos', { laneId: 'lane-photos-1' })).rejects.toBeInstanceOf(ApiError);

});
