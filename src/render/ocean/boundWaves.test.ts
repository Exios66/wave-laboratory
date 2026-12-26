import { describe, expect, it } from 'vitest';
import type { BoundSnapshot } from '../../ocean/oceanField';
import { BoundWaves } from './boundWaves';

const snap = (t: number, v: number, cascade = 0): BoundSnapshot => ({
  t,
  cascade,
  n: 2,
  h: new Float32Array(8).fill(v),
});
const value = (b: BoundWaves, t: number, cascade = 0) => {
  const m = b.interpolated(cascade, t);
  return m && m.a[0]! + (m.b[0]! - m.a[0]!) * m.w;
};

describe('BoundWaves', () => {
  it('interpolates between the snapshots round the drawn time and holds the ends', () => {
    const b = new BoundWaves();
    expect(value(b, 0)).toBeNull();
    b.add([snap(0, 1), snap(0.05, 3)]);
    b.add([snap(0.1, 7)]);
    expect(value(b, 0.025)).toBeCloseTo(2);
    expect(value(b, 0.075)).toBeCloseTo(5);
    expect(value(b, 9)).toBe(7);
    expect(value(b, -1)).toBe(1);
    expect(value(b, 0.05, 1)).toBeNull();
  });

  it('forgets the old run when time goes back, and keeps a bounded list', () => {
    const b = new BoundWaves();
    for (let i = 0; i < 40; i++) b.add([snap(i * 0.05, i)]);
    expect(value(b, 0)).toBe(24);
    b.add([snap(0, 100), snap(0.05, 100)]);
    expect(value(b, 2)).toBe(100);
    b.clear();
    expect(value(b, 0)).toBeNull();
  });

  it('adds its waves to a finer or coarser grid at the same wavenumbers', () => {
    const n = 8;
    const h = new Float32Array(2 * n * n);
    h[2 * (7 * n + 3)] = 5; // mx 3, my −1
    h[2 * (1 * n + 1) + 1] = 2; // mx 1, my 1
    const b = new BoundWaves();
    b.add([{ t: 0, cascade: 1, n, h }]);
    const fine = new Float64Array(2 * 16 * 16);
    b.addTo(fine, 16, 1, 0);
    expect(fine[2 * (15 * 16 + 3)]).toBe(5);
    expect(fine[2 * (1 * 16 + 1) + 1]).toBe(2);
    const coarse = new Float64Array(2 * 4 * 4);
    b.addTo(coarse, 4, 1, 0);
    expect(coarse[2 * (1 * 4 + 1) + 1]).toBe(2);
    expect(coarse.reduce((s, v) => s + v, 0)).toBe(2); // mx 3 does not fit
    b.addTo(coarse, 4, 0, 0);
    expect(coarse.reduce((s, v) => s + v, 0)).toBe(2);
  });

  it('uploads the spectrum at the drawn time', () => {
    const b = new BoundWaves();
    b.add([snap(0, 1), snap(1, 2)]);
    const got = b.at(0, 0.5)!;
    expect(got.n).toBe(2);
    expect((got.texture.image as { data: Float32Array }).data[3]).toBeCloseTo(1.5);
    b.dispose();
  });
});
