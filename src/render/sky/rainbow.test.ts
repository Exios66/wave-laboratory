import { describe, expect, it } from 'vitest';
import { RAINBOW, RAINBOW_GLSL, rainbowColor, rainbowStrength } from './rainbow';

const redness = (a: number) => {
  const [r, , b] = rainbowColor(a);
  return r - b;
};
const peak = (lo: number, hi: number) => {
  let m = 0;
  for (let a = lo; a <= hi; a += 0.05) m = Math.max(m, Math.max(...rainbowColor(a)));
  return m;
};

describe('rainbow colour', () => {
  it('puts red outermost on the primary bow', () => {
    expect(redness(42.2)).toBeGreaterThan(0.2);
    expect(redness(40.8)).toBeLessThan(-0.2);
  });

  it('reverses the colours on the secondary bow', () => {
    expect(redness(50.4)).toBeGreaterThan(0.05);
    expect(redness(53.4)).toBeLessThan(-0.05);
  });

  it("is dark inside Alexander's band and outside the bows", () => {
    for (const a of [30, 38, 44, 46, 48, 55, 70]) expect(rainbowColor(a)).toEqual([0, 0, 0]);
  });

  it('makes the secondary bow fainter than the primary', () => {
    const [p0, p1] = RAINBOW.primary;
    const [s0, s1] = RAINBOW.secondary;
    expect(peak(s0, s1)).toBeLessThan(0.5 * peak(p0, p1));
    expect(peak(p0, p1)).toBeGreaterThan(0.5);
  });

  it('writes the same bands into the shader', () => {
    expect(RAINBOW_GLSL).toContain('vec3 rainbowColor(float angleDeg)');
    for (const v of [...RAINBOW.primary, ...RAINBOW.secondary]) {
      expect(RAINBOW_GLSL).toContain(v.toFixed(2));
    }
  });
});

describe('rainbow strength', () => {
  it('needs the sun up, below 42° and not hidden by cloud', () => {
    expect(rainbowStrength(-2, 0)).toBe(0);
    expect(rainbowStrength(45, 0)).toBe(0);
    expect(rainbowStrength(20, 0.9)).toBe(0);
    expect(rainbowStrength(20, 0.2)).toBeGreaterThan(0.5);
  });

  it('fades rather than pops as the sun moves', () => {
    for (let e = -3; e < 45; e += 0.5) {
      expect(Math.abs(rainbowStrength(e + 0.5, 0.3) - rainbowStrength(e, 0.3))).toBeLessThan(0.1);
    }
    for (let c = 0; c < 1; c += 0.01) {
      expect(Math.abs(rainbowStrength(20, c + 0.01) - rainbowStrength(20, c))).toBeLessThan(0.1);
    }
  });
});
