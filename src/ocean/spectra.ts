/**
 * One-dimensional (frequency) wave spectra S(ω) [m²·s/rad] and their parameterisations.
 *
 * References: Hasselmann et al. (1973) JONSWAP; Pierson & Moskowitz (1964);
 * Bouws et al. (1985) TMA; ITTC (1978) two-parameter Bretschneider spectrum.
 */
import { simpson } from '../core/mathUtil';

export type SpectrumShape = 'jonswap' | 'pierson-moskowitz' | 'bretschneider';

export interface FrequencySpectrum {
  /** S(ω) [m² s/rad], one-sided. */
  density(omega: number): number;
  /** Peak angular frequency [rad/s]. */
  omegaPeak: number;
  /** Nominal significant wave height 4√m₀ [m] of this spectrum. */
  hs: number;
}

/** Unnormalised JONSWAP shape g² ω⁻⁵ exp(−5/4 (ωp/ω)⁴) γ^r (α = 1). */
export function jonswapShape(omega: number, omegaPeak: number, gamma: number, g: number): number {
  if (omega <= 0) return 0;
  const sigma = omega <= omegaPeak ? 0.07 : 0.09;
  const r = Math.exp(-((omega - omegaPeak) ** 2) / (2 * sigma * sigma * omegaPeak * omegaPeak));
  const ratio = omegaPeak / omega;
  return (
    ((g * g) / omega ** 5) * Math.exp(-1.25 * ratio ** 4) * (gamma === 1 ? 1 : Math.pow(gamma, r))
  );
}

/**
 * Kitaigorodskii depth factor φ(ω, h) used by the TMA spectrum (Thompson & Vincent 1983
 * piece-wise approximation).
 */
export function kitaigorodskiiFactor(omega: number, depth: number, g: number): number {
  const wh = omega * Math.sqrt(depth / g);
  if (wh <= 1) return 0.5 * wh * wh;
  if (wh < 2) return 1 - 0.5 * (2 - wh) ** 2;
  return 1;
}

/** Zeroth spectral moment m₀ = ∫S dω, integrated on a range that safely brackets the peak. */
export function zerothMoment(density: (w: number) => number, omegaPeak: number): number {
  return simpson(density, 0.3 * omegaPeak, 30 * omegaPeak, 6000);
}

export interface ShapeOptions {
  shape: SpectrumShape;
  hs: number;
  tp: number;
  gamma: number;
  gravity: number;
  /** Apply TMA depth limitation with this depth (undefined = deep water). */
  tmaDepth?: number;
  /** A travelled swell: taper away its wind-sea tail ({@link swellTaper}). */
  swell?: boolean;
}

/** A swell keeps its full spectrum up to this multiple of the peak frequency… */
export const SWELL_TAPER_START = 1.5;
/** …and has nothing left above this one. */
export const SWELL_TAPER_END = 2.5;

/**
 * Share of the spectrum a swell keeps at frequency `omega` [rad/s]: 1 up to 1.5 ω_p, falling on
 * a raised cosine to 0 at 2.5 ω_p. A swell that has travelled from a distant storm has lost the
 * short waves its wind once raised.
 */
export function swellTaper(omega: number, omegaPeak: number): number {
  const r = omega / omegaPeak;
  if (r <= SWELL_TAPER_START) return 1;
  if (r >= SWELL_TAPER_END) return 0;
  const t = (r - SWELL_TAPER_START) / (SWELL_TAPER_END - SWELL_TAPER_START);
  return 0.5 * (1 + Math.cos(Math.PI * t));
}

/**
 * Spectrum normalised so that 4√m₀ equals the requested H_s exactly (after any TMA factor),
 * which keeps the user's H_s control honest.
 */
export function makeSpectrum(opts: ShapeOptions): FrequencySpectrum {
  const omegaPeak = (2 * Math.PI) / opts.tp;
  const g = opts.gravity;
  const gamma = opts.shape === 'jonswap' ? opts.gamma : 1;
  const depth = opts.tmaDepth;
  const swell = opts.swell === true;
  const raw = (w: number): number =>
    jonswapShape(w, omegaPeak, gamma, g) *
    (depth !== undefined ? kitaigorodskiiFactor(w, depth, g) : 1) *
    (swell ? swellTaper(w, omegaPeak) : 1);
  const m0 = zerothMoment(raw, omegaPeak);
  const alpha = m0 > 0 ? (opts.hs * opts.hs) / 16 / m0 : 0;
  return { density: (w) => alpha * raw(w), omegaPeak, hs: opts.hs };
}

export interface WindSeaParameters {
  hs: number;
  tp: number;
  gamma: number;
  /** Whether the sea is fully developed (fetch no longer limits growth). */
  fullyDeveloped: boolean;
  alpha: number;
  omegaPeak: number;
}

/**
 * Largest significant wave height a wind sea may reach [m]. The largest buoy-measured
 * significant heights are about 19–20 m; hurricane seas stay below them because a moving storm
 * limits fetch and duration, which a fixed-wind, fixed-fetch model does not capture.
 */
export const HS_MAX = 20;

/**
 * Hold a wind-sea height to {@link HS_MAX} with a smooth saturation,
 * Hs' = Hs / (1 + (Hs / HS_MAX)⁴)^¼, which leaves seas of a few metres untouched (a 10 m sea
 * loses 1.5 %). The period is left as the growth law gives it: any shortening tied to the height
 * factor makes the period fall as the wind rises somewhere (just before full development the
 * height grows as U² while the period still grows as U^⅓), and a saturated sea is the flatter one.
 */
export function capWindSeaHeight(hs: number, tp: number): { hs: number; tp: number } {
  if (!(hs > 0)) return { hs: Math.max(hs, 0) || 0, tp };
  return { hs: hs / Math.pow(1 + Math.pow(hs / HS_MAX, 4), 0.25), tp };
}

/** ω_p,fetch / ω_p,PM at which the peak enhancement has fully blended from 3.3 down to 1. */
const GAMMA_BLEND_END = 1.5;

/**
 * JONSWAP fetch-limited growth (Hasselmann et al. 1973), joined smoothly to the
 * Pierson–Moskowitz fully developed limit and held to the observed record:
 *   ω_p = max(22 (g²/(U F))^{1/3}, 0.877 g / U)
 *   H_s = min(H_s of JONSWAP with α = 0.076 (U²/(F g))^{0.22}, γ = 3.3;  H_s of PM)
 *   γ   = 1 + 2.3 smoothstep(1, 1.5, ω_p,fetch / ω_p,PM)
 * then capped by {@link capWindSeaHeight}. H_s and T_p are continuous and never fall as the
 * wind or the fetch grows; α is whatever gives the blended shape that height.
 */
export function windSeaParameters(
  windSpeed: number,
  fetchMeters: number,
  gravity: number,
  tmaDepth?: number,
): WindSeaParameters {
  const U = Math.max(windSpeed, 0.5);
  const g = gravity;
  const depthFactor = (w: number) =>
    tmaDepth !== undefined ? kitaigorodskiiFactor(w, tmaDepth, g) : 1;
  const heightOf = (omegaPeak: number, alpha: number, gamma: number) =>
    4 *
    Math.sqrt(
      zerothMoment((w) => alpha * jonswapShape(w, omegaPeak, gamma, g) * depthFactor(w), omegaPeak),
    );
  const wpFull = (0.877 * g) / U;
  const wpFetch = 22 * Math.cbrt((g * g) / (U * fetchMeters));
  const fullyDeveloped = wpFetch <= wpFull;
  const omegaPeak = Math.max(wpFetch, wpFull);
  const hsFull = heightOf(wpFull, 0.0081, 1);
  const hsFetch = fullyDeveloped
    ? hsFull
    : heightOf(wpFetch, 0.076 * Math.pow((U * U) / (fetchMeters * g), 0.22), 3.3);
  const t = Math.min(1, Math.max(0, (wpFetch / wpFull - 1) / (GAMMA_BLEND_END - 1)));
  const gamma = 1 + 2.3 * t * t * (3 - 2 * t);
  const { hs, tp } = capWindSeaHeight(Math.min(hsFetch, hsFull), (2 * Math.PI) / omegaPeak);
  const unit = heightOf((2 * Math.PI) / tp, 1, gamma);
  return {
    hs,
    tp,
    gamma,
    fullyDeveloped,
    alpha: unit > 0 ? (hs / unit) ** 2 : 0,
    omegaPeak: (2 * Math.PI) / tp,
  };
}
