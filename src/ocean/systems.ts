/**
 * Resolve experiment wave systems into the quantities the synthesis code needs:
 * a frequency spectrum S(ω), a directional spreading and a propagation angle (spectral
 * systems), or an analytic Airy component (regular waves).
 */
import { deriveSeed, mulberry32 } from '../core/rng';
import { DEG } from '../core/units';
import type { Environment, Spreading, WaveSystem } from '../schema/experiment';
import { omegaOf, wavenumberOf, type DispersionParams } from './dispersion';
import {
  jonswapShape,
  makeSpectrum,
  SWELL_TAPER_END,
  windSeaParameters,
  type FrequencySpectrum,
} from './spectra';
import {
  solveCnoidal,
  solveSolitary,
  solveStokes5,
  type NonlinearInput,
  type HarmonicWaveSolution,
  type SolitarySolution,
} from './nonlinear';
import { solveBreather, type BreatherSolution } from './breather';
import { spreadingDensity } from './spreading';
import { currentVelocity } from './current';

/** Number of linear components in a focused wave group. */
export const FOCUSED_COMPONENTS = 40;
/**
 * Swells with a peak period at or above this [s] are longer than the largest cascade can draw
 * well (about 500 m), so they are resolved into {@link LONG_SWELL_COMPONENTS} analytic waves.
 */
export const LONG_SWELL_TP = 18;
export const LONG_SWELL_COMPONENTS = 12;

/** Water deeper than this is treated as infinitely deep for TMA purposes. */
export const DEEP_WATER_DEPTH = 1000;

export interface ResolvedSpectralSystem {
  id: string;
  /** Mathematical propagation angle in the world frame (0 = toward +x/east, CCW positive). */
  theta0: number;
  spectrum: FrequencySpectrum;
  spreading: Spreading;
  seed: number;
  /** Diagnostics for the UI. */
  hs: number;
  tp: number;
  note?: string;
}

export interface ResolvedRegularWave {
  id: string;
  /** Amplitude a = H/2 [m]. */
  amplitude: number;
  omega: number;
  k: number;
  /** Unit propagation direction. */
  dirX: number;
  dirY: number;
  phase: number;
  /** coth(kh): ratio of horizontal to vertical orbital amplitude at the surface. */
  cothKh: number;
  /** Add the second-order Stokes harmonic (single regular waves only, not group members). */
  stokes: boolean;
  /** Focused-group components carry the id of their group; their energy is transient. */
  group?: string;
  /** Components of a long swell carry the id of the swell system they were drawn from. */
  swellOf?: string;
}

export interface ResolvedFocusedGroup {
  id: string;
  crestHeight: number;
  tp: number;
  focusX: number;
  focusY: number;
  focusTime: number;
  wavelength: number;
}

/**
 * A nonlinear wave: Fenton fifth-order Stokes, cnoidal, solitary or a Peregrine breather. The surface is
 * η = Σ a_j cos(jθ) (harmonic waves) or H sech²(κ ξ) (solitary), with θ = k (d·x) − ω t + φ.
 * Particle kinematics are linear per harmonic, with orbital ratio coth(j k h).
 */
export interface ResolvedNonlinearWave {
  id: string;
  kind: 'harmonic' | 'solitary' | 'breather';
  theory: 'stokes5' | 'cnoidal' | 'solitary' | 'peregrine';
  k: number;
  omega: number;
  /** Phase speed [m/s]. */
  c: number;
  dirX: number;
  dirY: number;
  phase: number;
  /** Mean water depth [m] (the kinematics need it). */
  depth: number;
  /** Elevation harmonics a_1..a_n [m] (harmonic waves; empty for solitary). */
  harmonics: number[];
  /** coth(j k h) for each harmonic. */
  coth: number[];
  solitary?: Pick<SolitarySolution, 'kappa' | 'spacing' | 'heightUsed'>;
  /** Peregrine breather: envelope constants and the focus in the water frame. */
  breather?: Pick<BreatherSolution, 'a0' | 'cg'> & {
    /** Distance of the focus along the propagation direction [m]. */
    focusS: number;
    focusTime: number;
  };
  /** Wave height after any clamp [m] (the background wave's, for a breather). */
  height: number;
  ursell?: number;
  m?: number;
  truncationError: number;
  /** Clamp or validity notice for the UI. */
  notice?: string;
}

export interface ResolvedSea {
  spectral: ResolvedSpectralSystem[];
  /**
   * Swells too long for the cascades, described as systems for the inspector; their energy is
   * in {@link regular} as components carrying `swellOf`.
   */
  longSwells: ResolvedSpectralSystem[];
  regular: ResolvedRegularWave[];
  nonlinear: ResolvedNonlinearWave[];
  focused: ResolvedFocusedGroup[];
  dispersion: DispersionParams;
}

/** The wave system of the experiment an analytic wave belongs to. */
export function systemOf(r: Pick<ResolvedRegularWave, 'id' | 'group' | 'swellOf'>): string {
  return r.swellOf ?? r.group ?? r.id;
}

/** Convert a compass "coming from" bearing [deg] to a mathematical propagation angle [rad]. */
export function propagationAngleFromBearing(fromDeg: number): number {
  return (-90 - fromDeg) * DEG;
}

/** Convert a compass heading the bow points TOWARD [deg] to a mathematical yaw [rad]. */
export function yawFromHeading(headingDeg: number): number {
  return (90 - headingDeg) * DEG;
}

export function headingFromYaw(yaw: number): number {
  const h = 90 - yaw / DEG;
  return ((h % 360) + 360) % 360;
}

export function dispersionFor(env: Environment): DispersionParams {
  return {
    gravity: env.gravity,
    depth: env.depth,
    tensionOverDensity: env.surfaceTension / env.waterDensity,
  };
}

/**
 * Unit direction (x east, y north) the main waves of a sea run toward: that of the wave system
 * with the most energy. Null on a flat sea.
 */
export function mainWaveDirection(
  sea: Pick<ResolvedSea, 'spectral' | 'regular' | 'nonlinear'>,
): [number, number] | null {
  const systems = new Map<string, { e: number; x: number; y: number }>();
  const add = (id: string, e: number, x: number, y: number) => {
    const s = systems.get(id) ?? { e: 0, x: 0, y: 0 };
    s.e += e;
    s.x += e * x;
    s.y += e * y;
    systems.set(id, s);
  };
  for (const s of sea.spectral) add(s.id, s.hs ** 2 / 16, Math.cos(s.theta0), Math.sin(s.theta0));
  for (const r of sea.regular) add(systemOf(r), r.amplitude ** 2 / 2, r.dirX, r.dirY);
  for (const w of sea.nonlinear) add(w.id, w.height ** 2 / 8, w.dirX, w.dirY);
  let best: { e: number; x: number; y: number } | null = null;
  for (const s of systems.values()) if (s.e > (best?.e ?? 0)) best = s;
  const norm = best ? Math.hypot(best.x, best.y) : 0;
  return best && norm > 0 ? [best.x / norm, best.y / norm] : null;
}

export function resolveSea(waves: readonly WaveSystem[], env: Environment): ResolvedSea {
  const dispersion = dispersionFor(env);
  const tmaDepth = env.depth < DEEP_WATER_DEPTH ? env.depth : undefined;
  const spectral: ResolvedSpectralSystem[] = [];
  const longSwells: ResolvedSpectralSystem[] = [];
  const regular: ResolvedRegularWave[] = [];
  const nonlinear: ResolvedNonlinearWave[] = [];
  const focused: ResolvedFocusedGroup[] = [];
  for (const w of waves) {
    if (!w.enabled) continue;
    const followWeather = w.kind === 'wind' && w.followWeather;
    const theta0 = propagationAngleFromBearing(
      followWeather ? env.windDirectionDeg : w.directionDeg,
    );
    switch (w.kind) {
      case 'spectrum': {
        if (w.hs <= 0) break;
        const spectrum = makeSpectrum({
          shape: w.spectrum,
          hs: w.hs,
          tp: w.tp,
          gamma: w.gamma,
          gravity: env.gravity,
          ...(w.depthLimited && tmaDepth !== undefined ? { tmaDepth } : {}),
          ...(w.swell ? { swell: true } : {}),
        });
        const system: ResolvedSpectralSystem = {
          id: w.id,
          theta0,
          spectrum,
          spreading: w.spreading,
          seed: w.seed,
          hs: w.hs,
          tp: w.tp,
        };
        if (w.swell && w.tp >= LONG_SWELL_TP) {
          regular.push(...swellComponents(w, spectrum, theta0, dispersion));
          longSwells.push({
            ...system,
            note: `Drawn as ${LONG_SWELL_COMPONENTS} analytic waves: longer than the largest cascade`,
          });
        } else {
          spectral.push(system);
        }
        break;
      }
      case 'wind': {
        const u10 = w.followWeather ? env.windSpeed : w.windSpeed;
        // Still air raises no wind sea (the growth law's 0.5 m/s floor is only for its formulae).
        if (!(u10 > 0)) break;
        const p = windSeaParameters(u10, w.fetchKm * 1000, env.gravity, tmaDepth);
        if (p.hs <= 0) break;
        const spectrum = makeSpectrum({
          shape: 'jonswap',
          hs: p.hs,
          tp: p.tp,
          gamma: p.gamma,
          gravity: env.gravity,
          ...(tmaDepth !== undefined ? { tmaDepth } : {}),
        });
        spectral.push({
          id: w.id,
          theta0,
          spectrum,
          spreading: w.spreading,
          seed: w.seed,
          hs: p.hs,
          tp: p.tp,
          note:
            (p.fullyDeveloped ? 'Fully developed (Pierson–Moskowitz limit)' : 'Fetch-limited') +
            (w.followWeather ? ' · driven by the weather wind' : ''),
        });
        break;
      }
      case 'regular': {
        if (w.height <= 0) break;
        const theory = w.theory ?? 'stokes2';
        if (theory === 'stokes5' || theory === 'cnoidal') {
          const input = {
            height: w.height,
            period: w.period,
            depth: env.depth,
            gravity: env.gravity,
          };
          const [used, sol] = periodicWave(theory, input);
          nonlinear.push(harmonicWave(w.id, used, sol, theta0, w.phaseDeg * DEG, env.depth));
          break;
        }
        const omega = (2 * Math.PI) / w.period;
        const k = wavenumberOf(omega, dispersion);
        const kh = k * env.depth;
        regular.push({
          id: w.id,
          amplitude: w.height / 2,
          omega,
          k,
          dirX: Math.cos(theta0),
          dirY: Math.sin(theta0),
          phase: w.phaseDeg * DEG,
          cothKh: kh > 20 ? 1 : 1 / Math.tanh(kh),
          stokes: theory === 'stokes2',
        });
        break;
      }
      case 'solitary': {
        if (w.height <= 0) break;
        const sol = solveSolitary({
          height: w.height,
          depth: env.depth,
          gravity: env.gravity,
          spacing: w.spacing,
        });
        const k = (2 * Math.PI) / sol.spacing;
        nonlinear.push({
          id: w.id,
          kind: 'solitary',
          theory: 'solitary',
          k,
          omega: sol.c * k,
          c: sol.c,
          dirX: Math.cos(theta0),
          dirY: Math.sin(theta0),
          phase: w.phaseDeg * DEG,
          depth: env.depth,
          harmonics: [],
          coth: [],
          solitary: { kappa: sol.kappa, spacing: sol.spacing, heightUsed: sol.heightUsed },
          height: sol.heightUsed,
          truncationError: 0,
          ...(sol.notice ? { notice: sol.notice } : {}),
        });
        break;
      }
      case 'focused': {
        if (w.crestHeight <= 0) break;
        const group = focusedGroup({ ...w, ...focusInWater(w, env) }, theta0, env, dispersion);
        group.info.focusX = w.focusX;
        group.info.focusY = w.focusY;
        regular.push(...group.components);
        focused.push(group.info);
        break;
      }
      case 'breather': {
        if (w.height <= 0) break;
        const sol = solveBreather({ height: w.height, period: w.period, gravity: env.gravity });
        const focus = focusInWater(w, env);
        const dirX = Math.cos(theta0);
        const dirY = Math.sin(theta0);
        const kh = sol.k * env.depth;
        const notices = [
          ...(sol.notice ? [sol.notice] : []),
          // Below kh = 1.363 the NLS has no breather at all; the deep-water form needs kh ≳ π.
          ...(kh < Math.PI
            ? [
                'The breather is a deep water solution: here the depth is under half a wavelength' +
                  (kh < 1.363 ? ', and in water this shallow no such wave exists.' : '.'),
              ]
            : []),
        ];
        nonlinear.push({
          id: w.id,
          kind: 'breather',
          theory: 'peregrine',
          k: sol.k,
          omega: sol.omega,
          c: sol.omega / sol.k,
          dirX,
          dirY,
          // θ = 0 at the focus.
          phase: sol.omega * w.focusTime - sol.k * (dirX * focus.focusX + dirY * focus.focusY),
          depth: env.depth,
          harmonics: [],
          coth: [],
          breather: {
            a0: sol.a0,
            cg: sol.cg,
            focusS: dirX * focus.focusX + dirY * focus.focusY,
            focusTime: w.focusTime,
          },
          height: 2 * sol.a0,
          truncationError: 0,
          ...(notices.length ? { notice: notices.join(' ') } : {}),
        });
        break;
      }
    }
  }
  return { spectral, longSwells, regular, nonlinear, focused, dispersion };
}

/**
 * A long swell as {@link LONG_SWELL_COMPONENTS} linear waves of equal energy. The tapered
 * spectrum between 0.7 ω_p and its cut-off is split into bins of equal energy, each drawn at its
 * energy-weighted mean frequency. Directions are stratified quantiles of the system's spreading
 * at the peak frequency (a travelled swell's spread hardly varies across its narrow band), dealt
 * to the bins in a seeded order, so the components fan out like the spectrum while their mean
 * stays on the swell's heading; phases come from the same stream.
 */
export function swellComponents(
  w: { id: string; hs: number; tp: number; spreading: Spreading; seed: number },
  spectrum: FrequencySpectrum,
  theta0: number,
  dispersion: DispersionParams,
): ResolvedRegularWave[] {
  const n = LONG_SWELL_COMPONENTS;
  const wp = spectrum.omegaPeak;
  const lo = 0.7 * wp;
  const hi = SWELL_TAPER_END * wp;
  const steps = 1200;
  const dw = (hi - lo) / steps;
  // Cumulative energy and first moment on a fine grid (trapezoid).
  const cumE = new Float64Array(steps + 1);
  const cumW = new Float64Array(steps + 1);
  let prevS = spectrum.density(lo);
  for (let i = 1; i <= steps; i++) {
    const w1 = lo + i * dw;
    const s1 = spectrum.density(w1);
    cumE[i] = cumE[i - 1]! + 0.5 * (prevS + s1) * dw;
    cumW[i] = cumW[i - 1]! + 0.5 * (prevS * (w1 - dw) + s1 * w1) * dw;
    prevS = s1;
  }
  const total = cumE[steps]!;
  if (!(total > 0)) return [];
  const rand = mulberry32(deriveSeed(w.seed, 0x5e11));
  // Seeded order in which the direction quantiles are dealt to the frequency bins.
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const m0 = (spectrum.hs / 4) ** 2;
  const amplitude = Math.sqrt((2 * m0) / n);
  const components: ResolvedRegularWave[] = [];
  let i0 = 0;
  for (let b = 0; b < n; b++) {
    const target = (total * (b + 1)) / n;
    let i1 = i0;
    while (i1 < steps && cumE[i1]! < target) i1++;
    const e = cumE[i1]! - cumE[i0]!;
    const omega = e > 0 ? (cumW[i1]! - cumW[i0]!) / e : lo + (i0 + i1) * 0.5 * dw;
    i0 = i1;
    const theta = theta0 + spreadingQuantile(w.spreading, (order[b]! + 0.5) / n, wp, wp);
    const k = wavenumberOf(omega, dispersion);
    const kh = k * dispersion.depth;
    components.push({
      id: `${w.id}#${b}`,
      amplitude,
      omega,
      k,
      dirX: Math.cos(theta),
      dirY: Math.sin(theta),
      phase: rand() * 2 * Math.PI,
      cothKh: kh > 20 ? 1 : 1 / Math.tanh(kh),
      stokes: false,
      swellOf: w.id,
    });
  }
  return components;
}

/** Angle relative to the mean direction below which a share `u` of the spreading lies. */
function spreadingQuantile(spec: Spreading, u: number, omega: number, omegaPeak: number): number {
  const m = 720;
  const dt = (2 * Math.PI) / m;
  const cdf = new Float64Array(m + 1);
  let prev = spreadingDensity(spec, -Math.PI, omega, omegaPeak);
  for (let i = 1; i <= m; i++) {
    const d = spreadingDensity(spec, -Math.PI + i * dt, omega, omegaPeak);
    cdf[i] = cdf[i - 1]! + 0.5 * (prev + d) * dt;
    prev = d;
  }
  const target = u * cdf[m]!;
  let i = 1;
  while (i < m && cdf[i]! < target) i++;
  const span = cdf[i]! - cdf[i - 1]!;
  const f = span > 0 ? (target - cdf[i - 1]!) / span : 0.5;
  return -Math.PI + (i - 1 + f) * dt;
}

/**
 * The wave of the theory asked for, or, where the Stokes series diverges (long waves in shallow
 * water), the cnoidal wave of the same height and period, with a notice saying so.
 */
function periodicWave(
  theory: 'stokes5' | 'cnoidal',
  input: NonlinearInput,
): ['stokes5' | 'cnoidal', HarmonicWaveSolution] {
  if (theory === 'cnoidal') return [theory, solveCnoidal(input)];
  const stokes = solveStokes5(input);
  if (!stokes.outOfRange) return [theory, stokes];
  const sol = solveCnoidal(input);
  const notice =
    'Drawn as a cnoidal wave: fifth-order Stokes theory does not hold for a wave this long and ' +
    'high in this depth.';
  return ['cnoidal', { ...sol, notice: sol.notice ? `${notice} ${sol.notice}` : notice }];
}

function harmonicWave(
  id: string,
  theory: 'stokes5' | 'cnoidal',
  sol: HarmonicWaveSolution & { m?: number; ursell?: number },
  theta0: number,
  phase: number,
  depth: number,
): ResolvedNonlinearWave {
  return {
    id,
    kind: 'harmonic',
    theory,
    k: sol.k,
    omega: sol.omega,
    c: sol.c,
    dirX: Math.cos(theta0),
    dirY: Math.sin(theta0),
    phase,
    depth,
    harmonics: sol.harmonics,
    coth: sol.harmonics.map((_, j) => {
      const x = (j + 1) * sol.k * depth;
      return x > 20 ? 1 : 1 / Math.tanh(x);
    }),
    height: sol.heightUsed,
    truncationError: sol.truncationError,
    ...(sol.m !== undefined ? { m: sol.m } : {}),
    ...(sol.ursell !== undefined ? { ursell: sol.ursell } : {}),
    ...(sol.notice ? { notice: sol.notice } : {}),
  };
}

/**
 * NewWave focused group (Tromans, Anaturk & Hagemeijer 1991): linear components with
 * amplitudes a_n = A_c S(ω_n)Δω / Σ S(ω_m)Δω and phases chosen so every crest coincides at
 * (x_f, t_f). The underlying spectrum is JONSWAP (γ = 3.3) between 0.6 ω_p and 3 ω_p.
 * Frequencies are jittered inside their bins so the group does not refocus periodically.
 */
export function focusedGroup(
  w: {
    id: string;
    crestHeight: number;
    tp: number;
    focusX: number;
    focusY: number;
    focusTime: number;
    seed: number;
  },
  theta0: number,
  env: Pick<Environment, 'depth' | 'gravity'>,
  dispersion: DispersionParams,
): { components: ResolvedRegularWave[]; info: ResolvedFocusedGroup } {
  const wp = (2 * Math.PI) / w.tp;
  const lo = 0.6 * wp;
  const hi = 3 * wp;
  const n = FOCUSED_COMPONENTS;
  const dw = (hi - lo) / n;
  const dirX = Math.cos(theta0);
  const dirY = Math.sin(theta0);
  const comps: { omega: number; weight: number }[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const jitter = deriveSeed(w.seed, i) / 4294967296;
    const omega = lo + (i + 0.2 + 0.6 * jitter) * dw;
    const weight = jonswapShape(omega, wp, 3.3, env.gravity) * dw;
    comps.push({ omega, weight });
    total += weight;
  }
  const components: ResolvedRegularWave[] = [];
  for (let i = 0; i < n; i++) {
    const c = comps[i]!;
    const amplitude = total > 0 ? (w.crestHeight * c.weight) / total : 0;
    if (amplitude <= 1e-6) continue;
    const k = wavenumberOf(c.omega, dispersion);
    const kh = k * env.depth;
    // θ = k·x − ωt + φ = 0 at the focus.
    const phase = c.omega * w.focusTime - k * (dirX * w.focusX + dirY * w.focusY);
    components.push({
      id: `${w.id}#${i}`,
      amplitude,
      omega: c.omega,
      k,
      dirX,
      dirY,
      phase,
      cothKh: kh > 20 ? 1 : 1 / Math.tanh(kh),
      stokes: false,
      group: w.id,
    });
  }
  return {
    components,
    info: {
      id: w.id,
      crestHeight: w.crestHeight,
      tp: w.tp,
      focusX: w.focusX,
      focusY: w.focusY,
      focusTime: w.focusTime,
      wavelength: (2 * Math.PI) / wavenumberOf(wp, dispersion),
    },
  };
}

/**
 * A focus set at a fixed place in the world, in the frame of the moving water the waves live in:
 * the point the current carries to that place by the focus time.
 */
function focusInWater(
  w: { focusX: number; focusY: number; focusTime: number },
  env: Environment,
): { focusX: number; focusY: number } {
  const c = currentVelocity(env);
  return { focusX: w.focusX - c.x * w.focusTime, focusY: w.focusY - c.y * w.focusTime };
}

/** Wavelength [m] for a period [s] under the given dispersion (diagnostics/UI). */
export function wavelengthForPeriod(period: number, p: DispersionParams): number {
  const k = wavenumberOf((2 * Math.PI) / period, p);
  return k > 0 ? (2 * Math.PI) / k : Infinity;
}

export { omegaOf };

/**
 * The linear wave of the same energy, period and heading as a nonlinear one, for describing the
 * sea to a coast (coast/bands.ts). A solitary hump counts as a wave of its own height.
 */
export function equivalentWave(w: ResolvedNonlinearWave): ResolvedRegularWave {
  if (w.kind !== 'harmonic') {
    return { ...linearTwin(w), amplitude: w.height / 2 };
  }
  const energy = w.harmonics.reduce((sum, a) => sum + a * a, 0);
  return { ...linearTwin(w), amplitude: Math.sqrt(energy) };
}

function linearTwin(w: ResolvedNonlinearWave): Omit<ResolvedRegularWave, 'amplitude'> {
  return {
    id: w.id,
    omega: w.omega,
    k: w.k,
    dirX: w.dirX,
    dirY: w.dirY,
    phase: w.phase,
    cothKh: 1 / Math.tanh(w.k * w.depth),
    stokes: false,
  };
}
