import { describe, expect, it } from 'vitest';
import { createColumnSample, OceanField } from '../../ocean/oceanField';
import { EnvironmentSchema } from '../../schema/experiment';
import {
  SECTION_CHANNELS,
  SECTION_LEVELS,
  sampleSection,
  type SectionSlice,
} from '../../sim/section';
import {
  bedHeight,
  blendSlices,
  niceStep,
  sameGrid,
  sampleSlice,
  sectionNormal,
  sectionSize,
  SectionTracers,
  TRACER_ROWS,
  TRAIL_POINTS,
} from './sectionMath';

const PERIOD = 8;
const AMP = 1.5;
const field = (depth: number) =>
  new OceanField(
    [
      {
        id: 'w',
        name: 'w',
        kind: 'regular',
        enabled: true,
        directionDeg: 270,
        height: 2 * AMP,
        period: PERIOD,
        phaseDeg: 0,
        theory: 'airy',
      },
    ],
    EnvironmentSchema.parse({ depth, choppiness: 0, surfaceTension: 0 }),
  );
const scratch = createColumnSample(SECTION_LEVELS);
const at = (f: OceanField, t: number, depth = 60, x = 0): SectionSlice =>
  sampleSection(f, { x, y: 0, dirX: 1, dirY: 0, length: 300, depth }, t, scratch);

describe('section geometry', () => {
  it('fills the view, clears the keel and stops at the seabed', () => {
    const s = sectionSize(180, 7, 4000);
    expect(s.length).toBeGreaterThanOrEqual(2.4 * 180);
    expect(s.length).toBeLessThan(2.4 * 180 * 1.26);
    expect(s.depth).toBeGreaterThanOrEqual(63);
    expect(sectionSize(30, 20, 4000).depth).toBeGreaterThanOrEqual(32);
    expect(sectionSize(180, 7, 12).depth).toBe(12);
  });

  it('keeps its size through a small zoom', () => {
    expect(sectionSize(180, 7, 4000)).toEqual(sectionSize(182, 7, 4000));
  });

  it('cuts away the side the camera is on', () => {
    const r = { x: 5, y: 5, dirX: 1, dirY: 0 };
    expect(sectionNormal(r, { x: 0, y: 50 })[1]).toBe(1);
    expect(sectionNormal(r, { x: 0, y: -50 })[1]).toBe(-1);
  });

  it('rounds steps to 1, 2 or 5', () => {
    expect([0.3, 1, 1.2, 4, 7, 60].map(niceStep)).toEqual([0.5, 1, 2, 5, 10, 100]);
  });
});

describe('slice reading', () => {
  it('reads back the sampled field between grid points', () => {
    const f = field(4000);
    const s = at(f, 2);
    for (const [x, z] of [
      [3, -4],
      [-41, -11],
      [77, -20],
    ] as const) {
      const got = sampleSlice(s, x, z);
      const want = f.fluid(x, 0, z, 2);
      expect(got.eta).toBeCloseTo(want.eta, 1);
      expect(got.u).toBeCloseTo(want.u, 1);
      expect(got.w).toBeCloseTo(want.w, 1);
    }
  });

  it('knows the ground under each place, for the particles that have no water', () => {
    const s = at(field(4000), 2);
    expect(bedHeight(s, 12)).toBeCloseTo(-60, 5);
    // The bed rises to 3 m above still water in the right-hand column.
    const last = (s.levels * s.columns - 1) * SECTION_CHANNELS;
    s.field[last] = 3;
    expect(bedHeight(s, 150)).toBeCloseTo(3, 3);
    expect(bedHeight(s, 150 - 300 / (s.columns - 1) / 2)).toBeCloseTo(-28.5, 3);
    expect(bedHeight(s, 9000)).toBeCloseTo(3, 3);
  });

  it('blends two slices of one grid and refuses others', () => {
    const f = field(4000);
    const a = at(f, 2);
    const b = at(f, 2.05);
    expect(sameGrid(a, b)).toBe(true);
    expect(sameGrid(a, at(f, 2, 40))).toBe(false);
    const out = structuredClone(b);
    blendSlices(a, b, 0.5, out);
    expect(out.t).toBeCloseTo(2.025, 9);
    expect(out.eta[10]).toBeCloseTo((a.eta[10]! + b.eta[10]!) / 2, 6);
  });
});

describe('tracer particles', () => {
  /** Width and height of each tracer row's path over the last wave, once settled. */
  const orbits = (depth: number, sliceDepth: number) => {
    const f = field(depth);
    const tracers = new SectionTracers();
    let s = at(f, 0, sliceDepth);
    for (let t = 0; t <= 5 * PERIOD; t += 0.05) {
      f.prepare(t);
      s = at(f, t, sliceDepth);
      tracers.update(s, PERIOD);
    }
    return TRACER_ROWS.map((_, r) => {
      const box = [Infinity, -Infinity, Infinity, -Infinity];
      for (let q = 0; q < TRAIL_POINTS; q++) {
        const [x, z] = tracers.point(8 * TRACER_ROWS.length + r, q, s, [0, 0]);
        box[0] = Math.min(box[0]!, x);
        box[1] = Math.max(box[1]!, x);
        box[2] = Math.min(box[2]!, z);
        box[3] = Math.max(box[3]!, z);
      }
      return { width: box[1]! - box[0]!, height: box[3]! - box[2]! };
    });
  };

  it('draw circles that shrink with depth in deep water', () => {
    const k = (2 * Math.PI) ** 2 / (PERIOD * PERIOD * 9.80665);
    orbits(4000, 60).forEach((o, r) => {
      const d = 2 * AMP * Math.exp(-k * 60 * TRACER_ROWS[r]!);
      expect(o.width / d).toBeGreaterThan(0.85);
      expect(o.width / d).toBeLessThan(1.2);
      expect(o.height / o.width).toBeGreaterThan(0.85);
      expect(o.height / o.width).toBeLessThan(1.15);
    });
  });

  it('draw flat ellipses near the bed in shallow water', () => {
    const rows = orbits(8, 8);
    const last = rows.at(-1)!;
    expect(last.height / last.width).toBeLessThan(0.2);
    expect(last.width).toBeGreaterThan(1);
  });

  it('stay put while a ship carries the slice past them', () => {
    const f = field(4000);
    const tracers = new SectionTracers();
    tracers.update(at(f, 0), PERIOD);
    const a = at(f, 0.1, 60, 0);
    tracers.update(a, PERIOD);
    const before = tracers.point(0, 0, a, [0, 0])[0] + a.x;
    const b = at(f, 0.1, 60, 1);
    tracers.update(b, PERIOD);
    expect(tracers.point(0, 0, b, [0, 0])[0] + b.x).toBeCloseTo(before, 5);
  });
});
