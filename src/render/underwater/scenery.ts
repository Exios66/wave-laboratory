/**
 * Underwater world scenery & atmosphere.
 *
 * Kills the underwater void while keeping zero surfaced cost:
 *  - Seafloor that follows the experiment's still-water depth (`seafloor.ts`): on a shelf
 *    (≤ 60 m) a world-snapped vertex-coloured grid sits at `env.depth` with sand ripples, silt
 *    troughs and rocky rises, and the Underwater camera is clamped above it; in deep water there is
 *    no floor ("blue water"): a depth gradient with drifting marine snow instead;
 *  - Flora: dense kelp forests and seagrass meadows (one instanced mesh whose blades sway in the
 *    vertex shader), coral / rock heads (a second instanced mesh), and hash-grid shipwrecks with the
 *    signature sunken TBM Avenger torpedo bomber (pairing Flight 19 overhead with a seafloor story);
 *  - Light: animated world-space caustics (fragment shader, shared by every material, fading with
 *    depth by the Jerlov K_d), and — through the absorption pass — volumetric god rays and a depth
 *    colour grade;
 *  - Seabed life: starfish, urchins, sea cucumbers, swaying anemones and scuttling crabs
 *    (`seabedLife.ts`), one merged mesh on the full tier;
 *  - Marine snow & night bioluminescent plankton: one world-wrapped `Points` draw.
 *
 * Draw calls per tier when submerged (`UNDERWATER_BUDGET`, picked by `underwaterDraws`):
 *  - `lite`: ≤ 1 (seabed; or particles in blue water);
 *  - `mid`:  ≤ 3 (seabed, plants, coral/rock heads; particles in blue water);
 *  - `full`: ≤ 7 (seabed, plants, coral/rock heads, wrecks, seabed life, particles, and the shafts
 *    drawn by the absorption pass; no floor layers in blue water).
 * Those are for the simple shapes drawn until the seabed sprite pack has loaded. With the pack each
 * layer is one draw per look (three plants, two rocks, five corals, two wrecks) and detail level:
 * `UNDERWATER_SPRITE_BUDGET`.
 * Above the surface (`!frame.underwater`), `object.visible = false` → 0 draw calls and no updates.
 */
import * as THREE from 'three';
import { smoothstep } from '../../core/mathUtil';
import { mulberry32 } from '../../core/rng';
import { waterOptics } from '../../ocean/waterTypes';
import type { CoastKind, WaterType } from '../../schema/experiment';
import { homeReefNear, islandReefs } from '../../world/coastSeabed';
import { modelsOf, packMaps, type SpriteLibrary, type SpritePack } from '../scenery/sprites';
import type { SceneryFrame, SceneryLayer, SceneryTier } from '../scenery/types';
import {
  realDraft,
  floorDepthAt,
  floorModeAt,
  type ReefSource,
  refractedSunDirection,
  SHELF_MAX_DEPTH,
  reliefNoise,
  UNDERWATER_BUDGET,
  underwaterDraws,
} from './seafloor';
import {
  buildHardGeometry,
  buildPlantGeometry,
  buildSeabedGeometry,
  buildWreckGeometry,
  SEABED_STEP,
} from './uwGeometry';
import { sandRipple } from './ripples';
import { buildLifeGeometry, LIFE_CAP, LIFE_GLSL, LIFE_RANGE, seabedLifeNear } from './seabedLife';
import { buildLifeModels } from './lifeModels';
import { bloomParticles, kelpLook, reefGlow } from './reefLook';
import {
  createUwUniforms,
  patchUnderwaterMaterial,
  setUnderwaterDetail,
  setUnderwaterShadow,
} from './uwMaterials';
import { MarineParticles, particleSparkle } from './uwParticles';

export { UNDERWATER_BUDGET };

export const UW_CELL = 48;
export const UW_VIEW_RANGE = 130;
/** Flora and rocks are only instanced this close [m]: the water hides anything farther. */
export const UW_FLORA_RANGE = 110;
const UW_SALT = 0x4b1d902e;
/** Floor depth [m] the features assume when no experiment depth is given (a typical dive site). */
const DEFAULT_SHELF_DEPTH = 20;

/** Fixed coordinates of the signature sunken TBM Avenger easter egg near the origin [m]. */
export const SUNKEN_AVENGER_SITE = { x: 85, y: -65 } as const;

export type UnderwaterFeatureKind =
  'kelp' | 'grass' | 'coral' | 'rock' | 'wreck-trawler' | 'wreck-avenger';

export interface UnderwaterFeatureSpec {
  id: string;
  kind: UnderwaterFeatureKind;
  /** World coordinates [m]. */
  x: number;
  y: number;
  /** Seafloor depth below mean sea level [m, positive downward]. */
  depth: number;
  yaw: number;
  scale: number;
  count: number;
  /** Radius [m] the `count` items are scattered over. */
  spread: number;
  seed: number;
}

function hash2(ix: number, iy: number, salt: number): number {
  let h = Math.imul((salt ^ ix) | 0, 0x9e3779b1);
  h ^= h >>> 16;
  h = Math.imul(h ^ (iy | 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Seafloor depth [m below the surface, positive] at world `(x, y)` for a still-water depth
 * (default: a 20 m dive site) and the island reefs around. Where there is no floor (blue water)
 * the nominal depth is returned, capped at 120 m (the water hides it); see {@link floorDepthAt}
 * for the `null`-returning form.
 */
export function seabedDepthAt(
  x: number,
  y: number,
  envDepth = DEFAULT_SHELF_DEPTH,
  reefs: readonly ReefSource[] = [],
): number {
  return floorDepthAt(x, y, envDepth, reefs) ?? Math.min(envDepth, 120);
}

/**
 * Reefs near world `(x, y)` that can shape the floor in view: the islands' shelves (`islands`, and
 * always under an islands coast) and the home reef under the default start (`home`, on whenever
 * the underwater scenery is): a ring with a pass under a home-reef coast, otherwise the submerged
 * seamount, its crest lowered below the deepest hull in the experiment (`draft` [m], see
 * `homeReefCrest`).
 */
export function reefsNear(
  x: number,
  y: number,
  opts: { islands?: boolean; home?: boolean; draft?: number; coast?: CoastKind } = {},
): ReefSource[] {
  const { islands = true, home = true, draft = 0, coast = 'none' } = opts;
  const out: ReefSource[] = islands || coast === 'islands' ? islandReefs(x, y) : [];
  const reef = home ? homeReefNear(x, y, coast, draft) : null;
  if (reef) out.push(reef);
  return out;
}

/** Tip sway amplitude [rad] of a kelp blade for a significant wave height `hs`. */
export function kelpSwayAmplitude(hs: number): number {
  return 0.12 + 0.14 * Math.min(hs, 4);
}

/** Sway angle [rad] of a kelp blade at time `t` and wave height `hs`. */
export function kelpSwayAngle(t: number, hs: number, seed: number): number {
  return kelpSwayAmplitude(hs) * Math.sin(t * 1.4 + (seed & 0xff) * 0.09);
}

/** Smooth value noise in [0, 1] for biome patches (kelp forests, meadows, reefs). */
export function biomeNoise(x: number, y: number): number {
  const gx = Math.floor(x);
  const gy = Math.floor(y);
  const fx = x - gx;
  const fy = y - gy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number) => hash2(gx + i, gy + j, UW_SALT ^ 0x6b) / 4294967295;
  const top = h(0, 0) + (h(1, 0) - h(0, 0)) * sx;
  const bot = h(0, 1) + (h(1, 1) - h(0, 1)) * sx;
  return top + (bot - top) * sy;
}

/**
 * Deterministic underwater features in cell `(ix, iy)` (`UW_CELL` metres square). Every cell has a
 * seagrass meadow; a low-frequency biome noise grows kelp forests in some regions and coral reefs
 * in others, with rocks scattered throughout. Wrecks are rare. None in blue water (no floor).
 */
export function underwaterFeaturesInCell(
  ix: number,
  iy: number,
  envDepth = DEFAULT_SHELF_DEPTH,
  reefs: readonly ReefSource[] = [],
): UnderwaterFeatureSpec[] {
  const out: UnderwaterFeatureSpec[] = [];
  // Features stand on floor that is in reach: none in blue water away from every reef.
  const floorAt = (x: number, y: number) => floorDepthAt(x, y, envDepth, reefs);
  const cellFloor = floorAt((ix + 0.5) * UW_CELL, (iy + 0.5) * UW_CELL);
  if (cellFloor === null || cellFloor > SHELF_MAX_DEPTH + 25) return out;

  // Signature easter egg: Flight 19's sunken TBM Avenger.
  if (
    ix === Math.floor(SUNKEN_AVENGER_SITE.x / UW_CELL) &&
    iy === Math.floor(SUNKEN_AVENGER_SITE.y / UW_CELL) &&
    floorAt(SUNKEN_AVENGER_SITE.x, SUNKEN_AVENGER_SITE.y) !== null
  ) {
    out.push({
      id: 'wreck:avenger:flight19',
      kind: 'wreck-avenger',
      x: SUNKEN_AVENGER_SITE.x,
      y: SUNKEN_AVENGER_SITE.y,
      depth: floorAt(SUNKEN_AVENGER_SITE.x, SUNKEN_AVENGER_SITE.y)!,
      yaw: 0.72,
      scale: 1,
      count: 1,
      spread: 0,
      seed: 0x19451205,
    });
  }

  const seed = hash2(ix, iy, UW_SALT);
  const rnd = mulberry32(seed);
  const cx = (ix + 0.5) * UW_CELL;
  const cy = (iy + 0.5) * UW_CELL;
  // Shallow reef flats favour coral over kelp.
  const biome = biomeNoise(cx / 200, cy / 200) - (cellFloor < 6 ? 0.3 : 0);
  const push = (
    kind: UnderwaterFeatureKind,
    tag: string,
    x: number,
    y: number,
    count: number,
    spread: number,
    scale: number,
    s: number,
  ) => {
    const yaw = rnd() * Math.PI * 2; // drawn first so skipping a feature never shifts the others
    const depth = floorAt(x, y);
    if (depth === null || depth > SHELF_MAX_DEPTH) return;
    out.push({ id: `${tag}:${ix}:${iy}`, kind, x, y, depth, yaw, scale, count, spread, seed: s });
  };
  const jitter = () => (rnd() - 0.5) * UW_CELL * 0.5;

  // Seagrass: everywhere.
  push(
    'grass',
    'grass',
    cx,
    cy,
    (cellFloor < 18 ? 70 : 45) + Math.floor(rnd() * 30),
    UW_CELL * 0.5,
    0.8 + 0.5 * rnd(),
    seed ^ 0x2d,
  );
  // Kelp: dense forests where the biome is high, a few stragglers elsewhere.
  if (biome > 0.45) {
    const density = Math.min(1, (biome - 0.35) * 2.2);
    push(
      'kelp',
      'kelp',
      cx + jitter(),
      cy + jitter(),
      8 + Math.floor(density * 22 * (0.7 + 0.3 * rnd())),
      UW_CELL * 0.35,
      0.9 + 0.45 * rnd(),
      seed,
    );
  } else if (rnd() < (cellFloor < 18 ? 0.7 : 0.3)) {
    push(
      'kelp',
      'kelp',
      cx + jitter(),
      cy + jitter(),
      3 + Math.floor(rnd() * 4),
      8,
      0.8 + 0.3 * rnd(),
      seed,
    );
  }
  // Rocks.
  if (rnd() < (cellFloor < 18 ? 0.95 : 0.55)) {
    push(
      'rock',
      'rock',
      cx + jitter(),
      cy + jitter(),
      1 + Math.floor(rnd() * 3),
      16,
      0.8 + 0.6 * rnd(),
      seed ^ 0x4f,
    );
  }
  // Coral: reefs where the biome is low, the odd head elsewhere.
  if (rnd() < (biome < 0.4 ? (cellFloor < 10 ? 0.85 : 0.55) : cellFloor < 18 ? 0.5 : 0.12)) {
    push(
      'coral',
      'coral',
      cx + jitter(),
      cy + jitter(),
      5 + Math.floor(rnd() * 5),
      9,
      0.85 + 0.4 * rnd(),
      seed ^ 0x33,
    );
  }
  // Rare sunken wrecks.
  if (rnd() < 0.02) {
    push(
      rnd() < 0.25 ? 'wreck-avenger' : 'wreck-trawler',
      'wreck',
      cx + jitter(),
      cy + jitter(),
      1,
      0,
      0.9 + 0.2 * rnd(),
      seed ^ 0x77,
    );
  }
  return out;
}

/** All underwater features within `radius` [m] of world `(x, y)`, nearest first. */
export function underwaterFeaturesNear(
  x: number,
  y: number,
  radius = UW_VIEW_RANGE,
  envDepth = DEFAULT_SHELF_DEPTH,
  reefs: readonly ReefSource[] = [],
): UnderwaterFeatureSpec[] {
  const reach = radius + UW_CELL;
  const ix0 = Math.floor((x - reach) / UW_CELL);
  const ix1 = Math.floor((x + reach) / UW_CELL);
  const iy0 = Math.floor((y - reach) / UW_CELL);
  const iy1 = Math.floor((y + reach) / UW_CELL);
  const found: { spec: UnderwaterFeatureSpec; d: number }[] = [];
  for (let iy = iy0; iy <= iy1; iy++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      for (const spec of underwaterFeaturesInCell(ix, iy, envDepth, reefs)) {
        const d = Math.hypot(spec.x - x, spec.y - y);
        if (d <= radius) found.push({ spec, d });
      }
    }
  }
  found.sort((a, b) => a.d - b.d);
  return found.map((f) => f.spec);
}

/** Caustic and bioluminescent intensities for the given water type and daylight [0–1]. */
export function underwaterAtmosphere(
  waterType: WaterType,
  daylight: number,
  depth: number,
): { causticStrength: number; bioStrength: number; snowTint: [number, number, number] } {
  const optics = waterOptics(waterType);
  const kdMean = (optics.attenuation[0] + optics.attenuation[1] + optics.attenuation[2]) / 3;
  const clarity = Math.exp(-kdMean * Math.max(0, depth) * 0.45);
  const causticStrength = Math.max(0, Math.min(1, daylight * clarity * 1.15));
  const night = 1 - Math.min(1, Math.max(0, daylight));
  // Bioluminescent plankton glows brighter at night and in nutrient-rich water.
  const bioStrength = night * (0.35 + 0.65 * Math.min(1, kdMean * 4));
  const snowTint: [number, number, number] =
    bioStrength > 0.25
      ? [0.18, 0.85, 0.95]
      : [0.45 + optics.scatter[0] * 2, 0.55 + optics.scatter[1] * 2, 0.62 + optics.scatter[2] * 2];
  return { causticStrength, bioStrength, snowTint };
}

/** Particle pool in use per tier, by floor mode: blue water is mostly particulate, so it gets more. */
export function particleCount(tier: 'full' | 'mid' | 'lite', blue: boolean): number {
  const table = blue ? { full: 1500, mid: 800, lite: 400 } : { full: 600, mid: 0, lite: 0 };
  return table[tier];
}

/** Sea-floor colour [linear RGB] from the relief value `n` (−1 high … 1 deep) and a per-vertex hash. */
export function seabedColor(n: number, noise: number, out: [number, number, number]): void {
  const rocky = smoothstep(-0.35, -0.85, n);
  const silt = smoothstep(0.15, 0.95, n);
  const patch = 0.85 + 0.3 * noise;
  const sand: [number, number, number] = [0.6, 0.53, 0.38];
  const siltC: [number, number, number] = [0.36, 0.34, 0.28];
  const rockC: [number, number, number] = [0.34, 0.33, 0.35];
  for (let c = 0; c < 3; c++) {
    const base = sand[c]! + (siltC[c]! - sand[c]!) * silt;
    out[c] = (base + (rockC[c]! - base) * rocky) * patch;
  }
}

function vertexHash(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Plant instances: the full tier's dense beds, doubled again on Cinematic. */
export const MAX_PLANTS = 5600;
const MAX_HARD = 260;
const MAX_WRECKS = 16;
/** Plants, rocks and corals farther than this [m] use the pack's half-detail models. */
const LOD_RANGE = 34;

/** Models of the seabed sprite pack, by layer. */
export const SEABED_LOOKS = {
  plants: ['kelp-giant', 'kelp-ribbon', 'seagrass'],
  hard: [
    'rock-a',
    'rock-b',
    'coral-brain',
    'coral-staghorn',
    'coral-blue',
    'coral-pillar',
    'coral-plate',
  ],
  wrecks: ['wreck-avenger', 'wreck-trawler'],
} as const satisfies Record<string, readonly string[]>;

/**
 * Most draw calls per tier once the pack is in: one per look and detail level in place of one per
 * layer (their materials are shared, so the extra calls are cheap).
 */
export const UNDERWATER_SPRITE_BUDGET: Record<SceneryTier, number> = { full: 26, mid: 11, lite: 1 };

const farOf = (name: string): string => `${name}-far`;

/** A number in 0–1 for instance `k` of a feature, apart from the stream that places it. */
function lookRoll(seed: number, k: number): number {
  const s = Math.sin((seed % 9973) * 12.9898 + k * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
const MAX_PARTICLES = 1500;

export class UnderwaterSceneryLayer implements SceneryLayer {
  readonly object = new THREE.Group();
  private enabled = true;

  /** Shared underwater uniforms: also lit into the hull and the fish (vessel/weathering, marineLife). */
  readonly uniforms = createUwUniforms();
  private readonly seabedMesh: THREE.Mesh;
  private readonly seabedMat: THREE.MeshStandardMaterial;
  private readonly plantMat: THREE.MeshStandardMaterial;
  private readonly hardMat: THREE.MeshStandardMaterial;
  private readonly lifeMat: THREE.MeshStandardMaterial;
  /** Every patched material: caustics, detail and the hull's shadow are switched on them all. */
  private readonly mats: THREE.MeshStandardMaterial[];
  /** Strength of the reef's night glow (`reefGlow`), shared with the life material. */
  private readonly lifeGlowUniform = { value: 0 };
  /** Reach of the pieces kept [m] (`lifeFar`), shared with the life material's distance fade. */
  private readonly lifeFarUniform = { value: LIFE_RANGE };
  /** Screen pixels a metre spans 1 m from the camera, for the tentacle fade (huge: no fade). */
  private readonly lifePxUniform = { value: 1e6 };
  private readonly lifeMesh: THREE.Mesh;
  private lifeX = Number.NaN;
  private lifeY = Number.NaN;
  private lifeKey = '';
  private lifeSpecs = 0;
  private reefSpecs = 0;
  /**
   * Instanced meshes: one simple shape per layer until the seabed sprite pack has loaded, then one
   * per look in `SEABED_LOOKS` order, followed by their far versions.
   */
  private plants: THREE.InstancedMesh[];
  private hards: THREE.InstancedMesh[];
  private wrecks: THREE.InstancedMesh[];
  private sprites: SpriteLibrary | null = null;
  private pack: SpritePack | null = null;
  private readonly particles = new MarineParticles(MAX_PARTICLES);
  private particleCountNow = 0;
  private flarePts: readonly THREE.Vector3[] = [];
  private readonly lastCam = new THREE.Vector3();
  private lastCamT = -Infinity;

  /** Snapped seabed grid centre and the env depth it was built for. */
  private seabedKey = '';
  /** Where the flora was last instanced from. */
  private floraX = Number.NaN;
  private floraY = Number.NaN;
  private floraKey = '';
  /** Plants per feature count: 2 on Cinematic (denser beds, the same draw call). */
  private plantDensity = 1;
  /** Island reefs near the camera, refreshed as it moves; `reefVersion` keys the rebuilds. */
  private reefs: ReefSource[] = [];
  private reefX = Number.NaN;
  private reefY = Number.NaN;
  private reefVersion = 0;
  private reefIslands = false;
  private reefCoast: CoastKind = 'none';
  private reefDraft = 0;

  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpE = new THREE.Euler();
  private readonly tmpS = new THREE.Vector3();
  private readonly tmpC = new THREE.Color();
  private readonly tmpRgb: [number, number, number] = [0, 0, 0];
  private readonly camPos = new THREE.Vector3();

  constructor() {
    this.object.name = 'underwater-scenery';
    this.object.visible = false;

    this.seabedMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.02,
    });
    this.plantMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    this.hardMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.9,
      metalness: 0.02,
    });
    patchUnderwaterMaterial(this.seabedMat, this.uniforms, { surface: 'seabed' });
    patchUnderwaterMaterial(this.plantMat, this.uniforms, { sway: true, surface: 'plant' });
    patchUnderwaterMaterial(this.hardMat, this.uniforms, { surface: 'hard' });
    this.lifeMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.75,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    patchUnderwaterMaterial(this.lifeMat, this.uniforms);
    patchSeabedLife(this.lifeMat, this.lifeGlowUniform, this.lifeFarUniform, this.lifePxUniform);

    this.mats = [this.seabedMat, this.plantMat, this.hardMat, this.lifeMat];

    this.seabedMesh = new THREE.Mesh(buildSeabedGeometry(), this.seabedMat);
    this.seabedMesh.name = 'underwater-seabed';
    this.seabedMesh.frustumCulled = false;
    this.object.add(this.seabedMesh);

    this.plants = [this.makeInstanced(buildPlantGeometry(), this.plantMat, MAX_PLANTS, 'plants')];
    this.hards = [this.makeInstanced(buildHardGeometry(), this.hardMat, MAX_HARD, 'hard')];
    this.wrecks = [
      this.makeInstanced(buildWreckGeometry(), this.seabedMat, MAX_WRECKS, 'wrecks', false),
    ];
    this.lifeMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.lifeMat);
    this.lifeMesh.name = 'underwater-life';
    this.lifeMesh.frustumCulled = false;
    this.lifeMesh.visible = false;
    this.object.add(this.lifeMesh);
    this.object.add(this.particles.points);
  }

  private makeInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    max: number,
    name: string,
    colored = true,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, max);
    mesh.name = `underwater-${name}`;
    mesh.frustumCulled = false;
    mesh.count = 0;
    if (colored) {
      const white = new THREE.Color(1, 1, 1);
      for (let i = 0; i < max; i++) mesh.setColorAt(i, white);
    }
    this.object.add(mesh);
    return mesh;
  }

  /** Take plants, corals, rocks, creatures and wrecks from here once their pack has loaded. */
  setSprites(sprites: SpriteLibrary): void {
    this.sprites = sprites;
  }

  /** Swap the simple shapes for the pack's models once it is here. */
  private adoptSprites(): void {
    const pack = this.pack ? null : this.sprites?.get('seabed');
    if (!pack) return;
    const both = (names: readonly string[]) => modelsOf(pack, [...names, ...names.map(farOf)]);
    const plants = both(SEABED_LOOKS.plants);
    const hards = both(SEABED_LOOKS.hard);
    const wrecks = modelsOf(pack, SEABED_LOOKS.wrecks);
    this.pack = pack;
    for (const m of [...this.plants, ...this.hards, ...this.wrecks]) {
      this.object.remove(m);
      m.geometry.dispose();
      m.dispose();
    }
    for (const g of plants) {
      // Off the midrib everywhere: the leaves' ribs are painted.
      const across = new Float32Array(g.getAttribute('position').count).fill(1);
      g.setAttribute('aAcross', new THREE.BufferAttribute(across, 1));
    }
    const wreckMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.05 });
    wreckMat.side = THREE.DoubleSide;
    patchUnderwaterMaterial(wreckMat, this.uniforms);
    setUnderwaterShadow(wreckMat, 'UW_SHADOW' in (this.hardMat.defines ?? {}));
    this.mats.push(wreckMat);
    for (const mat of [this.plantMat, this.hardMat, this.lifeMat, wreckMat]) {
      Object.assign(mat, packMaps(pack));
      mat.flatShading = false;
      // Only the merged life mesh carries its tints per vertex.
      mat.vertexColors = mat === this.lifeMat;
      mat.needsUpdate = true;
    }
    this.hardMat.side = THREE.DoubleSide;
    const label = (names: readonly string[], i: number) =>
      i < names.length ? names[i]! : farOf(names[i - names.length]!);
    this.plants = plants.map((g, i) =>
      this.makeInstanced(g, this.plantMat, MAX_PLANTS, label(SEABED_LOOKS.plants, i)),
    );
    this.hards = hards.map((g, i) =>
      this.makeInstanced(g, this.hardMat, MAX_HARD, label(SEABED_LOOKS.hard, i)),
    );
    this.wrecks = wrecks.map((g, i) =>
      this.makeInstanced(g, wreckMat, MAX_WRECKS, SEABED_LOOKS.wrecks[i]!, false),
    );
    this.floraKey = '';
    this.lifeKey = '';
  }

  /** Darken caustics under the hull with its shadow map, or stop (null). */
  setShadow(shadow: { texture: THREE.Texture; matrix: THREE.Matrix4 } | null): void {
    if (shadow) {
      this.uniforms.uUwShadow.value = shadow.texture;
      this.uniforms.uUwShadowMatrix.value.copy(shadow.matrix);
    }
    for (const m of this.mats) {
      setUnderwaterShadow(m, shadow !== null);
    }
    this.particles.setShadow(shadow);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.object.visible = false;
  }

  /** Plant instances placed (kelp and seagrass). */
  get plantCount(): number {
    return this.plants.reduce((sum, m) => sum + m.count, 0);
  }

  /** Specks of marine snow and plankton drawn this frame. */
  get speckCount(): number {
    return this.particleCountNow;
  }

  /** Where fish schools stir the bloom (Three.js world; `MarineLifeLayer.flarePoints`). */
  setFlarePoints(points: readonly THREE.Vector3[]): void {
    this.flarePts = points;
  }

  /** Camera speed [m/s] over the wall clock, for the bloom's flare around a moving diver. */
  private cameraSpeed(frame: SceneryFrame): number {
    const p = frame.camera.position;
    const dt = frame.wallT - this.lastCamT;
    const v = dt > 1e-3 && dt < 1 ? this.lastCam.distanceTo(p) / dt : 0;
    this.lastCam.copy(p);
    this.lastCamT = frame.wallT;
    return Number.isFinite(v) ? v : 0;
  }

  /** Strength of the reef's night glow this frame (0 by day). */
  get lifeGlow(): number {
    return this.lifeGlowUniform.value;
  }

  /** Seabed life pieces (creatures and reef) drawn this frame (0 when surfaced, off the full tier or in blue water). */
  get lifeCount(): number {
    return this.object.visible && this.lifeMesh.visible ? this.lifeSpecs : 0;
  }

  /** Of `lifeCount`, the reef's fans, sponges, corals and rock (High and Ultra only). */
  get reefLifeCount(): number {
    return this.lifeCount > 0 ? this.reefSpecs : 0;
  }

  /**
   * Reach [m] of the life pieces kept: `LIFE_RANGE`, or nearer when `LIFE_CAP` or the vertex
   * budget cut the list.
   */
  get lifeFar(): number {
    return this.lifeFarUniform.value;
  }

  /** Number of active draw calls in the current frame (0 when surfaced). */
  get activeDrawCalls(): number {
    if (!this.object.visible) return 0;
    let calls = this.seabedMesh.visible ? 1 : 0;
    for (const m of [...this.plants, ...this.hards, ...this.wrecks]) {
      if (m.visible && m.count > 0) calls++;
    }
    if (this.lifeMesh.visible && this.lifeSpecs > 0) calls++;
    if (this.particles.points.visible && this.particleCountNow > 0) calls++;
    return calls;
  }

  update(frame: SceneryFrame): void {
    if (!this.enabled || !frame.underwater) {
      this.object.visible = false;
      // Shared with the vessel hulls: no caustic light on them from above the surface.
      this.uniforms.uUwCaustic.value = 0;
      return;
    }
    this.object.visible = true;
    this.adoptSprites();
    // Pixels per metre at 1 m: half the screen height over tan(half the vertical field of view).
    const proj = frame.camera.projectionMatrix.elements[5]!;
    const px = 0.5 * (frame.heightPx ?? Number.NaN) * proj;
    this.lifePxUniform.value = Number.isFinite(px) && px > 0 ? px : 1e6;
    const tier = frame.tier ?? 'full';
    const envDepth = frame.waterDepth ?? 4000;
    const camX = frame.camera.position.x;
    const camZ = frame.camera.position.z;
    const worldX = camX;
    const worldY = -camZ;
    // Reefs lift a floor out of deep water: the home reef under the start (always), and each
    // island's shelf (with islands on). Refreshed as the camera moves or the islands toggle.
    const islandsOn = frame.islands === true;
    const coast = frame.coast ?? 'none';
    const draft = realDraft(frame.deepestDraft ?? 0);
    if (
      Number.isNaN(this.reefX) ||
      islandsOn !== this.reefIslands ||
      coast !== this.reefCoast ||
      draft !== this.reefDraft ||
      Math.hypot(worldX - this.reefX, worldY - this.reefY) > 20
    ) {
      this.reefX = worldX;
      this.reefY = worldY;
      this.reefIslands = islandsOn;
      this.reefCoast = coast;
      this.reefDraft = draft;
      this.reefs = reefsNear(worldX, worldY, { islands: islandsOn, draft, coast });
      this.reefVersion++;
    }
    const reefs = this.reefs;
    const mode = floorModeAt(worldX, worldY, envDepth, reefs);
    const draws = underwaterDraws(tier, mode);
    const waterType = frame.waterType ?? 'oceanic-ib';
    const optics = waterOptics(waterType);
    const atm = underwaterAtmosphere(waterType, frame.daylight, frame.cameraDepth ?? 4);

    const u = this.uniforms;
    u.uUwTime.value = frame.wallT;
    u.uUwCaustic.value = atm.causticStrength;
    u.uUwKd.value.fromArray(optics.attenuation);
    u.uUwSway.value = kelpSwayAmplitude(frame.hs) * 3.2;
    // Material detail (sand ripples, rock and plant detail) on the full tier only.
    const detail = tier === 'full';
    for (const m of this.mats) {
      setUnderwaterDetail(m, detail);
    }
    this.particles.setDetail(detail);
    if (detail) {
      const rip = sandRipple(frame.windDirectionDeg, frame.wavePeriod);
      u.uUwRipple.value.set(rip.dirX, rip.dirZ, rip.wavelength);
      const sun = refractedSunDirection([frame.sunDir.x, frame.sunDir.y, frame.sunDir.z]);
      u.uUwSunTravel.value.fromArray(sun);
    }

    // 1. Seabed (shelf only).
    this.seabedMesh.visible = draws.seabed;
    if (draws.seabed) this.updateSeabed(camX, camZ, envDepth, reefs);

    // 2. Plants, coral / rock heads, wrecks (shelf only).
    for (const m of this.plants) m.visible = draws.plants;
    for (const m of this.hards) m.visible = draws.hard;
    for (const m of this.wrecks) m.visible = draws.wrecks;
    if (draws.plants || draws.hard || draws.wrecks) {
      const moved = Math.hypot(worldX - this.floraX, worldY - this.floraY) > 10;
      this.plantDensity = frame.cinematic === true && tier === 'full' ? 2 : 1;
      const key = `${envDepth}:${this.reefVersion}:${draws.plants}:${draws.hard}:${draws.wrecks}:${this.plantDensity}:${tier}`;
      if (moved || key !== this.floraKey || Number.isNaN(this.floraX)) {
        this.floraX = worldX;
        this.floraY = worldY;
        this.floraKey = key;
        this.rebuildInstances(worldX, worldY, envDepth, draws, reefs, tier === 'full');
      }
    }

    // 3. Seabed life (full tier, shelf only), rebuilt as the camera moves.
    this.lifeMesh.visible = draws.life;
    this.lifeGlowUniform.value = reefGlow(frame.daylight, frame.glowNight ?? 0);
    if (draws.life) {
      const moved = Math.hypot(worldX - this.lifeX, worldY - this.lifeY) > 10;
      const key = `${envDepth}:${this.reefVersion}`;
      if (moved || key !== this.lifeKey || Number.isNaN(this.lifeX)) {
        this.lifeX = worldX;
        this.lifeY = worldY;
        this.lifeKey = key;
        const specs = seabedLifeNear(worldX, worldY, LIFE_RANGE, envDepth, reefs);
        this.lifeMesh.geometry.dispose();
        const floor = (x: number, y: number) => seabedDepthAt(x, y, envDepth, reefs);
        this.lifeMesh.geometry = this.pack
          ? buildLifeModels(specs, floor, this.pack, worldX, worldY)
          : buildLifeGeometry(specs, floor);
        const pieces = this.lifeMesh.geometry.userData.pieces as number;
        this.lifeSpecs = pieces;
        // Nearest first: when the cap or the vertex budget cut the list short, the last piece
        // kept marks the reach.
        const last =
          specs.length >= LIFE_CAP || pieces < specs.length ? specs[pieces - 1] : undefined;
        this.lifeFarUniform.value = last
          ? Math.min(LIFE_RANGE, Math.hypot(last.x - worldX, last.y - worldY))
          : LIFE_RANGE;
        this.reefSpecs = this.lifeMesh.geometry.userData.reefPieces as number;
      }
      this.lifeMesh.visible = this.lifeSpecs > 0;
    }

    // 4. Marine snow / bioluminescence (blue water on every tier, shelf on full).
    const bloom = Math.min(1, Math.max(0, frame.glowNight ?? 0));
    // High and Ultra: a glow night fills the speck pool (the starfield) in the same draw.
    const count = !draws.particles
      ? 0
      : tier === 'full'
        ? bloomParticles(mode === 'blue', bloom)
        : particleCount(tier, mode === 'blue');
    this.particleCountNow = count;
    this.particles.points.visible = count > 0;
    if (count > 0) {
      const bio = atm.bioStrength > 0.25;
      const gain = bio ? 0.85 : 0.5 + 1.1 * frame.daylight;
      const rad = (frame.windDirectionDeg * Math.PI) / 180;
      const drift = 0.05 + 0.012 * frame.windSpeed;
      this.particles.update({
        camera: this.camPos.copy(frame.camera.position),
        time: frame.wallT,
        count,
        box: mode === 'blue' ? 90 : 60,
        size: bio ? 0.26 : 0.17,
        color: [atm.snowTint[0] * gain, atm.snowTint[1] * gain, atm.snowTint[2] * gain],
        opacity: 0.9,
        drift: [Math.sin(rad) * drift, -Math.cos(rad) * drift],
        sunTravel: [u.uUwSunTravel.value.x, u.uUwSunTravel.value.y, u.uUwSunTravel.value.z],
        sparkle: particleSparkle(frame.daylight, atm.causticStrength, bio),
        bloom: tier === 'full' ? bloom : 0,
        camSpeed: this.cameraSpeed(frame),
        flarePts: this.flarePts,
      });
    }
  }

  private updateSeabed(
    camX: number,
    camZ: number,
    envDepth: number,
    reefs: readonly ReefSource[],
  ): void {
    const sx = Math.round(camX / SEABED_STEP) * SEABED_STEP;
    const sz = Math.round(camZ / SEABED_STEP) * SEABED_STEP;
    const key = `${sx}:${sz}:${envDepth}:${this.reefVersion}`;
    if (key === this.seabedKey) return;
    this.seabedKey = key;
    this.seabedMesh.position.set(sx, 0, sz);
    const geo = this.seabedMesh.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const col = geo.getAttribute('color') as THREE.BufferAttribute;
    const rgb = this.tmpRgb;
    for (let i = 0; i < pos.count; i++) {
      const wx = sx + pos.getX(i);
      const wz = sz + pos.getZ(i);
      const wy = -wz;
      const d = seabedDepthAt(wx, wy, envDepth, reefs);
      pos.setY(i, -d);
      seabedColor(reliefNoise(wx, wy), vertexHash(wx, wy), rgb);
      if (d < 4) {
        // Lagoon flats: pale, bright sand.
        const k = 0.25 * (1 - d / 4);
        rgb[0] += k;
        rgb[1] += k;
        rgb[2] += k * 0.7;
      }
      col.setXYZ(i, rgb[0], rgb[1], rgb[2]);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    geo.computeVertexNormals();
  }

  private rebuildInstances(
    worldX: number,
    worldY: number,
    envDepth: number,
    draws: { plants: boolean; hard: boolean; wrecks: boolean },
    reefs: readonly ReefSource[],
    full: boolean,
  ): void {
    const features = underwaterFeaturesNear(worldX, worldY, UW_FLORA_RANGE, envDepth, reefs);
    let plantIdx = 0;
    let hardIdx = 0;
    for (const m of [...this.plants, ...this.hards, ...this.wrecks]) m.count = 0;
    /** The mesh for a look: its far version on the mid tier and beyond `LOD_RANGE`. */
    const meshFor = (list: THREE.InstancedMesh[], look: number, x: number, y: number) => {
      const near = full && Math.hypot(x - worldX, y - worldY) < LOD_RANGE;
      return list[near ? look : look + list.length / 2]!;
    };
    // High and Ultra keep half the slots; Cinematic may fill them all.
    const plantCap = (MAX_PLANTS / 2) * this.plantDensity;
    const up = new THREE.Vector3(0, 1, 0);
    for (const f of features) {
      const near = Math.hypot(f.x - worldX, f.y - worldY) <= UW_FLORA_RANGE + f.spread;
      if (f.kind === 'wreck-trawler' || f.kind === 'wreck-avenger') {
        if (!draws.wrecks || this.wrecks[0]!.count >= MAX_WRECKS) continue;
        this.tmpP.set(f.x, -f.depth + 0.3, -f.y);
        this.tmpE.set(0.18, f.yaw, -0.22);
        this.tmpQ.setFromEuler(this.tmpE);
        this.tmpS.setScalar(f.scale * (f.kind === 'wreck-trawler' ? 1.4 : 1.0));
        this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
        this.put(this.wrecks[this.pack && f.kind === 'wreck-trawler' ? 1 : 0]!);
        continue;
      }
      if (!near) continue;
      const plant = f.kind === 'kelp' || f.kind === 'grass';
      if (plant ? !draws.plants : !draws.hard) continue;
      const rnd = mulberry32(f.seed);
      const n = plant ? f.count * this.plantDensity : f.count;
      for (let k = 0; k < n; k++) {
        if (plant ? plantIdx >= plantCap : hardIdx >= MAX_HARD) break;
        const r = f.spread * Math.sqrt(rnd());
        const a = rnd() * Math.PI * 2;
        const ox = f.x + Math.cos(a) * r;
        const oy = f.y + Math.sin(a) * r;
        const d = seabedDepthAt(ox, oy, envDepth, reefs);
        const sc = f.scale * (0.7 + 0.6 * rnd());
        this.tmpP.set(ox, -d - 0.05, -oy);
        if (plant) {
          this.tmpQ.setFromAxisAngle(up, rnd() * Math.PI * 2);
          if (f.kind === 'kelp') {
            // High and Ultra: kelp holdfast on rock grows tall and golden (reefLook.ts kelpLook).
            const look = kelpLook(full && reliefNoise(ox, oy) < -0.35);
            this.tmpS.set(sc, sc * (0.8 + 0.5 * rnd()) * look.scale, sc);
            this.tmpC.setHSL(0.14 + 0.1 * rnd(), 0.45 + 0.2 * rnd(), 0.3 + 0.1 * rnd());
            this.tmpC.r *= look.rgb[0];
            this.tmpC.g *= look.rgb[1];
            this.tmpC.b *= look.rgb[2];
          } else {
            this.tmpS.set(sc * 2, sc * (0.2 + 0.14 * rnd()), sc * 2);
            this.tmpC.setHSL(0.24 + 0.1 * rnd(), 0.55, 0.38 + 0.1 * rnd());
          }
          this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
          plantIdx++;
          if (this.pack) {
            // The pack's leaves are painted green: the instance colour only varies them.
            const { r, g, b } = this.tmpC;
            const lift = 1.6 / Math.max(r, g, b, 1e-3);
            this.tmpC.setRGB(
              0.55 + 0.28 * r * lift,
              0.55 + 0.28 * g * lift,
              0.55 + 0.28 * b * lift,
            );
            // Tall golden stands on rock are giant kelp; elsewhere the two kelps mix.
            const tall = this.tmpS.y > 1.45 * sc;
            const look = f.kind === 'grass' ? 2 : tall || lookRoll(f.seed, k) < 0.3 ? 0 : 1;
            this.put(meshFor(this.plants, look, ox, oy), true);
          } else this.put(this.plants[0]!, true);
        } else {
          this.tmpQ.setFromAxisAngle(up, rnd() * Math.PI * 2);
          if (f.kind === 'coral') {
            // Columns, domes and plates in reef hues.
            const tall = rnd() < 0.45;
            this.tmpS.set(
              sc * (tall ? 0.6 : 1.4),
              sc * (tall ? 2.2 : 0.8),
              sc * (tall ? 0.6 : 1.4),
            );
            const hues = [0.95, 0.03, 0.09, 0.78, 0.55, 0.62];
            this.tmpC.setHSL(hues[Math.floor(rnd() * hues.length)]!, 0.65, 0.5);
          } else {
            this.tmpS.set(sc * 2.2, sc * (0.9 + 0.8 * rnd()), sc * (1.6 + 0.8 * rnd()));
            const g = 0.3 + 0.18 * rnd();
            this.tmpC.setRGB(g, g * 0.96, g * 0.9);
          }
          hardIdx++;
          if (!this.pack) {
            this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
            this.put(this.hards[0]!, true);
            continue;
          }
          const pick = lookRoll(f.seed, k);
          let look = pick < 0.5 ? 0 : 1;
          if (f.kind === 'coral') {
            look = 2 + Math.min(4, Math.floor(pick * 5));
            // Colonies keep their proportions; pillars and thickets stand taller than domes.
            const size = sc * (0.95 + 0.4 * lookRoll(f.seed, k + 500));
            this.tmpS.set(size, size * (0.9 + 0.3 * lookRoll(f.seed, k + 900)), size);
          }
          const b = 0.85 + 0.3 * lookRoll(f.seed, k + 1300);
          const warm = 0.12 * (lookRoll(f.seed, k + 1700) - 0.5);
          this.tmpC.setRGB(b * (1 + warm), b, b * (1 - warm));
          this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
          this.put(meshFor(this.hards, look, ox, oy), true);
        }
      }
    }
    for (const m of [...this.plants, ...this.hards, ...this.wrecks]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  /** Add an instance at `tmpM`, coloured `tmpC` when asked. */
  private put(mesh: THREE.InstancedMesh, coloured = false): void {
    const i = mesh.count++;
    mesh.setMatrixAt(i, this.tmpM);
    if (coloured) mesh.setColorAt(i, this.tmpC);
  }

  dispose(): void {
    this.seabedMesh.geometry.dispose();
    this.lifeMesh.geometry.dispose();
    for (const m of [...this.plants, ...this.hards, ...this.wrecks]) {
      // The pack's geometries belong to the sprite library.
      if (!this.pack) m.geometry.dispose();
      m.dispose();
    }
    for (const m of this.mats) m.dispose();
    this.particles.dispose();
    this.object.clear();
  }
}

/**
 * Add the seabed life's motion to a material already patched by `patchUnderwaterMaterial`:
 * anemone tentacles sway and crabs scuttle, from the `aAnim` attribute and the shared wall-time
 * uniform. Its own program (define and cache key), so no other underwater material changes.
 */
function patchSeabedLife(
  material: THREE.MeshStandardMaterial,
  glow: { value: number },
  far: { value: number },
  pxPerMetre: { value: number },
): void {
  material.defines = { ...material.defines, SEABED_LIFE: '' };
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.uLifeGlow = glow;
    shader.uniforms.uLifeFar = far;
    shader.uniforms.uLifePx = pxPerMetre;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nattribute vec4 aAnim;\nattribute vec3 aGlow;\nvarying vec3 vLifeGlow;\nvarying float vLifeFade;\nuniform float uLifeFar;\nuniform float uLifePx;\n${LIFE_GLSL}`,
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'transformed += lifeMotion(aAnim, uUwTime);',
          'vLifeGlow = aGlow;',
          'float lifeKind = floor(aAnim.x + 0.001);',
          'vLifeFade = lifeFade(length(aAnim.zw - cameraPosition.xz), uLifeFar, lifeKind);',
          // Anemone tentacles (the swaying vertices of kind 3) also fade below a pixel.
          'if (abs(lifeKind - 3.0) < 0.5 && aAnim.x - lifeKind > 0.05) {',
          '  vLifeFade = min(vLifeFade, tentacleFade(distance((modelMatrix * vec4(transformed, 1.0)).xyz, cameraPosition), uLifePx));',
          '}',
        ].join('\n'),
      );
    // The reef's own light (reefLook.ts reefGlow), added after the caustics, unshadowed.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vLifeGlow;\nvarying float vLifeFade;\nuniform float uLifeGlow;',
      )
      // Distance and tentacle fade: a screen-door dither, so the mesh stays opaque and sorts as before.
      .replace(
        '#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\n' +
          'if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= vLifeFade) discard;',
      )
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\ntotalEmissiveRadiance += vLifeGlow * uLifeGlow;',
      );
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|seabed-life`;
}
