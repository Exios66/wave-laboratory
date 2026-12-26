/**
 * Underwater fauna renderer (issue #53): schools of baitfish, reef fish on the coral, kelp and
 * wreck sites, tuna, gliding rays and pulsing jellyfish.
 *
 * Placement and motion are the pure functions in `marineLifeModel.ts`; this layer owns one
 * `InstancedMesh` per look (`MARINE_LOOKS`: clownfish, tang, manta…; one draw call each) and
 * rewrites the instance matrices every frame with no allocation. The models come from the reef
 * sprite pack; until it has loaded each species is one simple shape in a few tints. Tails, wings
 * and bells animate in the vertex shader. The plan (which schools occupy which instance slots) is
 * rebuilt only when the camera has moved a fair way.
 *
 * `MARINE_BUDGET` caps the draw calls and instances per tier (lite: jellyfish only). Surfaced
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
import {
  modelsOf,
  packMaps,
  showInstances,
  type SpriteLibrary,
  type SpritePack,
} from '../scenery/sprites';
import type { SceneryFrame, SceneryLayer } from '../scenery/types';
import {
  fishPose,
  makeFishPose,
  MARINE_BUDGET,
  MARINE_LOOKS,
  MARINE_RANGE,
  marineLook,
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

/** Jelly glass: clear where it faces the eye, brighter and denser towards its edges. */
const GLASS_VERTEX = /* glsl */ `#include <project_vertex>
{
  vec3 gn = mat3(modelViewMatrix) * mat3(instanceMatrix) * normal;
  vGlass = 1.0 - abs(dot(normalize(gn), normalize(-mvPosition.xyz)));
}`;

function animate(
  mat: THREE.Material,
  kind: Wiggle,
  time: { value: number },
  freq: number,
  amp: number,
  glass = false,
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
    if (!glass) return;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGlass;')
      .replace('#include <project_vertex>', GLASS_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlass;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
  // Markings (darker or more colourful than the clear jelly) stay solid.
  float gMark = 1.0 - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
  diffuseColor.a *= mix(0.45, 1.5, smoothstep(0.1, 0.95, max(vGlass * vGlass, 0.8 * gMark)));
  diffuseColor.rgb *= 0.8 + 0.5 * vGlass;`,
      );
  };
  mat.customProgramCacheKey = () => `marine-${kind}-${freq}-${amp}${glass ? '-glass' : ''}`;
}

/** Colour maps and the self-light that keeps fish readable at depth. */
function painted(pack?: SpritePack): THREE.MeshStandardMaterialParameters {
  if (!pack) return { emissive: new THREE.Color(0x2a6580) };
  return { ...packMaps(pack), emissiveMap: pack.map, emissive: new THREE.Color(0x4a5a60) };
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
  pack?: SpritePack,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.45,
    metalness: 0,
    ...painted(pack),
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
  // Countershading: a dark back and a pale belly, as fish are coloured against the light${pack ? ' (mostly painted)' : ''}.
  float fShade = mix(${pack ? '0.8, 1.1' : '0.55, 1.25'}, smoothstep(-0.6, 0.6, vFishUp));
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
  mat.customProgramCacheKey = () => `marine-lit-${kind}-${freq}-${amp}${pack ? '-pack' : ''}`;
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
  /** Instance colours of the simple shapes: [r, g, b] bases, picked per fish. */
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

interface LookMesh {
  species: MarineSpecies;
  /** Index into `MARINE_LOOKS[species]`; null when one shape stands for them all. */
  look: number | null;
  scale: number;
  mesh: THREE.InstancedMesh;
  mat: THREE.Material;
  /** Lit standard material for the full tier (fish and rays; null for jellies). */
  lit: THREE.MeshStandardMaterial | null;
}

/** How each species swims: wiggle, frequency [rad/s] and amplitude. */
const SWIM: Record<MarineSpecies, readonly [Wiggle, number, number]> = {
  baitfish: ['tail', 11, 0.1],
  reef: ['tail', 8, 0.1],
  tuna: ['tail', 6, 0.08],
  shark: ['tail', 3.5, 0.07],
  ray: ['wing', 1.6, 0.4],
  jelly: ['bell', 1.7, 0.16],
};
const ORDER: readonly MarineSpecies[] = ['baitfish', 'reef', 'tuna', 'shark', 'ray', 'jelly'];

export class MarineLifeLayer implements SceneryLayer {
  readonly object = new THREE.Group();
  private enabled = true;
  private readonly time = { value: 0 };
  private uw: UwUniforms = createUwUniforms();
  private meshes: LookMesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private jellyMat!: THREE.MeshBasicMaterial;
  private sprites: SpriteLibrary | null = null;
  private adopted = false;
  private shadowOn = false;
  private readonly pose = makeFishPose();
  /** Next free instance of each mesh while a frame is posed. */
  private readonly slots = new Uint16Array(32);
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
    const fish = fishGeometry();
    const ray = rayGeometry();
    const jelly = jellyGeometry();
    this.geometries.push(fish, ray, jelly);
    this.build((sp) => [
      { look: null, scale: 1, geo: sp === 'jelly' ? jelly : sp === 'ray' ? ray : fish },
    ]);
  }

  /** Take the fish from here once their pack has loaded. */
  setSprites(sprites: SpriteLibrary): void {
    this.sprites = sprites;
  }

  /** One instanced mesh per shape of every species; the materials are shared within a species. */
  private build(
    shapes: (
      sp: MarineSpecies,
    ) => { look: number | null; scale: number; geo: THREE.BufferGeometry }[],
    pack?: SpritePack,
  ): void {
    const glass = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.5,
      // The water tints by depth: the sculpted bells write theirs, or they would fade as if they
      // hung at the distance of whatever is behind them.
      depthWrite: pack !== undefined,
      side: THREE.DoubleSide,
      map: pack?.map ?? null,
    });
    animate(glass, 'bell', this.time, SWIM.jelly[1], SWIM.jelly[2], pack !== undefined);
    this.jellyMat = glass;
    for (const sp of ORDER) {
      const [kind, freq, amp] = SWIM[sp];
      let mat: THREE.Material = glass;
      let lit: THREE.MeshStandardMaterial | null = null;
      if (sp !== 'jelly') {
        mat = new THREE.MeshLambertMaterial({
          ...painted(pack),
          side: kind === 'wing' ? THREE.DoubleSide : THREE.FrontSide,
        });
        animate(mat, kind, this.time, freq, amp);
        lit = litFish(kind, this.time, freq, amp, () => this.uw, pack);
      }
      for (const { look, scale, geo } of shapes(sp)) {
        // Full-tier caps are the largest (doubled on Cinematic); lower tiers use fewer slots.
        const cap = 2 * (MARINE_BUDGET.full.caps[sp] ?? 0);
        const mesh = new THREE.InstancedMesh(geo, mat, cap);
        mesh.name = `marine-${look === null ? sp : MARINE_LOOKS[sp][look]!.model}`;
        mesh.count = 0;
        mesh.visible = false;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        // Full-size colour attribute up front (count is 0 here), so the plan only rewrites it.
        mesh.instanceColor = new THREE.InstancedBufferAttribute(
          new Float32Array(cap * 3).fill(1),
          3,
        );
        this.object.add(mesh);
        this.meshes.push({ species: sp, look, scale, mesh, mat, lit });
      }
    }
  }

  /** Swap the simple shapes for the pack's fish once it is here. */
  private adoptSprites(): void {
    const pack = this.adopted ? null : this.sprites?.get('reef');
    if (!pack) return;
    this.adopted = true;
    this.clearMeshes();
    this.build(
      (sp) =>
        MARINE_LOOKS[sp].map((l, look) => ({
          look,
          scale: l.scale,
          geo: modelsOf(pack, [l.model])[0]!,
        })),
      pack,
    );
    this.setShadow(this.shadowOn);
    this.plan = null;
  }

  private clearMeshes(): void {
    for (const m of this.meshes) {
      this.object.remove(m.mesh);
      m.mesh.dispose();
      m.mat.dispose();
      m.lit?.dispose();
    }
    this.meshes = [];
  }

  /** Share the underwater scenery's caustic and shadow uniforms (call before the first render). */
  setUnderwaterUniforms(u: UwUniforms): void {
    this.uw = u;
  }

  /** Mask the fish caustics with the hull shadow while it is drawn. */
  setShadow(on: boolean): void {
    this.shadowOn = on;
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
    for (const m of this.meshes) m.mesh.count = 0;
    for (const s of this.plan.schools) {
      const pal = STYLE[s.species].palette;
      for (let i = 0; i < s.count; i++) {
        const m = this.meshOf(s, i);
        const v = 0.85 + 0.3 * unitHash(s.seed, i * 7 + 98);
        if (m.look === null) {
          const c = pal[Math.floor(unitHash(s.seed, i * 7 + 99) * pal.length) % pal.length]!;
          col.setRGB(c[0] * v, c[1] * v, c[2] * v);
        } else col.setScalar(v);
        m.mesh.setColorAt(m.mesh.count++, col);
      }
    }
    for (const m of this.meshes) {
      showInstances(m.mesh);
      if (m.mesh.instanceColor) m.mesh.instanceColor.needsUpdate = true;
    }
  }

  /** The mesh that draws fish `i` of a school. */
  private meshOf(s: SchoolSpec, i: number): LookMesh {
    const look = this.adopted ? marineLook(s, i) : null;
    return this.meshes.find((m) => m.species === s.species && m.look === look)!;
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
    this.adoptSprites();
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

    this.poseSchools(frame);
    for (const m of this.meshes) if (m.mesh.visible) m.mesh.instanceMatrix.needsUpdate = true;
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

  /** Write every fish's instance matrix for this frame, in the order the plan coloured them. */
  private poseSchools(frame: SceneryFrame): void {
    const t = frame.t;
    const cam = frame.camera.position;
    const pose = this.pose;
    let flares = 0;
    this.slots.fill(0);
    for (const s of this.plan!.schools) {
      for (let i = 0; i < s.count; i++) {
        const m = this.meshOf(s, i);
        const at = this.meshes.indexOf(m);
        const o = 16 * this.slots[at]!;
        this.slots[at]!++;
        const arr = m.mesh.instanceMatrix.array as Float32Array;
        fishPose(s, i, t, this.seabed, frame.hs, pose);
        const yaw = s.species === 'jelly' ? s.phase : pose.yaw;
        const size = pose.scale * m.scale;
        const c = Math.cos(yaw) * size;
        const sn = Math.sin(yaw) * size;
        arr[o] = c;
        arr[o + 1] = 0;
        arr[o + 2] = -sn;
        arr[o + 3] = 0;
        arr[o + 4] = 0;
        arr[o + 5] = size;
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
    this.clearMeshes();
    for (const g of this.geometries) g.dispose();
    this.object.clear();
  }
}
