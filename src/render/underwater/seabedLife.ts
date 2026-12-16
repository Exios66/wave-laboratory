/**
 * Life on the seabed: starfish, sea urchins, sea cucumbers, anemones and crabs on the floor of
 * the shelves, island lagoons and the home reef. Placement is a deterministic hash grid snapped to
 * the floor, like the plants: each `LIFE_CELL` square holds a few creatures, more urchins and
 * anemones on a reef than on open sand, and none where there is no floor or it lies deeper than
 * the shelf. Every creature is a handful of flat-shaded, vertex-coloured triangles merged into one
 * geometry, drawn with one call. Motion is closed-form in time and runs in the vertex shader from
 * the `aAnim` attribute: anemone tentacles sway, and crabs scuttle a metre or two and stop.
 */
import * as THREE from 'three';
import { mulberry32 } from '../../core/rng';
import { floorDepthAt, REEF_LAGOON, type ReefSource, SHELF_MAX_DEPTH } from './seafloor';
import { SEABED_STEP } from './uwGeometry';

export type LifeKind = 'starfish' | 'urchin' | 'cucumber' | 'anemone' | 'crab';

export interface LifeSpec {
  kind: LifeKind;
  /** World coordinates [m]. */
  x: number;
  y: number;
  yaw: number;
  scale: number;
  /** 0–1, desynchronises the motion. */
  phase: number;
}

/** Side of a placement cell [m]. */
export const LIFE_CELL = 11;
/** Creatures are placed this close to the camera [m]: they are small, and the water hides more. */
export const LIFE_RANGE = 70;
/** Most creatures in the mesh at once. */
export const LIFE_CAP = 900;

/** Code of each kind in `aAnim.x` (its whole part). */
export const LIFE_CODE: Record<LifeKind, number> = {
  starfish: 0,
  urchin: 1,
  cucumber: 2,
  anemone: 3,
  crab: 4,
};

const LIFE_SALT = 0x5eab;

function cellSeed(ix: number, iy: number): number {
  let h = Math.imul((LIFE_SALT ^ ix) | 0, 0x9e3779b1);
  h ^= h >>> 16;
  h = Math.imul(h ^ (iy | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Whether world `(x, y)` is on a reef: the home reef's crest or an island's lagoon and fringe. */
function onReef(x: number, y: number, reefs: readonly ReefSource[]): boolean {
  for (const r of reefs) {
    const d = Math.hypot(x - r.x, y - r.y);
    const reach = r.kind === 'seamount' ? r.radius : r.radius * REEF_LAGOON * 1.15;
    if (d <= reach) return true;
  }
  return false;
}

/** The creatures in cell `(ix, iy)`, for a still-water depth and the reefs around. */
export function seabedLifeInCell(
  ix: number,
  iy: number,
  envDepth: number,
  reefs: readonly ReefSource[],
): LifeSpec[] {
  const out: LifeSpec[] = [];
  const cx = (ix + 0.5) * LIFE_CELL;
  const cy = (iy + 0.5) * LIFE_CELL;
  const centre = floorDepthAt(cx, cy, envDepth, reefs);
  // Nothing in blue water, nor anywhere near the edge of the shelf.
  if (centre === null || centre > SHELF_MAX_DEPTH + 10) return out;
  const rnd = mulberry32(cellSeed(ix, iy));
  const reef = onReef(cx, cy, reefs);
  // How many of each, drawn in a fixed order so the counts never shift the positions.
  const counts: [LifeKind, number][] = reef
    ? [
        ['urchin', Math.floor(rnd() * 4) + (rnd() < 0.5 ? 1 : 0)],
        ['anemone', Math.floor(rnd() * 3) + (rnd() < 0.5 ? 1 : 0)],
        ['starfish', rnd() < 0.6 ? 1 + Math.floor(rnd() * 2) : 0],
        ['cucumber', rnd() < 0.35 ? 1 : 0],
        ['crab', rnd() < 0.45 ? 1 + (rnd() < 0.3 ? 1 : 0) : 0],
      ]
    : [
        ['urchin', rnd() < 0.25 ? 1 : 0],
        ['anemone', rnd() < 0.12 ? 1 : 0],
        ['starfish', rnd() < 0.5 ? 1 + Math.floor(rnd() * 2) : 0],
        ['cucumber', rnd() < 0.5 ? 1 + (rnd() < 0.3 ? 1 : 0) : 0],
        ['crab', rnd() < 0.35 ? 1 : 0],
      ];
  for (const [kind, n] of counts) {
    for (let k = 0; k < n; k++) {
      const x = (ix + rnd()) * LIFE_CELL;
      const y = (iy + rnd()) * LIFE_CELL;
      const yaw = rnd() * Math.PI * 2;
      // Twice life size, like the plants, so they read from the Underwater camera 7-40 m off.
      const scale = 1.9 + 0.7 * rnd();
      const phase = rnd();
      const d = floorDepthAt(x, y, envDepth, reefs);
      if (d === null || d > SHELF_MAX_DEPTH) continue;
      out.push({ kind, x, y, yaw, scale, phase });
    }
  }
  return out;
}

/** Every creature within `radius` [m] of world `(x, y)`, nearest first, at most `LIFE_CAP`. */
export function seabedLifeNear(
  x: number,
  y: number,
  radius: number,
  envDepth: number,
  reefs: readonly ReefSource[],
): LifeSpec[] {
  const ix0 = Math.floor((x - radius) / LIFE_CELL);
  const ix1 = Math.floor((x + radius) / LIFE_CELL);
  const iy0 = Math.floor((y - radius) / LIFE_CELL);
  const iy1 = Math.floor((y + radius) / LIFE_CELL);
  const found: { spec: LifeSpec; d: number }[] = [];
  for (let iy = iy0; iy <= iy1; iy++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      for (const spec of seabedLifeInCell(ix, iy, envDepth, reefs)) {
        const d = Math.hypot(spec.x - x, spec.y - y);
        if (d <= radius) found.push({ spec, d });
      }
    }
  }
  found.sort((a, b) => a.d - b.d);
  return found.slice(0, LIFE_CAP).map((f) => f.spec);
}

// ---------------------------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------------------------

/** A crab's cycle [s]: it rests most of it, then scuttles to its next spot. */
const CRAB_CYCLE = 10;
/** Share of the cycle spent moving. */
const CRAB_MOVE = 0.35;
/** Its spots lie within this distance of home [m]. */
const CRAB_REACH = 1.5;

function crabHash(k: number, phase: number): number {
  const s = Math.sin(k * 12.9898 + phase * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function crabSpot(k: number, phase: number): [number, number] {
  const r = CRAB_REACH * Math.sqrt(crabHash(k, phase));
  const a = 2 * Math.PI * crabHash(k + 0.37, phase + 0.11);
  return [r * Math.cos(a), r * Math.sin(a)];
}

/**
 * A crab's offset from home [m, Three x and z] at wall time `t`: still at one spot, then a quick
 * scuttle to the next, every {@link CRAB_CYCLE} seconds. Mirrored by `CRAB_GLSL`.
 */
export function crabOffset(phase: number, t: number): [number, number] {
  const s = t / CRAB_CYCLE + phase * 7;
  const k = Math.floor(s);
  const f = s - k;
  const e = Math.min(1, Math.max(0, (f - (1 - CRAB_MOVE)) / CRAB_MOVE));
  const m = e * e * (3 - 2 * e);
  const a = crabSpot(k, phase);
  const b = crabSpot(k + 1, phase);
  return [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m];
}

/**
 * Width of an anemone tentacle at its root as drawn [m]: 4 cm, at the creatures' twice life size.
 * The shader fades tentacles by it ({@link tentacleFade}).
 */
export const TENTACLE_WIDTH = 0.08;

/**
 * How much of a tentacle is drawn (1 whole, 0 gone; the shader dithers between) at `dist` [m]
 * from the camera, with `pxPerMetre` the screen pixels a metre spans 1 m away: whole while its
 * root is a pixel or more across, gone at half a pixel, so thin tentacles never shimmer. The same
 * as the shader's `tentacleFade`.
 */
export function tentacleFade(dist: number, pxPerMetre: number): number {
  if (!Number.isFinite(dist) || !Number.isFinite(pxPerMetre) || dist <= 0) return 1;
  const t = Math.min(1, Math.max(0, ((TENTACLE_WIDTH * pxPerMetre) / dist - 0.5) / 0.5));
  return t * t * (3 - 2 * t);
}

/** The vertex-shader motion, the same as {@link crabOffset} and the anemones' sway. */
export const LIFE_GLSL = /* glsl */ `
float lifeHash(float k, float ph) {
  return fract(sin(k * 12.9898 + ph * 78.233) * 43758.5453);
}
vec2 lifeSpot(float k, float ph) {
  float r = ${CRAB_REACH.toFixed(2)} * sqrt(lifeHash(k, ph));
  float a = 6.2831853 * lifeHash(k + 0.37, ph + 0.11);
  return vec2(r * cos(a), r * sin(a));
}
vec2 crabOffset(float ph, float t) {
  float s = t / ${CRAB_CYCLE.toFixed(1)} + ph * 7.0;
  float k = floor(s);
  float m = smoothstep(${(1 - CRAB_MOVE).toFixed(2)}, 1.0, s - k);
  return mix(lifeSpot(k, ph), lifeSpot(k + 1.0, ph), m);
}
float tentacleFade(float dist, float pxPerMetre) {
  return smoothstep(0.5, 1.0, ${TENTACLE_WIDTH.toFixed(2)} * pxPerMetre / max(dist, 1.0e-3));
}
vec3 lifeMotion(vec4 anim, float t) {
  float kind = floor(anim.x + 0.001);
  float w = anim.x - kind;
  if (kind > 3.5) {
    vec2 o = crabOffset(anim.y, t);
    return vec3(o.x, 0.0, o.y);
  }
  if (kind > 2.5) {
    float p = anim.y * 6.2831853;
    return vec3(sin(t * 1.2 + p), 0.0, cos(t * 0.9 + p * 1.3)) * (0.07 * w);
  }
  return vec3(0.0);
}
`;

// ---------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------

type V3 = [number, number, number];

/** Collects flat-shaded triangles for one creature in its own frame (x forward, y up). */
class Shape {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  /** Sway weight per vertex (anemone tentacles). */
  readonly sway: number[] = [];
  tri(a: V3, b: V3, c: V3, rgb: V3, sway: [number, number, number] = [0, 0, 0]): void {
    this.pos.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) this.col.push(...rgb);
    this.sway.push(...sway);
  }
}

function shade(rgb: V3, k: number): V3 {
  return [rgb[0] * k, rgb[1] * k, rgb[2] * k];
}

const STAR_COLOURS: V3[] = [
  [0.85, 0.32, 0.12],
  [0.75, 0.15, 0.18],
  [0.55, 0.22, 0.5],
  [0.9, 0.62, 0.25],
];

function starfish(s: Shape, rnd: () => number): void {
  const rgb = STAR_COLOURS[Math.floor(rnd() * STAR_COLOURS.length)]!;
  const R = 0.3;
  const r0 = 0.08;
  const h = 0.05;
  const c: V3 = [0, h, 0];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const curl = (rnd() - 0.5) * 0.3;
    const tip: V3 = [Math.cos(a + curl) * R, 0.015, Math.sin(a + curl) * R];
    const l: V3 = [Math.cos(a - 0.6) * r0, 0.025, Math.sin(a - 0.6) * r0];
    const rr: V3 = [Math.cos(a + 0.6) * r0, 0.025, Math.sin(a + 0.6) * r0];
    s.tri(c, tip, l, shade(rgb, 0.9));
    s.tri(c, rr, tip, rgb);
  }
}

/** The urchin's body: a 0.12 m icosahedron's triangles, built once (x, y, z per vertex). */
const URCHIN_BODY: Float32Array = (() => {
  const ico = new THREE.IcosahedronGeometry(0.12, 0).toNonIndexed();
  const out = Float32Array.from(ico.getAttribute('position').array as ArrayLike<number>);
  ico.dispose();
  return out;
})();

function urchin(s: Shape, rnd: () => number): void {
  const dark = rnd() < 0.7;
  const body: V3 = dark ? [0.12, 0.05, 0.14] : [0.45, 0.12, 0.35];
  const spine: V3 = dark ? [0.08, 0.04, 0.1] : [0.55, 0.2, 0.45];
  const p = URCHIN_BODY;
  const v = (i: number): V3 => [p[i * 3]!, Math.max(0, p[i * 3 + 1]!) * 0.8 + 0.05, p[i * 3 + 2]!];
  for (let i = 0; i < p.length / 3; i += 3) s.tri(v(i), v(i + 1), v(i + 2), body);
  // Spines: thin three-sided spikes radiating from the upper body, the first four splayed low
  // around the rim so every urchin keeps its spiky width.
  for (let k = 0; k < 16; k++) {
    const az = k < 4 ? (k + rnd() * 0.3) * (Math.PI / 2) : rnd() * Math.PI * 2;
    const el = k < 4 ? 0.15 + rnd() * 0.2 : 0.15 + rnd() * 1.25;
    const dir: V3 = [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)];
    const base: V3 = [dir[0] * 0.08, dir[1] * 0.06 + 0.05, dir[2] * 0.08];
    const len = 0.22 + 0.1 * rnd();
    const tip: V3 = [base[0] + dir[0] * len, base[1] + dir[1] * len, base[2] + dir[2] * len];
    const side: V3 = [-dir[2] * 0.012, 0, dir[0] * 0.012];
    const a: V3 = [base[0] + side[0], base[1] + 0.012, base[2] + side[2]];
    const b: V3 = [base[0] - side[0], base[1] - 0.008, base[2] - side[2]];
    s.tri(a, b, tip, spine);
    s.tri(b, a, tip, shade(spine, 0.8));
  }
}

function cucumber(s: Shape, rnd: () => number): void {
  const rgb: V3 = rnd() < 0.5 ? [0.35, 0.24, 0.12] : [0.22, 0.2, 0.12];
  const L = 0.55;
  const sides = 6;
  const rings = 5;
  const ring = (j: number): V3[] => {
    const u = j / (rings - 1);
    const x = (u - 0.5) * L;
    const rad = 0.075 * Math.sqrt(Math.max(0.05, 1 - (2 * u - 1) ** 2)) + 0.012;
    const out: V3[] = [];
    for (let i = 0; i < sides; i++) {
      // Only the upper half and the flanks: it lies on its belly.
      const a = (i / (sides - 1)) * Math.PI;
      out.push([x, Math.sin(a) * rad * 0.9 + 0.005, Math.cos(a) * rad]);
    }
    return out;
  };
  for (let j = 0; j < rings - 1; j++) {
    const a = ring(j);
    const b = ring(j + 1);
    for (let i = 0; i < sides - 1; i++) {
      const spot = rnd() < 0.2 ? 1.4 : 1;
      s.tri(a[i]!, b[i]!, b[i + 1]!, shade(rgb, spot));
      s.tri(a[i]!, b[i + 1]!, a[i + 1]!, shade(rgb, 0.9 * spot));
    }
  }
}

const ANEMONE_COLOURS: [V3, V3][] = [
  [
    [0.7, 0.3, 0.2],
    [0.95, 0.55, 0.4],
  ],
  [
    [0.35, 0.5, 0.3],
    [0.6, 0.85, 0.45],
  ],
  [
    [0.6, 0.25, 0.45],
    [0.95, 0.6, 0.85],
  ],
  [
    [0.75, 0.65, 0.5],
    [0.98, 0.92, 0.8],
  ],
];

function anemone(s: Shape, rnd: () => number): void {
  const [stem, tent] = ANEMONE_COLOURS[Math.floor(rnd() * ANEMONE_COLOURS.length)]!;
  const H = 0.28;
  const r = 0.09;
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const b0: V3 = [Math.cos(a0) * r * 1.2, 0, Math.sin(a0) * r * 1.2];
    const b1: V3 = [Math.cos(a1) * r * 1.2, 0, Math.sin(a1) * r * 1.2];
    const t0: V3 = [Math.cos(a0) * r, H, Math.sin(a0) * r];
    const t1: V3 = [Math.cos(a1) * r, H, Math.sin(a1) * r];
    s.tri(b0, t0, t1, stem);
    s.tri(b0, t1, b1, shade(stem, 0.85));
    // The oral disc.
    s.tri([0, H, 0], t1, t0, shade(tent, 0.7));
  }
  // A ring of tentacles curling up and out; their tips sway with the swell.
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2 + rnd() * 0.2;
    const len = 0.24 + 0.1 * rnd();
    const root: V3 = [Math.cos(a) * r * 0.9, H, Math.sin(a) * r * 0.9];
    const tip: V3 = [Math.cos(a) * (r + len * 0.75), H + len * 0.7, Math.sin(a) * (r + len * 0.75)];
    const w: V3 = [-Math.sin(a) * 0.02, 0, Math.cos(a) * 0.02];
    const l: V3 = [root[0] + w[0], root[1], root[2] + w[2]];
    const rr: V3 = [root[0] - w[0], root[1], root[2] - w[2]];
    s.tri(l, rr, tip, tent, [0.1, 0.1, 0.95]);
    s.tri(rr, l, tip, shade(tent, 0.8), [0.1, 0.1, 0.95]);
  }
}

function crab(s: Shape, rnd: () => number): void {
  const rgb: V3 = rnd() < 0.6 ? [0.7, 0.25, 0.12] : [0.55, 0.42, 0.3];
  const bw = 0.13;
  const bl = 0.1;
  const h = 0.07;
  const top: V3 = [0, h, 0];
  const rim: V3[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rim.push([Math.cos(a) * bl, 0.035, Math.sin(a) * bw]);
  }
  for (let i = 0; i < 8; i++)
    s.tri(top, rim[(i + 1) % 8]!, rim[i]!, shade(rgb, 0.9 + 0.1 * (i % 2)));
  const leg = shade(rgb, 0.75);
  // Four legs a side, and two claws forward.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const x = -0.05 + k * 0.035;
      const hip: V3 = [x, 0.04, side * bw * 0.8];
      const knee: V3 = [x - 0.02, 0.07, side * (bw + 0.08)];
      const foot: V3 = [x - 0.03, 0.0, side * (bw + 0.13)];
      s.tri(hip, [hip[0] + 0.015, hip[1], hip[2]], knee, leg);
      s.tri(knee, [knee[0] + 0.012, knee[1], knee[2]], foot, leg);
    }
    const base: V3 = [bl * 0.8, 0.04, side * bw * 0.5];
    const claw: V3 = [bl + 0.1, 0.05, side * (bw * 0.5 + 0.03)];
    s.tri(base, [base[0], base[1] + 0.03, base[2]], claw, rgb);
    s.tri(
      claw,
      [claw[0] - 0.04, claw[1] + 0.03, claw[2]],
      [claw[0] - 0.04, claw[1] - 0.02, claw[2]],
      rgb,
    );
  }
}

const BUILDERS: Record<LifeKind, (s: Shape, rnd: () => number) => void> = {
  starfish,
  urchin,
  cucumber,
  anemone,
  crab,
};

/**
 * Depth of the drawn seabed [m] under world `(x, y)`. The seabed is a grid of `SEABED_STEP`
 * squares on world multiples of the step, whose diagonals alternate with the camera's snap, so
 * between vertices it is not the floor function. Take the shallower of the two triangulations, so
 * a creature is never buried whichever way the grid is cut.
 */
export function drawnFloorDepth(
  x: number,
  y: number,
  depthAt: (x: number, y: number) => number,
): number {
  const z = -y;
  const x0 = Math.floor(x / SEABED_STEP) * SEABED_STEP;
  const z0 = Math.floor(z / SEABED_STEP) * SEABED_STEP;
  const fx = (x - x0) / SEABED_STEP;
  const fz = (z - z0) / SEABED_STEP;
  const a = depthAt(x0, -z0);
  const b = depthAt(x0 + SEABED_STEP, -z0);
  const c = depthAt(x0, -(z0 + SEABED_STEP));
  const d = depthAt(x0 + SEABED_STEP, -(z0 + SEABED_STEP));
  // Cut along b–c, and cut along a–d.
  const bc =
    fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  const ad = fz >= fx ? a + (d - c) * fx + (c - a) * fz : a + (b - a) * fx + (d - b) * fz;
  return Math.min(bc, ad);
}

/** One piece's triangles in its own frame, with a flat normal per vertex, ready to place. */
interface BuiltShape {
  readonly pos: Float32Array;
  readonly col: Float32Array;
  readonly sway: Float32Array;
  readonly nrm: Float32Array;
}

function buildShape(kind: LifeKind, phase: number): BuiltShape {
  const shape = new Shape();
  BUILDERS[kind](shape, mulberry32(((phase * 0xffffffff) >>> 0) ^ LIFE_CODE[kind]));
  const pos = Float32Array.from(shape.pos);
  const nrm = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 9) {
    // The face normal, as computeVertexNormals gives a non-indexed mesh: (c - b) x (a - b).
    const ex = pos[i + 6]! - pos[i + 3]!;
    const ey = pos[i + 7]! - pos[i + 4]!;
    const ez = pos[i + 8]! - pos[i + 5]!;
    const fx = pos[i]! - pos[i + 3]!;
    const fy = pos[i + 1]! - pos[i + 4]!;
    const fz = pos[i + 2]! - pos[i + 5]!;
    let nx = ey * fz - ez * fy;
    let ny = ez * fx - ex * fz;
    let nz = ex * fy - ey * fx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (let k = 0; k < 9; k += 3) {
      nrm[i + k] = nx;
      nrm[i + k + 1] = ny;
      nrm[i + k + 2] = nz;
    }
  }
  return { pos, col: Float32Array.from(shape.col), sway: Float32Array.from(shape.sway), nrm };
}

/**
 * Built pieces by kind and phase (each piece is a pure function of the two), kept across
 * rebuilds: a rebuild 10 m on shares most of its pieces with the last one. Least recently used
 * pieces go first once `max` are held.
 */
export class LifeShapeCache {
  /** Pieces built so far (cache misses). */
  builds = 0;
  private readonly map = new Map<string, BuiltShape>();
  private readonly max: number;
  /** `max` pieces at most; it always keeps the one just built (a capacity under 1 counts as 1). */
  constructor(max = 4096) {
    this.max = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : 1;
  }

  get size(): number {
    return this.map.size;
  }

  get(kind: LifeKind, phase: number): BuiltShape {
    const key = `${kind}:${phase}`;
    let shape = this.map.get(key);
    if (shape) {
      this.map.delete(key);
    } else {
      shape = buildShape(kind, phase);
      this.builds++;
      while (this.map.size >= this.max) this.map.delete(this.map.keys().next().value!);
    }
    this.map.set(key, shape);
    return shape;
  }
}

const SHARED_SHAPES = new LifeShapeCache();

/**
 * Merge every creature into one geometry in world space (Three axes), each standing on the drawn
 * seabed over the floor `depthAt(x, y)` [m, positive down] (see {@link drawnFloorDepth}). Attributes: position, normal (flat), color and `aAnim` =
 * (kind code + sway weight, phase, anchor x, anchor z).
 */
export function buildLifeGeometry(
  specs: readonly LifeSpec[],
  depthAt: (x: number, y: number) => number,
  cache: LifeShapeCache = SHARED_SHAPES,
): THREE.BufferGeometry {
  const shapes = specs.map((spec) => cache.get(spec.kind, spec.phase));
  let count = 0;
  for (const shape of shapes) count += shape.pos.length / 3;
  const pos = new Float32Array(count * 3);
  const nrm = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const anim = new Float32Array(count * 4);
  let v = 0;
  specs.forEach((spec, n) => {
    const shape = shapes[n]!;
    const ax = spec.x;
    const az = -spec.y;
    const ay = -drawnFloorDepth(spec.x, spec.y, depthAt) - 0.01;
    const c = Math.cos(spec.yaw);
    const sn = Math.sin(spec.yaw);
    const k = spec.scale;
    const code = LIFE_CODE[spec.kind];
    col.set(shape.col, v * 3);
    const m = shape.pos.length / 3;
    for (let j = 0; j < m; j++, v++) {
      const x = shape.pos[j * 3]! * k;
      const y = shape.pos[j * 3 + 1]! * k;
      const z = shape.pos[j * 3 + 2]! * k;
      pos[v * 3] = ax + x * c - z * sn;
      pos[v * 3 + 1] = ay + y;
      pos[v * 3 + 2] = az + x * sn + z * c;
      // A turn about the vertical and a uniform scale keep the face normal's direction.
      const nx = shape.nrm[j * 3]!;
      const nz = shape.nrm[j * 3 + 2]!;
      nrm[v * 3] = nx * c - nz * sn;
      nrm[v * 3 + 1] = shape.nrm[j * 3 + 1]!;
      nrm[v * 3 + 2] = nx * sn + nz * c;
      anim[v * 4] = code + 0.9 * shape.sway[j]!;
      anim[v * 4 + 1] = spec.phase;
      anim[v * 4 + 2] = ax;
      anim[v * 4 + 3] = az;
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aAnim', new THREE.BufferAttribute(anim, 4));
  return geo;
}
