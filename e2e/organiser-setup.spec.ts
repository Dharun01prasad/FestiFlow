import { expect, test } from '@playwright/test';

// Starts from the separate e2e event; the seeded demo event is never touched.
const EVENT = 'winter-market-e2e';

test('organiser sets up an event; guests and vendors use it with minted codes; edits are guarded', async ({ browser }) => {
  const orgCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const guestCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const vendorCtx = await browser.newContext();
  const org = await orgCtx.newPage();
  const guest = await guestCtx.newPage();
  const vendor = await vendorCtx.newPage();

  await org.goto('/');
  await expect(org.getByRole('heading', { name: 'Wait somewhere warmer.' })).toBeVisible();
  await org.screenshot({ path: 'test-results/screens/0-home.png', fullPage: true });

  // The top banner is gone; the seeded event is read-only and offers a copy.
  await org.goto(`/organiser?event=${EVENT}`);
  await expect(org.getByTestId('mode-banner')).toHaveCount(0);
  await org.getByRole('button', { name: 'Organiser' }).click();
  await org.getByTestId('org-setup').click();
  await expect(org.getByText('This is the sample market')).toBeVisible();
  await org.getByTestId('copy-layout').click();

  // The copied layout is valid once named; the form says what is missing until then.
  await org.getByTestId('setup-name').fill('');
  await expect(org.getByTestId('setup-problem')).toContainText('name');
  await org.getByTestId('setup-name').fill('Lantern Fair E2E');
  await org.getByTestId('stall-name-0').fill('Noodle bar');
  await org.getByTestId('stall-prefix-0').fill('N');
  await expect(org.getByTestId('venue-editor')).toBeVisible();
  await org.screenshot({ path: 'test-results/screens/5-organiser-setup.png', fullPage: true });
  await org.getByTestId('setup-save').click();

  // Created: printable join codes and minted staff codes; now signed in to the new event.
  await expect(org.getByText('Lantern Fair E2E is ready')).toBeVisible();
  await expect(org.locator('.join-poster')).toHaveCount(2);
  const joinUrl = (await org.locator('.join-url').first().textContent())!;
  expect(joinUrl).toMatch(/\/join\/lantern-fair-e2e-[0-9a-z]{5}\?stall=noodle-bar$/);
  const vendorCode = (await org.getByTestId('code-vendor-noodle-bar').textContent())!;
  expect(vendorCode).toMatch(/^VEN-/);
  await org.screenshot({ path: 'test-results/screens/6-organiser-codes.png', fullPage: true });

  // A guest joins the new stall: ticket prefix N.
  await guest.goto(new URL(joinUrl).pathname + new URL(joinUrl).search);
  await expect(guest.getByText('Noodle bar')).toBeVisible();
  await guest.getByRole('button', { name: 'Join the queue' }).click();
  await expect(guest.getByTestId('ticket-number')).toHaveText('N1');

  // The vendor signs in with the minted code (no sample buttons for this event) and calls N1.
  await vendor.goto('/vendor');
  await vendor.getByLabel('Staff code').fill(vendorCode);
  await vendor.getByRole('button', { name: 'Sign in' }).click();
  await vendor.getByTestId('call-next').click();
  await expect(vendor.getByTestId('vendor-message')).toContainText('Called N1');

  // Live cockpit for the new event shows its own stalls.
  await org.getByTestId('org-live').click();
  await expect(org.getByRole('rowheader', { name: 'Noodle bar', exact: true })).toBeVisible();

  // Edit: more staff saves as version 2.
  await org.getByTestId('org-setup').click();
  await org.getByTestId('setup-staff').fill('6');
  await org.getByTestId('setup-save').click();
  await expect(org.getByText('Saved version 2')).toBeVisible();

  // Removing the stall that still has a called guest is refused with a reason.
  await org.getByRole('button', { name: 'Remove Noodle bar' }).click();
  await org.getByTestId('setup-save').click();
  await expect(org.getByRole('alert')).toContainText('Noodle bar" still has 1 guest');

  await Promise.all([orgCtx.close(), guestCtx.close(), vendorCtx.close()]);
});
