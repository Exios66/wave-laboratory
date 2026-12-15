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
import type { VesselDefinition, VisualBox } from '../../vessel/api';
import { setBoxFrame } from './boxDetail';
import { HULL_COLORS } from './boxMeshes';
import { DECK_HEIGHT, railGeometry, WALL_UV, WINDOW_TILES, worldUvs } from './detail';
import { bevelRadius } from './shipDetail';

/** Indices into `def.superstructure` of the boxes the dressing understands. */
export interface CargoRoles {
  accommodation: number;
  bridge: number;
  glass: number[];
  funnel: number;
  lifeboats: number[];
}

/** One piece of dressing, for tests: which role and box it stands for, and its extent. */
export interface DressPiece {
  role: 'accommodation' | 'bridge' | 'glass' | 'funnel';
  box: number;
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

const volume = (b: VisualBox) => b.size.x * b.size.y * b.size.z;
const top = (b: VisualBox) => b.center.z + b.size.z / 2;

/**
 * The roles of the cargo ship's boxes, or null for any other type (or if one is missing).
 * accommodation: the largest deckhouse; bridge: the deckhouse wider than it with the highest
 * top; funnel: the largest accent box at least 2 m on a side; lifeboats: deckhouse boxes at most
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
  return { accommodation, bridge, glass, funnel, lifeboats };
}

export class CargoDress {
  readonly group = new THREE.Group();
  /** Materials this dressing owns (not the vessel's shared ones). */
  readonly materials: THREE.MeshStandardMaterial[] = [];
  /** Boxes of `def.superstructure` the dressing draws in place of the plain box. */
  readonly replaced: ReadonlySet<number>;
  readonly pieces: DressPiece[] = [];
  /** Meshes (draw calls) and triangles in `group`. */
  draws = 0;
  triangles = 0;
  private anchorDown = false;
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly walkway = this.own({ color: 0x5b6f61, roughness: 0.85, metalness: 0.05 });
  private readonly rail = this.own({ color: 0xe2e6ea, roughness: 0.5, metalness: 0.3 });
  private readonly funnelMat = this.own({ vertexColors: true, roughness: 0.55, metalness: 0.2 });
  private readonly pipe = this.own({ color: 0x2d2c2b, roughness: 0.6, metalness: 0.5 });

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
    this.replaced = new Set([roles.accommodation, roles.bridge, ...roles.glass, roles.funnel]);
    this.buildAccommodation(roles);
    this.buildBridge(roles);
    this.buildFunnel(roles.funnel);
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
    this.group.name = 'cargo-dress';
  }

  /** The anchor is down: its stowed twin in the hawse pipe hides (drawn from piece 7 on). */
  setAnchorDown(down: boolean): void {
    this.anchorDown = down;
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
    box: number,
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
  }
}
