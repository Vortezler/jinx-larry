import { expect, test, type Page } from '@playwright/test';

// These run the standalone client against its development mock (src/net/mock.ts).
// Real server rules are covered by tests/sql and by the Game Hub end-to-end test.

const base = '/jinx-larry/';

/** Types letters until the suggestions offer a word, and returns that word. */
async function findWord(page: Page): Promise<string> {
  const input = page.locator('#answer');
  for (const letter of 'abcdefghijklmnopqrstuvwxyz') {
    await input.fill(letter);
    const first = page.locator('.suggestion:not(.did-you-mean)').first();
    if (await first.count()) return (await first.textContent()) ?? '';
  }
  throw new Error('No suggestion found');
}

async function answerNow(page: Page) {
  const word = await page.evaluate(() => (window as unknown as { __jinxMock: { validWords(): string[] } }).__jinxMock.validWords()[0]);
  await page.locator('#answer').fill(word);
  await page.locator('.answer-form .button').click();
  return word;
}

test('plays a whole match in Standard mode and ends on the results screen', async ({ page }) => {
  test.setTimeout(180000);
  await page.goto(`${base}?players=4&speed=12&autostart&rounds=5&questions=3`);
  const results = page.locator('.results');
  for (let guard = 0; guard < 400 && !(await results.count()); guard++) {
    if (await page.locator('.question #answer:not([disabled])').count()) {
      try { await answerNow(page); } catch { /* the question may have ended already */ }
    }
    await page.waitForTimeout(60);
  }
  await expect(results).toBeVisible();
  await expect(page.locator('.board-row')).toHaveCount(4);
  await expect(page.locator('.headline')).toContainText(/wins!|tie!/);
  await expect(page.locator('.award').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to lobby' })).toBeVisible();
});

test('shows who is Larry in Standard mode', async ({ page }) => {
  await page.goto(`${base}?players=3&speed=2&autostart&larry=other`);
  await expect(page.locator('.intro .headline')).toContainText(/is Larry/);
  await expect(page.locator('.intro .headline')).not.toContainText('You are');
});

test('tells only Larry in Mystery mode', async ({ page }) => {
  await page.goto(`${base}?players=4&speed=2&autostart&mode=mystery&larry=other`);
  await expect(page.locator('.intro .headline')).toHaveText('Someone is Larry');
  const names = await page.locator('.intro').innerText();
  expect(names).not.toMatch(/Ann|Bo|Cy|Di/);
  await expect(page.locator('.question')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('.role')).toContainText('secret');
  await expect(page.locator('.chip.is-larry')).toHaveCount(0);

  await page.goto(`${base}?players=4&speed=2&autostart&mode=mystery&larry=you`);
  await expect(page.locator('.intro .headline')).toHaveText('You are Larry!');
});

test('rejects bad answers inline without locking, suggests, and accepts a valid one', async ({ page }) => {
  await page.goto(`${base}?players=3&speed=1&seconds=30&autostart&silent&larry=other`);
  await expect(page.locator('.question')).toBeVisible({ timeout: 15000 });
  const input = page.locator('#answer');
  const submit = page.locator('.answer-form .button');

  await input.fill('two words');
  await submit.click();
  await expect(page.locator('.error')).toContainText('One word only');
  await expect(input).toBeEnabled();

  await input.fill('qqqzzz');
  await submit.click();
  await expect(page.locator('.error')).toContainText('not on this question');
  await expect(input).toBeEnabled();

  const word = await findWord(page);
  // A typo one edit away offers a tap-to-fix hint.
  await input.fill(word.slice(0, -1) + (word.endsWith('z') ? 'y' : 'z'));
  await expect(page.locator('.did-you-mean')).toBeVisible();
  await page.locator('.did-you-mean').click();
  await expect(input).toHaveValue(word);
  await submit.click();
  await expect(page.locator('.locked')).toContainText(`Locked in: ${word}`);
  await expect(input).toBeDisabled();
  await expect(page.locator('.chip', { hasText: '(you)' })).toHaveClass(/done/);
  // A second answer cannot be sent.
  await expect(submit).toBeDisabled();
});

test('times out when nobody answers, then reveals and moves on', async ({ page }) => {
  await page.goto(`${base}?players=3&speed=10&autostart&silent&larry=you`);
  await expect(page.locator('.reveal')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.verdict')).toContainText('did not answer in time');
  await expect(page.locator('.question')).toBeVisible({ timeout: 10000 });
});

test('reveals the answers, Larry\'s word and the points', async ({ page }) => {
  await page.goto(`${base}?players=3&speed=4&autostart&larry=you&seconds=30`);
  await expect(page.locator('.question #answer')).toBeEnabled({ timeout: 15000 });
  await answerNow(page);
  await expect(page.locator('.reveal')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.group')).not.toHaveCount(0);
  await expect(page.locator('.larry-group')).toHaveCount(1);
  await expect(page.locator('.verdict')).toContainText('You said');
  await expect(page.locator('.mine')).toContainText(/You earned \d+ points?\./);
  await expect(page.locator('.board-row')).toHaveCount(3);
});

test('Reduced motion is respected and can be toggled', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${base}?players=3&speed=2&autostart`);
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduced');
  const toggle = page.getByRole('button', { name: 'Reduced motion' });
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
});

test('fits a phone screen with no sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(`${base}?players=6&speed=3&autostart&larry=other&seconds=30`);
  for (const selector of ['.intro', '.question', '.reveal']) {
    await expect(page.locator(selector)).toBeVisible({ timeout: 25000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, selector).toBeLessThanOrEqual(0);
    if (selector === '.question') {
      await expect(page.locator('#answer')).toBeVisible();
      const box = await page.locator('.answer-form .button').boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await answerNow(page);
    }
  }
});

test('the setup screen starts the match with the chosen settings', async ({ page }) => {
  await page.goto(`${base}?players=3&speed=4`);
  await expect(page.locator('.setup')).toBeVisible();
  await page.selectOption('#set-mode', 'mystery');
  await page.selectOption('#set-rounds', '5');
  await page.getByRole('button', { name: 'Start match' }).click();
  await expect(page.locator('.intro')).toBeVisible();
  await expect(page.locator('.badge')).toHaveText('Mystery');
  await expect(page.locator('.progress')).toHaveText('Round 1 of 5');
});
