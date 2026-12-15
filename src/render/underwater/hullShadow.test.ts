import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  godRaySteps,
  HULL_SHADOW_CLEAR,
  HULL_SHADOW_EXTENT,
  HULL_SHADOW_LAYER,
  HullShadow,
  hullShadowSize,
} from './hullShadow';
import { UnderwaterPass } from './UnderwaterPass';
import { createUwUniforms, patchUnderwaterMaterial, setUnderwaterShadow } from './uwMaterials';

describe('hull shadow sizing', () => {
  it('maps only on High and above, sharper on Ultra and Cinematic', () => {
    expect(hullShadowSize('low', false)).toBe(0);
    expect(hullShadowSize('medium', false)).toBe(0);
    expect(hullShadowSize('high', false)).toBe(1024);
    expect(hullShadowSize('ultra', false)).toBe(2048);
    expect(hullShadowSize('ultra', true)).toBe(2048);
  });

  it('marches more god-ray steps the higher the setting', () => {
    expect(godRaySteps('high', false)).toBe(12);
    expect(godRaySteps('ultra', false)).toBe(20);
    expect(godRaySteps('ultra', true)).toBe(32);
  });
});

/** A stand-in for the WebGL renderer that records what the shadow pass asks of it. */
function mockRenderer() {
  const calls: { op: string; arg?: unknown }[] = [];
  let target: THREE.WebGLRenderTarget | null = null;
  const clear = new THREE.Color(0, 0, 0);
  let alpha = 1;
  const r = {
    calls,
    getRenderTarget: () => target,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => {
      target = t;
      calls.push({ op: 'target', arg: t });
    },
    getClearColor: (c: THREE.Color) => c.copy(clear),
    getClearAlpha: () => alpha,
    setClearColor: (c: THREE.Color, a: number) => {
      clear.copy(c);
      alpha = a;
      calls.push({ op: 'clearColor', arg: c.r });
    },
    clear: () => calls.push({ op: 'clear' }),
    render: (scene: THREE.Scene, camera: THREE.Camera) =>
      calls.push({ op: 'render', arg: { scene, mask: camera.layers.mask } }),
  };
  return r;
}

describe('HullShadow', () => {
  it('clears to "no occluder" and draws only the hull layer, then restores the renderer', () => {
    const shadow = new HullShadow(256);
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    const r = mockRenderer();
    shadow.render(
      r as unknown as THREE.WebGLRenderer,
      scene,
      new THREE.Vector3(0, -4, 0),
      new THREE.Vector3(0.3, -0.9, 0.1).normalize(),
    );
    const clearAt = r.calls.findIndex((c) => c.op === 'clear');
    const clearColor = r.calls.filter((c) => c.op === 'clearColor')[0];
    expect(clearColor?.arg).toBe(HULL_SHADOW_CLEAR);
    expect(clearAt).toBeGreaterThan(-1);
    const draw = r.calls.find((c) => c.op === 'render')?.arg as { mask: number };
    expect(draw.mask).toBe(1 << HULL_SHADOW_LAYER);
    // Restored: the main render target and an untouched scene.
    expect(r.getRenderTarget()).toBeNull();
    expect(scene.overrideMaterial).toBeNull();
    shadow.dispose();
  });

  it('maps a point under the centre to the middle of the map, deeper along the sun', () => {
    const shadow = new HullShadow(256);
    const r = mockRenderer();
    const travel = new THREE.Vector3(0, -1, 0);
    shadow.render(
      r as unknown as THREE.WebGLRenderer,
      new THREE.Scene(),
      new THREE.Vector3(5, -4, 7),
      travel,
    );
    const a = new THREE.Vector3(5, -4, 7).applyMatrix4(shadow.matrix);
    const b = new THREE.Vector3(5, -10, 7).applyMatrix4(shadow.matrix);
    // Within half a texel of the middle: the centre is snapped to the texel grid.
    expect(Math.abs(a.x - 0.5)).toBeLessThanOrEqual(0.5 / 256 + 1e-9);
    expect(Math.abs(a.y - 0.5)).toBeLessThanOrEqual(0.5 / 256 + 1e-9);
    expect(b.z - a.z).toBeCloseTo(6, 4);
    shadow.dispose();
  });

  it('snaps to its texel grid, so the shadow does not crawl as the camera drifts', () => {
    const shadow = new HullShadow(256);
    const r = mockRenderer() as unknown as THREE.WebGLRenderer;
    const travel = new THREE.Vector3(0.3, -0.9, 0.1).normalize();
    const texel = HULL_SHADOW_EXTENT / 256;
    const probe = new THREE.Vector3(12, -8, -3);
    const at = (c: THREE.Vector3) => {
      shadow.render(r, new THREE.Scene(), c, travel);
      const q = probe.clone().applyMatrix4(shadow.matrix);
      return [q.x * 256, q.y * 256] as const;
    };
    const base = new THREE.Vector3(5.1, -4, 7.3);
    const [x0, y0] = at(base);
    // A sea point always lands at the same place within its texel, wherever the eye drifts.
    for (const d of [0.05, 0.13, 0.31, 1.7, 4.4]) {
      const [x, y] = at(base.clone().add(new THREE.Vector3(d, d * 0.4, -d * 0.7)));
      expect(x - Math.round(x - x0)).toBeCloseTo(x0, 4);
      expect(y - Math.round(y - y0)).toBeCloseTo(y0, 4);
    }
    // A sub-texel drift does not move the map at all.
    const [x1, y1] = at(base.clone().add(new THREE.Vector3(texel * 0.01, 0, 0)));
    expect(Math.abs(x1 - x0) < 1e-6 || Math.abs(Math.abs(x1 - x0) - 1) < 1e-6).toBe(true);
    expect(y1).toBeCloseTo(y0, 4);
    shadow.dispose();
  });

  it('stores distances relative to the eye, so a half float keeps centimetres', () => {
    const shadow = new HullShadow(256);
    const r = mockRenderer() as unknown as THREE.WebGLRenderer;
    const c = new THREE.Vector3(5, -4, 7);
    shadow.render(r, new THREE.Scene(), c, new THREE.Vector3(0, -1, 0));
    // Near the eye the stored values are small (half-float spacing ~1 cm below 16 m),
    // not ~300 m (spacing 25 cm), which striped the sunlit hull sides.
    expect(Math.abs(c.clone().applyMatrix4(shadow.matrix).z)).toBeLessThan(1);
    expect(shadow.depthShader).toContain('vDist = -mv.z - 300.0');
    shadow.dispose();
  });
});

describe('shadow hooks in the shaders', () => {
  it('recompiles the underwater pass only when its march steps or shadow change', () => {
    const pass = new UnderwaterPass(new THREE.PerspectiveCamera());
    const base = { kd: [0.1, 0.05, 0.03], inscatter: [0, 0.1, 0.2] } as const;
    pass.set({ ...base, raySteps: 12 });
    const v0 = pass.material.version;
    pass.set({ ...base, raySteps: 12 });
    expect(pass.material.version).toBe(v0);
    pass.set({ ...base, raySteps: 20 });
    expect(pass.material.defines.UW_RAY_STEPS).toBe(20);
    expect(pass.material.version).toBeGreaterThan(v0);
    const shadow = new HullShadow(64);
    pass.set({ ...base, raySteps: 20, shadow: { texture: shadow.texture, matrix: shadow.matrix } });
    expect(pass.material.defines).toHaveProperty('UW_SHADOW');
    expect(pass.uniforms.uUwShadow!.value).toBe(shadow.texture);
    expect(pass.material.fragmentShader).toContain('uwHullShadow');
    pass.set({ ...base, raySteps: 20, shadow: null });
    expect(pass.material.defines).not.toHaveProperty('UW_SHADOW');
    shadow.dispose();
  });

  it('switches the shadow test on the patched scenery materials', () => {
    const mat = new THREE.MeshStandardMaterial();
    const uw = createUwUniforms();
    patchUnderwaterMaterial(mat, uw, { surface: 'seabed' });
    setUnderwaterShadow(mat, true);
    expect(mat.defines).toHaveProperty('UW_SHADOW');
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uUwShadow).toBe(uw.uUwShadow);
    expect(shader.fragmentShader).toContain('uwHullShadow(vUwWorld)');
    setUnderwaterShadow(mat, false);
    expect(mat.defines).not.toHaveProperty('UW_SHADOW');
  });
});
