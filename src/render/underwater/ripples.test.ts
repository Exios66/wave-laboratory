import { describe, expect, it } from 'vitest';
import { sandRipple } from './ripples';

describe('sand ripples', () => {
  it('lines the crests up across the wind, in Three.js axes', () => {
    // Wind from the north blows toward the south: travel is −north, i.e. +z in Three.js.
    const r = sandRipple(0, 8);
    expect(Math.hypot(r.dirX, r.dirZ)).toBeCloseTo(1);
    expect(r.dirX).toBeCloseTo(0);
    expect(r.dirZ).toBeCloseTo(1);
    // Wind from the east blows toward the west: −x.
    const w = sandRipple(90, 8);
    expect(w.dirX).toBeCloseTo(-1);
    expect(w.dirZ).toBeCloseTo(0);
  });

  it('keeps the wavelength between 8 and 30 cm, longer under longer waves', () => {
    expect(sandRipple(0, undefined).wavelength).toBeCloseTo(0.12);
    expect(sandRipple(0, Number.NaN).wavelength).toBeCloseTo(0.12);
    const short = sandRipple(0, 3).wavelength;
    const long = sandRipple(0, 14).wavelength;
    expect(long).toBeGreaterThan(short);
    for (const t of [0.5, 3, 8, 14, 30]) {
      const l = sandRipple(45, t).wavelength;
      expect(l).toBeGreaterThanOrEqual(0.08);
      expect(l).toBeLessThanOrEqual(0.3);
    }
  });
});
