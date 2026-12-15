/**
 * Distant rain curtains: grey veils of rain hanging from the cloud base to the sea 2–8 km out,
 * upwind where the showers come from. One instanced mesh of upright quads that turn to face the
 * camera about the vertical, follow it (they are far enough that parallax would not show) and
 * fade into the fog like everything else at that range. With the sun low behind the camera a
 * rainbow lies on them (sky/rainbow.ts), only as bright as the rain it falls on. In a sunny shower
 * there is rain on every side, so while a bow can show one more curtain hangs close by, opposite
 * the sun and wide enough to carry the whole arc, fading in and out with it: otherwise the bow
 * would show only when the wind happened to bring the storm's curtains from opposite the sun, and
 * then through kilometres of the shower's own murk.
 */
import * as THREE from 'three';
import type { SceneryTier } from '../scenery/types';
import { CURTAIN_CAP, curtainCount, curtainPlacement } from './rainCurtains';
import { RAINBOW_GLSL, rainbowStrength } from './rainbow';

/** How tall the curtains are: the sea up to a storm's cloud base [m]. */
const CURTAIN_HEIGHT = 1400;
/** The one curtain opposite the sun that carries the bow. */
const MAX_CURTAINS = Math.max(...Object.values(CURTAIN_CAP)) + 1;
/**
 * Where the bow's curtain hangs [m]: near enough that the fog of an 8 mm/h shower (about 5 km
 * visibility) takes a fifth of it, and wide enough (±53°) that the bow's feet (±38° for a sun 20°
 * up) fall well inside its soft sides.
 */
const BOW_CURTAIN_DISTANCE = 1200;
const BOW_CURTAIN_WIDTH = 3200;

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute float aFade;
varying vec2 vUv;
varying float vSeed;
varying float vFade;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vFade = aFade;
  vSeed = float(gl_InstanceID);
  vWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor;
uniform float uOpacity;
uniform vec3 uAntiSun;
uniform float uBow;
varying vec2 vUv;
varying float vSeed;
varying float vFade;
varying vec3 vWorld;
${RAINBOW_GLSL}
void main() {
  // Soft at both sides, densest just above the sea, thinning up into the cloud.
  float side = smoothstep(0.0, 0.3, vUv.x) * (1.0 - smoothstep(0.7, 1.0, vUv.x));
  float height = (1.0 - smoothstep(0.45, 1.0, vUv.y)) * smoothstep(0.0, 0.04, vUv.y);
  // Uneven shafts of heavier rain across the curtain.
  float x = vUv.x * 9.0 + vSeed * 3.7;
  float shafts = 0.65 + 0.2 * sin(x * 2.3) + 0.15 * sin(x * 5.1 + 1.7);
  float a = side * height * shafts * uOpacity * vFade;
  if (a < 0.003) discard;
  vec3 col = uColor;
  if (uBow > 0.0) {
    // Sunlight scattered back by the drops: the angle of this view ray from the antisolar point.
    float c = clamp(dot(normalize(vWorld - cameraPosition), uAntiSun), -1.0, 1.0);
    col += uBow * rainbowColor(degrees(acos(c)));
  }
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

export interface RainCurtainInput {
  /** Rain rate where the camera is [mm/h]. */
  rainMmH: number;
  tier: SceneryTier;
  /** Compass bearing the wind blows FROM [rad]. */
  windFromRad: number;
  camera: THREE.Camera;
  /** Scene light level, 0 (night) to 1 (bright day). */
  light: number;
  /** Direction toward the sun (Three axes), or null when the light is not the sun. */
  sunDir: THREE.Vector3 | null;
  /** Cloud cover where the camera is, 0–1. */
  cloud: number;
}

/** Brightness of the bow at full strength, against the curtain's own grey. */
const BOW_GAIN = 0.55;

export class RainCurtainLayer {
  readonly object = new THREE.Group();
  /** Fixed, so the same storm always hangs the same curtains. */
  readonly seed = 0x5eed;
  /** The rainbow's strength last frame (0 with no bow), for the renderer's stats. */
  bowStrength = 0;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly mesh: THREE.InstancedMesh;
  /** Per-curtain opacity: 1 for the storm's curtains, the bow's strength for the bow's two. */
  private readonly fade: THREE.InstancedBufferAttribute;
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.object.name = 'rain-curtains';
    // Bottom edge on the sea, centred across.
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.geometry.translate(0, 0.5, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uColor: { value: new THREE.Color(0.55, 0.58, 0.62) },
          uOpacity: { value: 0.5 },
          uAntiSun: { value: new THREE.Vector3(0, -1, 0) },
          uBow: { value: 0 },
        },
      ]),
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CURTAINS).fill(1), 1);
    this.geometry.setAttribute('aFade', this.fade);
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, MAX_CURTAINS);
    this.mesh.name = 'rain-curtains';
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.object.add(this.mesh);
  }

  update(input: RainCurtainInput): void {
    const n = curtainCount(input.rainMmH, input.tier);
    const sun = input.sunDir;
    const elevation = sun
      ? THREE.MathUtils.radToDeg(Math.asin(Math.min(1, Math.max(-1, sun.y))))
      : -90;
    this.bowStrength = n > 0 && sun ? BOW_GAIN * rainbowStrength(elevation, input.cloud) : 0;
    const uniforms = this.material.uniforms;
    uniforms.uBow!.value = this.bowStrength;
    if (sun) (uniforms.uAntiSun!.value as THREE.Vector3).copy(sun).negate().normalize();
    const bow = n > 0 && this.bowStrength > 0 && sun !== null;
    const count = n + (bow ? 1 : 0);
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    for (let i = 0; i < n; i++) {
      const p = curtainPlacement(this.seed, i, input.windFromRad);
      this.place(i, input.camera, p.bearing, p.distanceM, p.widthM, 1);
    }
    if (bow) {
      // Compass bearing of the antisolar point (north is −z, east is +x).
      const anti = Math.atan2(-sun.x, sun.z);
      const fade = this.bowStrength / BOW_GAIN;
      this.place(n, input.camera, anti, BOW_CURTAIN_DISTANCE, BOW_CURTAIN_WIDTH, fade);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.fade.needsUpdate = true;
    const k = 0.25 + 0.75 * Math.min(1, Math.max(0, input.light));
    (this.material.uniforms.uColor!.value as THREE.Color).setRGB(0.55 * k, 0.58 * k, 0.62 * k);
    this.material.uniforms.uOpacity!.value = Math.min(0.6, 0.3 + input.rainMmH / 100);
  }

  /** Stand curtain `i` at compass `bearing` [rad], `distanceM` from the camera, facing it. */
  private place(
    i: number,
    camera: THREE.Camera,
    bearing: number,
    distanceM: number,
    widthM: number,
    fade: number,
  ): void {
    const cam = camera.position;
    const dx = Math.sin(bearing) * distanceM;
    const dz = -Math.cos(bearing) * distanceM;
    // Face (local +z) back toward the camera.
    this.tmpQ.setFromAxisAngle(this.up, Math.atan2(-dx, -dz));
    this.tmpP.set(cam.x + dx, 0, cam.z + dz);
    this.tmpS.set(widthM, CURTAIN_HEIGHT, 1);
    this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
    this.mesh.setMatrixAt(i, this.tmpM);
    this.fade.setX(i, fade);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
