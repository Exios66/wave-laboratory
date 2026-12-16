import type { Page } from '@playwright/test';
import { expect, test, trackErrors } from './fixtures';

/**
 * The sea's chance events on real WebGL (SwiftShader), on Ultra: a rainbow on a showery afternoon,
 * no waterspout in a calm, shooting stars on a clear night, and life on the seabed under the
 * Underwater camera that goes when the camera surfaces, without leaving GPU objects behind.
 * `?gfx=full` exposes `window.__waveLab` (src/main.tsx).
 */
test.use({ viewport: { width: 1300, height: 650 } });

interface Stats {
  frames: number;
  drawCalls: number;
  geometries: number;
  textures: number;
  programs: number;
  underwater: boolean;
  events: { rainbow: number; meteor: boolean; spout: boolean };
  seabedLife: number;
}
type LabHook = { __waveLab: { stats: () => Stats | null } };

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
    same = next.geometries === prev.geometries && next.textures === prev.textures ? same + 1 : 0;
    prev = next;
  }
  return prev;
}

/** The GPU objects alive: what an event must give back when it is over. */
const gpu = (s: Stats) => ({
  geometries: s.geometries,
  textures: s.textures,
  programs: s.programs,
});

/** Wait until some frame shows `event`, testing every frame (a meteor lasts about a second). */
async function sometime(page: Page, event: 'rainbow' | 'meteor', timeout: number): Promise<void> {
  await page.waitForFunction(
    (key) => {
      const e = (window as unknown as LabHook).__waveLab.stats()?.events;
      return key === 'meteor' ? e?.meteor === true : (e?.rainbow ?? 0) > 0;
    },
    event,
    { timeout, polling: 'raf' },
  );
}

/**
 * Load the lab at `hour` and `quality` (Ultra by default) with the clock running in real time,
 * and wait for the sea. `?gfx=full` lifts the software-GL cap on quality.
 */
async function open(
  page: Page,
  hour: number,
  quality: 'ultra' | 'medium' = 'ultra',
): Promise<void> {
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
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 300_000,
  });
}

/** Calm weather, then any field changes, from the Weather panel. */
async function weather(page: Page, fields: Record<string, string>): Promise<void> {
  // Ultra under software GL can hold the page for well over the default 30 s per action.
  const slow = { timeout: 300_000 };
  await page
    .getByRole('navigation', { name: 'Scene' })
    .getByRole('button', { name: /^Weather/ })
    .click(slow);
  await page
    .getByRole('group', { name: 'Weather presets' })
    .getByRole('button', { name: 'Calm' })
    .click(slow);
  for (const [label, value] of Object.entries(fields)) {
    const box = page.getByRole('textbox', { name: new RegExp(`^${label}`) });
    await box.fill(value, slow);
    await box.press('Enter', slow);
    await expect(box).toHaveValue(value, slow);
  }
}

test('a rainbow stands in a sunny shower, and no waterspout forms in a calm', async ({ page }) => {
  test.setTimeout(1_200_000);
  const errors = trackErrors(page);
  // 16:30: the sun about 20° up, low enough for a bow.
  await open(page, 16.5);
  await weather(page, { Rain: '8' });
  await sometime(page, 'rainbow', 120_000);
  // A calm sky holds no squall, so no spout, however long it is watched.
  const until = Date.now() + 30_000;
  while (Date.now() < until) expect((await stats(page)).events.spout).toBe(false);
  expect(errors).toEqual([]);
});

test('shooting stars cross a clear night sky, on Medium too', async ({ page }) => {
  test.setTimeout(1_200_000);
  const errors = trackErrors(page);
  // Medium: meteors are drawn from Medium up, and the sky clock advances at most 0.1 s a frame,
  // so it needs the frame rate Medium keeps under software GL (on Ultra it crawls).
  await open(page, 23, 'medium');
  await weather(page, {});
  const before = await settled(page);
  expect(before.events.meteor).toBe(false);
  // The first is due 43.5 s into the night, then about one every 15 s.
  await sometime(page, 'meteor', 420_000);
  expect((await stats(page)).events.rainbow).toBe(0);
  // The meteor is one draw: the frame it ends on draws one call fewer, or the same.
  const edge = await page.waitForFunction(
    () => {
      const w = window as unknown as LabHook & { __was?: { meteor: boolean; draws: number } };
      const s = w.__waveLab.stats()!;
      const was = w.__was;
      w.__was = { meteor: s.events.meteor, draws: s.drawCalls };
      return was?.meteor === true && !s.events.meteor
        ? { during: was.draws, after: s.drawCalls }
        : null;
    },
    null,
    { timeout: 120_000, polling: 'raf' },
  );
  const { during, after } = (await edge.jsonValue())!;
  expect(during - after).toBeGreaterThanOrEqual(0);
  expect(during - after).toBeLessThanOrEqual(1);
  // Built at load (the layer is warmed up on the first frame), so a meteor leaves no GPU objects.
  expect(gpu(await settled(page))).toEqual(gpu(before));
  expect(errors).toEqual([]);
});

test('life on the seabed shows under water and goes when the camera surfaces', async ({ page }) => {
  test.setTimeout(2_400_000);
  const errors = trackErrors(page);
  await open(page, 12);
  // Paused, so no scenery streams in as the ship moves and the GPU counts stay comparable.
  await page.getByRole('button', { name: 'Pause' }).click({ timeout: 300_000 });
  const slow = { timeout: 300_000 };
  const underwater = page.getByRole('radio', { name: 'Underwater' });
  const bridge = page.getByRole('radio', { name: 'Bridge', exact: true });
  expect((await settled(page)).seabedLife).toBe(0);

  const dive = async (): Promise<Stats> => {
    await underwater.click(slow);
    await expect(page.getByText(/^Underwater · \d+\.\d m$/)).toBeVisible(slow);
    const below = await settled(page);
    expect(below.underwater).toBe(true);
    expect(below.seabedLife).toBeGreaterThan(0);
    await bridge.click(slow);
    await expect(page.getByText(/^Underwater · /)).toHaveCount(0, slow);
    const above = await settled(page);
    expect(above.underwater).toBe(false);
    expect(above.seabedLife).toBe(0);
    return above;
  };
  // The first two dives build what the underwater view caches; the third must add no texture.
  // Geometries: the renderer counts one the first time it is drawn, and a few that were in the
  // scene all along are first drawn only by chance (a bird's splash when one first plunges), so
  // allow one more and no further. Traced with every geometry's dispose listener: across a dive
  // none is dropped from the scene undisposed. The life mesh itself is rebuilt in place.
  await dive();
  const second = await dive();
  const third = await dive();
  expect(third.textures).toBe(second.textures);
  expect(third.geometries - second.geometries).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
