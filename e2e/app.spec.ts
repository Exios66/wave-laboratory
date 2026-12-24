import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expect, frames, test, trackErrors } from './fixtures';

async function waitForSimulation(page: Page): Promise<void> {
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 30_000,
  });
}

/** Elapsed simulation time from the playback strip (`aria-label="Simulation time 12.3 seconds"`). */
async function simulationSeconds(time: ReturnType<Page['locator']>): Promise<number> {
  const label = await time.getAttribute('aria-label');
  const m = /Simulation time ([\d.]+) seconds/.exec(label ?? '');
  expect(m, `expected a simulation-time label, got ${label}`).toBeTruthy();
  return Number(m![1]);
}

/**
 * The playback clock passes `from` without ever dropping below it (a restart would reset it to 0).
 * Polls instead of sleeping because software rendering can take seconds to advance one step.
 */
async function expectClockContinues(
  time: ReturnType<Page['locator']>,
  from: number,
): Promise<void> {
  let lowest = Infinity;
  await expect
    .poll(
      async () => {
        const t = await simulationSeconds(time);
        lowest = Math.min(lowest, t);
        return t;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(from);
  expect(lowest).toBeGreaterThanOrEqual(from);
}

test.describe('Wave Laboratory app', () => {
  // Software GL draws a frame in time proportional to the canvas, and every Playwright action
  // waits on frames (clicks on a stable element, key and pointer input), so a 1440x900 window
  // costs a test about three times what this does (measured: 72 s against 23 s for the Plane
  // ride). Layout and accessibility checks that want the full-width bar set their own size.
  test.use({ viewport: { width: 960, height: 540 } });

  test('boots, simulates and renders without errors', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await expect(page).toHaveTitle(/Wave Laboratory/);
    await waitForSimulation(page);
    // Simulation time advances while playing.
    const time = page.locator('.transport__time');
    const t0 = await simulationSeconds(time);
    await expect.poll(() => simulationSeconds(time), { timeout: 30_000 }).toBeGreaterThan(t0);
    await page.screenshot({ path: 'test-results/app-default.png' });
    expect(errors).toEqual([]);
  });

  // The chart opens by itself only in a wide 3D view, and these check the full-width bar too.
  test.describe('at full width', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('chart shows the camera, zooms, and sends the camera exploring', async ({ page }) => {
      const errors = trackErrors(page);
      await page.goto('/');
      await waitForSimulation(page);
      const chart = page.getByRole('region', { name: 'Chart' });
      await expect(chart).toBeVisible();
      await expect(chart.locator('#minimap-readout')).toContainText('Hdg');
      await expect(chart.getByText('1.0 km', { exact: true })).toBeVisible();
      await chart.getByRole('button', { name: 'Zoom chart out' }).click();
      await expect(chart.getByText('2.0 km', { exact: true })).toBeVisible();

      // Clicking open water near the rim sends the orbit camera there.
      const map = chart.locator('canvas');
      const box = (await map.boundingBox())!;
      await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5);
      const back = chart.getByRole('button', { name: 'Back to fleet' });
      await expect(back).toBeVisible();
      await back.click();
      await expect(back).toBeHidden();

      // Keyboard: arrows explore, Home returns.
      await map.focus();
      await page.keyboard.press('ArrowUp');
      await expect(back).toBeVisible();
      await page.keyboard.press('Home');
      await expect(back).toBeHidden();

      await chart.getByRole('button', { name: 'Hide chart' }).click();
      await expect(chart).toBeHidden();
      await page.getByRole('button', { name: 'Show chart' }).click();
      await expect(page.getByRole('region', { name: 'Chart' })).toBeVisible();
      expect(errors).toEqual([]);
    });

    test('has no detectable WCAG 2.2 A/AA violations', async ({ page }) => {
      await page.goto('/');
      await waitForSimulation(page);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
    });

    test('also passes accessibility checks in the light theme and with dialogs open', async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto('/');
      await waitForSimulation(page);
      await page.getByRole('button', { name: 'Presets' }).click();
      await expect(page.getByRole('dialog', { name: 'Experiment presets' })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });
  });

  test('loads a preset and edits a vessel entirely from the keyboard', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);

    await page.getByRole('button', { name: 'Presets' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Experiment presets' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /North Sea winter storm/ }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await waitForSimulation(page);
    await expect(page.getByRole('textbox', { name: 'Experiment name' })).toHaveValue(
      'North Sea winter storm',
    );

    const vesselButton = page.getByRole('navigation', { name: 'Scene' }).getByRole('button', {
      name: /^FV Northern Star/,
    });
    await vesselButton.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Vessel', exact: true })).toBeVisible();

    const heading = page.getByRole('textbox', { name: 'Heading' });
    await heading.fill('200');
    await heading.press('Enter');
    await expect(heading).toHaveValue('200');

    // Space toggles play/pause when focus is not on a control.
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

    // Undo restores the previous heading.
    await page.keyboard.press('Control+z');
    await expect(heading).not.toHaveValue('200');
    expect(errors).toEqual([]);
  });

  test('records data and shows statistics', async ({ page }) => {
    test.setTimeout(150_000);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('combobox', { name: 'Simulation speed' }).selectOption('4');
    // The recorder needs >= 128 gauge samples (12.8 s simulated at 10 Hz) before it reports
    // spectral parameters. Watch the Hm0 cell fill in rather than waiting out a fixed span of
    // simulated time: under software rendering the simulation runs slower than real time.
    await page.getByRole('tab', { name: 'Statistics' }).click();
    const table = page.getByRole('table', { name: 'Wave gauges' });
    await expect(table).toBeVisible();
    await expect(table.getByRole('row')).toHaveCount(2);
    // Hm0 cell of the first gauge row: 'x.xx m' once the recorder has real data,
    // '—' before it — unlike the wave count, which shows digits even at 0.
    await expect(table.getByRole('row').nth(1).locator('td').nth(0)).toContainText(/\d\.\d/, {
      timeout: 120_000,
    });
    await page.getByRole('tab', { name: 'Vessel motions' }).click();
    await expect(page.getByRole('figure').first()).toBeVisible();
  });

  test('rejects invalid input with an accessible message', async ({ page }) => {
    await page.goto('/');
    await waitForSimulation(page);
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /^Wind sea/ })
      .click();
    const hs = page.getByRole('textbox', { name: 'Significant wave height Hs' });
    await hs.fill('abc');
    await hs.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Enter a number' })).toBeVisible();
  });

  test('picks a Jerlov water type without restarting the sea', async ({ page }) => {
    // Five sequential 30 s polls plus page load: budget every wait at its own limit.
    test.setTimeout(180_000);
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /Water, wind/ })
      .click();
    const water = page.getByLabel('Water type');
    const time = page.locator('.transport__time');
    await expect(water).toHaveValue('oceanic-ib');

    // t0 must exceed the 800 ms post-change wait: a restart at t=0 would then
    // fail t1 > t0 even at 1× realtime. SwiftShader is slower than wall clock,
    // so poll well beyond the default 5 s.
    await expect.poll(() => simulationSeconds(time), { timeout: 30_000 }).toBeGreaterThan(1);
    const t0 = await simulationSeconds(time);
    await water.selectOption('coastal-9');
    await expect(water).toHaveValue('coastal-9');
    // No restart: the clock keeps counting up from where it was and never falls back toward 0.
    await expectClockContinues(time, t0);
    const t1 = await simulationSeconds(time);
    await page.screenshot({ path: 'test-results/water-type-coastal-9.png' });

    await expect.poll(() => simulationSeconds(time), { timeout: 30_000 }).toBeGreaterThan(t1 + 1);
    const t2 = await simulationSeconds(time);
    await water.selectOption('oceanic-i');
    await expect(water).toHaveValue('oceanic-i');
    await expectClockContinues(time, t2);
    await page.screenshot({ path: 'test-results/water-type-oceanic-i.png' });
    expect(errors).toEqual([]);
  });

  test('chooses a coast, and the sea and the ships keep it', async ({ page }) => {
    test.setTimeout(180_000);
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    const env = page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /Water, wind/ });
    await env.click();
    const coast = page.getByLabel('Coast', { exact: true });
    await expect(coast).toHaveValue('none');
    await coast.selectOption('homeReef');
    await expect(coast).toHaveValue('homeReef');
    await expect(env).toContainText(/Home reef/);
    await waitForSimulation(page);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save experiment' }).click();
    const file = await (await download).path();
    const json = readFileSync(file!, 'utf8');
    expect(json.replace(/\s/g, '')).toContain('"coast":{"kind":"homeReef","version":1}');
    await page.screenshot({ path: 'test-results/coast-home-reef.png' });
    expect(errors).toEqual([]);
  });

  test('round-trips an experiment through a share link', async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name.includes('webkit'), 'clipboard permissions are Chromium-only');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Presets' }).click();
    await page.getByRole('button', { name: /Wave tank/ }).click();
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Share link' }).click();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(url).toContain('#exp=');
    const page2 = await context.newPage();
    await page2.goto(url);
    await expect(page2.getByRole('textbox', { name: 'Experiment name' })).toHaveValue(
      'Wave tank: Wigley hull',
    );
  });

  test('runs the hurricane, edits the weather and keeps values when tabbing', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Presets' }).click();
    await page.getByRole('button', { name: /Hurricane/ }).click();
    await waitForSimulation(page);

    const scene = page.getByRole('navigation', { name: 'Scene' });
    await scene.getByRole('button', { name: /^Weather/ }).click();
    const wind = page.getByRole('textbox', { name: 'Mean wind (10 m)' });
    await expect(wind).toHaveValue('42.0');
    // A typed value between slider steps must survive tabbing across the slider, which would
    // otherwise write back its step-snapped copy (42.5).
    await wind.fill('42.3');
    await wind.press('Enter');
    await waitForSimulation(page);
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+Tab');
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    await expect(wind).toHaveValue('42.3');

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    await page
      .getByRole('group', { name: 'Weather presets' })
      .getByRole('button', { name: 'Gale' })
      .click();
    await waitForSimulation(page);
    await expect(wind).not.toHaveValue('42.3');
    const time = page.locator('.transport__time');
    const t0 = await simulationSeconds(time);
    await expect.poll(() => simulationSeconds(time), { timeout: 30_000 }).toBeGreaterThan(t0);
    expect(errors).toEqual([]);
  });

  test('easter eggs: Konami duck and the Draupner wave', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.locator('body').click({ position: { x: 2, y: 2 } });
    for (const key of [
      'ArrowUp',
      'ArrowUp',
      'ArrowDown',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ArrowLeft',
      'ArrowRight',
      'b',
      'a',
    ]) {
      await page.keyboard.press(key);
    }
    await expect(page.getByText(/Rubber duck mode/)).toBeVisible();
    const time = page.locator('.transport__time');
    const t0 = await simulationSeconds(time);
    await expect.poll(() => simulationSeconds(time), { timeout: 30_000 }).toBeGreaterThan(t0);
    await page.screenshot({ path: 'test-results/easter-duck.png' });
    await page.keyboard.type('draupner');
    await expect(page.getByRole('textbox', { name: 'Experiment name' })).toHaveValue(
      /Draupner, 1995/,
    );
    await waitForSimulation(page);
    expect(errors).toEqual([]);
  });

  test('rides a lost flight for a bird’s-eye view and lands again', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    const plane = page.getByRole('button', { name: 'Plane' });
    await plane.click();
    await expect(page.getByRole('button', { name: 'Land' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByText(/^Riding with /)).toBeVisible({ timeout: 10_000 });
    // Let the flight condense, then look further down at the fleet.
    await frames(page, 14);
    await page.screenshot({ path: 'test-results/plane-view.png' });
    const canvas = page.locator('#viewport-canvas');
    await canvas.focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowUp');
    await frames(page, 4);
    await page.screenshot({ path: 'test-results/plane-view-down.png' });
    await page.getByRole('button', { name: 'Land' }).click();
    await expect(page.getByRole('radio', { name: 'Orbit' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByText(/^Riding with /)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('plane view: switch cameras, change aircraft, read telemetry', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Plane' }).click();
    await expect(page.getByText(/^Riding with /)).toBeVisible({ timeout: 10_000 });
    const views = page.getByRole('radiogroup', { name: 'Plane camera' });
    await expect(views.getByRole('radio', { name: 'Chase' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.locator('#viewport-canvas').focus();
    for (const name of ['Cockpit', 'Wing', 'Fly-by']) {
      await page.keyboard.press('c');
      await expect(views.getByRole('radio', { name })).toHaveAttribute('aria-checked', 'true');
      await frames(page, 4);
      await page.screenshot({ path: `test-results/plane-${name.toLowerCase()}.png` });
    }
    await expect(
      page.getByText(/ALT \d+ m · [\d,]+ ft · IAS \d+ kn · HDG \d{3}° · BANK \d+°/),
    ).toBeVisible();
    const label = page.getByText(/^Riding with /);
    const before = await label.textContent();
    await page.getByRole('button', { name: 'Next aircraft' }).click();
    await expect(label).not.toHaveText(before!, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Plane' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(page.getByText(/^Riding with /)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('top, follow and bridge cameras engage without errors and return to orbit', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    for (const name of ['Top', 'Follow', 'Bridge']) {
      const radio = page.getByRole('radio', { name, exact: true });
      await radio.click();
      await expect(radio).toHaveAttribute('aria-checked', 'true');
      // Let a few frames render in the new mode (and the bridge hide its own glass).
      await frames(page, 4);
    }
    await page.screenshot({ path: 'test-results/bridge-view.png' });
    await page.getByRole('radio', { name: 'Orbit', exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Orbit', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(errors).toEqual([]);
  });

  test('adds a sloop yacht and rides it with the follow and bridge cameras', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    const scene = page.getByRole('navigation', { name: 'Scene' });
    await scene.getByRole('button', { name: 'Add vessel' }).click();
    await page.getByRole('menuitem', { name: /Sloop yacht/ }).click();
    await waitForSimulation(page);
    const yacht = scene.getByRole('button', { name: /^Sloop yacht \d/ });
    await expect(yacht).toBeVisible();
    await yacht.click();
    await expect(page.getByRole('heading', { name: 'Vessel', exact: true })).toBeVisible();
    await page
      .getByRole('button', { name: /^Follow/ })
      .first()
      .click();
    await frames(page, 6);
    await page.screenshot({ path: 'test-results/sloop-follow.png' });
    const bridge = page.getByRole('radio', { name: 'Bridge', exact: true });
    await bridge.click();
    await expect(bridge).toHaveAttribute('aria-checked', 'true');
    await frames(page, 4);
    expect(errors).toEqual([]);
  });

  test('underwater camera shows a live depth badge and returns to orbit', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    const underwater = page.getByRole('radio', { name: 'Underwater' });
    await underwater.click();
    await expect(underwater).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText(/^Underwater · \d+\.\d m$/)).toBeVisible({ timeout: 10_000 });
    // Let the marine life (schools, rays, jellyfish) spawn and animate for a few frames.
    await frames(page, 10);
    await page.screenshot({ path: 'test-results/underwater-view.png' });
    await page.getByRole('radio', { name: 'Orbit' }).click();
    await expect(page.getByRole('radio', { name: 'Orbit' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByText(/^Underwater · /)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('underwater scenery renders on a shelf and in blue water without errors', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByText('Water, wind & sun').click();
    const depth = page.getByLabel(/Water depth/).first();
    await depth.fill('20');
    await depth.press('Enter');
    const underwater = page.getByRole('radio', { name: 'Underwater' });
    await underwater.click();
    await expect(page.getByText(/^Underwater · \d+\.\d m$/)).toBeVisible({ timeout: 30_000 });
    await frames(page, 6);
    await page.screenshot({ path: 'test-results/underwater-shelf.png' });
    // Deep water: blue water mode (no floor, marine snow only).
    await depth.fill('4000');
    await depth.press('Enter');
    await frames(page, 6);
    await page.screenshot({ path: 'test-results/underwater-blue.png' });
    await page.getByRole('radio', { name: 'Orbit' }).click();
    expect(errors).toEqual([]);
  });

  test('enlarges the 3D view by hiding the side panels and chart dock', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    const canvas = page.locator('#viewport-canvas');
    const before = (await canvas.boundingBox())!;
    await page.getByRole('button', { name: 'Enlarge view' }).click();
    await expect(page.getByRole('button', { name: 'Panels' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Scene' })).toBeHidden();
    const after = (await canvas.boundingBox())!;
    expect(after.height).toBeGreaterThan(before.height + 60);
    expect(after.width).toBeGreaterThan(before.width + 60);
    await page.keyboard.press('v');
    await expect(page.getByRole('navigation', { name: 'Scene' })).toBeVisible();
    await expect(page.getByRole('separator', { name: 'Resize data dock' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('gives a laptop a tall ocean and grows it when the dock is dragged', async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
    await waitForSimulation(page);
    const canvas = page.locator('#viewport-canvas');
    const before = (await canvas.boundingBox())!;
    expect(before.height).toBeGreaterThan(480);
    expect(before.width).toBeGreaterThan(700);

    const dock = page.getByRole('separator', { name: 'Resize data dock' });
    const handle = (await dock.boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 90, { steps: 8 });
    await page.mouse.up();
    const afterDrag = (await canvas.boundingBox())!;
    expect(afterDrag.height).toBeGreaterThan(before.height);

    await page.getByRole('button', { name: 'Enlarge view' }).click();
    const enlarged = (await canvas.boundingBox())!;
    expect(enlarged.height).toBeGreaterThanOrEqual(afterDrag.height);
    expect(enlarged.width).toBeGreaterThan(before.width + 200);
    expect(enlarged.height).toBeGreaterThan(600);
    await page.screenshot({ path: 'test-results/laptop-enlarged.png' });
    expect(errors).toEqual([]);
  });

  test('floods a compartment from the inspector and pumps it out again', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /\d+ kn/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: 'Flooding' })).toBeVisible();
    const flooded = page.getByLabel(/^Flooded [\d.]+ percent$/);
    const percent = async () =>
      Number(/([\d.]+)/.exec((await flooded.getAttribute('aria-label'))!)![1]);
    expect(await percent()).toBe(0);
    await page.getByRole('button', { name: 'Flood compartment' }).click();
    await expect.poll(percent, { timeout: 20_000 }).toBeGreaterThan(0);
    // The effective GM drops below the intact value as the water comes aboard.
    const gmLost = page.locator('.flooding dt', { hasText: 'GM lost' }).locator('xpath=../dd');
    await expect
      .poll(async () => Number.parseFloat((await gmLost.textContent())!))
      .toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'Pump out / repair' }).click();
    await page.getByRole('button', { name: 'Step 0.1 seconds' }).click();
    await expect(page.getByText('Pumps running, holes plugged.')).toBeVisible();
    await page.getByRole('button', { name: 'Pump out / repair' }).click();
    await page.getByRole('button', { name: 'Step 0.1 seconds' }).click();
    await expect(page.getByText('Holes plugged, water remains aboard.')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('adds a submarine that holds periscope depth and takes a depth order', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Add vessel' }).click();
    await page.getByRole('menuitem', { name: /^Submarine/ }).click();
    await expect(page.getByRole('heading', { name: 'Vessel', exact: true })).toBeVisible();
    // The keel depth order starts at the design periscope depth and the readout agrees.
    const depth = page.getByRole('textbox', { name: 'Keel depth' });
    await expect(depth).toHaveValue('15');
    const readout = page.locator('.readout dt', { hasText: 'Keel depth' }).locator('xpath=../dd');
    await expect
      .poll(async () => Number.parseFloat((await readout.textContent())!), { timeout: 30_000 })
      .toBeCloseTo(15, 0);
    await depth.fill('20');
    await depth.press('Enter');
    await expect(depth).toHaveValue('20');
    await page.getByRole('button', { name: 'Follow' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached();
    expect(errors).toEqual([]);
  });

  test('keeps the flooding compartment valid across hull changes', async ({ page }) => {
    // Two hull changes, each restarting the simulation under software GL.
    test.slow();
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /\d+ kn/ })
      .first()
      .click();
    const hull = page.getByRole('combobox', { name: 'Hull type' });
    const bay = page.getByRole('combobox', { name: 'Compartment to flood' });
    await hull.selectOption('cargo-ship');
    await expect(bay.locator('option')).toHaveCount(6);
    await bay.selectOption('5');
    await hull.selectOption('patrol-boat');
    // A hull change reloads the whole simulation (new ocean, new vessel); allow for software GL.
    await expect(bay.locator('option')).toHaveCount(4, { timeout: 30_000 });
    await expect(bay).toHaveValue('3');
    // The hull change restarts the simulation; a click that lands before the new vessel is
    // in is lost, so retry until a breach shows.
    await expect(async () => {
      await page.getByRole('button', { name: 'Flood compartment' }).click();
      await expect(page.getByText(/^[1-9]\d* breach\(es\) open\.$/)).toBeVisible({
        timeout: 5_000,
      });
    }).toPass({ timeout: 45_000 });
    await expect
      .poll(
        async () => {
          const title = (await page.locator('.flooding__bay').last().getAttribute('title'))!;
          return Number(/(\d+) % flooded/.exec(title)![1]);
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThan(0);
    await hull.selectOption('cargo-ship');
    await expect(bay.locator('option')).toHaveCount(6);
    await expect(bay).toHaveValue('3');
    await bay.selectOption('1');
    await hull.selectOption('patrol-boat');
    await expect(bay.locator('option')).toHaveCount(4);
    await expect(bay).toHaveValue('1');
    expect(errors).toEqual([]);
  });

  test('adds an oil tanker and a catamaran from the Add menu and renders them', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    const scene = page.getByRole('navigation', { name: 'Scene' });
    const before = await scene.getByRole('button', { name: /\d+ kn/ }).count();
    await scene.getByRole('button', { name: 'Add vessel' }).click();
    await page.getByRole('menuitem', { name: 'Oil tanker (VLCC)' }).click();
    await scene.getByRole('button', { name: 'Add vessel' }).click();
    await page.getByRole('menuitem', { name: 'Catamaran (power, 15 m)' }).click();
    await expect(scene.getByRole('button', { name: /\d+ kn/ })).toHaveCount(before + 2);
    await expect(scene.getByRole('button', { name: /^Oil tanker \d/ })).toBeVisible();
    await scene.getByRole('button', { name: /^Catamaran \d/ }).click();
    await expect(page.getByRole('combobox', { name: 'Hull type' })).toHaveValue('catamaran');
    await waitForSimulation(page);
    await frames(page, 6);
    expect(errors).toEqual([]);
  });

  test('drops and weighs the anchor from the inspector and reads the chain tension', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Presets' }).click();
    await page.getByRole('button', { name: /At anchor in a swell/ }).click();
    await waitForSimulation(page);
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /\d+ kn/ })
      .first()
      .click();
    await expect(page.getByRole('heading', { name: 'Anchor', exact: true })).toBeVisible();
    const tension = page.locator('.mooring dt', { hasText: 'Tension' }).locator('xpath=../dd');
    // The preset starts at anchor: the chain carries a pull.
    await expect(tension).toHaveText(/\d+ kN/, { timeout: 20_000 });
    await page.getByRole('button', { name: 'Weigh anchor' }).click();
    await expect(page.getByText('Anchor stowed.')).toBeVisible();
    await expect(tension).toHaveText('—');
    await page.getByRole('button', { name: 'Drop anchor' }).click();
    await expect(tension).toHaveText(/\d+ kN/, { timeout: 20_000 });
    await expect(page.getByText(/Anchor holding\.|Chain slack\./)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('marks a spectrum as a travelled swell, and a long one is drawn as analytic waves', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Presets' }).click();
    await page
      .getByRole('dialog', { name: 'Experiment presets' })
      .getByRole('button', { name: /^Southern Ocean swell \+ wind sea/ })
      .first()
      .click();
    await waitForSimulation(page);
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /^SW swell/ })
      .click();

    const swell = page.getByRole('switch', { name: /Travelled swell/ });
    await expect(swell).toHaveAttribute('aria-checked', 'true');
    const tp = page.getByRole('textbox', { name: 'Peak period Tp' });
    await tp.fill('20');
    await tp.press('Enter');
    await expect(page.getByText(/Drawn as 12 analytic waves/)).toBeVisible();

    // A spectrum that is not a swell stays in the FFT, however long its period.
    await swell.click();
    await expect(swell).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByText(/Drawn as 12 analytic waves/)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('rogue-wave preset loads without a model-validity error', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Presets' }).click();
    await page.getByRole('button', { name: /Rogue wave/ }).click();
    await waitForSimulation(page);
    await expect(page.getByRole('textbox', { name: 'Experiment name' })).toHaveValue(
      'Rogue wave · container ship',
    );
    await expect(page.getByText('Model validity')).toHaveCount(0);
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /^Rogue wave/ })
      .click();
    await expect(page.getByRole('heading', { name: 'Wave system', exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Crest height' })).toHaveValue('12.0');
    expect(errors).toEqual([]);
  });

  test('post-processing: bloom, grain and vignette persist and render cleanly', async ({
    page,
  }) => {
    // Boots the app twice (before and after the reload) under software GL.
    test.slow();
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await dialog.getByLabel('Bloom').selectOption('on');
    await dialog.getByRole('switch', { name: 'Film grain' }).click();
    await dialog.getByRole('switch', { name: 'Vignette' }).click();
    await expect(dialog.getByRole('switch', { name: 'Film grain' })).toBeChecked();
    await expect(dialog.getByRole('switch', { name: 'Vignette' })).toBeChecked();

    await page.keyboard.press('Escape');
    const time = page.locator('.transport__time');
    const t0 = await simulationSeconds(time);
    await expect.poll(() => simulationSeconds(time), { timeout: 30_000 }).toBeGreaterThan(t0);
    await page.screenshot({ path: 'test-results/post-stack.png' });
    expect(errors).toEqual([]);

    await page.reload();
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const again = page.getByRole('dialog', { name: 'Settings' });
    await expect(again.getByLabel('Bloom')).toHaveValue('on');
    await expect(again.getByRole('switch', { name: 'Film grain' })).toBeChecked();
    await expect(again.getByRole('switch', { name: 'Vignette' })).toBeChecked();
    expect(errors).toEqual([]);
  });

  test('scenery toggles: ambient world defaults on, hostiles opt-in and persisted', async ({
    page,
  }) => {
    // Boots the app twice (before and after the reload) under software GL.
    test.slow();
    const errors = trackErrors(page);
    await page.goto('/');
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    for (const name of ['Naval traffic', 'Navigation buoys', 'Underwater scenery']) {
      await expect(dialog.getByRole('switch', { name })).toBeChecked();
    }
    await expect(dialog.getByRole('switch', { name: 'Pirates & hostiles' })).not.toBeChecked();
    await dialog.getByRole('switch', { name: 'Pirates & hostiles' }).click();
    await expect(dialog.getByRole('switch', { name: 'Pirates & hostiles' })).toBeChecked();
    await dialog.getByRole('switch', { name: 'Naval traffic' }).click();
    await expect(dialog.getByRole('switch', { name: 'Naval traffic' })).not.toBeChecked();

    await page.keyboard.press('Escape');
    const time = page.locator('.transport__time');
    await expect.poll(() => simulationSeconds(time), { timeout: 30_000 }).toBeGreaterThan(0);
    await page.screenshot({ path: 'test-results/ambient-world.png' });
    expect(errors).toEqual([]);

    await page.reload();
    await waitForSimulation(page);
    await page.getByRole('button', { name: 'Settings' }).click();
    const again = page.getByRole('dialog', { name: 'Settings' });
    await expect(again.getByRole('switch', { name: 'Pirates & hostiles' })).toBeChecked();
    await expect(again.getByRole('switch', { name: 'Naval traffic' })).not.toBeChecked();
    expect(errors).toEqual([]);
  });

  test('a missing chart chunk degrades to a reload notice; the 3D view keeps running', async ({
    page,
  }) => {
    await page.route('**/assets/Chart-*.js', (route) => route.abort());
    await page.goto('/');
    await waitForSimulation(page);
    const notice = page.getByRole('alert').filter({ hasText: 'newer version' });
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice.getByRole('button', { name: 'Reload' })).toBeVisible();
    const time = page.locator('.transport__time');
    await expectClockContinues(time, await simulationSeconds(time));
  });

  test('a missing renderer chunk offers a reload instead of blaming WebGL', async ({ page }) => {
    await page.route('**/assets/LabRenderer-*.js', (route) => route.abort());
    await page.goto('/');
    const notice = page.getByRole('alert').filter({ hasText: 'newer version' });
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice).not.toContainText('WebGL 2');
    await expect(notice.getByRole('button', { name: 'Reload' })).toBeVisible();
  });
});
