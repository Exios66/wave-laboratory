import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { curtainCount, curtainPlacement } from './rainCurtains';
import { RainCurtainLayer } from './rainCurtainLayer';
import LAYER_SOURCE from './rainCurtainLayer.ts?raw';

function meshOf(layer: RainCurtainLayer): THREE.InstancedMesh {
  const found: THREE.InstancedMesh[] = [];
  layer.object.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) found.push(o as THREE.InstancedMesh);
  });
  expect(found).toHaveLength(1);
  return found[0]!;
}

const camera = new THREE.PerspectiveCamera();
camera.position.set(300, 20, -400);

describe('RainCurtainLayer', () => {
  it('hangs curtainCount curtains in one instanced mesh', () => {
    const layer = new RainCurtainLayer();
    for (const rain of [0, 1, 6, 30, 120]) {
      layer.update({
        rainMmH: rain,
        tier: 'full',
        windFromRad: 0.4,
        camera,
        light: 0.5,
        sunDir: null,
        cloud: 0,
      });
      const mesh = meshOf(layer);
      expect(mesh.count).toBe(curtainCount(rain, 'full'));
      expect(mesh.visible).toBe(mesh.count > 0);
    }
    layer.update({
      rainMmH: 120,
      tier: 'lite',
      windFromRad: 0.4,
      camera,
      light: 0.5,
      sunDir: null,
      cloud: 0,
    });
    expect(meshOf(layer).count).toBe(0);
    layer.dispose();
  });

  it('stands each curtain at its placement around the camera, upright and facing it', () => {
    const layer = new RainCurtainLayer();
    layer.update({
      rainMmH: 30,
      tier: 'full',
      windFromRad: 1.1,
      camera,
      light: 1,
      sunDir: null,
      cloud: 0,
    });
    const mesh = meshOf(layer);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      m.decompose(p, q, sc);
      const place = curtainPlacement(layer.seed, i, 1.1);
      // Compass bearing: north is −z, east is +x.
      const dx = p.x - camera.position.x;
      const dz = p.z - camera.position.z;
      expect(Math.hypot(dx, dz)).toBeCloseTo(place.distanceM, 3);
      expect(Math.atan2(dx, -dz)).toBeCloseTo(
        Math.atan2(Math.sin(place.bearing), Math.cos(place.bearing)),
        5,
      );
      expect(sc.x).toBeCloseTo(place.widthM, 3);
      // Its face (local +z) points back toward the camera, level with the sea.
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      expect(n.y).toBeCloseTo(0, 6);
      expect(n.x * -dx + n.z * -dz).toBeGreaterThan(0);
    }
    layer.dispose();
  });

  it('lays a rainbow on the curtains opposite a low sun', () => {
    const layer = new RainCurtainLayer();
    const deg = Math.PI / 180;
    const sun = new THREE.Vector3(0, Math.sin(20 * deg), Math.cos(20 * deg));
    const base = { rainMmH: 30, tier: 'full' as const, windFromRad: 0.4, camera, light: 1 };
    layer.update({ ...base, sunDir: sun, cloud: 0.2 });
    const u = meshOf(layer).material as THREE.ShaderMaterial;
    expect((u.uniforms.uAntiSun!.value as THREE.Vector3).toArray()).toEqual(
      sun.clone().negate().toArray(),
    );
    expect(u.uniforms.uBow!.value).toBeGreaterThan(0);
    expect(layer.bowStrength).toBe(u.uniforms.uBow!.value);
    expect(u.fragmentShader).toContain('rainbowColor(');
    // No bow with the sun down, high, behind thick cloud, or with no sun (moonlight).
    for (const [s, cloud] of [
      [new THREE.Vector3(0, -0.1, 1).normalize(), 0.2],
      [new THREE.Vector3(0, 1, 0.3).normalize(), 0.2],
      [sun, 0.95],
      [null, 0.2],
    ] as const) {
      layer.update({ ...base, sunDir: s, cloud });
      expect(u.uniforms.uBow!.value).toBe(0);
    }
    layer.dispose();
  });

  it('hangs a near shower opposite the sun while a bow shows, whatever the wind', () => {
    const layer = new RainCurtainLayer();
    const deg = Math.PI / 180;
    // A low sun in the south, and the wind from the south too: every upwind curtain stands on the
    // sun's side of the sky, where no bow can be.
    const sun = new THREE.Vector3(0, Math.sin(20 * deg), Math.cos(20 * deg));
    const base = { rainMmH: 8, tier: 'full' as const, windFromRad: Math.PI, camera, light: 1 };
    layer.update({ ...base, sunDir: sun, cloud: 0.2 });
    const mesh = meshOf(layer);
    const n = curtainCount(8, 'full');
    expect(mesh.count).toBe(n + 1);
    const fade = mesh.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute;
    for (let i = 0; i < mesh.count; i++) {
      // The storm's own curtains are drawn in full; the bow's fades with it.
      expect(fade.getX(i)).toBeCloseTo(i < n ? 1 : layer.bowStrength / 0.55, 5);
    }
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    mesh.getMatrixAt(n, m);
    m.decompose(p, q, sc);
    const dx = p.x - camera.position.x;
    const dz = p.z - camera.position.z;
    const d = Math.hypot(dx, dz);
    // Due north, opposite the sun, and near enough (1.5 km at most) for the shower's own murk.
    expect(Math.atan2(dx, -dz)).toBeCloseTo(0, 5);
    expect(d).toBeLessThanOrEqual(1500);
    // The whole primary bow falls inside the dense part of it: its feet within the middle 70%
    // of its width, its top (42° − 20° up) within the lower 45% of its height.
    const feet = Math.acos(Math.cos(41.5 * deg) / Math.cos(20 * deg));
    expect(d * Math.tan(feet)).toBeLessThan(0.35 * sc.x);
    expect(d * Math.tan(22 * deg) + camera.position.y).toBeLessThan(0.45 * sc.y);
    // No bow, no extra curtain.
    layer.update({ ...base, sunDir: new THREE.Vector3(0, 1, 0.3).normalize(), cloud: 0.2 });
    expect(mesh.count).toBe(n);
    layer.update({ ...base, rainMmH: 0, sunDir: sun, cloud: 0.2 });
    expect(mesh.count).toBe(0);
    layer.dispose();
  });
});

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('rain curtains without a bow', () => {
  const frag = /const FRAG = \/\* glsl \*\/ `([\s\S]*?)`;/.exec(LAYER_SOURCE)![1]!;

  it('resolve to the curtain program from before the rainbow, less the bow and the fade', async () => {
    // Take out what the rainbow added: its uniforms and chunk, the branch that only runs while
    // uBow > 0, and the per-curtain fade (1 on every curtain but the bow's own).
    const bowBlock = /\n {2}if \(uBow > 0\.0\) \{[\s\S]*?\n {2}\}/;
    expect(frag).toMatch(bowBlock);
    const plain = frag
      .replace(bowBlock, '')
      .replace('uniform vec3 uAntiSun;\n', '')
      .replace('uniform float uBow;\n', '')
      .replace('varying float vFade;\n', '')
      .replace('varying vec3 vWorld;\n', '')
      .replace('${RAINBOW_GLSL}\n', '')
      .replace(' * vFade', '')
      .replace('  vec3 col = uColor;\n', '')
      .replace('vec4(col, a)', 'vec4(uColor, a)');
    // The fragment shader as it was before the rainbow (c9ecaff~1).
    expect(await sha256(plain)).toBe(
      '73a7b16efd56c1258238738f482e0291360ec457c94df36e6599af3984ae24c1',
    );
  });

  it('draw every curtain at full strength with the bow off', () => {
    const layer = new RainCurtainLayer();
    const sunHigh = new THREE.Vector3(0, 1, 0);
    layer.update({
      rainMmH: 20,
      tier: 'full',
      windFromRad: 0,
      camera,
      light: 1,
      sunDir: sunHigh,
      cloud: 0.5,
    });
    const mesh = meshOf(layer);
    expect(layer['material'].uniforms.uBow!.value).toBe(0);
    const fade = mesh.geometry.getAttribute('aFade') as THREE.InstancedBufferAttribute;
    expect(mesh.count).toBe(curtainCount(20, 'full'));
    for (let i = 0; i < mesh.count; i++) expect(fade.getX(i)).toBe(1);
  });
});
