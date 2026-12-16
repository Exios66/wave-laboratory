/**
 * Rainbows: the colour of the bow at an angle from the antisolar point, and how strongly the sun
 * can draw one. The primary bow spans 40.6°–42.4° with red outermost; the secondary 50.2°–53.6°,
 * fainter, with the colours reversed; between them lies Alexander's dark band. The same function
 * is written into the rain curtain shader (`RAINBOW_GLSL`) from these constants, so the picture
 * and the tests cannot drift apart.
 */

/** Bands in degrees from the antisolar point: [inner, outer]. */
export const RAINBOW = {
  primary: [40.6, 42.4] as const,
  secondary: [50.2, 53.6] as const,
};

/** The secondary bow's brightness relative to the primary. */
const SECONDARY_GAIN = 0.43;
/** Width of each colour's lobe across a band (fraction of the band). */
const LOBE = 0.2;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Spectrum across a band, t = 0 violet to t = 1 red, faded in and out just past the band's
 * edges (zero beyond 0.1 of a band width outside them).
 */
function spectrum(t: number, gain: number, out: [number, number, number]): void {
  if (t <= -0.1 || t >= 1.1) return;
  const env = gain * smoothstep(-0.1, 0.1, t) * (1 - smoothstep(0.9, 1.1, t));
  const lobe = (c: number) => Math.exp(-(((t - c) / LOBE) ** 2));
  out[0] += env * lobe(0.85);
  out[1] += env * lobe(0.5);
  out[2] += env * lobe(0.15);
}

/** Colour of the bow at `angleDeg` from the antisolar point (linear RGB, 0 outside the bows). */
export function rainbowColor(
  angleDeg: number,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  const [p0, p1] = RAINBOW.primary;
  const [s0, s1] = RAINBOW.secondary;
  spectrum((angleDeg - p0) / (p1 - p0), 1, out);
  // Reversed: red on the inner edge.
  spectrum(1 - (angleDeg - s0) / (s1 - s0), SECONDARY_GAIN, out);
  return out;
}

/**
 * How strongly the sun draws a bow (0–1): it must be up (fading in over the first 8°), below
 * 42° (fading out from 34°; above 42° the whole primary bow lies below the horizon) and not
 * hidden by thick cloud (fading out from 0.6 to 0.85 cover). The fades are wide enough that the
 * bow never jumps by more than a tenth between half-degree steps of the sun.
 */
export function rainbowStrength(sunElevationDeg: number, cloud: number): number {
  return (
    smoothstep(0, 8, sunElevationDeg) *
    (1 - smoothstep(34, 42, sunElevationDeg)) *
    (1 - smoothstep(0.6, 0.85, cloud))
  );
}

const f = (v: number) => v.toFixed(2);

/** `vec3 rainbowColor(float angleDeg)` for shaders, from the same constants as above. */
export const RAINBOW_GLSL = /* glsl */ `
vec3 rainbowSpectrum(float t, float gain) {
  if (t <= -0.1 || t >= 1.1) return vec3(0.0);
  float env = gain * smoothstep(-0.1, 0.1, t) * (1.0 - smoothstep(0.9, 1.1, t));
  vec3 d = (vec3(t) - vec3(0.85, 0.5, 0.15)) / ${f(LOBE)};
  return env * exp(-d * d);
}
vec3 rainbowColor(float angleDeg) {
  return rainbowSpectrum((angleDeg - ${f(RAINBOW.primary[0])}) / (${f(RAINBOW.primary[1])} - ${f(RAINBOW.primary[0])}), 1.0)
    + rainbowSpectrum(1.0 - (angleDeg - ${f(RAINBOW.secondary[0])}) / (${f(RAINBOW.secondary[1])} - ${f(RAINBOW.secondary[0])}), ${f(SECONDARY_GAIN)});
}
`;
