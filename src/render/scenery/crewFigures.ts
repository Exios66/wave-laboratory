/**
 * Crew figures: the people of `public/models/crew.glb`, dressed, coloured and posed.
 *
 * A person is put together once from the pack's parts (an outfit, the face, hair, a beard, a hat,
 * something to carry), with skin, hair and cloth colours written into the vertices, so everyone
 * who shares a look is one instanced draw. The vertex shader then bends the arms, legs and head
 * by twelve angles per person (`Pose`). See `scripts/sprites/crew.mjs` for how a figure is rigged.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { modelsOf, packMaps, showInstances, type SpritePack } from './sprites';

// ============================================================================ poses

/**
 * Joint angles [rad]. A swing carries an arm or leg forward, a spread lifts it away from the
 * body; an elbow bends the forearm forward and a knee bends the shin back.
 */
export const JOINTS = [
  'armRSwing',
  'armRSpread',
  'armRElbow',
  'armLSwing',
  'armLSpread',
  'armLElbow',
  'legRSwing',
  'legRKnee',
  'legLSwing',
  'legLKnee',
  'headYaw',
  'headPitch',
] as const;
export type Joint = (typeof JOINTS)[number];
export type Pose = Record<Joint, number>;

export const standing = (over: Partial<Pose> = {}): Pose => ({
  armRSwing: 0.04,
  armRSpread: 0.06,
  armRElbow: 0.18,
  armLSwing: 0.04,
  armLSpread: 0.06,
  armLElbow: 0.18,
  legRSwing: 0,
  legRKnee: 0.03,
  legLSwing: 0,
  legLKnee: 0.03,
  headYaw: 0,
  headPitch: 0,
  ...over,
});

/** Hip, knee and shoulder points of the 1.8 m figure [m]. */
const HIP_Y = 0.93;
const KNEE_Y = 0.5;
const SHOULDER = { y: 1.43, z: 0.185 };
const ELBOW = { y: 1.17, z: 0.222 };
/** Where the fingers close. */
const GRIP = { x: 0.022, y: 0.79, z: 0.231 };
/** Ground covered by one full cycle (two steps) of the walk [m]. */
export const STRIDE = 1.5;

/** One moment of the walk; `phase` runs through 2π every stride. */
export function walking(phase: number): Pose {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  const lift = (x: number): number => 0.1 + 0.85 * Math.pow(Math.max(0, x), 1.4);
  return standing({
    legRSwing: 0.43 * s,
    legLSwing: -0.43 * s,
    // The leg that is coming forward lifts its foot clear.
    legRKnee: lift(c),
    legLKnee: lift(-c),
    armRSwing: -0.36 * s,
    armLSwing: 0.36 * s,
    armRElbow: 0.34 - 0.14 * s,
    armLElbow: 0.34 + 0.14 * s,
  });
}

/** Knees bent and feet apart, arms out for balance: how far each side gives as the deck moves. */
export function braced(sway: number): Pose {
  return standing({
    armRSwing: 0.45 + 0.12 * sway,
    armRSpread: 0.75 + 0.2 * sway,
    armRElbow: 0.7,
    armLSwing: 0.45 - 0.12 * sway,
    armLSpread: 0.75 - 0.2 * sway,
    armLElbow: 0.7,
    legRSwing: 0.52 + 0.1 * sway,
    legRKnee: 0.72 + 0.16 * sway,
    legLSwing: -0.12 - 0.1 * sway,
    legLKnee: 0.5 - 0.16 * sway,
    headPitch: -0.12,
  });
}

/** How far the hips drop so that the lower foot stays on the deck [m]. */
export function hipDrop(p: Pose): number {
  const reach = (swing: number, knee: number): number =>
    (HIP_Y - KNEE_Y) * Math.cos(swing) + KNEE_Y * Math.cos(swing - knee);
  return HIP_Y - Math.max(reach(p.legRSwing, p.legRKnee), reach(p.legLSwing, p.legLKnee));
}

/** Where the left hand's grip is, in the figure's own axes (what the shader does to it). */
export function leftGrip(p: Pose, out: THREE.Vector3): THREE.Vector3 {
  const bend = (x: number, y: number, y0: number, a: number): [number, number] => {
    const d = y - y0;
    return [x * Math.cos(a) - d * Math.sin(a), y0 + x * Math.sin(a) + d * Math.cos(a)];
  };
  let [x, y] = bend(GRIP.x, GRIP.y, ELBOW.y, p.armLElbow);
  const c = Math.cos(p.armLSpread);
  const s = Math.sin(p.armLSpread);
  // Lift away from the body first, then swing.
  const dy = y - SHOULDER.y;
  const dz = GRIP.z - SHOULDER.z;
  y = SHOULDER.y + dy * c + dz * s;
  const z = SHOULDER.z + dz * c - dy * s;
  [x, y] = bend(x, y, SHOULDER.y, p.armLSwing);
  return out.set(x, y, -z);
}

const POSING = /* glsl */ `
attribute vec3 aRig;
attribute vec4 aPose0;
attribute vec4 aPose1;
attribute vec4 aPose2;
vec3 swingZ(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z);
}
vec3 spreadX(vec3 v, float side, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x, v.y * c + side * v.z * s, v.z * c - side * v.y * s);
}
// Move a point (w = 1) or turn a direction (w = 0) with the body part it belongs to.
vec3 posed(vec3 v, float w) {
  float part = floor(aRig.x * 5.0 + 0.5);
  if (part < 0.5) return v;
  if (part < 1.5) {
    vec3 at = vec3(-0.01, 1.52, 0.0) * w;
    v = swingZ(v - at, aPose2.w);
    float c = cos(aPose2.z);
    float s = sin(aPose2.z);
    return at + vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s);
  }
  if (part < 3.5) {
    bool right = part < 2.5;
    float side = right ? 1.0 : -1.0;
    vec3 a = right ? aPose0.xyz : vec3(aPose0.w, aPose1.xy);
    vec3 elbow = vec3(0.0, ${ELBOW.y}, 0.0) * w;
    vec3 shoulder = vec3(0.0, ${SHOULDER.y}, side * ${SHOULDER.z}) * w;
    v = elbow + swingZ(v - elbow, a.z * aRig.y);
    return shoulder + swingZ(spreadX(v - shoulder, side, a.y), a.x);
  }
  vec2 a = part < 4.5 ? aPose1.zw : aPose2.xy;
  vec3 knee = vec3(0.0, ${KNEE_Y}, 0.0) * w;
  vec3 hip = vec3(0.0, ${HIP_Y}, 0.0) * w;
  v = knee + swingZ(v - knee, -a.y * aRig.y);
  return hip + swingZ(v - hip, a.x);
}`;

/** Faces and cloth keep some colour against the light, and a lantern lights whoever holds it. */
function lightPeople(shader: { vertexShader: string; fragmentShader: string }): void {
  poseVertices(shader);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aLamp;\nvarying float vLamp;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLamp = aLamp;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vLamp;')
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
totalEmissiveRadiance = diffuseColor.rgb * (totalEmissiveRadiance + vLamp * vec3(0.42, 0.25, 0.11));`,
    );
}

function poseVertices(shader: { vertexShader: string }): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${POSING}`)
    .replace(
      '#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\nobjectNormal = posed(objectNormal, 0.0);',
    )
    .replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\ntransformed = posed(transformed, 1.0);',
    );
}

// ============================================================================ looks

/** One person: the pack's parts they are made of, and their colours. */
export interface CrewLook {
  parts: readonly string[];
  skin: string;
  hair: string;
  top: string;
  legs: string;
  hat: string;
}

/** The parts merged into one figure, its colours written into the vertices. */
export function dress(pack: SpritePack, look: CrewLook): THREE.BufferGeometry {
  const tints = ['#ffffff', look.skin, look.hair, look.top, look.legs, look.hat].map(
    (c) => new THREE.Color(c),
  );
  const parts = modelsOf(pack, look.parts).map((src) => {
    const g = src.clone();
    const rig = g.getAttribute('aRig');
    const color = new Float32Array(rig.count * 3);
    for (let i = 0; i < rig.count; i++) tints[Math.round(rig.getZ(i) * 5)]!.toArray(color, 3 * i);
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    return g;
  });
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  if (!merged) throw new Error(`crew parts do not fit together: ${look.parts.join(', ')}`);
  return merged;
}

// ============================================================================ drawing

/** A soft dark spot, so that people stand on the deck on tiers without shadow maps too. */
function footShade(): THREE.DataTexture {
  const n = 32;
  const d = new Uint8Array(4 * n * n);
  for (let i = 0; i < n * n; i++) {
    const r = Math.hypot((i % n) + 0.5 - n / 2, Math.floor(i / n) + 0.5 - n / 2) / (n / 2);
    d[4 * i + 3] = 255 * Math.pow(Math.max(0, 1 - r), 1.5);
  }
  const t = new THREE.DataTexture(d, n, n);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Room for people sharing one look (every crew of the same kind deals from the same looks). */
const ROOM = 16;

interface Troupe {
  mesh: THREE.InstancedMesh;
  pose: readonly THREE.InstancedBufferAttribute[];
  lamp: THREE.InstancedBufferAttribute;
}

/** Draws posed people, one instanced mesh per look. Call `begin`, `add` for each, then `end`. */
export class CrewFigures {
  readonly object = new THREE.Group();
  private readonly troupes = new Map<string, Troupe>();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly depth = new THREE.MeshDepthMaterial();
  private readonly lanternMaterial: THREE.MeshStandardMaterial;
  private readonly lanterns: THREE.InstancedMesh;
  private readonly shadeMap = footShade();
  private readonly shadeMaterial = new THREE.MeshBasicMaterial({
    map: this.shadeMap,
    color: 0x000000,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly shades: THREE.InstancedMesh;

  constructor(private readonly pack: SpritePack) {
    this.object.name = 'crew';
    this.material = new THREE.MeshStandardMaterial({
      ...packMaps(pack),
      vertexColors: true,
      roughness: 0.82,
      metalness: 0,
      emissive: 0xffffff,
    });
    this.material.onBeforeCompile = lightPeople;
    this.material.customProgramCacheKey = () => 'crew-figure';
    this.depth.onBeforeCompile = poseVertices;
    this.depth.customProgramCacheKey = () => 'crew-figure-depth';
    this.lanternMaterial = new THREE.MeshStandardMaterial({
      ...packMaps(pack),
      emissiveMap: pack.map,
      emissive: 0xffb050,
      emissiveIntensity: 0,
      roughness: 0.5,
      metalness: 0,
    });
    this.lanterns = this.instanced(modelsOf(pack, ['lantern'])[0]!, this.lanternMaterial);
    this.lanterns.name = 'crew-lanterns';
    const spot = new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2);
    this.shades = this.instanced(spot, this.shadeMaterial, 4 * ROOM);
    this.shades.name = 'crew-shades';
    this.shades.castShadow = false;
    this.shades.receiveShadow = false;
  }

  begin(daylight: number, night: number): void {
    for (const t of this.troupes.values()) t.mesh.count = 0;
    this.lanterns.count = 0;
    this.shades.count = 0;
    this.lanternMaterial.emissiveIntensity = 2.2 * night;
    this.material.emissiveIntensity = 0.02 + 0.1 * daylight;
  }

  /**
   * Set who can appear: a mesh is made for each look, and those of looks no longer here are freed.
   * People with the same key wear the same thing.
   */
  cast(looks: ReadonlyMap<string, () => CrewLook>): void {
    for (const [key, { mesh }] of this.troupes) {
      if (looks.has(key)) continue;
      this.object.remove(mesh);
      mesh.geometry.dispose();
      mesh.dispose();
      this.troupes.delete(key);
    }
    for (const [key, look] of looks)
      if (!this.troupes.has(key)) this.troupes.set(key, this.troupe(look()));
  }

  /**
   * @param key the person's look, one of those given to `cast`.
   * @param lamp how strongly their own lantern lights them, 0–1.
   */
  add(key: string, at: THREE.Matrix4, pose: Pose, lamp = 0): void {
    const t = this.troupes.get(key);
    if (!t) return;
    const n = t.mesh.count;
    if (n >= ROOM) return;
    t.mesh.setMatrixAt(n, at);
    for (let j = 0; j < JOINTS.length; j++)
      (t.pose[j >> 2]!.array as Float32Array)[4 * n + (j & 3)] = pose[JOINTS[j]!];
    t.lamp.setX(n, lamp);
    t.mesh.count = n + 1;
  }

  /** @param at where the feet are, on the deck. */
  addShade(at: THREE.Matrix4): void {
    if (this.shades.count < 4 * ROOM) this.shades.setMatrixAt(this.shades.count++, at);
  }

  addLantern(at: THREE.Matrix4): void {
    if (this.lanterns.count < ROOM) this.lanterns.setMatrixAt(this.lanterns.count++, at);
  }

  end(): void {
    for (const t of this.troupes.values()) {
      showInstances(t.mesh);
      if (t.mesh.count === 0) continue;
      t.mesh.instanceMatrix.needsUpdate = true;
      for (const a of t.pose) a.needsUpdate = true;
      t.lamp.needsUpdate = true;
    }
    for (const m of [this.lanterns, this.shades]) {
      showInstances(m);
      m.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const { mesh } of this.troupes.values()) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.troupes.clear();
    // The lantern's geometry and the atlases belong to the pack.
    this.lanterns.dispose();
    this.shades.geometry.dispose();
    this.shades.dispose();
    this.shadeMaterial.dispose();
    this.shadeMap.dispose();
    this.material.dispose();
    this.depth.dispose();
    this.lanternMaterial.dispose();
    this.object.clear();
  }

  private troupe(look: CrewLook): Troupe {
    const geometry = dress(this.pack, look);
    const perPerson = (name: string, size: number): THREE.InstancedBufferAttribute => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(size * ROOM), size);
      a.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    };
    const pose = [0, 1, 2].map((k) => perPerson(`aPose${k}`, 4));
    const lamp = perPerson('aLamp', 1);
    const mesh = this.instanced(geometry, this.material);
    mesh.name = 'crew-figure';
    mesh.customDepthMaterial = this.depth;
    return { mesh, pose, lamp };
  }

  private instanced(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    room = ROOM,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, room);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Instances span every vessel, and people are decoration: never culled as one, never picked.
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    this.object.add(mesh);
    return mesh;
  }
}
