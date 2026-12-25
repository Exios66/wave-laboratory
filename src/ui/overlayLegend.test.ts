import { describe, expect, it } from 'vitest';
import { BREAKING_JACOBIAN } from '../ocean/overlays';
import { legendSpec, sectionLegend } from './overlayLegend';

const sea = { hs: 2, rho: 1025, g: 9.80665 };

describe('overlay legends', () => {
  it('state quantity, unit and range in text for every overlay', () => {
    for (const mode of [
      'height',
      'steepness',
      'foam',
      'jacobian',
      'velocity',
      'pressure',
      'energy',
    ] as const) {
      const spec = legendSpec(mode, { ...sea, depth: 0 });
      expect(spec.title.length).toBeGreaterThan(3);
      expect(spec.ticks.length).toBeGreaterThanOrEqual(3);
      expect(spec.note.length).toBeGreaterThan(10);
    }
  });

  it('scales velocity, pressure and energy with Hs and says so', () => {
    const calm = legendSpec('pressure', { ...sea, hs: 1, depth: 0 });
    const rough = legendSpec('pressure', { ...sea, hs: 4, depth: 0 });
    expect(rough.ticks.at(-1)).not.toBe(calm.ticks.at(-1));
    expect(calm.ticks.at(-1)).toMatch(/kPa/);
    expect(legendSpec('velocity', { ...sea, depth: 0 }).ticks.at(-1)).toMatch(/m\/s/);
    expect(legendSpec('energy', { ...sea, depth: 0 }).ticks.at(-1)).toMatch(/J\/m²/);
    expect(legendSpec('velocity', { ...sea, depth: 0 }).note).toMatch(/H_s/);
  });

  it('names the depth of the pressure overlay and the instantaneous energy', () => {
    expect(legendSpec('pressure', { ...sea, depth: 5 }).title).toMatch(/at 5 m/);
    expect(legendSpec('pressure', { ...sea, depth: 2.5 }).title).toMatch(/at 2\.5 m/);
    expect(legendSpec('energy', { ...sea, depth: 0 }).note).toMatch(/instantaneous/i);
  });

  it('gives the cross-section the ranges its face is coloured by', () => {
    const input = { hs: 2, rho: 1025, g: 9.81 };
    // Top of the scale: the pressure under 0.75 H_s of water, 15.1 kPa.
    expect(sectionLegend('pressure', input).ticks).toEqual(['−15.1 kPa', '0', '+15.1 kPa']);
    expect(sectionLegend('speed', input).ticks.at(-1)).toMatch(/^1\.71 m\/s$/);
    // As drawn, when the view says so: in a basin the sea outside has no part in it.
    const drawn = { height: 3, velocity: 4 };
    expect(sectionLegend('pressure', input, drawn).ticks.at(-1)).toBe('+30.2 kPa');
    expect(sectionLegend('speed', input, drawn).ticks.at(-1)).toMatch(/^4(\.0+)? m\/s$/);
  });

  it('explains the breaking flag with its threshold', () => {
    expect(legendSpec('jacobian', { ...sea, depth: 0 }).note).toContain(
      BREAKING_JACOBIAN.toFixed(2),
    );
  });
});
