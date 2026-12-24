/**
 * The coast field works on bands, one per FFT cascade: each band's energy period, direction of
 * travel and share of the sea's energy. Analytic waves (regular waves and long swells) share the
 * band of nearest period. See docs/PHYSICS.md, "Coast".
 */
import type { CascadeSpectrum } from '../cascades';
import { wavenumberOf } from '../dispersion';
import type { ResolvedRegularWave } from '../systems';

export interface CoastBand {
  /** Energy period T_e = m₋₁/m₀ of the band [s] (1 for an empty band). */
  period: number;
  /** Wavelength of that period at the open sea's depth [m]. */
  wavelength: number;
  /** Unit direction of travel, energy-weighted (east, north); (1, 0) for an empty band. */
  dirX: number;
  dirY: number;
  /** Share of the whole sea's variance, cascades and analytic waves together. */
  energy: number;
}

interface Sums {
  e: number;
  t: number;
  x: number;
  y: number;
}

/**
 * Index of the band whose period is nearest `period` [s] on a log scale, among bands that carry
 * energy; 0 when none does.
 */
export function regularBand(period: number, bands: readonly CoastBand[]): number {
  let best = 0;
  let bestOff = Infinity;
  const lp = Math.log(period);
  bands.forEach((b, i) => {
    if (!(b.energy > 0)) return;
    const off = Math.abs(Math.log(b.period) - lp);
    if (off < bestOff) {
      bestOff = off;
      best = i;
    }
  });
  return best;
}

/** One band per cascade, for a sea of `regular` analytic waves over water `depth` [m] deep. */
export function coastBands(
  cascades: readonly CascadeSpectrum[],
  regular: readonly ResolvedRegularWave[],
  depth: number,
  g: number,
): CoastBand[] {
  const sums: Sums[] = cascades.map((c) => {
    const s: Sums = { e: 0, t: 0, x: 0, y: 0 };
    const { n, h0, omega } = c;
    const dk = (2 * Math.PI) / c.spec.size;
    for (let iy = 0; iy < n; iy++) {
      const ky = (iy < n / 2 ? iy : iy - n) * dk;
      for (let ix = 0; ix < n; ix++) {
        const cell = iy * n + ix;
        const w = omega[cell]!;
        if (!(w > 0)) continue;
        const e = h0[2 * cell]! ** 2 + h0[2 * cell + 1]! ** 2;
        if (!(e > 0)) continue;
        const kx = (ix < n / 2 ? ix : ix - n) * dk;
        const k = Math.hypot(kx, ky);
        s.e += e;
        s.t += (e * 2 * Math.PI) / w;
        s.x += (e * kx) / k;
        s.y += (e * ky) / k;
      }
    }
    // Scale the cell weights to the cascade's variance, so bands and analytic waves compare.
    const scale = s.e > 0 ? c.variance / s.e : 0;
    return { e: c.variance, t: s.t * scale, x: s.x * scale, y: s.y * scale };
  });
  const fromCascades = finish(sums, depth, g);
  const anyCascade = fromCascades.some((b) => b.energy > 0);
  for (const w of regular) {
    const e = (w.amplitude * w.amplitude) / 2;
    if (!(e > 0) || !(w.omega > 0)) continue;
    const period = (2 * Math.PI) / w.omega;
    // With no cascade energy, a wave falls in the cascade whose wavenumbers hold it.
    const i = anyCascade
      ? regularBand(period, fromCascades)
      : Math.max(
          0,
          cascades.findIndex((c) => w.k >= c.spec.kLow && w.k < c.spec.kHigh),
        );
    const s = sums[i];
    if (!s) continue;
    s.e += e;
    s.t += e * period;
    s.x += e * w.dirX;
    s.y += e * w.dirY;
  }
  return finish(sums, depth, g);
}

function finish(sums: readonly Sums[], depth: number, g: number): CoastBand[] {
  const total = sums.reduce((a, s) => a + s.e, 0);
  return sums.map((s) => {
    const period = s.e > 0 ? s.t / s.e : 1;
    const len = Math.hypot(s.x, s.y);
    const p = { gravity: g, depth, tensionOverDensity: 0 };
    return {
      period,
      wavelength: (2 * Math.PI) / wavenumberOf((2 * Math.PI) / period, p),
      dirX: len > 0 ? s.x / len : 1,
      dirY: len > 0 ? s.y / len : 0,
      energy: total > 0 ? s.e / total : 0,
    };
  });
}
