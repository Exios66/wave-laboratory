/**
 * Depth of field while submerged (Cinematic only): what the eye is looking at stays sharp, the
 * kelp right in front of the lens and the reef far behind go soft, as through a real camera.
 *
 * The focus distance is the scene depth at the centre of the screen, eased over `focusTime` so a
 * fish swimming past does not snap the focus. It lives on the GPU in a 1×1 target, ping-ponged
 * each frame, so nothing is read back to the CPU.
 *
 * The blur is a gather: 16 taps on a golden-angle disc whose radius is the pixel's circle of
 * confusion (up to `maxCoc` px). A nearer tap spreads by its own circle, so blurred kelp in
 * front bleeds over the sharp reef behind it; a farther tap reaches no further than this pixel's
 * own circle, so a sharp background never leaks onto a blurred foreground.
 *
 * Placement: right after `UnderwaterPass`, which has already fogged the frame. That pass reads
 * the scene buffer and swaps, so here the fogged frame is the read buffer and the scene (with
 * its depth) is the write buffer; which of the composer's two targets that is alternates from
 * frame to frame. Writing into the buffer whose depth is sampled would be a feedback loop, so
 * the blur goes to this pass's own target and is copied back into the read buffer (`needsSwap`
 * false).
 */
import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * Ease `prev` toward `target` with time constant `tau` [s] over a step of `dt` [s]: 63 % of the
 * gap after `tau`, independent of the frame rate, and never past the target.
 */
export function focusBlend(prev: number, target: number, dt: number, tau: number): number {
  if (tau <= 0) return target;
  return prev + (target - prev) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

/** Nearest and farthest focus [m]: open water at the centre focuses on the middle distance. */
const FOCUS_MIN = 0.5;
const FOCUS_MAX = 40;
/** How fast the circle grows with distance from the focal plane (relative to depth). */
const APERTURE = 1.2;

const DEPTH_GLSL = /* glsl */ `
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uReversed;
float viewZAt(vec2 uv) {
  float z = texture2D(tDepth, uv).x;
  return uReversed > 0.5
    ? (uNear * uFar) / (uNear + z * (uFar - uNear))
    : (2.0 * uNear * uFar) / (uFar + uNear - (2.0 * z - 1.0) * (uFar - uNear));
}`;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FOCUS_FRAG = /* glsl */ `
${DEPTH_GLSL}
uniform sampler2D tPrev;
uniform float uBlend;
varying vec2 vUv;
void main() {
  // Five taps around the centre, so one strand of kelp does not decide the focus alone.
  float z = 0.0;
  z += viewZAt(vec2(0.5));
  z += viewZAt(vec2(0.48, 0.5));
  z += viewZAt(vec2(0.52, 0.5));
  z += viewZAt(vec2(0.5, 0.47));
  z += viewZAt(vec2(0.5, 0.53));
  float target = clamp(z * 0.2, ${FOCUS_MIN.toFixed(1)}, ${FOCUS_MAX.toFixed(1)});
  float prev = texture2D(tPrev, vec2(0.5)).r;
  gl_FragColor = vec4(vec3(mix(prev, target, uBlend)), 1.0);
}`;

const DOF_FRAG = /* glsl */ `
${DEPTH_GLSL}
uniform sampler2D tColor;
uniform sampler2D tFocus;
uniform vec2 uTexel;
uniform float uMaxCoc;
varying vec2 vUv;
float focusZ;
float cocAt(float z) {
  return uMaxCoc * clamp(abs(z - focusZ) / max(z, 1e-3) * ${APERTURE.toFixed(2)}, 0.0, 1.0);
}
void main() {
  focusZ = texture2D(tFocus, vec2(0.5)).r;
  vec4 c0 = texture2D(tColor, vUv);
  float z0 = viewZAt(vUv);
  float coc0 = cocAt(z0);
  if (coc0 < 0.5) { gl_FragColor = c0; return; }
  vec3 sum = c0.rgb;
  float wsum = 1.0;
  for (int i = 0; i < 16; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / 16.0) * coc0;
    float a = fi * 2.39996;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * uTexel;
    float zs = viewZAt(uv);
    float cs = cocAt(zs);
    float reach = zs < z0 ? cs : min(cs, coc0);
    float w = clamp(reach - r + 1.0, 0.0, 1.0);
    sum += texture2D(tColor, uv).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, c0.a);
}`;

const COPY_FRAG = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(tSrc, vUv); }`;

function depthUniforms() {
  return {
    tDepth: { value: null as THREE.Texture | null },
    uNear: { value: 0.2 },
    uFar: { value: 40000 },
    uReversed: { value: 1 },
  };
}

function focusTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    generateMipmaps: false,
  });
}

export class UnderwaterDofPass extends Pass {
  /** Largest circle of confusion [px]. */
  maxCoc = 12;
  /** Focus easing time constant [s]. */
  focusTime = 0.3;
  /** The gather shader (exposed for tests). */
  readonly material = new THREE.ShaderMaterial({
    uniforms: {
      ...depthUniforms(),
      tColor: { value: null as THREE.Texture | null },
      tFocus: { value: null as THREE.Texture | null },
      uTexel: { value: new THREE.Vector2(1, 1) },
      uMaxCoc: { value: 12 },
    },
    vertexShader: VERT,
    fragmentShader: DOF_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  private readonly focusMaterial = new THREE.ShaderMaterial({
    uniforms: {
      ...depthUniforms(),
      tPrev: { value: null as THREE.Texture | null },
      uBlend: { value: 1 },
    },
    vertexShader: VERT,
    fragmentShader: FOCUS_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  private readonly copyMaterial = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null as THREE.Texture | null } },
    vertexShader: VERT,
    fragmentShader: COPY_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  private readonly target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: false,
  });
  private focus = [focusTarget(), focusTarget()] as const;
  private focusIdx = 0;
  /** Time of the last frame drawn [ms]; NaN: start the focus fresh. */
  private last = Number.NaN;
  private readonly quad = new FullScreenQuad();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
    this.needsSwap = false;
    this.enabled = false;
  }

  get resolution(): { width: number; height: number } {
    return { width: this.target.width, height: this.target.height };
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.target.setSize(w, h);
    (this.material.uniforms.uTexel!.value as THREE.Vector2).set(1 / w, 1 / h);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const cam = this.camera;
    // The scene buffer `UnderwaterPass` just read from (see the placement note above).
    const depth = writeBuffer.depthTexture;
    const reversed = renderer.state.buffers.depth.getReversed() ? 1 : 0;
    for (const m of [this.material, this.focusMaterial]) {
      const u = m.uniforms;
      u.tDepth!.value = depth;
      u.uNear!.value = cam.near;
      u.uFar!.value = cam.far;
      u.uReversed!.value = reversed;
    }
    // Focus: ease toward the centre depth; after a pause (or the first frame) start on it.
    const now = performance.now();
    const dt = (now - this.last) / 1000;
    this.last = now;
    const fresh = !(dt >= 0 && dt < 0.5);
    this.focusMaterial.uniforms.uBlend!.value = fresh ? 1 : focusBlend(0, 1, dt, this.focusTime);
    const prev = this.focus[this.focusIdx]!;
    const next = this.focus[1 - this.focusIdx]!;
    this.focusMaterial.uniforms.tPrev!.value = prev.texture;
    const saved = renderer.getRenderTarget();
    this.quad.material = this.focusMaterial;
    renderer.setRenderTarget(next);
    this.quad.render(renderer);
    this.focusIdx = 1 - this.focusIdx;

    // Gather into this pass's target, then copy back into the frame.
    const u = this.material.uniforms;
    u.tColor!.value = readBuffer.texture;
    u.tFocus!.value = next.texture;
    u.uMaxCoc!.value = this.maxCoc;
    this.quad.material = this.material;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    this.copyMaterial.uniforms.tSrc!.value = this.target.texture;
    this.quad.material = this.copyMaterial;
    renderer.setRenderTarget(readBuffer);
    this.quad.render(renderer);
    renderer.setRenderTarget(saved);
  }

  /** Forget the focus: the next frame focuses at once (a camera cut, or Cinematic turned on). */
  reset(): void {
    this.last = Number.NaN;
  }

  override dispose(): void {
    this.target.dispose();
    for (const t of this.focus) t.dispose();
    this.material.dispose();
    this.focusMaterial.dispose();
    this.copyMaterial.dispose();
    this.quad.dispose();
  }
}
