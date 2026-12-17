import { describe, expect, it } from 'vitest';
import { OceanField } from '../ocean/oceanField';
import { env, jonswap, regular } from '../test/fixtures';
import { CREST_SPOT_SHARE, crestSpots } from './crestSpots';

describe('crest spots', () => {
  const field = new OceanField([regular(2, 8)], env());
  field.prepare(30);
  const surface = (x: number, y: number) => field.surface(x, y, 30);

  it('are high points of the real sea round the focus', () => {
    const spots = crestSpots(surface, 100, -40, 2, 120);
    expect(spots.length).toBeGreaterThan(3);
    for (const s of spots) {
      expect(s.eta).toBeGreaterThanOrEqual(CREST_SPOT_SHARE * 2);
      expect(s.eta).toBeCloseTo(surface(s.x, s.y).eta, 9);
      const r = Math.hypot(s.x - 100, s.y + 40);
      expect(r).toBeGreaterThanOrEqual(14);
      expect(r).toBeLessThanOrEqual(200);
    }
  });

  it('are the same for the same time slot and change with it', () => {
    expect(crestSpots(surface, 0, 0, 2, 7)).toEqual(crestSpots(surface, 0, 0, 2, 7));
    expect(crestSpots(surface, 0, 0, 2, 8)).not.toEqual(crestSpots(surface, 0, 0, 2, 7));
  });

  it('are none on a flat sea', () => {
    expect(crestSpots(() => ({ eta: 0 }), 0, 0, 0, 1)).toEqual([]);
    const calm = new OceanField([jonswap(0, 8)], env());
    expect(crestSpots((x, y) => calm.surface(x, y, 0), 0, 0, 0, 1)).toEqual([]);
  });
});
