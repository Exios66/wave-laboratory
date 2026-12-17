import { describe, expect, it } from 'vitest';
import { env, jonswap } from '../test/fixtures';
import { weatherFollowingSea } from './seaAgreement';
import { makeSpectrum, zerothMoment } from './spectra';
import {
  LONG_SWELL_COMPONENTS,
  LONG_SWELL_TP,
  propagationAngleFromBearing,
  resolveSea,
} from './systems';

const swell = (tp: number, seed = 7) =>
  jonswap(3, tp, { id: 'swell', name: 'Swell', swell: true, seed, directionDeg: 240 });

describe('long swells drawn analytically', () => {
  it('a swell with Tp ≥ 18 s becomes analytic waves; a shorter one stays spectral', () => {
    expect(LONG_SWELL_TP).toBe(18);
    const long = resolveSea([swell(20)], env());
    expect(long.spectral).toHaveLength(0);
    expect(long.regular).toHaveLength(LONG_SWELL_COMPONENTS);
    expect(LONG_SWELL_COMPONENTS).toBe(12);
    expect(long.regular.every((r) => !r.stokes && !r.group)).toBe(true);

    const short = resolveSea([swell(17.9)], env());
    expect(short.spectral).toHaveLength(1);
    expect(short.regular).toHaveLength(0);
  });

  it('a long wind sea (not marked swell) stays spectral', () => {
    const sea = resolveSea([jonswap(3, 20)], env());
    expect(sea.spectral).toHaveLength(1);
    expect(sea.regular).toHaveLength(0);
  });

  it('the components carry the spectrum’s energy', () => {
    const e = env();
    const sea = resolveSea([swell(20)], e);
    const spectrum = makeSpectrum({
      shape: 'jonswap',
      hs: 3,
      tp: 20,
      gamma: 3.3,
      gravity: e.gravity,
      swell: true,
      ...(e.depth < 1000 ? { tmaDepth: e.depth } : {}),
    });
    const m0 = zerothMoment((w) => spectrum.density(w), spectrum.omegaPeak);
    const energy = sea.regular.reduce((s, r) => s + (r.amplitude * r.amplitude) / 2, 0);
    expect(Math.abs(energy / m0 - 1)).toBeLessThan(0.02);
  });

  it('are repeatable for a seed and change with it', () => {
    const a = resolveSea([swell(20, 7)], env()).regular;
    const b = resolveSea([swell(20, 7)], env()).regular;
    const c = resolveSea([swell(20, 8)], env()).regular;
    expect(b).toEqual(a);
    expect(c.map((r) => r.phase)).not.toEqual(a.map((r) => r.phase));
  });

  it('travel, on average, in the swell’s direction', () => {
    const sea = resolveSea([swell(20)], env());
    let sx = 0;
    let sy = 0;
    for (const r of sea.regular) {
      sx += r.amplitude * r.dirX;
      sy += r.amplitude * r.dirY;
    }
    const theta0 = propagationAngleFromBearing(240);
    let diff = Math.atan2(sy, sx) - theta0;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    expect(Math.abs(diff)).toBeLessThan((2 * Math.PI) / 180);
  });

  it('spread across directions rather than marching as one long crest', () => {
    const sea = resolveSea([swell(20)], env());
    const dirs = new Set(sea.regular.map((r) => Math.atan2(r.dirY, r.dirX).toFixed(4)));
    expect(dirs.size).toBeGreaterThan(6);
  });
});

describe('a wind sea in still air', () => {
  it('raises nothing, so a glassy calm stays glassy', () => {
    const follower = weatherFollowingSea();
    expect(resolveSea([follower], env({ windSpeed: 0 })).spectral).toHaveLength(0);
    expect(
      resolveSea([{ ...follower, followWeather: false, windSpeed: 0 }], env()).spectral,
    ).toHaveLength(0);
    // Any breath of wind still raises its (tiny) sea.
    expect(resolveSea([follower], env({ windSpeed: 0.3 })).spectral).toHaveLength(1);
  });
});
