import { describe, expect, it } from 'vitest';
import { foamCoverage } from '../../test/foamCoverage';
import { whitecapFraction } from '../../weather/weather';

describe('whitecap coverage against Monahan & O’Muircheartaigh (1980)', () => {
  for (const u of [5, 10, 15, 20, 25]) {
    it(`a weather sea at ${u} m/s is whitened within a factor of two of W(U)`, () => {
      const w = whitecapFraction(u);
      const c = foamCoverage(u);
      expect(c, `coverage ${c.toExponential(2)} vs W ${w.toExponential(2)}`).toBeGreaterThan(w / 2);
      expect(c).toBeLessThan(2 * w);
    }, 120_000);
  }
});
