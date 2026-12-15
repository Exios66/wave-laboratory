/**
 * Ambient occlusion over the ships above water (Ultra at half size, Cinematic at full size):
 * soft contact shadowing where deckhouses meet the deck, under overhangs and between stacked
 * containers.
 *
 * The occlusion itself is `UnderwaterAoPass` run on the scene depth. Only the ships take it: a
 * depth prepass draws the vessels alone (render layer `HULL_SHADOW_LAYER`) into a target of its
 * own, and a mask keeps the occlusion only where the scene's nearest surface is a vessel's, so
 * open water, islands and the sky are never darkened. The masked result is multiplied into the
 * scene colour with a full-screen quad. The composer's buffers are not swapped (`needsSwap`
 * false), and the pass never samples a texture attached to the buffer it draws into.
 */
import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { DEPTH_GLSL, UnderwaterAoPass, VERT } from '../underwater/UnderwaterAoPass';
import { HULL_SHADOW_LAYER } from '../underwater/hullShadow';
import type { ShipAoMode } from '../vessel/shipDetail';

const MASK_FRAG = /* glsl */ `
${DEPTH_GLSL}
uniform sampler2D tShipDepth;
uniform sampler2D tAo;
varying vec2 vUv;
float shipViewZ(vec2 uv) {
  float z = texture2D(tShipDepth, uv).x;
  return uReversed > 0.5
    ? (uNear * uFar) / (uNear + z * (uFar - uNear))
    : (2.0 * uNear * uFar) / (uFar + uNear - (2.0 * z - 1.0) * (uFar - uNear));
}
void main() {
  float sceneZ = viewZAt(vUv);
  float shipZ = shipViewZ(vUv);
  // The nearest surface here is a vessel's (to within the prepass's coarser sampling).
  float ship = step(abs(sceneZ - shipZ), 0.01 * sceneZ + 0.05);
  gl_FragColor = vec4(vec3(mix(1.0, texture2D(tAo, vUv).r, ship)), 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tMask;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(tMask, vUv).rgb, 1.0);
}`;

function colourTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    generateMipmaps: false,
  });
}

export class ShipAoPass extends Pass {
  private modeValue: ShipAoMode = 'half';
  private readonly ao: UnderwaterAoPass;
  private readonly depthTarget: THREE.WebGLRenderTarget;
  private readonly maskTarget = colourTarget();
  private readonly prepassMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
  private readonly maskMaterial: THREE.ShaderMaterial;
  private readonly compositeMaterial: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly layers = new THREE.Layers();
  private readonly savedClear = new THREE.Color();
  private width = 1;
  private height = 1;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
  ) {
    super();
    this.needsSwap = false;
    this.ao = new UnderwaterAoPass(camera, { scale: 0.5 });
    this.ao.radius = 0.6;
    this.ao.strength = 0.5;
    this.depthTarget = new THREE.WebGLRenderTarget(1, 1, {
      depthBuffer: true,
      depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType),
    });
    this.maskMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null },
        tShipDepth: { value: this.depthTarget.depthTexture },
        tAo: { value: this.ao.texture },
        uNear: { value: 0.2 },
        uFar: { value: 40000 },
        uReversed: { value: 1 },
        uTanHalf: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: VERT,
      fragmentShader: MASK_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.compositeMaterial = new THREE.ShaderMaterial({
      uniforms: { tMask: { value: this.maskTarget.texture } },
      vertexShader: VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
    });
    this.layers.set(HULL_SHADOW_LAYER);
  }

  /** Half size on Ultra, full size with Cinematic. 'off' is the stack's business (`enabled`). */
  get mode(): ShipAoMode {
    return this.modeValue;
  }

  set mode(mode: ShipAoMode) {
    if (mode === this.modeValue) return;
    this.modeValue = mode;
    this.ao.scale = mode === 'full' ? 1 : 0.5;
    this.setSize(this.width, this.height);
  }

  get resolution(): { width: number; height: number } {
    return this.ao.resolution;
  }

  get depthResolution(): { width: number; height: number } {
    return { width: this.depthTarget.width, height: this.depthTarget.height };
  }

  override setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.ao.setSize(width, height);
    const { width: w, height: h } = this.ao.resolution;
    this.depthTarget.setSize(w, h);
    this.maskTarget.setSize(w, h);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const cam = this.camera;
    const prevTarget = renderer.getRenderTarget();
    const prevOverride = this.scene.overrideMaterial;
    const prevBackground = this.scene.background;
    const prevMask = cam.layers.mask;
    const prevAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.savedClear);

    // 1. The vessels alone, depth only.
    this.scene.overrideMaterial = this.prepassMaterial;
    this.scene.background = null;
    cam.layers.mask = this.layers.mask;
    renderer.setRenderTarget(this.depthTarget);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, false);
    renderer.render(this.scene, cam);
    cam.layers.mask = prevMask;
    this.scene.overrideMaterial = prevOverride;
    this.scene.background = prevBackground;
    renderer.setClearColor(this.savedClear, prevAlpha);

    // 2. Occlusion over the whole scene depth.
    this.ao.render(renderer, writeBuffer, readBuffer);

    // 3. Keep it only where the nearest surface is a vessel's.
    const tan = Math.tan((cam.fov * Math.PI) / 360);
    const u = this.maskMaterial.uniforms;
    u.tDepth!.value = readBuffer.depthTexture;
    u.uNear!.value = cam.near;
    u.uFar!.value = cam.far;
    u.uReversed!.value = renderer.state.buffers.depth.getReversed() ? 1 : 0;
    (u.uTanHalf!.value as THREE.Vector2).set(tan * cam.aspect, tan);
    this.quad.material = this.maskMaterial;
    renderer.setRenderTarget(this.maskTarget);
    this.quad.render(renderer);

    // 4. Multiply into the scene colour, keeping it (and the scene depth) as they are.
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    this.quad.material = this.compositeMaterial;
    renderer.setRenderTarget(readBuffer);
    this.quad.render(renderer);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(prevTarget);
  }

  override dispose(): void {
    this.ao.dispose();
    this.depthTarget.depthTexture?.dispose();
    this.depthTarget.dispose();
    this.maskTarget.dispose();
    this.prepassMaterial.dispose();
    this.maskMaterial.dispose();
    this.compositeMaterial.dispose();
    this.quad.dispose();
  }
}
