import type { Page } from '@playwright/test';
import { expect, test, trackErrors } from './fixtures';

// The schedule, the basin, scripts and the split screen, in the built app (with its CSP).
test.use({ viewport: { width: 1280, height: 640 } });

async function open(page: Page, preset?: string): Promise<string[]> {
  const errors = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem('wave-lab:performance', 'low'));
  await page.goto('/?gfx=full');
  const running = page.getByRole('status').filter({ hasText: 'Simulation running' });
  await expect(running).toBeAttached({ timeout: 60_000 });
  if (preset) {
    await page.getByRole('button', { name: 'Presets' }).click();
    await page.getByRole('dialog').getByRole('button', { name: preset }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(running).toBeAttached({ timeout: 60_000 });
  }
  return errors;
}

test('an event is added, edited and removed', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, 'storm builds');
  const scene = page.getByRole('navigation', { name: 'Scene' });
  const removes = scene.getByRole('button', { name: /^Remove / });
  const before = await removes.count();
  await scene.getByRole('button', { name: 'Add event' }).click();
  await page.getByRole('menuitem', { name: /rogue/i }).click();
  await expect(removes).toHaveCount(before + 1);
  await expect(page.getByLabel(/crest/i).first()).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(removes).toHaveCount(before);
  expect(errors).toEqual([]);
});

test('a basin draws, is cut open and can be compared with the other water model', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = await open(page, 'Dam break');
  await page.getByRole('button', { name: 'Cross-section' }).click();
  await expect(page.getByRole('region', { name: 'Cross-section' })).toBeVisible();
  await page.getByRole('button', { name: 'Split screen' }).click();
  const other = page.getByRole('region', { name: 'Comparison view' });
  await expect(other.getByLabel('Compare with')).toHaveValue('model');
  // Both sides run: the numbers of the second one arrive.
  const pitch = other.getByRole('row', { name: /^Pitch rms/ });
  await expect(pitch).toContainText(/\d °.*\d °/, { timeout: 90_000 });
  await page.keyboard.press('s');
  await expect(other).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a script runs, fills the table and stays inside the page', async ({ page }) => {
  test.setTimeout(120_000);
  // The refusals below are logged as console errors, so this page does not fail on them.
  await page.goto('/');
  await page.getByRole('tab', { name: 'Script' }).click();
  const code = page.getByLabel('Script (JavaScript)');
  const run = page.getByRole('button', { name: 'Run script' });
  const log = page.locator('.script__log');
  await code.fill(`lab.clear();
lab.ocean.add(regular({ height: 2, period: 8, dir: 0 }));
const ship = lab.ships.spawn('lifeboat');
for (const heading of [0, 90]) {
  lab.reset();
  ship.setHeading(heading);
  lab.run({ seconds: 6 });
  lab.report.add({ heading, 'roll rms': ship.stats.roll.rms });
}
print('finished');`);
  await run.click();
  await expect(log).toContainText('finished', { timeout: 60_000 });
  await expect(page.locator('.script tbody tr')).toHaveCount(2);

  await code.fill(`const attempt = async (name, f) => {
  try { await f(); print(name, 'allowed'); } catch { print(name, 'refused'); }
};
await attempt('eval', () => eval('1'));
await attempt('fetch', () => fetch('https://example.com/', { mode: 'no-cors' }));
await attempt('import', () => import('https://example.com/x.js'));
print('tried');`);
  await run.click();
  await expect(log).toContainText('tried', { timeout: 60_000 });
  for (const name of ['eval', 'fetch', 'import'])
    await expect(log).toContainText(`${name} refused`);
  await expect(log).not.toContainText('allowed');

  await code.fill('print(1);\n\nlab.load("nope");');
  await run.click();
  await expect(page.locator('.script__problem')).toContainText('3', { timeout: 60_000 });
});
