import { describe, expect, it } from 'vitest';
import { env, jonswap } from '../test/fixtures';
import { buildCascadeSpectrum, cascadeSpecs, type CascadeSpectrum } from './cascades';
import { omegaOf, stokesSecondAmplitude } from './dispersion';
import { signedIndex } from './fft';
import { OceanField } from './oceanField';
import {
  choppyCoefficient,
  MAX_COMPONENTS,
  MAX_SECOND_ORDER_RATIO,
  pairCoefficient,
  SecondOrder,
} from './secondOrder';

const G = 9.80665;
const w = (k: number, h: number) => omegaOf(k, { gravity: G, depth: h, tensionOverDensity: 0 });
/** Coefficient for wavenumber vectors a and b in depth h. */
const S = (a: [number, number], b: [number, number], sign: 1 | -1, h: number) =>
  pairCoefficient(
    a[0],
    a[1],
    w(Math.hypot(...a), h),
    b[0],
    b[1],
    w(Math.hypot(...b), h),
    sign,
    G,
    h,
  );

describe('pair kernel', () => {
  it('gives the second Stokes harmonic for a wave with itself, at any depth', () => {
    for (const h of [5, 12, 40, 4000])
      for (const k of [0.05, 0.12]) {
        const a = 0.01;
        expect(0.5 * S([k, 0], [k, 0], 1, h) * a * a).toBeCloseTo(
          Math.min(((k * a * a) / 4) * ((3 - Math.tanh(k * h) ** 2) / Math.tanh(k * h) ** 3)),
          10,
        );
      }
    expect(0.5 * S([0.1, 0], [0.1, 0], 1, 4000)).toBeCloseTo(
      stokesSecondAmplitude(1, 0.1, 4000),
      10,
    );
  });

  it('gives (k₁+k₂)/2 and −|k₁−k₂|/2 for following waves in deep water', () => {
    expect(S([0.1, 0], [0.04, 0], 1, 1e5)).toBeCloseTo(0.07, 8);
    expect(S([0.1, 0], [0.04, 0], -1, 1e5)).toBeCloseTo(-0.03, 8);
  });

  it('does not care which wave comes first', () => {
    const a: [number, number] = [0.08, 0.02];
    const b: [number, number] = [-0.03, 0.05];
    for (const s of [1, -1] as const)
      for (const h of [15, 4000]) expect(S(a, b, s, h)).toBeCloseTo(S(b, a, s, h), 12);
  });

  it('sets the level down under groups, by the radiation stress result in shallow water', () => {
    // Longuet-Higgins & Stewart (1964): ζ = −(Sxx/ρ)/(gh − cg²), Sxx = E(2n − ½), n = cg/c.
    const h = 10;
    const k = 0.1;
    const d = 1e-4;
    const cg = (w(k + d, h) - w(k - d, h)) / (2 * d);
    const n = cg / (w(k, h) / k);
    // Two equal waves of amplitude a: the envelope's a² swings by 2a² each way, E = ½ρg|A|².
    const expected = (-G * (2 * n - 0.5)) / (G * h - cg * cg);
    expect(S([k + d, 0], [k - d, 0], -1, h) / expected).toBeCloseTo(1, 3);
  });

  it('knows what choppiness carries: the whole sum wave of following waves in deep water', () => {
    expect(choppyCoefficient(0.1, 0, 0.04, 0, 1e5, 1)).toBeCloseTo(
      S([0.1, 0], [0.04, 0], 1, 1e5),
      8,
    );
  });
});

/** A cascade holding just the given waves: [mx, my, re, im]. */
function sparse(list: [number, number, number, number][], n = 64, depth = 30): CascadeSpectrum {
  const spec = cascadeSpecs()[0]!;
  const h0 = new Float64Array(2 * n * n);
  const omega = new Float64Array(n * n);
  let variance = 0;
  for (const [mx, my, re, im] of list) {
    const c = ((my + n) % n) * n + ((mx + n) % n);
    h0[2 * c] = re;
    h0[2 * c + 1] = im;
    omega[c] = w((Math.hypot(mx, my) * 2 * Math.PI) / spec.size, depth);
    variance += 2 * (re * re + im * im);
  }
  return { spec, n, h0, omega, variance, kMean: 0.05 };
}

describe('SecondOrder', () => {
  it('sums the pairs of a small sea exactly', () => {
    const waves: [number, number, number, number][] = [
      [7, 1, 0.3, 0.1],
      [9, -3, -0.2, 0.25],
      [5, 4, 0.15, -0.2],
    ];
    const depth = 30;
    const c = sparse(waves, 64, depth);
    const so = SecondOrder.of([c], G, depth, 0)!;
    const dk = (2 * Math.PI) / c.spec.size;
    const [x, y, t] = [123.4, -56.7, 8.9];
    so.evaluate(t);
    let eta = 0;
    let etaT = 0;
    for (let i = 0; i < 64 * 64; i++) {
      const th = dk * (signedIndex(i % 64, 64) * x + signedIndex(Math.floor(i / 64), 64) * y);
      eta += so.h[2 * i]! * Math.cos(th) - so.h[2 * i + 1]! * Math.sin(th);
      etaT += so.ht[2 * i]! * Math.cos(th) - so.ht[2 * i + 1]! * Math.sin(th);
    }
    const direct = (time: number) => {
      let sum = 0;
      waves.forEach(([mi, ni, ri, ii], i) =>
        waves.forEach(([mj, nj, rj, ij], j) => {
          if (j < i) return;
          const a: [number, number] = [mi * dk, ni * dk];
          const b: [number, number] = [mj * dk, nj * dk];
          const ta = a[0] * x + a[1] * y - w(Math.hypot(...a), depth) * time + Math.atan2(ii, ri);
          const tb = b[0] * x + b[1] * y - w(Math.hypot(...b), depth) * time + Math.atan2(ij, rj);
          const amp = 4 * Math.hypot(ri, ii) * Math.hypot(rj, ij) * (i === j ? 0.5 : 1);
          sum += amp * S(a, b, 1, depth) * Math.cos(ta + tb);
          if (i !== j) sum += amp * S(a, b, -1, depth) * Math.cos(ta - tb);
        }),
      );
      return sum;
    };
    expect(so.limit).toBe(1);
    expect(eta).toBeCloseTo(direct(t), 9);
    expect(etaT).toBeCloseTo((direct(t + 1e-4) - direct(t - 1e-4)) / 2e-4, 6);
  });

  it('holds itself down where the expansion breaks, and says by how much', () => {
    const shallow = SecondOrder.of([sparse([[7, 0, 0.8, 0]], 64, 4)], G, 4, 1)!;
    expect(shallow.ratio).toBeGreaterThan(MAX_SECOND_ORDER_RATIO);
    expect(shallow.limit).toBeCloseTo(MAX_SECOND_ORDER_RATIO / shallow.ratio, 12);
    expect(SecondOrder.of([], G, 4000, 1)).toBeNull();
  });

  it('works on the cascade that holds the sea and keeps most of its energy', () => {
    for (const [tp, base, share] of [
      [12, 0, 0.9],
      [8, 0, 0.75],
      [3.5, 1, 0.6],
    ] as const) {
      const f = new OceanField([jonswap(1, tp)], env({ secondOrder: true }));
      expect(f.secondOrder!.base).toBe(base);
      expect(f.secondOrder!.components).toBeLessThanOrEqual(MAX_COMPONENTS);
      expect(f.secondOrder!.share).toBeGreaterThan(share);
    }
  });
});

describe('OceanField with the second order', () => {
  const at = (f: OceanField, t = 5) => {
    f.prepare(t);
    return f;
  };

  it('is the same field as before when it is off', () => {
    const a = at(new OceanField([jonswap(3, 9)], env()));
    const b = at(new OceanField([jonswap(3, 9)], env({ secondOrder: false })));
    expect(a.secondOrder).toBeNull();
    expect(a.boundSnapshots()).toEqual([]);
    expect(b.surface(10, 20, 5)).toEqual(a.surface(10, 20, 5));
  });

  it('gives the same sea from a choppy and from a flat start, to third order', () => {
    // The sum of (choppiness + what it lacks) must not depend on the choppiness.
    // A swell: its waves are all among those summed.
    const wave = { swell: true, spreading: { model: 'cos2s', s: 40 } } as const;
    const rms = (scale: number, second: boolean) => {
      const fields = [0, 1].map((choppiness) =>
        at(
          new OceanField(
            [jonswap(scale, 13, wave)],
            env({ choppiness, ...(second ? { secondOrder: true } : {}) }),
          ),
        ),
      );
      let d = 0;
      for (let i = 0; i < 400; i++) {
        const [x, y] = [i * 37.7, i * 11.3];
        d += (fields[1]!.surface(x, y, 5).eta - fields[0]!.surface(x, y, 5).eta) ** 2;
      }
      return Math.sqrt(d / 400);
    };
    // Without it the difference is second order, with it much smaller and of higher order.
    expect(rms(0.5, true)).toBeLessThan(0.35 * rms(0.5, false));
  });

  it('keeps slope, rate of change and the surface pressure consistent with the elevation', () => {
    const f = at(new OceanField([jonswap(4, 10)], env({ secondOrder: true, choppiness: 0 })));
    const d = 0.01;
    const s = f.surface(30, -40, 5);
    expect(s.slopeX).toBeCloseTo((f.surface(30 + d, -40, 5).eta - f.surface(30 - d, -40, 5).eta) / (2 * d), 3); // prettier-ignore
    expect(s.slopeY).toBeCloseTo((f.surface(30, -40 + d, 5).eta - f.surface(30, -40 - d, 5).eta) / (2 * d), 3); // prettier-ignore
    expect(s.etaT).toBeCloseTo(
      (f.surface(30, -40, 5.05).eta - f.surface(30, -40, 5).eta) / 0.05,
      1,
    );
    expect(f.fluid(30, -40, s.eta - 1e-6, 5).pressure).toBeLessThan(1);
  });

  it('hands the view the spectra round the current time', () => {
    const f = at(new OceanField([jonswap(3, 9)], env({ secondOrder: true })), 5.02);
    const [a, b] = f.boundSnapshots();
    expect(a!.t).toBeCloseTo(5, 9);
    expect(b!.t).toBeCloseTo(5.05, 9);
    expect(a!.cascade).toBe(0);
    expect(a!.h).toHaveLength(2 * a!.n * a!.n);
    f.secondOrder!.evaluate(5);
    expect(a!.h[2 * 14]).toBeCloseTo(f.secondOrder!.h[2 * 14]!, 6);
  });

  it('matches a cascade built on its own', () => {
    const f = new OceanField([jonswap(2, 10)], env({ secondOrder: true }));
    const c = buildCascadeSpectrum(
      cascadeSpecs()[0]!,
      f.secondOrder!.n,
      f.sea.spectral,
      f.sea.dispersion,
    );
    expect(f.cascades[0]!.h0).toEqual(c.h0);
  });
});
