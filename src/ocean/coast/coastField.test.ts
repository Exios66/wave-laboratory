import { describe, expect, it } from 'vitest';
import { wavenumberOf } from '../dispersion';
import { coastDepthAt } from '../../world/coastSeabed';
import type { CoastBand } from './bands';
import {
  COAST_CELL,
  COAST_TILE,
  CoastField,
  type CoastFieldOptions,
  type CoastWindow,
  coastFieldFor,
} from './coastField';
import { presetExperiment } from '../../schema/presets';

const G = 9.81;

function band(period: number, dirDeg: number, energy: number, depth = 4000): CoastBand {
  const p = { gravity: G, depth, tensionOverDensity: 0 };
  const a = (dirDeg * Math.PI) / 180;
  return {
    period,
    wavelength: (2 * Math.PI) / wavenumberOf((2 * Math.PI) / period, p),
    dirX: Math.cos(a),
    dirY: Math.sin(a),
    energy,
  };
}

function field(o: Partial<CoastFieldOptions>): CoastField {
  return new CoastField({
    depthAt: () => 4000,
    envDepth: 4000,
    g: G,
    bands: [band(10, 0, 1)],
    hsOpen: 3,
    wind: 0,
    ...o,
  });
}

/** An island 200 m across at the origin. */
const island = (x: number, y: number) => (Math.hypot(x, y) <= 100 ? 0 : 4000);
/** Centre of the cell holding world (x, y). */
const centre = (v: number) => (Math.floor(v / COAST_CELL) + 0.5) * COAST_CELL;

describe('the coastal transfer field', () => {
  it('leaves the open sea exactly as it is', () => {
    const f = field({ bands: [band(10, 0, 0.6), band(4, 30, 0.3), band(2, 60, 0.1)], hsOpen: 6 });
    for (const [x, y] of [
      [0, 0],
      [123.4, -567.8],
      [-1000, 31],
    ] as const) {
      for (let b = 0; b < 3; b++) expect(f.factor(x, y, b)).toBe(1);
      expect(f.breaking(x, y)).toBe(0);
    }
  });

  it('shelters the lee of an island to half height one radius behind it', () => {
    const f = field({ depthAt: island });
    expect(f.factor(200, 0, 0)).toBeLessThanOrEqual(0.5);
  });

  it('lets the wind rebuild short waves sooner than long swell behind it', () => {
    const f = field({ depthAt: island, bands: [band(10, 0, 0.5), band(2.5, 0, 0.5)], wind: 10 });
    expect(f.factor(600, 0, 1)).toBeGreaterThan(f.factor(600, 0, 0));
  });

  it('ends the shelter 2 km behind the island', () => {
    const f = field({ depthAt: island, bands: [band(10, 0, 0.5), band(2.5, 0, 0.5)], wind: 10 });
    for (let b = 0; b < 2; b++) expect(f.factor(2200, 0, b)).toBe(1);
  });

  it('puts every factor at 0 on land', () => {
    const f = field({ depthAt: island });
    expect(f.factor(centre(0), centre(0), 0)).toBe(0);
    expect(f.factor(centre(40), centre(-40), 0)).toBe(0);
  });

  describe('on a 1:30 beach', () => {
    const beach = (x: number) => (x < 0 ? 40 : Math.max(0, 40 - x / 30));
    const opts = { depthAt: (x: number) => beach(x), envDepth: 40, bands: [band(8, 0, 1, 40)] };

    it('breaks the sea to 0.55 of the depth', () => {
      const f = field({ ...opts, hsOpen: 4 });
      let broke = false;
      for (let x = -200; x < 1300; x += COAST_CELL) {
        const cx = centre(x);
        const cy = centre(0);
        const depth = f.depth(cx, cy);
        expect(4 * f.factor(cx, cy, 0)).toBeLessThanOrEqual(0.55 * depth + 1e-6);
        if (depth < 8 && f.breaking(cx, cy) > 0.2) broke = true;
      }
      expect(broke).toBe(true);
    });

    it('shoals a calm sea without NaN', () => {
      const f = field({ ...opts, hsOpen: 0 });
      for (let x = -200; x < 1300; x += COAST_CELL) {
        const v = f.factor(centre(x), centre(0), 0);
        expect(Number.isFinite(v)).toBe(true);
        expect(f.breaking(centre(x), centre(0))).toBe(0);
      }
      expect(f.factor(centre(1080), centre(0), 0)).toBeGreaterThan(1);
    });
  });

  it('does not cut a shallow experiment’s own sea', () => {
    const f = field({ depthAt: () => 12, envDepth: 12, bands: [band(8, 0, 1, 12)], hsOpen: 8 });
    expect(f.factor(10, 20, 0)).toBe(1);
    expect(f.breaking(10, 20)).toBe(0);
  });

  it('leaves a shallow experiment’s open water upwave of the home reef untouched', () => {
    const env = { ...presetExperiment('moderate-sea').environment, depth: 12 };
    const f = coastFieldFor({ kind: 'homeReef', version: 1 }, env, [band(8, 45, 1, 12)], 8, 7)!;
    for (let r = 1000; r <= 3000; r += 125) {
      for (const deg of [210, 225, 240]) {
        const b = (deg * Math.PI) / 180;
        const x = centre(r * Math.cos(b));
        const y = centre(r * Math.sin(b));
        expect(f.factor(x, y, 0)).toBe(1);
        expect(f.breaking(x, y)).toBe(0);
      }
    }
  });

  describe('round the home reef in a gale from the south-west', () => {
    const f = field({
      depthAt: (x, y) => coastDepthAt(x, y, 'homeReef', 4000, 7),
      bands: [band(9.7, 45, 1)],
      hsOpen: 5.55,
      wind: 20,
    });
    const at = (deg: number, r: number): [number, number] => {
      const b = (deg * Math.PI) / 180;
      return [r * Math.sin(b), r * Math.cos(b)];
    };

    it('breaks on the rim and shelters the lagoon, less so behind the pass', () => {
      let rimBreaking = 0;
      for (let r = 235; r <= 265; r += 2)
        rimBreaking = Math.max(rimBreaking, f.breaking(...at(270, r)));
      expect(rimBreaking).toBeGreaterThan(0.3);
      let sum = 0;
      let n = 0;
      for (let y = -150; y <= 150; y += 16) {
        for (let x = -150; x <= 150; x += 16) {
          if (Math.hypot(x, y) >= 150) continue;
          sum += f.factor(x, y, 0);
          n++;
        }
      }
      expect(sum / n).toBeLessThan(0.8);
      expect(f.factor(...at(225, 200), 0)).toBeGreaterThan(f.factor(...at(270, 250), 0));
    });
  });

  it('bakes the same tiles from the same options', () => {
    const a = field({ depthAt: island }).tile(0, 0);
    const b = field({ depthAt: island }).tile(0, 0);
    expect(a.factors).toEqual(b.factors);
    expect(a.aux).toEqual(b.aux);
  });

  it('hands the renderer a window of the same cells', () => {
    const f = field({ depthAt: island, bands: [band(10, 0, 0.7), band(3, 20, 0.3)], wind: 10 });
    const win = f.window(300, -100, 4);
    expect(win.cells).toBe((4 * COAST_TILE) / COAST_CELL);
    const per = COAST_TILE / COAST_CELL;
    const ti = Math.round(win.originX / COAST_TILE) + 1;
    const tj = Math.round(win.originY / COAST_TILE) + 2;
    const tile = f.tile(ti, tj);
    for (const [ci, cj] of [
      [0, 0],
      [5, 17],
      [31, 31],
    ] as const) {
      const wi = (ti * COAST_TILE - win.originX) / COAST_CELL + ci;
      const wj = (tj * COAST_TILE - win.originY) / COAST_CELL + cj;
      for (let c = 0; c < 4; c++) {
        expect(win.factors[(wj * win.cells + wi) * 4 + c]).toBe(
          tile.factors[(cj * per + ci) * 4 + c],
        );
      }
      for (let c = 0; c < 2; c++) {
        expect(win.aux[(wj * win.cells + wi) * 2 + c]).toBe(tile.aux[(cj * per + ci) * 2 + c]);
      }
    }
    for (const [x, y] of [
      [151.3, -77.7],
      [400.1, 222.2],
      [-90, 13],
    ] as const) {
      expect(sampleWindow(win, x, y, 0)).toBeCloseTo(f.factor(x, y, 0), 6);
    }
  });
});

/** The renderer's bilinear read of a window, mirrored in plain TypeScript. */
function sampleWindow(win: CoastWindow, x: number, y: number, c: number): number {
  const fx = (x - win.originX) / COAST_CELL - 0.5;
  const fy = (y - win.originY) / COAST_CELL - 0.5;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const v = (a: number, b: number) => win.factors[(b * win.cells + a) * 4 + c]!;
  const tx = fx - i;
  const ty = fy - j;
  const top = v(i, j) + (v(i + 1, j) - v(i, j)) * tx;
  const bot = v(i, j + 1) + (v(i + 1, j + 1) - v(i, j + 1)) * tx;
  return top + (bot - top) * ty;
}

describe('tiles far from the start', () => {
  it('never share a cache entry', () => {
    const f = field({ near: () => false });
    const a = f.tile(0, 65536);
    const b = f.tile(1, 0);
    expect([a.i, a.j]).toEqual([0, 65536]);
    expect([b.i, b.j]).toEqual([1, 0]);
  });
});

describe('a very long wave', () => {
  it('bakes as cheaply as a long swell', () => {
    // A solitary wave in deep water repeats thousands of kilometres apart.
    let reads = 0;
    const field = new CoastField({
      depthAt: () => (reads++, 4000),
      envDepth: 4000,
      g: 9.81,
      bands: [{ period: 35_000, wavelength: 7e6, dirX: 1, dirY: 0, energy: 1 }],
      hsOpen: 1,
      wind: 0,
    });
    field.tile(0, 0);
    expect(reads).toBeLessThan(600_000);
  });
});
