import { expect, test } from '@playwright/test';

const EVENT = 'winter-market-e2e';

test('guest join, vendor call and one-time redemption cross two browser contexts', async ({ browser }) => {
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const vendorCtx = await browser.newContext();
  const organiserCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  const vendor = await vendorCtx.newPage();
  const organiser = await organiserCtx.newPage();

  // Guest scans the stall QR (public join link) and joins once.
  await guest.goto(`/join/${EVENT}?stall=cocoa`);
  await expect(guest.getByTestId('run-status')).toContainText(/in-memory store|DynamoDB/);
  await expect(guest.getByTestId('mock-banner')).toHaveCount(0);
  await guest.getByRole('button', { name: 'Join the queue' }).click();
  await expect(guest).toHaveURL(/\/pass$/);
  await expect(guest.getByTestId('ticket-number')).toHaveText('C1');
  await expect(guest.getByTestId('ticket-status')).toHaveText('0 ahead of you');
  await guest.screenshot({ path: 'test-results/screens/1-guest-pass.png', fullPage: true });

  // Reloading recovers the same pass (no second ticket).
  await guest.goto(`/join/${EVENT}?stall=cocoa`);
  await expect(guest).toHaveURL(/\/pass$/);
  await expect(guest.getByTestId('ticket-number')).toHaveText('C1');

  // Organiser sees the live count.
  await organiser.goto(`/organiser?event=${EVENT}`);
  await organiser.getByRole('button', { name: 'Organiser' }).click();
  await expect(organiser.getByTestId('live-waiting-cocoa')).toHaveText('1');

  // Vendor, in a different browser context, calls the next guest.
  await vendor.goto(`/vendor?event=${EVENT}`);
  await vendor.getByRole('button', { name: 'Cocoa vendor' }).click();
  await vendor.getByTestId('call-next').click();
  await expect(vendor.getByTestId('vendor-message')).toContainText('Called C1');

  // The state change crosses to the guest's context via polling: called + reminder + private pass.
  await expect(guest.getByTestId('ticket-status')).toHaveText('Called');
  await expect(guest.getByRole('alert').filter({ hasText: 'is called' })).toBeVisible();
  const code = (await guest.getByTestId('proof-code').textContent())!.trim();
  await guest.screenshot({ path: 'test-results/screens/2-guest-called.png', fullPage: true });
  await vendor.screenshot({ path: 'test-results/screens/3-vendor-called.png', fullPage: true });
  expect(code).toMatch(/^[0-9A-Z]{4}( [0-9A-Z]{4}){3}$/);

  // Wrong code is rejected, right code redeems once.
  await vendor.getByLabel('Pass code for C1').fill('AAAA BBBB CCCC DDDD');
  await vendor.getByRole('button', { name: 'Redeem' }).click();
  await expect(vendor.getByTestId('vendor-message')).toContainText('does not match');
  await vendor.getByLabel('Pass code for C1').fill(code);
  const ticketId = await vendor.evaluate(async () => (await (await fetch('/api/stalls/cocoa/called')).json()).tickets[0].id as string);
  await vendor.getByRole('button', { name: 'Redeem' }).click();
  await expect(vendor.getByTestId('vendor-message')).toContainText('C1 redeemed');

  // A second redemption of the same pass is denied.
  const dup = await vendor.evaluate(async ([id, proof]) => {
    const r = await fetch(`/api/tickets/${id}/redeem`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proof }) });
    return { status: r.status, code: (await r.json()).error?.code };
  }, [ticketId, code.replace(/ /g, '')] as const);
  expect(dup).toEqual({ status: 409, code: 'INVALID_TRANSITION' });

  // Guest sees the ticket has ended.
  await expect(guest.getByText('C1 is no longer active', { exact: false })).toBeVisible();

  // Organiser compares staffing plans on live counts.
  await organiser.getByTestId('compare-live').click();
  await expect(organiser.getByTestId('comparison').first()).toContainText('LIVE COUNTS');
  await organiser.setViewportSize({ width: 1280, height: 900 });
  await organiser.screenshot({ path: 'test-results/screens/4-organiser.png', fullPage: true });

  await Promise.all([guestCtx.close(), vendorCtx.close(), organiserCtx.close()]);
});

test('guests cannot act as vendors; roles come from the server session', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/join/${EVENT}?stall=photos`);
  await page.getByRole('button', { name: 'Join the queue' }).click();
  await expect(page).toHaveURL(/\/pass$/);
  const res = await page.evaluate(async () => {
    const r = await fetch('/api/stalls/photos/next', { method: 'POST', headers: { 'content-type': 'application/json', 'x-role': 'vendor' }, body: JSON.stringify({ laneId: 'photos-1', role: 'vendor' }) });
    return r.status;
  });
  expect(res).toBe(403);
  await ctx.close();
});

test('organiser rehearsal shows the 60/20 surge favouring 3+1 with the photo downside', async ({ page }) => {
  await page.goto(`/organiser?event=${EVENT}`);
  await page.getByRole('button', { name: 'Organiser' }).click();
  const rehearsal = page.locator('section').filter({ hasText: 'Rehearsal: carol concert surge' });
  await expect(rehearsal.getByTestId('verdict')).toHaveText('Consider 3 cocoa + 1 photos');
  await expect(rehearsal).toContainText('Downside: Santa photos takes 20 min instead of 10 min');
  await rehearsal.getByLabel('Demand').selectOption({ index: 1 });
  await expect(rehearsal.getByTestId('verdict')).toHaveText('Keep 2 cocoa + 2 photos');
});
