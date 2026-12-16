/**
 * Share of the sea surface the foam model whitens at an instant, for a weather sea raised by a
 * mean wind u10 over 200 km: the CPU mirror of the foam-map injection (FOAM_SIM_FRAG) applied to
 * the exact h₀ the renderer is given. Test helper for the Monahan calibration.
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
import { whitecapFraction } from '../weather/weather';
import { env } from './fixtures';

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const QUALITY = { 64: 'low', 128: 'medium', 256: 'high', 512: 'ultra' } as const;

/**
 * Fraction of the surface whose foam map is above ½ after `spinUp` seconds of breaking, stepped
 * every `dt` seconds as the renderer's maps are: Monahan's W photographs both the actively
 * breaking crests and the decaying foam they leave. Each cascade's texels give the share of its
 * own period that is white; the cascades tile the sea independently, so a point is clear only
 * if none of them is white there: 1 − Π(1 − cᵢ).
 */
export function foamCoverage(
  u10: number,
  n: 64 | 128 | 256 | 512 = 256,
  spinUp = 12,
  dt = 0.25,
): number {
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
  const data = buildGpuOceanData([sea], e, QUALITY[n]);
  const whitecap = whitecapFraction(u10);
  const cascades = data.cascades.slice(0, MAX_FOAM_CASCADES);
  const shares = foamShares(cascades.map((c) => c.slopeVariance));
  const fft = new FFT(n);
  const height = new Float64Array(2 * n * n);
  const disp = new Float64Array(2 * n * n);
  let clear = 1;
  cascades.forEach((c, i) => {
    if (!(c.variance > 0)) return;
    const share = shares[i] ?? 1;
    const gate = whitecapGate(whitecap, 0, share, FOAM_MARGIN[i] ?? 0);
    const cascadeHs = Math.max(4 * Math.sqrt(c.variance), 0.05);
    const decay = foamDecay(dt, FOAM_TAU[i] ?? FOAM_TAU[FOAM_TAU.length - 1]!);
    const foam = new Float64Array(n * n);
    // The slope pass differentiates the displacement by central differences in texel space.
    const inv2dx = n / (2 * c.size);
    for (let t = 0; t <= spinUp + 1e-9; t += dt) {
      const ev = evolveSpectra(c.h0, n, c.size, t, e.depth, e.choppiness);
      height.set(ev.height);
      disp.set(ev.packedDisp);
      fft.inverse2D(height);
      fft.inverse2D(disp); // real part Dx, imaginary part Dy
      for (let iy = 0; iy < n; iy++) {
        const up = ((iy + 1) % n) * n;
        const down = ((iy + n - 1) % n) * n;
        for (let ix = 0; ix < n; ix++) {
          const p = iy * n + ix;
          const right = iy * n + ((ix + 1) % n);
          const left = iy * n + ((ix + n - 1) % n);
          const dDxdx = (disp[2 * right]! - disp[2 * left]!) * inv2dx;
          const dDydy = (disp[2 * (up + ix) + 1]! - disp[2 * (down + ix) + 1]!) * inv2dx;
          const jac = (1 + dDxdx) * (1 + dDydy);
          const onCrest = smoothstep(-0.15, 0.45, height[2 * p]! / cascadeHs);
          foam[p] = Math.max(foam[p]! * decay, foamInject(jac, gate, share, onCrest));
        }
      }
    }
    let white = 0;
    for (let p = 0; p < n * n; p++) if (foam[p]! > 0.5) white++;
    clear *= 1 - white / (n * n);
  });
  return 1 - clear;
}
