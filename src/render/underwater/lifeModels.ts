/**
 * Seabed life drawn with the sculpted models of the `seabed` sprite pack: which models stand for
 * each kind, their tints, and the merge into one geometry (one draw call, like
 * `buildLifeGeometry`, whose attributes this shares plus `uv`).
 */
import * as THREE from 'three';
import type { SpritePack } from '../scenery/sprites';
import {
  crabFloorSlope,
  crabReach,
  drawnFloorDepth,
  glowOf,
  LIFE_CODE,
  LIFE_VERTEX_BUDGET,
  REEF_KINDS,
  REEF_PALETTES,
  type LifeKind,
  type LifeSpec,
} from './seabedLife';

type RGB = readonly [number, number, number];

interface LifeLook {
  model: string;
  /** Size [min, max] against the model; pieces pick one by their phase. */
  size: readonly [number, number];
  /** Colours for the model's tinted parts. */
  tints: readonly RGB[];
}

const WHITE: readonly RGB[] = [[1, 1, 1]];
const STARS: readonly RGB[] = [
  [0.95, 0.36, 0.12],
  [0.85, 0.16, 0.18],
  [0.5, 0.25, 0.72],
  [0.98, 0.66, 0.22],
  [0.25, 0.42, 0.85],
];
const ANEMONES: readonly RGB[] = [
  [0.98, 0.5, 0.36],
  [0.55, 0.88, 0.4],
  [0.95, 0.5, 0.82],
  [0.98, 0.9, 0.74],
  [0.6, 0.55, 0.95],
];
const HARD_CORAL: readonly RGB[] = [
  [0.95, 0.82, 0.5],
  [0.7, 0.85, 0.55],
  [0.9, 0.66, 0.6],
  [0.72, 0.68, 0.9],
];

/** The models each kind is drawn with. */
export const LIFE_LOOKS: Record<LifeKind, readonly LifeLook[]> = {
  starfish: [
    { model: 'life-starfish', size: [0.95, 1.1], tints: STARS },
    { model: 'life-starfish-cushion', size: [1.1, 1.25], tints: STARS },
  ],
  urchin: [
    {
      model: 'life-urchin',
      size: [1, 1.15],
      tints: [
        [0.2, 0.12, 0.26],
        [0.12, 0.1, 0.14],
        [0.75, 0.25, 0.6],
      ],
    },
    { model: 'life-urchin-pencil', size: [1.05, 1.2], tints: WHITE },
  ],
  cucumber: [
    {
      model: 'life-cucumber',
      size: [1, 1.1],
      tints: [
        [0.5, 0.34, 0.18],
        [0.34, 0.3, 0.18],
        [0.75, 0.3, 0.2],
      ],
    },
    { model: 'life-clam', size: [1, 1.25], tints: WHITE },
  ],
  anemone: [
    { model: 'life-anemone', size: [0.95, 1.1], tints: ANEMONES },
    { model: 'life-anemone-bubble', size: [1.05, 1.25], tints: ANEMONES },
  ],
  crab: [
    {
      model: 'life-crab',
      size: [0.9, 1],
      tints: [
        [0.86, 0.3, 0.13],
        [0.65, 0.48, 0.32],
        [0.3, 0.5, 0.62],
      ],
    },
  ],
  fan: [
    { model: 'life-fan-a', size: [0.9, 1.3], tints: REEF_PALETTES.fan as readonly RGB[] },
    { model: 'life-fan-b', size: [0.9, 1.3], tints: REEF_PALETTES.fan as readonly RGB[] },
  ],
  tube: [
    { model: 'life-tube', size: [0.85, 1.1], tints: REEF_PALETTES.tube as readonly RGB[] },
    { model: 'life-barrel', size: [0.85, 1.15], tints: REEF_PALETTES.tube as readonly RGB[] },
  ],
  brain: [{ model: 'life-brain', size: [0.85, 1.1], tints: HARD_CORAL }],
  table: [{ model: 'life-table', size: [0.9, 1.35], tints: HARD_CORAL }],
  softcoral: [
    {
      model: 'life-softcoral-a',
      size: [0.85, 1.2],
      tints: REEF_PALETTES.softcoral as readonly RGB[],
    },
    {
      model: 'life-softcoral-b',
      size: [0.95, 1.4],
      tints: REEF_PALETTES.softcoral as readonly RGB[],
    },
  ],
  outcrop: [
    { model: 'life-outcrop-a', size: [1.1, 2.4], tints: WHITE },
    { model: 'life-outcrop-b', size: [1.1, 2.4], tints: WHITE },
  ],
  arch: [{ model: 'life-arch', size: [6.5, 9.5], tints: WHITE }],
};

/** Pieces nearer than this [m] get the full model; the rest the `-far` one. */
export const LIFE_NEAR = 26;

/** A number in 0–1 from a piece's phase, different for each `salt`. */
function roll(phase: number, salt: number): number {
  const s = Math.sin(phase * 7919.17 + salt * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

const pickBy = <T>(list: readonly T[], r: number): T =>
  list[Math.min(list.length - 1, Math.floor(r * list.length))]!;

/** Throws when the pack lacks a model, so a bad pack is noticed before anything is swapped. */
function modelOf(pack: SpritePack, name: string): THREE.BufferGeometry {
  const g = pack.models.get(name);
  if (!g) throw new Error(`sprite pack has no model "${name}"`);
  return g;
}

/**
 * Merge `specs` (nearest first) into one indexed geometry in world space, standing on the drawn
 * seabed. Attributes and `userData` as `buildLifeGeometry`, plus `uv`. `x`, `y` is the camera.
 */
export function buildLifeModels(
  specs: readonly LifeSpec[],
  depthAt: (x: number, y: number) => number,
  pack: SpritePack,
  x: number,
  y: number,
): THREE.BufferGeometry {
  const kept: { spec: LifeSpec; look: LifeLook; geo: THREE.BufferGeometry }[] = [];
  let verts = 0;
  let indices = 0;
  let reefPieces = 0;
  for (const spec of specs) {
    const look = pickBy(LIFE_LOOKS[spec.kind], roll(spec.phase, 1));
    const near = Math.hypot(spec.x - x, spec.y - y) < LIFE_NEAR;
    const geo = modelOf(pack, near ? look.model : `${look.model}-far`);
    const n = geo.getAttribute('position').count;
    if (verts + n > LIFE_VERTEX_BUDGET) break;
    kept.push({ spec, look, geo });
    verts += n;
    indices += geo.index!.count;
    if (REEF_KINDS.includes(spec.kind)) reefPieces++;
  }
  const pos = new Float32Array(verts * 3);
  const nrm = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const anim = new Float32Array(verts * 4);
  const glow = new Float32Array(verts * 3);
  const index = new Uint32Array(indices);
  let v = 0;
  let at = 0;
  for (const { spec, look, geo } of kept) {
    const idx = geo.index!.array;
    for (let i = 0; i < idx.length; i++) index[at++] = idx[i]! + v;
    const p = geo.getAttribute('position').array;
    const q = geo.getAttribute('normal').array;
    const rig = geo.getAttribute('aRig') as THREE.BufferAttribute | undefined;
    uv.set(geo.getAttribute('uv').array, v * 2);
    const tint = pickBy(look.tints, roll(spec.phase, 2));
    const bright = 0.88 + 0.24 * roll(spec.phase, 3);
    const size = spec.scale * (look.size[0] + (look.size[1] - look.size[0]) * roll(spec.phase, 4));
    const ax = spec.x;
    const az = -spec.y;
    const ay = -drawnFloorDepth(spec.x, spec.y, depthAt) - 0.01;
    const c = Math.cos(spec.yaw);
    const s = Math.sin(spec.yaw);
    const code = LIFE_CODE[spec.kind];
    const lit = glowOf(spec.kind, spec.phase);
    const reach = spec.kind === 'crab' ? crabReach(crabFloorSlope(spec.x, spec.y, depthAt)) : null;
    const n = p.length / 3;
    for (let j = 0; j < n; j++, v++) {
      const sway = rig ? rig.getX(j) : 0;
      const dye = rig ? rig.getY(j) : 0;
      for (let k = 0; k < 3; k++) {
        col[v * 3 + k] = bright * (1 + (tint[k]! - 1) * dye);
        if (lit) glow[v * 3 + k] = lit.rgb[k]! * (lit.tips ? Math.max(0, (sway - 0.3) / 0.7) : 1);
      }
      const px = p[j * 3]! * size;
      const pz = p[j * 3 + 2]! * size;
      pos[v * 3] = ax + px * c - pz * s;
      pos[v * 3 + 1] = ay + p[j * 3 + 1]! * size;
      pos[v * 3 + 2] = az + px * s + pz * c;
      nrm[v * 3] = q[j * 3]! * c - q[j * 3 + 2]! * s;
      nrm[v * 3 + 1] = q[j * 3 + 1]!;
      nrm[v * 3 + 2] = q[j * 3]! * s + q[j * 3 + 2]! * c;
      anim[v * 4] = code + 0.9 * (reach ?? sway);
      anim[v * 4 + 1] = spec.phase;
      anim[v * 4 + 2] = ax;
      anim[v * 4 + 3] = az;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aAnim', new THREE.BufferAttribute(anim, 4));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 3));
  geo.userData.pieces = kept.length;
  geo.userData.reefPieces = reefPieces;
  return geo;
}
