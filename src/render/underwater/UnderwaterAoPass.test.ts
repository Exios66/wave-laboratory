import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { underwaterExtras } from './hullShadow';
import { UnderwaterAoPass } from './UnderwaterAoPass';
import { UnderwaterPass } from './UnderwaterPass';

describe('underwater ambient occlusion', () => {
  it('runs on Ultra and Cinematic only, and never surfaced', () => {
    expect(underwaterExtras('high', false, true).ao).toBe(false);
    expect(underwaterExtras('ultra', false, true).ao).toBe(true);
    expect(underwaterExtras('ultra', true, false).ao).toBe(false);
  });

  it('works at half resolution and leaves the frame buffers alone', () => {
    const pass = new UnderwaterAoPass(new THREE.PerspectiveCamera());
    pass.setSize(800, 600);
    expect(pass.resolution).toEqual({ width: 400, height: 300 });
    pass.setSize(801, 601);
    expect(pass.resolution).toEqual({ width: 400, height: 300 });
    expect(pass.radius).toBe(0.8);
    expect(pass.strength).toBe(0.6);
    // The absorption pass after it still reads the scene's own depth.
    expect(pass.needsSwap).toBe(false);
    pass.dispose();
  });

  it('multiplies the occlusion in before the water fogs the frame', () => {
    const uw = new UnderwaterPass(new THREE.PerspectiveCamera());
    const base = { kd: [0.1, 0.05, 0.03], inscatter: [0, 0.1, 0.2], raySteps: 12 } as const;
    uw.set({ ...base, ao: true });
    expect(uw.material.defines).toHaveProperty('UW_AO');
    expect(uw.material.fragmentShader).toContain('texture2D(uAo, vUv)');
    uw.set({ ...base, ao: false });
    expect(uw.material.defines).not.toHaveProperty('UW_AO');
  });
});
