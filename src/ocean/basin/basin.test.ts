import { describe, expect, it, vi } from 'vitest';
import { BasinSchema, ExperimentSchema } from '../../schema/experiment';
import { BASIN_LABELS, basinOf, type BasinTemplate } from '../../schema/basins';
import { env, jonswap, regular } from '../../test/fixtures';
import { createColumnSample, OceanField } from '../oceanField';
import { Basin, basinGrid, basinWarnings, bedHeight, MAX_CELLS, modelPhaseSpeed } from './basin';

const E = { gravity: 9.81, waterDensity: 1025 };
const basin = (o: object = {}) => BasinSchema.parse({ length: 60, width: 20, depth: 2, ...o });
const calm = () => 0;

describe('basin grid', () => {
  it('stays within its cell and work limits for every size the schema takes', () => {
    for (const length of [10, 100, 2000])
      for (const width of [2, 100, 2000])
        for (const depth of [0.2, 5, 50]) {
          const { nx, ny } = basinGrid(basin({ length, width, depth }), 9.81);
          expect(nx * ny).toBeLessThan(1.1 * MAX_CELLS);
          expect(ny).toBeGreaterThanOrEqual(4);
        }
  });
});

describe('basin warnings', () => {
  it('says when a wave is too short for the grid or the model, or too high for the water', () => {
    const maker = (height: number, period: number, o: object = {}) =>
      basinWarnings(basin({ waves: { kind: 'maker', height, period }, ...o }), 9.81).join();
    expect(maker(0.2, 6)).toBe('');
    expect(maker(0.2, 1)).toMatch('too short for the Boussinesq');
    expect(maker(0.2, 3, { model: 'shallow' })).toMatch('Use the Boussinesq model');
    expect(maker(0.2, 3, { length: 2000, width: 400 })).toMatch('grid cells to a wave');
    expect(maker(1.7, 6)).toMatch('breaks at once');
  });

  it('has none for the ready-made basins', () => {
    for (const kind of Object.keys(BASIN_LABELS) as BasinTemplate[])
      expect(basinWarnings(basinOf(kind), 9.81)).toEqual([]);
  });
});

describe('basin beds', () => {
  it('lays a beach, a shoal and a breakwater with its entrance', () => {
    const beach = basin({ bed: { kind: 'beach', toe: 0.5, slope: 10 } });
    expect(bedHeight(beach, 30, 5)).toBe(-2);
    expect(bedHeight(beach, 60, 5)).toBeCloseTo(1);
    const shoal = basin({ bed: { kind: 'shoal', at: 0.5, radius: 8, height: 0.5 } });
    expect(bedHeight(shoal, 30, 10)).toBeCloseTo(-1);
    expect(bedHeight(shoal, 40, 10)).toBe(-2);
    const harbour = basin({ bed: { kind: 'harbour', at: 0.5, gap: 6 } });
    expect(bedHeight(harbour, 30, 10)).toBe(-2); // the entrance
    expect(bedHeight(harbour, 30, 1)).toBeGreaterThan(0);
  });
});

describe('Basin in the world', () => {
  it('turns with its heading: waves come in at the near end and run along it', () => {
    // Pointing north from the origin: the near end is the south one.
    const b = new Basin(
      basin({ headingDeg: 0, start: { kind: 'dam', at: 0.5, rise: 0.5, drop: 0 } }),
      E,
    );
    const eta = (x: number, y: number) => {
      expect(b.contains(x, y)).toBe(true);
      return b.surface(0, { eta: 0, slopeX: 0, slopeY: 0, etaT: 0 }).eta;
    };
    expect(eta(0, -20)).toBeCloseTo(0.5);
    expect(eta(0, 20)).toBeCloseTo(0);
    expect(b.contains(0, 31)).toBe(false);
    expect(b.contains(11, 0)).toBe(false);
    b.advance(1, calm);
    b.contains(3, 1);
    const flow = { pressure: 0, u: 0, v: 0, w: 0 };
    b.flow(-1, 1, 0.2, 0, flow);
    expect(flow.v).toBeGreaterThan(0.1); // the bore runs north
    expect(Math.abs(flow.u)).toBeLessThan(1e-9);
  });

  it('gives the slope and rate of rise its own surface has', () => {
    const c = basin({
      headingDeg: 40,
      start: { kind: 'hump', at: 0.5, across: 0.5, radius: 6, height: 0.2 },
    });
    const b = new Basin(c, E);
    b.advance(0.6, calm);
    // Between the last two steps.
    const t = b.solver.t - b.solver.dt / 2;
    const at = (x: number, y: number, when = t) => {
      b.contains(x, y);
      return { ...b.surface(when, { eta: 0, slopeX: 0, slopeY: 0, etaT: 0 }) };
    };
    const s = at(3, 2);
    const h = 0.4;
    expect(s.slopeX).toBeCloseTo((at(3 + h, 2).eta - at(3 - h, 2).eta) / (2 * h), 2);
    expect(s.slopeY).toBeCloseTo((at(3, 2 + h).eta - at(3, 2 - h).eta) / (2 * h), 2);
    expect(s.etaT).toBeCloseTo((at(3, 2, t + 0.002).eta - at(3, 2, t - 0.002).eta) / 0.004, 3);
  });

  it.each(['shallow', 'dispersive'] as const)(
    'makes waves of the height and speed asked for (%s)',
    (model) => {
      const [height, period] = [0.0125, 2];
      const c = basin({
        length: 22,
        width: 2,
        depth: 0.5,
        model,
        roughness: 0,
        waves: { kind: 'maker', height, period },
      });
      const b = new Basin(c, E);
      const speed = modelPhaseSpeed(c, 9.81, period);
      const [t0, t1] = [7, 11.5];
      const crest = { near: 0, far: 0 };
      const tops: Record<'near' | 'far', number[]> = { near: [], far: [] };
      const last = { near: [0, 0], far: [0, 0] };
      for (let t = 0; t < t1; t += 0.02) {
        b.advance(t, calm);
        for (const [name, x] of [
          ['near', -7.5],
          ['far', -2.5],
        ] as const) {
          b.contains(x, 0);
          const eta = b.surface(t, { eta: 0, slopeX: 0, slopeY: 0, etaT: 0 }).eta;
          const [e2, e1] = last[name] as [number, number];
          if (t > t0) {
            crest[name] = Math.max(crest[name], eta);
            if (e1 > e2 && e1 >= eta && e1 > height / 4) tops[name].push(t);
          }
          last[name] = [e1, eta];
        }
      }
      expect(Math.abs((2 * crest.near) / height - 1)).toBeLessThan(0.08);
      // 5 m apart: the crest takes 5/c, whole periods aside.
      const lag = tops.far.find((t) => t > tops.near[0]!)! - tops.near[0]!;
      const expected = (5 / speed) % period;
      expect(Math.abs(lag - expected)).toBeLessThan(0.08);
    },
  );

  it('matches the speed of linear waves in the dispersive model, up to half a wavelength deep', () => {
    const c = basin();
    for (const kd of [0.3, 1, 2, 3]) {
      const w = Math.sqrt((9.81 * kd * Math.tanh(kd)) / c.depth);
      const airy = (w / kd) * c.depth;
      expect(Math.abs(modelPhaseSpeed(c, 9.81, (2 * Math.PI) / w) / airy - 1)).toBeLessThan(0.05);
    }
  });
});

describe('OceanField with a basin', () => {
  it('answers from the basin inside and leaves the sea outside as it was', () => {
    const e = env({ depth: 40 });
    const waves = [jonswap(2, 7)];
    const config = basin({ start: { kind: 'tilt', height: 0.3 }, model: 'shallow' });
    const plain = new OceanField(waves, e, { physicsGrid: 32 });
    const field = new OceanField(waves, e, { physicsGrid: 32, basin: config });
    for (const t of [0, 0.4]) {
      plain.prepare(t);
      field.prepare(t);
      expect(field.surface(80, 5, t)).toEqual(plain.surface(80, 5, t));
      expect(field.surface(0, 0, t).eta).not.toBeCloseTo(plain.surface(0, 0, t).eta, 3);
    }
    expect(field.seabedDepth(0, 0)).toBeCloseTo(2);
    expect(field.seabedDepth(80, 0)).toBe(40);
    // Hydrostatic: the pressure is the weight of the water above, by both ways of asking.
    const f = field.fluid(10, 2, -1, 0.4);
    expect(f.pressure).toBeCloseTo(e.waterDensity * e.gravity * (f.eta + 1), 6);
    const col = field.column(10, 2, 0.4, [0, -1], createColumnSample(2));
    expect(col.head[1]).toBeCloseTo(f.eta, 9);
    expect(col.u[1]).toBeCloseTo(f.u, 9);
  });

  it('lets the sea outside in at the near end', () => {
    const e = env({ depth: 40, choppiness: 0 });
    const field = new OceanField([regular(0.4, 8)], e, {
      physicsGrid: 16,
      basin: basin({ length: 40, width: 4, waves: { kind: 'sea' }, headingDeg: 90 }),
    });
    let high = 0;
    for (let t = 0; t < 12; t += 0.1) {
      field.prepare(t);
      high = Math.max(high, field.surface(-15, 0, t).eta);
    }
    expect(high).toBeGreaterThan(0.1);
    expect(high).toBeLessThan(0.7);
  });

  it('does not rework the open sea when a ship asks for the water at the end of an interval', () => {
    const snapshots = (basin?: ReturnType<typeof basinOf>) => {
      const field = new OceanField([jonswap(1, 6)], env({ depth: 40 }), {
        physicsGrid: 32,
        ...(basin && { basin }),
      });
      const spy = vi.spyOn(
        field as unknown as { computeSnapshot: (t: number) => unknown },
        'computeSnapshot',
      );
      const dt = field.snapshotInterval;
      const out = createColumnSample(1);
      for (let k = 0; k < 20; k++) {
        field.prepare(k * dt);
        field.column(0, 0, (k + 1) * dt, [0], out);
        field.prepare((k + 0.5) * dt);
        field.column(0, 0, (k + 0.5) * dt, [0], out);
      }
      return spy.mock.calls.length;
    };
    expect(snapshots(basinOf('dam'))).toBe(snapshots());
  });
});

describe('basin in an experiment', () => {
  it('is optional, and takes its defaults', () => {
    const exp = {
      schemaVersion: 1,
      name: 'B',
      environment: env(),
      waves: [],
      vessels: [],
      probes: [],
    };
    expect(ExperimentSchema.parse(exp).basin).toBeUndefined();
    const b = ExperimentSchema.parse({ ...exp, basin: { length: 50, width: 10, depth: 1 } }).basin;
    expect(b).toMatchObject({
      model: 'dispersive',
      bed: { kind: 'flat' },
      waves: { kind: 'none' },
    });
  });
});
