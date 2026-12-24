/**
 * Second-order bound waves of a random sea.
 *
 * Free waves of a linear sea interact in pairs. Each pair (i, j) forces two small waves that do
 * not follow the dispersion relation but are tied to their parents: the sum wave
 * (k_i + k_j, ω_i + ω_j) sharpens crests and flattens troughs, the difference wave
 * (k_i − k_j, ω_i − ω_j) follows the groups and sets the mean level down under them.
 *
 * With η₁ = Σ a_i cos θ_i the second-order free-surface conditions over a flat bed of depth h give
 *     η₂ = Σ_{i<j} a_i a_j [S⁺ cos(θ_i + θ_j) + S⁻ cos(θ_i − θ_j)] + ½ Σ_i a_i² S⁺_ii cos 2θ_i
 * with S^± = `pairCoefficient` below (the kernel of Sharma & Dean 1981 and Dalzell 1999).
 *
 * The lab's surface is already displaced sideways ("choppiness"), and that alone carries part of
 * the second order: seen from a fixed point it adds +C to every sum wave and −C to every
 * difference wave, with C = `choppyCoefficient`. Only the rest, S^± ∓ C, is added here, so
 * nothing is counted twice. The mean level, which the choppy surface lowers a little, is restored.
 *
 * The interactions are summed on the grid of one cascade, so their spectrum is simply added to
 * that cascade's before the inverse FFT, by the CPU physics and by the GPU view alike. The most
 * energetic waves are taken (`MAX_COMPONENTS`); the share of the sea's energy they hold is
 * reported. Analytic waves (regular, focused groups, long swells, Stokes 5 …) are not included.
 * Horizontal particle velocities stay linear.
 */
import type { CascadeSpectrum } from './cascades';
import { tanhKh } from './dispersion';
import { signedIndex } from './fft';

/** Free waves whose interactions are summed at most (the cost grows with the square). */
export const MAX_COMPONENTS = 512;
/**
 * Largest rms of η₂ against that of η₁. Beyond it the expansion has broken down (very shallow or
 * very steep seas), so the second-order part is held there and the inspector says so.
 */
export const MAX_SECOND_ORDER_RATIO = 0.25;

/**
 * Second-order coefficient S^± [1/m] of the pair (i, j): the elevation amplitude of the bound
 * wave k_i ± k_j per unit a_i a_j. `sign` is +1 for the sum wave, −1 for the difference wave.
 */
export function pairCoefficient(
  kix: number,
  kiy: number,
  wi: number,
  kjx: number,
  kjy: number,
  wj: number,
  sign: 1 | -1,
  g: number,
  h: number,
): number {
  const K = Math.hypot(kix + sign * kjx, kiy + sign * kjy);
  // A pair that forces no wave (a standing wave's own sum, or a wave with itself): only a
  // uniform pressure, no elevation.
  if (K < 1e-9) return 0;
  const W = wi + sign * wj;
  const dot = (g * g * (kix * kjx + kiy * kjy)) / (wi * wj);
  const cross = dot - sign * wi * wj;
  const ki2 = kix * kix + kiy * kiy;
  const kj2 = kjx * kjx + kjy * kjy;
  const ei = (g * g * ki2) / wi - wi * wi * wi;
  const ej = (g * g * kj2) / wj - wj * wj * wj;
  const A = -W * cross - 0.5 * (ei + sign * ej);
  const B = A / (g * K * tanhKh(K, h) - W * W);
  return (W * B - 0.5 * cross + 0.5 * (wi * wi + wj * wj)) / g;
}

/** Second order [1/m] the choppy surface carries by itself: +C on sums, −C on differences. */
export function choppyCoefficient(
  kix: number,
  kiy: number,
  kjx: number,
  kjy: number,
  h: number,
  choppiness: number,
): number {
  const ki = Math.hypot(kix, kiy);
  const kj = Math.hypot(kjx, kjy);
  const dot = kix * kjx + kiy * kjy;
  return 0.5 * choppiness * (dot / (ki * tanhKh(ki, h)) + dot / (kj * tanhKh(kj, h)));
}

interface Component {
  from: CascadeSpectrum;
  cell: number;
  mx: number;
  my: number;
  omega: number;
  re: number;
  im: number;
  e: number;
}

export class SecondOrder {
  /** Cascade (its index in `cascades`) whose grid carries the bound waves. */
  readonly base: number;
  /** Grid points per side; wavenumbers m = −n/2+1 … n/2−1 of the base patch. */
  readonly n: number;
  /** Share of the sea's energy whose interactions are summed, 0–1. */
  readonly share: number;
  /** rms of the whole second-order part against the linear sea's, before any limit. */
  readonly ratio: number;
  /** Factor the second-order part was held down by (1: not at all). */
  readonly limit: number;
  /** Spectrum of η₂ and ∂η₂/∂t (what the choppy surface lacks), natural FFT order, Hermitian. */
  readonly h: Float64Array;
  readonly ht: Float64Array;

  /** Mean level the choppy surface lost [m]; a sea's mean stays at the still-water level. */
  private level = 0;
  /** Where each wave's amplitude comes from (a scheduled sea changes them). */
  private readonly parents: { from: CascadeSpectrum; cell: number }[];
  private readonly cascades: readonly CascadeSpectrum[];
  private readonly choppy: (k: number) => number;
  private readonly h0: Float64Array;
  private readonly omega: Float64Array;
  /** Per pair (i ≤ j, row by row): grid cell of the sum and difference wave (−1: none) … */
  private readonly cells: Int32Array;
  /** … and the factors they take. */
  private readonly gains: Float64Array;
  private readonly z: Float64Array;
  private readonly zt: Float64Array;
  private readonly now: Float64Array;

  /** The second order of a sea, or null when it has no spectral waves. */
  static of(
    cascades: readonly CascadeSpectrum[],
    g: number,
    depth: number,
    choppiness: number,
  ): SecondOrder | null {
    if (cascades.length === 0) return null;
    let best = 0;
    let bestEnergy = -1;
    cascades.forEach((c, b) => {
      // Waves up to 5/8 of the grid's limit have most of their sum waves on the grid.
      let e = 0;
      for (const q of componentsOn(cascades, b))
        if (Math.hypot(q.mx, q.my) < (5 / 16) * c.n) e += q.e;
      if (e > bestEnergy * 1.02) {
        best = b;
        bestEnergy = e;
      }
    });
    return bestEnergy > 0 ? new SecondOrder(cascades, best, g, depth, choppiness) : null;
  }

  private constructor(
    cascades: readonly CascadeSpectrum[],
    base: number,
    g: number,
    depth: number,
    choppiness: number,
  ) {
    const n = cascades[base]!.n;
    const dk = (2 * Math.PI) / cascades[base]!.spec.size;
    this.base = base;
    this.cascades = cascades;
    this.choppy = (k) => choppyCoefficient(k, 0, k, 0, depth, choppiness);
    this.n = n;
    let total = 0;
    for (const c of cascades) for (const v of c.h0) total += v * v;
    const list = componentsOn(cascades, base)
      .sort((a, b) => b.e - a.e || a.my - b.my || a.mx - b.mx)
      .slice(0, MAX_COMPONENTS);
    const m = list.length;
    let kept = 0;
    for (const q of list) kept += q.e;
    this.share = total > 0 ? kept / total : 0;
    this.parents = list.map(({ from, cell }) => ({ from, cell }));
    this.h0 = new Float64Array(2 * m);
    this.refresh();
    this.omega = Float64Array.from(list, (q) => q.omega);
    const pairs = (m * (m + 1)) / 2;
    this.cells = new Int32Array(2 * pairs);
    this.gains = new Float64Array(2 * pairs);
    const cell = (mx: number, my: number) =>
      (mx === 0 && my === 0) || Math.abs(mx) >= n / 2 || Math.abs(my) >= n / 2
        ? -1
        : ((my + n) % n) * n + ((mx + n) % n);
    let variance2 = 0;
    let p = 0;
    for (let i = 0; i < m; i++) {
      const a = list[i]!;
      for (let j = i; j < m; j++, p++) {
        const b = list[j]!;
        const own = i === j ? 0.5 : 1;
        const sum = own * pairCoefficient(a.mx * dk, a.my * dk, a.omega, b.mx * dk, b.my * dk, b.omega, 1, g, depth); // prettier-ignore
        const dif = i === j ? 0 : pairCoefficient(a.mx * dk, a.my * dk, a.omega, b.mx * dk, b.my * dk, b.omega, -1, g, depth); // prettier-ignore
        const c = choppyCoefficient(a.mx * dk, a.my * dk, b.mx * dk, b.my * dk, depth, choppiness);
        // Amplitudes are a = 2|h₀|, so a cosine of amplitude S a_i a_j has variance 8 S² |h₀|⁴.
        variance2 += 8 * a.e * b.e * (sum * sum + dif * dif);
        this.cells[2 * p] = cell(a.mx + b.mx, a.my + b.my);
        this.cells[2 * p + 1] = i === j ? -1 : cell(a.mx - b.mx, a.my - b.my);
        // Half of the cosine sits at +K and half at −K: ½ · S · (2h₀)(2h₀).
        this.gains[2 * p] = 2 * (sum - own * c);
        this.gains[2 * p + 1] = 2 * (dif + c);
      }
    }
    this.ratio = kept > 0 ? Math.sqrt(variance2 / (2 * kept)) : 0;
    this.limit = this.ratio > MAX_SECOND_ORDER_RATIO ? MAX_SECOND_ORDER_RATIO / this.ratio : 1;
    if (this.limit < 1) for (let q = 0; q < this.gains.length; q++) this.gains[q]! *= this.limit;
    this.now = new Float64Array(2 * m);
    this.z = new Float64Array(2 * n * n);
    this.zt = new Float64Array(2 * n * n);
    this.h = new Float64Array(2 * n * n);
    this.ht = new Float64Array(2 * n * n);
  }

  get components(): number {
    return this.omega.length;
  }

  /** Read the wave amplitudes again after the sea's heights changed. */
  refresh(): void {
    this.parents.forEach(({ from, cell }, i) => {
      this.h0[2 * i] = from.h0[2 * cell]!;
      this.h0[2 * i + 1] = from.h0[2 * cell + 1]!;
    });
    let level = 0;
    for (const { h0, omega, n, spec } of this.cascades) {
      for (let q = 0; q < omega.length; q++) {
        const e = h0[2 * q]! ** 2 + h0[2 * q + 1]! ** 2;
        if (e === 0) continue;
        const m = Math.hypot(signedIndex(q % n, n), signedIndex(Math.floor(q / n), n));
        level += 2 * e * this.choppy((m * 2 * Math.PI) / spec.size);
      }
    }
    this.level = level;
  }

  /** Bring `h` and `ht` to time t. */
  evaluate(t: number): void {
    const { h0, omega, now, z, zt, cells, gains, n } = this;
    const m = omega.length;
    for (let i = 0; i < m; i++) {
      const c = Math.cos(omega[i]! * t);
      const s = Math.sin(omega[i]! * t);
      now[2 * i] = h0[2 * i]! * c + h0[2 * i + 1]! * s;
      now[2 * i + 1] = h0[2 * i + 1]! * c - h0[2 * i]! * s;
    }
    z.fill(0);
    zt.fill(0);
    let p = 0;
    for (let i = 0; i < m; i++) {
      const ar = now[2 * i]!;
      const ai = now[2 * i + 1]!;
      const wi = omega[i]!;
      for (let j = i; j < m; j++, p += 2) {
        const br = now[2 * j]!;
        const bi = now[2 * j + 1]!;
        const wj = omega[j]!;
        const cs = cells[p]!;
        if (cs >= 0) {
          const q = gains[p]!;
          const re = q * (ar * br - ai * bi);
          const im = q * (ar * bi + ai * br);
          const w = wi + wj;
          z[2 * cs]! += re;
          z[2 * cs + 1]! += im;
          // ∂/∂t = −iΩ
          zt[2 * cs]! += w * im;
          zt[2 * cs + 1]! -= w * re;
        }
        const cd = cells[p + 1]!;
        if (cd >= 0) {
          const q = gains[p + 1]!;
          const re = q * (ar * br + ai * bi);
          const im = q * (ai * br - ar * bi);
          const w = wi - wj;
          z[2 * cd]! += re;
          z[2 * cd + 1]! += im;
          zt[2 * cd]! += w * im;
          zt[2 * cd + 1]! -= w * re;
        }
      }
    }
    mirror(z, this.h, n);
    mirror(zt, this.ht, n);
    this.h[0] = this.level;
  }
}

/** H(K) = Z(K) + conj Z(−K): the spectrum of a real field from its one-sided sums. */
function mirror(z: Float64Array, h: Float64Array, n: number): void {
  for (let iy = 0; iy < n; iy++) {
    const jy = ((n - iy) % n) * n;
    for (let ix = 0; ix < n; ix++) {
      const c = 2 * (iy * n + ix);
      const d = 2 * (jy + ((n - ix) % n));
      h[c] = z[c]! + z[d]!;
      h[c + 1] = z[c + 1]! - z[d + 1]!;
    }
  }
}

/** Free waves of cascade `base` and the smaller ones that its grid can hold, in its cells. */
function componentsOn(cascades: readonly CascadeSpectrum[], base: number): Component[] {
  const size = cascades[base]!.spec.size;
  const n = cascades[base]!.n;
  const out: Component[] = [];
  for (let c = base; c < cascades.length; c++) {
    const { h0, omega, spec } = cascades[c]!;
    const step = Math.round(size / spec.size);
    for (let cell = 0; cell < omega.length; cell++) {
      const re = h0[2 * cell]!;
      const im = h0[2 * cell + 1]!;
      if (re === 0 && im === 0) continue;
      const mx = step * signedIndex(cell % cascades[c]!.n, cascades[c]!.n);
      const my = step * signedIndex(Math.floor(cell / cascades[c]!.n), cascades[c]!.n);
      if (Math.abs(mx) >= n / 2 || Math.abs(my) >= n / 2) continue;
      out.push({
        from: cascades[c]!,
        cell,
        mx,
        my,
        omega: omega[cell]!,
        re,
        im,
        e: re * re + im * im,
      });
    }
  }
  return out;
}
