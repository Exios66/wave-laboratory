import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildLifeGeometry,
  CRAB_HOVER,
  crabOffset,
  drawnFloorDepth,
  LIFE_CAP,
  LIFE_CELL,
  LIFE_CODE,
  LIFE_GLSL,
  LIFE_RANGE,
  LIFE_VERTEX_BUDGET,
  LifeShapeCache,
  lifeFade,
  type LifeKind,
  type LifeSpec,
  REEF_KINDS,
  TABLE_MAX_DEPTH,
  REEF_PALETTES,
  seabedLifeInCell,
  seabedLifeNear,
  tentacleFade,
} from './seabedLife';
import { floorDepthAt, HOME_REEF, homeReefCrest, SHELF_MAX_DEPTH } from './seafloor';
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
    for (const k of ['anemone', 'crab', 'cucumber', 'starfish', 'urchin'] as const)
      expect(kinds.has(k), k).toBe(true);
    // On High and Ultra the reef itself: fans, sponges, corals and rock.
    for (const k of ['fan', 'tube', 'brain', 'table', 'softcoral', 'outcrop'] as const)
      expect(kinds.has(k), k).toBe(true);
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
      // Outcrops and arches are sunk into the floor on purpose, so they never float on a slope.
      if (Math.floor(anim.getX(i) + 1e-3) >= LIFE_CODE.outcrop) continue;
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
      expect(kind).toBeLessThanOrEqual(LIFE_CODE.arch);
      // The anchor is the creature's spot (Three axes: z is −y); a creature's vertices are within
      // 2 m of it, a coral's within 3 m, and rock (sunk up to 1.5 m) within its 6 m reach.
      const rock = kind >= LIFE_CODE.outcrop;
      const reach = rock ? 6 : kind > LIFE_CODE.crab ? 3 : 2;
      const ax = anim.getZ(i);
      const az = anim.getW(i);
      expect(Math.hypot(pos.getX(i) - ax, pos.getZ(i) - az)).toBeLessThan(reach);
      const floor = -depthAt(ax, -az);
      expect(pos.getY(i)).toBeGreaterThan(floor - (rock ? 1.6 : 0.2));
      expect(pos.getY(i)).toBeLessThan(floor + (rock ? 7 : kind > LIFE_CODE.crab ? 3.2 : 2));
    }
  });
});

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const isReefKind = (k: LifeKind) => (REEF_KINDS as readonly LifeKind[]).includes(k);

/** One spec of a kind at the origin of a flat 10 m floor, facing +x, at scale 1. */
function single(kind: LifeKind, phase = 0.3): THREE.BufferGeometry {
  const spec: LifeSpec = { kind, x: 0, y: 0, yaw: 0, scale: 1, phase };
  return buildLifeGeometry([spec], () => 10);
}

describe('the reef (High and Ultra)', () => {
  /** Every cell's life over 60 × 60 cells around the home reef: crest, flanks and beyond. */
  const around: { cx: number; cy: number; life: LifeSpec[] }[] = [];
  for (let iy = -30; iy < 30; iy++)
    for (let ix = -30; ix < 30; ix++)
      around.push({
        cx: (ix + 0.5) * LIFE_CELL,
        cy: (iy + 0.5) * LIFE_CELL,
        life: seabedLifeInCell(ix, iy, DEEP, reefs),
      });
  const onReef = (c: { cx: number; cy: number }) => Math.hypot(c.cx, c.cy) <= HOME_REEF.radius;
  const reefCells = around.filter(
    (c) => onReef(c) && (floorDepthAt(c.cx, c.cy, DEEP, reefs) ?? 1e9) <= SHELF_MAX_DEPTH,
  );

  it('grows a reef only on the reef: fans, sponges, brain, table and soft coral', () => {
    let corals = 0;
    for (const c of around) {
      for (const s of c.life) {
        if (!isReefKind(s.kind) || s.kind === 'outcrop') continue;
        expect(onReef(c), `${s.kind} at ${s.x}, ${s.y}`).toBe(true);
        expect(floorDepthAt(s.x, s.y, DEEP, reefs)!).toBeLessThanOrEqual(SHELF_MAX_DEPTH);
        corals++;
      }
    }
    expect(corals).toBeGreaterThan(reefCells.length);
    // Blue water: nothing at all.
    for (let ix = -5; ix < 5; ix++) expect(seabedLifeInCell(ix, 100, DEEP, [])).toEqual([]);
  });

  it('puts table coral only on the upper reef (floor under 25 m)', () => {
    let tables = 0;
    for (const c of around)
      for (const s of c.life)
        if (s.kind === 'table') {
          expect(floorDepthAt(s.x, s.y, DEEP, reefs)!).toBeLessThan(TABLE_MAX_DEPTH);
          tables++;
        }
    expect(tables).toBeGreaterThan(0);
  });

  it('keeps arches rare and outcrops common', () => {
    const arches = reefCells.reduce(
      (n, c) => n + c.life.filter((s) => s.kind === 'arch').length,
      0,
    );
    expect(arches).toBeGreaterThan(0);
    expect(arches / reefCells.length).toBeLessThanOrEqual(1 / 20);
    const withOutcrop = reefCells.filter((c) => c.life.some((s) => s.kind === 'outcrop')).length;
    expect(withOutcrop / reefCells.length).toBeGreaterThanOrEqual(0.2);
    // On a plain 20 m sandy shelf, an outcrop now and then.
    let sand = 0;
    let cells = 0;
    for (let iy = 0; iy < 30; iy++)
      for (let ix = 0; ix < 30; ix++) {
        const life = seabedLifeInCell(ix, iy, 20, []);
        expect(life.some((s) => isReefKind(s.kind) && s.kind !== 'outcrop')).toBe(false);
        if (life.some((s) => s.kind === 'outcrop')) sand++;
        cells++;
      }
    expect(sand).toBeGreaterThan(0);
    expect(sand / cells).toBeLessThan(0.1);
  });

  it('leaves the existing creatures where they were', async () => {
    // Snapshot of the base (6723d4d): every cell's creatures over the home reef (40 × 40 cells)
    // and a 20 m shelf (10 × 10), serialised and hashed.
    const out: LifeSpec[][] = [];
    const old = (l: LifeSpec[]) => l.filter((s) => !isReefKind(s.kind));
    for (let iy = -20; iy < 20; iy++)
      for (let ix = -20; ix < 20; ix++) out.push(old(seabedLifeInCell(ix, iy, DEEP, reefs)));
    for (let iy = 0; iy < 10; iy++)
      for (let ix = 0; ix < 10; ix++) out.push(old(seabedLifeInCell(ix, iy, 20, [])));
    expect(await sha256(JSON.stringify(out))).toBe(
      'd85d5936ad013cc3a8f2d5e66c618ce34d4a048715afd5ca98321f131ed9532c',
    );
  });

  it('stays within the vertex budget at the cap', () => {
    const specs = seabedLifeNear(0, 0, 300, DEEP, reefs);
    expect(specs.length).toBe(LIFE_CAP);
    const geo = buildLifeGeometry(specs, (x, y) => floorDepthAt(x, y, DEEP, reefs) ?? 0);
    expect(geo.getAttribute('position').count).toBeLessThanOrEqual(LIFE_VERTEX_BUDGET);
    geo.dispose();
  });

  it('sways fans and soft coral, scuttles only crabs', () => {
    const swayOf = (kind: LifeKind) => {
      const a = single(kind).getAttribute('aAnim') as THREE.BufferAttribute;
      let max = 0;
      for (let i = 0; i < a.count; i++)
        max = Math.max(max, a.getX(i) - Math.floor(a.getX(i) + 1e-3));
      return max;
    };
    expect(swayOf('fan')).toBeGreaterThan(0);
    expect(swayOf('softcoral')).toBeGreaterThan(0);
    for (const k of ['brain', 'table', 'tube', 'outcrop', 'arch'] as const)
      expect(swayOf(k), k).toBe(0);
    expect(LIFE_GLSL).toContain('kind > 3.5 && kind < 4.5');
  });

  it('paints the reef warm against the blue', () => {
    for (const k of ['fan', 'tube', 'softcoral'] as const) {
      expect(REEF_PALETTES[k].length).toBeGreaterThan(1);
      for (const [r, , b] of REEF_PALETTES[k]) expect(r, k).toBeGreaterThan(b);
    }
  });

  it('builds a thin fan', () => {
    const geo = single('fan');
    geo.computeBoundingBox();
    const size = geo.boundingBox!.getSize(new THREE.Vector3());
    // Facing +x: the face spans z (and y); the fan is thin along x.
    expect(size.x).toBeLessThan(0.15 * size.z);
    expect(size.z).toBeGreaterThanOrEqual(0.6);
    expect(size.z).toBeLessThanOrEqual(1.0);
  });
});

describe('reef glow', () => {
  /** Every glowing vertex's colour for one piece of a kind (several phases, so both hues show). */
  const glowsOf = (kind: LifeKind): [number, number, number][] => {
    const out: [number, number, number][] = [];
    for (const phase of [0.1, 0.3, 0.55, 0.8]) {
      const g = single(kind, phase).getAttribute('aGlow') as THREE.BufferAttribute;
      expect(g.itemSize).toBe(3);
      for (let i = 0; i < g.count; i++)
        if (g.getX(i) + g.getY(i) + g.getZ(i) > 0) out.push([g.getX(i), g.getY(i), g.getZ(i)]);
    }
    return out;
  };

  it('glows only where the kind does', () => {
    for (const k of ['brain', 'table'] as const) {
      const g = glowsOf(k);
      expect(g.length, k).toBeGreaterThan(0);
      for (const [r, gr, b] of g) expect(gr > r && gr > b, `${k} green-lime`).toBe(true);
    }
    const tube = glowsOf('tube');
    expect(tube.length).toBeGreaterThan(0);
    for (const [r, g, b] of tube) expect(r > g && g > b, 'tube orange').toBe(true);
    for (const k of ['fan', 'anemone'] as const) {
      const g = glowsOf(k);
      expect(g.length, k).toBeGreaterThan(0);
      for (const [r, gr, b] of g) {
        const cyan = gr > r && b > r;
        const magenta = r > gr && b > gr;
        expect(cyan || magenta, `${k} cyan or magenta`).toBe(true);
      }
    }
    const soft = glowsOf('softcoral');
    expect(soft.length).toBeGreaterThan(0);
    for (const [r, g, b] of soft) expect(r > g && b > g, 'softcoral magenta').toBe(true);
    for (const k of ['starfish', 'urchin', 'cucumber', 'crab', 'outcrop', 'arch'] as const)
      expect(glowsOf(k), k).toEqual([]);
  });

  it('lights only the tips of fans, anemones and soft corals', () => {
    for (const k of ['fan', 'anemone', 'softcoral'] as const) {
      const geo = single(k);
      const g = geo.getAttribute('aGlow') as THREE.BufferAttribute;
      let dark = 0;
      for (let i = 0; i < g.count; i++) if (g.getX(i) + g.getY(i) + g.getZ(i) === 0) dark++;
      expect(dark, k).toBeGreaterThan(0);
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
    for (const name of ['position', 'color', 'aAnim', 'aGlow', 'normal']) {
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

describe('life fade', () => {
  it('fades pieces out before the edge of the reach, and thin fans sooner', () => {
    expect(lifeFade(10, 70, LIFE_CODE.brain)).toBe(1);
    expect(lifeFade(45, 70, LIFE_CODE.brain)).toBe(1);
    const mid = lifeFade(52, 70, LIFE_CODE.brain);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(lifeFade(60, 70, LIFE_CODE.brain)).toBe(0);
    // A nearer cut where the cap stops the list short of the full reach.
    expect(lifeFade(30, 40, LIFE_CODE.arch)).toBe(0);
    // Fan lattices (centimetre strips) go before they shrink below a pixel.
    expect(lifeFade(20, 70, LIFE_CODE.fan)).toBe(1);
    expect(lifeFade(40, 70, LIFE_CODE.fan)).toBe(0);
    expect(lifeFade(Number.NaN, 70, LIFE_CODE.brain)).toBe(1);
    expect(LIFE_GLSL).toContain('float lifeFade(float dist, float far, float code)');
  });
});

describe('the reef under the deepest hull', () => {
  it('keeps its corals under a VLCC (21 m draft), the crest sunk but still on the shelf', () => {
    const reef = { ...HOME_REEF, crest: homeReefCrest(21) };
    const specs = seabedLifeNear(0, 0, LIFE_RANGE, 4000, [reef]);
    const corals = specs.filter((sp) => REEF_KINDS.includes(sp.kind));
    expect(corals.length).toBeGreaterThan(50);
  });
});

describe('crabs on a slope', () => {
  const crab: LifeSpec = { kind: 'crab', x: 12, y: 21, yaw: 0.3, scale: 2, phase: 0.42 };
  /** The share of its full reach the built crab scuttles (aAnim.x past the crab code, / 0.9). */
  const reachOn = (depthAt: (x: number, y: number) => number) => {
    const geo = buildLifeGeometry([crab], depthAt, new LifeShapeCache());
    const a = geo.getAttribute('aAnim') as THREE.BufferAttribute;
    const reach = (a.getX(0) - LIFE_CODE.crab) / 0.9;
    geo.dispose();
    return reach;
  };

  it('scuttles its full reach on a flat floor', () => {
    expect(reachOn(() => 20)).toBeCloseTo(1, 6);
  });

  it('keeps within a few centimetres of a sloping floor wherever it scuttles', () => {
    for (const slope of [1 / 6, 1 / 2]) {
      // Deeper to the east: a crab offset by x along Three x is off the floor by slope × x.
      const reach = reachOn((x) => 20 + slope * x);
      expect(reach).toBeGreaterThan(0);
      let worst = 0;
      for (let t = 0; t < 600; t += 0.25) {
        const [ox] = crabOffset(crab.phase, t);
        worst = Math.max(worst, Math.abs(slope * ox * reach));
      }
      expect(worst, `slope ${slope}`).toBeLessThanOrEqual(CRAB_HOVER + 1e-6);
    }
  });

  it('keeps within a few centimetres of the floor as drawn, across a facet edge it scuttles over', () => {
    // Flat where the crab stands, then 1:2 deeper past the grid line at x = 15: both slope
    // samples 0.75 m either side of the crab read flat, but its 1.5 m scuttle reaches the slope.
    const depthAt = (x: number) => 20 + 0.5 * Math.max(0, x - 3 * SEABED_STEP);
    for (const x of [13.6, 13.9, 14.3]) {
      const at: LifeSpec = { ...crab, x };
      const geo = buildLifeGeometry([at], depthAt, new LifeShapeCache());
      const a = geo.getAttribute('aAnim') as THREE.BufferAttribute;
      const reach = (a.getX(0) - LIFE_CODE.crab) / 0.9;
      geo.dispose();
      const home = drawnFloorDepth(at.x, at.y, depthAt);
      let worst = 0;
      for (let t = 0; t < 600; t += 0.25) {
        const [ox, oz] = crabOffset(at.phase, t);
        const off = drawnFloorDepth(at.x + ox * reach, at.y - oz * reach, depthAt) - home;
        worst = Math.max(worst, Math.abs(off));
      }
      expect(worst, `crab at x ${x}`).toBeLessThanOrEqual(CRAB_HOVER + 1e-6);
    }
  });

  it('scales the scuttle by that reach in the shader', () => {
    expect(LIFE_GLSL).toContain('crabOffset(anim.y, t) * (w / 0.9)');
  });
});

describe('life mesh over its vertex budget', () => {
  it('keeps the nearest pieces that fit, in order, and says how many it kept', () => {
    const cache = new LifeShapeCache();
    const archVerts = cache.get('arch', 0).pos.length / 3;
    const starVerts = cache.get('starfish', 0).pos.length / 3;
    const arches = Math.floor(LIFE_VERTEX_BUDGET / archVerts);
    // Nearest first: arches up to the budget, one more arch that does not fit, then a starfish
    // that would: it lies beyond the arch left out, so it is left out too.
    const specs: LifeSpec[] = [];
    for (let i = 0; i <= arches; i++)
      specs.push({ kind: 'arch', x: i, y: 0, yaw: 0, scale: 1, phase: 0 });
    specs.push({ kind: 'starfish', x: arches + 2, y: 0, yaw: 0, scale: 1, phase: 0 });
    expect(arches * archVerts + starVerts).toBeLessThanOrEqual(LIFE_VERTEX_BUDGET);
    const geo = buildLifeGeometry(specs, () => 20, cache);
    expect(geo.userData.pieces).toBe(arches);
    expect(geo.userData.reefPieces).toBe(arches);
    expect(geo.getAttribute('position').count).toBe(arches * archVerts);
    geo.dispose();
  });

  it('counts every piece and the reef pieces among them when all fit', () => {
    const specs: LifeSpec[] = [
      { kind: 'crab', x: 0, y: 0, yaw: 0, scale: 1, phase: 0 },
      { kind: 'fan', x: 3, y: 0, yaw: 0, scale: 1, phase: 0.2 },
      { kind: 'brain', x: 6, y: 0, yaw: 0, scale: 1, phase: 0.4 },
    ];
    const geo = buildLifeGeometry(specs, () => 20, new LifeShapeCache());
    expect(geo.userData.pieces).toBe(3);
    expect(geo.userData.reefPieces).toBe(2);
    geo.dispose();
  });
});
