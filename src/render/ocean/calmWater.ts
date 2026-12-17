/**
 * How the wind roughens the water below what the cascades resolve. Without wind there are no
 * capillary ripples, so a windless sea is glassy: its sun glint is a tight spot and reflections
 * are mirror-sharp. From 3 m/s up both terms are what they always were. The GLSL strings are
 * spliced into OCEAN_FRAG, so the shader and these functions are the same expressions.
 */

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Scale of the close-range ripple texture at wind u [m/s], before gusts and squalls. */
export function rippleRoughness(u: number): number {
  return smoothstep(0, 3, u) * Math.min(2.5, Math.max(0.2, 0.35 + 0.05 * u));
}
export const RIPPLE_ROUGHNESS_GLSL =
  'smoothstep(0.0, 3.0, uWind) * clamp(0.35 + uWind * 0.05, 0.2, 2.5)';

/**
 * Sub-pixel slope variance at wind u [m/s] before gusts: a capillary floor that falls from
 * 0.002 to 0.0008 as the wind dies (long-wave residue and surface films keep it above zero),
 * plus the wind's 0.0011 u.
 */
export function subgridSlopeVariance(u: number): number {
  const t = smoothstep(0, 3, u);
  return 0.0008 + (0.002 - 0.0008) * t + 0.0011 * u;
}
/** The capillary floor of {@link subgridSlopeVariance}; the shader adds the gusty wind term. */
export const SUBGRID_SLOPE_VARIANCE_GLSL = 'mix(0.0008, 0.002, smoothstep(0.0, 3.0, uWind))';
