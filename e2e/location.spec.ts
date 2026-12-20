// Live venue map on the simulation's market: a vendor pins their stall, a visitor shares
// location from a real (emulated) browser geolocation, and the organiser sees pins and crowd heat.
// Checks the privacy rule end to end: the visitor's phone sends only { shareId, cell, observedAt },
// where shareId is a random code, not the account.
import { expect, test, type Page } from '@playwright/test';
import { eventCodeOf, fromVenueMetres } from '@festiflow/contracts';

// The simulation's made-up venue anchor (apps/api/src/simulation.ts SIM_GEO).
const SIM_GEO = { originLat: 12.9716, originLng: 77.5946, rotationDeg: 0 };

async function ensureSimulation(page: Page) {
  await page.goto('/simulation');
  const start = page.getByTestId('sim-start');
  await expect(start.or(page.getByTestId('sim-stop'))).toBeVisible();
  if (await start.isVisible()) await start.click();
  await expect(page.getByTestId('sim-stop')).toBeVisible();
}

test('vendor pins once, visitor gets walking times from their own location, organiser sees pins and heat', async ({ browser }) => {
  const orgCtx = await browser.newContext();
  const vendorCtx = await browser.newContext();
  // The visitor stands at the warm place (Postcard table area), inside the venue.
  const here = fromVenueMetres(SIM_GEO, 15, 32);
  const visitorCtx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    geolocation: { latitude: here.lat, longitude: here.lng, accuracy: 8 }, permissions: ['geolocation'],
  });
  const org = await orgCtx.newPage();
  const vendor = await vendorCtx.newPage();
  const visitor = await visitorCtx.newPage();
  await ensureSimulation(org);

  // 1. Santa photos vendor: not pinned yet; pins once (demo spot, since nobody stands at the demo venue).
  await vendor.goto('/simulation');
  await vendor.getByTestId('open-vendor-photos').click();
  await expect(vendor).toHaveURL(/\/vendor/);
  await expect(vendor.getByTestId('stall-pin')).toBeVisible();
  await vendor.getByTestId('pin-demo').click();
  await expect(vendor.getByTestId('stall-pinned')).toBeVisible();
  await expect(vendor.getByTestId('pin-start')).toHaveCount(0);

  // 2. Visitor joins Santa photos and turns on location.
  const presenceBodies: string[] = [];
  visitor.on('request', (r) => { if (r.url().includes('/presence') && r.method() === 'PUT') presenceBodies.push(r.postData() ?? ''); });
  await visitor.goto('/simulation');
  await visitor.getByTestId('open-visitor').click();
  await expect(visitor).toHaveURL(/\/passes/);
  // Stalls tab: no list of every event, just "scan the event QR or type its code".
  await visitor.goto('/stalls');
  await expect(visitor.getByTestId('scan-event')).toBeVisible();
  await expect(visitor.getByTestId('event-row')).toHaveCount(0);
  const code = eventCodeOf('winter-market-live');
  await visitor.getByTestId('event-code-input').fill(code.slice(3).toLowerCase());
  await visitor.getByTestId('event-code-go').click();
  await expect(visitor).toHaveURL(/\/stalls\/winter-market-live/);
  // It is now one of "your events".
  await visitor.goto('/stalls');
  await expect(visitor.getByTestId('my-event-row')).toContainText('Winter Market');
  // The Scan tab reads the event QR's link too (typed here: the camera isn't available in tests).
  await visitor.goto('/scan');
  await visitor.getByTestId('manual-link').fill(`https://festiflow.example/e/${code}`);
  await visitor.getByRole('button', { name: /open/i }).click();
  await expect(visitor).toHaveURL(/\/stalls\/winter-market-live/);
  await visitor.getByTestId('join-photos').click();
  await expect(visitor).toHaveURL(/\/passes/);
  await visitor.getByTestId('location-start').click();
  await expect(visitor.getByTestId('location-confirm')).toContainText('inside the venue');
  await visitor.getByTestId('location-yes').click();
  await expect(visitor.getByTestId('location-on')).toContainText('Walking times from where you are');
  const card = visitor.getByTestId('pass-card').filter({ hasText: 'Santa photos' });
  await expect(card.getByTestId('advice')).toContainText('from where you are');
  // The visitor's own map: their stall with their number, warm places, and their own dot. No other stalls.
  const vmap = visitor.getByTestId('visitor-map');
  await expect(vmap.getByTestId('vmap-stall-photos')).toBeVisible();
  await expect(vmap.getByTestId('vmap-me')).toBeVisible();
  await expect(vmap.getByTestId('vmap-stall-cocoa')).toHaveCount(0);
  await visitor.screenshot({ path: 'test-results/screens/6-visitor-location.png', fullPage: true });

  // Only a coarse cell ever leaves the phone.
  await expect.poll(() => presenceBodies.length).toBeGreaterThan(0);
  for (const b of presenceBodies) {
    const body = JSON.parse(b);
    expect(Object.keys(body).sort()).toEqual(['cell', 'observedAt', 'shareId']);
    expect(body.shareId).toMatch(/^p_[A-Za-z0-9_-]{22,64}$/);
    expect(b).not.toContain(String(here.lat).slice(0, 6));
  }
  expect(new Set(presenceBodies.map((b) => JSON.parse(b).shareId)).size).toBe(1);

  // 3. Organiser: live map shows the vendor's pin, crowd heat, and a 3D view.
  await org.getByTestId('open-organiser').click();
  await expect(org).toHaveURL(/\/organiser/);
  await org.getByTestId('org-nav-live-map').click();
  await expect(org.getByTestId('pin-row-photos')).toContainText('Pinned by the vendor');
  await expect(org.getByTestId('live-map-2d')).toBeVisible();
  await expect.poll(async () => Number(await org.getByTestId('sharing-count').textContent()), { timeout: 20_000 }).toBeGreaterThan(0);
  await org.screenshot({ path: 'test-results/screens/7-org-live-map.png', fullPage: true });
  await org.getByTestId('view-3d').click();
  await expect(org.getByTestId('live-map-3d')).toBeVisible();

  // 4. The organiser resets the pin; the vendor can pin again.
  await org.getByTestId('view-2d').click();
  await org.getByTestId('reset-photos').click();
  await expect(org.getByTestId('pin-row-photos')).toContainText('Waiting for the vendor');
  await vendor.reload();
  await expect(vendor.getByTestId('pin-start')).toBeVisible();

  // Turning location off stops sharing.
  await visitor.getByTestId('location-stop').click();
  await expect(visitor.getByTestId('location-start')).toBeVisible();

  await Promise.all([orgCtx.close(), vendorCtx.close(), visitorCtx.close()]);
});
