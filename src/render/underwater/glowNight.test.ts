import { describe, expect, it } from 'vitest';
import { easeGlow, glowNightChance, glowNightTarget, isGlowNight, nightNumber } from './glowNight';

/** A plain daylight curve for the tests: full by day, 0 at night, with an hour of twilight. */
const daylightAt = (h: number) => {
  const hh = ((h % 24) + 24) % 24;
  return Math.min(1, Math.max(0, (Math.sin(((hh - 6) / 12) * Math.PI) + 0.1) * 2.5));
};

/** The first glow night of a seed (for continuity tests). */
function firstGlowNight(seed: number): number {
  for (let n = 0; n < 200; n++) if (isGlowNight(n, seed, glowNightChance(false, null))) return n;
  throw new Error('no glow night');
}

describe('glow nights', () => {
  it('runs nights from noon to noon', () => {
    expect(nightNumber(11.9)).toBe(-1);
    expect(nightNumber(12)).toBe(0);
    expect(nightNumber(23)).toBe(0);
    expect(nightNumber(24 + 5)).toBe(0);
    expect(nightNumber(24 + 12)).toBe(1);
  });

  it('happens on about one clear night in six', () => {
    const chance = glowNightChance(false, null);
    let n = 0;
    for (let night = 0; night < 3000; night++) if (isGlowNight(night, 7, chance)) n++;
    expect(n / 3000).toBeGreaterThanOrEqual(0.13);
    expect(n / 3000).toBeLessThanOrEqual(0.21);
  });

  it('is likelier on a calm night after a squall', () => {
    expect(glowNightChance(true, 3)).toBe(0.5);
    expect(glowNightChance(true, 8)).toBeCloseTo(1 / 6, 12);
    expect(glowNightChance(false, 3)).toBeCloseTo(1 / 6, 12);
    expect(glowNightChance(true, null)).toBeCloseTo(1 / 6, 12);
  });

  it('is the same for a night and seed, and differs between seeds', () => {
    const c = glowNightChance(false, null);
    const a = Array.from({ length: 200 }, (_, n) => isGlowNight(n, 11, c));
    const again = Array.from({ length: 200 }, (_, n) => isGlowNight(n, 11, c));
    const other = Array.from({ length: 200 }, (_, n) => isGlowNight(n, 12, c));
    expect(again).toEqual(a);
    expect(other).not.toEqual(a);
  });

  it('never by day and never under cloud', () => {
    const seed = 3;
    const night = firstGlowNight(seed);
    const midnight = night * 24 + 24; // clock hours of that night's midnight
    const base = {
      clockHours: midnight,
      daylight: 0,
      cloud: 0,
      windSpeed: 8,
      stormHoursAgo: null,
      seed,
    };
    expect(glowNightTarget(base)).toBeCloseTo(1, 6);
    for (const daylight of [0.35, 0.6, 1]) expect(glowNightTarget({ ...base, daylight })).toBe(0);
    for (const cloud of [0.3, 0.6, 1]) expect(glowNightTarget({ ...base, cloud })).toBe(0);
  });

  it('fades through twilight', () => {
    const seed = 3;
    const night = firstGlowNight(seed);
    let prev = NaN;
    let peak = 0;
    // From the noon the night starts to the next noon, one simulated minute at a time.
    for (let m = 0; m <= 24 * 60; m++) {
      const clockHours = night * 24 + 12 + m / 60;
      const v = glowNightTarget({
        clockHours,
        daylight: daylightAt(clockHours),
        cloud: 0,
        windSpeed: 8,
        stormHoursAgo: null,
        seed,
      });
      if (!Number.isNaN(prev)) expect(Math.abs(v - prev)).toBeLessThanOrEqual(0.05);
      prev = v;
      peak = Math.max(peak, v);
    }
    expect(peak).toBeCloseTo(1, 6);
  });

  it('fades over about a minute when the cloud comes', () => {
    let v = 1;
    let t = 0;
    while (v > 0 && t < 600) {
      v = easeGlow(v, 0, 0.5);
      t += 0.5;
    }
    expect(t).toBeGreaterThanOrEqual(45);
    expect(t).toBeLessThanOrEqual(75);
    expect(Number.isFinite(easeGlow(0.4, NaN, 0.1))).toBe(true);
    expect(Number.isFinite(easeGlow(0.4, 1, NaN))).toBe(true);
    expect(Number.isFinite(easeGlow(NaN, 1, 0.1))).toBe(true);
  });
});
