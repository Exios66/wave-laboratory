import { describe, expect, it } from 'vitest';
import { env, jonswap } from '../../test/fixtures';
import { buildCascadeSpectrum, cascadeSpecs, PHYSICS_GRID } from '../cascades';
import { LONG_SWELL_COMPONENTS, resolveSea } from '../systems';
import { coastBands, regularBand } from './bands';

const e = env();

function bandsFor(...waves: Parameters<typeof resolveSea>[0]) {
  const sea = resolveSea(waves, e);
  const cascades = cascadeSpecs().map((s) =>
    buildCascadeSpectrum(s, PHYSICS_GRID, sea.spectral, sea.dispersion),
  );
  return { sea, cascades, bands: coastBands(cascades, sea.regular, e.depth, e.gravity) };
}

describe('coast bands', () => {
  it('describe a Tp 10 s sea by its period and direction', () => {
    // Coming from 270° (west): travelling toward 90° (east), +x in world coordinates.
    const { bands } = bandsFor(jonswap(3, 10));
    const peak = bands.reduce((a, b) => (b.energy > a.energy ? b : a));
    expect(Math.abs(peak.period - 10) / 10).toBeLessThanOrEqual(0.15);
    const off = Math.abs(Math.atan2(peak.dirY, peak.dirX)) * (180 / Math.PI);
    expect(off).toBeLessThanOrEqual(5);
    expect(bands.reduce((a, b) => a + b.energy, 0)).toBeCloseTo(1, 9);
    for (const b of bands) expect(b.wavelength).toBeGreaterThan(0);
  });

  it('give an empty cascade no energy and no NaN', () => {
    const sea = resolveSea([], e);
    const spec = cascadeSpecs()[3]!;
    const empty = buildCascadeSpectrum(spec, 64, sea.spectral, sea.dispersion);
    const [band] = coastBands([empty], [], e.depth, e.gravity);
    expect(band).toEqual({
      period: 1,
      wavelength: expect.any(Number),
      dirX: 1,
      dirY: 0,
      energy: 0,
    });
    expect(Number.isFinite(band!.wavelength)).toBe(true);
    const { bands } = bandsFor();
    for (const b of bands) expect(Object.values(b).every(Number.isFinite)).toBe(true);
  });

  it('put a long swell’s analytic waves in the longest-period band', () => {
    const swell = jonswap(1.5, 18, { id: 'swell', swell: true, directionDeg: 200 });
    const sea = bandsFor(jonswap(3, 8));
    const both = bandsFor(jonswap(3, 8), swell);
    expect(both.sea.regular.filter((w) => w.swellOf === 'swell')).toHaveLength(
      LONG_SWELL_COMPONENTS,
    );
    const longest = both.bands.reduce((a, b, i) => (b.period > both.bands[a]!.period ? i : a), 0);
    expect(regularBand(18, both.bands)).toBe(longest);
    const total = (r: typeof sea) =>
      r.cascades.reduce((a, c) => a + c.variance, 0) +
      r.sea.regular.reduce((a, w) => a + (w.amplitude * w.amplitude) / 2, 0);
    const held = (r: typeof sea) => r.bands[longest]!.energy * total(r);
    const swellVariance = both.sea.regular.reduce((a, w) => a + (w.amplitude * w.amplitude) / 2, 0);
    expect(held(both) - held(sea)).toBeCloseTo(swellVariance, 9);
  });

  it('pick band 0 when no band has energy', () => {
    expect(regularBand(12, [])).toBe(0);
  });
});
