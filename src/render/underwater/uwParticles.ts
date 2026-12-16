/**
 * Drifting marine snow and night bioluminescent plankton: one `Points` draw. Positions are wrapped
 * around the camera in world space in the vertex shader, so the particles hang in the water and
 * stream past as the camera swims, instead of riding along with it. They sink slowly and drift
 * with the current. The specks write depth (alpha-tested discs) so the absorption pass fogs each
 * one by its own distance rather than by whatever lies behind it.
 */
import * as THREE from 'three';
import { mulberry32 } from '../../core/rng';
import { HULL_SHADOW_GLSL } from './hullShadow';
import { BLOOM_HUE_GLSL, NEBULA_NOISE_GLSL } from './reefLook';
import { SURFACE_LIGHT_GLSL } from './uwMaterials';

export const PARTICLE_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uCam;
uniform float uTime;
uniform float uBox;
uniform float uSize;
uniform vec2 uDrift;
varying float vFade;
#ifdef UW_PARTICLE_DETAIL
uniform vec3 uSunTravel;
uniform float uSparkle;
uniform float uLightTime;
varying float vBright;
// Glow nights (reefLook.ts): bloom strength, camera speed [m/s] and the nearest fish schools.
uniform float uBloom;
uniform float uCamSpeed;
uniform vec3 uFlarePts[4];
varying vec3 vHue;
${BLOOM_HUE_GLSL}
${NEBULA_NOISE_GLSL}
${SURFACE_LIGHT_GLSL}
#ifdef UW_SHADOW
${HULL_SHADOW_GLSL}
#endif
#endif
void main() {
  float sink = 0.05 + 0.1 * aSeed.w;
  // A near layer in a tighter box gives strong parallax; the far layer fills the distance.
  float box = aSeed.w > 0.55 ? uBox * 0.4 : uBox;
  vec3 w = aSeed.xyz * box + vec3(uDrift.x * (0.6 + aSeed.w), -sink, uDrift.y * (0.6 + aSeed.w)) * uTime;
  vec3 rel = mod(w - uCam + box * 0.5, box) - box * 0.5;
  vec3 world = uCam + rel;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = length(rel);
  float sz = uSize * (0.5 + aSeed.w);
#ifdef UW_PARTICLE_DETAIL
  // Each speck its own size (0.6–1.6×) and brightness (0.5–1.2×).
  float h1 = fract(aSeed.x * 37.13 + aSeed.z * 11.71);
  float h2 = fract(aSeed.y * 23.57 + aSeed.x * 5.31);
  sz *= 0.6 + h1;
  vBright = 0.5 + 0.7 * h2;
  // Inside a lit shaft (the surface patch the sun reaches it through is bright, and no hull is in
  // the way) a speck catches the sun: up to 3× brighter.
  vec3 q = world - uSunTravel * (world.y / uSunTravel.y);
  float lit = surfaceLight(q.xz, uLightTime);
  #ifdef UW_SHADOW
  lit *= 1.0 - uwHullShadow(world);
  #endif
  vBright *= 1.0 + 2.0 * uSparkle * lit;
  // Glow nights: each speck one of the bloom's hues, gathered into drifting nebulae about 25 m
  // across, and flaring where the water is stirred: around a moving camera and the fish schools.
  vHue = uwBloomHue(fract(aSeed.z * 41.37 + aSeed.y * 7.19));
  if (uBloom > 0.001) {
    float neb = smoothstep(0.45, 0.8, uwnNoise(world / 25.0 + vec3(0.0, 0.0, uTime * 0.01)));
    float flare = clamp(uCamSpeed / 2.0, 0.0, 1.0) * exp(-dist / 4.0);
    for (int i = 0; i < 4; i++) flare = max(flare, exp(-length(world - uFlarePts[i]) / 4.0));
    vBright *= (1.0 + 3.0 * uBloom * neb) * (1.0 + 2.0 * uBloom * flare);
  }
  gl_PointSize = clamp(sz * 420.0 / max(0.4, -mv.z), 1.5, 9.0);
#else
  gl_PointSize = clamp(sz * 420.0 / max(0.4, -mv.z), 1.5, 7.0);
#endif
  // Fade at the edge of the box, and above the surface.
  vFade = (1.0 - smoothstep(box * 0.32, box * 0.5, dist)) * step(world.y, -0.3);
}
`;

export const PARTICLE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vFade;
#ifdef UW_PARTICLE_DETAIL
varying float vBright;
uniform float uBloom;
varying vec3 vHue;
#endif
void main() {
  float d = length(gl_PointCoord - 0.5);
#ifdef UW_PARTICLE_DETAIL
  // Round, soft-centred specks: a smooth radial falloff, alpha-tested only at the rim so each one
  // still writes depth (the absorption pass fogs it by its own distance).
  float a = exp(-d * d * 14.0) * vFade * uOpacity;
  if (a < 0.08) discard;
  gl_FragColor = vec4(mix(uColor, vHue, uBloom) * vBright * (0.35 + 1.1 * a), 1.0);
#else
  float a = (1.0 - smoothstep(0.18, 0.5, d)) * vFade * uOpacity;
  if (a < 0.12) discard;
  gl_FragColor = vec4(uColor * (0.55 + 0.9 * a), 1.0);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * How strongly marine snow sparkles in the lit shafts, 0–1: daylight times the caustic strength,
 * and none while the night plankton glows (it is its own light).
 */
export function particleSparkle(daylight: number, caustic: number, bio: boolean): number {
  if (bio) return 0;
  return Math.min(1, Math.max(0, daylight * caustic));
}

/** Where an unused flare point sits: far beyond any speck. */
const FAR = new THREE.Vector3(1e6, 1e6, 1e6);

export class MarineParticles {
  readonly points: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry = new THREE.BufferGeometry();

  constructor(readonly capacity: number) {
    const seed = new Float32Array(capacity * 4);
    const rnd = mulberry32(0x5a0bc1);
    for (let i = 0; i < seed.length; i++) seed[i] = rnd();
    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(capacity * 3), 3),
    );
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uBox: { value: 70 },
        uSize: { value: 0.3 },
        uDrift: { value: new THREE.Vector2(0.12, 0.05) },
        uColor: { value: new THREE.Color(0.6, 0.75, 0.8) },
        uOpacity: { value: 0.8 },
        uSunTravel: { value: new THREE.Vector3(0, -1, 0) },
        uSparkle: { value: 0 },
        uLightTime: { value: 0 },
        uUwShadow: { value: null },
        uUwShadowMatrix: { value: new THREE.Matrix4() },
        uBloom: { value: 0 },
        uCamSpeed: { value: 0 },
        uFlarePts: { value: Array.from({ length: 4 }, () => FAR.clone()) },
      },
      transparent: false,
      depthWrite: true,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = 'underwater-particles';
    this.points.frustumCulled = false;
  }

  /** `count` of the pool in use (a tier knob), the wrap box edge [m] and the look. */
  update(opts: {
    camera: THREE.Vector3;
    time: number;
    count: number;
    box: number;
    size: number;
    color: readonly [number, number, number];
    opacity: number;
    drift: readonly [number, number];
    /** Refracted sun travel direction (unit, y-up). */
    sunTravel: readonly [number, number, number];
    /** Shaft sparkle 0–1 (`particleSparkle`); 0 at night. */
    sparkle: number;
    /** Glow-night strength 0–1 (full tier); omitted: 0. */
    bloom?: number;
    /** Camera speed [m/s]: a moving diver stirs the bloom to flare. */
    camSpeed?: number;
    /** Up to four points (Three.js world) where fish stir the bloom; omitted: none. */
    flarePts?: readonly THREE.Vector3[];
  }): void {
    const u = this.material.uniforms;
    (u.uCam!.value as THREE.Vector3).copy(opts.camera);
    u.uTime!.value = opts.time;
    u.uBox!.value = opts.box;
    u.uSize!.value = opts.size;
    (u.uDrift!.value as THREE.Vector2).set(opts.drift[0], opts.drift[1]);
    (u.uColor!.value as THREE.Color).setRGB(opts.color[0], opts.color[1], opts.color[2]);
    u.uOpacity!.value = opts.opacity;
    (u.uSunTravel!.value as THREE.Vector3).fromArray(opts.sunTravel);
    u.uSparkle!.value = opts.sparkle;
    u.uBloom!.value = opts.bloom ?? 0;
    u.uCamSpeed!.value = opts.camSpeed ?? 0;
    const pts = u.uFlarePts!.value as THREE.Vector3[];
    for (let i = 0; i < 4; i++) pts[i]!.copy(opts.flarePts?.[i] ?? FAR);
    // The god-ray pass runs its shafts on this clock: the sparkle must line up with them.
    u.uLightTime!.value = performance.now() / 1000;
    this.geometry.setDrawRange(0, Math.min(this.capacity, Math.max(0, opts.count)));
  }

  /** Per-speck size and brightness and the shaft sparkle (High and up). */
  setDetail(on: boolean): void {
    this.toggle('UW_PARTICLE_DETAIL', on);
  }

  /** Keep the sparkle out of the hull's shadow (`HullShadow`), or stop testing (null). */
  setShadow(shadow: { texture: THREE.Texture; matrix: THREE.Matrix4 } | null): void {
    const u = this.material.uniforms;
    if (shadow) {
      u.uUwShadow!.value = shadow.texture;
      (u.uUwShadowMatrix!.value as THREE.Matrix4).copy(shadow.matrix);
    }
    this.toggle('UW_SHADOW', shadow !== null);
  }

  private toggle(define: string, on: boolean): void {
    const defines = this.material.defines;
    if (define in defines === on) return;
    if (on) defines[define] = '';
    else delete defines[define];
    this.material.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
