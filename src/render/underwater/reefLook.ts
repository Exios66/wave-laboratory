/**
 * The reef's heightened look on High and Ultra (`UW_VIVID` in `UnderwaterPass`): an earthly
 * absorption model with a diver's eye. Near the camera the grade white-balances toward the water's
 * own tint, as a diver's eye and a camera with a red filter do, so the reef's reds and oranges
 * survive the first metres; colour holds in the deep; far water fades to a saturated blue rather
 * than grey; and sunlit shallows turn turquoise.
 */

export interface VividGrade {
  /** Per-channel gain on near objects, ≥ 1 (the white balance), red, green, blue. */
  gain: [number, number, number];
  /** Distance [m] over which the gain falls off (e-folding). */
  nearRange: number;
  /** Final colour saturation (replaces the base depth grade's). */
  saturation: number;
  /** Saturation of the in-scattered veil the far water fades to. */
  veilSaturation: number;
  /** Turquoise of sunlit shallows (linear RGB, luminance-matched in the shader). */
  shallowTint: [number, number, number];
  /** How far the veil leans toward the turquoise (0–1). */
  shallowMix: number;
  /** Glow-night strength 0–1, passed through to the shader. */
  glow: number;
}

/** The path [m] the white balance is set for: a typical diver-to-reef distance. */
const BALANCE_PATH = 6;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Strength of the reef's own light at a daylight 0–1 and glow-night bloom 0–1: nothing by day
 * (daylight ≥ 0.6), rising through dusk to 0.6 at night, and up to 2.2 in a full bloom. Corals
 * fluoresce under the blue dusk light and the tips of fans, anemones and soft corals carry
 * luminous plankton; the shader multiplies each vertex's `aGlow` colour by it.
 */
export function reefGlow(daylight: number, bloom: number): number {
  return smoothstep(0.6, 0.1, daylight) * (0.6 + 1.6 * clamp(bloom, 0, 1));
}

/** The heightened grade at an eye depth [m], daylight 0–1 and glow-night strength 0–1. */
export function vividGrade(
  kd: readonly [number, number, number],
  depth: number,
  daylight: number,
  glow: number,
): VividGrade {
  const d = Math.max(0, depth);
  const t = kd.map((k) => Math.exp(-k * BALANCE_PATH));
  const gain = t.map((ti) => clamp(Math.pow(t[1]! / ti, 0.6), 1, 3)) as [number, number, number];
  return {
    gain,
    nearRange: 15,
    saturation: 1 - 0.15 * (1 - Math.exp(-d / 25)),
    veilSaturation: 1.25,
    shallowTint: [0.1, 0.78, 0.82],
    shallowMix: 0.35 * Math.exp(-d / 12) * clamp(daylight, 0, 1),
    glow,
  };
}
