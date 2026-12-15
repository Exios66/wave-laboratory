import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { reefGlow, vividGrade } from './reefLook';
import { UnderwaterPass, type UnderwaterParams } from './UnderwaterPass';

const OCEANIC = [0.245, 0.052, 0.02] as const;

describe('vividGrade', () => {
  it("keeps near reds: a white balance toward the water's tint", () => {
    const g = vividGrade(OCEANIC, 8, 1, 0);
    expect(g.gain[1]).toBe(1);
    expect(g.gain[0]).toBeGreaterThan(1.5);
    for (const v of g.gain) {
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(3);
    }
  });

  it('keeps colour in the deep', () => {
    expect(vividGrade(OCEANIC, 30, 1, 0).saturation).toBeGreaterThanOrEqual(0.85);
  });

  it('fades far water to a saturated blue, not grey', () => {
    expect(vividGrade(OCEANIC, 10, 1, 0).veilSaturation).toBeGreaterThan(1);
  });

  it('turns the sunlit shallows turquoise and leaves the deep alone', () => {
    expect(vividGrade(OCEANIC, 2, 1, 0).shallowMix).toBeGreaterThan(0.25);
    expect(vividGrade(OCEANIC, 30, 1, 0).shallowMix).toBeLessThan(0.05);
    expect(vividGrade(OCEANIC, 2, 0, 0).shallowMix).toBeLessThan(0.05);
    const [r, g, b] = vividGrade(OCEANIC, 2, 1, 0).shallowTint;
    expect(g).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(r);
  });

  it('passes the glow-night strength through', () => {
    expect(vividGrade(OCEANIC, 5, 0, 0.7).glow).toBe(0.7);
  });
});

describe('UnderwaterPass vivid grade', () => {
  it('sets UW_VIVID with a grade and only recompiles on a change', () => {
    const pass = new UnderwaterPass(new THREE.PerspectiveCamera());
    const base: UnderwaterParams = {
      kd: OCEANIC,
      inscatter: [0.01, 0.05, 0.1],
      depth: 6,
      raySteps: 12,
    };
    pass.set(base);
    const v0 = pass.material.version;
    expect('UW_VIVID' in pass.material.defines).toBe(false);
    pass.set({ ...base, vivid: vividGrade(OCEANIC, 6, 1, 0) });
    expect('UW_VIVID' in pass.material.defines).toBe(true);
    const v1 = pass.material.version;
    expect(v1).toBe(v0 + 1);
    pass.set({ ...base, depth: 7, vivid: vividGrade(OCEANIC, 7, 1, 0) });
    expect(pass.material.version).toBe(v1);
    pass.set({ ...base, vivid: null });
    expect('UW_VIVID' in pass.material.defines).toBe(false);
    expect(pass.material.version).toBe(v1 + 1);
  });
});

describe('reefGlow', () => {
  it('never glows by day and fades through dusk', () => {
    for (const d of [0.6, 0.75, 1]) {
      expect(reefGlow(d, 0)).toBe(0);
      expect(reefGlow(d, 1)).toBe(0);
    }
    let prev = 0;
    for (let d = 0.6; d >= -1e-9; d -= 0.02) {
      const g = reefGlow(d, 0);
      expect(g).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = g;
    }
    expect(reefGlow(0, 0)).toBeCloseTo(0.6, 6);
    expect(reefGlow(0, 1)).toBeGreaterThanOrEqual(2);
  });
});
