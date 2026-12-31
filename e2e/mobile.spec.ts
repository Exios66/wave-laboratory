import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, frames, test, trackErrors } from './fixtures';

async function ready(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 30_000,
  });
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** The place and size of something once it, and whatever it sits in, has finished moving. */
async function boxAtRest(item: Locator) {
  await item.evaluate(async (el) => {
    const moving = document
      .getAnimations()
      .filter((a) => (a.effect as KeyframeEffect).target?.contains(el));
    await Promise.allSettled(moving.map((a) => a.finished));
  });
  return (await item.boundingBox())!;
}

/** Opens the sheet that holds the view's cameras, tools and overlays on a phone. */
async function openView(page: Page): Promise<Locator> {
  const button = page.getByRole('button', { name: 'View controls' });
  await button.tap();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  return page.locator('#view-controls');
}

/** Share of the whole screen the scene has, less the cards and buttons that lie on it. */
async function sceneShare(page: Page): Promise<number> {
  const area = async (item: Locator) => {
    const box = await boxAtRest(item);
    return box.width * box.height;
  };
  let left = await area(page.locator('#viewport-canvas'));
  for (const item of await page.locator('.hud__card:visible, .hud__plane:visible').all()) {
    left -= await area(item);
  }
  const screen = page.viewportSize()!;
  return left / (screen.width * screen.height);
}

test.describe('mobile layout', () => {
  test('gives the scene the screen, with every control a tap or two away', async ({ page }) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    await ready(page);
    expect(await sceneShare(page)).toBeGreaterThan(0.7);

    // The sheet holds every camera and tool, inside the screen and large enough to tap.
    const sheet = await openView(page);
    const { width } = page.viewportSize()!;
    const controls = [
      ...(await sheet.getByRole('radio').all()),
      ...(await sheet.getByRole('button').all()),
      sheet.getByRole('combobox', { name: 'Surface overlay' }),
    ];
    expect(controls).toHaveLength(9);
    for (const control of controls) {
      const box = await boxAtRest(control);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    // Escape and a tap beside it close it; so does a choice, which then shows on the scene.
    const top = sheet.getByRole('radio', { name: 'Top' });
    await page.keyboard.press('Escape');
    await expect(top).toBeHidden();
    await openView(page);
    await page.locator('#viewport-canvas').tap({ position: { x: 20, y: 420 } });
    await expect(top).toBeHidden();
    await openView(page);
    await sheet.getByRole('radio', { name: 'Orbit' }).tap(); // the camera already in use
    await expect(top).toBeHidden();
    await openView(page);
    await sheet.getByRole('button', { name: 'Cross-section' }).tap();
    await expect(top).toBeHidden();
    await expect(page.getByRole('region', { name: 'Cross-section' })).toBeVisible();
    expect(await sceneShare(page)).toBeGreaterThan(0.65);

    // An overlay adds its scale; the explanation waits behind a tap.
    await openView(page);
    await sheet.getByRole('combobox', { name: 'Surface overlay' }).selectOption('velocity');
    const arrows = page.getByRole('checkbox', { name: 'Velocity arrows' });
    await expect(page.getByText('Orbital speed at the surface')).toBeVisible();
    await expect(arrows).toBeHidden();
    expect(await sceneShare(page)).toBeGreaterThan(0.6);
    // The whole closed scale opens it, not only the small arrow.
    const scale = await boxAtRest(page.locator('figure.legend'));
    expect(scale.height).toBeGreaterThanOrEqual(44);
    await page.touchscreen.tap(scale.x + 24, scale.y + scale.height - 8);
    await expect(arrows).toBeVisible();

    // What is on stays in sight as an icon: one tap turns it off.
    await sheet.getByRole('button', { name: 'Cross-section' }).tap();
    await expect(page.getByRole('region', { name: 'Cross-section' })).toBeHidden();
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test('folds the panel away and brings it back', async ({ page }) => {
    test.setTimeout(90_000);
    await ready(page);
    const height = async () => (await boxAtRest(page.locator('#viewport-canvas'))).height;
    const tall = await height();
    const data = page.getByRole('tab', { name: 'Data' });
    const fold = page.getByRole('button', { name: 'Panel', exact: true });
    const playback = page.getByRole('group', { name: 'Playback' });
    // Folded, play is still at hand.
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('button', { name: 'Pause' }).tap();
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();

    // A message leaves play and the tabs free.
    await page.getByRole('button', { name: 'More actions' }).tap();
    await page.getByRole('menuitem', { name: 'Share link' }).tap();
    const message = page.locator('.notices > *').first();
    await expect(message).toBeVisible();
    // Measured while it still slides in, on purpose.
    const box = (await message.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await boxAtRest(data)).y);

    // Open, the panel still leaves the scene the larger half, and every tab is in sight.
    await data.tap();
    await expect(data).toHaveAttribute('aria-selected', 'true');
    await expect(playback).toBeVisible();
    expect(await height()).toBeGreaterThan(tall * 0.5);
    for (const tab of await page.getByRole('tab').all()) {
      await expect(tab).toBeInViewport({ ratio: 1 });
    }

    await data.tap();
    await expect(playback).toBeHidden();
    expect(await height()).toBeCloseTo(tall, 0);
    await fold.tap();
    await expect(playback).toBeVisible();
    await fold.tap();
    await expect(playback).toBeHidden();
  });

  test('loads, renders and fits the screen', async ({ page }, info) => {
    const errors = trackErrors(page);
    await ready(page);
    const canvas = page.locator('#viewport-canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box!.width).toBeGreaterThan(300);
    expect(box!.height).toBeGreaterThan(200);
    await expect(page.getByRole('tablist', { name: 'Panels' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `test-results/mobile-${info.project.name}.png` });
    expect(errors).toEqual([]);
  });

  test('plane view controls fit a phone and are easy to tap', async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page);
    await (await openView(page)).getByRole('button', { name: 'Plane' }).tap();
    const card = page.locator('.hud__ride');
    await expect(card.getByText(/^Riding with /)).toBeVisible({ timeout: 10_000 });
    const fits = await card.evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(fits).toBe(true);
    const box = await card.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    for (const radio of await card.getByRole('radio').all()) {
      expect((await boxAtRest(radio)).height).toBeGreaterThanOrEqual(44);
    }
    expect(
      (await boxAtRest(card.getByRole('button', { name: 'Next aircraft' }))).height,
    ).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test('the cross-section leaves the cut in view and opens its settings on a tap', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    await ready(page);
    await (await openView(page)).getByRole('button', { name: 'Cross-section' }).tap();
    const card = page.getByRole('region', { name: 'Cross-section' });
    const view = await boxAtRest(page.locator('#viewport-canvas'));
    const chart = page.getByRole('button', { name: 'Show chart' });
    const share = async () => {
      const box = await boxAtRest(card);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(view.x + view.width);
      return (box.width * box.height) / (view.width * view.height);
    };
    // Closed, it is the colour scale alone: a slim bar, easy to tap.
    const bar = card.getByRole('button', { name: /^Colour scale and settings/ });
    await expect(bar).toHaveAttribute('aria-expanded', 'false');
    await expect(bar).toContainText('kPa');
    expect((await boxAtRest(bar)).height).toBeGreaterThanOrEqual(44);
    expect(await share()).toBeLessThan(0.12);
    expect((await boxAtRest(bar.locator('.legend__bar'))).width).toBeGreaterThan(80);
    // The chart's button beside it keeps its whole icon.
    expect((await boxAtRest(chart.locator('svg'))).width).toBeGreaterThanOrEqual(14);
    await expect(card.getByLabel('Colour by')).toBeHidden();

    const before = (await boxAtRest(chart)).x;
    await bar.tap();
    await expect(bar).toHaveAttribute('aria-expanded', 'true');
    expect((await boxAtRest(chart)).x).toBeCloseTo(before, 0);
    await card.getByLabel('Colour by').selectOption('speed');
    await expect(card.getByTestId('section-size')).toBeVisible();
    await share();
    const axe = await new AxeBuilder({ page })
      .include('.section-card')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    await bar.tap();
    await expect(card.getByLabel('Colour by')).toBeHidden();
    await expect(bar).toContainText('m/s');
    await expectNoHorizontalScroll(page);

    // An overlay's own legend takes a row of its own instead of pushing the bar off the view.
    const overlay = page.getByRole('combobox', { name: /overlay/i });
    await openView(page);
    await overlay.selectOption('velocity');
    await share();
    expect((await boxAtRest(bar)).width).toBeGreaterThan(200);
    await openView(page);
    await overlay.selectOption('none');

    // Beside the open chart, with the longest labels, the bar still fits its card and the view.
    await bar.tap();
    await card.getByLabel('Colour by').selectOption('pressure');
    await bar.tap();
    await chart.tap();
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
      const room = await bar.evaluate((el) => {
        const box = el.closest('.section-card')!.getBoundingClientRect();
        const hud = el.closest('.hud')!.getBoundingClientRect();
        const shown = [...el.children].filter((c) => !c.classList.contains('visually-hidden'));
        const right = Math.max(...shown.map((c) => c.getBoundingClientRect().right));
        return { side: box.right - right, below: hud.bottom - box.bottom };
      });
      expect(room.side).toBeGreaterThanOrEqual(8);
      expect(room.below).toBeGreaterThanOrEqual(0);
    }
    await page.getByRole('button', { name: 'Hide chart' }).tap();

    // Upright, on the smallest phone and on its side, every setting can be reached.
    for (const size of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(size);
      await bar.tap();
      const inside = await card.evaluate((el) => {
        const hud = el.closest('.hud')!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        const past = [...el.querySelectorAll('select, p, input')].filter(
          (c) => c.getBoundingClientRect().right > box.right,
        );
        return { fits: box.top >= hud.top && box.bottom <= hud.bottom, past: past.length };
      });
      expect(inside).toEqual({ fits: true, past: 0 });
      await card.getByRole('checkbox').tap();
      await bar.tap();
    }
    expect(errors).toEqual([]);
  });

  test('underwater view renders on a phone without errors', async ({ page }) => {
    const errors = trackErrors(page);
    await ready(page);
    const underwater = (await openView(page)).getByRole('radio', { name: 'Underwater' });
    await underwater.tap();
    await openView(page);
    await expect(underwater).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText(/^Underwater · \d+\.\d m$/)).toBeVisible({ timeout: 10_000 });
    await frames(page, 6);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test('switches panels and edits a vessel with touch', async ({ page }) => {
    await ready(page);
    const panels = page.getByRole('tablist', { name: 'Panels' });
    await panels.getByRole('tab', { name: 'Scene' }).tap();
    await page
      .getByRole('navigation', { name: 'Scene' })
      .getByRole('button', { name: /^MV Meridian/ })
      .tap();
    // Selecting reveals the inspector automatically.
    await expect(panels.getByRole('tab', { name: 'Inspector' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const speed = page.getByRole('textbox', { name: 'Speed' });
    await expect(speed).toBeVisible();
    await speed.fill('8');
    await speed.press('Enter');
    await expect(speed).toHaveValue('8.0');
    await panels.getByRole('tab', { name: 'Data' }).tap();
    await expect(page.getByRole('group', { name: 'Playback' })).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('offers every desktop action through the More menu', async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: 'More actions' }).tap();
    const menu = page.getByRole('menu', { name: 'More actions' });
    for (const item of ['New experiment', 'Open…', 'Save', 'Share link', 'Settings…', 'Help']) {
      await expect(menu.getByRole('menuitem', { name: item })).toBeVisible();
    }
    await menu.getByRole('menuitem', { name: 'Settings…' }).tap();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  });

  test('has no detectable WCAG 2.2 A/AA violations', async ({ page }) => {
    await ready(page);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
  });

  test('the View sheet lets go of the keyboard as soon as it starts to close', async ({ page }) => {
    await ready(page);
    const sheet = await openView(page);
    // Escape, then where the focus can go in the same instant.
    const reached = await sheet.evaluate(async (el) => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await Promise.resolve();
      while (!el.hasAttribute('data-leaving')) await new Promise(requestAnimationFrame);
      const first = el.querySelector('button')!;
      first.focus();
      return document.activeElement === first;
    });
    expect(reached).toBe(false);
    // Opened again, it takes the focus as before.
    await openView(page);
    await sheet.getByRole('radio', { name: 'Orbit' }).focus();
    await expect(sheet.getByRole('radio', { name: 'Orbit' })).toBeFocused();
  });

  test('works in landscape', async ({ page }, info) => {
    const vp = page.viewportSize()!;
    await page.setViewportSize({
      width: Math.max(vp.width, vp.height),
      height: Math.min(vp.width, vp.height),
    });
    await ready(page);
    await expect(page.locator('#viewport-canvas')).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.screenshot({ path: `test-results/mobile-landscape-${info.project.name}.png` });
    // Every way of looking at the scene fits above the bar, without scrolling.
    await page.getByRole('button', { name: 'View controls' }).tap();
    const sheet = page.locator('#view-controls');
    await expect(sheet.getByRole('combobox', { name: 'Surface overlay' })).toBeInViewport({
      ratio: 1,
    });
    expect(await sheet.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  });
});
