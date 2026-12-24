import { describe, expect, it } from 'vitest';
import { COAST_LEAD, coastFocus } from './coastFocus';

describe('coastFocus', () => {
  it('stays at the camera when it looks straight down', () => {
    expect(coastFocus({ x: 40, y: -60 }, { x: 40, y: -60 })).toEqual({ x: 40, y: -60 });
  });

  it('reaches a nearby look-at point exactly', () => {
    expect(coastFocus({ x: 0, y: 0 }, { x: 300, y: 0 })).toEqual({ x: 300, y: 0 });
  });

  it('leads a distant look-at point by no more than the limit, so the near sea keeps its coast', () => {
    const f = coastFocus({ x: 1000, y: 0 }, { x: 1000, y: 9000 });
    expect(f.x).toBeCloseTo(1000);
    expect(f.y).toBeCloseTo(COAST_LEAD);
  });

  it('falls back to the camera when the look-at point is not finite', () => {
    expect(coastFocus({ x: 5, y: 6 }, { x: NaN, y: 0 })).toEqual({ x: 5, y: 6 });
  });
});
