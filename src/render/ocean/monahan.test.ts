import { describe, expect, it } from 'vitest';
import { drawnFoamCoverage } from '../../test/foamCoverage';
import { whitecapFraction } from '../../weather/weather';

// The share of the sea the view draws white at the default (High) quality, averaged over 21 s of
// a spun-up weather sea, against Monahan & O’Muircheartaigh's W(U).
describe('drawn whitecap coverage against Monahan & O’Muircheartaigh (1980)', () => {
  for (const u of [5, 10, 15, 20, 25]) {
    it(`a weather sea at ${u} m/s is drawn white within a factor of two of W(U)`, () => {
      const w = whitecapFraction(u);
      const c = drawnFoamCoverage(u, 'high');
      expect(c, `coverage ${c.toExponential(2)} vs W ${w.toExponential(2)}`).toBeGreaterThan(w / 2);
      expect(c, `coverage ${c.toExponential(2)} vs W ${w.toExponential(2)}`).toBeLessThan(2 * w);
    }, 120_000);
  }

  it('draws no whitecaps at 3 m/s, below the wind that starts them', () => {
    expect(drawnFoamCoverage(3, 'high')).toBe(0);
  }, 120_000);
});
