/**
 * Underwater fauna renderer (issue #53): schools of baitfish, reef fish on the coral, kelp and
 * wreck sites, tuna, gliding rays and pulsing jellyfish.
 *
 * Placement and motion are the pure functions in `marineLifeModel.ts`; this layer owns one
 * `InstancedMesh` per species (one draw call each) and rewrites the instance matrices every
 * frame with no allocation. Tails, wings and bells animate in the vertex shader. The plan (which
 * schools occupy which instance slots) is rebuilt only when the camera has moved a fair way.
 *
 * Draw-call budget (`MARINE_BUDGET`): full 6, mid 3, lite 1 (jellyfish only). Surfaced
 * (`!frame.underwater`) the group is hidden and nothing updates.
 *
 * The absorption pass fades red first, so the palettes lean blue, green and silver, with a small
 * emissive floor so fish stay readable at depth. Jellyfish glow brighter at night.
 */
import type { CoastKind } from '../../schema/experiment';
import * as THREE from 'three';
import {
  CAUSTIC_GLSL,
  createUwUniforms,
  setUnderwaterShadow,
  type UwUniforms,
} from './uwMaterials';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SceneryFrame, SceneryLayer } from '../scenery/types';
import {
  fishPose,
  makeFishPose,
  MARINE_BUDGET,
  MARINE_RANGE,
  planMarineLife,
  unitHash,
  type MarinePlan,
  type MarineSpecies,
  type ReefSite,
  type SchoolSpec,
} from './marineLifeModel';
import { reefsNear, seabedDepthAt, underwaterFeaturesNear } from './scenery';
import { realDraft, type ReefSource } from './seafloor';

/** The plan is rebuilt once the camera is this far [m] from where it was last made. */
const REPLAN_DISTANCE = 20;

type Wiggle = 'tail' | 'wing' | 'bell';

const WIGGLE_GLSL: Record<Wiggle, string> = {
  tail: /* glsl */ `
    float ph = instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
    float tailK = clamp(0.3 - position.x, 0.0, 1.0);
    transformed.z += sin(uTime * uFreq + ph - position.x * 5.0) * uAmp * tailK * tailK * 3.0;
  `,
  wing: /* glsl */ `
    float ph = instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 1.1;
    transformed.y += sin(uTime * uFreq + ph) * uAmp * abs(position.z);
  `,
  bell: /* glsl */ `
    float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
    float pulse = sin(uTime * uFreq + ph);
    float rim = smoothstep(-0.6, 0.4, position.y);
    transformed.xz *= 1.0 + uAmp * pulse * rim;
    transformed.y *= 1.0 - 0.5 * uAmp * pulse;
    transformed.xz += 0.06 * sin(uTime * 1.3 + ph + position.y * 5.0) * max(0.0, -position.y);
  `,
};

function animate(
  mat: THREE.Material,
  kind: Wiggle,
  time: { value: number },
  freq: number,
  amp: number,
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.uniforms.uFreq = { value: freq };
    shader.uniforms.uAmp = { value: amp };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform float uFreq;\nuniform float uAmp;',
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIGGLE_GLSL[kind]}`);
  };
  mat.customProgramCacheKey = () => `marine-${kind}-${freq}-${amp}`;
}

/**
 * Fish on the full tier: a lit standard material with the species' wiggle, countershading (dark
 * back, pale belly, by the world normal) and the shared caustics on the upper flanks, masked by
 * the hull shadow while it is drawn. `uw` is read when the program compiles.
 */
function litFish(
  kind: Wiggle,
  time: { value: number },
  freq: number,
  amp: number,
  uw: () => UwUniforms,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.45,
    metalness: 0,
    emissive: new THREE.Color(0x2a6580),
    side: kind === 'wing' ? THREE.DoubleSide : THREE.FrontSide,
  });
  mat.onBeforeCompile = (shader) => {
    const u = uw();
    shader.uniforms.uTime = time;
    shader.uniforms.uFreq = { value: freq };
    shader.uniforms.uAmp = { value: amp };
    shader.uniforms.uUwTime = u.uUwTime;
    shader.uniforms.uUwCaustic = u.uUwCaustic;
    shader.uniforms.uUwKd = u.uUwKd;
    shader.uniforms.uUwShadow = u.uUwShadow;
    shader.uniforms.uUwShadowMatrix = u.uUwShadowMatrix;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform float uFreq;
uniform float uAmp;
varying vec3 vUwWorld;
varying float vFishUp;`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIGGLE_GLSL[kind]}`)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
{
  vec4 fw = vec4(transformed, 1.0);
  vec3 fn = objectNormal;
  #ifdef USE_INSTANCING
    fw = instanceMatrix * fw;
    fn = mat3(instanceMatrix) * fn;
  #endif
  vUwWorld = (modelMatrix * fw).xyz;
  vFishUp = normalize(mat3(modelMatrix) * fn).y;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CAUSTIC_GLSL}\nvarying float vFishUp;`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
  // Countershading: a dark back and a pale belly, as fish are coloured against the light.
  float fShade = mix(0.55, 1.25, smoothstep(-0.6, 0.6, vFishUp));
  diffuseColor.rgb *= fShade;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  totalEmissiveRadiance *= fShade;
  {
    // The same moving caustic light as the seabed and kelp, on the upper flanks.
    float fc = uwCaustic(vUwWorld.xz * 0.28, uUwTime * 0.5);
    #ifdef UW_SHADOW
    fc *= 1.0 - uwHullShadow(vUwWorld);
    #endif
    float fFade = exp(-uUwKd.g * 2.2 * max(0.0, -vUwWorld.y));
    totalEmissiveRadiance += diffuseColor.rgb * fc * uUwCaustic * fFade * smoothstep(0.1, 0.7, vFishUp) * 0.9;
  }`,
      );
  };
  mat.customProgramCacheKey = () => `marine-lit-${kind}-${freq}-${amp}`;
  return mat;
}

function strip(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute('uv');
  return g;
}

/** Fish: lens-shaped body along +x with a tail cone behind it. Length 1. */
function fishGeometry(): THREE.BufferGeometry {
  const body = strip(new THREE.SphereGeometry(0.5, 10, 7));
  body.scale(0.9, 0.34, 0.16);
  body.translate(0.05, 0, 0);
  const tail = strip(new THREE.ConeGeometry(0.2, 0.34, 4));
  tail.rotateZ(Math.PI / 2);
  tail.scale(1, 1, 0.3);
  tail.translate(-0.55, 0, 0);
  const fin = strip(new THREE.ConeGeometry(0.1, 0.24, 3));
  fin.translate(0.0, 0.26, 0);
  const g = mergeGeometries([body, tail, fin], false)!;
  body.dispose();
  tail.dispose();
  fin.dispose();
  return g;
}

/** Ray: flattened disc, wings along z, a whip tail behind. Wingspan ~1.6. */
function rayGeometry(): THREE.BufferGeometry {
  const disc = strip(new THREE.SphereGeometry(0.5, 12, 6));
  disc.scale(0.75, 0.07, 1.6);
  const tail = strip(new THREE.ConeGeometry(0.03, 1.1, 4));
  tail.rotateZ(Math.PI / 2);
  tail.translate(-0.95, 0, 0);
  const g = mergeGeometries([disc, tail], false)!;
  disc.dispose();
  tail.dispose();
  return g;
}

/** Jellyfish: hemispherical bell (open side down) with a few trailing tentacles. */
function jellyGeometry(): THREE.BufferGeometry {
  const bell = strip(new THREE.SphereGeometry(0.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2));
  const parts: THREE.BufferGeometry[] = [bell];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const t = strip(new THREE.ConeGeometry(0.025, 1.0, 3, 4));
    t.rotateX(Math.PI);
    t.translate(0.28 * Math.cos(a), -0.5, 0.28 * Math.sin(a));
    parts.push(t);
  }
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return g;
}

interface SpeciesStyle {
  /** Instance colours: [r, g, b] bases, picked per fish. */
  palette: readonly (readonly [number, number, number])[];
}

const STYLE: Record<MarineSpecies, SpeciesStyle> = {
  baitfish: {
    palette: [
      [0.75, 0.9, 1.0],
      [0.6, 0.85, 0.95],
      [0.85, 0.95, 0.9],
    ],
  },
  reef: {
    palette: [
      [0.3, 0.8, 1.0],
      [0.4, 1.0, 0.7],
      [1.0, 0.9, 0.3],
      [0.7, 0.45, 1.0],
    ],
  },
  tuna: {
    palette: [
      [0.3, 0.5, 0.8],
      [0.35, 0.55, 0.7],
    ],
  },
  ray: {
    palette: [
      [0.4, 0.55, 0.7],
      [0.3, 0.45, 0.55],
    ],
  },
  shark: {
    palette: [
      [0.45, 0.55, 0.65],
      [0.5, 0.58, 0.6],
    ],
  },
  jelly: {
    palette: [
      [0.7, 0.85, 1.0],
      [0.9, 0.75, 1.0],
      [0.6, 1.0, 0.95],
    ],
  },
};

interface SpeciesMesh {
  species: MarineSpecies;
  mesh: THREE.InstancedMesh;
  mat: THREE.Material;
  /** Lit standard material for the full tier (fish and rays; null for jellies). */
  lit: THREE.MeshStandardMaterial | null;
  /** Schools assigned to this species in the current plan. */
  schools: SchoolSpec[];
}

export class MarineLifeLayer implements SceneryLayer {
  readonly object = new THREE.Group();
  private enabled = true;
  private readonly time = { value: 0 };
  private uw: UwUniforms = createUwUniforms();
  private readonly meshes: SpeciesMesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly jellyMat: THREE.MeshBasicMaterial;
  private readonly pose = makeFishPose();
  private readonly sites: ReefSite[] = [];
  private plan: MarinePlan | null = null;
  private planX = Number.NaN;
  private planY = Number.NaN;
  private planTier = '';
  private planCinematic = false;
  /** Water depth and island state the plan was made for (as the underwater scenery sees them). */
  private planDepth = Number.NaN;
  private planIslands = false;
  private planCoast: CoastKind = 'none';
  private planDraft = 0;
  private reefs: readonly ReefSource[] = [];
  /** Seabed under a fish, from the same depth and reefs as the scenery layer. */
  private readonly seabed = (x: number, y: number): number =>
    seabedDepthAt(x, y, this.planDepth, this.reefs);

  constructor() {
    this.object.name = 'marine-life';
    this.object.visible = false;
    const fishGeo = fishGeometry();
    const rayGeo = rayGeometry();
    const jellyGeo = jellyGeometry();
    this.geometries.push(fishGeo, rayGeo, jellyGeo);

    this.jellyMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    animate(this.jellyMat, 'bell', this.time, 1.7, 0.16);

    const lambert = (kind: Wiggle, freq: number, amp: number): THREE.MeshLambertMaterial => {
      const m = new THREE.MeshLambertMaterial({
        emissive: new THREE.Color(0x2a6580),
        side: kind === 'wing' ? THREE.DoubleSide : THREE.FrontSide,
      });
      animate(m, kind, this.time, freq, amp);
      return m;
    };

    const uw = () => this.uw;
    const fish = (kind: Wiggle, freq: number, amp: number) => ({
      mat: lambert(kind, freq, amp),
      lit: litFish(kind, this.time, freq, amp, uw),
    });
    const defs: {
      sp: MarineSpecies;
      geo: THREE.BufferGeometry;
      mat: THREE.Material;
      lit: THREE.MeshStandardMaterial | null;
    }[] = [
      { sp: 'baitfish', geo: fishGeo, ...fish('tail', 11, 0.1) },
      { sp: 'reef', geo: fishGeo, ...fish('tail', 8, 0.1) },
      { sp: 'tuna', geo: fishGeo, ...fish('tail', 6, 0.08) },
      { sp: 'shark', geo: fishGeo, ...fish('tail', 3.5, 0.07) },
      { sp: 'ray', geo: rayGeo, ...fish('wing', 1.6, 0.4) },
      { sp: 'jelly', geo: jellyGeo, mat: this.jellyMat, lit: null },
    ];
    for (const d of defs) {
      // Full-tier caps are the largest (doubled on Cinematic); lower tiers use fewer slots.
      const cap = 2 * (MARINE_BUDGET.full.caps[d.sp] ?? 0);
      const mesh = new THREE.InstancedMesh(d.geo, d.mat, cap);
      mesh.name = `marine-${d.sp}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Full-size colour attribute up front (count is 0 here), so the plan only rewrites it.
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      this.object.add(mesh);
      this.meshes.push({ species: d.sp, mesh, mat: d.mat, lit: d.lit, schools: [] });
    }
  }

  /** Share the underwater scenery's caustic and shadow uniforms (call before the first render). */
  setUnderwaterUniforms(u: UwUniforms): void {
    this.uw = u;
  }

  /** Mask the fish caustics with the hull shadow while it is drawn. */
  setShadow(on: boolean): void {
    for (const m of this.meshes) if (m.lit) setUnderwaterShadow(m.lit, on);
  }

  /** Disabling hides the layer immediately; enabling takes effect on the next update. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.object.visible = false;
  }

  /** Number of active draw calls this frame (0 when surfaced). */
  get activeDrawCalls(): number {
    if (!this.object.visible) return 0;
    let n = 0;
    for (const m of this.meshes) if (m.mesh.visible && m.mesh.count > 0) n++;
    return n;
  }

  /** Instances drawn this frame, all species. */
  get activeInstances(): number {
    if (!this.object.visible) return 0;
    let n = 0;
    for (const m of this.meshes) if (m.mesh.visible) n += m.mesh.count;
    return n;
  }

  /** Reef sites: the coral, kelp and wrecks the underwater scenery draws around the camera. */
  private gatherSites(wx: number, wy: number): void {
    this.sites.length = 0;
    for (const f of underwaterFeaturesNear(wx, wy, MARINE_RANGE, this.planDepth, this.reefs)) {
      if (f.kind === 'grass' || f.kind === 'rock') continue;
      this.sites.push({ id: f.id, x: f.x, y: f.y, seed: f.seed });
    }
  }

  private replan(
    wx: number,
    wy: number,
    tier: SceneryFrame['tier'],
    envDepth: number,
    islands: boolean,
    cinematic: boolean,
    draft: number,
    coast: CoastKind,
  ): void {
    const t = tier ?? 'full';
    this.planCinematic = cinematic;
    this.planDepth = envDepth;
    this.planIslands = islands;
    this.planDraft = draft;
    this.planCoast = coast;
    this.reefs = reefsNear(wx, wy, { islands, draft, coast });
    this.gatherSites(wx, wy);
    this.plan = planMarineLife(wx, wy, t, this.sites, cinematic);
    this.planX = wx;
    this.planY = wy;
    this.planTier = t;
    const col = new THREE.Color();
    for (const m of this.meshes) {
      m.schools.length = 0;
      m.mesh.count = this.plan.totals[m.species];
      m.mesh.visible = m.mesh.count > 0;
    }
    const slot: Partial<Record<MarineSpecies, number>> = {};
    for (const s of this.plan.schools) {
      const m = this.meshes.find((x) => x.species === s.species)!;
      m.schools.push(s);
      const pal = STYLE[s.species].palette;
      let at = slot[s.species] ?? 0;
      for (let i = 0; i < s.count; i++, at++) {
        const c = pal[Math.floor(unitHash(s.seed, i * 7 + 99) * pal.length) % pal.length]!;
        const v = 0.85 + 0.3 * unitHash(s.seed, i * 7 + 98);
        col.setRGB(c[0] * v, c[1] * v, c[2] * v);
        m.mesh.setColorAt(at, col);
      }
      slot[s.species] = at;
    }
    for (const m of this.meshes) {
      if (m.mesh.instanceColor) m.mesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Hide the layer when disabled or above water; otherwise update the visible instances.
   * Replans when the tier, Cinematic, water depth or island toggle changes, or the camera moves more than
   * 20 m horizontally.
   */
  update(frame: SceneryFrame): void {
    // Cleared every frame: hidden fish stir no bloom, and visible ones refill the points below.
    for (const p of this.flarePoints) p.set(1e6, 1e6, 1e6);
    if (!this.enabled || !frame.underwater) {
      this.object.visible = false;
      return;
    }
    this.object.visible = true;
    const cam = frame.camera.position;
    // Three.js (x, y up, z) -> world (x east, y north).
    const wx = cam.x;
    const wy = -cam.z;
    const tier = this.planFor(frame, wx, wy);

    // Lit fish on the full tier; the lower tiers keep their Lambert programs.
    for (const m of this.meshes) if (m.lit) m.mesh.material = tier === 'full' ? m.lit : m.mat;

    // Time in a bounded range keeps float precision for the shader phase.
    this.time.value = frame.wallT % 4000;
    const night = 1 - Math.min(1, Math.max(0, frame.daylight));
    const glow = 0.55 + 0.9 * night;
    this.jellyMat.color.setRGB(glow, glow, glow);
    this.jellyMat.opacity = 0.42 + 0.35 * night;

    let flares = 0;
    for (const m of this.meshes) {
      if (!m.mesh.visible) continue;
      flares = this.poseSchools(m, frame, flares);
      m.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Plan the schools again if the settings changed or the camera moved far; returns the tier. */
  private planFor(frame: SceneryFrame, wx: number, wy: number): NonNullable<SceneryFrame['tier']> {
    const tier = frame.tier ?? 'full';
    const envDepth = frame.waterDepth ?? 4000;
    const islands = frame.islands === true;
    const coast = frame.coast ?? 'none';
    const cinematic = frame.cinematic === true;
    const draft = realDraft(frame.deepestDraft ?? 0);
    if (
      this.plan === null ||
      tier !== this.planTier ||
      cinematic !== this.planCinematic ||
      envDepth !== this.planDepth ||
      islands !== this.planIslands ||
      coast !== this.planCoast ||
      draft !== this.planDraft ||
      Math.hypot(wx - this.planX, wy - this.planY) > REPLAN_DISTANCE
    ) {
      this.replan(wx, wy, tier, envDepth, islands, cinematic, draft, coast);
    }
    return tier;
  }

  /** Write one species' instance matrices for this frame; returns the flare points used so far. */
  private poseSchools(m: (typeof this.meshes)[number], frame: SceneryFrame, used: number): number {
    const t = frame.t;
    const cam = frame.camera.position;
    const pose = this.pose;
    let flares = used;
    const arr = m.mesh.instanceMatrix.array as Float32Array;
    const upright = m.species === 'jelly';
    let o = 0;
    for (const s of m.schools) {
      for (let i = 0; i < s.count; i++, o += 16) {
        fishPose(s, i, t, this.seabed, frame.hs, pose);
        const yaw = upright ? s.phase : pose.yaw;
        const c = Math.cos(yaw) * pose.scale;
        const sn = Math.sin(yaw) * pose.scale;
        arr[o] = c;
        arr[o + 1] = 0;
        arr[o + 2] = -sn;
        arr[o + 3] = 0;
        arr[o + 4] = 0;
        arr[o + 5] = pose.scale;
        arr[o + 6] = 0;
        arr[o + 7] = 0;
        arr[o + 8] = sn;
        arr[o + 9] = 0;
        arr[o + 10] = c;
        arr[o + 11] = 0;
        arr[o + 12] = pose.x;
        arr[o + 13] = -pose.depth;
        arr[o + 14] = -pose.y;
        arr[o + 15] = 1;
        if (i === 0) flares = this.noteFlare(pose.x, -pose.depth, -pose.y, cam, flares);
      }
    }
    return flares;
  }

  /**
   * The four schools nearest the camera (Three.js world, nearest first; unused slots far away):
   * where fish stir a glow night's bloom to flare (uwParticles `uFlarePts`).
   */
  readonly flarePoints: THREE.Vector3[] = Array.from(
    { length: 4 },
    () => new THREE.Vector3(1e6, 1e6, 1e6),
  );

  /** Insert a school's lead fish into the nearest-four list; returns how many slots are filled. */
  private noteFlare(x: number, y: number, z: number, cam: THREE.Vector3, filled: number): number {
    const pts = this.flarePoints;
    const d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
    let k = filled;
    while (k > 0 && pts[k - 1]!.distanceTo(cam) > d) k--;
    if (k >= 4) return filled;
    for (let j = Math.min(filled, 3); j > k; j--) pts[j]!.copy(pts[j - 1]!);
    pts[k]!.set(x, y, z);
    return Math.min(4, filled + 1);
  }

  /** Dispose the meshes, materials and geometries and remove the meshes from the group. */
  dispose(): void {
    for (const m of this.meshes) {
      m.mesh.dispose();
      m.mat.dispose();
      m.lit?.dispose();
    }
    for (const g of this.geometries) g.dispose();
    this.meshes.length = 0;
    this.object.clear();
  }
}
