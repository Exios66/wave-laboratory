import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MeteorLayer } from './meteorLayer';
import { meteorAt } from './meteors';
import RENDERER_SOURCE from '../LabRenderer.ts?raw';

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
    stars: 1,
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
      // A fixed sun below the horizon draws a starless sky: no meteor on it either.
      { ...night, wallT: during, sunElevationDeg: -10, stars: 0 },
    ]) {
      layer.update(input);
      expect(layer.active).toBe(false);
      expect(mesh!.visible).toBe(false);
    }
  });

  it('keeps each slot to the hour it was first seen at, so a clock change never pops a meteor mid-flight', () => {
    // A meteor the 04:00 rate admits and the 16:00 rate does not.
    let m = null as ReturnType<typeof meteorAt>;
    for (let t = 0; t < 36000 && !m; t += 0.25) {
      const at4 = meteorAt(layer.seed, t, 4);
      if (at4 && !meteorAt(layer.seed, t, 16)) m = at4;
    }
    expect(m).not.toBeNull();
    const mid = m!.start + 0.4 * m!.duration;
    // First seen at 16:00, then the clock jumps to 04:00 mid-flight: it stays hidden.
    const a = new MeteorLayer();
    a.update({ ...night, hours: 16, wallT: m!.start + 0.01 });
    expect(a.active).toBe(false);
    a.update({ ...night, hours: 4, wallT: mid });
    expect(a.active).toBe(false);
    // First seen at 04:00, then the clock jumps to 16:00: it finishes its flight.
    const b = new MeteorLayer();
    b.update({ ...night, hours: 4, wallT: m!.start + 0.01 });
    expect(b.active).toBe(true);
    b.update({ ...night, hours: 16, wallT: mid });
    expect(b.active).toBe(true);
    a.dispose();
    b.dispose();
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

describe('MeteorLayer warm-up', () => {
  const alpha = (layer: MeteorLayer) =>
    (meshes(layer)[0]!.material as THREE.ShaderMaterial).uniforms.uAlpha!.value as number;
  const night = {
    hours: 23,
    sunElevationDeg: -30,
    stars: 1,
    cloud: 0.1,
    visibilityKm: 30,
    tier: 'full' as const,
    camera,
    heightPx: 800,
  };

  it('draws once with nothing showing, so its shader is built before the first meteor', () => {
    const layer = new MeteorLayer();
    const { during, between } = times(layer.seed, 23);
    layer.update({ ...night, wallT: between });
    layer.warm();
    expect(meshes(layer)[0]!.visible).toBe(true);
    expect(alpha(layer)).toBe(0);
    // Not a meteor: the stats and the next frame see none.
    expect(layer.active).toBe(false);
    layer.update({ ...night, wallT: between });
    expect(meshes(layer)[0]!.visible).toBe(false);
    layer.update({ ...night, wallT: during });
    expect(layer.active).toBe(true);
    expect(alpha(layer)).toBeGreaterThan(0);
  });

  it('leaves a meteor already in the sky as it is', () => {
    const layer = new MeteorLayer();
    const { during } = times(layer.seed, 23);
    layer.update({ ...night, wallT: during });
    const shown = alpha(layer);
    layer.warm();
    expect(alpha(layer)).toBe(shown);
    expect(layer.active).toBe(true);
  });
});

describe('MeteorLayer in the renderer', () => {
  it('is gated by the stars the sky shows', () => {
    expect(RENDERER_SOURCE).toMatch(
      /this\.meteors\.update\(\{[^}]*stars: this\.lightState\?\.stars \?\? 0,/,
    );
  });
});
