import type { Locator, Page } from '@playwright/test';
import { expect, test, trackErrors } from './fixtures';

/** What the page is animating right now: "selector-ish name property". */
function running(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.getAnimations().map((a) => {
      const effect = a.effect as KeyframeEffect;
      const name =
        a instanceof CSSTransition
          ? a.transitionProperty
          : a instanceof CSSAnimation
            ? a.animationName
            : '';
      return `${(effect.target as Element).className}${effect.pseudoElement ?? ''} ${name}`;
    }),
  );
}

/** Clicks and returns the animations the click started, before they can finish. */
async function startedBy(page: Page, target: Locator): Promise<string[]> {
  await target.evaluate((el: HTMLElement) => el.click());
  return running(page);
}

async function open(page: Page): Promise<void> {
  trackErrors(page);
  await page.goto('/');
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 30_000,
  });
}

test.describe('motion and overlays', () => {
  test('the marker travels to the chosen camera and data tab', async ({ page }) => {
    await open(page);
    const top = page.getByRole('radio', { name: 'Top' });
    expect(await startedBy(page, top)).toContain('segmented::before left');
    const stats = page.getByRole('tab', { name: 'Statistics' });
    const moves = await startedBy(page, stats);
    expect(moves).toContain('tabs::before left');
    expect(moves.join()).toContain('dock__panel settle');

    // At rest it lies exactly under the choice, which has no light of its own: that would show
    // before the marker arrives.
    for (const choice of [top, stats]) {
      await expect(choice).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect
        .poll(() =>
          choice.evaluate((el) => {
            const group = el.parentElement!;
            const mark = getComputedStyle(group, '::before');
            const r = el.getBoundingClientRect();
            const g = group.getBoundingClientRect();
            const left = g.left + group.clientLeft + parseFloat(mark.left);
            return Math.max(Math.abs(left - r.left), Math.abs(parseFloat(mark.width) - r.width));
          }),
        )
        .toBeLessThan(1);
    }
  });

  test('a dialog fades out with its contents and closes on a press beside it', async ({ page }) => {
    await open(page);
    const dialog = page.locator('dialog[open]');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(dialog.getByLabel('Colour theme')).toBeVisible();
    // A press inside, on a gap between two controls, keeps it open.
    const box = (await dialog.boundingBox())!;
    await page.mouse.click(box.x + 6, box.y + box.height / 2);
    await expect(dialog).toBeVisible();

    const leaving = await page.evaluate(() => {
      const d = document.querySelector<HTMLDialogElement>('dialog[open]')!;
      d.querySelector<HTMLElement>('[aria-label="Close dialog"]')!.click();
      return new Promise<{ open: boolean; display: string; text: number }>((done) =>
        requestAnimationFrame(() =>
          done({ open: d.open, display: getComputedStyle(d).display, text: d.innerText.length }),
        ),
      );
    });
    expect(leaving).toMatchObject({ open: false, display: 'block' });
    expect(leaving.text).toBeGreaterThan(100);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(dialog).toBeVisible();
    await page.mouse.click(20, 450);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('tooltips show the shortcut, follow the keyboard and give the title back', async ({
    page,
  }) => {
    await open(page);
    const tip = page.getByRole('tooltip');
    const cut = page.getByRole('button', { name: 'Cross-section' });
    const title = (await cut.getAttribute('title'))!;
    await cut.hover();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Cut the sea open');
    await expect(tip.locator('kbd')).toHaveText('X');
    await expect(cut).toHaveAccessibleDescription(/Cut the sea open/);
    // The pointer can move onto it to read it; Escape puts it away.
    await tip.hover();
    await page.waitForTimeout(300);
    await expect(tip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(cut).toHaveAttribute('title', title);
    await expect(cut).not.toHaveAttribute('aria-describedby');

    await page.mouse.move(700, 450);
    await page.getByRole('button', { name: 'Settings', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(tip).toContainText('Help');
    await expect(tip.locator('kbd')).toHaveText('?');
  });

  test('a tooltip adds to the description an element already has', async ({ page }) => {
    await open(page);
    const cut = page.getByRole('button', { name: 'Cross-section' });
    await cut.evaluate((el) => el.setAttribute('aria-describedby', 'viewport-desc'));
    await cut.hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toBeVisible();
    await expect(cut).toHaveAttribute(
      'aria-describedby',
      `viewport-desc ${await tip.getAttribute('id')}`,
    );
    await page.mouse.move(700, 450);
    await expect(cut).toHaveAttribute('aria-describedby', 'viewport-desc');
  });

  test('an open tooltip follows its text, and gives the latest one back', async ({ page }) => {
    await open(page);
    const cut = page.getByRole('button', { name: 'Cross-section' });
    await cut.hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toBeVisible();
    await cut.evaluate((el) => el.setAttribute('title', 'Health 90 % (X)'));
    await expect(tip).toHaveText('Health 90 %X');
    await expect(cut).not.toHaveAttribute('title');
    await page.mouse.move(700, 450);
    await expect(tip).toBeHidden();
    await expect(cut).toHaveAttribute('title', 'Health 90 % (X)');
  });

  test('high contrast mode still marks what is chosen', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await open(page);
    const cut = page.getByRole('button', { name: 'Cross-section' });
    await cut.click();
    const system = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.cssText =
        'forced-color-adjust: none; background: Highlight; color: HighlightText';
      const { backgroundColor, color } = getComputedStyle(probe);
      return { backgroundColor, color };
    });
    const chosen = [
      page.getByRole('radio', { name: 'Orbit' }),
      page.getByRole('tab', { selected: true }).first(),
      cut,
    ];
    for (const control of chosen) {
      await expect(control).toHaveCSS('background-color', system.backgroundColor);
      await expect(control).toHaveCSS('color', system.color);
    }
  });

  test('messages wait while the pointer is on them, then leave', async ({ page }) => {
    await open(page);
    await page.locator('#viewport-canvas').focus();
    await page.keyboard.press('o');
    const message = page.locator('.notice');
    await expect(message).toHaveText(/Overlay: height/);
    await message.hover();
    await page.waitForTimeout(7500);
    await expect(message).toBeVisible();
    await page.mouse.move(700, 300);
    await expect(message).toHaveCount(0, { timeout: 15_000 });
  });

  test('the styled lists work from the keyboard, and Escape closes only the list', async ({
    page,
  }) => {
    await open(page);
    const overlay = page.getByRole('combobox', { name: 'Surface overlay' });
    await overlay.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => overlay.evaluate((el) => el.matches(':open'))).toBe(true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(overlay).toHaveValue('height');

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const theme = page.getByRole('dialog').getByLabel('Colour theme');
    await theme.click();
    await expect.poll(() => theme.evaluate((el) => el.matches(':open'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => theme.evaluate((el) => el.matches(':open'))).toBe(false);
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('the theme button cross-fades and remembers the choice', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    const root = page.locator('html');
    expect(
      (await startedBy(page, page.getByRole('button', { name: 'Switch to light theme' }))).join(),
    ).toContain('topbar app__header background-color');
    await expect(root).toHaveAttribute('data-theme', 'light');
    await expect(root).not.toHaveClass(/theme-switching/);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();
  });

  test('the theme button keeps up when the system changes its theme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('graphs change colour with the theme, chosen or from the system', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    /** Whether the graph's grid is drawn in the colour the page's theme has now. */
    const gridMatches = () =>
      page.locator('.chart__plot canvas').evaluate((el: HTMLCanvasElement) => {
        const probe = document.createElement('canvas').getContext('2d')!;
        probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(
          '--chart-grid',
        );
        probe.fillRect(0, 0, 1, 1);
        const want = new Uint32Array(probe.getImageData(0, 0, 1, 1).data.buffer)[0];
        const drawn = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data.buffer;
        return new Uint32Array(drawn).filter((pixel) => pixel === want).length > 100;
      });
    await expect.poll(gridMatches).toBe(true);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(gridMatches).toBe(true);
    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect.poll(gridMatches).toBe(true);
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect.poll(gridMatches).toBe(true);
  });

  test('with reduced motion nothing slides, and messages still leave', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await startedBy(page, page.getByRole('radio', { name: 'Top' }));
    const longest = await page.evaluate(() =>
      Math.max(
        0,
        ...document
          .getAnimations()
          .filter((a) => !(a.effect as KeyframeEffect).target?.matches('.notice__life'))
          .map((a) => Number(a.effect!.getComputedTiming().duration)),
      ),
    );
    expect(longest).toBeLessThan(1);
    await page.locator('#viewport-canvas').focus();
    await page.keyboard.press('o');
    const message = page.locator('.notice');
    await expect(message).toBeVisible();
    await page.waitForTimeout(2000);
    await expect(message).toBeVisible();
    await expect(message).toHaveCount(0, { timeout: 15_000 });
  });
});
