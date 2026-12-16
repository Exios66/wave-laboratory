import { describe, expect, it } from 'vitest';
import SHADER_SOURCE from './shaders.ts?raw';
import {
  RIPPLE_ROUGHNESS_GLSL,
  rippleRoughness,
  SUBGRID_SLOPE_VARIANCE_GLSL,
  subgridSlopeVariance,
} from './calmWater';

const before = {
  rough: (u: number) => Math.min(2.5, Math.max(0.2, 0.35 + 0.05 * u)),
  mss: (u: number) => 0.002 + 0.0011 * u,
};
const winds = Array.from({ length: 301 }, (_, i) => i * 0.1);

describe('a windless sea goes glassy', () => {
  it('has no ripples without wind, and the same as before from 3 m/s', () => {
    expect(rippleRoughness(0)).toBe(0);
    for (const u of [3, 5, 12, 30]) expect(rippleRoughness(u)).toBeCloseTo(before.rough(u), 12);
  });

  it('keeps a small residual slope variance without wind, and the same as before from 3 m/s', () => {
    expect(subgridSlopeVariance(0)).toBeCloseTo(0.0008, 12);
    for (const u of [3, 5, 12, 30]) expect(subgridSlopeVariance(u)).toBeCloseTo(before.mss(u), 12);
  });

  it('rises smoothly with the wind', () => {
    for (let i = 1; i < winds.length; i++) {
      const a = winds[i - 1]!;
      const b = winds[i]!;
      expect(rippleRoughness(b)).toBeGreaterThanOrEqual(rippleRoughness(a));
      expect(subgridSlopeVariance(b)).toBeGreaterThanOrEqual(subgridSlopeVariance(a));
      expect(rippleRoughness(b) - rippleRoughness(a)).toBeLessThan(0.05);
      expect(subgridSlopeVariance(b) - subgridSlopeVariance(a)).toBeLessThan(2e-4);
    }
  });

  it('is what the ocean shader draws', () => {
    expect(SHADER_SOURCE).toContain('RIPPLE_ROUGHNESS_GLSL');
    expect(SHADER_SOURCE).toContain('SUBGRID_SLOPE_VARIANCE_GLSL');
    expect(RIPPLE_ROUGHNESS_GLSL).toBe(
      'smoothstep(0.0, 3.0, uWind) * clamp(0.35 + uWind * 0.05, 0.2, 2.5)',
    );
    expect(SUBGRID_SLOPE_VARIANCE_GLSL).toBe('mix(0.0008, 0.002, smoothstep(0.0, 3.0, uWind))');
  });
});
