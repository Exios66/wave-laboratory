/**
 * Shooting stars: one thin streak drawn across the night sky while sky/meteors.ts says a meteor is
 * crossing it. A single camera-facing ribbon, placed on a sphere around the camera by its vertex
 * shader from the meteor's start and end directions, with a bright head and a tail that tapers
 * behind it. A fireball leaves a faint green train that fades over a few seconds. Additive, so it
 * only ever adds light, and kept a fixed width in pixels so it reads the same at any resolution.
 * Drawn on Medium and up.
 */
import * as THREE from 'three';
import type { SceneryTier } from '../scenery/types';
import { METEOR_SLOT_S, meteorAt, meteorsAllowed } from './meteors';

export interface MeteorInput {
  /** Wall-clock time [s]: meteors run in real time, paused or not. */
  wallT: number;
  /** Clock hour (0–24), for the rate. */
  hours: number;
  sunElevationDeg: number;
  /** Star visibility 0–1 (the sky's uStars): no meteor crosses a sky that shows no stars. */
  stars: number;
  /** Cloud cover 0–1. */
  cloud: number;
  /** Visibility [km]. */
  visibilityKm: number;
  tier: SceneryTier;
  camera: THREE.Camera;
  /** Drawing-buffer height [px], to keep the streak a fixed width on screen. */
  heightPx: number;
}

/** Share of the path behind the head that glows as the tail. */
const TAIL = 0.35;

const VERT = /* glsl */ `
uniform vec3 uFrom;
uniform vec3 uTo;
uniform float uRadius;
uniform vec2 uPx;
uniform float uWidthPx;
varying float vU;
varying float vAcross;
vec3 skyPoint(float u) {
  return cameraPosition + normalize(mix(uFrom, uTo, u)) * uRadius;
}
void main() {
  float u = position.x + 0.5;
  vU = u;
  vAcross = position.y * 2.0;
  vec4 a = projectionMatrix * viewMatrix * vec4(skyPoint(u), 1.0);
  vec4 b = projectionMatrix * viewMatrix * vec4(skyPoint(u + 0.01), 1.0);
  // The path's direction on screen, in pixels, and the normal to it.
  vec2 d = (b.xy / b.w - a.xy / a.w) / uPx;
  vec2 n = normalize(vec2(-d.y, d.x) + 1e-6);
  a.xy += n * uPx * (0.5 * uWidthPx * vAcross) * a.w;
  gl_Position = a;
}
`;

const FRAG = /* glsl */ `
#include <common>
uniform float uHead;
uniform float uGlow;
uniform float uTrain;
uniform float uAlpha;
varying float vU;
varying float vAcross;
void main() {
  float across = 1.0 - vAcross * vAcross;
  // The tail: brightest at the head, gone ${TAIL} of the path behind it.
  float behind = uHead - vU;
  float tail = behind >= 0.0 ? pow(max(0.0, 1.0 - behind / ${TAIL.toFixed(2)}), 2.0) : 0.0;
  vec3 col = vec3(1.0, 0.95, 0.85) * tail * uGlow;
  // A fireball's train: the path it has crossed, glowing green and fading.
  float crossed = step(vU, uHead);
  col += vec3(0.35, 0.9, 0.55) * crossed * uTrain;
  gl_FragColor = vec4(col * across * uAlpha, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class MeteorLayer {
  readonly object: THREE.Mesh;
  /** Fixed, so a given moment always shows the same meteor. */
  readonly seed = 0x0de7;
  private readonly geometry = new THREE.PlaneGeometry(1, 1, 16, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly uniforms: Record<string, THREE.IUniform>;
  /** The schedule slot last seen and the clock hour its rate was judged at. */
  private slot = Number.NaN;
  private slotHours = 0;

  /** Drawn this frame only to build the shader (see `warm`). */
  private warming = false;

  constructor() {
    this.uniforms = {
      uFrom: { value: new THREE.Vector3(0, 1, 0) },
      uTo: { value: new THREE.Vector3(0, 1, 0) },
      uRadius: { value: 36000 },
      uPx: { value: new THREE.Vector2(1e-3, 1e-3) },
      uWidthPx: { value: 1.5 },
      uHead: { value: 0 },
      uGlow: { value: 0 },
      uTrain: { value: 0 },
      uAlpha: { value: 0 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.object = new THREE.Mesh(this.geometry, this.material);
    this.object.name = 'meteors';
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  /** Whether a meteor is being drawn this frame. */
  get active(): boolean {
    return this.object.visible && !this.warming;
  }

  /**
   * Draws once with nothing showing (alpha 0), unless a meteor is already in the sky, so the GPU
   * builds this layer's shader now rather than on the frame the first meteor appears. The next
   * update hides it again; `active` stays false.
   */
  warm(): void {
    if (this.object.visible) return;
    this.uniforms.uAlpha!.value = 0;
    this.warming = true;
    this.object.visible = true;
  }

  update(input: MeteorInput): void {
    this.warming = false;
    this.object.visible = false;
    if (input.tier === 'lite' || !(input.stars > 0)) return;
    const allowed = meteorsAllowed(input.sunElevationDeg, input.cloud, input.visibilityKm);
    if (allowed <= 0) return;
    // Each slot is judged at the hour it was first seen: a clock change mid-flight (the rate
    // follows the hour) must neither pop a meteor in nor cut one off. Daylight still hides it.
    const slot = Math.floor(input.wallT / METEOR_SLOT_S);
    if (slot !== this.slot) {
      this.slot = slot;
      this.slotHours = input.hours;
    }
    const m = meteorAt(this.seed, input.wallT, this.slotHours);
    if (!m) return;
    const age = input.wallT - m.start;
    const head = Math.min(1, age / m.duration);
    // The head flares up and burns out over its flight.
    const glow = age < m.duration ? Math.sqrt(Math.sin(Math.PI * head)) : 0;
    const train =
      m.fireball && m.train > 0
        ? 0.25 * (age < m.duration ? head : 1 - (age - m.duration) / m.train)
        : 0;
    if (glow <= 0 && train <= 0) return;
    const u = this.uniforms;
    (u.uFrom!.value as THREE.Vector3).fromArray(m.from);
    (u.uTo!.value as THREE.Vector3).fromArray(m.to);
    const far = (input.camera as THREE.PerspectiveCamera).far ?? 40000;
    u.uRadius!.value = 0.9 * far;
    const aspect = (input.camera as THREE.PerspectiveCamera).aspect ?? 1;
    const h = Math.max(1, input.heightPx);
    (u.uPx!.value as THREE.Vector2).set(2 / (h * aspect), 2 / h);
    const width = m.fireball ? 3 : 1 + m.brightness;
    u.uWidthPx!.value = Math.max(1, width);
    u.uHead!.value = head;
    u.uGlow!.value = glow * m.brightness;
    u.uTrain!.value = Math.max(0, train);
    // Thinner than a pixel fades rather than shimmers.
    u.uAlpha!.value = allowed * Math.min(1, width);
    this.object.visible = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
