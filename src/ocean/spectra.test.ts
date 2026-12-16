import { describe, expect, it } from 'vitest';
import { simpson } from '../core/mathUtil';
import {
  capWindSeaHeight,
  HS_MAX,
  makeSpectrum,
  swellTaper,
  windSeaParameters,
  zerothMoment,
} from './spectra';
import { cos2s, donelanBanner, donelanBannerBeta } from './spreading';

const g = 9.80665;

describe('frequency spectra', () => {
  it('normalises JONSWAP so that 4√m₀ equals the requested H_s', () => {
    for (const [hs, tp, gamma] of [
      [2, 8, 3.3],
      [8, 13, 2],
      [0.5, 3, 7],
    ] as const) {
      const s = makeSpectrum({ shape: 'jonswap', hs, tp, gamma, gravity: g });
      expect(4 * Math.sqrt(zerothMoment(s.density, s.omegaPeak))).toBeCloseTo(hs, 6);
    }
  });

  it('peaks at T_p', () => {
    const s = makeSpectrum({ shape: 'jonswap', hs: 3, tp: 10, gamma: 3.3, gravity: g });
    let best = { w: 0, v: -1 };
    for (let w = 0.3; w < 1.5; w += 0.0005) {
      const v = s.density(w);
      if (v > best.v) best = { w, v };
    }
    expect(best.w).toBeCloseTo((2 * Math.PI) / 10, 3);
  });

  it('honours H_s after the TMA depth factor', () => {
    const s = makeSpectrum({
      shape: 'jonswap',
      hs: 2,
      tp: 10,
      gamma: 3.3,
      gravity: g,
      tmaDepth: 8,
    });
    expect(4 * Math.sqrt(zerothMoment(s.density, s.omegaPeak))).toBeCloseTo(2, 6);
  });

  it('reproduces the fully developed Pierson–Moskowitz limit H_s ≈ 0.209 U²/g', () => {
    const p = windSeaParameters(15, 5e6, g);
    expect(p.fullyDeveloped).toBe(true);
    expect(p.hs / ((0.2094 * 15 * 15) / g)).toBeCloseTo(1, 2);
  });

  it('is fetch-limited for short fetches and grows with fetch', () => {
    const a = windSeaParameters(15, 20e3, g);
    const b = windSeaParameters(15, 80e3, g);
    expect(a.fullyDeveloped).toBe(false);
    expect(b.hs).toBeGreaterThan(a.hs);
    expect(b.tp).toBeGreaterThan(a.tp);
  });
});

describe('directional spreading', () => {
  it('cos-2s integrates to 1', () => {
    for (const s of [1, 5, 20, 75]) {
      expect(simpson((t) => cos2s(t, s), -Math.PI, Math.PI, 4000)).toBeCloseTo(1, 6);
    }
  });

  it('Donelan–Banner integrates to 1', () => {
    for (const r of [0.6, 1, 1.4, 3]) {
      const beta = donelanBannerBeta(r, 1);
      expect(simpson((t) => donelanBanner(t, beta), -Math.PI, Math.PI, 4000)).toBeCloseTo(1, 6);
    }
  });
});

describe('fetch-limited wind sea', () => {
  it('never shrinks as the fetch grows (capped at the fully developed sea)', () => {
    for (const U of [5, 10, 15, 25, 40]) {
      let prev = 0;
      for (let km = 1; km <= 3000; km *= 1.05) {
        const { hs } = windSeaParameters(U, km * 1000, g);
        expect(hs).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = hs;
      }
      expect(prev).toBeCloseTo(windSeaParameters(U, 1e8, g).hs, 6);
    }
  }, 60_000);
});

describe('wind-sea growth across wind and fetch', () => {
  const winds = Array.from({ length: 890 }, (_, i) => 0.5 + 0.05 * i); // 0.5 … 44.95 m/s
  const fetchesKm = Array.from({ length: 400 }, (_, i) => 0.1 * Math.pow(5e4, i / 399)); // 0.1 … 5000 km

  const series = (xs: number[], at: (x: number) => { hs: number; tp: number }) => xs.map(at);

  // A step is a jump when the value changes by more than the growth law allows for the step taken
  // (Hs grows at most as U², Tp as U, Hs as √F and Tp as F^⅓), with 50 % slack.
  function expectSmoothRise(xs: number[], values: number[], exponent: number, label: string) {
    for (let i = 1; i < values.length; i++) {
      const prev = values[i - 1]!;
      const next = values[i]!;
      if (!(next >= prev - 1e-9))
        throw new Error(`${label} falls at sample ${i}: ${prev} → ${next}`);
      const allowed = 1.5 * exponent * Math.log(xs[i]! / xs[i - 1]!);
      if (!(Math.log(next / prev) <= allowed + 1e-9)) {
        throw new Error(`${label} jumps at sample ${i}: ${prev} → ${next}`);
      }
    }
  }

  it('never falls and never jumps as the wind rises, at any fetch', () => {
    for (const km of [10, 200, 1000, 5000]) {
      const s = series(winds, (u) => windSeaParameters(u, km * 1000, g));
      expectSmoothRise(
        winds,
        s.map((p) => p.hs),
        2,
        `Hs at ${km} km`,
      );
      expectSmoothRise(
        winds,
        s.map((p) => p.tp),
        1,
        `Tp at ${km} km`,
      );
    }
  }, 60_000);

  it('never falls and never jumps as the fetch grows, at any wind', () => {
    for (const u of [5, 12, 25, 42]) {
      const s = series(fetchesKm, (km) => windSeaParameters(u, km * 1000, g));
      expectSmoothRise(
        fetchesKm,
        s.map((p) => p.hs),
        0.5,
        `Hs at ${u} m/s`,
      );
      expectSmoothRise(
        fetchesKm,
        s.map((p) => p.tp),
        1 / 3,
        `Tp at ${u} m/s`,
      );
    }
  }, 60_000);

  it('holds the height to the observed record, about 20 m', () => {
    expect(HS_MAX).toBe(20);
    for (const u of winds) {
      for (const km of [10, 200, 5000])
        expect(windSeaParameters(u, km * 1000, g).hs).toBeLessThanOrEqual(HS_MAX);
    }
    const ocean = windSeaParameters(42, 5e6, g).hs;
    expect(ocean).toBeGreaterThan(18);
    expect(ocean).toBeLessThanOrEqual(20);
  }, 60_000);

  it('leaves the fetch-limited hurricane sea within 5 % of what it was (11.23 m)', () => {
    expect(Math.abs(windSeaParameters(42, 2e5, g).hs / 11.23 - 1)).toBeLessThan(0.05);
  });

  it('stays finite with no wind', () => {
    const p = windSeaParameters(0, 2e5, g);
    for (const v of [p.hs, p.tp, p.gamma, p.alpha, p.omegaPeak])
      expect(Number.isFinite(v)).toBe(true);
    expect(p.hs).toBeGreaterThanOrEqual(0);
  });

  it('blends γ from 3.3 at short fetch to 1 when fully developed, with no step', () => {
    expect(windSeaParameters(15, 5e3, g).gamma).toBe(3.3);
    expect(windSeaParameters(15, 5e6, g).gamma).toBe(1);
    const gammas = fetchesKm.map((km) => windSeaParameters(15, km * 1000, g).gamma);
    for (let i = 1; i < gammas.length; i++)
      expect(Math.abs(gammas[i]! - gammas[i - 1]!)).toBeLessThan(0.1);
  });

  it('caps a height smoothly, leaving small seas and the period alone', () => {
    const small = capWindSeaHeight(2, 7);
    expect(small.hs / 2).toBeGreaterThan(0.9999);
    const big = capWindSeaHeight(38, 20);
    expect(big.hs).toBeLessThan(20);
    expect(big.tp).toBe(20);
  });
});

describe('swell', () => {
  const wp = (2 * Math.PI) / 12;
  const opts = { shape: 'jonswap' as const, hs: 3, tp: 12, gamma: 3.3, gravity: g };

  it('tapers from full strength at 1.5 ωp to nothing at 2.5 ωp', () => {
    expect(swellTaper(1.5 * wp, wp)).toBe(1);
    expect(swellTaper(wp, wp)).toBe(1);
    expect(swellTaper(2.5 * wp, wp)).toBe(0);
    expect(swellTaper(4 * wp, wp)).toBe(0);
    let prev = 1;
    for (let r = 1.5; r <= 2.5; r += 0.01) {
      const v = swellTaper(r * wp, wp);
      expect(v).toBeLessThanOrEqual(prev + 1e-12);
      prev = v;
    }
  });

  it('has no short waves, and keeps its height', () => {
    const swell = makeSpectrum({ ...opts, swell: true });
    expect(swell.density(3 * wp)).toBe(0);
    const hs = 4 * Math.sqrt(zerothMoment(swell.density, swell.omegaPeak));
    expect(Math.abs(hs / 3 - 1)).toBeLessThan(0.005);
  });

  it('leaves a sea that is not a swell exactly as it was', () => {
    const plain = makeSpectrum(opts);
    const notSwell = makeSpectrum({ ...opts, swell: false });
    for (const r of [0.8, 1, 1.6, 2, 3])
      expect(notSwell.density(r * wp)).toBe(plain.density(r * wp));
    expect(plain.density(3 * wp)).toBeGreaterThan(0);
  });
});
