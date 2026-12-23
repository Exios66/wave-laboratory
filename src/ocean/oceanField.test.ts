import { describe, expect, it } from 'vitest';
import { env, jonswap, regular } from '../test/fixtures';
import { buildCascadeSpectrum, cascadeSpecs, CASCADE_SIZES } from './cascades';
import { pressureAttenuation, stokesSecondAmplitude, wavenumberOf } from './dispersion';
import { OceanField } from './oceanField';
import { resolveSea } from './systems';
import { CoastField, coastFieldFor } from './coast/coastField';
import { islandsNear } from '../world/islandLayout';

describe('cascades', () => {
  it('cover disjoint, contiguous wavenumber bands', () => {
    const specs = cascadeSpecs();
    expect(specs[0]!.kLow).toBe(0);
    for (let i = 1; i < specs.length; i++) expect(specs[i]!.kLow).toBe(specs[i - 1]!.kHigh);
    expect(specs.at(-1)!.kHigh).toBe(Infinity);
    expect(specs.filter((s) => s.physics)).toHaveLength(CASCADE_SIZES.length - 1);
  });

  it('produce identical h₀ at shared wavenumbers for any grid resolution', () => {
    const e = env();
    const sea = resolveSea([jonswap(3, 9)], e);
    const spec = cascadeSpecs()[1]!;
    const a = buildCascadeSpectrum(spec, 128, sea.spectral, sea.dispersion);
    const b = buildCascadeSpectrum(spec, 256, sea.spectral, sea.dispersion);
    for (const [mx, my] of [
      [3, 5],
      [-7, 2],
      [10, -12],
    ] as const) {
      const ia = ((my + 128) % 128) * 128 + ((mx + 128) % 128);
      const ib = ((my + 256) % 256) * 256 + ((mx + 256) % 256);
      expect(a.h0[2 * ia]).toBe(b.h0[2 * ib]);
      expect(a.h0[2 * ia + 1]).toBe(b.h0[2 * ib + 1]);
    }
    expect(a.variance).toBeCloseTo(b.variance, 12);
  });

  it('represent the requested H_s across all cascades (expected variance, V2)', () => {
    const e = env();
    for (const [hs, tp] of [
      [1, 5],
      [4, 10],
      [10, 15],
    ] as const) {
      const sea = resolveSea([jonswap(hs, tp)], e);
      let v = 0;
      for (const spec of cascadeSpecs()) {
        v += buildCascadeSpectrum(spec, 256, sea.spectral, sea.dispersion).variance;
      }
      expect((4 * Math.sqrt(v)) / hs).toBeGreaterThan(0.97);
      expect((4 * Math.sqrt(v)) / hs).toBeLessThan(1.03);
    }
  });
});

describe('OceanField', () => {
  it('is flat and hydrostatic with no waves', () => {
    const f = new OceanField([], env());
    expect(f.surface(10, -20, 3).eta).toBe(0);
    const p = f.fluid(0, 0, -5, 3);
    expect(p.pressure).toBeCloseTo(1025 * 9.80665 * 5, 6);
    expect(f.fluid(0, 0, 0.1, 3).pressure).toBe(0);
  });

  it('reproduces an analytic Airy wave (no choppiness)', () => {
    const e = env({ depth: 30, choppiness: 0 });
    const f = new OceanField([regular(2, 8, 270)], e); // from west → travels toward +x
    const omega = (2 * Math.PI) / 8;
    const k = wavenumberOf(omega, {
      gravity: e.gravity,
      depth: 30,
      tensionOverDensity: 0.074 / 1025,
    });
    for (const [x, t] of [
      [0, 0],
      [13, 2.2],
      [-40, 7.9],
    ] as const) {
      const theta = k * x - omega * t;
      expect(f.surface(x, 5, t).eta).toBeCloseTo(Math.cos(theta), 9);
      const z = -6;
      const p = f.fluid(x, 5, z, t);
      // Linear theory below the trough: p = ρg(−z + a cos θ · cosh k(z+h)/cosh kh)
      const eta = Math.cos(theta);
      const zeta = ((z - eta) * 30) / (30 + eta);
      const expected = 1025 * e.gravity * (-z + Math.cos(theta) * pressureAttenuation(k, zeta, 30));
      expect(p.pressure / expected).toBeCloseTo(1, 9);
    }
  });

  it('places choppy particles consistently (x0 + D(x0) = x)', () => {
    const e = env({ depth: 4000, choppiness: 1 });
    const f = new OceanField([regular(4, 10, 270)], e);
    // The world point that the crest particle (label 0) moves to is the crest itself.
    const t = 0;
    const kExact = wavenumberOf((2 * Math.PI) / 10, {
      gravity: e.gravity,
      depth: e.depth,
      tensionOverDensity: e.surfaceTension / e.waterDensity,
    });
    const crest = 2 + stokesSecondAmplitude(2, kExact, e.depth);
    expect(f.surface(0, 0, t).eta).toBeCloseTo(crest, 4);
    expect(f.surface(Math.PI / kExact, 0, t).eta).toBeGreaterThan(-2);
    // Trochoid (Gerstner) profile: sharp crests, flat troughs, and an Eulerian mean level of
    // exactly −k a²/2 — a classic analytic check of the choppy inversion.
    let sum = 0;
    const k = ((2 * Math.PI) / 10) ** 2 / e.gravity;
    const L = (2 * Math.PI) / k;
    for (let i = 0; i < 400; i++) sum += f.surface((i / 400) * L, 0, t).eta;
    expect(sum / 400).toBeCloseTo((-k * 2 * 2) / 2, 4);
  });

  it('has an Eulerian mean level of −λ k a²/2, with or without the Stokes harmonic', () => {
    // A pure Gerstner wave (Stokes harmonic off, as long-swell components are) and the same wave
    // at half choppiness. Sampled on a uniform grid of world points over one wavelength.
    const meanLevel = (lambda: number, stokes: boolean): { mean: number; expected: number } => {
      const e = env({ depth: 4000, choppiness: lambda });
      const f = new OceanField([regular(4, 10, 270)], e);
      const sea = (f as unknown as { sea: { regular: { stokes: boolean; k: number }[] } }).sea;
      const wave = sea.regular[0];
      if (!wave) throw new Error('expected one regular wave');
      wave.stokes = stokes;
      const k = wave.k;
      const L = (2 * Math.PI) / k;
      let sum = 0;
      for (let i = 0; i < 400; i++) sum += f.surface((i / 400) * L, 0, 0).eta;
      return { mean: sum / 400, expected: (-lambda * k * 2 * 2) / 2 };
    };
    for (const [lambda, stokes] of [
      [1, false],
      [1, true],
      [0.5, false],
      [0.5, true],
    ] as const) {
      const { mean, expected } = meanLevel(lambda, stokes);
      expect(mean).toBeCloseTo(expected, 4);
    }
  });

  it('matches direct spectral summation (interpolation accuracy < 1.5 % of H_s)', () => {
    const e = env({ depth: 4000, choppiness: 0 });
    const f = new OceanField([jonswap(3, 9)], e);
    const t = 4.25;
    let maxErr = 0;
    for (let s = 0; s < 40; s++) {
      const x = 37.3 * s - 400;
      const y = 11.9 * s * s - 300;
      let direct = 0;
      for (const c of f.cascades) {
        const n = c.n;
        const dk = (2 * Math.PI) / c.spec.size;
        for (let iy = 0; iy < n; iy++) {
          for (let ix = 0; ix < n; ix++) {
            const cell = iy * n + ix;
            const ar = c.h0[2 * cell]!;
            const ai = c.h0[2 * cell + 1]!;
            if (ar === 0 && ai === 0) continue;
            const kx = (ix < n / 2 ? ix : ix - n) * dk;
            const ky = (iy < n / 2 ? iy : iy - n) * dk;
            const ph = kx * x + ky * y - c.omega[cell]! * t;
            direct += 2 * (ar * Math.cos(ph) - ai * Math.sin(ph));
          }
        }
      }
      maxErr = Math.max(maxErr, Math.abs(f.surface(x, y, t).eta - direct));
    }
    expect(maxErr).toBeLessThan(0.015 * 3);
  });

  it('has zero gauge pressure on the free surface', () => {
    const e = env({ depth: 50, choppiness: 1 });
    const f = new OceanField([jonswap(3, 9)], e);
    for (const [x, y] of [
      [3, 4],
      [100, -50],
    ] as const) {
      const eta = f.surface(x, y, 2).eta;
      expect(Math.abs(f.fluid(x, y, eta - 1e-9, 2).pressure)).toBeLessThan(1e-3);
    }
  });
});

describe('OceanField.column', () => {
  it('agrees with point queries', async () => {
    const { createColumnSample } = await import('./oceanField');
    const e = env({ depth: 40, choppiness: 1 });
    const f = new OceanField([jonswap(2.5, 8), regular(1, 6, 200)], e);
    const zetas = [0, -1, -3, -8, -20];
    const col = f.column(12, -7, 3.3, zetas, createColumnSample(zetas.length));
    for (let j = 0; j < zetas.length; j++) {
      // Choose z so that the stretched depth equals zetas[j].
      const z = col.eta + (zetas[j]! * (40 + col.eta)) / 40;
      const p = f.fluid(12, -7, z - 1e-12, 3.3);
      const expected = 1025 * e.gravity * (-z + col.head[j]!);
      if (zetas[j] === 0) continue;
      expect(p.pressure / expected).toBeCloseTo(1, 6);
      expect(p.u).toBeCloseTo(col.u[j]!, 9);
      expect(p.w).toBeCloseTo(col.w[j]!, 9);
    }
  });
});

describe('the sea near a coast', () => {
  const gale = () => [jonswap(5.55, 9.7, { directionDeg: 225 })];
  const e = env({ windSpeed: 20 });
  const points = Array.from({ length: 20 }, (_, i) => [37 * i - 300, 53 * ((i * 7) % 20) - 400]);

  it('is bit-equal to the open sea where the coast changes nothing', () => {
    const open = new OceanField(gale(), e);
    const same = new OceanField(gale(), e);
    const { bands, hsOpen } = same.openSeaBands();
    same.setCoast(
      new CoastField({
        depthAt: () => e.depth,
        envDepth: e.depth,
        g: e.gravity,
        bands,
        hsOpen,
        wind: 20,
      }),
    );
    const zetas = [-0.5, -3, -9];
    for (const t of [0, 3.3, 7.05]) {
      for (const [x, y] of points) {
        expect(same.surface(x!, y!, t)).toEqual(open.surface(x!, y!, t));
        expect(same.fluid(x!, y!, -2, t)).toEqual(open.fluid(x!, y!, -2, t));
        const col = () => ({
          eta: 0,
          slopeX: 0,
          slopeY: 0,
          etaT: 0,
          head: new Float64Array(3),
          u: new Float64Array(3),
          v: new Float64Array(3),
          w: new Float64Array(3),
        });
        expect(same.column(x!, y!, t, zetas, col())).toEqual(open.column(x!, y!, t, zetas, col()));
      }
    }
  });

  it('is calmer in the home reef’s lagoon than in the open sea', () => {
    const f = new OceanField(gale(), e, { snapshotInterval: 1 });
    const { bands, hsOpen } = f.openSeaBands();
    f.setCoast(coastFieldFor({ kind: 'homeReef', version: 1 }, e, bands, hsOpen, 7));
    let lagoon = 0;
    let open = 0;
    for (let t = 0; t < 300; t += 1) {
      lagoon += f.surface(0, 0, t).eta ** 2;
      open += f.surface(3000, 3000, t).eta ** 2;
    }
    expect(lagoon).toBeLessThan(0.8 * open);
    expect(f.seabedDepth(0, 0)).toBeGreaterThanOrEqual(21);
    expect(f.seabedDepth(3000, 3000)).toBe(e.depth);
  }, 20_000);

  it('caps a sheltered regular wave’s second harmonic at its own sheltered height', () => {
    // A steep swell on a shallow shelf, where the a/4 cap holds, then halved by the coast: the
    // second harmonic is that of the halved wave (as on the GPU), not the capped one scaled by f².
    class HalfCoast extends CoastField {
      override factorsAt(_x: number, _y: number, out: Float64Array): void {
        out.fill(0.5);
      }
    }
    const shelf = env({ depth: 5 });
    const coastal = new OceanField([regular(2, 10)], shelf);
    const { bands, hsOpen } = coastal.openSeaBands();
    coastal.setCoast(
      new HalfCoast({ depthAt: () => 5, envDepth: 5, g: shelf.gravity, bands, hsOpen, wind: 5 }),
    );
    const halved = new OceanField([regular(1, 10)], shelf);
    for (const t of [0, 1.7, 4.2, 6.9]) {
      for (const [x, y] of points.slice(0, 6)) {
        expect(coastal.surface(x!, y!, t).eta).toBeCloseTo(halved.surface(x!, y!, t).eta, 9);
      }
    }
  });

  it('describes a sea of only a focused group by the group’s own waves', () => {
    // Nothing else to shelter: the coast must still be baked for the group's period and heading.
    const f = new OceanField(
      [
        {
          id: 'g',
          name: 'Group',
          kind: 'focused',
          enabled: true,
          directionDeg: 225,
          crestHeight: 4,
          tp: 12,
          focusX: 0,
          focusY: 0,
          focusTime: 60,
          seed: 1,
        },
      ],
      env({ windSpeed: 0 }),
    );
    const { bands, hsOpen } = f.openSeaBands();
    const main = bands.reduce((a, b) => (b.energy > a.energy ? b : a));
    expect(main.energy).toBeGreaterThan(0.5);
    expect(main.period).toBeGreaterThan(8);
    expect(main.period).toBeLessThan(14);
    expect(main.dirX * Math.SQRT1_2 + main.dirY * Math.SQRT1_2).toBeGreaterThan(0.95);
    expect(hsOpen).toBeGreaterThan(0);
  });

  it('is flat on an island', () => {
    const f = new OceanField(gale(), e);
    const { bands, hsOpen } = f.openSeaBands();
    f.setCoast(coastFieldFor({ kind: 'islands', version: 1 }, e, bands, hsOpen, 7));
    const first = islandsNear(0, 0, 6000)[0]!;
    for (const t of [0, 2.5, 9]) expect(f.surface(first.x, first.y, t).eta).toBe(0);
    expect(f.seabedDepth(first.x, first.y)).toBe(0);
  });
});
