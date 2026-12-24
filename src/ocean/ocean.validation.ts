/**
 * Statistical validation of the synthesised sea (docs/PLAN.md §8, V2–V3). These run longer
 * records than unit tests and are executed with `pnpm validate`.
 */
import { describe, expect, it } from 'vitest';
import { spectralParameters, welchPsd, zeroCrossingStatistics } from '../instruments/analysis';
import { env, jonswap } from '../test/fixtures';
import { OceanField } from './oceanField';
import { HS_MAX, windSeaParameters } from './spectra';
import type { CoastBand } from './coast/bands';
import { CoastField, coastFieldFor } from './coast/coastField';
import { shoalingCoefficient } from './coast/coastPhysics';

const FS = 4; // Hz
const DURATION = 1536; // s

function record(f: OceanField, x: number, y: number): Float64Array {
  const n = DURATION * FS;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = f.surface(x, y, i / FS).eta;
  return out;
}

describe('V2 — spectrum reproduction at a virtual wave gauge', () => {
  for (const [hs, tp] of [
    [2, 8],
    [6, 12],
  ] as const) {
    it(`JONSWAP Hs=${hs} m, Tp=${tp} s`, () => {
      const f = new OceanField([jonswap(hs, tp)], env({ choppiness: 0 }), {
        physicsGrid: 64,
        snapshotInterval: 1 / FS,
      });
      const eta = record(f, 17, -23);
      const sp = spectralParameters(welchPsd(eta, FS, 1024));
      // Sampling variability of Hm0 from a ~25 min record is a few percent.
      expect(sp.hm0 / hs).toBeGreaterThan(0.9);
      expect(sp.hm0 / hs).toBeLessThan(1.1);
      expect(Math.abs(sp.tp - tp) / tp).toBeLessThan(0.12);
    });
  }
});

describe('V3 — wave statistics', () => {
  it('linear sea: Gaussian elevations and H1/3 ≈ Hm0', () => {
    const hs = 3;
    const f = new OceanField([jonswap(hs, 9)], env({ choppiness: 0 }), {
      physicsGrid: 64,
      snapshotInterval: 1 / FS,
    });
    const eta = record(f, -40, 75);
    const zc = zeroCrossingStatistics(eta, FS);
    const hm0 = 4 * zc.std;
    expect(zc.h13 / hm0).toBeGreaterThan(0.85);
    expect(zc.h13 / hm0).toBeLessThan(1.05);
    let m3 = 0;
    let m4 = 0;
    for (const v of eta) {
      m3 += (v / zc.std) ** 3;
      m4 += (v / zc.std) ** 4;
    }
    // A 25-min record holds ~N = 750 independent samples (≈ 2 s decorrelation), so the sampling
    // standard errors are √(6/N) ≈ 0.09 for skewness and √(24/N) ≈ 0.18 for kurtosis.
    // Tolerances are three standard errors.
    expect(Math.abs(m3 / eta.length)).toBeLessThan(0.27);
    expect(Math.abs(m4 / eta.length - 3)).toBeLessThan(0.54);
  });

  it('choppy (Lagrangian) sea: positive skewness — sharper crests than troughs', () => {
    const f = new OceanField([jonswap(6, 9)], env({ choppiness: 1 }), {
      physicsGrid: 64,
      snapshotInterval: 1,
    });
    f.prepare(0);
    const samples: number[] = [];
    for (let i = 0; i < 120; i++)
      for (let j = 0; j < 120; j++) samples.push(f.surface(i * 4.1, j * 3.7, 0).eta);
    const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
    const sd = Math.sqrt(samples.reduce((s, v) => s + (v - mean) ** 2, 0) / samples.length);
    const skew = samples.reduce((s, v) => s + ((v - mean) / sd) ** 3, 0) / samples.length;
    expect(skew).toBeGreaterThan(0.05);
    expect(mean).toBeLessThan(0); // Eulerian mean level drops (cf. −k a²/2 for a trochoid)
  });
});

describe('V3b — second-order crests', () => {
  /** Skewness of the elevation over the whole patch at a few instants. */
  function skewness(choppiness: number, secondOrder: boolean): number {
    const f = new OceanField(
      [jonswap(6, 11, { swell: true, spreading: { model: 'none', s: 10 } })],
      env({ choppiness, secondOrder }),
    );
    const v: number[] = [];
    for (const t of [0, 40, 80, 120, 160, 200])
      for (let i = 0; i < 2048; i++) v.push(f.surface(i * 0.5, 0, t).eta);
    const mean = v.reduce((s, x) => s + x, 0) / v.length;
    const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / v.length);
    return v.reduce((s, x) => s + ((x - mean) / sd) ** 3, 0) / v.length;
  }

  it('raises the skewness of a long-crested deep sea to the theoretical value', () => {
    // Longuet-Higgins (1963), one direction, deep water: λ₃ = 3 Σ_ij e_i e_j min(k_i, k_j) / σ³,
    // from the frequency spectrum itself.
    const f = new OceanField([jonswap(6, 11, { swell: true })], env());
    const s = f.sea.spectral[0]!.spectrum;
    const n = 400;
    const dw = 2.4 / n;
    const e = Array.from({ length: n }, (_, i) => s.density((i + 0.5) * dw) * dw);
    const k = Array.from({ length: n }, (_, i) => ((i + 0.5) * dw) ** 2 / 9.80665);
    const m0 = e.reduce((a, b) => a + b, 0);
    let sum = 0;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) sum += e[i]! * e[j]! * Math.min(k[i]!, k[j]!);
    const theory = (3 * sum) / m0 ** 1.5;
    expect(theory).toBeGreaterThan(0.1);
    // The same waves with and without it, so the chance skewness of the sample drops out.
    const linear = skewness(0, false);
    expect((skewness(0, true) - linear) / theory).toBeGreaterThan(0.8);
    expect((skewness(0, true) - linear) / theory).toBeLessThan(1.2);
    // Choppiness plus what it lacks reaches the same crests.
    expect((skewness(1, true) - linear) / theory).toBeGreaterThan(0.75);
    expect((skewness(1, true) - linear) / theory).toBeLessThan(1.25);
  });
});

describe('V4 — wind-sea growth', () => {
  it('stays under the record height and never falls as wind and fetch grow', () => {
    for (const km of [20, 200, 2000]) {
      let prev = { hs: 0, tp: 0 };
      for (let u = 1; u <= 45; u += 0.25) {
        const p = windSeaParameters(u, km * 1000, 9.81);
        expect(p.hs).toBeLessThanOrEqual(HS_MAX);
        expect(p.hs).toBeGreaterThanOrEqual(prev.hs);
        expect(p.tp).toBeGreaterThanOrEqual(prev.tp);
        prev = p;
      }
    }
  });
});

describe('V5 — a long swell drawn as analytic waves', () => {
  it('a Tp 20 s, Hs 3 m swell reads Hs within 5% at a gauge over 30 minutes', () => {
    const f = new OceanField([jonswap(3, 20, { swell: true, seed: 11 })], env({ choppiness: 0 }), {
      physicsGrid: 64,
      snapshotInterval: 1 / FS,
    });
    const n = 1800 * FS;
    let sum = 0;
    let sum2 = 0;
    for (let i = 0; i < n; i++) {
      const eta = f.surface(0, 0, i / FS).eta;
      sum += eta;
      sum2 += eta * eta;
    }
    const mean = sum / n;
    const hs = 4 * Math.sqrt(sum2 / n - mean * mean);
    expect(Math.abs(hs / 3 - 1)).toBeLessThan(0.05);
  });
});

describe('V6 — the coast against linear theory', () => {
  it('shoals a 10 s wave as √(c_g(deep) / c_g(h))', () => {
    for (const [depth, ks] of [
      [100, 0.9978],
      [30, 0.9165],
      [10, 0.9835],
      [4, 1.1626],
    ] as const) {
      expect(shoalingCoefficient(10, depth, 4000, 9.81)).toBeCloseTo(ks, 4);
    }
  });

  /** The home reef's field in a storm (Hs 8 m, Tp 13 s) for a 7 m-draft ship. */
  function storm(): { coast: CoastField; hsOpen: number; bands: CoastBand[] } {
    const e = env({ windSpeed: 24 });
    const f = new OceanField([jonswap(8, 13)], e, { physicsGrid: 64 });
    const { bands, hsOpen } = f.openSeaBands();
    return {
      coast: coastFieldFor({ kind: 'homeReef', version: 1 }, e, bands, hsOpen, 7)!,
      hsOpen,
      bands,
    };
  }

  it('keeps the sea within Hs ≤ 0.55·h over the home reef in a storm', () => {
    const { coast, hsOpen, bands } = storm();
    const total = bands.reduce((s, b) => s + b.energy, 0);
    let checked = 0;
    for (let y = -396; y <= 396; y += 8) {
      for (let x = -396; x <= 396; x += 8) {
        const h = coast.depth(x, y);
        if (!(h > 0) || h > 60) continue;
        let e = 0;
        for (let b = 0; b < bands.length; b++) e += bands[b]!.energy * coast.factor(x, y, b) ** 2;
        expect(hsOpen * Math.sqrt(e / total)).toBeLessThanOrEqual(0.55 * h * (1 + 1e-6));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('halves the peak wave one radius behind a 200 m island', () => {
    const band = (period: number, energy: number): CoastBand => ({
      period,
      wavelength: (9.81 * period * period) / (2 * Math.PI),
      dirX: 1,
      dirY: 0,
      energy,
    });
    const coast = new CoastField({
      depthAt: (x, y) => (Math.hypot(x, y) < 100 ? 0 : 4000),
      envDepth: 4000,
      g: 9.81,
      bands: [band(10, 1), band(3, 0), band(1.5, 0), band(0.7, 0)],
      hsOpen: 3,
      wind: 0,
    });
    // The downwave shore is at x = 100; one radius behind it is x = 200.
    expect(coast.factor(200, 0, 0)).toBeLessThanOrEqual(0.5);
  });

  it('leaves the open sea exactly alone 4 km from every coast', () => {
    const { coast, bands } = storm();
    for (let k = 0; k < 64; k++) {
      const a = (2 * Math.PI * k) / 64;
      const x = 5000 + 1000 * Math.cos(a);
      const y = 1000 * Math.sin(a);
      for (let b = 0; b < bands.length; b++) expect(coast.factor(x, y, b)).toBe(1);
      expect(coast.breaking(x, y)).toBe(0);
    }
  });
});
