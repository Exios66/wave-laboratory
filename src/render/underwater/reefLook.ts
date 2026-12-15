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

// --- Sand, shallows and kelp (Task 5) -------------------------------------------------------

const fract = (x: number) => x - Math.floor(x);

/** TS twin of `uwHash` in uwMaterials.ts. */
function uwHash(x: number, y: number): number {
  let a = fract(x * 0.1031);
  let b = fract(y * 0.1031);
  let c = fract(x * 0.1031);
  const d = a * b + b * c + c * a; // dot(p3, p3.yzx) without the offset
  const k = d + 33.33 * (a + b + c);
  a += k;
  b += k;
  c += k;
  return fract((a + b) * c);
}

/** TS twin of `uwNoise`: smooth value noise in [0, 1]. */
function uwNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const h00 = uwHash(ix, iy);
  const h10 = uwHash(ix + 1, iy);
  const h01 = uwHash(ix, iy + 1);
  const h11 = uwHash(ix + 1, iy + 1);
  const top = h00 + (h10 - h00) * ux;
  const bot = h01 + (h11 - h01) * ux;
  return top + (bot - top) * uy;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Pale pink of crushed coral and shell on the sand (multiplier). */
const SAND_PINK: [number, number, number] = [1.16, 1.0, 1.04];
/** A green film of diatoms and algae over still sand. */
const SAND_GREEN: [number, number, number] = [0.92, 1.12, 0.94];
/** Darker coral rubble. */
const SAND_RUBBLE: [number, number, number] = [0.8, 0.79, 0.82];

/**
 * Multiplier [0.75, 1.25] per channel on the sand colour at world (`x`, `y`) [m]: patches about
 * 30 m across of pale-pink coral sand, a green algal film and darker rubble. GLSL twin `uwSandPatch`.
 */
export function sandPatch(x: number, y: number): [number, number, number] {
  const a = uwNoise(x / 30, y / 30);
  const b = uwNoise((x / 30) * 1.7 + 5.1, (y / 30) * 1.7 - 2.3);
  const wPink = smooth(0.62, 0.8, a);
  const wGreen = smooth(0.6, 0.78, b) * (1 - wPink);
  const wRubble = 1 - smooth(0.15, 0.3, a);
  const out: [number, number, number] = [1, 1, 1];
  for (let c = 0; c < 3; c++) {
    let m = 1 + (SAND_PINK[c]! - 1) * wPink;
    m += (SAND_GREEN[c]! - m) * wGreen;
    m += (SAND_RUBBLE[c]! - m) * wRubble;
    out[c] = m;
  }
  return out;
}

/** Caustic brightness multiplier on a floor `depth` [m] down: 1.6 at the surface, 1 from 30 m. */
export function shallowCaustic(depth: number): number {
  return 1 + 0.6 * (1 - smooth(0, 30, depth));
}

/** Kelp on rock grows tall and golden-olive (giant kelp holdfasts need rock); on sand, unchanged. */
export function kelpLook(rocky: boolean): { scale: number; rgb: [number, number, number] } {
  return rocky ? { scale: 1.5, rgb: [1.3, 1.12, 0.55] } : { scale: 1, rgb: [1, 1, 1] };
}

/** GLSL twins of `sandPatch` and `shallowCaustic` (need `uwNoise`, from the UW_DETAIL prelude). */
export const SAND_GLSL = /* glsl */ `
vec3 uwSandPatch(vec2 p) {
  float a = uwNoise(p / 30.0);
  float b = uwNoise(p / 30.0 * 1.7 + vec2(5.1, -2.3));
  float wPink = smoothstep(0.62, 0.8, a);
  float wGreen = smoothstep(0.6, 0.78, b) * (1.0 - wPink);
  float wRubble = 1.0 - smoothstep(0.15, 0.3, a);
  vec3 m = mix(vec3(1.0), vec3(${SAND_PINK.map((v) => v.toFixed(2)).join(', ')}), wPink);
  m = mix(m, vec3(${SAND_GREEN.map((v) => v.toFixed(2)).join(', ')}), wGreen);
  return mix(m, vec3(${SAND_RUBBLE.map((v) => v.toFixed(2)).join(', ')}), wRubble);
}
float uwShallowCaustic(float depth) {
  return 1.0 + 0.6 * (1.0 - smoothstep(0.0, 30.0, depth));
}
`;
