/**
 * The whitecap breaking gate, shared by the foam simulation (foamSim.ts), the CPU mirror the
 * Monahan test uses, and the shaders, which splice these constants into GLSL so the two copies
 * cannot drift. Pure: no Three.js, so shaders.ts can import it without a cycle through foamSim.
 */
import { smoothstep } from '../../core/mathUtil';
import { whitecapFraction } from '../../weather/weather';

/**
 * Breaking gate J < WHITECAP_GATE_BASE + WHITECAP_GATE_SLOPE √W, calibrated with the cascade
 * margins so the foam the view draws for a weather sea at the default (High) quality covers
 * Monahan & O'Muircheartaigh's W(U) within a factor of two from 5 to 25 m/s
 * (src/render/ocean/monahan.test.ts, through the CPU mirror in src/test/foamCoverage.ts).
 */
export const WHITECAP_GATE_BASE = 0.72;
export const WHITECAP_GATE_SLOPE = 0.62;
/** (base, slope) of the breaking gate. */
export type WhitecapCal = readonly [number, number];
/**
 * The gate of each graphics quality: a finer grid folds more and a coarser one less, and each
 * quality keeps a different number of foam maps, so one gate cannot cover the same share of the
 * sea at all of them.
 */
export const WHITECAP_CAL: Readonly<Record<'low' | 'medium' | 'high' | 'ultra', WhitecapCal>> = {
  low: [0.92, 0.35],
  medium: [0.75, 0.7],
  high: [WHITECAP_GATE_BASE, WHITECAP_GATE_SLOPE],
  ultra: [0.69, 0.62],
};
/**
 * Share of left-behind foam that survives where the whole surface is stretching again (J above
 * 1.15); it is all kept where the fine waves still compress the water (J below 0.8). This gives a
 * coarse foam texel its metre-scale structure.
 */
export const FOAM_STRETCH_FLOOR = 0.4;
/** Extra gate inside a squall line, per unit of squall strength. */
export const WHITECAP_GATE_SQUALL = 0.15;
/**
 * Wind [m/s] over which whitecaps start: none below 3 m/s, the full gate from 4.5 m/s. A swell or
 * a steep sea left behind by an earlier wind does not whiten in near-calm air.
 */
export const WHITECAP_ONSET_WIND: readonly [number, number] = [3, 4.5];
const ONSET_W: readonly [number, number] = [
  whitecapFraction(WHITECAP_ONSET_WIND[0]),
  whitecapFraction(WHITECAP_ONSET_WIND[1]),
];

/** A gate far below any Jacobian a drawn sea can reach. */
const NO_BREAKING = -10000;

/** A float literal GLSL ES accepts, with enough digits to round-trip these constants. */
export function glslFloat(x: number): string {
  const s = String(Number(x.toPrecision(9)));
  return /[.e]/.test(s) ? s : `${s}.0`;
}

/**
 * Jacobian below which a cascade breaks. The whole-sea gate 0.62 + 0.45 √W (+ 0.15 in a squall,
 * W = Monahan whitecap fraction), never above 1 (a surface that is not compressed does not
 * break), is the one the instantaneous shader path uses; a cascade with share s of the
 * compression and margin m breaks at 1 − (1 − gate + m) s. Toward the onset wind the gate slides
 * to −1, and at or below it is NO_BREAKING: calm air whitens no sea, however folded.
 */
export function whitecapGate(
  whitecap: number,
  squall: number,
  share: number,
  margin = 0,
  [base, slope]: WhitecapCal = WHITECAP_CAL.high,
): number {
  const w = Math.max(whitecap, 0);
  const gate = Math.min(base + slope * Math.sqrt(w) + WHITECAP_GATE_SQUALL * squall, 1);
  const onset = smoothstep(ONSET_W[0], ONSET_W[1], w);
  if (onset <= 0) return NO_BREAKING;
  return -1 + (2 - (1 - gate + margin) * share) * onset;
}

/** GLSL mirror of {@link whitecapGate}; `uFoamCal` is the quality's {@link WHITECAP_CAL}. */
export const FOAM_GATE_GLSL = /* glsl */ `
uniform vec2 uFoamCal;
float foamGate(float whitecap, float squall, float share, float margin) {
  float w = max(whitecap, 0.0);
  float gate = uFoamCal.x + uFoamCal.y * sqrt(w) + ${glslFloat(WHITECAP_GATE_SQUALL)} * squall;
  gate = min(gate, 1.0);
  float onset = smoothstep(${glslFloat(ONSET_W[0])}, ${glslFloat(ONSET_W[1])}, w);
  if (onset <= 0.0) return ${glslFloat(NO_BREAKING)};
  return -1.0 + (2.0 - (1.0 - gate + margin) * share) * onset;
}
`;
