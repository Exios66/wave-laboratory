import type { Page } from '@playwright/test';
import { expect, test, trackErrors } from './fixtures';

/**
 * The reef and glow nights on real WebGL (SwiftShader): reef pieces under the Underwater camera
 * on High and none on Medium; a glow night shows at night under a clear sky and never at noon;
 * and switching Ultra → Medium → Ultra under water at night returns Medium to exactly its
 * underwater draws and every round to the same GPU objects, within the underwater draw budget.
 * (The total draw count is not compared: passing ships, birds and fish move in and out of view.)
 * `?gfx=full` exposes `window.__waveLab` (src/main.tsx).
 */
test.use({ viewport: { width: 1300, height: 650 } });

interface Stats {
  frames: number;
  geometries: number;
  textures: number;
  programs: number;
  underwater: boolean;
  underwaterDraws: number;
  events: { glowNight: number };
  seabedLife: number;
  reefLife: number;
}
type LabHook = { __waveLab: { stats: () => Stats | null } };

/** The full-tier underwater draw budget with the sculpted models (`UNDERWATER_SPRITE_BUDGET.full`). */
const FULL_BUDGET = 26;
/** The same for the medium tier (`UNDERWATER_SPRITE_BUDGET.mid`). */
const MID_BUDGET = 11;
const slow = { timeout: 300_000 };

/** Stats as of at least `renders` fresh renders from now (they only refresh inside render()). */
async function stats(page: Page, renders = 2): Promise<Stats> {
  const start = await page.evaluate(
    () => (window as unknown as LabHook).__waveLab.stats()?.frames ?? 0,
  );
  await page.waitForFunction(
    ([from, n]) => {
      const s = (window as unknown as LabHook).__waveLab.stats();
      return s !== null && s.frames >= (from as number) + (n as number);
    },
    [start, renders],
    { timeout: 180_000 },
  );
  return page.evaluate(() => structuredClone((window as unknown as LabHook).__waveLab.stats()!));
}

/** Stats once the GPU object counts stop changing (disposal and lazy builds take a few frames). */
async function settled(page: Page): Promise<Stats> {
  let prev = await stats(page);
  for (let same = 0; same < 3;) {
    const next = await stats(page);
    same =
      next.geometries === prev.geometries &&
      next.textures === prev.textures &&
      next.programs === prev.programs
        ? same + 1
        : 0;
    prev = next;
  }
  return prev;
}

/** Load the lab at clock `hour` on `quality`, the clock running in real time. */
async function open(page: Page, hour: number, quality: 'ultra' | 'high' | 'medium'): Promise<void> {
  await page.addInitScript(
    ([startHour, perf]) => {
      localStorage.setItem('wave-lab:performance', perf as string);
      localStorage.setItem(
        'wave-lab:ambience',
        JSON.stringify({ dayNight: true, startHour, dayLengthMin: 1440 }),
      );
    },
    [hour, quality] as const,
  );
  await page.goto('/?gfx=full');
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached(
    slow,
  );
}

/** The Calm weather preset: wind 1.5 m/s and a clear sky (cloud 0.1). */
async function calm(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Scene' })
    .getByRole('button', { name: /^Weather/ })
    .click(slow);
  await page
    .getByRole('group', { name: 'Weather presets' })
    .getByRole('button', { name: 'Calm' })
    .click(slow);
}

async function dive(page: Page): Promise<void> {
  await page.getByRole('radio', { name: 'Underwater' }).click(slow);
  await expect(page.getByText(/^Underwater · \d+\.\d m$/)).toBeVisible(slow);
}

test('the reef grows under High and not under Medium', async ({ page }) => {
  test.setTimeout(1_200_000);
  const errors = trackErrors(page);
  await open(page, 12, 'high');
  await page.getByRole('button', { name: 'Pause' }).click(slow);
  await dive(page);
  const high = await settled(page);
  expect(high.underwater).toBe(true);
  expect(high.reefLife).toBeGreaterThan(0);
  expect(high.seabedLife).toBeGreaterThan(high.reefLife);
  expect(high.underwaterDraws).toBeLessThanOrEqual(FULL_BUDGET);

  await page.getByRole('button', { name: 'Settings' }).click(slow);
  await page
    .getByRole('dialog', { name: 'Settings' })
    .getByLabel('Graphics', { exact: true })
    .selectOption('medium', slow);
  const medium = await settled(page);
  expect(medium.seabedLife).toBe(0);
  expect(medium.reefLife).toBe(0);
  expect(errors).toEqual([]);
});

test('a glow night shows on a clear night and never at noon', async ({ page }) => {
  test.setTimeout(1_500_000);
  const errors = trackErrors(page);
  // Medium: the schedule runs on every tier (High and Ultra draw it), and Medium is quick.
  // 03:30 on the page's first clock night, which glows for the renderer's seed (glowNight.ts).
  await open(page, 3.5, 'medium');
  await calm(page);
  // The page opens under the default sky, so the glow fades in once Calm clears it: 60 s of wall
  // time, which SwiftShader frames (each step capped at 0.1 s) stretch to several minutes. Past
  // 0.4 is above the 0.31 a moonlit sky would cap it at if the moonlight counted as daylight.
  await expect
    .poll(async () => (await stats(page)).events.glowNight, { timeout: 900_000, intervals: [5000] })
    .toBeGreaterThan(0.4);
  expect(errors).toEqual([]);
});

test('no glow night at noon', async ({ page }) => {
  test.setTimeout(900_000);
  const errors = trackErrors(page);
  await open(page, 12, 'medium');
  await calm(page);
  for (let i = 0; i < 5; i++) expect((await stats(page)).events.glowNight).toBe(0);
  expect(errors).toEqual([]);
});

test('Ultra → Medium → Ultra under water on a glow night leaves Medium and the GPU as they were', async ({
  page,
}) => {
  test.setTimeout(2_400_000);
  const errors = trackErrors(page);
  await open(page, 3.5, 'medium');
  await calm(page);
  await page.getByRole('button', { name: 'Pause' }).click(slow);
  await dive(page);
  await page.getByRole('button', { name: 'Settings' }).click(slow);
  const graphics = page
    .getByRole('dialog', { name: 'Settings' })
    .getByLabel('Graphics', { exact: true });
  const select = (q: string) => graphics.selectOption(q, slow);

  const base = await settled(page);
  expect(base.underwater).toBe(true);
  expect(base.reefLife).toBe(0);

  const round = async (): Promise<Stats> => {
    await select('ultra');
    const ultra = await settled(page);
    expect(ultra.events.glowNight).toBeGreaterThan(0); // fading in (see the test above)
    expect(ultra.reefLife).toBeGreaterThan(0);
    expect(ultra.underwaterDraws).toBeLessThanOrEqual(FULL_BUDGET);
    await select('medium');
    const medium = await settled(page);
    expect(medium.underwaterDraws).toBeLessThanOrEqual(MID_BUDGET);
    expect(medium.reefLife).toBe(0);
    return medium;
  };
  // The first two rounds build what Ultra caches; after that a round leaves nothing behind.
  await round();
  const second = await round();
  const third = await round();
  expect({
    geometries: third.geometries,
    textures: third.textures,
    programs: third.programs,
  }).toEqual({
    geometries: second.geometries,
    textures: second.textures,
    programs: second.programs,
  });
  expect(errors).toEqual([]);
});
