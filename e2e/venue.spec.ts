import { expect, test } from '@playwright/test';

test('rehearsal: 1,000-visitor replay, scrubbing, paired comparison that reverses, decision panel', async ({ page }) => {
  await page.goto('/venue');
  await expect(page.getByTestId('tab-rehearsal')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('scene-synthetic')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('rehearsal-meta')).toContainText('361 frames');
  await expect(page.getByText('SYNTHETIC').first()).toBeVisible();

  // Scrub to 5 minutes: time label and the paired table show that tick's real aggregates.
  await page.getByTestId('play').click(); // pause if autoplaying, or play
  const scrub = page.getByTestId('scrubber');
  await scrub.fill('300');
  await expect(page.getByTestId('scene-time')).toContainText('19:35:00');
  const table = page.getByTestId('scene-queues-synthetic');
  await expect(table).toContainText('Hot cocoa');
  const cocoaAt300 = await table.locator('tr', { hasText: 'Hot cocoa' }).locator('td').textContent();
  expect(Number(cocoaAt300)).toBeGreaterThan(0);
  await page.screenshot({ path: 'test-results/screens/6-venue-rehearsal-2d.png', fullPage: false });

  // Isometric WebGL view (falls back to 2D with a notice if WebGL is unavailable).
  await page.getByTestId('iso-synthetic').check();
  await page.waitForTimeout(300);
  await page.getByTestId('scene-synthetic').screenshot({ path: 'test-results/screens/7-venue-rehearsal-iso.png' });

  // Paired comparison reverses: 60/20 recommends 3+1, 40/40 recommends 2+2.
  await expect(page.getByText('Recommended: 3 cocoa + 1 photos', { exact: true })).toBeVisible();
  await expect(page.getByText('Recommended: 2 cocoa + 2 photos', { exact: true })).toBeVisible();

  const panel = page.getByTestId('decision-panel');
  await expect(panel).toContainText('Switch to');
  await expect(panel).toContainText('Benefit');
  await expect(panel).toContainText('Downside');
  await expect(panel).toContainText('Santa photos takes longer');
  await page.getByLabel('Decide for demand').selectOption({ index: 1 });
  await expect(panel).toContainText('Keep');
  await panel.getByTestId('approve').click();
  await expect(panel.getByRole('status')).toContainText('in this browser only');
  // An approval belongs to one demand scenario and never carries over to another.
  await page.getByLabel('Decide for demand').selectOption({ index: 0 });
  await expect(panel.getByRole('status')).toHaveCount(0);
  await expect(page.getByText('people remaining (waiting or being served)').first()).toBeAttached();
});

test('reduced motion: replay starts paused', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto('/venue');
  await expect(page.getByTestId('scene-synthetic')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('play')).toHaveText('Play');
  await expect(page.getByText('Reduced motion is on')).toBeVisible();
  const t0 = await page.getByTestId('scene-time').textContent();
  await page.waitForTimeout(600);
  expect(await page.getByTestId('scene-time').textContent()).toBe(t0);
  await ctx.close();
});

test('live view: organiser only, aggregate counts, offline veil', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/venue?view=live');
  await expect(page.getByText('needs an organiser session')).toBeVisible();
  await page.getByRole('button', { name: 'Organiser' }).click();
  await expect(page.getByTestId('scene-live')).toBeVisible();
  await expect(page.getByTestId('scene-queues-live')).toContainText('Hot cocoa');
  await expect(page.getByText('LIVE').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/screens/8-venue-live.png' });
  await ctx.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.getByText('Offline: showing the last update')).toBeVisible();
  await ctx.setOffline(false);
  await ctx.close();
});
