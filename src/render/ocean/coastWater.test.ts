import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { COAST_CELL, COAST_TILE, CoastField } from '../../ocean/coast/coastField';
import { resolveIfdefs } from './glslPreprocess';
import { OCEAN_FRAG, OCEAN_VERT } from './shaders';
import { HULL_OCEAN_UNIFORMS, applyHullWetting } from '../vessel/hullWettingMaterial';
import { COAST_GLSL, CoastWater, sampleCoastWindow, setCoastDefine } from './coastWater';

const NAMES = new Set(['HERO_WATER', 'HERO_CINEMATIC', 'MIST', 'COAST']);
const on = (src: string) => resolveIfdefs(src, new Set(['COAST']), NAMES);
const off = (src: string) => resolveIfdefs(src, new Set(), NAMES);

/** A 100 m island at the origin in a 40 m sea, with a 10 s swell and a 3 s wind sea. */
function field(): CoastField {
  const band = (period: number, energy: number) => ({
    period,
    wavelength: (9.81 * period * period) / (2 * Math.PI),
    dirX: 1,
    dirY: 0,
    energy,
  });
  return new CoastField({
    depthAt: (x, y) => (Math.hypot(x, y) < 100 ? 0 : 40),
    envDepth: 40,
    g: 9.81,
    bands: [band(10, 0.7), band(3, 0.3), band(1.5, 0), band(0.7, 0)],
    hsOpen: 2,
    wind: 10,
  });
}

describe('the drawn coastal sea', () => {
  it('scales every cascade and analytic wave by its band, only under COAST', () => {
    const vert = on(OCEAN_VERT);
    const cascades = vert.split('\n').filter((l) => l.includes('cascadeSample(uC'));
    expect(cascades).toHaveLength(4);
    for (const line of cascades) expect(line).toMatch(/coastBand\(\d\) \* cascadeSample/);
    expect(vert).toContain('amp *= coastRegFactor(i);');
    const displacement = vert.slice(0, vert.indexOf('vec4 seaOrbital('));
    const uses = displacement.match(/coastBand\(\d\) \*|coastRegFactor\(i\)/g) ?? [];
    expect(uses).toHaveLength(5);
    for (const src of [OCEAN_VERT, OCEAN_FRAG]) {
      expect(off(src)).not.toMatch(/coast/i);
    }
  });

  it('scales the cascade slopes and lays surf where the coast breaks the sea', () => {
    const frag = on(OCEAN_FRAG);
    for (const s of ['s0', 's1', 's2', 's3'])
      expect(frag).toMatch(new RegExp(`${s} \\*= vCoast\\.`));
    expect(frag).toContain('foamAcc = max(foamAcc, smoothstep(0.05, 0.4, vCoastBreak));');
    expect(frag.indexOf('vCoastBreak));')).toBeLessThan(frag.indexOf('float coverage ='));
  });

  it('thins the foam maps’ whitecap trails where the coast shelters their band', () => {
    const lines = on(OCEAN_FRAG).split('\n');
    const maps = ['uF0', 'uF1', 'uF2'];
    maps.forEach((map, n) => {
      const at = lines.findIndex((l) => l.includes(`foamSample(${map},`));
      expect(at).toBeGreaterThan(-1);
      expect(lines[at + 1]!.trim().startsWith(`f *= min(vCoast.${'xyz'[n]}, 1.0);`)).toBe(true);
    });
  });

  it('thins the wind’s foam streaks where the coast shelters the sea', () => {
    const frag = on(OCEAN_FRAG);
    const at = frag.indexOf('streaks *= min(1.0, dot(vCoast, vec4(0.25)));');
    expect(at).toBeGreaterThan(frag.indexOf('float streaks = 0.0;'));
    expect(at).toBeLessThan(frag.indexOf('float coverage ='));
  });

  it('gives the velocity and pressure overlays the same coastal sea', () => {
    const vert = on(OCEAN_VERT);
    const orbital = vert.slice(
      vert.indexOf('vec4 seaOrbital('),
      vert.indexOf('\n}', vert.indexOf('vec4 seaOrbital(')),
    );
    expect(orbital).toContain('amp *= coastRegFactor(i);');
    for (const n of [0, 1, 2, 3])
      expect(orbital).toContain(`coastBand(${n}) * cascadeVelocity(uV${n},`);
  });

  it('skips the window’s texture reads where the window has faded out', () => {
    for (const fn of ['vec4 coastFactors(', 'float coastBreaking(']) {
      const body = COAST_GLSL.slice(
        COAST_GLSL.indexOf(fn),
        COAST_GLSL.indexOf('\n}', COAST_GLSL.indexOf(fn)),
      );
      const early = body.search(/if \(e <= 0\.0\) return/);
      expect(early).toBeGreaterThan(-1);
      expect(early).toBeLessThan(body.indexOf('coastTexel('));
    }
  });

  it('gives the hull waterline the same coastal sea', () => {
    const water = new CoastWater();
    for (const name of Object.keys(water.uniforms)) expect(HULL_OCEAN_UNIFORMS).toContain(name);
    const mat = new THREE.MeshStandardMaterial();
    const handle = applyHullWetting(mat, water.uniforms, 0, 10);
    handle.setCoast(true);
    expect(mat.defines?.COAST).toBe('');
    handle.setCoast(false);
    expect('COAST' in (mat.defines ?? {})).toBe(false);
  });

  it('reads the window as the physics reads the field, fading to the open sea at its edge', () => {
    const f = field();
    const win = f.window(150, -40, 8);
    const span = win.cells * COAST_CELL;
    expect(span).toBe(8 * COAST_TILE);
    let seed = 7;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let k = 0; k < 200; k++) {
      const x = win.originX + 128 + rand() * (span - 256);
      const y = win.originY + 128 + rand() * (span - 256);
      for (let band = 0; band < 2; band++) {
        expect(sampleCoastWindow(win, x, y, band)).toBeCloseTo(f.factor(x, y, band), 6);
      }
    }
    // Across the outer 128 m the factor eases to 1, and it is 1 beyond the window.
    const blocked = { ...win, factors: new Float32Array(win.factors.length).fill(0.25) };
    const y = win.originY + span / 2;
    expect(sampleCoastWindow(blocked, win.originX + 200, y, 0)).toBeCloseTo(0.25, 6);
    const mid = sampleCoastWindow(blocked, win.originX + 64, y, 0);
    expect(mid).toBeGreaterThan(0.25);
    expect(mid).toBeLessThan(1);
    expect(sampleCoastWindow(blocked, win.originX + 1, y, 0)).toBeGreaterThan(mid);
    expect(sampleCoastWindow(blocked, win.originX - 5, y, 0)).toBe(1);
    expect(sampleCoastWindow(blocked, win.originX + span + 5, y, 3)).toBe(1);
  });

  it('drops the define and frees the window when the coast goes', () => {
    const water = new CoastWater();
    const mat = new THREE.ShaderMaterial();
    const win = field().window(0, 0, 2);
    water.setWindow(win);
    setCoastDefine(mat, water.on);
    expect(mat.defines.COAST).toBe('');
    const tex = [water.uniforms.uCoastA!.value, water.uniforms.uCoastB!.value] as THREE.Texture[];
    expect(tex.every((t) => t instanceof THREE.DataTexture)).toBe(true);
    expect((water.uniforms.uCoastOrigin!.value as THREE.Vector2).toArray()).toEqual([
      win.originX,
      win.originY,
    ]);
    expect(water.uniforms.uCoastCells!.value).toBe(win.cells);
    const freed = tex.map((t) => {
      const spy = vi.fn();
      t.addEventListener('dispose', spy);
      return spy;
    });
    const version = mat.version;
    water.setWindow(null);
    setCoastDefine(mat, water.on);
    expect(water.on).toBe(false);
    expect('COAST' in mat.defines).toBe(false);
    expect(mat.version).toBeGreaterThan(version);
    for (const spy of freed) expect(spy).toHaveBeenCalledTimes(1);
    // Setting the same state again does not recompile.
    const v2 = mat.version;
    setCoastDefine(mat, false);
    expect(mat.version).toBe(v2);
  });

  it('frees the old window when a new one arrives', () => {
    const water = new CoastWater();
    const f = field();
    water.setWindow(f.window(0, 0, 2));
    const old = water.uniforms.uCoastA!.value as THREE.Texture;
    const spy = vi.fn();
    old.addEventListener('dispose', spy);
    water.setWindow(f.window(600, 0, 2));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(water.uniforms.uCoastA!.value).not.toBe(old);
  });

  it('tells each analytic wave its band', () => {
    const water = new CoastWater();
    water.setRegularBands(new Uint8Array([0, 3, 1, 2, 2]));
    const v = water.uniforms.uRegBand!.value as THREE.Vector4[];
    expect(v).toHaveLength(12);
    expect(v[0]!.toArray()).toEqual([0, 3, 1, 2]);
    expect(v[1]!.toArray()).toEqual([2, 0, 0, 0]);
  });
});
