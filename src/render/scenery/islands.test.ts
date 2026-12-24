import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  BUSH_LOOKS,
  PALM_LOOKS,
  ISLAND_CELL,
  ISLAND_CLEAR_RADIUS,
  ISLAND_FOOTPRINT,
  ISLAND_VIEW_RANGE,
  IslandLayer,
  islandInCell,
  islandsInCell,
  POOL_SIZE,
  keysInCell,
  islandsNear,
  ISLAND_MODELS,
  rockBreaksSurface,
  type IslandSpec,
} from './islands';
import { ModelLibrary } from './models';
import { surfBand, swashSpeed } from './surf';
import type { SurfAnchor } from './surfRings';
import type { SpriteLibrary } from './sprites';
import type { SceneryFrame } from './types';

function scan(range: number, keys = true): IslandSpec[] {
  const out: IslandSpec[] = [];
  for (let iy = -range; iy < range; iy++) {
    for (let ix = -range; ix < range; ix++) {
      if (keys) out.push(...islandsInCell(ix, iy));
      else {
        const one = islandInCell(ix, iy);
        if (one) out.push(one);
      }
    }
  }
  return out;
}

describe('island placement', () => {
  it('is deterministic and independent of where you look from', () => {
    const a = islandsNear(12_000, -7_000, 5_000);
    const b = islandsNear(12_000, -7_000, 5_000);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
    const far = islandsNear(14_000, -5_000, 8_000);
    for (const spec of a) expect(far.find((s) => s.key === spec.key)).toEqual(spec);
  });

  it('gives every cell its own island, with no mirror-image repeats', () => {
    const all = scan(20);
    expect(new Set(all.map((s) => s.seed)).size).toBe(all.length);
    expect(new Set(all.map((s) => s.radius.toFixed(6))).size).toBe(all.length);
  });

  it('returns islands nearest first, each reaching into the radius', () => {
    const list = islandsNear(-3_000, 9_000, 6_000);
    let last = -1;
    for (const s of list) {
      const d = Math.hypot(s.x + 3_000, s.y - 9_000);
      expect(d).toBeGreaterThanOrEqual(last);
      expect(d - s.radius * ISLAND_FOOTPRINT).toBeLessThanOrEqual(6_000);
      last = d;
    }
  });

  it('agrees with a brute-force scan of the grid', () => {
    const [x, y, r] = [4_321, -2_345, 4_000];
    const brute = scan(12)
      .filter((s) => Math.hypot(s.x - x, s.y - y) - s.radius * ISLAND_FOOTPRINT <= r)
      .map((s) => s.key)
      .sort();
    expect(
      islandsNear(x, y, r)
        .map((s) => s.key)
        .sort(),
    ).toEqual(brute);
  });

  it('keeps the experiment area around the origin open water', () => {
    expect(islandsNear(0, 0, ISLAND_CLEAR_RADIUS)).toEqual([]);
    for (const s of scan(4)) {
      expect(Math.hypot(s.x, s.y) - s.radius * ISLAND_FOOTPRINT).toBeGreaterThanOrEqual(
        ISLAND_CLEAR_RADIUS,
      );
    }
    // But the sea is not empty: something lies within a few kilometres.
    expect(islandsNear(0, 0, ISLAND_VIEW_RANGE).length).toBeGreaterThan(0);
  });

  it('scatters roughly a third of cells with islands of sensible size', () => {
    const range = 60;
    const all = scan(range, false);
    const cells = (2 * range) ** 2;
    const share = all.length / cells;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(0.42);
    for (const s of all) {
      expect(s.radius).toBeGreaterThanOrEqual(20);
      expect(s.radius).toBeLessThanOrEqual(230);
      expect(s.palms).toBeGreaterThanOrEqual(1);
    }
    const large = all.filter((s) => s.radius > 150).length / all.length;
    expect(large).toBeGreaterThan(0.02);
    expect(large).toBeLessThan(0.12);
    const lighthouses = all.filter((s) => s.lighthouse).length / all.length;
    expect(lighthouses).toBeGreaterThan(0.01);
    expect(lighthouses).toBeLessThan(0.15);
    expect(all.some((s) => s.hut)).toBe(true);
    expect(all.some((s) => s.dock)).toBe(true);
  });

  it('strings chains of small keys through cells that have no island', () => {
    let chains = 0;
    for (let iy = -20; iy < 20; iy++) {
      for (let ix = -20; ix < 20; ix++) {
        const keys = keysInCell(ix, iy);
        if (keys.length === 0) continue;
        expect(islandInCell(ix, iy)).toBeNull();
        if (keys.length >= 3) chains++;
        for (const k of keys) expect(k.radius).toBeLessThan(45);
      }
    }
    expect(chains).toBeGreaterThan(40);
  });

  it('never lets two islands (lagoons included) overlap', () => {
    const all = islandsNear(30_000, 30_000, 12_000);
    for (const a of all) {
      const ix = Math.floor(a.x / ISLAND_CELL);
      const iy = Math.floor(a.y / ISLAND_CELL);
      expect(a.key.startsWith(`${ix}:${iy}`)).toBe(true);
    }
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]!;
        const b = all[j]!;
        const gap = Math.hypot(a.x - b.x, a.y - b.y) - (a.radius + b.radius) * ISLAND_FOOTPRINT;
        expect(gap).toBeGreaterThan(0);
      }
    }
  });
});

function frame(camera: THREE.PerspectiveCamera, wallT = 0): SceneryFrame {
  return {
    t: wallT,
    dt: 0.016,
    wallT,
    camera,
    calm: 1,
    daylight: 0.2,
    timeOfDay: 21,
    sunDir: new THREE.Vector3(0, 1, 0),
    windSpeed: 7,
    windDirectionDeg: 45,
    hs: 1,
    vessels: [],
    vesselPositions: [],
  };
}

describe('IslandLayer', () => {
  it('builds only nearby islands and recycles a bounded pool while roaming', () => {
    const layer = new IslandLayer();
    const camera = new THREE.PerspectiveCamera();
    let maxChildren = 0;
    for (let i = 0; i < 120; i++) {
      // Walk 60 km east-north-east in 500 m steps (world x east, y north → three (x, ·, −y)).
      camera.position.set(i * 500, 120, -i * 200);
      layer.update(frame(camera, i * 0.1));
      const wx = camera.position.x;
      const wy = -camera.position.z;
      const expected = islandsNear(wx, wy, ISLAND_VIEW_RANGE).map((s) => s.key);
      expect(layer.visibleIslands.map((s) => s.key).sort()).toEqual(
        expected.slice(0, POOL_SIZE).sort(),
      );
      maxChildren = Math.max(maxChildren, layer.object.children.length);
    }
    // Pool meshes + palms + lagoons + a few lighthouse glows; never grows with distance walked.
    expect(maxChildren).toBeLessThanOrEqual(POOL_SIZE * 2 + 2);
    const visibleMeshes = layer.object.children.filter((c) => c.visible && c.name === 'island');
    expect(visibleMeshes.length).toBe(layer.visibleIslands.length);
    layer.dispose();
    expect(layer.object.children.length).toBe(0);
  });

  it('does no work while hidden', () => {
    const layer = new IslandLayer();
    layer.setEnabled(false);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(5_000, 50, 5_000);
    layer.update(frame(camera));
    expect(layer.visibleIslands).toEqual([]);
    layer.dispose();
  });
});

describe('island plants from the sprite pack', () => {
  const names = [...PALM_LOOKS, ...BUSH_LOOKS];
  const pack = {
    models: new Map(
      names.flatMap((n) => [n, `${n}-far`]).map((n) => [n, new THREE.BoxGeometry()] as const),
    ),
    map: new THREE.Texture(),
    normalMap: null,
  };

  it('swaps in the palms and bushes, near and far, without moving a palm', () => {
    let ready = false;
    const layer = new IslandLayer();
    layer.setSprites({ get: () => (ready ? pack : null) } as unknown as SpriteLibrary);
    const camera = new THREE.PerspectiveCamera();
    const spec = islandsNear(-3_100, 900, ISLAND_VIEW_RANGE).find((s) => s.palms > 6)!;
    camera.position.set(spec.x, 20, -spec.y);
    const palmsAt = (match: RegExp) => {
      const m = new THREE.Matrix4();
      const out: string[] = [];
      for (const o of layer.object.children as THREE.InstancedMesh[])
        if (o.isInstancedMesh && match.test(o.name))
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, m);
            out.push([12, 13, 14].map((k) => m.elements[k]!.toFixed(2)).join());
          }
      return out.sort();
    };
    layer.update(frame(camera));
    const before = palmsAt(/^island-palms$/);
    const baked = () =>
      layer.object.children
        .filter((o) => o.name === 'island' && o.visible)
        .reduce((n, o) => n + (o as THREE.Mesh).geometry.drawRange.count, 0);
    const land = baked();
    expect(before.length).toBeGreaterThan(6);

    ready = true;
    layer.update(frame(camera));
    expect(palmsAt(/^island-palm-/)).toEqual(before);
    expect(palmsAt(/^island-palm-.*[^r]$/).length).toBeGreaterThan(0);
    expect(palmsAt(/^island-palm-.*-far$/).length).toBeGreaterThan(0);
    // The bushes leave the island's own mesh for the instanced ones.
    expect(palmsAt(/^island-bush-/).length).toBeGreaterThan(0);
    expect(baked()).toBeLessThan(land);

    // A palm changes to its near model as the camera comes to another island.
    const other = layer.visibleIslands.find((s) => s.key !== spec.key && s.palms > 6)!;
    camera.position.set(other.x, 20, -other.y);
    layer.update(frame(camera));
    const near = palmsAt(/^island-palm-(coconut|queen|fan)$/).map((p) => p.split(',').map(Number));
    expect(near.some((p) => Math.hypot(p[0]! - other.x, p[2]! + other.y) < 200)).toBe(true);
    layer.dispose();
    expect(layer.object.children).toHaveLength(0);
  });
});

describe('IslandLayer scenery models', () => {
  const library = () =>
    new ModelLibrary('/models/', () => {
      const geo = new THREE.BoxGeometry(4, 1.3, 3.8).translate(0, 0.65, 0);
      return Promise.resolve(new THREE.Mesh(geo, new THREE.MeshStandardMaterial()));
    });

  it('swaps boulders for instanced models without moving anything else', async () => {
    const plain = new IslandLayer();
    const dressed = new IslandLayer();
    const lib = library();
    dressed.setModels(lib);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-3_100, 80, -900);
    const f = { ...frame(camera), tier: 'full' as const };
    dressed.update(f);
    await lib.request(...ISLAND_MODELS);
    dressed.update(f);
    plain.update(f);
    expect(dressed.visibleIslands).toEqual(plain.visibleIslands);
    const counts = dressed.modelCounts;
    expect(counts['rock-b']).toBeGreaterThan(0);
    // One draw call per model, whatever the number of islands.
    const models = dressed.object.children.filter((c) => c.name.startsWith('island-rock'));
    expect(models).toHaveLength(2); // rock-a and rock-b
    // Palms are laid out from the same random stream either way.
    const palms = (l: IslandLayer) =>
      (l.object.children.find((c) => c.name === 'island-palms') as THREE.InstancedMesh).count;
    expect(palms(dressed)).toBe(palms(plain));
    plain.dispose();
    dressed.dispose();
    lib.dispose();
  });

  it('dresses huts and docks with lanterns and crates, all on their own island', async () => {
    const layer = new IslandLayer();
    const lib = library();
    layer.setModels(lib);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-3_100, 80, -900);
    const f = { ...frame(camera), tier: 'full' as const };
    layer.update(f);
    await lib.request(...ISLAND_MODELS);
    layer.update(f);
    const islands = layer.visibleIslands;
    const huts = islands.filter((i) => i.hut).length;
    const docks = islands.filter((i) => i.dock).length;
    expect(huts).toBeGreaterThan(0);
    expect(docks).toBeGreaterThan(0);
    const counts = layer.modelCounts;
    expect(counts.lantern).toBe(huts);
    // One or two crates on each hut's platform, one at the end of each dock.
    expect(counts.crate).toBeGreaterThanOrEqual(huts + docks);
    expect(counts.crate).toBeLessThanOrEqual(2 * huts + docks);
    // Every prop stands on (or off the dock of) its own island.
    const at = new THREE.Vector3();
    const m = new THREE.Matrix4();
    for (const name of ['lantern', 'crate']) {
      const mesh = layer.object.getObjectByName(`island-${name}-0`) as THREE.InstancedMesh;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        at.setFromMatrixPosition(m);
        const near = Math.min(
          ...islands.map((s) => Math.hypot(at.x - s.x, -at.z - s.y) - s.radius),
        );
        expect(near, name).toBeLessThanOrEqual(35);
      }
    }
    layer.dispose();
    lib.dispose();
  });

  it('keeps the procedural islands on the lite tier', () => {
    const layer = new IslandLayer();
    const load = vi.fn(() => Promise.resolve(new THREE.Group()));
    layer.setModels(new ModelLibrary('/models/', load));
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-3_100, 80, -900);
    layer.update({ ...frame(camera), tier: 'lite' });
    expect(load).not.toHaveBeenCalled();
    expect(layer.modelCounts).toEqual({});
    layer.dispose();
  });
});

describe('IslandLayer surf', () => {
  it('lists the rocks standing in the sea as surf anchors, with or without models', async () => {
    const plain = new IslandLayer();
    const dressed = new IslandLayer();
    const lib = new ModelLibrary('/models/', () => Promise.resolve(new THREE.Group()));
    dressed.setModels(lib);
    const camera = new THREE.PerspectiveCamera();
    let total = 0;
    for (let i = 0; i < 40; i++) {
      camera.position.set(i * 900, 80, -i * 400);
      const f = { ...frame(camera), tier: 'full' as const };
      dressed.update(f);
      if (i === 0) {
        await lib.request(...ISLAND_MODELS);
        dressed.update(f);
      }
      plain.update(f);
      const a: SurfAnchor[] = [];
      const b: SurfAnchor[] = [];
      plain.surfAnchors(a);
      dressed.surfAnchors(b);
      expect(b).toEqual(a);
      for (const r of a) {
        expect(r.r).toBeGreaterThan(0);
        // Out at the waterline of one of the islands in view, not inland and not far offshore.
        const off = Math.min(
          ...plain.visibleIslands.map((s) => Math.hypot(r.x - s.x, -r.z - s.y) / s.radius),
        );
        expect(off).toBeGreaterThan(0.5);
        expect(off).toBeLessThan(1.6);
      }
      total += a.length;
    }
    expect(total).toBeGreaterThan(0);
    plain.dispose();
    dressed.dispose();
    lib.dispose();
  });

  it('lists nothing while switched off', () => {
    const layer = new IslandLayer();
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-3_100, 80, -900);
    layer.update(frame(camera));
    layer.setEnabled(false);
    const out: SurfAnchor[] = [];
    layer.surfAnchors(out);
    expect(out).toEqual([]);
    layer.dispose();
  });

  it('sizes the shoreline foam by the sea state and runs it at the wave period', () => {
    const layer = new IslandLayer();
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-3_100, 80, -900);
    layer.update({ ...frame(camera), hs: 4, wavePeriod: 10 });
    const lagoon = layer.object.getObjectByName('island-lagoons') as THREE.InstancedMesh;
    const u = (lagoon.material as THREE.ShaderMaterial).uniforms;
    expect(u.uSurfWidth!.value).toBeCloseTo(surfBand(4, 10).width, 6);
    expect(u.uSurfStrength!.value).toBeCloseTo(surfBand(4, 10).strength, 6);
    expect(u.uSwash!.value).toBeCloseTo(swashSpeed(10), 6);
    layer.dispose();
  });
});

describe('rockBreaksSurface', () => {
  it('counts a rock whose top clears the water, not one sunk below it', () => {
    expect(rockBreaksSurface(-0.5, 2)).toBe(true);
    expect(rockBreaksSurface(-2.8, 0.7)).toBe(false);
    expect(rockBreaksSurface(0.3, 0.7)).toBe(true);
  });
});
