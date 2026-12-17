import { describe, expect, it } from 'vitest';
import { seaMismatch } from '../ocean/seaAgreement';
import { PRESETS } from './presets';
import { draupnerExperiment } from './secretPresets';

describe('preset seas', () => {
  it('marks exactly the spectrum seas named as swells as swells', () => {
    const seen: string[] = [];
    for (const p of PRESETS) {
      for (const w of p.experiment.waves) {
        if (w.kind !== 'spectrum') continue;
        const named = /swell/i.test(w.name);
        if (named) seen.push(`${p.id}/${w.id}`);
        expect(w.swell, `${p.id}/${w.id} "${w.name}"`).toBe(named);
      }
    }
    expect(seen).toEqual([
      'agulhas-current/swell-1',
      'swell-and-wind-sea/swell-1',
      'shallow-swell/swell-1',
      'at-anchor/swell-1',
    ]);
  });
});

describe('every scenario’s sea agrees with its wind', () => {
  it('no preset or secret preset shows the mismatch notice', () => {
    const all = [
      ...PRESETS.map((p) => [p.id, p.experiment] as const),
      ['draupner', draupnerExperiment()] as const,
    ];
    for (const [id, x] of all) {
      expect(seaMismatch(x.waves, x.environment), id).toBeNull();
    }
  });
});
