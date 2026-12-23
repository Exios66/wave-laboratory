import { describe, expect, it } from 'vitest';
import {
  decodeExperiment,
  encodeExperiment,
  EnvironmentSchema,
  parseExperiment,
} from './experiment';
import { PRESETS, presetExperiment } from './presets';
import { draupnerExperiment } from './secretPresets';

describe('experiment schema', () => {
  it('accepts every preset', () => {
    for (const p of PRESETS) {
      const r = parseExperiment(p.experiment);
      expect(r.ok, `${p.id}: ${r.ok ? '' : r.errors.join('; ')}`).toBe(true);
    }
  });

  it('round-trips through the URL encoding', () => {
    const exp = presetExperiment('swell-and-wind-sea');
    const r = decodeExperiment(encodeExperiment(exp));
    expect(r.ok && r.experiment).toEqual(exp);
  });

  it('older files whose spectrum seas have no swell flag parse as wind seas, keeping the flag when set', () => {
    const exp = presetExperiment('moderate-sea');
    const old = {
      ...exp,
      waves: exp.waves.map((w) => {
        if (w.kind !== 'spectrum') return w;
        const { swell: _drop, ...rest } = w as typeof w & { swell?: boolean };
        return rest;
      }),
    };
    const r = parseExperiment(old);
    const sea = r.ok ? r.experiment.waves.find((w) => w.kind === 'spectrum') : undefined;
    expect(sea && sea.kind === 'spectrum' && sea.swell).toBe(false);
    const flagged = parseExperiment({
      ...old,
      waves: old.waves.map((w) => (w.kind === 'spectrum' ? { ...w, swell: true } : w)),
    });
    const kept = flagged.ok
      ? flagged.experiment.waves.find((w) => w.kind === 'spectrum')
      : undefined;
    expect(kept && kept.kind === 'spectrum' && kept.swell).toBe(true);
  });

  it('older files without the damage setting parse with damage on', () => {
    const { damage, ...old } = presetExperiment();
    expect(damage).toBe(true);
    const r = parseExperiment(old);
    expect(r.ok && r.experiment.damage).toBe(true);
    const off = parseExperiment({ ...old, damage: false });
    expect(off.ok && off.experiment.damage).toBe(false);
  });

  it('older files without a mooring load unmoored; a mooring gets its defaults', () => {
    const exp = presetExperiment();
    const old = {
      ...exp,
      vessels: exp.vessels.map(({ mooring: _m, ...v }) => v),
    };
    const r = parseExperiment(old);
    expect(r.ok && r.experiment.vessels.every((v) => v.mooring === undefined)).toBe(true);
    // a share link of such a file decodes unchanged
    const back = decodeExperiment(encodeExperiment(old as typeof exp));
    expect(back.ok && back.experiment.vessels[0]!.mooring).toBeUndefined();
    const moored = parseExperiment({
      ...old,
      vessels: [{ ...old.vessels[0], mooring: {} }],
    });
    expect(moored.ok && moored.experiment.vessels[0]!.mooring).toEqual({
      kind: 'anchor',
      scope: 5,
    });
    expect(
      parseExperiment({ ...old, vessels: [{ ...old.vessels[0], mooring: { scope: 0.5 } }] }).ok,
    ).toBe(false);
  });

  it('older files without a Jerlov water type load as open-ocean IB', () => {
    const exp = presetExperiment();
    expect(exp.environment.waterType).toBe('oceanic-ib');
    const { waterType: _w, ...env } = exp.environment;
    const r = parseExperiment({ ...exp, environment: env });
    expect(r.ok && r.experiment.environment.waterType).toBe('oceanic-ib');
  });

  it('gives Agulhas tropical blue water and the harbour a coastal type', () => {
    expect(presetExperiment('agulhas-current').environment.waterType).toBe('oceanic-i');
    expect(presetExperiment('calm-harbour').environment.waterType).toBe('coastal-5');
  });

  it('reports readable errors', () => {
    const exp = presetExperiment();
    const bad = { ...exp, waves: [{ ...exp.waves[0], hs: -3 }] };
    const r = parseExperiment(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/waves\.0\.hs/);
  });

  it('rejects a submarine loading other than neutral', () => {
    const exp = presetExperiment();
    const sub = { ...exp.vessels[0]!, type: 'submarine' as const };
    expect(parseExperiment({ ...exp, vessels: [sub] }).ok).toBe(true);
    const r = parseExperiment({ ...exp, vessels: [{ ...sub, loadFactor: 0.8 }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/vessels\.0\.loadFactor/);
  });

  it('rejects duplicate ids', () => {
    const exp = presetExperiment();
    const r = parseExperiment({ ...exp, probes: [{ ...exp.probes[0]!, id: exp.vessels[0]!.id }] });
    expect(r.ok).toBe(false);
  });

  it('rejects garbage gracefully', () => {
    expect(decodeExperiment('not base64 !!').ok).toBe(false);
    expect(parseExperiment(null).ok).toBe(false);
  });

  it('presetExperiment returns independent copies', () => {
    const a = presetExperiment();
    a.name = 'changed';
    expect(presetExperiment().name).not.toBe('changed');
  });
});

describe('hostile input', () => {
  it('rejects ids that could break CSV headers and far-away positions', () => {
    const exp = structuredClone(presetExperiment('moderate-sea'));
    exp.vessels[0]!.id = '=HYPERLINK("x"),a';
    expect(parseExperiment(exp).ok).toBe(false);
    const far = structuredClone(presetExperiment('moderate-sea'));
    far.vessels[0]!.x = 1e300;
    expect(parseExperiment(far).ok).toBe(false);
    expect(decodeExperiment('A'.repeat(300_000)).ok).toBe(false);
    expect(decodeExperiment(encodeExperiment(presetExperiment('moderate-sea'))).ok).toBe(true);
  });
});

describe('mooring schema boundaries', () => {
  it.each([
    { kind: 'buoy', scope: 1, length: 1, x: -20000, y: 20000 },
    { kind: 'anchor', scope: 10, length: 3000, x: 20000, y: -20000 },
  ])('preserves explicit mooring settings in a share link: $kind', (mooring) => {
    const exp = presetExperiment('at-anchor');
    const parsed = parseExperiment({ ...exp, vessels: [{ ...exp.vessels[0], mooring }] });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    const decoded = decodeExperiment(encodeExperiment(parsed.experiment));
    expect(decoded.ok && decoded.experiment.vessels[0]!.mooring).toEqual(mooring);
  });

  it.each([
    ['scope', 0.999],
    ['scope', 10.001],
    ['scope', Infinity],
    ['scope', NaN],
    ['length', 0.999],
    ['length', 3000.001],
    ['length', -Infinity],
    ['x', -20000.001],
    ['y', 20000.001],
    ['x', NaN],
    ['y', Infinity],
    ['kind', 'dock'],
    ['scope', '5'],
    ['length', null],
  ])('rejects mooring %s=%s with the field path', (key, value) => {
    const exp = presetExperiment('at-anchor');
    const parsed = parseExperiment({
      ...exp,
      vessels: [{ ...exp.vessels[0], mooring: { [key as string]: value } }],
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) throw new Error('Invalid mooring accepted');
    expect(parsed.errors.join('; ')).toContain(`vessels.0.mooring.${key}`);
  });

  it('accepts the newly added sloop yacht vessel type', () => {
    const exp = presetExperiment();
    const parsed = parseExperiment({
      ...exp,
      vessels: [{ ...exp.vessels[0], type: 'sloop-yacht' }],
    });
    expect(parsed.ok && parsed.experiment.vessels[0]!.type).toBe('sloop-yacht');
  });
});

describe('coast setting', () => {
  it('defaults to no coast', () => {
    expect(EnvironmentSchema.parse({}).coast).toEqual({ kind: 'none', version: 1 });
  });

  it('loads a saved file with no coast as none', () => {
    const doc = JSON.parse(JSON.stringify(PRESETS[0]!.experiment)) as {
      environment: Record<string, unknown>;
    };
    delete doc.environment.coast;
    const r = parseExperiment(doc);
    expect(r.ok && r.experiment.environment.coast).toEqual({ kind: 'none', version: 1 });
  });

  it('accepts the three coasts at version 1 and nothing else', () => {
    expect(EnvironmentSchema.parse({ coast: { kind: 'islands' } }).coast).toEqual({
      kind: 'islands',
      version: 1,
    });
    expect(EnvironmentSchema.parse({ coast: { kind: 'homeReef' } }).coast.kind).toBe('homeReef');
    expect(() => EnvironmentSchema.parse({ coast: { kind: 'reef' } })).toThrow();
    expect(() => EnvironmentSchema.parse({ coast: { kind: 'islands', version: 2 } })).toThrow();
  });

  it('leaves every scenario but the reef lagoon on the open sea', () => {
    for (const p of PRESETS.filter((q) => q.id !== 'reef-lagoon'))
      expect(p.experiment.environment.coast.kind, p.id).toBe('none');
    expect(draupnerExperiment().environment.coast.kind).toBe('none');
  });
});

describe('advanced wave systems', () => {
  const base = { id: 'w1', name: 'Wave', enabled: true, directionDeg: 270 };

  it('regular waves from earlier versions load unchanged, with no theory field added', () => {
    const exp = presetExperiment();
    const old = {
      ...exp,
      waves: [{ ...base, kind: 'regular', height: 2, period: 8, phaseDeg: 0 }],
    };
    const r = parseExperiment(old);
    expect(r.ok).toBe(true);
    expect(r.ok && r.experiment.waves[0]).toEqual(old.waves[0]);
    const back = decodeExperiment(encodeExperiment(old as typeof exp));
    expect(back.ok && back.experiment.waves[0]).toEqual(old.waves[0]);
  });

  it('accepts each theory, a solitary wave, and rejects unknown ones', () => {
    const exp = presetExperiment();
    for (const theory of ['airy', 'stokes2', 'stokes5', 'cnoidal']) {
      const r = parseExperiment({
        ...exp,
        waves: [{ ...base, kind: 'regular', height: 2, period: 8, phaseDeg: 0, theory }],
      });
      expect(r.ok, theory).toBe(true);
    }
    const sol = parseExperiment({
      ...exp,
      waves: [{ ...base, kind: 'solitary', height: 1, spacing: 0, phaseDeg: 0 }],
    });
    expect(sol.ok).toBe(true);
    const bad = parseExperiment({
      ...exp,
      waves: [{ ...base, kind: 'regular', height: 2, period: 8, phaseDeg: 0, theory: 'fifth' }],
    });
    expect(bad.ok).toBe(false);
  });
});
