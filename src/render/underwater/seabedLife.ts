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

export type LifeKind =
  | 'starfish'
  | 'urchin'
  | 'cucumber'
  | 'anemone'
  | 'crab'
  // The reef itself (High and Ultra, like all seabed life): sea fans, tube sponges, brain and
  // table corals, soft corals, and the rock they grow on.
  | 'fan'
  | 'tube'
  | 'brain'
  | 'table'
  | 'softcoral'
  | 'outcrop'
  | 'arch';

/** The reef's own kinds, placed from a second random stream so the creatures never move. */
export const REEF_KINDS: readonly LifeKind[] = [
  'fan',
  'tube',
  'brain',
  'table',
  'softcoral',
  'outcrop',
  'arch',
];

/** Table coral grows only where the floor is shallower than this [m]. */
export const TABLE_MAX_DEPTH = 25;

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
/** Most creatures and reef pieces in the mesh at once. */
export const LIFE_CAP = 1300;
/** Most vertices in the merged mesh; the farthest pieces are left out past it. */
export const LIFE_VERTEX_BUDGET = 260_000;

/** Code of each kind in `aAnim.x` (its whole part). */
export const LIFE_CODE: Record<LifeKind, number> = {
  starfish: 0,
  urchin: 1,
  cucumber: 2,
  anemone: 3,
  crab: 4,
  fan: 5,
  tube: 6,
  brain: 7,
  table: 8,
  softcoral: 9,
  outcrop: 10,
  arch: 11,
};

const LIFE_SALT = 0x5eab;
/** Salt of the reef's random stream (`cellSeed ^ REEF_SALT`). */
const REEF_SALT = 0x2eef;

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
    const reach =
      r.kind === 'seamount' || r.kind === 'ring' ? r.radius : r.radius * REEF_LAGOON * 1.15;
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
  // The reef: its own stream, drawn in a fixed order, so the creatures above never move.
  const rr = mulberry32(cellSeed(ix, iy) ^ REEF_SALT);
  const reefCounts: [LifeKind, number][] = reef
    ? [
        ['fan', Math.floor(rr() * 3)],
        ['tube', Math.floor(rr() * 3)],
        ['brain', rr() < 0.5 ? 1 : 0],
        ['table', rr() < 0.5 ? 1 : 0],
        ['softcoral', Math.floor(rr() * 3)],
        ['outcrop', rr() < 0.3 ? 1 : 0],
        ['arch', rr() < 0.04 ? 1 : 0],
      ]
    : [['outcrop', rr() < 0.05 ? 1 : 0]];
  for (const [kind, n] of reefCounts) {
    for (let k = 0; k < n; k++) {
      const x = (ix + rr()) * LIFE_CELL;
      const y = (iy + rr()) * LIFE_CELL;
      const yaw = rr() * Math.PI * 2;
      // Corals at twice life size like the creatures; rock is built to its true size.
      const grow = 1.9 + 0.7 * rr();
      const scale = kind === 'outcrop' || kind === 'arch' ? 1 : grow;
      const phase = rr();
      const d = floorDepthAt(x, y, envDepth, reefs);
      if (d === null || d > SHELF_MAX_DEPTH) continue;
      if (kind === 'table' && d >= TABLE_MAX_DEPTH) continue;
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
/** How far a scuttling crab may stray above or below a sloping floor [m]. */
export const CRAB_HOVER = 0.03;
/** Directions and distances (shares of {@link CRAB_REACH}) at which the floor around a crab is read. */
const CRAB_PROBE_DIRS = 16;
const CRAB_PROBE_RADII = [0.05, 0.2, 0.4, 0.6, 0.8, 1];

/**
 * The steepest rise or fall (rise over run) from a crab's home to the floor as drawn anywhere it
 * might scuttle: read along each direction out to its full reach, so a facet edge it would cross
 * counts, not only the slope of the facet it stands on.
 */
export function crabFloorSlope(
  x: number,
  y: number,
  depthAt: (x: number, y: number) => number,
): number {
  const home = drawnFloorDepth(x, y, depthAt);
  let steepest = 0;
  for (let i = 0; i < CRAB_PROBE_DIRS; i++) {
    const a = (2 * Math.PI * i) / CRAB_PROBE_DIRS;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    for (const k of CRAB_PROBE_RADII) {
      const r = k * CRAB_REACH;
      const rise = Math.abs(drawnFloorDepth(x + dx * r, y + dy * r, depthAt) - home) / r;
      if (!(rise <= steepest)) steepest = rise;
    }
  }
  return steepest;
}

/**
 * The share of {@link CRAB_REACH} a crab scuttles on a floor of this slope (rise over run): all
 * of it on the flat, less on a slope, so it never strays more than {@link CRAB_HOVER} off it.
 */
export function crabReach(slope: number): number {
  if (!Number.isFinite(slope)) return 0;
  const s = Math.abs(slope);
  return s * CRAB_REACH <= CRAB_HOVER ? 1 : CRAB_HOVER / (s * CRAB_REACH);
}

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

/** Pieces finish fading this far inside the reach [m], so a camera that has drifted up to the
 * rebuild step (10 m) toward the edge never sees a piece pop in or out. */
export const LIFE_FADE_INSET = 10;
/** Length of the fade [m]. */
export const LIFE_FADE_SPAN = 15;
/** Fan lattices (centimetre strips) fade over this range [m], before they shrink below a pixel. */
export const FAN_FADE: readonly [number, number] = [25, 40];

function step01(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * How much of a piece is drawn (1 whole, 0 gone; the shader dithers between), from its anchor's
 * distance `dist` [m] to the camera and the reach `far` [m] of the pieces kept. The same as the
 * shader's `lifeFade`.
 */
export function lifeFade(dist: number, far: number, code: number): number {
  if (!Number.isFinite(dist) || !Number.isFinite(far)) return 1;
  const end = far - LIFE_FADE_INSET;
  let f = 1 - step01(end - LIFE_FADE_SPAN, end, dist);
  if (code === LIFE_CODE.fan) f = Math.min(f, 1 - step01(FAN_FADE[0], FAN_FADE[1], dist));
  return f;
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
float lifeFade(float dist, float far, float code) {
  float end = far - ${LIFE_FADE_INSET.toFixed(1)};
  float f = 1.0 - smoothstep(end - ${LIFE_FADE_SPAN.toFixed(1)}, end, dist);
  if (abs(code - ${LIFE_CODE.fan.toFixed(1)}) < 0.5) {
    f = min(f, 1.0 - smoothstep(${FAN_FADE[0].toFixed(1)}, ${FAN_FADE[1].toFixed(1)}, dist));
  }
  return f;
}
float tentacleFade(float dist, float pxPerMetre) {
  return smoothstep(0.5, 1.0, ${TENTACLE_WIDTH.toFixed(2)} * pxPerMetre / max(dist, 1.0e-3));
}
vec3 lifeMotion(vec4 anim, float t) {
  float kind = floor(anim.x + 0.001);
  float w = anim.x - kind;
  if (kind > 3.5 && kind < 4.5) {
    // A crab on a slope scuttles a shorter way (its reach in the sway weight's place).
    vec2 o = crabOffset(anim.y, t) * (w / 0.9);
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

/** Reef colours, warm against the blue: the water takes the reds first, so they need it. */
export const REEF_PALETTES: Record<'fan' | 'tube' | 'softcoral', V3[]> = {
  // Gorgonians: purple, crimson, orange and gold.
  fan: [
    [0.55, 0.15, 0.45],
    [0.75, 0.12, 0.14],
    [0.88, 0.42, 0.1],
    [0.86, 0.7, 0.2],
  ],
  // Tube and vase sponges: orange, magenta, yellow and rust.
  tube: [
    [0.88, 0.45, 0.15],
    [0.62, 0.2, 0.5],
    [0.82, 0.72, 0.25],
    [0.62, 0.25, 0.15],
  ],
  // Soft corals: pink, orange, red and lemon.
  softcoral: [
    [0.92, 0.45, 0.6],
    [0.92, 0.5, 0.2],
    [0.82, 0.2, 0.26],
    [0.9, 0.82, 0.32],
  ],
};

const pick = <T>(list: readonly T[], rnd: () => number): T =>
  list[Math.floor(rnd() * list.length) % list.length]!;

/** A strip of width `w` [m] from `a` to `b` in the y–z plane (a fan's branch), both faces. */
function strip(s: Shape, a: V3, b: V3, w: number, rgb: V3, swayA: number, swayB: number): void {
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dy, dz) || 1;
  const ny = (-dz / len) * (w / 2);
  const nz = (dy / len) * (w / 2);
  const a0: V3 = [a[0], a[1] + ny, a[2] + nz];
  const a1: V3 = [a[0], a[1] - ny, a[2] - nz];
  const b0: V3 = [b[0], b[1] + ny, b[2] + nz];
  const b1: V3 = [b[0], b[1] - ny, b[2] - nz];
  s.tri(a0, a1, b0, rgb, [swayA, swayA, swayB]);
  s.tri(a1, b1, b0, shade(rgb, 0.85), [swayA, swayB, swayB]);
}

/** A gorgonian sea fan: a flat lattice of branches across the current, swaying at its rim. */
function fan(s: Shape, rnd: () => number): void {
  const rgb = pick(REEF_PALETTES.fan, rnd);
  const W = 0.6 + 0.4 * rnd();
  const H = W * (0.85 + 0.25 * rnd());
  const n = 7;
  const segs = 3;
  // Each branch fans out from the holdfast; a little bow along x keeps the fan thin but alive.
  const point = (i: number, j: number): V3 => {
    const a = ((i / (n - 1)) * 0.8 - 0.4) * Math.PI;
    const r = (j / segs) * 0.5;
    const z = Math.sin(a) * r * W;
    const y = 0.04 + Math.cos(a) * r * 2 * H * 0.95;
    return [0.02 * Math.sin(z * 6 + i), y, z];
  };
  const sway = (p: V3) => 0.85 * Math.min(1, p[1] / H) ** 2;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < segs; j++) {
      const a = point(i, j);
      const b = point(i, j + 1);
      strip(s, a, b, 0.03 - 0.006 * j, shade(rgb, 0.9 + 0.1 * ((i + j) % 2)), sway(a), sway(b));
    }
  }
  // Two cross-rows of the lattice.
  for (const j of [2, 3]) {
    for (let i = 0; i < n - 1; i++) {
      const a = point(i, j);
      const b = point(i + 1, j);
      strip(s, a, b, 0.018, shade(rgb, 0.8), sway(a), sway(b));
    }
  }
}

/** A cluster of three to five tube sponges, their open mouths dark inside. */
function tube(s: Shape, rnd: () => number): void {
  const rgb = pick(REEF_PALETTES.tube, rnd);
  const inside = shade(rgb, 0.25);
  const count = 3 + Math.floor(rnd() * 3);
  for (let t = 0; t < count; t++) {
    // The first two stand apart, so the cluster always spans the same footprint.
    const a = t < 2 ? t * Math.PI : rnd() * Math.PI * 2;
    const off = t < 2 ? 0.22 : 0.08 + 0.12 * rnd();
    const cx = Math.cos(a) * off;
    const cz = Math.sin(a) * off;
    const r = 0.05 + 0.04 * rnd();
    const h = 0.4 + 0.4 * rnd();
    const lean: [number, number] = [(rnd() - 0.5) * 0.15, (rnd() - 0.5) * 0.15];
    const sides = 6;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const b0: V3 = [cx + Math.cos(a0) * r, 0, cz + Math.sin(a0) * r];
      const b1: V3 = [cx + Math.cos(a1) * r, 0, cz + Math.sin(a1) * r];
      const t0: V3 = [b0[0] + lean[0], h, b0[2] + lean[1]];
      const t1: V3 = [b1[0] + lean[0], h, b1[2] + lean[1]];
      s.tri(b0, t0, t1, shade(rgb, 0.85 + 0.15 * (i % 2)));
      s.tri(b0, t1, b1, shade(rgb, 0.8));
      // The dark mouth, a little below the lip.
      s.tri([cx + lean[0], h - 0.04, cz + lean[1]], t1, t0, inside);
    }
  }
}

/** A brain coral: a low dome whose faces alternate light and dark like its grooves. */
function brain(s: Shape, rnd: () => number): void {
  const base: V3 = rnd() < 0.5 ? [0.62, 0.55, 0.32] : [0.45, 0.5, 0.3];
  const R = 0.28 + 0.09 * rnd();
  const ico = new THREE.IcosahedronGeometry(R, 1).toNonIndexed();
  const p = ico.getAttribute('position');
  const v = (i: number): V3 => [p.getX(i), Math.max(0, p.getY(i)) * 0.7, p.getZ(i)];
  for (let i = 0; i < p.count; i += 3) {
    if (p.getY(i) < -0.05 && p.getY(i + 1) < -0.05 && p.getY(i + 2) < -0.05) continue;
    const groove = Math.sin((p.getX(i) + p.getZ(i + 1)) * 40) > 0 ? 1 : 0.72;
    s.tri(v(i), v(i + 1), v(i + 2), shade(base, groove));
  }
  ico.dispose();
}

/** A table coral: a broad, irregular plate on a short stalk. */
function table(s: Shape, rnd: () => number): void {
  const top: V3 = rnd() < 0.5 ? [0.66, 0.6, 0.42] : [0.52, 0.56, 0.38];
  const under = shade(top, 0.55);
  const R = 0.4 + 0.3 * rnd();
  const stalkH = 0.3 + 0.15 * rnd();
  const sides = 6;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const b0: V3 = [Math.cos(a0) * 0.09, 0, Math.sin(a0) * 0.09];
    const b1: V3 = [Math.cos(a1) * 0.09, 0, Math.sin(a1) * 0.09];
    const t0: V3 = [Math.cos(a0) * 0.05, stalkH, Math.sin(a0) * 0.05];
    const t1: V3 = [Math.cos(a1) * 0.05, stalkH, Math.sin(a1) * 0.05];
    s.tri(b0, t0, t1, under);
    s.tri(b0, t1, b1, under);
  }
  const n = 8;
  const rim: number[] = [];
  for (let i = 0; i < n; i++) rim.push(R * (0.8 + 0.2 * rnd()));
  const c: V3 = [0, stalkH + 0.03, 0];
  const cu: V3 = [0, stalkH - 0.02, 0];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const r0 = rim[i]!;
    const r1 = rim[(i + 1) % n]!;
    const p0: V3 = [Math.cos(a0) * r0, stalkH + 0.06, Math.sin(a0) * r0];
    const p1: V3 = [Math.cos(a1) * r1, stalkH + 0.06, Math.sin(a1) * r1];
    const q0: V3 = [p0[0], p0[1] - 0.04, p0[2]];
    const q1: V3 = [p1[0], p1[1] - 0.04, p1[2]];
    s.tri(c, p1, p0, shade(top, 0.92 + 0.08 * (i % 2)));
    s.tri(cu, q0, q1, under);
    s.tri(p0, p1, q1, shade(top, 0.75));
    s.tri(p0, q1, q0, shade(top, 0.7));
  }
}

/** A triangular-section limb from `a` to `b` (radius `r`), for soft-coral branches. */
function limb(s: Shape, a: V3, b: V3, r: number, rgb: V3, swayA: number, swayB: number): void {
  for (let i = 0; i < 3; i++) {
    const t0 = (i / 3) * Math.PI * 2;
    const t1 = ((i + 1) / 3) * Math.PI * 2;
    const a0: V3 = [a[0] + Math.cos(t0) * r, a[1], a[2] + Math.sin(t0) * r];
    const a1: V3 = [a[0] + Math.cos(t1) * r, a[1], a[2] + Math.sin(t1) * r];
    const b0: V3 = [b[0] + Math.cos(t0) * r * 0.6, b[1], b[2] + Math.sin(t0) * r * 0.6];
    const b1: V3 = [b[0] + Math.cos(t1) * r * 0.6, b[1], b[2] + Math.sin(t1) * r * 0.6];
    s.tri(a0, b0, b1, shade(rgb, 0.85 + 0.15 * (i % 2)), [swayA, swayB, swayB]);
    s.tri(a0, b1, a1, shade(rgb, 0.8), [swayA, swayB, swayA]);
  }
}

/** A soft coral: a fleshy trunk dividing into swaying branches. */
function softcoral(s: Shape, rnd: () => number): void {
  const rgb = pick(REEF_PALETTES.softcoral, rnd);
  const H = 0.4 + 0.3 * rnd();
  const fork: V3 = [0, H * 0.35, 0];
  limb(s, [0, 0, 0], fork, 0.07, shade(rgb, 0.8), 0, 0.15);
  const n = 5 + Math.floor(rnd() * 3);
  for (let k = 0; k < n; k++) {
    // The first two branches reach out to either side, so every colony keeps its spread.
    const a = k < 2 ? k * Math.PI + Math.PI / 2 : rnd() * Math.PI * 2;
    const out = k < 2 ? 0.3 : 0.12 + 0.18 * rnd();
    const mid: V3 = [Math.cos(a) * out * 0.5, H * (0.6 + 0.1 * rnd()), Math.sin(a) * out * 0.5];
    const tip: V3 = [Math.cos(a) * out, H * (0.85 + 0.15 * rnd()), Math.sin(a) * out];
    limb(s, fork, mid, 0.045, rgb, 0.15, 0.5);
    limb(s, mid, tip, 0.03, shade(rgb, 1.08), 0.5, 0.9);
  }
}

const ROCK: V3 = [0.42, 0.38, 0.33];
const ROCK_PATCHES: V3[] = [
  [0.62, 0.36, 0.42],
  [0.32, 0.4, 0.22],
  [0.5, 0.45, 0.36],
];

function rockColour(x: number, y: number, z: number): V3 {
  const h = Math.sin(x * 3.1 + y * 5.7 + z * 2.3) * 43758.5453;
  const f = h - Math.floor(h);
  return f < 0.3
    ? ROCK_PATCHES[Math.floor(f * 10) % ROCK_PATCHES.length]!
    : shade(ROCK, 0.8 + 0.4 * f);
}

/** A rock outcrop 2-5 m across, lumpy and sunk into the floor so it never floats on a slope. */
function outcrop(s: Shape, rnd: () => number): void {
  const R = 1 + 1.5 * rnd();
  const seed = rnd() * 10;
  const ico = new THREE.IcosahedronGeometry(1, 1).toNonIndexed();
  const p = ico.getAttribute('position');
  // A displacement that depends only on the unit direction, so shared corners stay shared.
  const v = (i: number): V3 => {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n =
      1 + 0.22 * Math.sin(x * 4.1 + seed) * Math.cos(z * 3.7 - seed) + 0.1 * Math.sin(y * 6);
    return [x * R * n, R * (0.2 + y * 0.6 * n), z * R * n];
  };
  for (let i = 0; i < p.count; i += 3) {
    const a = v(i);
    const b = v(i + 1);
    const c = v(i + 2);
    s.tri(a, b, c, rockColour(a[0] + b[0], a[1] + c[1], b[2] + c[2]));
  }
  ico.dispose();
}

/** A rock arch spanning 6-9.5 m: a thick, knobbly bow whose feet are sunk into the floor. */
function arch(s: Shape, rnd: () => number): void {
  const span = 6 + 3.5 * rnd();
  const H = 3 + 1.5 * rnd();
  const segs = 9;
  const sides = 6;
  const ring = (j: number): V3[] => {
    const th = (j / segs) * Math.PI;
    const cz = -Math.cos(th) * span * 0.5;
    const cy = -0.6 + Math.sin(th) * (H + 0.6);
    // Thick at the feet, thinner over the top; the section stands across the bow.
    const r = 0.9 - 0.3 * Math.sin(th);
    const tz = Math.sin(th);
    const ty = Math.cos(th);
    const out: V3[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const knob = 1 + 0.15 * Math.sin(j * 2.3 + i * 1.7);
      const u = Math.cos(a) * r * knob;
      const w = Math.sin(a) * r * knob;
      // Across: x; in the bow's plane, normal to its tangent: (y, z) = (tz, -ty) scaled.
      out.push([u, cy + w * tz, cz - w * ty]);
    }
    return out;
  };
  for (let j = 0; j < segs; j++) {
    const a = ring(j);
    const b = ring(j + 1);
    for (let i = 0; i < sides; i++) {
      const i1 = (i + 1) % sides;
      s.tri(a[i]!, b[i]!, b[i1]!, rockColour(a[i]![0], b[i]![1], b[i1]![2]));
      s.tri(a[i]!, b[i1]!, a[i1]!, rockColour(a[i1]![0], a[i]![1], b[i1]![2]));
    }
  }
}

const BUILDERS: Record<LifeKind, (s: Shape, rnd: () => number) => void> = {
  starfish,
  urchin,
  cucumber,
  anemone,
  crab,
  fan,
  tube,
  brain,
  table,
  softcoral,
  outcrop,
  arch,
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

/** The light each kind gives off at night (linear RGB, before the `reefGlow` strength). */
const GLOW_LIME: V3 = [0.25, 0.9, 0.2];
const GLOW_ORANGE: V3 = [0.95, 0.42, 0.08];
const GLOW_CYAN: V3 = [0.08, 0.8, 0.95];
const GLOW_MAGENTA: V3 = [0.9, 0.15, 0.85];

/**
 * A piece's glow colour and whether only its tips carry it (the swaying vertices, by their sway
 * weight), or `null` where the kind does not glow. Fans and anemones are cyan or magenta by phase.
 */
function glowOf(kind: LifeKind, phase: number): { rgb: V3; tips: boolean } | null {
  switch (kind) {
    case 'brain':
    case 'table':
      return { rgb: GLOW_LIME, tips: false };
    case 'tube':
      return { rgb: GLOW_ORANGE, tips: false };
    case 'fan':
    case 'anemone':
      return { rgb: phase < 0.5 ? GLOW_CYAN : GLOW_MAGENTA, tips: true };
    case 'softcoral':
      return { rgb: GLOW_MAGENTA, tips: true };
    default:
      return null;
  }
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
 * (kind code + 0.9 × sway weight, or for a crab its reach, phase, anchor x, anchor z), and `aGlow` (the night glow colour, 0 where
 * a vertex does not glow). `userData.pieces` is how many of `specs` it holds (the nearest, up to
 * {@link LIFE_VERTEX_BUDGET}) and `userData.reefPieces` how many of those are reef kinds.
 */
export function buildLifeGeometry(
  specs: readonly LifeSpec[],
  depthAt: (x: number, y: number) => number,
  cache: LifeShapeCache = SHARED_SHAPES,
): THREE.BufferGeometry {
  // Nearest first: from the first piece past the vertex budget on, the rest are left out, so
  // the pieces kept reach a clean distance (their fade ends there) rather than leaving holes.
  const kept: { spec: LifeSpec; shape: BuiltShape }[] = [];
  let verts = 0;
  let reefPieces = 0;
  for (const spec of specs) {
    const shape = cache.get(spec.kind, spec.phase);
    const n = shape.pos.length / 3;
    if (verts + n > LIFE_VERTEX_BUDGET) break;
    kept.push({ spec, shape });
    verts += n;
    if (REEF_KINDS.includes(spec.kind)) reefPieces++;
  }
  const pos = new Float32Array(verts * 3);
  const nrm = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const anim = new Float32Array(verts * 4);
  const glow = new Float32Array(verts * 3);
  let v = 0;
  for (const { spec, shape } of kept) {
    const ax = spec.x;
    const az = -spec.y;
    const ay = -drawnFloorDepth(spec.x, spec.y, depthAt) - 0.01;
    const c = Math.cos(spec.yaw);
    const sn = Math.sin(spec.yaw);
    const k = spec.scale;
    const code = LIFE_CODE[spec.kind];
    const lit = glowOf(spec.kind, spec.phase);
    // Crabs carry their reach in the sway weight's place: shorter on a slope (see crabReach).
    let reach = 0;
    if (spec.kind === 'crab') reach = crabReach(crabFloorSlope(spec.x, spec.y, depthAt));
    col.set(shape.col, v * 3);
    const n = shape.pos.length / 3;
    for (let j = 0; j < n; j++, v++) {
      const sway = shape.sway[j]!;
      if (lit) {
        // Tips only: the glow ramps in over the outer part of the sway (weight 0.3 to 1).
        const w = lit.tips ? Math.max(0, (sway - 0.3) / 0.7) : 1;
        glow[v * 3] = lit.rgb[0] * w;
        glow[v * 3 + 1] = lit.rgb[1] * w;
        glow[v * 3 + 2] = lit.rgb[2] * w;
      }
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
      anim[v * 4] = code + 0.9 * (spec.kind === 'crab' ? reach : sway);
      anim[v * 4 + 1] = spec.phase;
      anim[v * 4 + 2] = ax;
      anim[v * 4 + 3] = az;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aAnim', new THREE.BufferAttribute(anim, 4));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 3));
  // How many of `specs` (the nearest) it holds, and how many of those are reef pieces.
  geo.userData.pieces = kept.length;
  geo.userData.reefPieces = reefPieces;
  return geo;
}
