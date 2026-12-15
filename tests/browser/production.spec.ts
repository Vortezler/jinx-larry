import { expect, test } from '@playwright/test';

// Runs against the production build served by `npm run build && npm run preview`
// (port 5181), not the dev server:  TEST_PRODUCTION=true npx playwright test tests/browser/production.spec.ts
test.skip(process.env.TEST_PRODUCTION !== 'true', 'Needs the production build on http://127.0.0.1:5181/jinx-larry/.');

test('opened outside Game Hub, the production build offers no match and has no mock', async ({ page }) => {
  const scripts: string[] = [];
  page.on('response', response => { if (response.request().resourceType() === 'script') scripts.push(response.url()); });
  await page.goto('/jinx-larry/');
  await expect(page.getByText('Open this game from Game Hub')).toBeVisible();
  expect(await page.evaluate(() => 'jinxMock' in (window as unknown as Record<string, unknown>) || '__jinxMock' in window)).toBe(false);
  await expect(page.locator('#answer')).toHaveCount(0);
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("form-action 'none'");
  // Only this site's own script, and no development client.
  expect(scripts.every(url => url.startsWith('http://127.0.0.1:5181/jinx-larry/assets/'))).toBe(true);
});

test('a launch that names an unknown parent origin never connects', async ({ page }) => {
  await page.goto('/jinx-larry/#game-hub=not-a-launch&parent=https://evil.example');
  await expect(page.getByText('Could not join the match')).toBeVisible();
  await expect(page.getByText('Open the match from its Game Hub lobby.')).toBeVisible();
});
