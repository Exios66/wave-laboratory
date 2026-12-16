import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { spoutAt } from './waterspout';
import { WaterspoutLayer } from './waterspoutLayer';

const camera = new THREE.PerspectiveCamera(50, 1.6, 0.2, 40000);
camera.position.set(100, 30, -50);

function meshes(layer: WaterspoutLayer): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  layer.object.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

describe('WaterspoutLayer', () => {
  // The middle of the first spout's life.
  let mid = -1;
  for (let t = 0; t < 36000 && mid < 0; t += 5) {
    const s = spoutAt(new WaterspoutLayer().seed, t);
    if (s) mid = s.start + s.life / 2 - 30;
  }
  const windFromRad = Math.PI / 2; // From the east: drifts west (−x).
  const open = () => 1;
  const base = { t: mid, dt: 10, gateAt: open, windFromRad, windSpeed: 15, camera, light: 0.6 };
  /** Metres from the camera, across the sea. */
  const fromCamera = (x: number, z: number) =>
    Math.hypot(x - camera.position.x, z - camera.position.z);

  it('is one mesh, drawn only on High and up with a spout under a squall', () => {
    for (const input of [
      { ...base, tier: 'mid' as const },
      { ...base, tier: 'lite' as const },
      { ...base, tier: 'full' as const, gateAt: () => 0 },
    ]) {
      const layer = new WaterspoutLayer();
      layer.update(input);
      expect(layer.active).toBe(false);
      expect(meshes(layer)[0]!.visible).toBe(false);
    }
    const layer = new WaterspoutLayer();
    expect(meshes(layer)).toHaveLength(1);
    layer.update({ ...base, tier: 'full' });
    expect(layer.active).toBe(true);
    expect(meshes(layer)[0]!.visible).toBe(true);
  });

  it('draws nothing for a gate that is not a number', () => {
    const layer = new WaterspoutLayer();
    layer.update({ ...base, tier: 'full', gateAt: () => Number.NaN });
    expect(layer.active).toBe(false);
    layer.update({ ...base, tier: 'full', dt: Number.NaN });
    expect(layer.active).toBe(false);
  });

  it('forms under the squall where it stands, not where the camera is', () => {
    // Spouts form 1.5–4 km out. A squall over the camera alone raises none (and would hide one
    // in its downpour); a squall out there raises one the camera can see from clear air.
    const near = new WaterspoutLayer();
    near.update({ ...base, tier: 'full', gateAt: (x, z) => (fromCamera(x, z) < 1000 ? 1 : 0) });
    expect(near.active).toBe(false);
    const far = new WaterspoutLayer();
    far.update({ ...base, tier: 'full', gateAt: (x, z) => (fromCamera(x, z) > 1000 ? 1 : 0) });
    expect(far.active).toBe(true);
  });

  it('opens over about 5 s and outlives the squall front by a minute or so', () => {
    const layer = new WaterspoutLayer();
    layer.update({ ...base, tier: 'full', dt: 1 });
    expect(layer.gate).toBeCloseTo(0.2, 6);
    layer.update({ ...base, tier: 'full', dt: 10 });
    expect(layer.gate).toBe(1);
    layer.update({ ...base, tier: 'full', gateAt: () => 0, dt: 30 });
    expect(layer.active).toBe(true);
    layer.update({ ...base, tier: 'full', gateAt: () => 0, dt: 60 });
    expect(layer.active).toBe(false);
  });

  it('dissolves within seconds when the weather no longer brings squalls, even while paused', () => {
    const layer = new WaterspoutLayer();
    layer.update({ ...base, tier: 'full', dt: 10 });
    expect(layer.gate).toBe(1);
    // Switched to Calm, paused: no sim time passes, but the screen keeps its wall clock.
    const calm = { ...base, tier: 'full' as const, gateAt: () => 0, squalls: false, dt: 0 };
    layer.update({ ...calm, wallDt: 3 });
    expect(layer.active).toBe(true);
    layer.update({ ...calm, wallDt: 3 });
    expect(layer.active).toBe(false);
  });

  it('reads as a dark rope against the sky beneath a squall, at most a little see-through', () => {
    // Behind it the overcast under a squall is about 0.35 (linear); a funnel as light as that
    // vanished in the browser. In full daylight it is a dark grey and nearly opaque at its edges.
    const layer = new WaterspoutLayer();
    layer.update({ ...base, tier: 'full', light: 1 });
    const mat = meshes(layer)[0]!.material as THREE.ShaderMaterial;
    const c = mat.uniforms.uColor!.value as THREE.Color;
    expect(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b).toBeLessThan(0.25);
    expect(mat.uniforms.uAlpha!.value).toBeGreaterThanOrEqual(0.8);
  });

  it('stands on the sea and reaches the cloud base', () => {
    const layer = new WaterspoutLayer();
    const [mesh] = meshes(layer);
    layer.update({ ...base, tier: 'full' });
    mesh!.updateMatrixWorld(true);
    mesh!.geometry.computeBoundingBox();
    const box = mesh!.geometry.boundingBox!.clone().applyMatrix4(mesh!.matrixWorld);
    expect(box.min.y).toBeCloseTo(0, 3);
    expect(box.max.y).toBeGreaterThan(540);
    expect(box.max.y).toBeLessThan(660);
  });

  it('holds still while sim time stands still, whatever the wind where the camera is', () => {
    // The wind reaches the layer as sampled at the camera, so moving the camera changes it.
    const layer = new WaterspoutLayer();
    const [mesh] = meshes(layer);
    layer.update({ ...base, tier: 'full' });
    const p0 = mesh!.position.clone();
    layer.update({ ...base, tier: 'full', dt: 0, windSpeed: 40 });
    expect(mesh!.position.distanceTo(p0)).toBeLessThan(1e-6);
    // Time moving on drifts it at the wind of the moment, from where it stood.
    layer.update({ ...base, tier: 'full', t: mid + 60, windSpeed: 15 });
    expect(mesh!.position.x - p0.x).toBeCloseTo(-0.6 * 15 * 60, 3);
    layer.dispose();
  });

  it('opens the foot as it forms without doubling the rest of the funnel', () => {
    // The reveal mask (0-1) joins the full reach by max, not by adding a second 1.
    const fs = (meshes(new WaterspoutLayer())[0]!.material as THREE.ShaderMaterial).fragmentShader;
    expect(fs).not.toMatch(/\)\s*\+\s*step\(0\.999, uReach\)/);
    expect(fs).toMatch(/max\(\s*smoothstep\(1\.0 - uReach/);
  });

  it('drifts downwind', () => {
    const layer = new WaterspoutLayer();
    const [mesh] = meshes(layer);
    layer.update({ ...base, tier: 'full' });
    const p0 = mesh!.position.clone();
    // The camera moving does not drag the spout with it.
    camera.position.x += 500;
    layer.update({ ...base, tier: 'full', t: mid + 60 });
    camera.position.x -= 500;
    const d = mesh!.position.clone().sub(p0);
    expect(d.x).toBeLessThan(-100);
    expect(Math.abs(d.z)).toBeLessThan(1);
    layer.dispose();
  });
});

describe('WaterspoutLayer warm-up', () => {
  const alpha = (layer: WaterspoutLayer) =>
    (meshes(layer)[0]!.material as THREE.ShaderMaterial).uniforms.uAlpha!.value as number;
  const calm = {
    t: 0,
    dt: 0.1,
    gateAt: () => 0,
    windFromRad: 0,
    windSpeed: 5,
    camera,
    light: 0.6,
    tier: 'full' as const,
  };

  it('draws once with nothing showing, so its shader is built before the first spout', () => {
    const layer = new WaterspoutLayer();
    layer.update(calm);
    layer.warm();
    expect(meshes(layer)[0]!.visible).toBe(true);
    expect(alpha(layer)).toBe(0);
    expect(layer.active).toBe(false);
    layer.update(calm);
    expect(meshes(layer)[0]!.visible).toBe(false);
    expect(layer.active).toBe(false);
  });
});
