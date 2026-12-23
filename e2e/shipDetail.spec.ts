import type { Page } from '@playwright/test';
import { expect, test, trackErrors } from './fixtures';

/**
 * Close-up ship detail follows every graphics switch on real WebGL (SwiftShader): the box detail
 * patch, the ship ambient occlusion and the dressed cargo ship switch with each quality and with
 * Cinematic, repeating the switches leaves no GPU objects behind, and a cargo ship added on High
 * is dressed and freed with the vessel. Draw calls and triangles are not compared here: even
 * paused they change from frame to frame (the shadow and sky passes run on some frames only, and
 * birds and clouds keep moving), so Medium's counts are compared between builds by measurement.
 * `?gfx=full` exposes `window.__waveLab` (src/main.tsx).
 */
test.use({ viewport: { width: 1300, height: 650 } });

interface Ship {
  detail: boolean;
  ao: 'off' | 'half' | 'full';
  dressed: number;
  shadowSpan: number;
}
interface Stats {
  frames: number;
  geometries: number;
  textures: number;
  ship: Ship;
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

const PLAIN = { detail: false, ao: 'off', dressed: 0 };
const HIGH = { detail: true, ao: 'off', dressed: 1 };
const ULTRA = { detail: true, ao: 'half', dressed: 1 };
const ULTRA_CINEMATIC = { detail: true, ao: 'full', dressed: 1 };

function expectShip(ship: Ship, want: { detail: boolean; ao: string; dressed: number }) {
  expect({ detail: ship.detail, ao: ship.ao, dressed: ship.dressed }).toEqual(want);
}

const gpu = (s: Stats) => ({ geometries: s.geometries, textures: s.textures });

/**
 * Repeats `step` until the GPU counts match twice in a row. Even paused, birds, spray and the old
 * planes first appear minutes in, each uploading its parts once, in whichever repeat that is on a
 * slow machine; the counts then level off. A step that leaked would add to them every time, so no
 * two repeats would ever match.
 */
async function expectLevel(step: () => Promise<Stats>): Promise<void> {
  let last = gpu(await step());
  for (let i = 0; ; i++) {
    const next = gpu(await step());
    if (next.geometries === last.geometries && next.textures === last.textures) return;
    expect(i, `still growing: ${JSON.stringify(last)} → ${JSON.stringify(next)}`).toBeLessThan(3);
    last = next;
  }
}

test('ship detail follows each quality and Cinematic switch, and frees what it leaves', async ({
  page,
}) => {
  // Three or more rounds of seven switches, two of them drawing Ultra under software GL, then a ship.
  test.setTimeout(2_700_000);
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
  // Paused, so no scenery streams in as the ship moves and the counts stay comparable.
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
    expectShip((await stats(page)).ship, HIGH);
    await select('low');
    expectShip((await stats(page)).ship, PLAIN);
    await select('ultra');
    expectShip((await stats(page)).ship, ULTRA);

    await toggle();
    await expect(cinematic).toBeChecked();
    expectShip((await stats(page)).ship, ULTRA_CINEMATIC);
    await toggle();
    await expect(cinematic).not.toBeChecked();
    expectShip((await stats(page)).ship, ULTRA);

    await select('high');
    expectShip((await stats(page)).ship, HIGH);
    await select('medium');
    const end = await settled(page);
    expectShip(end.ship, PLAIN);
    return end;
  };

  const start = await settled(page);
  expectShip(start.ship, PLAIN);
  // The first round also builds what the scene caches on its first visits to High and Ultra (the
  // dressed set is kept, hidden, once built); after that a round leaves nothing behind.
  await round();
  await expectLevel(round);

  // On High a second cargo ship is dressed as it arrives and freed with it. The first visit
  // warms the model library and the crew sprite pool, as in resources.spec.ts.
  await select('high');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const scene = page.getByRole('navigation', { name: 'Scene' });
  const ships = scene.getByRole('button', { name: /^Container ship \d/ });
  const before = await ships.count();
  const cycle = async (): Promise<Stats> => {
    await scene.getByRole('button', { name: 'Add vessel' }).click();
    await page.getByRole('menuitem', { name: 'Container ship', exact: true }).click();
    await expect(ships).toHaveCount(before + 1);
    const added = await settled(page);
    expect(added.ship.dressed).toBe(2);
    await scene
      .getByRole('button', { name: /^Remove Container ship \d/ })
      .last()
      .click();
    await expect(ships).toHaveCount(before);
    const removed = await settled(page);
    expect(removed.ship.dressed).toBe(1);
    return removed;
  };
  await cycle();
  await expectLevel(cycle);
  expect(errors).toEqual([]);
});
