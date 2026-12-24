import type { Page } from '@playwright/test';
import { expect, test, trackErrors } from './fixtures';

/**
 * Hero water follows every graphics switch on real WebGL (SwiftShader): after each change the sea
 * is drawn by a program compiled with the right hero defines (not a stale one), the surface detail
 * texture is the right size, and the mist pool exists only where it has a budget. Repeating the
 * switches leaves no GPU objects behind. `?gfx=full` exposes `window.__waveLab` (src/main.tsx).
 */
test.use({ viewport: { width: 1300, height: 650 } });

interface Water {
  defines: string[];
  program: string[] | null;
  detailSize: number;
  spray: number;
  mist: number;
}
interface Stats {
  frames: number;
  geometries: number;
  textures: number;
  water: Water;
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

// What each step must draw with. Spray is checked as a ratio (Cinematic doubles it on Ultra);
// the base spray budgets belong to the renderer, not to hero water.
const MEDIUM = { defines: [], detailSize: 256, mist: 0 };
const HIGH = { defines: ['HERO_WATER'], detailSize: 256, mist: 160 };
const ULTRA = { defines: ['HERO_WATER'], detailSize: 512, mist: 240 };
const ULTRA_CINEMATIC = { defines: ['HERO_CINEMATIC', 'HERO_WATER'], detailSize: 512, mist: 480 };
const LOW = MEDIUM;

function expectWater(water: Water, want: { defines: string[]; detailSize: number; mist: number }) {
  expect(water.defines).toEqual(want.defines);
  expect(water.program).toEqual(want.defines);
  expect(water.detailSize).toBe(want.detailSize);
  expect(water.mist).toBe(want.mist);
}

test('hero water follows each quality and Cinematic switch, and frees what it leaves', async ({
  page,
}) => {
  // Three rounds of seven switches, each compiling the sea or drawing Ultra under software GL.
  test.setTimeout(1_800_000);
  const errors = trackErrors(page);
  await page.addInitScript(() => {
    localStorage.setItem('wave-lab:performance', 'medium');
    // A still clock, so the scene only changes when the test changes it.
    localStorage.setItem('wave-lab:ambience', JSON.stringify({ dayNight: false }));
  });
  await page.goto('/?gfx=full');
  await expect(page.getByRole('status').filter({ hasText: 'Simulation running' })).toBeAttached({
    timeout: 60_000,
  });
  // Paused, so no scenery streams in as the ship moves and the GPU counts stay comparable.
  await page.getByRole('button', { name: 'Pause' }).click({ timeout: 300_000 });
  await page.getByRole('button', { name: 'Settings' }).click({ timeout: 300_000 });
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const graphics = dialog.getByLabel('Graphics', { exact: true });
  const cinematic = dialog.getByRole('switch', { name: /Cinematic/ });
  // Ultra under software GL can hold the page for well over the default 30 s per action.
  const select = (q: string) => graphics.selectOption(q, { timeout: 300_000 });
  const toggle = () => cinematic.click({ timeout: 300_000 });

  /** Medium → High → Low → Ultra → Cinematic on → off → High → Medium, checked at every step. */
  const round = async (): Promise<Stats> => {
    await select('high');
    expectWater((await stats(page)).water, HIGH);
    await select('low');
    expectWater((await stats(page)).water, LOW);
    await select('ultra');
    const ultra = await stats(page);
    expectWater(ultra.water, ULTRA);

    await toggle();
    await expect(cinematic).toBeChecked();
    const cine = await stats(page);
    expectWater(cine.water, ULTRA_CINEMATIC);
    expect(cine.water.spray).toBe(2 * ultra.water.spray);

    await toggle();
    await expect(cinematic).not.toBeChecked();
    const plain = await stats(page);
    expectWater(plain.water, ULTRA);
    expect(plain.water.spray).toBe(ultra.water.spray);

    await select('high');
    expectWater((await stats(page)).water, HIGH);
    await select('medium');
    const end = await settled(page);
    expectWater(end.water, MEDIUM);
    return end;
  };

  expectWater((await settled(page)).water, MEDIUM);
  // The first rounds also build what the scene caches on its first visits to High and Ultra, and a
  // few more objects are first built minutes in (on main too), in whichever round that is on a slow
  // machine. Each is built once, so the counts level off; a switch that leaked would add to them
  // every round, and no two rounds in a row would ever match.
  const counts = ({ geometries, textures }: Stats) => ({ geometries, textures });
  await round();
  let last = counts(await round());
  for (let i = 0; i < 4; i++) {
    const next = counts(await round());
    if (next.geometries === last.geometries && next.textures === last.textures) break;
    expect(i, `still growing: ${JSON.stringify(last)} → ${JSON.stringify(next)}`).toBeLessThan(3);
    last = next;
  }
  expect(errors).toEqual([]);
});
