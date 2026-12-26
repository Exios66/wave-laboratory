import { expect, renders, test, trackErrors } from './fixtures';

// The cross-section cuts the near sea away (a shader define of its own) and draws a face, tracer
// particles and a floor in its place. It must compile, draw, follow its controls and let go.
test.use({ viewport: { width: 1300, height: 650 } });

type Stats = { section: { length: number; depth: number } | null; underwater: boolean };
const section = () =>
  (window as unknown as { __waveLab: { stats: () => Stats | null } }).__waveLab.stats()?.section ??
  null;

test('the cross-section opens, follows its controls and closes', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem('wave-lab:performance', 'low'));
  await page.goto('/?gfx=full');
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 60_000,
  });
  const toggle = page.getByRole('button', { name: 'Cross-section' });
  await page.getByRole('radio', { name: 'Top' }).click();
  await toggle.click();
  // Seen from outside only: it brings the view back to Orbit.
  await expect(page.getByRole('radio', { name: 'Orbit' })).toBeChecked();
  const card = page.getByRole('region', { name: 'Cross-section' });
  await expect(card).toContainText('kPa');
  await expect(card.getByTestId('section-size')).toContainText(/m long, .* m deep/);
  await renders(page, 3);
  const wide = await page.evaluate(section);
  expect(wide).not.toBeNull();

  await card.getByLabel('Colour by').selectOption('speed');
  await expect(card).toContainText('m/s');
  await card.getByLabel('Cut along').selectOption('ship');
  await card.getByRole('checkbox').uncheck();
  await renders(page, 3);

  // Zooming in takes a shorter, shallower slice, also while paused.
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.locator('#viewport-canvas').focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press('+');
  await expect
    .poll(async () => (await page.evaluate(section))?.length ?? Infinity, { timeout: 30_000 })
    .toBeLessThan(wide!.length);

  // Looking up from just below the water line is not "under water" in front of the cut.
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown');
  await renders(page, 2);
  await page.keyboard.press('x');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => page.evaluate(section), { timeout: 30_000 }).toBeNull();
  expect(errors).toEqual([]);
});

test('in a basin the colours span its own water, also reopened while paused', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem('wave-lab:performance', 'low'));
  await page.goto('/?gfx=full');
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 60_000,
  });
  await page.getByRole('button', { name: 'Presets' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Dam break in a basin' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  const toggle = page.getByRole('button', { name: 'Cross-section' });
  const card = page.getByRole('region', { name: 'Cross-section' });
  await toggle.click();
  // The dam holds 3 m of water above still level; the sea outside is nearly flat.
  await expect(card).toContainText('+30.2 kPa', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Pause' }).click();
  await toggle.click();
  await expect.poll(() => page.evaluate(section), { timeout: 30_000 }).toBeNull();
  await toggle.click();
  await expect(card.getByTestId('section-size')).toContainText(/m long, .* m deep/, {
    timeout: 30_000,
  });
  expect(errors).toEqual([]);
});
