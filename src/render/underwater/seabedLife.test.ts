import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildLifeGeometry,
  crabOffset,
  LIFE_CAP,
  LIFE_CELL,
  LIFE_RANGE,
  LifeShapeCache,
  type LifeSpec,
  type LifeKind,
  seabedLifeInCell,
  seabedLifeNear,
  tentacleFade,
} from './seabedLife';
import { floorDepthAt, HOME_REEF, SHELF_MAX_DEPTH } from './seafloor';
import { buildSeabedGeometry, SEABED_STEP } from './uwGeometry';

const reefs = [HOME_REEF];
const DEEP = 4000;

describe('seabed life placement', () => {
  it('is the same for a cell every time', () => {
    expect(seabedLifeInCell(3, -2, DEEP, reefs)).toEqual(seabedLifeInCell(3, -2, DEEP, reefs));
    expect(seabedLifeInCell(-7, 4, 20, [])).toEqual(seabedLifeInCell(-7, 4, 20, []));
  });

  it('lives only on a floor no deeper than the shelf', () => {
    // Blue water: no floor at all.
    for (let ix = -5; ix < 5; ix++) expect(seabedLifeInCell(ix, 100, DEEP, [])).toEqual([]);
    // Down the home reef's flanks the floor drops past 60 m: nothing there.
    const all = seabedLifeNear(0, 0, 700, DEEP, reefs);
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) {
      const d = floorDepthAt(s.x, s.y, DEEP, reefs);
      expect(d).not.toBeNull();
      expect(d!).toBeLessThanOrEqual(SHELF_MAX_DEPTH);
    }
    expect(seabedLifeNear(650, 0, 40, DEEP, reefs)).toEqual([]);
  });

  it('puts every kind around the home reef, within the cap', () => {
    const near = seabedLifeNear(0, 0, LIFE_RANGE, DEEP, reefs);
    expect(near.length).toBeGreaterThan(50);
    expect(near.length).toBeLessThanOrEqual(LIFE_CAP);
    const kinds = new Set<LifeKind>(near.map((s) => s.kind));
    expect([...kinds].sort()).toEqual(['anemone', 'crab', 'cucumber', 'starfish', 'urchin']);
    for (const s of near) expect(Math.hypot(s.x, s.y)).toBeLessThanOrEqual(LIFE_RANGE);
  });

  it('keeps a creature every 30 m² or so on the reef, so a few are always close to the camera', () => {
    const near = seabedLifeNear(0, 0, 30, DEEP, reefs);
    expect(near.length).toBeGreaterThanOrEqual((Math.PI * 30 * 30) / 30);
  });

  it('favours anemones and urchins on the reef over plain sand', () => {
    const perCell = (envDepth: number, rs: typeof reefs, x0: number): number => {
      let n = 0;
      let cells = 0;
      for (let ix = 0; ix < 10; ix++) {
        for (let iy = 0; iy < 10; iy++) {
          const cx = Math.floor(x0 / LIFE_CELL) + ix;
          const life = seabedLifeInCell(cx, iy, envDepth, rs);
          n += life.filter((s) => s.kind === 'anemone' || s.kind === 'urchin').length;
          cells++;
        }
      }
      return n / cells;
    };
    // On the home reef's crest, and on a 20 m sandy shelf far from any reef.
    const reef = perCell(DEEP, reefs, -80);
    const sand = perCell(20, [], 5000);
    expect(reef).toBeGreaterThan(2 * sand);
  });
});

describe('crab motion', () => {
  it('scuttles within 3 m of home and is still at least half the time', () => {
    for (const phase of [0, 0.13, 0.5, 0.77, 0.99]) {
      let still = 0;
      let n = 0;
      for (let t = 0; t < 600; t += 0.05) {
        const [x, z] = crabOffset(phase, t);
        expect(Math.hypot(x, z)).toBeLessThanOrEqual(3);
        const [x1, z1] = crabOffset(phase, t + 0.05);
        if (Math.hypot(x1 - x, z1 - z) < 1e-9) still++;
        n++;
      }
      expect(still / n).toBeGreaterThanOrEqual(0.5);
    }
  });

  it('does move', () => {
    const a = crabOffset(0.3, 0);
    let moved = 0;
    for (let t = 0; t < 120; t += 1) {
      const b = crabOffset(0.3, t);
      moved = Math.max(moved, Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    expect(moved).toBeGreaterThan(0.5);
  });
});

describe('seabed life geometry', () => {
  const specs = seabedLifeNear(0, 0, 30, DEEP, reefs);
  const depthAt = (x: number, y: number) => floorDepthAt(x, y, DEEP, reefs) ?? 0;
  const geo = buildLifeGeometry(specs, depthAt);

  it('is one merged, vertex-coloured geometry with the animation attribute', () => {
    for (const name of ['position', 'normal', 'color', 'aAnim']) {
      expect(geo.getAttribute(name)).toBeDefined();
    }
    const pos = geo.getAttribute('position');
    expect(pos.count).toBeGreaterThan(specs.length * 10);
    expect(geo.getAttribute('aAnim').itemSize).toBe(4);
    expect(geo.getAttribute('aAnim').count).toBe(pos.count);
  });

  it('makes every creature at least 1 m across, to read beside the stylised plants', () => {
    // Each creature's vertices (x, z), grouped by its anchor; "across" is the widest pair.
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const anim = geo.getAttribute('aAnim') as THREE.BufferAttribute;
    const verts = new Map<string, [number, number][]>();
    const kindOf = new Map<string, number>();
    for (let i = 0; i < pos.count; i++) {
      const key = `${anim.getZ(i)},${anim.getW(i)}`;
      const v = verts.get(key) ?? [];
      v.push([pos.getX(i), pos.getZ(i)]);
      verts.set(key, v);
      kindOf.set(key, Math.floor(anim.getX(i) + 1e-3));
    }
    expect(verts.size).toBe(specs.length);
    for (const [key, v] of verts) {
      let across = 0;
      for (const a of v)
        for (const b of v) across = Math.max(across, Math.hypot(a[0] - b[0], a[1] - b[1]));
      expect(across, `kind ${kindOf.get(key)}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('stands every creature on the drawn seabed, not under it, for any camera snap', () => {
    // The seabed is a 5 m grid around the snapped camera whose diagonals alternate, so between
    // vertices the drawn floor is not the floor function. Build it as the layer does, twice.
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const anim = geo.getAttribute('aAnim') as THREE.BufferAttribute;
    const base = new Map<string, { x: number; z: number; y: number }>();
    for (let i = 0; i < pos.count; i++) {
      const key = `${anim.getZ(i)},${anim.getW(i)}`;
      const b = base.get(key);
      if (!b || pos.getY(i) < b.y)
        base.set(key, { x: anim.getZ(i), z: anim.getW(i), y: pos.getY(i) });
    }
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    for (const snap of [0, SEABED_STEP]) {
      const floor = buildSeabedGeometry();
      const p = floor.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        p.setX(i, p.getX(i) + snap);
        p.setY(i, -depthAt(p.getX(i), -p.getZ(i)));
      }
      const mesh = new THREE.Mesh(floor, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      let buried = 0;
      for (const b of base.values()) {
        ray.set(new THREE.Vector3(b.x, 10, b.z), down);
        const hit = ray.intersectObject(mesh)[0]!;
        if (b.y < hit.point.y - 0.03) buried++;
      }
      expect(buried).toBe(0);
      floor.dispose();
    }
  });

  it('stands every creature on the floor where it was placed', () => {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const anim = geo.getAttribute('aAnim') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const kind = Math.floor(anim.getX(i) + 1e-3);
      expect(kind).toBeGreaterThanOrEqual(0);
      expect(kind).toBeLessThanOrEqual(4);
      // The anchor is the creature's spot (Three axes: z is −y); its vertices are within 2 m.
      const ax = anim.getZ(i);
      const az = anim.getW(i);
      expect(Math.hypot(pos.getX(i) - ax, pos.getZ(i) - az)).toBeLessThan(2);
      const floor = -depthAt(ax, -az);
      expect(pos.getY(i)).toBeGreaterThan(floor - 0.2);
      expect(pos.getY(i)).toBeLessThan(floor + 2);
    }
  });
});

describe('life mesh rebuilds', () => {
  const depthAt = (x: number, y: number) => floorDepthAt(x, y, DEEP, reefs) ?? 0;

  it('reuses each piece across rebuilds: one 11 m on builds only the pieces it has not seen', () => {
    const cache = new LifeShapeCache();
    const a = seabedLifeNear(0, 0, LIFE_RANGE, DEEP, reefs);
    buildLifeGeometry(a, depthAt, cache).dispose();
    expect(cache.builds).toBe(a.length);
    const b = seabedLifeNear(11, 0, LIFE_RANGE, DEEP, reefs);
    const key = (s: LifeSpec) => `${s.kind}:${s.phase}`;
    const seen = new Set(a.map(key));
    const fresh = b.filter((s) => !seen.has(key(s))).length;
    buildLifeGeometry(b, depthAt, cache).dispose();
    expect(cache.builds).toBe(a.length + fresh);
    expect(fresh).toBeLessThan(b.length * 0.3);
  });

  it('gives the same mesh from the cache as built fresh, with the flat normals of each face', () => {
    const specs = seabedLifeNear(0, 0, LIFE_RANGE, DEEP, reefs);
    const cache = new LifeShapeCache();
    buildLifeGeometry(specs, depthAt, cache).dispose();
    const warm = buildLifeGeometry(specs, depthAt, cache);
    const cold = buildLifeGeometry(specs, depthAt, new LifeShapeCache());
    for (const name of ['position', 'color', 'aAnim', 'normal']) {
      expect(Array.from(warm.getAttribute(name).array), name).toEqual(
        Array.from(cold.getAttribute(name).array),
      );
    }
    const ref = cold.clone();
    ref.deleteAttribute('normal');
    ref.computeVertexNormals();
    const want = ref.getAttribute('normal').array;
    const got = cold.getAttribute('normal').array;
    let worst = 0;
    for (let i = 0; i < want.length; i++) worst = Math.max(worst, Math.abs(want[i]! - got[i]!));
    // Three works from float32 world positions (centimetre faces hundreds of metres out), so it
    // is the less precise of the two; the pieces' normals come from their own frame.
    expect(worst).toBeLessThan(2e-3);
  });

  it('keeps a bounded cache', () => {
    const cache = new LifeShapeCache(50);
    const specs = seabedLifeNear(0, 0, LIFE_RANGE, DEEP, reefs);
    buildLifeGeometry(specs, depthAt, cache).dispose();
    expect(cache.size).toBeLessThanOrEqual(50);
  });

  it('fades a tentacle out as its width on screen falls from a pixel to half of one', () => {
    // 720 px tall at a 50° field of view: about 772 px per metre at 1 m.
    const px = 360 / Math.tan((25 * Math.PI) / 180);
    expect(tentacleFade(10, px)).toBe(1);
    expect(tentacleFade(300, px)).toBe(0);
    const mid = tentacleFade(100, px);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    // Nearer is never fainter.
    for (let d = 1; d < 300; d += 7)
      expect(tentacleFade(d, px)).toBeGreaterThanOrEqual(tentacleFade(d + 7, px));
    expect(tentacleFade(Number.NaN, px)).toBe(1);
    expect(tentacleFade(50, Number.NaN)).toBe(1);
  });

  it('keeps at least the piece it just built, whatever capacity it is given', () => {
    for (const max of [0, -3, Number.NaN]) {
      const cache = new LifeShapeCache(max);
      const a = cache.get('urchin', 0.25);
      expect(cache.size).toBe(1);
      expect(cache.get('urchin', 0.25)).toBe(a);
      cache.get('starfish', 0.5);
      expect(cache.size).toBe(1);
    }
  });
});
