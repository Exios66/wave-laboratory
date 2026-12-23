import { describe, expect, it } from 'vitest';
import { Simulation } from '../sim/Simulation';
import { createSimVessel } from '../sim/vessels';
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
      'reef-lagoon/swell-1',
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

describe('reef lagoon preset', () => {
  it('breaks a 4 m sea down to about 2 m across the rim, as its card says', () => {
    const p = PRESETS.find((q) => q.id === 'reef-lagoon')!;
    const { probes } = p.experiment;
    const { field } = new Simulation(
      { ...p.experiment, vessels: [] },
      { createVessel: createSimVessel },
    );
    // Many points along each side of the rim at a few instants: cheaper than a long record.
    const ys = Array.from({ length: 21 }, (_, i) => (i - 10) * 8);
    const sums = probes.map(() => 0);
    const times = Array.from({ length: 24 }, (_, i) => i * 7);
    for (const time of times) {
      field.prepare(time);
      probes.forEach((g, i) => {
        for (const dy of ys) sums[i]! += field.surface(g.x, g.y + dy, time).eta ** 2;
      });
    }
    const [out, inside] = sums.map((s) => 4 * Math.sqrt(s / (ys.length * times.length)));
    const got = `Hs ${out!.toFixed(2)} m outside, ${inside!.toFixed(2)} m inside`;
    expect(out, got).toBeGreaterThan(3);
    expect(inside, got).toBeLessThan(2.6);
    expect(inside! / out!, got).toBeLessThan(0.65);
  });
});
