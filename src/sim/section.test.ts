import { describe, expect, it } from 'vitest';
import { createColumnSample, OceanField } from '../ocean/oceanField';
import { EnvironmentSchema, type Environment, type WaveSystem } from '../schema/experiment';
import { presetExperiment } from '../schema/presets';
import {
  cleanSectionRequest,
  levelShare,
  sampleSection,
  SECTION_CHANNELS,
  SECTION_COLUMNS,
  SECTION_LEVELS,
  type SectionRequest,
  type SectionSource,
} from './section';

const env = (patch: Partial<Environment> = {}) => EnvironmentSchema.parse({ ...patch });
const airy = (height: number, period: number): WaveSystem => ({
  id: 'w',
  name: 'w',
  kind: 'regular',
  enabled: true,
  directionDeg: 270, // from the west: runs toward +x
  height,
  period,
  phaseDeg: 0,
  theory: 'airy',
});
const along: SectionRequest = { x: 0, y: 0, dirX: 1, dirY: 0, length: 200, depth: 60 };
const slice = (waves: WaveSystem[], e: Environment, r = along, t = 3) =>
  sampleSection(new OceanField(waves, e), r, t, createColumnSample(SECTION_LEVELS));
const at = (s: ReturnType<typeof slice>, j: number, i: number, c: number) =>
  s.field[(j * s.columns + i) * SECTION_CHANNELS + c]!;

describe('cross-section slice', () => {
  it('starts on the water surface and ends at the asked depth', () => {
    const s = slice([airy(2, 8)], env({ choppiness: 0 }));
    expect(s.eta).toHaveLength(SECTION_COLUMNS);
    for (let i = 0; i < s.columns; i++) {
      expect(at(s, 0, i, 0)).toBeCloseTo(s.eta[i]!, 5);
      // The head at the surface is the elevation: total pressure is zero there.
      expect(at(s, 0, i, 1)).toBeCloseTo(s.eta[i]!, 5);
      expect(at(s, s.levels - 1, i, 0)).toBeCloseTo(-60, 0);
    }
  });

  it('shows circular motion that dies out with depth in deep water', () => {
    const T = 8;
    const k = (2 * Math.PI) ** 2 / (T * T * 9.80665);
    const s = slice([airy(1, T)], env({ choppiness: 0, surfaceTension: 0 }));
    const speed = (j: number) => {
      let m = 0;
      for (let i = 0; i < s.columns; i++)
        m = Math.max(m, Math.hypot(at(s, j, i, 2), at(s, j, i, 3)));
      return m;
    };
    const surface = 0.5 * ((2 * Math.PI) / T);
    for (let j = 0; j < s.levels; j++) {
      const depth = 60 * levelShare(j);
      expect(speed(j) / (surface * Math.exp(-k * depth))).toBeCloseTo(1, 1);
    }
  });

  it('shows flat ellipses in shallow water: no vertical motion at the bed', () => {
    const s = slice([airy(0.4, 12)], env({ depth: 5, choppiness: 0 }), { ...along, depth: 60 });
    const last = s.levels - 1;
    let u = 0;
    for (let i = 0; i < s.columns; i++) {
      expect(at(s, last, i, 0)).toBeCloseTo(-5, 5);
      expect(Math.abs(at(s, last, i, 3))).toBeLessThan(1e-9);
      u = Math.max(u, Math.abs(at(s, last, i, 2)));
    }
    expect(u).toBeGreaterThan(0.2);
  });

  it('leaves the current out of the velocities', () => {
    const s = slice([], env({ currentSpeed: 2, currentDirectionDeg: 90 }));
    expect(Math.max(...s.field.filter((_, i) => i % SECTION_CHANNELS === 2).map(Math.abs))).toBe(0);
  });

  it('ends on the land where the bed of a basin is above the water', () => {
    const { basin, environment } = presetExperiment('solitary-beach');
    const field = new OceanField([], environment, { basin: basin! });
    const cut = (x: number) =>
      sampleSection(field, { ...along, x, length: 4 }, 0, createColumnSample(SECTION_LEVELS));
    const land = -field.seabedDepth(127, 0);
    expect(land).toBeGreaterThan(1);
    const s = cut(127);
    const i = (s.columns - 1) / 2;
    expect(s.eta[i]).toBeCloseTo(land, 3);
    for (let j = 0; j < s.levels; j++) {
      // No thickness of water, and nothing to colour.
      expect(at(s, j, i, 0)).toBeCloseTo(land, 3);
      expect([at(s, j, i, 1), at(s, j, i, 2), at(s, j, i, 3)]).toEqual([0, 0, 0]);
    }
    expect(s.onSeabed).toBe(true);
  });

  it('keeps the water that has run up on the land, down to the bed', () => {
    const source: SectionSource = {
      currentX: 0,
      currentY: 0,
      seabedDepth: () => -1,
      column: (_x, _y, _t, zetas, out) => {
        out.eta = 1.5;
        out.head.fill(1.5, 0, zetas.length);
        out.u.fill(2, 0, zetas.length);
        out.v.fill(0, 0, zetas.length);
        out.w.fill(0.4, 0, zetas.length);
        return out;
      },
    };
    const s = sampleSection(source, along, 0, createColumnSample(SECTION_LEVELS));
    const last = s.levels - 1;
    expect([at(s, 0, 5, 0), at(s, last, 5, 0)]).toEqual([1.5, 1]);
    expect(at(s, 0, 5, 1)).toBe(1.5);
    expect(at(s, last, 5, 2)).toBe(2);
    expect(at(s, 0, 5, 3)).toBeCloseTo(0.4, 6);
    expect(at(s, last, 5, 3)).toBe(0);
  });

  it('refuses a request it cannot place', () => {
    expect(cleanSectionRequest(undefined)).toBeNull();
    expect(cleanSectionRequest({ ...along, x: Number.NaN })).toBeNull();
    expect(cleanSectionRequest({ ...along, dirX: 0, dirY: 0 })).toBeNull();
    expect(cleanSectionRequest({ ...along, dirX: 3, dirY: 4 })).toMatchObject({
      dirX: 0.6,
      dirY: 0.8,
    });
  });
});
