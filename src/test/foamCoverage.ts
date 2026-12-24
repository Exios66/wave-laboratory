/**
 * Share of the sea surface the renderer draws white, for a weather sea raised by a mean wind u10
 * over 200 km: the CPU mirror of the foam-map injection (FOAM_SIM_FRAG) and of OCEAN_FRAG's
 * whitecap composition, applied to the exact h₀ the renderer is given. Test helper for the
 * Monahan calibration.
 */
import { FFT } from '../ocean/fft';
import { buildGpuOceanData } from '../ocean/gpuData';
import { WEATHER_SEA_FETCH_KM } from '../ocean/seaAgreement';
import type { WaveSystem } from '../schema/experiment';
import { evolveSpectra } from '../render/ocean/evolve';
import {
  FOAM_MARGIN,
  FOAM_TAU,
  foamDecay,
  foamInject,
  foamShares,
  MAX_FOAM_CASCADES,
  whitecapGate,
} from '../render/ocean/foamSim';
import { FOAM_STRETCH_FLOOR, WHITECAP_CAL, type WhitecapCal } from '../render/ocean/foamGate';
import { whitecapFraction } from '../weather/weather';
import { env } from './fixtures';

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const GRID = { low: 64, medium: 128, high: 256, ultra: 512 } as const;
/** Foam maps and detail cascades per quality, as LabRenderer's BUDGET sets them. */
const BUDGET = {
  low: { foam: 0, detail: 3 },
  medium: { foam: 1, detail: 4 },
  high: { foam: 2, detail: 4 },
  ultra: { foam: 3, detail: 4 },
} as const;
export type FoamQuality = keyof typeof GRID;

/** One cascade at one instant: its slope terms, height and (if mapped) foam map. */
interface CascadeFrame {
  dDxdx: Float64Array;
  dDydy: Float64Array;
  eta: Float64Array;
  foam: Float64Array | null;
}

interface CascadeState {
  size: number;
  n: number;
  share: number;
  margin: number;
  /** One frame per snapshot time. */
  frames: CascadeFrame[];
}

/**
 * Spin a weather sea raised by u10 over 200 km up, stepping every `dt` s as the renderer's foam
 * maps are, and keep every cascade's slope terms and height (the slope pass differentiates the
 * displacement by central differences in texel space), plus the foam map of the first `maps`
 * cascades, at each of the snapshot `times`.
 */
function spinUp(
  u10: number,
  quality: FoamQuality,
  maps: number,
  times: number[],
  dt: number,
  cal: WhitecapCal,
) {
  const n = GRID[quality];
  const e = env({ windSpeed: u10, depth: 4000 });
  const sea: WaveSystem = {
    id: 'weather-sea',
    name: 'Weather sea',
    kind: 'wind',
    enabled: true,
    directionDeg: 270,
    followWeather: true,
    windSpeed: u10,
    fetchKm: WEATHER_SEA_FETCH_KM,
    spreading: { model: 'mitsuyasu', s: 10 },
    seed: 1234,
  };
  const data = buildGpuOceanData([sea], e, quality);
  const whitecap = whitecapFraction(u10);
  const shares = foamShares(data.cascades.slice(0, MAX_FOAM_CASCADES).map((c) => c.slopeVariance));
  const fft = new FFT(n);
  const height = new Float64Array(2 * n * n);
  const disp = new Float64Array(2 * n * n);
  const steps = times.map((t) => Math.round(t / dt));
  const states: CascadeState[] = data.cascades.map((c, i) => {
    const mapped = i < maps && c.variance > 0;
    const share = shares[i] ?? 1;
    const margin = FOAM_MARGIN[i] ?? 0;
    const gate = whitecapGate(whitecap, 0, share, margin, cal);
    const cascadeHs = Math.max(4 * Math.sqrt(c.variance), 0.05);
    const decay = foamDecay(dt, FOAM_TAU[i] ?? FOAM_TAU[FOAM_TAU.length - 1]!);
    const st: CascadeState = { size: c.size, n, share, margin, frames: [] };
    const foam = mapped ? new Float64Array(n * n) : null;
    const inv2dx = n / (2 * c.size);
    const step = (t: number, keep: boolean) => {
      const ev = evolveSpectra(c.h0, n, c.size, t, e.depth, e.choppiness);
      height.set(ev.height);
      disp.set(ev.packedDisp);
      fft.inverse2D(height);
      fft.inverse2D(disp); // real part Dx, imaginary part Dy
      const fr: CascadeFrame = {
        dDxdx: new Float64Array(n * n),
        dDydy: new Float64Array(n * n),
        eta: new Float64Array(n * n),
        foam: null,
      };
      for (let iy = 0; iy < n; iy++) {
        const up = ((iy + 1) % n) * n;
        const down = ((iy + n - 1) % n) * n;
        for (let ix = 0; ix < n; ix++) {
          const p = iy * n + ix;
          const right = iy * n + ((ix + 1) % n);
          const left = iy * n + ((ix + n - 1) % n);
          fr.dDxdx[p] = (disp[2 * right]! - disp[2 * left]!) * inv2dx;
          fr.dDydy[p] = (disp[2 * (up + ix) + 1]! - disp[2 * (down + ix) + 1]!) * inv2dx;
          fr.eta[p] = height[2 * p]!;
          if (foam) {
            const jac = (1 + fr.dDxdx[p]!) * (1 + fr.dDydy[p]!);
            const onCrest = smoothstep(-0.15, 0.45, fr.eta[p]! / cascadeHs);
            foam[p] = Math.max(foam[p]! * decay, foamInject(jac, gate, share, onCrest));
          }
        }
      }
      if (keep) {
        fr.foam = foam ? foam.slice() : null;
        st.frames.push(fr);
      }
    };
    if (foam) {
      const last = Math.max(...steps);
      for (let k = 0; k <= last; k++) step(k * dt, steps.includes(k));
    } else for (const k of steps) step(k * dt, true);
    return st;
  });
  return { states, whitecap, hs: Math.max(data.hs, 0.05) };
}

/** Periodic bilinear sample of an n×n texel field covering `size` metres (texel centres at i·dx). */
function bilinear(f: Float64Array, n: number, size: number, x: number, y: number): number {
  const u = ((((x / size) * n) % n) + n) % n;
  const v = ((((y / size) * n) % n) + n) % n;
  const i0 = Math.floor(u);
  const j0 = Math.floor(v);
  const fx = u - i0;
  const fy = v - j0;
  const i1 = (i0 + 1) % n;
  const j1 = (j0 + 1) % n;
  return (
    (f[j0 * n + i0]! * (1 - fx) + f[j0 * n + i1]! * fx) * (1 - fy) +
    (f[j1 * n + i0]! * (1 - fx) + f[j1 * n + i1]! * fx) * fy
  );
}

/** Snapshot times, s: after a 10 s spin-up (twice the longest foam lifetime), every 3 s. */
export const COVERAGE_TIMES: readonly number[] = [10, 13, 16, 19, 22, 25, 28, 31];

/**
 * Share of the sea surface the renderer draws white (foam above ½) at `quality`, averaged over
 * the snapshot `times` (one instant is noisy: wave groups come and go): the CPU mirror of
 * OCEAN_FRAG's whitecap composition. The cascades with foam maps (per the quality budget)
 * combine as 1 − Π(1 − fᵢ), the next ones break instantaneously (the third at ×0.8), left-behind
 * foam thins to FOAM_STRETCH_FLOOR where the whole surface stretches (J from 0.8 to 1.15), and
 * crests breaking this instant (the whole-sea gate on the total Jacobian) show at once. Without
 * maps (Low) the whole-sea gate alone. Sampled at `samples`² points on an irregular world grid
 * over 512 m.
 */
export function drawnFoamCoverage(
  u10: number,
  quality: FoamQuality = 'high',
  times: readonly number[] = COVERAGE_TIMES,
  dt = 0.25,
  samples = 300,
  cal: WhitecapCal = WHITECAP_CAL[quality],
): number {
  const budget = BUDGET[quality];
  const { states, whitecap, hs } = spinUp(u10, quality, budget.foam, [...times], dt, cal);
  const count = Math.min(states.length, budget.detail);
  const wholeGate = whitecapGate(whitecap, 0, 1, 0, cal);
  // An irrational spacing keeps the points from locking onto the small cascades' tiles.
  const spacing = 512 / samples / 1.00731;
  let white = 0;
  for (let k = 0; k < times.length; k++) {
    for (let a = 0; a < samples; a++) {
      for (let b = 0; b < samples; b++) {
        const x = 3.17 + a * spacing + 0.29 * spacing * Math.sin(b * 1.7);
        const y = 5.41 + b * spacing + 0.31 * spacing * Math.cos(a * 2.3);
        let sxx = 0;
        let syy = 0;
        let eta = 0;
        const jacs: number[] = [];
        for (let i = 0; i < count; i++) {
          const st = states[i]!;
          const fr = st.frames[k]!;
          const dxx = bilinear(fr.dDxdx, st.n, st.size, x, y);
          const dyy = bilinear(fr.dDydy, st.n, st.size, x, y);
          sxx += dxx;
          syy += dyy;
          eta += bilinear(fr.eta, st.n, st.size, x, y);
          jacs.push((1 + dxx) * (1 + dyy));
        }
        const jacobian = (1 + sxx) * (1 + syy);
        const onCrest = smoothstep(-0.15, 0.45, eta / Math.max(hs, 0.3));
        const instant = foamInject(jacobian, wholeGate, 1, onCrest);
        let foamAcc = instant;
        if (budget.foam > 0) {
          let acc = 0;
          for (let i = 0; i < Math.min(MAX_FOAM_CASCADES, count); i++) {
            const st = states[i]!;
            const map = st.frames[k]!.foam;
            const weight = i === 2 ? 0.8 : 1;
            let f: number;
            if (map) f = bilinear(map, st.n, st.size, x, y);
            else if (i > 0)
              f = foamInject(
                jacs[i]!,
                whitecapGate(whitecap, 0, st.share, st.margin, cal),
                st.share,
                onCrest,
              );
            else continue;
            acc = 1 - (1 - acc) * (1 - f * weight);
          }
          const stretch = 1 - smoothstep(0.8, 1.15, jacobian);
          acc *= FOAM_STRETCH_FLOOR + (1 - FOAM_STRETCH_FLOOR) * stretch;
          foamAcc = Math.max(acc, instant);
        }
        if (foamAcc > 0.5) white++;
      }
    }
  }
  return white / (samples * samples * times.length);
}
