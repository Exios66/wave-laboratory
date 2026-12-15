import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VesselTypeSchema } from '../../schema/experiment';
import { applyHullWeathering, hullWeathering, setHullFouling, sheerHeights } from './weathering';
import { createUwUniforms, setUnderwaterShadow } from '../underwater/uwMaterials';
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
      applyHullWeathering(mat, -2, hullWeathering(type), 0x4b5568);
      expect(mat.customProgramCacheKey()).not.toBe('vessel-hull-weathering');
    }
  });

  it('injects its uniform and both shader hooks into a weathered hull', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyHullWeathering(mat, -3, hullWeathering('cargo-ship'), 0xffffff);
    expect(mat.customProgramCacheKey()).toBe('vessel-hull-weathering');
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uWeather!.value).toEqual({ x: -3, y: 0.8, z: 0.6 });
    expect(shader.vertexShader).toContain('vHullPos = position;');
    expect(shader.fragmentShader).toContain('wGrime');
    expect(shader.fragmentShader).toContain(
      'roughnessFactor = clamp(roughnessFactor + 0.3 * wGrime',
    );
    expect(shader.vertexShader).toContain('attribute float aSheer;');
    expect(shader.uniforms.uDeck!.value).toEqual({ x: 1, y: 1, z: 1, w: 1 });
    expect(shader.fragmentShader).toContain('material.clearcoat *= 1.0 - wDeck;');
  });

  it('paints a deck only on hulls that have one', () => {
    expect(hullWeathering('cargo-ship').deck).toBe(true);
    expect(hullWeathering('lifeboat').deck).toBe(false);
    // A clean hull with a deck still gets the deck paint.
    const mat = new THREE.MeshStandardMaterial();
    applyHullWeathering(mat, -1, { grime: 0, rust: 0, deck: true }, 0x4b5568);
    expect(mat.customProgramCacheKey()).toBe('vessel-hull-weathering');
  });

  it('follows the local sheer along the hull', () => {
    // Three stations (x = 0, 10, 20 m): a low waist between a raised stern and a high bow.
    const p = [0, 6, 0, 0, -2, 0, 10, 4, 0, 10, -2, 0, 20, 9, 0, 20, -2, 0];
    const s = sheerHeights(p, 1);
    expect(Array.from(s)).toEqual([6, 6, 4, 4, 9, 9]);
  });

  it('smooths across neighbouring bins', () => {
    const s = sheerHeights([0, 5, 0, 1.5, 1, 0, 3, 2, 0], 1);
    // The middle vertex (bin 1) sees bins 0 and 2.
    expect(s[1]).toBe(5);
    expect(s[2]).toBe(2);
  });
});

describe('hull fouling', () => {
  const compile = (mat: THREE.MeshStandardMaterial) => {
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as never, null as never);
    return shader;
  };

  it('adds the fouling film and underwater caustics to a weathered hull', () => {
    const mat = new THREE.MeshStandardMaterial();
    const uw = createUwUniforms();
    applyHullWeathering(mat, -3, hullWeathering('cargo-ship'), 0xffffff, uw);
    setHullFouling(mat, true);
    expect(mat.defines).toHaveProperty('HULL_FOULING');
    const shader = compile(mat);
    expect(shader.fragmentShader).toContain('#ifdef HULL_FOULING');
    expect(shader.fragmentShader).toContain('wFoul');
    expect(shader.uniforms.uUwCaustic).toBe(uw.uUwCaustic);
  });

  it('keeps caustics off the hull where it shades itself', () => {
    const mat = new THREE.MeshStandardMaterial();
    const uw = createUwUniforms();
    applyHullWeathering(mat, -3, hullWeathering('cargo-ship'), 0xffffff, uw);
    setHullFouling(mat, true);
    setUnderwaterShadow(mat, true);
    const shader = compile(mat);
    expect(shader.uniforms.uUwShadow).toBe(uw.uUwShadow);
    expect(shader.uniforms.uUwShadowMatrix).toBe(uw.uUwShadowMatrix);
    expect(shader.fragmentShader).toContain('wC *= 1.0 - uwHullShadow(vUwWorld)');
  });

  it('leaves a hull that is not weathered alone', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyHullWeathering(mat, -2, hullWeathering('wigley'), 0x4b5568, createUwUniforms());
    setHullFouling(mat, true);
    expect(mat.defines ?? {}).not.toHaveProperty('HULL_FOULING');
  });

  it('compiles a separate program with fouling on, and goes back with it off', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyHullWeathering(mat, -3, hullWeathering('trawler'), 0xffffff, createUwUniforms());
    const off = mat.customProgramCacheKey();
    setHullFouling(mat, true);
    const on = mat.customProgramCacheKey();
    expect(on).not.toBe(off);
    setHullFouling(mat, false);
    expect(mat.customProgramCacheKey()).toBe(off);
    expect(mat.defines ?? {}).not.toHaveProperty('HULL_FOULING');
  });
});

describe('hull weathering program', () => {
  it('is unchanged by the shared noise export', async () => {
    const THREE = await import('three');
    const { applyHullWeathering } = await import('./weathering');
    const mat = new THREE.MeshPhysicalMaterial();
    applyHullWeathering(mat, 2, { grime: 1, rust: 1, deck: true }, 0x777777);
    const sh = {
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
      uniforms: {},
    };
    mat.onBeforeCompile(sh as never, {} as never);
    const sha = async (s: string) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    // Pinned before WEATHER_NOISE_GLSL was split out (Task 2 of the ship close-up plan).
    expect(await sha(sh.fragmentShader)).toBe(
      '6dfa3df9da15a8ea91bf32133c4fadb72086280f34274d1813347ed07f0a48f0',
    );
    expect(await sha(sh.vertexShader)).toBe(
      '845d917d3df4cd9f0f7b0ce6692eeabc72278d7aec1131e50ac4961608da21cd',
    );
  });
});
