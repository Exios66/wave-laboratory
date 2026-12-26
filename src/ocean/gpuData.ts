/**
 * Packing of the spectral sea for the GPU renderer. The renderer receives exactly the h₀ and ω
 * that the CPU physics uses (same cells, same values), so what you see is what the ships feel.
 */
import type { Environment, OceanQuality, WaveSystem } from '../schema/experiment';
import { buildCascadeSpectrum, cascadeSpecs, visualGridSize } from './cascades';
import type { SeaGains, SeaMix } from './seaMix';
import { type CoastBand, regularBand } from './coast/bands';
import {
  mainWaveDirection,
  resolveSea,
  systemOf,
  type ResolvedNonlinearWave,
  type ResolvedRegularWave,
} from './systems';

/** Analytic (regular, focused, long-swell) components the renderer's shader has slots for. */
export const MAX_REGULAR = 48;
/** Nonlinear steady waves (Stokes 5, cnoidal, solitary) the shader has slots for. */
export const MAX_NONLINEAR = 4;

/**
 * The analytic waves the view draws: all of them when they fit, otherwise the `max` with the
 * largest amplitude, kept in their original order. Ships feel every component either way.
 */
export function gpuRegular(
  regular: readonly ResolvedRegularWave[],
  max: number,
): ResolvedRegularWave[] {
  if (regular.length <= max) return [...regular];
  const keep = new Set(
    regular
      .map((r, i) => ({ a: r.amplitude, i }))
      .sort((p, q) => q.a - p.a || p.i - q.i)
      .slice(0, max)
      .map((e) => e.i),
  );
  return regular.filter((_, i) => keep.has(i));
}

export interface GpuCascade {
  index: number;
  /** Patch size L [m]. */
  size: number;
  /** Grid resolution N (power of two). */
  n: number;
  /**
   * RGBA float data, N×N texels, row-major with row ↔ y and col ↔ x, natural FFT order:
   *   R = Re h₀(k), G = Im h₀(k), B = ω(|k|) [rad/s], A = 0.
   * Texel (ix, iy) holds wavenumber k = (2π/L)·(m(ix), m(iy)) with m(i) = i < N/2 ? i : i − N.
   */
  h0: Float32Array;
  /** Whether the CPU physics includes this cascade (the last one is visual-only ripples). */
  physics: boolean;
  /** Surface-elevation variance in this cascade [m²]. */
  variance: number;
  /**
   * Mean-square slope of this cascade, E[(∂η/∂x)² + (∂η/∂y)²] [-]: the time (and space) average
   * of the slopes the drawn h₀ produces, 2 Σ |k|² |h₀(k)|². The renderer turns the part of it a
   * pixel cannot resolve into surface roughness (sun glitter, blurred reflections).
   */
  slopeVariance: number;
}

export interface GpuOceanData {
  /** The same sea with other wave heights (a scheduled change under way): keep the foam. */
  ramp?: boolean;
  cascades: GpuCascade[];
  regular: ResolvedRegularWave[];
  /** Stokes 5 / cnoidal / solitary waves drawn by the nonlinear shader path. */
  nonlinear: ResolvedNonlinearWave[];
  depth: number;
  gravity: number;
  choppiness: number;
  /** Whether the frames bring second-order bound waves to add (OceanField.boundSnapshots). */
  secondOrder?: boolean;
  /** Expected significant wave height of everything represented [m]. */
  hs: number;
  /** Spectral mean period Tm01 = 2π m0 / m1 of everything represented [s]; 0 for a flat sea. */
  meanPeriod: number;
  /** Unit direction (x east, y north) the main waves run toward; null on a flat sea. */
  mainDirection: [number, number] | null;
  /**
   * Coast band of each analytic wave the view draws (`gpuRegular(regular, MAX_REGULAR)`, in that
   * order): the band whose height factor scales it. All 0 on the open sea.
   */
  regularBand: Uint8Array;
  /** The same for each nonlinear wave, in {@link nonlinear} order. */
  nonlinearBand: Uint8Array;
}

/**
 * Mean-square slope of a packed h₀ field (RGBA texels as in GpuCascade.h0). With
 * η = Σ_k ĥ(k, t) e^{ik·x} and ĥ = h₀(k) e^{−iωt} + conj(h₀(−k)) e^{iωt}, Parseval gives
 * ⟨|∇η|²⟩ = Σ_k |k|² ⟨|ĥ(k, t)|²⟩ = 2 Σ_k |k|² |h₀(k)|² once the cross terms between k and −k
 * (which oscillate at 2ω) are averaged out.
 */
export function meanSquareSlope(h0: ArrayLike<number>, n: number, size: number): number {
  const dk = (2 * Math.PI) / size;
  let sum = 0;
  for (let iy = 0; iy < n; iy++) {
    const my = iy < n / 2 ? iy : iy - n;
    for (let ix = 0; ix < n; ix++) {
      const mx = ix < n / 2 ? ix : ix - n;
      const cell = iy * n + ix;
      const re = h0[4 * cell] ?? 0;
      const im = h0[4 * cell + 1] ?? 0;
      if (re === 0 && im === 0) continue;
      sum += (mx * mx + my * my) * (re * re + im * im);
    }
  }
  return 2 * dk * dk * sum;
}

export function buildGpuOceanData(
  waves: readonly WaveSystem[],
  env: Environment,
  quality: OceanQuality,
  coastBands: readonly CoastBand[] | null = null,
  /** A scheduled sea: its spectra kept apart by system (one mix per quality), and the time. */
  scheduled: { mix: SeaMix; gains: SeaGains; t: number } | null = null,
): GpuOceanData {
  const sea = resolveSea(waves, env);
  if (scheduled) {
    const { mix, gains, t } = scheduled;
    mix.setTime(t);
    sea.regular = sea.regular.map((r) => ({
      ...r,
      amplitude: r.amplitude * gains.at(systemOf(r), t),
    }));
  }
  const n = visualGridSize(quality);
  let variance = 0;
  // Energy-weighted angular frequency, for the mean period.
  let m0 = 0;
  let m1 = 0;
  const cascades = cascadeSpecs().map((spec) => {
    const c = scheduled
      ? scheduled.mix.cascades[spec.index]!
      : buildCascadeSpectrum(spec, n, sea.spectral, sea.dispersion);
    variance += c.variance;
    const h0 = new Float32Array(4 * n * n);
    let e0 = 0;
    let e1 = 0;
    for (let i = 0; i < n * n; i++) {
      h0[4 * i] = c.h0[2 * i]!;
      h0[4 * i + 1] = c.h0[2 * i + 1]!;
      h0[4 * i + 2] = c.omega[i]!;
      const e = c.h0[2 * i]! ** 2 + c.h0[2 * i + 1]! ** 2;
      e0 += e;
      e1 += e * c.omega[i]!;
    }
    // Weighted by the cascade's own variance, the same scale as the regular waves below.
    if (e0 > 0) {
      m0 += c.variance;
      m1 += (c.variance * e1) / e0;
    }
    return {
      index: spec.index,
      size: spec.size,
      n,
      h0,
      physics: spec.physics,
      variance: c.variance,
      slopeVariance: meanSquareSlope(h0, n, spec.size),
    };
  });
  for (const r of sea.regular) {
    if (r.group) continue;
    const e = (r.amplitude * r.amplitude) / 2;
    variance += e;
    m0 += e;
    m1 += e * r.omega;
  }
  for (const w of sea.nonlinear) {
    for (const a of w.harmonics) {
      m0 += (a * a) / 2;
      m1 += ((a * a) / 2) * w.omega;
      variance += (a * a) / 2;
    }
    if (w.breather) {
      const e = w.breather.a0 ** 2 / 2;
      m0 += e;
      m1 += e * w.omega;
      variance += e;
    }
  }
  return {
    cascades,
    regular: sea.regular,
    nonlinear: sea.nonlinear,
    depth: env.depth,
    gravity: env.gravity,
    choppiness: env.choppiness,
    ...(env.secondOrder ? { secondOrder: true } : {}),
    hs: 4 * Math.sqrt(variance),
    meanPeriod: m1 > 0 ? (2 * Math.PI * m0) / m1 : 0,
    mainDirection: mainWaveDirection(sea),
    regularBand: Uint8Array.from(gpuRegular(sea.regular, MAX_REGULAR), (r) =>
      coastBands ? regularBand((2 * Math.PI) / r.omega, coastBands) : 0,
    ),
    nonlinearBand: Uint8Array.from(sea.nonlinear, (w) =>
      coastBands ? regularBand((2 * Math.PI) / w.omega, coastBands) : 0,
    ),
  };
}
