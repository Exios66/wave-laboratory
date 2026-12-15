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
  const layer = new WaterspoutLayer();
  // The middle of the first spout's life.
  let mid = -1;
  for (let t = 0; t < 36000 && mid < 0; t += 5) {
    const s = spoutAt(layer.seed, t);
    if (s) mid = s.start + s.life / 2 - 30;
  }
  const windFromRad = Math.PI / 2; // From the east: drifts west (−x).
  const base = { t: mid, gate: 1, windFromRad, windSpeed: 15, camera, light: 0.6 };

  it('is one mesh, drawn only on High and up with a spout under a squall', () => {
    expect(meshes(layer)).toHaveLength(1);
    const [mesh] = meshes(layer);
    for (const input of [
      { ...base, tier: 'mid' as const },
      { ...base, tier: 'lite' as const },
      { ...base, tier: 'full' as const, gate: 0 },
    ]) {
      layer.update(input);
      expect(layer.active).toBe(false);
      expect(mesh!.visible).toBe(false);
    }
    layer.update({ ...base, tier: 'full' });
    expect(layer.active).toBe(true);
    expect(mesh!.visible).toBe(true);
  });

  it('draws nothing for a gate that is not a number', () => {
    layer.update({ ...base, tier: 'full', gate: Number.NaN });
    expect(layer.active).toBe(false);
  });

  it('stands on the sea and reaches the cloud base', () => {
    const [mesh] = meshes(layer);
    layer.update({ ...base, tier: 'full' });
    mesh!.updateMatrixWorld(true);
    mesh!.geometry.computeBoundingBox();
    const box = mesh!.geometry.boundingBox!.clone().applyMatrix4(mesh!.matrixWorld);
    expect(box.min.y).toBeCloseTo(0, 3);
    expect(box.max.y).toBeGreaterThan(540);
    expect(box.max.y).toBeLessThan(660);
  });

  it('drifts downwind', () => {
    const [mesh] = meshes(layer);
    layer.update({ ...base, tier: 'full' });
    const p0 = mesh!.position.clone();
    // The camera moving does not drag the spout with it.
    camera.position.x += 500;
    layer.update({ ...base, tier: 'full', t: mid + 60 });
    const d = mesh!.position.clone().sub(p0);
    expect(d.x).toBeLessThan(-100);
    expect(Math.abs(d.z)).toBeLessThan(1);
    layer.dispose();
  });
});
