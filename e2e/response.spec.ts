import { expect, test, trackErrors } from './fixtures';

// The response sweep runs in a worker of its own, beside the live simulation.
test.use({ viewport: { width: 960, height: 540 } });

test('measures a ship’s response, keeps it across tabs, and stops on request', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem('wave-lab:performance', 'low'));
  await page.goto('/');
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('tab', { name: 'Response' }).click();
  await page.getByRole('combobox', { name: 'Waves', exact: true }).selectOption('90');
  await page.getByRole('button', { name: /^Measure/ }).click();
  const chart = page.getByRole('figure', { name: /Beam seas/ });
  await expect(chart).toBeVisible({ timeout: 90_000 });
  // In a short dock the plot keeps a readable height and the panel scrolls.
  expect((await chart.boundingBox())!.height).toBeGreaterThanOrEqual(160);
  await expect(chart).toHaveAccessibleName(/heave \d\.\d\d, pitch \d\.\d\d, roll \d\.\d\d/);
  // Another tab and back: the sweep goes on and its points are still there.
  await page.getByRole('tab', { name: 'Statistics' }).click();
  await page.getByRole('tab', { name: 'Response' }).click();
  await expect(chart).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: /^Measure/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'CSV' })).toBeVisible();
  expect(errors).toEqual([]);
});
