import { describe, expect, it } from 'vitest';
import {
  ARROW_GRID,
  arrowGeometry,
  arrowGridOrigin,
  arrowLength,
  arrowSpacing,
} from './flowArrows';

describe('flow arrows', () => {
  it('spaces the grid in 1-2-5 steps that grow with the camera distance', () => {
    expect(arrowSpacing(180)).toBe(10);
    expect(arrowSpacing(40)).toBe(2);
    expect(arrowSpacing(700)).toBe(50);
    let last = 0;
    for (let r = 5; r < 3000; r *= 1.07) {
      const s = arrowSpacing(r);
      expect(s).toBeGreaterThanOrEqual(last);
      // The grid always spans the view: at least 1.2 camera distances each way.
      expect((ARROW_GRID / 2) * s).toBeGreaterThan(1.2 * r);
      last = s;
    }
  });

  it('snaps the grid to its spacing, so arrows stay at fixed points of the sea as it moves', () => {
    expect(arrowGridOrigin(13, 10)).toBe(10);
    expect(arrowGridOrigin(16, 10)).toBe(20);
    expect(arrowGridOrigin(-13, 10)).toBe(-10);
  });

  it('makes length proportional to speed up to the top of the colour scale', () => {
    const full = arrowLength(4, 4, 10);
    expect(arrowLength(2, 4, 10)).toBeCloseTo(full / 2);
    expect(arrowLength(9, 4, 10)).toBeCloseTo(full);
    expect(arrowLength(0, 4, 10)).toBe(0);
  });

  it('draws the dark outline before the arrow, one unit long from tail to tip', () => {
    const g = arrowGeometry();
    const along = g.getAttribute('position').array as Float32Array;
    const layer = g.getAttribute('aLayer').array as Float32Array;
    let max = 0;
    for (let i = 0; i < layer.length; i++) if (layer[i] === 1) max = Math.max(max, along[3 * i]!);
    expect(max).toBe(1);
    expect(layer[0]).toBe(0);
    expect(layer[layer.length - 1]).toBe(1);
  });
});
