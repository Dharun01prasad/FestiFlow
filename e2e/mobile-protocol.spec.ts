// The guest app's network path (apps/mobile) against the real API and the real web vendor desk.
// It drives the same @festiflow/client calls the Expo app makes: join-link parsing, endpoint policy,
// Bearer session, join, /me/pass polling, zone observations and withdrawal.
// This is a protocol-level check from Node. It is NOT an Android device test (see apps/mobile/README.md).
import { expect, test } from '@playwright/test';
import { ApiError, checkEndpoint, createClient, parseJoinLink } from '@festiflow/client';

const EVENT = 'winter-market-e2e';

test('mobile client joins with a Bearer session; the web vendor redeems its one-time proof', async ({ browser, baseURL }) => {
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

  // 5. The photo vendor, in a real browser, calls the next guest.
  const vendorCtx = await browser.newContext();
  const vendor = await vendorCtx.newPage();
  await vendor.goto(`/vendor?event=${EVENT}`);
  await vendor.getByRole('button', { name: 'Photo vendor' }).click();
  await vendor.getByTestId('call-next').click();
  await expect(vendor.getByTestId('vendor-message')).toContainText(`Called ${number}`);

  // 6. The phone's next poll shows the call with an expiry for the countdown.
  await expect.poll(async () => (await phone.myPass()).data.pass?.ticket.status, { timeout: 10_000 }).toBe('called');
  expect((await phone.myPass()).data.pass?.ticket.expiresAt).toBeTruthy();

  // 7. The vendor types the code shown on the phone (grouped in fours): redeemed once.
  await vendor.getByLabel(`Pass code for ${number}`).fill(proof.replace(/(.{4})(?=.)/g, '$1 '));
  await vendor.getByRole('button', { name: 'Redeem' }).click();
  await expect(vendor.getByTestId('vendor-message')).toContainText(`${number} redeemed`);
  await vendor.screenshot({ path: 'test-results/screens/5-vendor-redeemed-mobile-pass.png', fullPage: true });

  // 8. The phone sees the ticket resolved (the app then deletes the proof); a replay is refused.
  await expect.poll(async () => (await phone.myPass()).data.pass?.ticket.status ?? 'none', { timeout: 10_000 }).not.toBe('called');
  const ticketId = joined.data.pass.ticket.id;
  const replay = await vendor.evaluate(async ([id, p]) => {
    const r = await fetch(`/api/tickets/${id}/redeem`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proof: p }) });
    return { status: r.status, code: (await r.json()).error?.code };
  }, [ticketId, proof] as const);
  expect(replay).toEqual({ status: 409, code: 'INVALID_TRANSITION' });

  // A guest Bearer token cannot act as a vendor.
  await expect(phone.callNext('photos', { laneId: 'lane-photos-1' })).rejects.toBeInstanceOf(ApiError);

  await vendorCtx.close();
});
