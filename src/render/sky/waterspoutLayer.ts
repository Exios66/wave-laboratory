/**
 * A waterspout under a squall: one open cylinder, shaped in the vertex shader into a slender,
 * gently bending funnel from the cloud base down to the sea, where it flares into a sheath of
 * spray. It reaches down from the cloud as it forms, twists slowly, drifts with the wind from
 * where it formed and thins away as it dissolves. A dark grey rope against the brighter sky
 * beneath the squall, nearly opaque at its edges, with paler spray at its foot; fogged like the
 * rest of the distance. It needs a squall where it stands, not where the camera is: from inside
 * the squall's downpour a spout 1.5–4 km off would be lost in the rain, so spouts are seen, as at
 * sea, from the clearer air ahead of or behind a squall line. Visual only; High and up.
 */
import * as THREE from 'three';
import type { SceneryTier } from '../scenery/types';
import { easeSpoutGate, GATE_OPEN_S, spoutAt, spoutPhase } from './waterspout';

export interface WaterspoutInput {
  /** Sim time [s]. */
  t: number;
  /** Frame time [s]; a step that is not a finite positive time holds the gate where it is. */
  dt: number;
  /**
   * The weather can bring squalls (false after switching to one without, such as Calm): a
   * standing spout then dissolves over {@link GATE_OPEN_S} on `wallDt`, paused or not, instead of
   * outliving a squall that has passed. Leave it out for weather with squalls.
   */
  squalls?: boolean;
  /**
   * Real seconds since the last frame (uncapped, so the dissolve ends on time at any frame rate),
   * which run while paused; used only when `squalls` is false.
   */
  wallDt?: number;
  /** spoutGate() for the weather at a point of the sea (Three x and z [m]), 0–1. */
  gateAt: (x: number, z: number) => number;
  /** Compass bearing the wind blows FROM [rad]. */
  windFromRad: number;
  /** Wind speed [m/s]. */
  windSpeed: number;
  camera: THREE.Camera;
  tier: SceneryTier;
  /** Scene light level, 0 (night) to 1 (bright day). */
  light: number;
}

/** Height of the cloud base under a squall's overcast [m] (sky/clouds.ts cloudDeck at 0.85+). */
const CLOUD_BASE = 600;
/** The funnel drifts with its parent cloud, a little slower than the surface wind. */
const DRIFT = 0.6;

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
uniform float uTime;
uniform float uTwist;
varying float vH;
varying float vAngle;
varying vec3 vNormal;
varying vec3 vWorld;
void main() {
  float h = position.y;
  float a = atan(position.z, position.x);
  vH = h;
  vAngle = a + uTwist * uTime + h * 5.0;
  // A thin rope (8 m) that flares into the cloud above and into a spray sheath (60 m) at the sea.
  float r = mix(60.0, 8.0, smoothstep(0.0, 0.08, h));
  r *= 1.0 + 4.0 * smoothstep(0.82, 1.0, h);
  // The funnel bends a little, more higher up, and the bend wanders.
  vec2 bend = vec2(sin(h * 2.6 + uTime * 0.05), cos(h * 2.1 + uTime * 0.04)) * 35.0 * h;
  // The object's scale on y is the height; the radius and bend are in metres already.
  vec3 origin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float height = (modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).y;
  vec3 world = origin + vec3(cos(a) * r + bend.x, h * height, sin(a) * r + bend.y);
  vWorld = world;
  vNormal = vec3(cos(a), 0.0, sin(a));
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor;
uniform float uAlpha;
uniform float uReach;
varying float vH;
varying float vAngle;
varying vec3 vNormal;
varying vec3 vWorld;
void main() {
  vec3 v = normalize(cameraPosition - vWorld);
  float facing = abs(dot(normalize(vNormal), v));
  // Seen through more wall at the edges, but soft right at the silhouette.
  float wall = smoothstep(0.0, 0.3, facing) * (0.65 + 0.35 * (1.0 - facing));
  // Spiral bands of denser condensation, wound by the twist.
  float bands = 0.75 + 0.25 * sin(vAngle * 3.0 + vH * 30.0);
  // Fades into the cloud at the top; the spray sheath at the foot is paler and thinner.
  float top = 1.0 - smoothstep(0.85, 1.0, vH);
  float sheath = 1.0 - smoothstep(0.0, 0.08, vH);
  float a = wall * bands * top * mix(1.0, 0.5, sheath) * uAlpha;
  // While forming it hangs from the cloud: the lower end is still open air.
  a *= max(smoothstep(1.0 - uReach, 1.0 - uReach + 0.06, vH), step(0.999, uReach));
  if (a < 0.003) discard;
  // A dark rope against the brighter sky beneath the squall; white-grey spray at the sea.
  vec3 col = uColor * mix(1.0, 3.5, sheath);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

export class WaterspoutLayer {
  readonly object: THREE.Mesh;
  /** Fixed, so the same squall always raises the same spouts. */
  readonly seed = 0x5b07;
  private readonly geometry: THREE.CylinderGeometry;
  private readonly material: THREE.ShaderMaterial;
  /** The spout the anchor belongs to (its start time), and where it formed. */
  private anchorStart = Number.NaN;
  private readonly anchor = new THREE.Vector3();
  /** Drift so far (Three x, z [m]) and the sim time it was brought up to. */
  private readonly drift = new THREE.Vector2();
  private driftT = 0;
  /** The gate at the spout, eased: open over 5 s, closed over 90 s, or 5 s once squalls are off. */
  private eased = 0;

  /** Drawn this frame only to build the shader (see `warm`). */
  private warming = false;

  constructor() {
    // Unit height, standing on y = 0; the shader sets the radius.
    this.geometry = new THREE.CylinderGeometry(1, 1, 1, 20, 40, true);
    this.geometry.translate(0, 0.5, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uColor: { value: new THREE.Color(0.16, 0.17, 0.19) },
          uAlpha: { value: 0 },
          uTime: { value: 0 },
          uTwist: { value: 0.5 },
          uReach: { value: 1 },
        },
      ]),
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.object = new THREE.Mesh(this.geometry, this.material);
    this.object.name = 'waterspout';
    // The shader moves the vertices, so the geometry's own bounds are no guide.
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  /** The eased gate at the current spout (0–1). */
  get gate(): number {
    return this.eased;
  }

  /** Whether a spout is being drawn this frame. */
  get active(): boolean {
    return this.object.visible && !this.warming;
  }

  /**
   * Draws once with nothing showing (alpha 0), unless a spout is already in the sky, so the GPU
   * builds this layer's shader now rather than on the frame the first spout appears. The next
   * update hides it again; `active` stays false.
   */
  warm(): void {
    if (this.object.visible) return;
    this.material.uniforms.uAlpha!.value = 0;
    this.warming = true;
    this.object.visible = true;
  }

  update(input: WaterspoutInput): void {
    this.warming = false;
    this.object.visible = false;
    const s = spoutAt(this.seed, input.t);
    const phase = s ? spoutPhase(s, input.t) : 0;
    let target = 0;
    if (s && phase > 0) {
      if (s.start !== this.anchorStart) {
        // It forms where the camera then was plus its bearing and distance, and stays there.
        const cam = input.camera.position;
        this.anchorStart = s.start;
        this.anchor.set(
          cam.x + Math.sin(s.bearingRad) * s.distanceM,
          0,
          cam.z - Math.cos(s.bearingRad) * s.distanceM,
        );
        this.eased = 0;
        // Seen first part-way through its life: as if the wind of the moment had blown since.
        this.drift.set(0, 0);
        this.driftT = s.start;
      }
      // Downwind is opposite the bearing the wind blows from. The drift adds up step by step in
      // sim time, so a new wind (or the camera moving to where the wind differs) steers it from
      // where it stands rather than moving it along its whole path, and a paused clock holds it.
      const step = DRIFT * input.windSpeed * Math.max(0, input.t - this.driftT);
      this.driftT = Math.max(this.driftT, input.t);
      const dx = -Math.sin(input.windFromRad) * step;
      const dz = Math.cos(input.windFromRad) * step;
      if (Number.isFinite(dx) && Number.isFinite(dz)) {
        this.drift.x += dx;
        this.drift.y += dz;
      }
      this.object.position.set(this.anchor.x + this.drift.x, 0, this.anchor.z + this.drift.y);
      target = input.gateAt(this.object.position.x, this.object.position.z);
    }
    this.eased =
      input.squalls === false
        ? easeSpoutGate(this.eased, 0, input.wallDt ?? input.dt, GATE_OPEN_S)
        : easeSpoutGate(this.eased, target, input.dt);
    // `!(gate > 0)` also turns away a gate that is not a number.
    if (!s || phase <= 0 || input.tier !== 'full' || !(this.eased > 0)) return;
    this.object.scale.set(1, CLOUD_BASE, 1);
    const u = this.material.uniforms;
    const age = (input.t - s.start) / s.life;
    u.uReach!.value = Math.min(1, age / 0.3);
    u.uTime!.value = input.t - s.start;
    u.uTwist!.value = s.twist;
    u.uAlpha!.value = 0.85 * phase * Math.min(1, this.eased);
    const k = 0.3 + 0.7 * Math.min(1, Math.max(0, input.light));
    (u.uColor!.value as THREE.Color).setRGB(0.16 * k, 0.17 * k, 0.19 * k);
    this.object.visible = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
