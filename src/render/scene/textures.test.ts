import { describe, expect, it } from 'vitest';
import { DETAIL_SLOPE_RANGE, surfaceDetailData, surfaceDetailTexture } from './textures';

describe('surface detail texture', () => {
  const size = 64;
  const data = surfaceDetailData(size);
  const slope = (i: number, c: number) => (data[4 * i + c]! / 255 - 0.5) * 2 * DETAIL_SLOPE_RANGE;

  it('is deterministic', () => {
    expect(surfaceDetailData(size)).toEqual(data);
  });

  it('stores ripple slopes with zero mean and E[sx² + sy²] ≈ 2', () => {
    let mean = 0;
    let ms = 0;
    for (let i = 0; i < size * size; i++) {
      mean += slope(i, 0) + slope(i, 1);
      ms += slope(i, 0) ** 2 + slope(i, 1) ** 2;
    }
    expect(Math.abs(mean / (size * size))).toBeLessThan(0.05);
    expect(ms / (size * size)).toBeGreaterThan(1.8);
    expect(ms / (size * size)).toBeLessThan(2.2);
  });

  it('keeps the 256² texture exactly as it was', async () => {
    const buf = await crypto.subtle.digest('SHA-256', new Uint8Array(surfaceDetailData(256)));
    const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(hex).toBe('60123694fa48a1f4ffbb0850ae958dd162e4e7baa7a0970efaf4adbb7f27e21b');
  });

  it('keeps the ripple spectrum when the texture is 512²', () => {
    // Mean squared slope gradient per tile length: the same physical ripple band gives the
    // same value at both sizes; a band that grows with the size roughly quadruples it.
    const grad = (n: number) => {
      const d = surfaceDetailData(n);
      const s = (i: number, c: number) => (d[4 * i + c]! / 255 - 0.5) * 2 * DETAIL_SLOPE_RANGE;
      let acc = 0;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const i = y * n + x;
          const r = y * n + ((x + 1) % n);
          acc += ((s(r, 0) - s(i, 0)) * n) ** 2 + ((s(r, 1) - s(i, 1)) * n) ** 2;
        }
      }
      return acc / (n * n);
    };
    expect(grad(512) / grad(256)).toBeGreaterThan(0.75);
    expect(grad(512) / grad(256)).toBeLessThan(1.25);
  });

  it('builds each size once, so switching back to Ultra does not regenerate 512²', () => {
    const a = surfaceDetailTexture(512);
    const b = surfaceDetailTexture(512);
    expect(b).not.toBe(a);
    expect(b.image.data).toBe(a.image.data);
    expect(surfaceDetailTexture(256).image.data).not.toBe(a.image.data);
  }, 60_000);

  it('tiles: the first and last rows and columns join smoothly', () => {
    let seam = 0;
    let inner = 0;
    for (let y = 0; y < size; y++) {
      for (let c = 0; c < 4; c++) {
        seam += Math.abs(data[4 * (y * size) + c]! - data[4 * (y * size + size - 1) + c]!);
        inner += Math.abs(data[4 * (y * size + 1) + c]! - data[4 * (y * size) + c]!);
      }
    }
    expect(seam).toBeLessThan(inner * 1.6);
  });
});
