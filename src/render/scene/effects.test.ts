import { describe, expect, it } from 'vitest';
import { foamRingData, splashCrownData, SPRAY_CELLS, spraySheetData } from './effects';

const alphaOf = (d: Uint8Array, w: number, x: number, y: number) => d[4 * (y * w + x) + 3]!;

describe('painted water effects', () => {
  it('draws different droplet clusters and puffs, each clear of its cell border', () => {
    const { data, width, height } = spraySheetData();
    const cell = height / 2;
    expect(width).toBe(SPRAY_CELLS * cell);
    const sums = new Set<number>();
    for (let row = 0; row < 2; row++) {
      for (let c = 0; c < SPRAY_CELLS; c++) {
        let sum = 0;
        let edge = 0;
        for (let j = 0; j < cell; j++) {
          for (let i = 0; i < cell; i++) {
            const a = alphaOf(data, width, c * cell + i, row * cell + j);
            sum += a;
            if (i === 0 || j === 0 || i === cell - 1 || j === cell - 1) edge = Math.max(edge, a);
          }
        }
        expect(edge).toBeLessThan(16);
        expect(sum / (255 * cell * cell)).toBeGreaterThan(0.05);
        sums.add(sum);
      }
    }
    expect(sums.size).toBe(2 * SPRAY_CELLS);
  });

  it('draws a ring: foam at the rim, little in the middle, none at the corners', () => {
    const n = 128;
    const d = foamRingData(n);
    let rim = 0;
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * 2 * Math.PI;
      rim += alphaOf(d, n, Math.round(64 + 51 * Math.cos(a)), Math.round(64 + 51 * Math.sin(a)));
    }
    expect(rim / 64).toBeGreaterThan(90);
    expect(alphaOf(d, n, 64, 64)).toBeLessThan(40);
    expect(alphaOf(d, n, 2, 2)).toBe(0);
  });

  it('draws a crown that is solid at the water and torn at the top, and joins up', () => {
    const w = 256;
    const h = 64;
    const d = splashCrownData(w, h);
    const row = (y: number) => {
      let s = 0;
      for (let x = 0; x < w; x++) s += alphaOf(d, w, x, y);
      return s / w;
    };
    expect(row(0)).toBeGreaterThan(150);
    expect(row(h - 1)).toBeLessThan(0.45 * row(0));
    for (let y = 0; y < h; y++) {
      expect(Math.abs(alphaOf(d, w, 0, y) - alphaOf(d, w, w - 1, y))).toBeLessThan(110);
    }
  });
});
