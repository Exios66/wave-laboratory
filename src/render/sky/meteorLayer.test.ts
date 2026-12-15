import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MeteorLayer } from './meteorLayer';
import { meteorAt } from './meteors';

const camera = new THREE.PerspectiveCamera(50, 1.6, 0.2, 40000);
camera.position.set(100, 30, -50);

/** A wall time in the middle of a meteor's flight, and one between meteors, for a seed. */
function times(seed: number, hours: number): { during: number; between: number } {
  let during = -1;
  let between = -1;
  for (let t = 0; t < 3600 && (during < 0 || between < 0); t += 0.25) {
    const m = meteorAt(seed, t, hours);
    if (m && during < 0) during = m.start + 0.4 * m.duration;
    if (!m && between < 0) between = t;
  }
  return { during, between };
}

function meshes(layer: MeteorLayer): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  layer.object.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
  });
  return out;
}

describe('MeteorLayer', () => {
  const layer = new MeteorLayer();
  const { during, between } = times(layer.seed, 23);
  const night = {
    hours: 23,
    sunElevationDeg: -30,
    cloud: 0.1,
    visibilityKm: 30,
    tier: 'full' as const,
    camera,
    heightPx: 800,
  };

  it('is one mesh drawn only while a meteor crosses a night sky on Medium and up', () => {
    expect(meshes(layer)).toHaveLength(1);
    const [mesh] = meshes(layer);
    for (const tier of ['mid', 'full'] as const) {
      layer.update({ ...night, tier, wallT: during });
      expect(layer.active).toBe(true);
      expect(mesh!.visible).toBe(true);
    }
    for (const input of [
      { ...night, wallT: during, tier: 'lite' as const },
      { ...night, wallT: during, sunElevationDeg: 10 },
      { ...night, wallT: during, cloud: 0.9 },
      { ...night, wallT: between },
    ]) {
      layer.update(input);
      expect(layer.active).toBe(false);
      expect(mesh!.visible).toBe(false);
    }
  });

  it('keeps its geometry and material across updates', () => {
    const [mesh] = meshes(layer);
    const geo = mesh!.geometry;
    const mat = mesh!.material;
    for (let t = during - 2; t < during + 2; t += 0.1) layer.update({ ...night, wallT: t });
    expect(mesh!.geometry).toBe(geo);
    expect(mesh!.material).toBe(mat);
    layer.dispose();
  });
});
