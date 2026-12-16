/**
 * Pure rules for how a coast changes the height of the sea (height only: wavelengths and
 * directions stay the open sea's). See docs/PHYSICS.md, "Coast".
 */
import { groupVelocity, wavenumberOf } from '../dispersion';

/** Depth-limited breaking: the significant height in water of depth h stays under 0.55·h. */
export const BREAKING_RATIO = 0.55;

function cg(period: number, depth: number, g: number): number {
  const p = { gravity: g, depth, tensionOverDensity: 0 };
  return groupVelocity(wavenumberOf((2 * Math.PI) / period, p), p);
}

/**
 * Shoaling coefficient K_s = √(c_g(refDepth) / c_g(depth)) for waves of `period` [s] coming from
 * the open sea's depth `refDepth` [m] into water `depth` [m] deep: exactly 1 where the water is
 * as deep as the open sea or deeper.
 */
export function shoalingCoefficient(
  period: number,
  depth: number,
  refDepth: number,
  g: number,
): number {
  if (!(depth < refDepth) || !(period > 0)) return 1;
  return Math.sqrt(cg(period, refDepth, g) / cg(period, Math.max(depth, 0.05), g));
}

/**
 * Largest significant height [m] water `depth` [m] deep carries: 0.55·h, raised by however much
 * the open sea's own height `hsOpen` [m] already exceeds that at the experiment's depth
 * `envDepth`, so a shallow experiment's sea is never cut where nothing is shallower.
 */
export function breakingLimit(depth: number, hsOpen: number, envDepth: number): number {
  return BREAKING_RATIO * depth + Math.max(0, hsOpen - BREAKING_RATIO * envDepth);
}

/** Width [m] over which a shadow edge blurs, `distance` [m] past the obstacle: √(λs/2). */
export function diffractionWidth(wavelength: number, distance: number): number {
  return Math.sqrt((Math.max(wavelength, 0) * Math.max(distance, 0)) / 2);
}

/**
 * Share of a sheltered wave's height the wind `wind` [m/s] rebuilds `distance` [m] downwind of the
 * coast: 1 − exp(−s / 20λ) for waves the wind still feeds (phase speed under 1.2·U), else none.
 */
export function windRegrowth(
  distance: number,
  wavelength: number,
  phaseSpeed: number,
  wind: number,
): number {
  if (!(wind > 0) || !(wavelength > 0) || phaseSpeed >= 1.2 * wind) return 0;
  return 1 - Math.exp(-Math.max(distance, 0) / (20 * wavelength));
}
