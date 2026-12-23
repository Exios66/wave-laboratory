import { describe, expect, it } from 'vitest';
import { drawnFoamCoverage, type FoamQuality } from '../../test/foamCoverage';
import { whitecapFraction } from '../../weather/weather';

// The other quality levels resolve less (or more) of the short steep waves than High, which
// monahan.test.ts covers, so each has its own gate (WHITECAP_CAL). Low has no foam maps: its gate
// reaches the limit J = 1 near 20 m/s and it draws too little white above that.
const CASES: [FoamQuality, number[], number[]][] = [
  ['low', [5, 10, 15, 20], [10, 13, 16, 19, 22, 25, 28, 31]],
  ['medium', [5, 10, 15, 20, 25], [10, 13, 16, 19, 22, 25, 28, 31]],
  // A 512² sea is slow to spin up: fewer instants, and the ends and middle of the range.
  ['ultra', [5, 15, 25], [10, 14, 18]],
];

describe('drawn whitecap coverage at the other quality levels', () => {
  for (const [quality, winds, times] of CASES) {
    for (const u of winds) {
      it(`${quality}: ${u} m/s is drawn white within a factor of two of W(U)`, () => {
        const w = whitecapFraction(u);
        const ratio = drawnFoamCoverage(u, quality, times) / w;
        expect(ratio).toBeGreaterThan(0.5);
        expect(ratio).toBeLessThan(2);
      }, 120_000);
    }
  }
});
