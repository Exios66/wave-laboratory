import { describe, expect, it } from 'vitest';
import { wallStep } from './wallClock';

describe('wallStep', () => {
  it('caps the step the scenery runs on but keeps the real gap for fades that must end on time', () => {
    // One frame a second, as on a slow software renderer.
    expect(wallStep(1000, 2000)).toEqual({ dt: 0.1, gap: 1 });
    expect(wallStep(1000, 1016)).toEqual({ dt: 0.016, gap: 0.016 });
  });

  it('measures nothing on the first frame or when the clock runs backwards', () => {
    expect(wallStep(0, 5000)).toEqual({ dt: 0, gap: 0 });
    expect(wallStep(5000, 4000)).toEqual({ dt: 0, gap: 0 });
    expect(wallStep(1000, Number.NaN)).toEqual({ dt: 0, gap: 0 });
  });
});
