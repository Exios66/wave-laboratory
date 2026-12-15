/**
 * Ambient occlusion while submerged (Ultra and Cinematic): soft contact shadowing where kelp,
 * rocks, wrecks and the hull meet the seabed. Under water the light is diffuse from every side,
 * so these creases are where the eye reads depth.
 *
 * SAO-style: at half resolution (full with `scale: 1`), 8 taps on a spiral turned per pixel around each point of the
 * scene depth, then a 4×4 depth-aware blur so the pattern does not crawl (TAA is off underwater).
 * The result stays in this pass's own target; `UnderwaterPass` multiplies it into the colour
 * before the water fogs the frame. The composer's buffers are left alone (`needsSwap` false), so
 * the absorption pass still reads the scene's own depth.
 */
import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

export const DEPTH_GLSL = /* glsl */ `
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uReversed;
uniform vec2 uTanHalf;
float viewZAt(vec2 uv) {
  float z = texture2D(tDepth, uv).x;
  return uReversed > 0.5
    ? (uNear * uFar) / (uNear + z * (uFar - uNear))
    : (2.0 * uNear * uFar) / (uFar + uNear - (2.0 * z - 1.0) * (uFar - uNear));
}
// View-space position (camera looks down −z) of the scene at \`uv\`.
vec3 viewPosAt(vec2 uv) {
  float vz = viewZAt(uv);
  return vec3((uv * 2.0 - 1.0) * uTanHalf * vz, -vz);
}`;

export const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const AO_FRAG = /* glsl */ `
${DEPTH_GLSL}
uniform float uRadius;
uniform float uStrength;
varying vec2 vUv;
void main() {
  float vz = viewZAt(vUv);
  // The sky and open water at the far plane: nothing to occlude.
  if (vz > uFar * 0.9) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewPosAt(vUv);
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  // Screen radius of uRadius metres at this depth, in uv.
  float rUv = uRadius / (vz * uTanHalf.y) * 0.5;
  float turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float occ = 0.0;
  for (int i = 0; i < 8; i++) {
    float f = (float(i) + 0.5) / 8.0;
    float a = turn + f * 6.2831853 * 2.5;
    vec2 off = vec2(cos(a), sin(a)) * rUv * f;
    off.x *= uTanHalf.y / uTanHalf.x;
    vec3 v = viewPosAt(vUv + off) - p;
    float vv = dot(v, v);
    float r2 = uRadius * uRadius;
    occ += max(0.0, dot(v, n) / sqrt(vv + 1e-4) - 0.1) * (1.0 - smoothstep(0.4 * r2, r2, vv));
  }
  // A crease closed on one side (half the taps fully occluded) reaches the full strength.
  float vis = 1.0 - uStrength * min(1.0, occ / 8.0 * 3.0);
  gl_FragColor = vec4(vec3(vis), 1.0);
}`;

const BLUR_FRAG = /* glsl */ `
${DEPTH_GLSL}
uniform sampler2D tAo;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  float z0 = viewZAt(vUv);
  float sum = 0.0;
  float wsum = 0.0;
  for (int y = -2; y < 2; y++) {
    for (int x = -2; x < 2; x++) {
      vec2 uv = vUv + (vec2(float(x), float(y)) + 0.5) * uTexel;
      // Only neighbours at about the same depth: the kelp's AO does not bleed onto the water.
      float w = 1.0 - smoothstep(0.0, 0.08 * z0, abs(viewZAt(uv) - z0));
      sum += texture2D(tAo, uv).r * w;
      wsum += w;
    }
  }
  gl_FragColor = vec4(vec3(wsum > 0.0 ? sum / wsum : 1.0), 1.0);
}`;

function depthUniforms() {
  return {
    tDepth: { value: null as THREE.Texture | null },
    uNear: { value: 0.2 },
    uFar: { value: 40000 },
    uReversed: { value: 1 },
    uTanHalf: { value: new THREE.Vector2(1, 1) },
  };
}

function halfTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    generateMipmaps: false,
  });
}

export class UnderwaterAoPass extends Pass {
  /** Reach of the occlusion [m]. */
  radius = 0.8;
  /** How dark a fully occluded crease gets, 0–1. */
  strength = 0.6;
  private readonly aoTarget = halfTarget();
  private readonly blurTarget = halfTarget();
  private readonly aoMaterial = new THREE.ShaderMaterial({
    uniforms: { ...depthUniforms(), uRadius: { value: 0.8 }, uStrength: { value: 0.6 } },
    vertexShader: VERT,
    fragmentShader: AO_FRAG,
  });
  private readonly blurMaterial = new THREE.ShaderMaterial({
    uniforms: {
      ...depthUniforms(),
      tAo: { value: null as THREE.Texture | null },
      uTexel: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: VERT,
    fragmentShader: BLUR_FRAG,
  });
  private readonly quad = new FullScreenQuad();
  /** Size of the occlusion targets against the frame: 0.5 (half) or 1 (full). */
  scale: 0.5 | 1;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    opts: { scale?: 0.5 | 1 } = {},
  ) {
    super();
    this.scale = opts.scale ?? 0.5;
    this.needsSwap = false;
    this.enabled = false;
    this.blurMaterial.uniforms.tAo!.value = this.aoTarget.texture;
  }

  /** The blurred visibility (1 open, lower in creases), for `UnderwaterPass` to multiply in. */
  get texture(): THREE.Texture {
    return this.blurTarget.texture;
  }

  get resolution(): { width: number; height: number } {
    return { width: this.aoTarget.width, height: this.aoTarget.height };
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width * this.scale));
    const h = Math.max(1, Math.floor(height * this.scale));
    this.aoTarget.setSize(w, h);
    this.blurTarget.setSize(w, h);
    (this.blurMaterial.uniforms.uTexel!.value as THREE.Vector2).set(1 / w, 1 / h);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const cam = this.camera;
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    const reversed = renderer.state.buffers.depth.getReversed() ? 1 : 0;
    for (const m of [this.aoMaterial, this.blurMaterial]) {
      const u = m.uniforms;
      u.tDepth!.value = readBuffer.depthTexture;
      u.uNear!.value = cam.near;
      u.uFar!.value = cam.far;
      u.uReversed!.value = reversed;
      (u.uTanHalf!.value as THREE.Vector2).set(tan * cam.aspect, tan);
    }
    this.aoMaterial.uniforms.uRadius!.value = this.radius;
    this.aoMaterial.uniforms.uStrength!.value = this.strength;
    const prev = renderer.getRenderTarget();
    this.quad.material = this.aoMaterial;
    renderer.setRenderTarget(this.aoTarget);
    this.quad.render(renderer);
    this.quad.material = this.blurMaterial;
    renderer.setRenderTarget(this.blurTarget);
    this.quad.render(renderer);
    renderer.setRenderTarget(prev);
  }

  override dispose(): void {
    this.aoTarget.dispose();
    this.blurTarget.dispose();
    this.aoMaterial.dispose();
    this.blurMaterial.dispose();
    this.quad.dispose();
  }
}
