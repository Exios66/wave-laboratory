/**
 * Absorption fog for the whole scene while the camera is under the sea. It reads the HDR target
 * and its depth texture, rebuilds the distance each pixel's ray travelled through the water and
 * applies c · T + inscatter · (1 − T) with T = exp(−K_d · d) per channel (red goes first in
 * clear water, blue in turbid coastal water). Pixels that never hit anything (the sky dome,
 * which writes no depth) sit at the far plane and fade fully to the in-scatter colour.
 *
 * It also grades the colour with depth (saturation falls, the tint follows the water's own K_d) and,
 * on the full tier, marches the view ray through the water to add volumetric god rays: shafts of
 * sunlight refracted into the sea and focused by the wave facets above (`uRays` > 0).
 *
 * The depth-to-distance maths mirrors `linearizeReversedDepth` / `linearizeDepth`.
 */
import * as THREE from 'three';
import type { WebGLRenderer } from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { HULL_SHADOW_GLSL } from './hullShadow';
import { NEBULA_NOISE_GLSL, NEBULA_VEIL_GLSL, type VividGrade } from './reefLook';
import { depthGrade } from './seafloor';
import { SURFACE_LIGHT_GLSL } from './uwMaterials';

export const UnderwaterShader = {
  name: 'UnderwaterShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uNear: { value: 0.2 },
    uFar: { value: 40000 },
    uReversed: { value: 1 },
    uTanHalf: { value: new THREE.Vector2(1, 1) },
    uKd: { value: new THREE.Vector3(0.245, 0.052, 0.02) },
    uInscatter: { value: new THREE.Vector3(0.01, 0.05, 0.1) },
    uTime: { value: 0 },
    uShafts: { value: 0.25 },
    uSat: { value: 1 },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uRays: { value: 0 },
    uSunTravel: { value: new THREE.Vector3(0, -1, 0) },
    uCamPos: { value: new THREE.Vector3() },
    uCamRight: { value: new THREE.Vector3(1, 0, 0) },
    uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
    uUwShadow: { value: null as THREE.Texture | null },
    uUwShadowMatrix: { value: new THREE.Matrix4() },
    uAo: { value: null as THREE.Texture | null },
    uVGain: { value: new THREE.Vector3(1, 1, 1) },
    uVNear: { value: 15 },
    uVSat: { value: 1 },
    uVVeilSat: { value: 1 },
    uVShallow: { value: new THREE.Vector3(0.1, 0.78, 0.82) },
    uVShallowMix: { value: 0 },
    uVGlow: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float uNear;
    uniform float uFar;
    uniform float uReversed;
    uniform vec2 uTanHalf;
    uniform vec3 uKd;
    uniform vec3 uInscatter;
    uniform float uTime;
    uniform float uShafts;
    uniform float uSat;
    uniform vec3 uTint;
    uniform float uRays;
    uniform vec3 uSunTravel;
    uniform vec3 uCamPos;
    uniform vec3 uCamRight;
    uniform vec3 uCamUp;
    uniform vec3 uCamFwd;
    varying vec2 vUv;
    #ifdef UW_SHADOW
    ${HULL_SHADOW_GLSL}
    #endif
    #ifdef UW_AO
    uniform sampler2D uAo;
    #endif
    #ifdef UW_VIVID
    uniform vec3 uVGain;
    uniform float uVNear;
    uniform float uVSat;
    uniform float uVVeilSat;
    uniform vec3 uVShallow;
    uniform float uVShallowMix;
    uniform float uVGlow;
    ${NEBULA_NOISE_GLSL}
    ${NEBULA_VEIL_GLSL}
    #endif
    ${SURFACE_LIGHT_GLSL}
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      #ifdef UW_AO
      // Contact shadowing (UnderwaterAoPass) darkens the lit surface before the water fogs it.
      c.rgb *= texture2D(uAo, vUv).r;
      #endif
      float z = texture2D(tDepth, vUv).x;
      float viewZ = uReversed > 0.5
        ? (uNear * uFar) / (uNear + z * (uFar - uNear))
        : (2.0 * uNear * uFar) / (uFar + uNear - (2.0 * z - 1.0) * (uFar - uNear));
      // Distance along the ray, not along the view axis.
      vec2 ndc = vUv * 2.0 - 1.0;
      float d = viewZ * length(vec3(ndc * uTanHalf, 1.0));
      vec3 T = exp(-uKd * d);
      // Screen-space god-ray shafts radiating down from Snell's window overhead.
      float ray1 = 0.5 + 0.5 * sin(ndc.x * 11.0 + ndc.y * 4.0 + uTime * 0.7);
      float ray2 = 0.5 + 0.5 * sin(ndc.x * 19.0 - ndc.y * 5.0 - uTime * 1.1);
      float shaft = pow(ray1 * ray2, 2.5) * smoothstep(-0.3, 0.9, vUv.y) * uShafts * (1.0 - step(0.001, uRays));
      vec3 rd = normalize(uCamFwd + ndc.x * uTanHalf.x * uCamRight + ndc.y * uTanHalf.y * uCamUp);
      // Open water has a vertical gradient: bright toward the sun-lit surface, dark toward the abyss.
      float up = smoothstep(0.15, 0.95, rd.y);
      float down = smoothstep(0.05, -0.75, rd.y);
      vec3 veil = uInscatter * (1.0 + shaft * 0.85) * (1.0 + 0.7 * up - 0.6 * down);
      vec3 rays = vec3(0.0);
      if (uRays > 0.001) {
        // Volumetric shafts: march the view ray, lighting each sample by the surface patch the sun
        // reaches it through (refracted travel direction), fading with depth.
        float dmax = min(d, 45.0);
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float acc = 0.0;
        for (int i = 0; i < UW_RAY_STEPS; i++) {
          float t = (float(i) + jitter) / float(UW_RAY_STEPS) * dmax;
          vec3 p = uCamPos + rd * t;
          if (p.y < -0.2) {
            vec3 q = p - uSunTravel * (p.y / uSunTravel.y);
            float lit = surfaceLight(q.xz, uTime) * exp(-uKd.g * 1.3 * -p.y);
            #ifdef UW_SHADOW
            // The hull carves a dark shaft: no sunlight below it along the sun's path.
            lit *= 1.0 - uwHullShadow(p);
            #endif
            acc += lit;
          }
        }
        acc *= dmax / float(UW_RAY_STEPS);
        float towardSun = max(dot(rd, -uSunTravel), 0.0);
        float phase = 0.35 + 0.65 * towardSun * towardSun;
        rays = (uInscatter * 3.0 + vec3(0.004, 0.012, 0.016)) * acc * phase * uRays * 0.08;
      }
      #ifdef UW_VIVID
      // Heightened (reefLook.ts vividGrade): white-balance near objects toward the water's tint,
      // lean sunlit shallows turquoise, and fade far water to a saturated blue, not grey.
      vec3 objc = c.rgb * T * mix(vec3(1.0), uVGain, exp(-d / uVNear));
      const vec3 uvLw = vec3(0.2126, 0.7152, 0.0722);
      float veilLum = dot(veil, uvLw);
      veil = mix(veil, uVShallow * veilLum / max(dot(uVShallow, uvLw), 1e-4), uVShallowMix);
      veil = max(mix(vec3(dot(veil, uvLw)), veil, uVVeilSat), 0.0);
      if (uVGlow > 0.001) {
        // Glow nights: the far water leans to indigo, with a faint violet-teal cloud sampled
        // twice along the ray (reefLook.ts nebulaVeil).
        float n1 = uwnNoise((uCamPos + rd * 14.0) / 18.0 + vec3(0.0, uTime * 0.004, 0.0));
        float n2 = uwnNoise((uCamPos + rd * 34.0) / 26.0 - vec3(uTime * 0.003, 0.0, 0.0));
        vec3 cloud = mix(vec3(0.05, 0.012, 0.09), vec3(0.008, 0.045, 0.05), n2)
          * smoothstep(0.35, 0.85, 0.5 * (n1 + n2)) * uVGlow;
        veil = veil * (1.0 - uVGlow) + uwNebulaVeil(uVGlow) + cloud;
      }
      vec3 outc = objc + veil * (1.0 - T) + rays;
      float lum = dot(outc, uvLw);
      outc = mix(vec3(lum), outc, uVSat) * uTint;
      #else
      vec3 outc = c.rgb * T + veil * (1.0 - T) + rays;
      float lum = dot(outc, vec3(0.2126, 0.7152, 0.0722));
      outc = mix(vec3(lum), outc, uSat) * uTint;
      #endif
      gl_FragColor = vec4(outc, c.a);
    }
  `,
};

export interface UnderwaterParams {
  /** Diffuse attenuation K_d [1/m], red, green, blue. */
  kd: readonly [number, number, number];
  /** Linear RGB the rays fade to. */
  inscatter: readonly [number, number, number];
  /** Eye depth below the surface [m]; drives the colour grade. Omitted: no grade. */
  depth?: number;
  /** Volumetric god rays (full tier): refracted sun travel direction (y-up) and strength 0–1. */
  rays?: { dir: readonly [number, number, number]; strength: number } | null;
  /** God-ray march steps (12 High, 20 Ultra, 32 Cinematic). */
  raySteps: number;
  /** Multiply in the ambient occlusion of `UnderwaterAoPass` (Ultra and Cinematic). */
  ao?: boolean;
  /** Blur by depth after this pass (`UnderwaterDofPass`, Cinematic). Read by `PostStack`. */
  dof?: boolean;
  /** The hull shadow map, to darken the rays beneath the hull. Omitted or null: none. */
  shadow?: { texture: THREE.Texture; matrix: THREE.Matrix4 } | null;
  /** The heightened reef grade (High and Ultra; `reefLook.ts`). Omitted or null: the base grade. */
  vivid?: VividGrade | null;
}

export class UnderwaterPass extends ShaderPass {
  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super(UnderwaterShader);
    this.enabled = false;
    this.material.defines.UW_RAY_STEPS = 12;
  }

  set(params: UnderwaterParams | null): void {
    this.enabled = params !== null;
    if (!params) return;
    (this.uniforms.uKd!.value as THREE.Vector3).fromArray(params.kd);
    (this.uniforms.uInscatter!.value as THREE.Vector3).fromArray(params.inscatter);
    const grade = depthGrade(params.kd, params.depth ?? 0);
    this.uniforms.uSat!.value = grade.saturation;
    (this.uniforms.uTint!.value as THREE.Vector3).fromArray(grade.tint);
    this.uniforms.uRays!.value = params.rays?.strength ?? 0;
    if (params.rays) (this.uniforms.uSunTravel!.value as THREE.Vector3).fromArray(params.rays.dir);
    // Defines change the program: touch them only when they change.
    const defines = this.material.defines;
    let changed = false;
    if (defines.UW_RAY_STEPS !== params.raySteps) {
      defines.UW_RAY_STEPS = params.raySteps;
      changed = true;
    }
    const shadow = params.shadow ?? null;
    if (shadow) {
      this.uniforms.uUwShadow!.value = shadow.texture;
      this.uniforms.uUwShadowMatrix!.value = shadow.matrix;
    }
    if ('UW_SHADOW' in defines !== (shadow !== null)) {
      if (shadow) defines.UW_SHADOW = '';
      else delete defines.UW_SHADOW;
      changed = true;
    }
    if ('UW_AO' in defines !== (params.ao === true)) {
      if (params.ao) defines.UW_AO = '';
      else delete defines.UW_AO;
      changed = true;
    }
    const vivid = params.vivid ?? null;
    if (vivid) {
      const u = this.uniforms;
      (u.uVGain!.value as THREE.Vector3).fromArray(vivid.gain);
      u.uVNear!.value = vivid.nearRange;
      u.uVSat!.value = vivid.saturation;
      u.uVVeilSat!.value = vivid.veilSaturation;
      (u.uVShallow!.value as THREE.Vector3).fromArray(vivid.shallowTint);
      u.uVShallowMix!.value = vivid.shallowMix;
      u.uVGlow!.value = vivid.glow;
    }
    if ('UW_VIVID' in defines !== (vivid !== null)) {
      if (vivid) defines.UW_VIVID = '';
      else delete defines.UW_VIVID;
      changed = true;
    }
    if (changed) this.material.needsUpdate = true;
  }

  /** The occlusion texture to multiply in while `ao` is on (`UnderwaterAoPass.texture`). */
  setAoTexture(texture: THREE.Texture | null): void {
    this.uniforms.uAo!.value = texture;
  }

  override render(
    renderer: WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ): void {
    const u = this.uniforms;
    const cam = this.camera;
    u.tDepth!.value = readBuffer.depthTexture;
    u.uNear!.value = cam.near;
    u.uFar!.value = cam.far;
    u.uReversed!.value = renderer.state.buffers.depth.getReversed() ? 1 : 0;
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    (u.uTanHalf!.value as THREE.Vector2).set(tan * cam.aspect, tan);
    u.uTime!.value = performance.now() / 1000;
    cam.matrixWorld.extractBasis(
      u.uCamRight!.value as THREE.Vector3,
      u.uCamUp!.value as THREE.Vector3,
      u.uCamFwd!.value as THREE.Vector3,
    );
    (u.uCamFwd!.value as THREE.Vector3).negate();
    (u.uCamPos!.value as THREE.Vector3).setFromMatrixPosition(cam.matrixWorld);
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}
