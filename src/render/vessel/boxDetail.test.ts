import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { resolveIfdefs } from '../ocean/glslPreprocess';
import { applyBoxDetail, setBoxFrame, setShipDetail } from './boxDetail';
import { applyWindows } from './detail';

const NAMES = new Set(['SHIP_DETAIL', 'SHIP_CINEMATIC']);

function compiled(mat: THREE.Material): {
  vertexShader: string;
  fragmentShader: string;
  uniforms?: Record<string, THREE.IUniform>;
} {
  const shader = {
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: {} as Record<string, THREE.IUniform>,
  };
  mat.onBeforeCompile(
    shader as unknown as THREE.WebGLProgramParametersWithUniforms,
    {} as THREE.WebGLRenderer,
  );
  return shader;
}

describe('box detail', () => {
  it('sets a box frame on every vertex', () => {
    const geo = new THREE.BoxGeometry(2, 4, 6);
    setBoxFrame(geo, new THREE.Vector3(1, 2, 3), 0.02);
    const pos = geo.getAttribute('position');
    const local = geo.getAttribute('aBoxLocal');
    const half = geo.getAttribute('aBoxHalf');
    expect(local.count).toBe(pos.count);
    expect(half.itemSize).toBe(4);
    for (let i = 0; i < pos.count; i++) {
      expect([local.getX(i), local.getY(i), local.getZ(i)]).toEqual([
        pos.getX(i),
        pos.getY(i),
        pos.getZ(i),
      ]);
      expect(half.getX(i)).toBeCloseTo(1);
      expect(half.getY(i)).toBeCloseTo(2);
      expect(half.getZ(i)).toBeCloseTo(3);
      expect(half.getW(i)).toBeCloseTo(0.02);
    }
  });

  it('leaves Low and Medium programs unchanged', () => {
    for (const windows of [false, true]) {
      const plain = new THREE.MeshStandardMaterial();
      const mat = new THREE.MeshStandardMaterial();
      if (windows) {
        applyWindows(plain);
        applyWindows(mat);
      }
      applyBoxDetail(mat, { grime: 1, rust: 1 });
      const before = windows
        ? compiled(plain)
        : {
            vertexShader: THREE.ShaderLib.standard.vertexShader,
            fragmentShader: THREE.ShaderLib.standard.fragmentShader,
          };
      const after = compiled(mat);
      expect(after.vertexShader).not.toBe(before.vertexShader);
      expect(resolveIfdefs(after.vertexShader, new Set(), NAMES)).toBe(before.vertexShader);
      expect(resolveIfdefs(after.fragmentShader, new Set(), NAMES)).toBe(before.fragmentShader);
    }
  });

  it('switches the defines and recompiles only on change', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyBoxDetail(mat, { grime: 0.5, rust: 0.5 });
    const v0 = mat.version;
    setShipDetail(mat, true, false);
    expect(mat.defines).toHaveProperty('SHIP_DETAIL');
    expect(mat.defines).not.toHaveProperty('SHIP_CINEMATIC');
    const v1 = mat.version;
    expect(v1).toBeGreaterThan(v0);
    setShipDetail(mat, true, false);
    expect(mat.version).toBe(v1);
    setShipDetail(mat, true, true);
    expect(mat.defines).toHaveProperty('SHIP_CINEMATIC');
    setShipDetail(mat, false, true);
    expect(mat.defines ?? {}).not.toHaveProperty('SHIP_DETAIL');
    expect(mat.defines ?? {}).not.toHaveProperty('SHIP_CINEMATIC');
    expect(mat.customProgramCacheKey()).not.toContain('-ship');
    setShipDetail(mat, true, true);
    expect(mat.customProgramCacheKey()).toContain('-ship-cine');
  });

  it("carries each type's wear and none on clean types", () => {
    const clean = new THREE.MeshStandardMaterial();
    applyBoxDetail(clean, { grime: 0, rust: 0 });
    const worn = new THREE.MeshStandardMaterial();
    applyBoxDetail(worn, { grime: 0.8, rust: 0.6 });
    const wear = (m: THREE.Material) =>
      (m.userData.boxDetailUniforms as { uBoxWear: { value: THREE.Vector2 } }).uBoxWear.value;
    expect(wear(clean).toArray()).toEqual([0, 0]);
    expect(wear(worn).x).toBeCloseTo(0.8);
    expect(wear(worn).y).toBeCloseTo(0.6);
    const sh = compiled(worn);
    expect(sh.uniforms ?? {}).toBeDefined();
    const detail = resolveIfdefs(sh.fragmentShader, new Set(['SHIP_DETAIL']), NAMES);
    expect(detail).toContain('uBoxWear');
    expect(detail).toContain('wNoise');
  });

  it('takes the bevel footprint outside the per-pixel branch', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyBoxDetail(mat, { grime: 0.5, rust: 0.5 });
    for (const on of [['SHIP_DETAIL'], ['SHIP_DETAIL', 'SHIP_CINEMATIC']]) {
      const frag = resolveIfdefs(compiled(mat).fragmentShader, new Set(on), NAMES);
      const branch = frag.indexOf('if (radius > 0.0 && edgeDist < radius)');
      expect(branch).toBeGreaterThan(0);
      // Derivatives are undefined inside non-uniform control flow (GLSL ES 3.00, 8.14.1).
      expect(frag.indexOf('fwidth(edgeDist)')).toBeGreaterThan(0);
      expect(frag.indexOf('fwidth(edgeDist)')).toBeLessThan(branch);
    }
  });

  it('wears no paint on clean types', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyBoxDetail(mat, { grime: 0, rust: 0 });
    const frag = resolveIfdefs(compiled(mat).fragmentShader, new Set(['SHIP_DETAIL']), NAMES);
    // Every wear term is scaled by the type's weathering, so (0, 0) leaves the paint untouched.
    expect(frag).toMatch(/float worn = [^;]*boxWeathered/);
    expect(frag).toContain(
      'float boxWeathered = smoothstep(0.0, 0.15, max(uBoxWear.x, uBoxWear.y));',
    );
  });

  it('keeps the program cache key while the detail is off', () => {
    for (const windows of [false, true]) {
      const plain = new THREE.MeshStandardMaterial();
      const mat = new THREE.MeshStandardMaterial();
      if (windows) {
        applyWindows(plain);
        applyWindows(mat);
      }
      applyBoxDetail(mat, { grime: 1, rust: 1 });
      expect(mat.customProgramCacheKey()).toBe(plain.customProgramCacheKey());
      setShipDetail(mat, true, false);
      expect(mat.customProgramCacheKey()).not.toBe(plain.customProgramCacheKey());
      setShipDetail(mat, false, false);
      expect(mat.customProgramCacheKey()).toBe(plain.customProgramCacheKey());
    }
  });

  it('darkens the foot of deckhouse walls only with the define', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyBoxDetail(mat, { grime: 0, rust: 0, foot: 1 });
    const uniforms = mat.userData.boxDetailUniforms as { uBoxFoot: { value: number } };
    expect(uniforms.uBoxFoot.value).toBe(1);
    const cargo = new THREE.MeshStandardMaterial();
    applyBoxDetail(cargo, { grime: 0, rust: 0 });
    expect(
      (cargo.userData.boxDetailUniforms as { uBoxFoot: { value: number } }).uBoxFoot.value,
    ).toBe(0);
    const sh = compiled(mat);
    const FOOT = 'uBoxFoot * 0.35';
    expect(resolveIfdefs(sh.fragmentShader, new Set(['SHIP_DETAIL']), NAMES)).toContain(FOOT);
    expect(resolveIfdefs(sh.fragmentShader, new Set(), NAMES)).not.toContain(FOOT);
  });

  it('adds finer detail only with the Cinematic define', () => {
    const mat = new THREE.MeshStandardMaterial();
    applyBoxDetail(mat, { grime: 1, rust: 1 });
    const frag = compiled(mat).fragmentShader;
    const detail = resolveIfdefs(frag, new Set(['SHIP_DETAIL']), NAMES);
    const cine = resolveIfdefs(frag, new Set(['SHIP_DETAIL', 'SHIP_CINEMATIC']), NAMES);
    const plain = resolveIfdefs(frag, new Set(), NAMES);
    expect(cine).not.toBe(detail);
    // The bevel fades out a third later as a pixel grows.
    expect(detail).toContain('1.5 * edgeFw');
    expect(cine).toContain('1.0 * edgeFw');
    expect(cine).not.toContain('1.5 * edgeFw');
    // Wear gains a second, finer octave of noise.
    const FINE = 'wNoise(wp * 23.0)';
    expect(cine).toContain(FINE);
    expect(detail).not.toContain(FINE);
    expect(plain).toBe(resolveIfdefs(THREE.ShaderLib.standard.fragmentShader, new Set(), NAMES));
  });

  it('ignores materials it did not patch', () => {
    const mat = new THREE.MeshStandardMaterial();
    const v0 = mat.version;
    setShipDetail(mat, true, true);
    expect(mat.version).toBe(v0);
    expect(mat.defines ?? {}).not.toHaveProperty('SHIP_DETAIL');
  });
});
