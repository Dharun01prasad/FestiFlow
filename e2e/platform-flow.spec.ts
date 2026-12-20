// The whole platform through the web app, one browser context per person:
// organiser signs up and creates an event -> a vendor signs up with the invite code ->
// a visitor (no account) gets passes at two stalls -> the vendor calls and checks the visitor in ->
// the organiser sees the queues and the visitor list.
import { expect, test, type Page } from '@playwright/test';

const run = Date.now().toString(36);
const PASSWORD = 'e2e-password-123';

async function signUp(page: Page, as: 'organiser' | 'vendor', fields: { name: string; email: string; org?: string; invite?: string }) {
  await page.goto(`/signup?as=${as}`);
  await page.getByTestId('auth-name').fill(fields.name);
  await page.getByTestId('auth-email').fill(fields.email);
  await page.getByTestId('auth-password').fill(PASSWORD);
  if (fields.org) await page.getByTestId('auth-org').fill(fields.org);
  if (fields.invite) await page.getByTestId('auth-invite').fill(fields.invite);
  await page.getByTestId('auth-submit').click();
}

const stallCard = (page: Page, name: string) => page.locator('[data-testid^="stall-"]').filter({ has: page.getByRole('heading', { name }) });

test('organiser, vendor and visitor each see only their own app, end to end', async ({ browser }) => {
  const orgCtx = await browser.newContext();
  const vendorCtx = await browser.newContext();
  const visitorCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const org = await orgCtx.newPage();
  const vendor = await vendorCtx.newPage();
  const visitor = await visitorCtx.newPage();

  // 1. Organiser signs up, creating the organisation, and lands on an empty dashboard.
  await signUp(org, 'organiser', { name: 'Olive Org', email: `org-${run}@e2e.test`, org: `E2E Markets ${run}` });
  await expect(org).toHaveURL(/\/organiser/);
  await expect(org.getByTestId('first-event')).toBeVisible();
  await expect(org.getByRole('link', { name: /vendor desk/i })).toHaveCount(0);

  // 2. Creates an event from the winter market template and gets join QRs and vendor invite codes.
  await org.getByTestId('new-event').first().click();
  await org.getByTestId('start-sample').click();
  await org.getByTestId('setup-name').fill(`E2E Fair ${run}`);
  await org.getByTestId('setup-save').click();
  await expect(org).toHaveURL(/\/organiser\/events\/[^/?]+\?tab=codes/);
  const eventId = decodeURIComponent(new URL(org.url()).pathname.split('/').pop()!);
  const invite = (await org.getByRole('row', { name: /Vendor: Hot cocoa/ }).locator('code').textContent())!.trim();
  expect(invite.length).toBeGreaterThan(5);
  await org.screenshot({ path: 'test-results/screens/1-org-codes.png', fullPage: true });

  // 3. The cocoa vendor signs up with the invite and lands on their stall's desk.
  await signUp(vendor, 'vendor', { name: 'Cara Cocoa', email: `cocoa-${run}@e2e.test`, invite });
  await expect(vendor).toHaveURL(/\/vendor/);
  await expect(vendor.getByTestId('desk-stall')).toHaveText('Hot cocoa');
  await expect(vendor.getByTestId('desk-waiting')).toHaveText('0');

  // 4. A visitor without an account finds the event and takes passes at two stalls.
  await visitor.goto(`/stalls/${encodeURIComponent(eventId)}`);
  await stallCard(visitor, 'Hot cocoa').getByRole('button', { name: /get a pass/i }).click();
  await expect(visitor).toHaveURL(/\/passes/);
  await visitor.goto(`/stalls/${encodeURIComponent(eventId)}`);
  await stallCard(visitor, 'Santa photos').getByRole('button', { name: /get a pass/i }).click();
  await expect(visitor).toHaveURL(/\/passes/);
  await expect(visitor.getByTestId('pass-card')).toHaveCount(2);
  expect((await visitor.getByTestId('ticket-number').allTextContents()).sort()).toEqual(['C1', 'P1']);
  // While-you-wait tools: keep the screen on (Chromium supports the Wake Lock API) and remember the choice.
  await expect(visitor.getByTestId('wait-tools')).toBeVisible();
  await visitor.getByTestId('keep-awake').click();
  await expect(visitor.getByTestId('keep-awake')).toHaveAttribute('aria-pressed', 'true');
  expect(await visitor.evaluate(() => localStorage.getItem('ff_keep_awake'))).toBe('1');
  await visitor.screenshot({ path: 'test-results/screens/2-visitor-two-passes.png', fullPage: true });

  // 5. The vendor sees one waiting guest and calls them.
  await expect(vendor.getByTestId('desk-waiting')).toHaveText('1');
  await vendor.getByTestId('call-next').first().click();
  await expect(vendor.getByTestId('vendor-message')).toContainText('C1');

  // 6. The visitor's cocoa pass turns into a one-time code.
  const cocoa = visitor.getByTestId('pass-card').filter({ hasText: 'Hot cocoa' });
  const code = (await cocoa.getByTestId('proof-code').textContent({ timeout: 15_000 }))!.trim();
  expect(code).toMatch(/^[0-9A-Z]{4}( [0-9A-Z]{4}){3}$/);
  await visitor.screenshot({ path: 'test-results/screens/3-visitor-called.png', fullPage: true });

  // 7. A wrong code is refused, the right one checks the visitor in.
  await vendor.getByTestId('proof-input').fill('AAAA BBBB CCCC DDDD');
  await vendor.getByTestId('redeem').click();
  await expect(vendor.getByTestId('vendor-message')).toContainText(/match/i);
  await vendor.getByTestId('proof-input').fill(code);
  await vendor.getByTestId('redeem').click();
  await expect(vendor.getByTestId('vendor-message')).toContainText('C1 checked in');
  await vendor.screenshot({ path: 'test-results/screens/4-vendor-checked-in.png', fullPage: true });

  // 8. The visitor keeps the photos pass; the cocoa one is gone.
  await expect(visitor.getByTestId('pass-card')).toHaveCount(1, { timeout: 15_000 });
  await expect(visitor.getByTestId('ticket-number')).toHaveText('P1');

  // 9. The vendor pauses the stall: the visitor's stall list shows it.
  await vendor.getByTestId('toggle-pause').click();
  await visitor.goto(`/stalls/${encodeURIComponent(eventId)}`);
  await expect(stallCard(visitor, 'Hot cocoa').getByRole('button', { name: /get a pass/i })).toBeDisabled();

  // 10. The organiser sees the live queues, the vendor and the visitors.
  await org.goto('/organiser');
  await expect(org.getByTestId('total-waiting')).toHaveText('1');
  await org.getByTestId('org-nav-vendors').click();
  await expect(org.getByTestId('vendor-table')).toContainText('Cara Cocoa');
  await org.getByTestId('org-nav-visitors').click();
  await expect(org.getByTestId('visitor-table')).toContainText('P1');
  await org.screenshot({ path: 'test-results/screens/5-org-visitors.png', fullPage: true });

  // Role separation: the visitor's session cannot open the vendor desk.
  const asVisitor = await visitor.evaluate(async () => (await fetch('/api/desk', { headers: { 'x-festiflow-role': 'vendor' } })).status);
  expect(asVisitor).toBe(401);

  await Promise.all([orgCtx.close(), vendorCtx.close(), visitorCtx.close()]);
});

test('the Simulation button runs a demo market with ready-made accounts', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('simulation-button').click();
  await expect(page).toHaveURL(/\/simulation/);
  // Another test may have started it already on this server.
  await expect(page.getByTestId('sim-start').or(page.getByTestId('sim-stop'))).toBeVisible();
  if (await page.getByTestId('sim-start').isVisible()) await page.getByTestId('sim-start').click();
  await expect.poll(async () => Number(await page.getByTestId('sim-waiting').textContent()), { timeout: 20_000 }).toBeGreaterThan(0);

  // The demo organiser account opens the dashboard with the simulated event live.
  await page.getByTestId('open-organiser').click();
  await expect(page).toHaveURL(/\/organiser/);
  await expect(page.getByTestId('live-event').first()).toContainText('Winter Market (simulation)');
  await page.goto('/simulation');
  await page.getByTestId('sim-stop').click();
  await expect(page.getByTestId('sim-start')).toBeVisible();
});

test('after a visitor signs out, Sign in as organiser or vendor lands in that app, not on /passes', async ({ page }) => {
  const run2 = `${run}r`;
  // An organiser account to sign in with (created through the API, as a second person would).
  const org = await page.request.post('/api/auth/signup', { headers: { 'x-festiflow-role': 'organiser' }, data: { role: 'organiser', name: 'Reg Org', email: `regorg-${run2}@e2e.test`, password: PASSWORD, organisation: `Reg Org ${run2}` } });
  expect(org.ok()).toBe(true);
  await page.context().clearCookies();

  // 1. Sign up / in as a visitor.
  await page.goto('/signup?as=visitor');
  await page.getByTestId('auth-name').fill('Vee Visitor');
  await page.getByTestId('auth-email').fill(`visitor-${run2}@e2e.test`);
  await page.getByTestId('auth-password').fill(PASSWORD);
  await page.getByTestId('auth-submit').click();
  await expect(page).toHaveURL(/\/passes/);

  // 2. Sign out (confirm), staying on /passes.
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('visitor-signout').click();
  await expect(page.getByTestId('visitor-signin')).toBeVisible();
  await expect(page).toHaveURL(/\/passes/);

  // 3. Header Sign in, switch to Organiser, sign in: lands on the organiser dashboard.
  await page.getByTestId('visitor-signin').click();
  await page.getByTestId('role-organiser').click();
  await page.getByTestId('auth-email').fill(`regorg-${run2}@e2e.test`);
  await page.getByTestId('auth-password').fill(PASSWORD);
  await page.getByTestId('auth-submit').click();
  await expect(page).toHaveURL(/\/organiser(\/|$|\?)/);
  await expect(page.getByTestId('org-signout')).toBeVisible();

  // 4. Same path for vendor: without an account it shows the vendor sign-in, not the visitor app.
  await page.goto('/passes');
  await page.getByTestId('visitor-signin').click();
  await page.getByTestId('role-vendor').click();
  await expect(page).toHaveURL(/as=vendor/);
  await expect(page).not.toHaveURL(/next=/);
});
