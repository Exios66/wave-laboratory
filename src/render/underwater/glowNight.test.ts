import { describe, expect, it } from 'vitest';
import {
  countClockDays,
  GlowNightState,
  easeGlow,
  glowNightChance,
  glowNightTarget,
  isGlowNight,
  nightNumber,
} from './glowNight';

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

  describe('as shown frame by frame', () => {
    const SEED = 0x6106;
    /** A night that glows only at the calm-after-squall chance (not at the base chance). */
    function boostedNight(): number {
      for (let n = 0; n < 200; n++) {
        if (isGlowNight(n, SEED, 0.5) && !isGlowNight(n, SEED, 1 / 6)) return n;
      }
      throw new Error('no boosted night');
    }
    const input = (
      clockHours: number,
      over: Partial<Parameters<GlowNightState['step']>[0]> = {},
    ) => ({
      clockHours,
      daylight: daylightAt(clockHours),
      cloud: 0.1,
      windSpeed: 1.5,
      stormHoursAgo: null as number | null,
      seed: SEED,
      ...over,
    });

    it('follows the clock out through dawn at the default 120x clock, never glowing by day', () => {
      const night = firstGlowNight(SEED);
      const g = new GlowNightState();
      const dt = 1 / 60;
      const clockPerFrame = (120 * dt) / 3600; // 12-minute days: 120 clock seconds per second
      let h = night * 24 + 12 + 14; // 02:00
      for (let i = 0; i < 60 * 60; i++) g.step(input(h), dt); // a minute at 02:00: full glow
      expect(g.shown).toBeGreaterThan(0.99);
      for (; h < night * 24 + 12 + 24; h += clockPerFrame) {
        const shown = g.step(input(h), dt);
        // Never more than the current darkness, and none once daylight is past 0.35.
        const t = Math.min(1, daylightAt(h) / 0.35);
        expect(shown).toBeLessThanOrEqual(1 - t * t * (3 - 2 * t) + 1e-9);
        if (daylightAt(h) >= 0.35) expect(shown, `at ${h.toFixed(3)} h`).toBe(0);
      }
    });

    it('keeps the night it decided: no fade when the squall memory lapses or the wind gusts', () => {
      const night = boostedNight();
      const g = new GlowNightState();
      const t0 = night * 24 + 12 + 11; // 23:00, a squall an hour ago, calm
      for (let i = 0; i < 60 * 70; i++) g.step(input(t0, { stormHoursAgo: 1 }), 1 / 60);
      expect(g.shown).toBeGreaterThan(0.99);
      // 02:00: the squall is 7 h back, then the wind gusts past 5 m/s; the night stays lit.
      for (let i = 0; i < 60 * 70; i++) g.step(input(t0 + 3, { stormHoursAgo: 7 }), 1 / 60);
      expect(g.shown).toBeGreaterThan(0.99);
      for (let i = 0; i < 60 * 70; i++)
        g.step(input(t0 + 3, { stormHoursAgo: 7, windSpeed: 7 }), 1 / 60);
      expect(g.shown).toBeGreaterThan(0.99);
    });

    it('starts at its target on the first step, then fades', () => {
      const night = firstGlowNight(SEED);
      const g = new GlowNightState();
      expect(g.step(input(night * 24 + 12 + 14), 0)).toBeCloseTo(1, 5);
      expect(g.step(input(night * 24 + 12 + 14, { cloud: 0.6 }), 1)).toBeCloseTo(1 - 1 / 60, 5);
    });
  });
});

describe('countClockDays', () => {
  it('moves to the next day as the running clock passes midnight, and back if run back over it', () => {
    expect(countClockDays(3, 23.95, 0.02)).toBe(4);
    expect(countClockDays(3, 0.02, 23.95)).toBe(2);
  });

  it('keeps the day when the clock is set to another hour of it, however far', () => {
    expect(countClockDays(3, 6, 20)).toBe(3);
    expect(countClockDays(3, 20, 6)).toBe(3);
    expect(countClockDays(3, 12, 12.01)).toBe(3);
  });

  it('lands a jump from 06:00 to 20:00 on the night that running there reaches', () => {
    let day = 0;
    let last = 6;
    for (let h = 6; h <= 20; h += 0.05) {
      day = countClockDays(day, last, h);
      last = h;
    }
    expect(nightNumber(countClockDays(0, 6, 20) * 24 + 20)).toBe(nightNumber(day * 24 + 20));
  });

  it('starts counting from the first hour it is given', () => {
    expect(countClockDays(0, Number.NaN, 20)).toBe(0);
  });
});
