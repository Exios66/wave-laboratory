import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { SpriteLibrary, SpritePack } from '../scenery/sprites';
import type { SceneryFrame } from '../scenery/types';
import { MarineLifeLayer } from './marineLife';
import { createUwUniforms } from './uwMaterials';
import {
  fishPose,
  makeFishPose,
  marineInstanceCap,
  MARINE_BUDGET,
  MARINE_LOOKS,
  MARINE_RANGE,
  planMarineLife,
} from './marineLifeModel';
import { reefsNear, seabedDepthAt, underwaterFeaturesNear } from './scenery';
import { floorDepthAt, HOME_REEF } from './seafloor';

function frame(over: Partial<SceneryFrame> = {}): SceneryFrame {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(40, -8, -30);
  return {
    t: 25,
    dt: 0.016,
    wallT: 25,
    camera,
    calm: 1,
    daylight: 0.9,
    timeOfDay: 11,
    sunDir: new THREE.Vector3(0, 1, 0),
    windSpeed: 5,
    windDirectionDeg: 0,
    hs: 1.2,
    vessels: [],
    vesselPositions: [],
    underwater: true,
    cameraDepth: 8,
    tier: 'full',
    ...over,
  };
}

describe('MarineLifeLayer', () => {
  it('offers the four nearest schools as flare points for the bloom', () => {
    const layer = new MarineLifeLayer();
    const f = frame();
    f.camera.position.set(-4, -8, 150);
    layer.update(f);
    const pts = layer.flarePoints;
    expect(pts).toHaveLength(4);
    const near = pts.filter((p) => p.length() < 1e5);
    expect(near.length).toBeGreaterThan(0);
    const d = near.map((p) => p.distanceTo(f.camera.position));
    expect([...d].sort((a, b) => a - b)).toEqual(d);
    for (const p of near) expect(p.y).toBeLessThan(0);
    layer.dispose();
  });

  it('clears its flare points once the fish are hidden, so no bloom flares where they were', () => {
    for (const hide of ['disabled', 'surfaced'] as const) {
      const layer = new MarineLifeLayer();
      const f = frame();
      f.camera.position.set(-4, -8, 150);
      layer.update(f);
      expect(layer.flarePoints.some((p) => p.length() < 1e5)).toBe(true);
      if (hide === 'disabled') layer.setEnabled(false);
      layer.update(hide === 'surfaced' ? { ...f, underwater: false } : f);
      for (const p of layer.flarePoints) expect(p.length()).toBeGreaterThan(1e5);
      layer.dispose();
    }
  });

  it('draws nothing when surfaced or disabled', () => {
    const layer = new MarineLifeLayer();
    layer.update(frame({ underwater: false }));
    expect(layer.object.visible).toBe(false);
    expect(layer.activeDrawCalls).toBe(0);
    layer.update(frame());
    expect(layer.object.visible).toBe(true);
    layer.setEnabled(false);
    layer.update(frame());
    expect(layer.object.visible).toBe(false);
    layer.dispose();
  });

  it('renders a reef school at an in-range site outside the adjacent cells', () => {
    const current = frame();
    current.camera.position.set(-4, -8, 150); // World (-4, -150), on the home reef.
    // Default 4000 m sea: the floor here is the home reef, as the underwater scenery draws it.
    const reefs = reefsNear(-4, -150, { islands: false });
    const seabed = (x: number, y: number) => seabedDepthAt(x, y, 4000, reefs);
    const sites = underwaterFeaturesNear(-4, -150, MARINE_RANGE, 4000, reefs)
      .filter((f) => f.kind !== 'grass' && f.kind !== 'rock')
      .map(({ id, x, y, seed }) => ({ id, x, y, seed }));
    const schools = planMarineLife(-4, -150, 'full', sites).schools.filter(
      (school) => school.species === 'reef',
    );
    // A school around a site beyond the cells next to the camera (cells are 48 m).
    const edge = schools.find((school) => Math.hypot(school.hx + 4, school.hy + 150) > 60);
    expect(edge).toBeDefined();
    const slot = schools
      .slice(0, schools.indexOf(edge!))
      .reduce((sum, school) => sum + school.count, 0);
    const expected = makeFishPose();
    fishPose(edge!, 0, current.t, seabed, current.hs, expected);

    const layer = new MarineLifeLayer();
    layer.update(current);
    const mesh = layer.object.getObjectByName('marine-reef') as THREE.InstancedMesh;
    expect(mesh.count).toBeGreaterThan(slot);
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(slot, matrix);
    expect(matrix.elements[12]).toBeCloseTo(expected.x, 3);
    expect(matrix.elements[13]).toBeCloseTo(-expected.depth, 3);
    expect(matrix.elements[14]).toBeCloseTo(-expected.y, 3);
    layer.dispose();
  });

  it('follows the scenery reefs in a 4000 m sea: fish over the home reef, none in blue water', () => {
    const reefCount = (layer: MarineLifeLayer) =>
      (layer.object.getObjectByName('marine-reef') as THREE.InstancedMesh).count;
    const home = new MarineLifeLayer();
    const over = frame({ waterDepth: 4000, islands: false });
    over.camera.position.set(HOME_REEF.x, -8, -HOME_REEF.y);
    home.update(over);
    expect(reefCount(home)).toBeGreaterThan(0);
    // Every fish stays above the reef floor the scenery draws.
    const mesh = home.object.getObjectByName('marine-reef') as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      const floor = floorDepthAt(m.elements[12], -m.elements[14], 4000, [HOME_REEF]);
      if (floor !== null) expect(-m.elements[13]).toBeLessThan(floor);
    }
    home.dispose();

    const blue = new MarineLifeLayer();
    const away = frame({ waterDepth: 4000, islands: false });
    away.camera.position.set(HOME_REEF.x + 5_000, -8, -HOME_REEF.y - 5_000);
    blue.update(away);
    expect(reefCount(blue)).toBe(0);
    // A shallower sea gives the same spot a floor, and the layer replans for it.
    blue.update({ ...away, waterDepth: 30 });
    expect(reefCount(blue)).toBeGreaterThan(0);
    blue.dispose();
  });

  it('respects draw-call and instance budgets per tier, with finite matrices', () => {
    for (const tier of ['full', 'mid', 'lite'] as const) {
      const layer = new MarineLifeLayer();
      layer.update(frame({ tier, t: 1e6, wallT: 1e6 }));
      expect(layer.activeDrawCalls).toBeLessThanOrEqual(MARINE_BUDGET[tier].drawCalls);
      expect(layer.activeInstances).toBeLessThanOrEqual(marineInstanceCap(tier));
      if (tier === 'lite') expect(layer.activeInstances).toBeLessThanOrEqual(8);
      for (const child of layer.object.children) {
        const mesh = child as THREE.InstancedMesh;
        for (let i = 0; i < mesh.count * 16; i++) {
          expect(Number.isFinite(mesh.instanceMatrix.array[i])).toBe(true);
        }
      }
      layer.dispose();
    }
  });
});

describe('fish from the sprite pack', () => {
  const pack: SpritePack = {
    models: new Map(
      Object.values(MARINE_LOOKS)
        .flat()
        .map((l) => [l.model, new THREE.BoxGeometry()]),
    ),
    map: new THREE.Texture(),
    normalMap: null,
  };
  const library = (ready: () => boolean) =>
    ({ get: () => (ready() ? pack : null) }) as unknown as SpriteLibrary;

  it('replaces the simple shapes when the pack arrives, with the same fish in the same places', () => {
    let ready = false;
    const layer = new MarineLifeLayer();
    layer.setSprites(library(() => ready));
    const f = frame();
    f.camera.position.set(-4, -8, 150);
    layer.update(f);
    const places = () => {
      const m = new THREE.Matrix4();
      const out: string[] = [];
      for (const o of layer.object.children as THREE.InstancedMesh[])
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m);
          out.push([12, 13, 14].map((k) => m.elements[k]!.toFixed(3)).join());
        }
      return out.sort();
    };
    const before = places();
    expect(before.length).toBeGreaterThan(20);
    expect(layer.object.getObjectByName('marine-reef')).toBeDefined();
    ready = true;
    layer.update(f);
    expect(layer.object.getObjectByName('marine-reef')).toBeUndefined();
    expect(layer.object.getObjectByName('marine-reef-clown')).toBeDefined();
    expect(places()).toEqual(before);
    expect(layer.activeDrawCalls).toBeLessThanOrEqual(MARINE_BUDGET.full.drawCalls);
    layer.dispose();
    expect(layer.object.children).toHaveLength(0);
  });
});

describe('lit fish', () => {
  const meshes = (layer: MarineLifeLayer) =>
    layer.object.children.filter(
      (o): o is THREE.InstancedMesh => (o as THREE.InstancedMesh).isInstancedMesh,
    );

  it('lights the fish with a standard material on the full tier only, keeping each draw', () => {
    const layer = new MarineLifeLayer();
    layer.setUnderwaterUniforms(createUwUniforms());
    layer.update(frame({ tier: 'mid' }));
    const before = meshes(layer);
    const lambert = before.map((m) => m.material);
    const fish = before.filter(
      (m) => (m.material as THREE.Material).type === 'MeshLambertMaterial',
    );
    expect(fish.length).toBeGreaterThanOrEqual(5);

    layer.update(frame({ tier: 'full' }));
    const after = meshes(layer);
    expect(after).toEqual(before);
    for (const m of fish) {
      expect(m.material).toBeInstanceOf(THREE.MeshStandardMaterial);
      expect((m.material as THREE.MeshStandardMaterial).roughness).toBe(0.45);
    }

    layer.update(frame({ tier: 'mid' }));
    expect(meshes(layer).map((m) => m.material)).toEqual(lambert);
    layer.dispose();
  });

  it('countershades and lights the fish with the shared caustics', () => {
    const layer = new MarineLifeLayer();
    const uw = createUwUniforms();
    layer.setUnderwaterUniforms(uw);
    layer.update(frame({ tier: 'full' }));
    const mat = meshes(layer)[0]!.material as THREE.MeshStandardMaterial;
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: THREE.ShaderLib.physical.vertexShader,
      fragmentShader: THREE.ShaderLib.physical.fragmentShader,
    };
    mat.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uUwCaustic).toBe(uw.uUwCaustic);
    expect(shader.fragmentShader).toContain('mix(0.55, 1.25, smoothstep(-0.6, 0.6, vFishUp))');
    expect(shader.fragmentShader).toContain('uwCaustic(');
    layer.setShadow(true);
    expect(mat.defines).toHaveProperty('UW_SHADOW');
    layer.setShadow(false);
    expect(mat.defines ?? {}).not.toHaveProperty('UW_SHADOW');
    layer.dispose();
  });
});
