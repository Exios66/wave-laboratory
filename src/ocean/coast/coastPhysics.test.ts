import { describe, expect, it } from 'vitest';
import {
  BREAKING_RATIO,
  breakingLimit,
  diffractionWidth,
  shoalingCoefficient,
  windRegrowth,
} from './coastPhysics';

const G = 9.81;

describe('shoaling', () => {
  it('follows Green’s law through the group velocity at T = 10 s', () => {
    expect(shoalingCoefficient(10, 4000, 4000, G)).toBe(1);
    expect(shoalingCoefficient(10, 100, 4000, G)).toBeCloseTo(0.9978, 3);
    expect(shoalingCoefficient(10, 30, 4000, G)).toBeCloseTo(0.9165, 3);
    expect(shoalingCoefficient(10, 10, 4000, G)).toBeCloseTo(0.9835, 3);
    expect(shoalingCoefficient(10, 4, 4000, G)).toBeCloseTo(1.1626, 3);
  });

  it('raises a long swell more in shallow water', () => {
    expect(shoalingCoefficient(14, 4, 4000, G)).toBeCloseTo(1.3484, 3);
  });

  it('stays finite in very shallow water and is 1 at or below the open sea’s depth', () => {
    expect(Number.isFinite(shoalingCoefficient(10, 0.2, 4000, G))).toBe(true);
    expect(shoalingCoefficient(10, 5000, 4000, G)).toBe(1);
    expect(shoalingCoefficient(6, 12, 12, G)).toBe(1);
  });
});

describe('breaking', () => {
  it('limits the sea to 0.55 of the depth', () => {
    expect(BREAKING_RATIO).toBe(0.55);
    for (const h of [1, 4, 10]) expect(breakingLimit(h, 3, 4000)).toBe(0.55 * h);
  });

  it('does not cut a shallow experiment’s own sea', () => {
    expect(breakingLimit(12, 8, 12)).toBeGreaterThanOrEqual(8);
  });
});

describe('diffraction and regrowth behind a coast', () => {
  it('spreads the shadow edge over √(λs/2)', () => {
    expect(diffractionWidth(156, 200)).toBeCloseTo(124.9, 1);
  });

  it('lets the wind rebuild short waves but not swell', () => {
    expect(windRegrowth(500, 10, 4, 10)).toBeCloseTo(0.918, 3);
    expect(windRegrowth(500, 156, 15.6, 10)).toBe(0);
    expect(windRegrowth(500, 10, 4, 0)).toBe(0);
  });
});
