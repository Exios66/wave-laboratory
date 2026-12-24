import { describe, expect, it } from 'vitest';
import { framingRadius } from './framing';

describe('framingRadius', () => {
  it('stands 2.4 ship lengths off in clear air', () => {
    expect(framingRadius(120, 40_000)).toBeCloseTo(288);
    expect(framingRadius(5, 40_000)).toBe(28);
    expect(framingRadius(400, 40_000)).toBe(700);
  });

  it('comes closer in thick weather, so the ship is never lost in the murk', () => {
    // The hurricane preset: 330 m ships in under 700 m of visibility.
    const r = framingRadius(330, 663);
    expect(r).toBeLessThan(0.6 * 663);
    expect(r).toBeGreaterThan(200);
  });

  it('never goes inside the ship', () => {
    expect(framingRadius(330, 100)).toBeGreaterThanOrEqual(0.7 * 330);
  });
});
