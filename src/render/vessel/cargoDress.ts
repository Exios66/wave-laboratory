/**
 * The cargo ship dressed for close views (High and up): her accommodation box drawn as stepped
 * decks with open walkways and railings, the bridge with its wings and a window band that wraps
 * the wheelhouse, and a tapered funnel with a company band, exhaust pipes and soot.
 *
 * Render-only: the boxes in `def.superstructure` stay the physics and windage truth. The dressing
 * stands in for some of them (`replaced`), always inside the box it replaces, and the renderer
 * draws the remaining boxes as usual (vessel/boxMeshes.ts, with `replaced` skipped).
 *
 * Pieces are merged by material: the deckhouse walls use the vessel's own shared deckhouse
 * material (windows, wear and rounded edges, vessel/boxDetail.ts), so they carry box frames;
 * railings, walkways, the funnel and its pipes have materials of their own.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TriangleMesh, VesselDefinition, VisualBox } from '../../vessel/api';
import { setBoxFrame } from './boxDetail';
import { HULL_COLORS } from './boxMeshes';
import {
  DECK_HEIGHT,
  deckRing,
  railGeometry,
  WALL_UV,
  WINDOW_TILES,
  worldUvs,
  type V3,
} from './detail';
import { bevelRadius } from './shipDetail';

/** Indices into `def.superstructure` of the boxes the dressing understands. */
export interface CargoRoles {
  accommodation: number;
  bridge: number;
  glass: number[];
  funnel: number;
  /** Accent boxes standing on the funnel top (an exhaust casing), drawn by the dressed funnel. */
  funnelFittings: number[];
  lifeboats: number[];
}

/** The forecastle's deck-gear region [m, body x] and the deck edge it was laid out from. */
interface Forecastle {
  from: number;
  to: number;
  edge: V3[];
}

/** One piece of dressing, for tests: which role and box it stands for, and its extent. */
export interface DressPiece {
  role:
    | 'accommodation'
    | 'bridge'
    | 'glass'
    | 'funnel'
    | 'lifeboat'
    | 'bollard'
    | 'fairlead'
    | 'winch'
    | 'lashing'
    | 'anchor'
    | 'hawse'
    | 'windlass'
    | 'chain';
  /** The box it stands for, or null for fittings no box stands for (deck gear). */
  box: number | null;
  /** For a lashing walkway, the top of its grating [m, Three.js y]. */
  deckTop?: number;
  /** Bounds in the vessel group's Three.js axes (x forward, y up, z = −body y). */
  bounds: THREE.Box3;
}

/** How far each deck above the first steps back at the front [m]. */
const STEP = 0.8;
/** Depth of the covered gallery across the aft face of each upper deck [m]. */
const GALLERY = 1.0;
/** Thickness of the deck slab over a gallery [m]. */
const SLAB = 0.25;
/** Railing height on the walkways [m]. */
const RAIL_HEIGHT = 1.0;
/** Bridge-wing bulwark height [m]. */
const BULWARK = 1.1;
/** Funnel top as a fraction of its base. */
const TAPER = 0.85;
const SOOT = new THREE.Color(0x1d1b19);
/** Enclosed lifeboats are painted international orange. */
const LIFEBOAT_ORANGE = 0xf26a1b;
/** Shank of a stowed anchor as a fraction of the ship's length. */
const ANCHOR_SHANK = 0.022;
/** Gap between the accommodation's side and a lifeboat hanging beside it [m]. */
const BOAT_CLEARANCE = 0.25;

/**
 * Where a lifeboat hangs: its box moved outboard until it clears the accommodation's side. The
 * cargo ship's lifeboat boxes lie inside the accommodation (they only count as windage), where
 * nothing drawn would be seen.
 */
export function lifeboatSeat(def: VesselDefinition, roles: CargoRoles, index: number): VisualBox {
  const b = def.superstructure[index]!;
  const hw = def.superstructure[roles.accommodation]!.size.y / 2;
  const side = Math.sign(b.center.y) || 1;
  const y = side * Math.max(Math.abs(b.center.y), hw + BOAT_CLEARANCE + b.size.y / 2);
  return { ...b, center: { ...b.center, y } };
}

/** Deck height [m, body z] at `x` along one side of a deck-edge ring (linear between points). */
function deckZ(side: V3[], x: number): number {
  for (let i = 0; i + 1 < side.length; i++) {
    const a = side[i]!;
    const b = side[i + 1]!;
    if (x >= a[0] && x <= b[0]) return a[2] + ((b[2] - a[2]) * (x - a[0])) / (b[0] - a[0] || 1);
  }
  return side[x < side[0]![0] ? 0 : side.length - 1]![2];
}

/**
 * Half-breadth of a hull mesh [m] at body (x, z): the outermost crossing of its triangles with
 * that station and waterline (0 where none crosses).
 */
export function hullHalfBreadth(mesh: TriangleMesh, x: number, z: number): number {
  const p = mesh.positions;
  const idx = mesh.indices;
  let best = 0;
  const cut: number[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    cut.length = 0;
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e]! * 3;
      const b = idx[t + ((e + 1) % 3)]! * 3;
      const ax = p[a]!;
      const bx = p[b]!;
      if ((ax - x) * (bx - x) > 0 || ax === bx) continue;
      const u = (x - ax) / (bx - ax);
      cut.push(p[a + 1]! + u * (p[b + 1]! - p[a + 1]!), p[a + 2]! + u * (p[b + 2]! - p[a + 2]!));
    }
    if (cut.length < 4) continue;
    const [ay, az, by, bz] = cut as [number, number, number, number];
    if ((az - z) * (bz - z) > 0 || az === bz) continue;
    best = Math.max(best, Math.abs(ay + ((z - az) / (bz - az)) * (by - ay)));
  }
  return best;
}

/** Half breadth [m] at `x` along one side of a deck-edge ring. */
function edgeY(side: V3[], x: number): number {
  for (let i = 0; i + 1 < side.length; i++) {
    const a = side[i]!;
    const b = side[i + 1]!;
    if (x >= a[0] && x <= b[0]) {
      return Math.abs(a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0] || 1));
    }
  }
  return 0;
}

const volume = (b: VisualBox) => b.size.x * b.size.y * b.size.z;
const top = (b: VisualBox) => b.center.z + b.size.z / 2;

/**
 * The roles of the cargo ship's boxes, or null for any other type (or if one is missing).
 * accommodation: the largest deckhouse; bridge: the deckhouse wider than it with the highest
 * top; funnel: the largest accent box at least 2 m on a side, and its fittings the accent boxes
 * standing on its top; lifeboats: deckhouse boxes at most
 * 1.5 m wide and at least 4 m long.
 */
export function cargoRoles(def: VesselDefinition): CargoRoles | null {
  if (def.type !== 'cargo-ship') return null;
  const ss = def.superstructure;
  let accommodation = -1;
  let funnel = -1;
  const glass: number[] = [];
  const lifeboats: number[] = [];
  ss.forEach((b, i) => {
    if (b.material === 'superstructure') {
      if (accommodation < 0 || volume(b) > volume(ss[accommodation]!)) accommodation = i;
      if (b.size.y <= 1.5 && b.size.x >= 4) lifeboats.push(i);
    }
    if (b.material === 'glass') glass.push(i);
    if (b.material === 'accent' && b.size.x >= 2 && b.size.y >= 2) {
      if (funnel < 0 || volume(b) > volume(ss[funnel]!)) funnel = i;
    }
  });
  if (accommodation < 0 || funnel < 0) return null;
  const width = ss[accommodation]!.size.y;
  let bridge = -1;
  ss.forEach((b, i) => {
    if (b.material !== 'superstructure' || b.size.y <= width) return;
    if (bridge < 0 || top(b) > top(ss[bridge]!)) bridge = i;
  });
  if (bridge < 0) return null;
  const f = ss[funnel]!;
  const funnelFittings: number[] = [];
  ss.forEach((b, i) => {
    if (i === funnel || b.material !== 'accent') return;
    const foot = b.center.z - b.size.z / 2;
    if (Math.abs(foot - top(f)) < 1 && Math.abs(b.center.x - f.center.x) < f.size.x / 2 + 2) {
      funnelFittings.push(i);
    }
  });
  return { accommodation, bridge, glass, funnel, funnelFittings, lifeboats };
}

export class CargoDress {
  readonly group = new THREE.Group();
  /** Materials this dressing owns (not the vessel's shared ones). */
  readonly materials: THREE.MeshStandardMaterial[] = [];
  /** Boxes of `def.superstructure` the dressing draws in place of the plain box. */
  readonly replaced: ReadonlySet<number>;
  readonly pieces: DressPiece[] = [];
  /** Where funnel smoke leaves the dressed funnel: the exhaust pipes' tops [m, body frame]. */
  readonly exhaust = { x: 0, y: 0, z: 0 };
  /** Meshes (draw calls) and triangles in `group`. */
  draws = 0;
  triangles = 0;
  private anchorDown = false;
  /** The stowed anchors, port then starboard: their own meshes, so the starboard one can hide. */
  readonly anchors: THREE.Mesh[] = [];
  /**
   * Where the starboard anchor's chain runs (vessel group's Three.js axes): over the windlass
   * gypsy, into the hawse pipe at the deck, and out of it at the shell, where the chain view
   * hangs the anchor that was let go.
   */
  anchorGear: { gypsy: THREE.Vector3; hawseDeck: THREE.Vector3; hawseSide: THREE.Vector3 } | null =
    null;
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly walkway = this.own({ color: 0x5b6f61, roughness: 0.85, metalness: 0.05 });
  private readonly rail = this.own({ color: 0xe2e6ea, roughness: 0.5, metalness: 0.3 });
  private readonly funnelMat = this.own({ vertexColors: true, roughness: 0.55, metalness: 0.2 });
  private readonly pipe = this.own({ color: 0x2d2c2b, roughness: 0.6, metalness: 0.5 });
  private readonly boat = this.own({ color: LIFEBOAT_ORANGE, roughness: 0.45, metalness: 0 });
  /** Bare anchor steel, lighter than the dark pocket it sits in so it reads against it. */
  private readonly anchorSteel = this.own({ color: 0x5a5c5e, roughness: 0.5, metalness: 0.55 });

  constructor(
    private readonly def: VesselDefinition,
    id: string,
    roles: CargoRoles,
    private readonly shared: {
      superstructure: THREE.MeshStandardMaterial;
      accent: THREE.MeshStandardMaterial;
      glass: THREE.MeshStandardMaterial;
    },
  ) {
    this.replaced = new Set([
      roles.accommodation,
      roles.bridge,
      ...roles.glass,
      roles.funnel,
      ...roles.funnelFittings,
      ...roles.lifeboats,
    ]);
    this.buildAccommodation(roles);
    this.buildBridge(roles);
    this.buildFunnel(roles.funnel);
    for (const i of roles.lifeboats) this.buildLifeboat(roles, i);
    const forecastle = this.buildDeckGear(roles);
    this.buildLashing();
    if (forecastle) this.buildAnchorGear(forecastle);
    for (const [mat, geos] of this.parts) {
      const geo = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
      if (geos.length > 1) for (const g of geos) g.dispose();
      if (!geo) throw new Error('cargo dressing could not be merged');
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.pickKind = 'vessel';
      mesh.userData.pickId = id;
      this.group.add(mesh);
      this.draws++;
      this.triangles += (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
    }
    this.parts.clear();
    for (const mesh of this.anchors) {
      mesh.userData.pickKind = 'vessel';
      mesh.userData.pickId = id;
      this.group.add(mesh);
      this.draws++;
      const geo = mesh.geometry;
      this.triangles += (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
    }
    this.group.name = 'cargo-dress';
  }

  /** The starboard anchor is let go: the one stowed in its hawse pipe hides. */
  setAnchorDown(down: boolean): void {
    this.anchorDown = down;
    const starboard = this.anchors[1];
    if (starboard) starboard.visible = !down;
  }

  get anchorIsDown(): boolean {
    return this.anchorDown;
  }

  dispose(): void {
    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
    });
    for (const m of this.materials) m.dispose();
  }

  private own(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial(params);
    this.materials.push(mat);
    return mat;
  }

  private add(
    mat: THREE.Material,
    geo: THREE.BufferGeometry,
    role: DressPiece['role'],
    box: number | null,
  ): void {
    geo.computeBoundingBox();
    this.pieces.push({ role, box, bounds: geo.boundingBox!.clone() });
    const list = this.parts.get(mat);
    if (list) list.push(geo);
    else this.parts.set(mat, [geo]);
  }

  /**
   * A deckhouse wall block (Three.js centre and size), on the shared deckhouse material. With a
   * deck index the walls carry window bays (that deck's row of the window texture); without one
   * they are plain painted steel.
   */
  private wall(
    c: THREE.Vector3,
    size: THREE.Vector3,
    deck: number | null,
    role: DressPiece['role'],
    box: number,
  ): void {
    const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
    setBoxFrame(geo, size.clone().multiplyScalar(0.5), bevelRadius('superstructure', false, false));
    if (deck === null) {
      const uv = geo.getAttribute('uv');
      for (let k = 0; k < uv.count; k++) uv.setXY(k, WALL_UV[0], WALL_UV[1]);
    } else {
      worldUvs(geo, DECK_HEIGHT * WINDOW_TILES, DECK_HEIGHT * WINDOW_TILES, WALL_UV);
      const uv = geo.getAttribute('uv');
      const nor = geo.getAttribute('normal');
      for (let k = 0; k < uv.count; k++) {
        if (Math.abs(nor.getY(k)) < 0.5) uv.setY(k, uv.getY(k) + deck / WINDOW_TILES);
      }
    }
    geo.translate(c.x, c.y, c.z);
    this.add(this.shared.superstructure, geo, role, box);
  }

  private plate(mat: THREE.Material, c: THREE.Vector3, size: THREE.Vector3, box: number): void {
    const geo = new THREE.BoxGeometry(size.x, size.y, size.z).translate(c.x, c.y, c.z);
    this.add(mat, geo, 'accommodation', box);
  }

  /**
   * Decks of 2.8 m, each from the second up set back 0.8 m at the front, so every deck has an
   * open walkway along its front with a railing at the edge. Across the aft face, every deck
   * between the first and the top has a covered gallery: its wall set in 1 m under the deck
   * above, a railing at the edge. A last part deck under 2.2 m is plain wall. Walkways under the
   * wheelhouse are left out (nobody would see them).
   */
  private buildAccommodation(roles: CargoRoles): void {
    const a = this.def.superstructure[roles.accommodation]!;
    const b = this.def.superstructure[roles.bridge]!;
    const x0 = a.center.x - a.size.x / 2;
    const x1 = a.center.x + a.size.x / 2;
    const hw = a.size.y / 2;
    const yb = a.center.z - a.size.z / 2;
    const yt = a.center.z + a.size.z / 2;
    const bx0 = b.center.x - b.size.x / 2;
    const bx1 = b.center.x + b.size.x / 2;
    const by0 = b.center.z - b.size.z / 2;
    let y = yb;
    let front = x1;
    for (let k = 0; yt - y > 0.05; k++) {
      let h = Math.min(DECK_HEIGHT, yt - y);
      if (yt - (y + h) < 0.6) h = yt - y;
      const prev = front;
      front = Math.max(x0 + 2 + GALLERY, x1 - STEP * k);
      const gallery = k > 0 && h >= 2.2 && yt - (y + h) > 0.05;
      const back = gallery ? x0 + GALLERY : x0;
      this.wall(
        new THREE.Vector3((back + front) / 2, y + h / 2, -a.center.y),
        new THREE.Vector3(front - back, h, 2 * hw),
        h >= 2.2 ? k : null,
        'accommodation',
        roles.accommodation,
      );
      if (gallery) {
        this.wall(
          new THREE.Vector3(x0 + GALLERY / 2, y + h - SLAB / 2, -a.center.y),
          new THREE.Vector3(GALLERY, SLAB, 2 * hw),
          null,
          'accommodation',
          roles.accommodation,
        );
        this.plate(
          this.walkway,
          new THREE.Vector3(x0 + GALLERY / 2, y + 0.02, -a.center.y),
          new THREE.Vector3(GALLERY - 0.02, 0.04, 2 * hw - 0.1),
          roles.accommodation,
        );
        const e = hw - 0.05;
        const ring: [number, number, number][] = [
          [x0 + 0.05, a.center.y + e, y],
          [x0 + 0.05, a.center.y - e, y],
          [back - 0.04, a.center.y - e, y],
          [back - 0.04, a.center.y + e, y],
        ];
        const rail = railGeometry(ring, RAIL_HEIGHT, 1.6);
        if (rail) this.add(this.rail, rail, 'accommodation', roles.accommodation);
      }
      const underBridge = y > by0 - 0.3 && front < bx1 && prev > bx0;
      if (k > 0 && prev - front > 0.05 && !underBridge) {
        this.plate(
          this.walkway,
          new THREE.Vector3((front + prev) / 2, y + 0.02, -a.center.y),
          new THREE.Vector3(prev - front, 0.04, 2 * hw - 0.1),
          roles.accommodation,
        );
        const e = hw - 0.05;
        const ring: [number, number, number][] = [
          [prev - 0.05, a.center.y - e, y],
          [prev - 0.05, a.center.y + e, y],
          [front + 0.04, a.center.y + e, y],
          [front + 0.04, a.center.y - e, y],
        ];
        const rail = railGeometry(ring, RAIL_HEIGHT, 1.6);
        if (rail) this.add(this.rail, rail, 'accommodation', roles.accommodation);
      }
      y += h;
    }
  }

  /**
   * The wheelhouse across the accommodation's width, and bridge wings out to the bridge box's
   * full width: an open deck at the wheelhouse floor with bulwarks round its three outer sides.
   * The window band runs across the front (the glass box) and back along both sides.
   */
  private buildBridge(roles: CargoRoles): void {
    const ss = this.def.superstructure;
    const a = ss[roles.accommodation]!;
    const b = ss[roles.bridge]!;
    const bx0 = b.center.x - b.size.x / 2;
    const bx1 = b.center.x + b.size.x / 2;
    const by0 = b.center.z - b.size.z / 2;
    const bz = -b.center.y;
    const bhw = b.size.y / 2;
    // A shade wider than the accommodation so their side walls never share a plane.
    const house = Math.min(bhw, a.size.y / 2 + 0.03);
    this.wall(
      new THREE.Vector3(b.center.x, b.center.z, bz),
      new THREE.Vector3(b.size.x, b.size.z, 2 * house),
      null,
      'bridge',
      roles.bridge,
    );
    const wing = bhw - house;
    if (wing > 0.3) {
      const wx0 = bx0 + Math.min(1.5, 0.3 * b.size.x);
      const len = bx1 - wx0;
      const floor = 0.3;
      for (const side of [-1, 1]) {
        const zc = bz + side * (house + wing / 2);
        this.wall(
          new THREE.Vector3(wx0 + len / 2, by0 + floor / 2, zc),
          new THREE.Vector3(len, floor, wing),
          null,
          'bridge',
          roles.bridge,
        );
        const yc = by0 + floor + BULWARK / 2;
        this.wall(
          new THREE.Vector3(wx0 + len / 2, yc, bz + side * (bhw - 0.05)),
          new THREE.Vector3(len, BULWARK, 0.1),
          null,
          'bridge',
          roles.bridge,
        );
        for (const x of [bx1 - 0.05, wx0 + 0.05]) {
          this.wall(
            new THREE.Vector3(x, yc, zc),
            new THREE.Vector3(0.1, BULWARK, wing - 0.1),
            null,
            'bridge',
            roles.bridge,
          );
        }
      }
    }
    for (const gi of roles.glass) {
      const g = ss[gi]!;
      const geo = new THREE.BoxGeometry(g.size.x, g.size.z, g.size.y).translate(
        g.center.x,
        g.center.z,
        -g.center.y,
      );
      this.add(this.shared.glass, geo, 'glass', gi);
      // The band wraps back along both sides of the wheelhouse, over the wings.
      for (const side of [-1, 1]) {
        const len = b.size.x - 1.3;
        const side_ = new THREE.BoxGeometry(len, g.size.z, 0.06).translate(
          bx1 - 0.3 - len / 2,
          g.center.z,
          bz + side * (house + 0.03),
        );
        this.add(this.shared.glass, side_, 'bridge', roles.bridge);
      }
    }
  }

  /**
   * A funnel with rounded corners, tapering to 85% at the top: the company colour, a band in
   * the deckhouse colour, soot darkening the top 15%, and two exhaust pipes standing 0.4 m clear
   * of the rim.
   */
  private buildFunnel(index: number): void {
    const f = this.def.superstructure[index]!;
    const body = new THREE.Color(this.def.palette.accent ?? HULL_COLORS.accent);
    const band = new THREE.Color(this.def.palette.superstructure ?? HULL_COLORS.superstructure);
    const hx = f.size.x / 2;
    const hz = f.size.y / 2;
    const y0 = f.center.z - f.size.z / 2;
    const height = f.size.z;
    const cx = f.center.x;
    const cz = -f.center.y;
    const r = 0.3 * Math.min(hx, hz);
    const seg = 3;
    const outline: [number, number][] = [];
    const corners: [number, number, number][] = [
      [hx - r, hz - r, 0],
      [-(hx - r), hz - r, Math.PI / 2],
      [-(hx - r), -(hz - r), Math.PI],
      [hx - r, -(hz - r), (3 * Math.PI) / 2],
    ];
    for (const [ox, oz, a0] of corners) {
      for (let k = 0; k <= seg; k++) {
        const a = a0 + (k / seg) * (Math.PI / 2);
        outline.push([ox + r * Math.cos(a), oz + r * Math.sin(a)]);
      }
    }
    const rings: [number, THREE.Color][] = [
      [0, body],
      [0.55, body],
      [0.55, band],
      [0.7, band],
      [0.7, body],
      [0.85, body],
      [1, SOOT],
    ];
    const n = outline.length;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const at = (t: number, p: [number, number]) => {
      const s = 1 - (1 - TAPER) * t;
      pos.push(cx + p[0] * s, y0 + t * height, cz + p[1] * s);
    };
    rings.forEach(([t, c], ri) => {
      for (const p of outline) {
        at(t, p);
        col.push(c.r, c.g, c.b);
      }
      if (ri === 0 || rings[ri - 1]![0] === t) return;
      const a = (ri - 1) * n;
      const b = ri * n;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        idx.push(a + i, a + j, b + i, b + i, a + j, b + j);
      }
    });
    // The rim: a sooty cap, its own vertices so it shades flat.
    const capStart = pos.length / 3;
    for (const p of outline) {
      at(1, p);
      col.push(SOOT.r, SOOT.g, SOOT.b);
    }
    pos.push(cx, y0 + height, cz);
    col.push(SOOT.r, SOOT.g, SOOT.b);
    const centre = capStart + n;
    for (let i = 0; i < n; i++) idx.push(centre, capStart + ((i + 1) % n), capStart + i);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.add(this.funnelMat, geo, 'funnel', index);

    const pipeR = Math.min(0.28, 0.12 * Math.min(f.size.x, f.size.y));
    const pipeH = 1.4;
    for (const dx of [-0.25, 0.25]) {
      const pipe = new THREE.CylinderGeometry(pipeR, pipeR, pipeH, 10).translate(
        cx + dx * hx,
        y0 + height + 0.4 - pipeH / 2,
        cz,
      );
      this.add(this.pipe, pipe, 'funnel', index);
    }
    this.exhaust.x = cx;
    this.exhaust.y = -cz;
    this.exhaust.z = y0 + height + 0.4;
  }

  /** Merge a fitting's parts and add it as one piece. */
  private fitting(
    mat: THREE.Material,
    parts: THREE.BufferGeometry[],
    role: DressPiece['role'],
    box: number | null,
    deckTop?: number,
  ): void {
    const geo = mergeGeometries(parts, false);
    for (const g of parts) g.dispose();
    if (!geo) throw new Error(`cargo dressing: ${role} could not be merged`);
    this.add(mat, geo, role, box);
    if (deckTop !== undefined) this.pieces[this.pieces.length - 1]!.deckTop = deckTop;
  }

  /**
   * An enclosed lifeboat beside the accommodation (see `lifeboatSeat`): a round-ended hull and
   * canopy in orange, hung from two davit arms standing against the accommodation's side.
   */
  private buildLifeboat(roles: CargoRoles, index: number): void {
    const seat = lifeboatSeat(this.def, roles, index);
    const hw = this.def.superstructure[roles.accommodation]!.size.y / 2;
    const side = Math.sign(seat.center.y) || 1;
    const len = seat.size.x * 0.95;
    const beam = seat.size.y;
    const height = seat.size.z - 0.4;
    const cx = seat.center.x;
    const cz = -seat.center.y;
    const y0 = seat.center.z - seat.size.z / 2 + 0.2;
    const hull = new THREE.CapsuleGeometry(beam / 2, len - beam, 4, 12)
      .rotateZ(Math.PI / 2)
      .scale(1, (0.55 * height) / beam, 1)
      .translate(cx, y0 + 0.275 * height, cz);
    const r = 0.42 * beam;
    const canopy = new THREE.CapsuleGeometry(r, 0.8 * len - 2 * r, 4, 12)
      .rotateZ(Math.PI / 2)
      .scale(1, (0.6 * height) / (2 * r), 1)
      .translate(cx, y0 + 0.6 * height, cz);
    this.fitting(this.boat, [hull, canopy], 'lifeboat', index);

    const postZ = -side * (hw + 0.12);
    const topY = y0 + height + 0.25;
    const parts: THREE.BufferGeometry[] = [];
    for (const dx of [-0.3 * len, 0.3 * len]) {
      const x = cx + dx;
      const postH = topY - (y0 - 0.2);
      parts.push(new THREE.BoxGeometry(0.2, postH, 0.2).translate(x, y0 - 0.2 + postH / 2, postZ));
      const reach = Math.abs(cz - postZ) + 0.1;
      parts.push(
        new THREE.BoxGeometry(0.18, 0.18, reach).translate(x, topY - 0.09, (cz + postZ) / 2),
      );
      const fall = topY - 0.18 - (y0 + 0.9 * height);
      parts.push(new THREE.BoxGeometry(0.04, fall, 0.04).translate(x, topY - 0.18 - fall / 2, cz));
    }
    this.fitting(this.rail, parts, 'lifeboat', index);
  }

  /**
   * Mooring gear on the forecastle (forward of the cargo) and the poop deck (aft of the
   * accommodation): a pair of bollards at two places along each side 1.2 m inboard of the deck
   * edge, a fairlead at the deck edge near each end, and a mooring winch on the centreline.
   */
  private buildDeckGear(roles: CargoRoles): Forecastle | null {
    const ss = this.def.superstructure;
    const inboard = deckRing(this.def, 1.2)
      .filter((p) => p[1] < 0)
      .sort((a, b) => a[0] - b[0]);
    const edge = deckRing(this.def, 0.4)
      .filter((p) => p[1] < 0)
      .sort((a, b) => a[0] - b[0]);
    if (inboard.length < 2) return null;
    const cargoEnd = Math.max(
      ...ss.filter((b) => b.material === 'cargo').map((b) => b.center.x + b.size.x / 2),
    );
    const acc = ss[roles.accommodation]!;
    const bow = inboard[inboard.length - 1]![0] - 2.5;
    const stern = inboard[0]![0] + 1.5;
    const regions: [number, number, number][] = [
      [cargoEnd + 1.2, bow, bow + 1],
      [stern, acc.center.x - acc.size.x / 2 - 1.2, stern - 0.5],
    ];
    for (const [a, b, lead] of regions) {
      if (b - a < 3) continue;
      for (const t of [0.25, 0.75]) {
        const x = a + t * (b - a);
        for (const side of [-1, 1]) this.bollards(x, side * edgeY(inboard, x), deckZ(inboard, x));
      }
      this.winch((a + b) / 2, deckZ(inboard, (a + b) / 2));
      for (const side of [-1, 1]) this.fairlead(lead, side * edgeY(edge, lead), deckZ(edge, lead));
    }
    const [a, b] = regions[0]!;
    return b - a < 3 ? null : { from: a, to: b, edge };
  }

  /** Two bollards on a base plate, along the ship (body x, y and deck z). */
  private bollards(x: number, y: number, z: number): void {
    const parts: THREE.BufferGeometry[] = [
      new THREE.BoxGeometry(1.5, 0.1, 0.55).translate(x, z + 0.05, -y),
    ];
    for (const dx of [-0.4, 0.4]) {
      parts.push(new THREE.CylinderGeometry(0.18, 0.2, 0.55, 10).translate(x + dx, z + 0.375, -y));
      parts.push(new THREE.CylinderGeometry(0.26, 0.26, 0.06, 10).translate(x + dx, z + 0.68, -y));
    }
    this.fitting(this.pipe, parts, 'bollard', null);
  }

  /** A roller fairlead at the deck edge: two upright rollers under a bar. */
  private fairlead(x: number, y: number, z: number): void {
    const parts: THREE.BufferGeometry[] = [
      new THREE.BoxGeometry(0.9, 0.12, 0.35).translate(x, z + 0.06, -y),
      new THREE.BoxGeometry(0.9, 0.1, 0.14).translate(x, z + 0.62, -y),
    ];
    for (const dx of [-0.3, 0.3]) {
      parts.push(new THREE.CylinderGeometry(0.11, 0.11, 0.45, 8).translate(x + dx, z + 0.345, -y));
    }
    this.fitting(this.pipe, parts, 'fairlead', null);
  }

  /** A mooring winch on the centreline: a drum across the ship between two pedestals. */
  private winch(x: number, z: number): void {
    const across = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);
    const parts: THREE.BufferGeometry[] = [
      new THREE.BoxGeometry(1.8, 0.1, 2.2).translate(x, z + 0.05, 0),
      across(new THREE.CylinderGeometry(0.42, 0.42, 1.5, 14)).translate(x, z + 0.75, 0),
      new THREE.BoxGeometry(0.7, 0.55, 0.6).translate(x - 0.55, z + 0.375, 0.7),
    ];
    for (const zz of [-0.95, 0.95]) {
      parts.push(new THREE.BoxGeometry(0.5, 0.75, 0.25).translate(x, z + 0.475, zz));
      parts.push(
        across(new THREE.CylinderGeometry(0.6, 0.6, 0.06, 14)).translate(x, z + 0.75, zz * 0.82),
      );
    }
    this.fitting(this.walkway, parts, 'winch', null);
  }

  /**
   * Lashing walkways: a steel grating with railings in each gap between neighbouring bays of the
   * first container tier, level with the lower of the two tiers' tops.
   */
  private buildLashing(): void {
    const cargo = this.def.superstructure.filter((b) => b.material === 'cargo' && !b.yawDeg);
    if (!cargo.length) return;
    const floor = Math.min(...cargo.map((b) => b.center.z - b.size.z / 2));
    const tier = cargo
      .filter((b) => b.center.z - b.size.z / 2 < floor + 0.5)
      .sort((a, b) => a.center.x - b.center.x);
    for (let i = 0; i + 1 < tier.length; i++) {
      const a = tier[i]!;
      const b = tier[i + 1]!;
      const g0 = a.center.x + a.size.x / 2;
      const g1 = b.center.x - b.size.x / 2;
      if (g1 - g0 < 0.2) continue;
      const top = Math.min(a.center.z + a.size.z / 2, b.center.z + b.size.z / 2);
      const width = Math.min(a.size.y, b.size.y) - 0.6;
      const yc = (a.center.y + b.center.y) / 2;
      const grating = new THREE.BoxGeometry(g1 - g0 - 0.1, 0.08, width).translate(
        (g0 + g1) / 2,
        top - 0.04,
        -yc,
      );
      const e = width / 2 - 0.05;
      const ring: V3[] = [
        [g0 + 0.08, yc - e, top],
        [g0 + 0.08, yc + e, top],
        [g1 - 0.08, yc + e, top],
        [g1 - 0.08, yc - e, top],
      ];
      const rail = railGeometry(ring, RAIL_HEIGHT, 1.6);
      this.fitting(this.rail, rail ? [grating, rail] : [grating], 'lashing', null, top);
    }
  }

  /**
   * Anchor gear on the forecastle: a windlass on the centreline between the mooring winch and the
   * bow, a hawse pipe on each bow (a casting at the deck, a lip on the shell and a dark pocket
   * round the stowed anchor), a stockless anchor in each pocket, and the starboard chain on deck
   * from the windlass gypsy to its hawse pipe.
   */
  private buildAnchorGear(fc: Forecastle): void {
    const length = fc.to - fc.from;
    const winchFront = fc.from + 0.5 * length + 0.9;
    const xw = (winchFront + fc.to) / 2;
    const zw = deckZ(fc.edge, xw);
    const gypsyY = 1.1;
    const across = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);
    this.fittingIn(
      [
        [
          this.walkway,
          [
            new THREE.BoxGeometry(1.6, 0.12, 3.2).translate(xw, zw + 0.06, 0),
            new THREE.BoxGeometry(1.0, 0.9, 1.0).translate(xw, zw + 0.57, 0),
            new THREE.BoxGeometry(0.6, 0.7, 0.2).translate(xw, zw + 0.47, -0.75),
            new THREE.BoxGeometry(0.6, 0.7, 0.2).translate(xw, zw + 0.47, 0.75),
          ],
        ],
        [
          this.pipe,
          [
            across(new THREE.CylinderGeometry(0.12, 0.12, 2.9, 8)).translate(xw, zw + 0.82, 0),
            across(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 12)).translate(
              xw,
              zw + 0.82,
              -gypsyY,
            ),
            across(new THREE.CylinderGeometry(0.45, 0.45, 0.3, 12)).translate(
              xw,
              zw + 0.82,
              gypsyY,
            ),
            across(new THREE.CylinderGeometry(0.55, 0.55, 0.08, 12)).translate(xw, zw + 0.82, -1.4),
            across(new THREE.CylinderGeometry(0.55, 0.55, 0.08, 12)).translate(xw, zw + 0.82, 1.4),
          ],
        ],
      ],
      'windlass',
    );

    const shank = ANCHOR_SHANK * this.def.length;
    const xd = fc.to - 0.4;
    const zd = deckZ(fc.edge, xd);
    const yd = Math.max(gypsyY + 0.4, edgeY(fc.edge, xd) - 0.9);
    const xs = xd + 0.3;
    const zs = zd - 1.6;
    const hull = this.def.renderHull;
    const hb = (x: number, z: number) => hullHalfBreadth(hull, x, z);
    const hx = (hb(xs + 0.5, zs) - hb(xs - 0.5, zs)) / 1.0;
    const hz = (hb(xs, zs + 0.5) - hb(xs, zs - 0.5)) / 1.0;
    for (const side of [-1, 1]) {
      // Three.js z of this side (starboard +z); the shell's tangents and outward normal there.
      const t = new THREE.Vector3(1, 0, side * hx).normalize();
      const n = new THREE.Vector3()
        .crossVectors(new THREE.Vector3(1, 0, side * hx), new THREE.Vector3(0, 1, side * hz))
        .multiplyScalar(side)
        .normalize();
      if (side < 0) t.negate();
      const u = new THREE.Vector3().crossVectors(n, t);
      const at = new THREE.Vector3(xs, zs, side * hb(xs, zs));
      const frame = new THREE.Matrix4().makeBasis(t, u, n).setPosition(at);
      const local = (g: THREE.BufferGeometry) => g.applyMatrix4(frame);
      const deck = new THREE.Vector3(xd, zd + 0.25, side * yd);
      this.fitting(
        this.pipe,
        [
          new THREE.CylinderGeometry(0.38, 0.44, 0.25, 12).translate(deck.x, zd + 0.125, deck.z),
          local(new THREE.TorusGeometry(0.32, 0.07, 6, 14)),
          local(
            new THREE.BoxGeometry(1.35, shank + 0.45, 0.06).translate(0, 0.15 - shank / 2, 0.03),
          ),
        ],
        'hawse',
        null,
      );
      const anchor = local(anchorGeometry(shank));
      anchor.computeBoundingBox();
      this.pieces.push({ role: 'anchor', box: null, bounds: anchor.boundingBox!.clone() });
      this.anchors.push(new THREE.Mesh(anchor, this.anchorSteel));
      if (side > 0)
        this.anchorGear = { gypsy: new THREE.Vector3(), hawseDeck: deck, hawseSide: at };
    }
    this.anchors.sort((a, b) => a.geometry.boundingBox!.min.z - b.geometry.boundingBox!.min.z);

    // The starboard chain: links in turn flat and on edge, from the top of the gypsy to the pipe.
    const gypsy = new THREE.Vector3(xw, zw + 0.82 + 0.45, gypsyY);
    this.anchorGear!.gypsy = gypsy;
    const end = this.anchorGear!.hawseDeck;
    const d = end.clone().sub(gypsy);
    const span = d.length();
    d.normalize();
    const flat = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0)).normalize();
    const edge = new THREE.Vector3().crossVectors(flat, d);
    const pitch = 0.27;
    const count = Math.max(2, Math.round((span - 0.34) / pitch) + 1);
    const links: THREE.BufferGeometry[] = [];
    for (let i = 0; i < count; i++) {
      const c = gypsy.clone().addScaledVector(d, 0.17 + ((span - 0.34) * i) / (count - 1));
      const w = i % 2 ? edge : flat;
      const m = new THREE.Matrix4().makeBasis(d, w, new THREE.Vector3().crossVectors(d, w));
      links.push(new THREE.BoxGeometry(0.34, 0.16, 0.06).applyMatrix4(m.setPosition(c)));
    }
    this.fitting(this.pipe, links, 'chain', null);
  }

  /** One fitting drawn in several materials: one piece, its parts merged per material. */
  private fittingIn(
    groups: [THREE.Material, THREE.BufferGeometry[]][],
    role: DressPiece['role'],
  ): void {
    const bounds = new THREE.Box3();
    for (const [mat, parts] of groups) {
      this.fitting(mat, parts, role, null);
      bounds.union(this.pieces.pop()!.bounds);
    }
    this.pieces.push({ role, box: null, bounds });
  }
}

/**
 * A stockless anchor as stowed, in its own frame: x along the shell, y up it, z out of it, with
 * the top of the shank at the hawse lip (the origin) and the flukes folded up against the shell.
 */
function anchorGeometry(shank: number): THREE.BufferGeometry {
  const crown = 0.2 - shank;
  const fluke = 0.62 * shank;
  const tilt = 0.3;
  const parts = [
    new THREE.BoxGeometry(0.3, shank, 0.24).translate(0, 0.2 - shank / 2, 0.16),
    new THREE.BoxGeometry(1.0, 0.5, 0.36).translate(0, crown - 0.05, 0.2),
  ];
  for (const s of [-1, 1]) {
    parts.push(
      new THREE.BoxGeometry(0.42, fluke, 0.2)
        .rotateZ(-s * tilt)
        .translate(
          s * (0.32 + (fluke / 2) * Math.sin(tilt)),
          crown + 0.1 + (fluke / 2) * Math.cos(tilt),
          0.15,
        ),
    );
  }
  const geo = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  return geo;
}
