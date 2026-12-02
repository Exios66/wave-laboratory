import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VesselTypeSchema } from '../../schema/experiment';
import { applyHullWeathering, hullWeathering } from './weathering';
import { detailKit } from './detail';

describe('hull weathering', () => {
  it('stays within 0–1 for every hull type', () => {
    for (const type of VesselTypeSchema.options) {
      const w = hullWeathering(type);
      expect(w.grime).toBeGreaterThanOrEqual(0);
      expect(w.grime).toBeLessThanOrEqual(1);
      expect(w.rust).toBeGreaterThanOrEqual(0);
      expect(w.rust).toBeLessThanOrEqual(1);
    }
  });

  it('rusts only steel-plated hulls', () => {
    for (const type of VesselTypeSchema.options) {
      if (!detailKit(type).plating) expect(hullWeathering(type).rust).toBe(0);
    }
    expect(hullWeathering('trawler').rust).toBeGreaterThan(hullWeathering('patrol-boat').rust);
  });

  it('leaves the validation hull and the submarine clean and untouched', () => {
    for (const type of ['wigley', 'submarine'] as const) {
      const mat = new THREE.MeshStandardMaterial();
      applyHullWeathering(mat, -2, 4, hullWeathering(type));
      expect(mat.customProgramCacheKey()).not.toBe('vessel-hull-weathering');
    }
  });

  it('injects its uniform and both shader hooks into a weathered hull', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyHullWeathering(mat, -3, 5, hullWeathering('cargo-ship'));
    expect(mat.customProgramCacheKey()).toBe('vessel-hull-weathering');
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uWeather!.value).toEqual({ x: -3, y: 5, z: 0.8, w: 0.6 });
    expect(shader.vertexShader).toContain('vHullPos = position;');
    expect(shader.fragmentShader).toContain('wGrime');
    expect(shader.fragmentShader).toContain(
      'roughnessFactor = clamp(roughnessFactor + 0.3 * wGrime',
    );
  });
});
