/**
 * HDR post chain: the scene is drawn into a half-float target (so the sun glint, the sun disc
 * and lightning can exceed 1.0), bloom lifts only those genuinely bright values, an optional
 * grade pass adds vignette and film grain, and a final output pass applies the renderer's
 * exposure, ACES filmic tone mapping and the sRGB transfer exactly once.
 *
 * With every effect off (or half-float colour buffers missing) the stack is inactive and the
 * renderer draws straight to the canvas, exactly as before.
 *
 * Passes are an ordered list. The underwater absorption fog sits right after the scene pass
 * (it reads the target's depth texture) and forces the chain on while the camera is submerged,
 * even with every user effect off; on the 'light' tier that is the only time the cost is paid.
 * Above water on Ultra, `ShipAoPass` darkens the ships' creases in place right after the scene.
 * Ahead of the absorption fog, on Ultra, `UnderwaterAoPass` draws contact shadows into its own targets; after
 * it, on Cinematic, `UnderwaterDofPass` blurs by depth and copies the result back. Neither swaps.
 *
 * Antialiasing: the canvas MSAA does not carry into off-screen targets, so on the 'full' tier
 * the HDR target is itself multisampled (up to 4x). The 'light' tier (phones, software GPUs)
 * has no MSAA on the canvas either, so nothing is lost there.
 *
 * Temporal antialiasing (optional) follows the scene pass: `beginJitter` shifts the camera by a
 * sub-pixel offset before the prepasses and the scene draw, the marker after the scene takes it
 * off again, and `TaaPass` blends the frame into its history. It is skipped underwater (that
 * pass needs the scene target's depth, which TAA would then be writing into) and wherever the
 * renderer says whole subjects move with the camera (`setTaaAllowed(false)`, the Plane view).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { DEFAULT_POST, type PostSettings } from '../api';
import { UnderwaterAoPass } from '../underwater/UnderwaterAoPass';
import { UnderwaterDofPass } from '../underwater/UnderwaterDofPass';
import { UnderwaterPass, type UnderwaterParams } from '../underwater/UnderwaterPass';
import { jitterOffset } from './taa';
import { ShipAoPass } from './ShipAoPass';
import type { ShipAoMode } from '../vessel/shipDetail';
import { LensPass } from './LensPass';
import type { Droplet } from '../sky/rainCurtains';
import { TaaPass } from './TaaPass';
import { SunShaftPass, type ShaftParams } from './SunShaftPass';

/** Luminance (linear, before exposure) above which pixels bloom. Ordinary surfaces stay below. */
export const BLOOM_THRESHOLD = 1.2;
const BLOOM_STRENGTH = 0.35;
const BLOOM_RADIUS = 0.55;

/**
 * Draws nothing: calls `onReached` when the composer gets to it (marks where the scene ends), and
 * remembers the scene's depth texture for passes that run after TAA has swapped the buffers.
 */
class MarkerPass extends Pass {
  onReached: (() => void) | null = null;
  depth: THREE.Texture | null = null;

  constructor() {
    super();
    this.needsSwap = false;
  }

  override render(
    _renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.depth = readBuffer.depthTexture;
    this.onReached?.();
  }
}

/** True when the context can render into half-float colour buffers. */
export function supportsHdrTarget(gl: WebGL2RenderingContext): boolean {
  return (
    gl.getExtension('EXT_color_buffer_float') !== null ||
    gl.getExtension('EXT_color_buffer_half_float') !== null
  );
}

const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignette: { value: 0 },
    uGrain: { value: 0 },
    uTime: { value: 0 },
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
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTime;
    varying vec2 vUv;
    float hash(vec2 p) {
      vec3 q = fract(vec3(p.xyx) * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      float v = 1.0 - smoothstep(0.18, 0.82, length(d * vec2(1.0, 0.9)));
      c.rgb *= mix(1.0, v, uVignette);
      // Grain is multiplicative so it follows the image and stays in the linear HDR range.
      float n = hash(gl_FragCoord.xy + fract(uTime * 0.37) * 1000.0) - 0.5;
      c.rgb *= 1.0 + n * 0.16 * uGrain;
      gl_FragColor = c;
    }
  `,
};

export class PostStack {
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass | null = null;
  private underwaterPass: UnderwaterPass | null = null;
  private aoPass: UnderwaterAoPass | null = null;
  private shipAoPass: ShipAoPass | null = null;
  private shipAo: ShipAoMode = 'off';
  private dofPass: UnderwaterDofPass | null = null;
  private taaPass: TaaPass | null = null;
  private lensPass: LensPass | null = null;
  private lensDrops: readonly Droplet[] = [];
  private shaftPass: SunShaftPass | null = null;
  private shaftParams: ShaftParams | null = null;
  private readonly sceneDone = new MarkerPass();
  private underwater: UnderwaterParams | null = null;
  private settings: PostSettings = { ...DEFAULT_POST };
  private taaAllowed = true;
  private taaFrame = 0;
  private jittered = false;
  private taaWasRunning = false;
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private readonly supported: boolean;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly tier: 'light' | 'full',
  ) {
    this.supported = supportsHdrTarget(renderer.getContext() as WebGL2RenderingContext);
  }

  /** Whether the HDR chain should draw this frame. */
  get active(): boolean {
    const s = this.settings;
    return (
      this.supported &&
      (s.bloom ||
        s.grain ||
        s.vignette ||
        this.underwater !== null ||
        this.shipAoRunning ||
        this.taaRunning ||
        this.lensRunning ||
        this.shaftsRunning)
    );
  }

  /** Whether temporal antialiasing blends this frame. */
  get taaRunning(): boolean {
    return this.supported && this.settings.taa && this.taaAllowed && this.underwater === null;
  }

  /** Whether drops on the lens are drawn this frame (never underwater or on the light tier). */
  get lensRunning(): boolean {
    return (
      this.supported &&
      this.settings.lens &&
      this.tier !== 'light' &&
      this.underwater === null &&
      this.lensDrops.length > 0
    );
  }

  /** Whether sun shafts are drawn this frame (never underwater or on the light tier). */
  get shaftsRunning(): boolean {
    return (
      this.supported &&
      this.settings.shafts &&
      // The mask keys on the HDR sun, which is only above 1 while bloom is on.
      this.settings.bloom &&
      this.tier !== 'light' &&
      this.underwater === null &&
      this.shaftParams !== null &&
      this.shaftParams.strength > 0.01
    );
  }

  /** Where the sun is on screen and how strong the shafts are this frame; null for none. */
  setSunShafts(params: ShaftParams | null): void {
    this.shaftParams = params;
  }

  /** The drops on the lens this frame (see `stepDroplets`); an empty list skips the pass. */
  setLensDrops(drops: readonly Droplet[]): void {
    this.lensDrops = drops;
  }

  /** The renderer's say: false where whole subjects move with the camera (the Plane view). */
  setTaaAllowed(allowed: boolean): void {
    this.taaAllowed = allowed;
  }

  /** Drop the TAA history: the next frame stands alone (a camera cut). */
  resetTaa(): void {
    this.taaPass?.reset();
  }

  /**
   * Shift the camera by this frame's sub-pixel jitter (TAA only). Call before anything that
   * draws the scene with the main camera this frame; the scene pass's marker (or `endJitter`)
   * takes it off again.
   */
  beginJitter(): void {
    const running = this.taaRunning;
    // Coming back (from underwater, the Plane view or TAA off): old history is stale.
    if (running && !this.taaWasRunning) this.resetTaa();
    this.taaWasRunning = running;
    if (!running) return;
    this.taaFrame = (this.taaFrame + 1) % 8;
    const [jx, jy] = jitterOffset(this.taaFrame);
    // The composer's targets (and the canvas) truncate fractional sizes: 428 × 0.85 → 363.
    const w = Math.max(1, Math.floor(this.width * this.pixelRatio));
    const h = Math.max(1, Math.floor(this.height * this.pixelRatio));
    // setViewOffset also sets aspect = w / h, which truncation can skew slightly: keep the
    // viewport's own aspect (the jitter is a fraction of the view either way).
    const aspect = this.camera.aspect;
    this.camera.setViewOffset(w, h, jx, jy, w, h);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.jittered = true;
    if (this.taaPass) {
      this.taaPass.jitter[0] = jx;
      this.taaPass.jitter[1] = jy;
    }
  }

  /** Take the jitter off the camera (safe to call when none is on). */
  endJitter(): void {
    if (!this.jittered) return;
    this.jittered = false;
    this.camera.clearViewOffset();
  }

  /** Whether the half-float chain exists on this device (else underwater falls back to fog). */
  get available(): boolean {
    return this.supported;
  }

  /** Absorption fog parameters while the camera is under the sea, or null above it. */
  setUnderwater(params: UnderwaterParams | null): void {
    this.underwater = params;
    this.underwaterPass?.set(params);
    if (this.aoPass) this.aoPass.enabled = this.aoRunning;
    if (this.shipAoPass) this.shipAoPass.enabled = this.shipAoRunning;
    if (this.dofPass) this.dofPass.enabled = this.dofRunning;
    // Surfacing with every effect off: the HDR targets are not needed any more.
    if (params === null && this.composer && !this.active) this.disposeComposer();
  }

  /**
   * Ambient occlusion over the ships above water: 'half' on Ultra, 'full' with Cinematic, 'off'
   * otherwise (or with no ships). Forces the chain on while it runs.
   */
  setShipAo(mode: ShipAoMode): void {
    this.shipAo = mode;
    if (this.shipAoPass) {
      if (mode !== 'off') this.shipAoPass.mode = mode;
      this.shipAoPass.enabled = this.shipAoRunning;
    }
    if (this.composer && !this.active) this.disposeComposer();
  }

  /** Whether the ship ambient occlusion draws this frame (never submerged: see `aoRunning`). */
  get shipAoRunning(): boolean {
    return this.supported && this.shipAo !== 'off' && this.underwater === null;
  }

  /** Whether the underwater ambient occlusion draws this frame (Ultra and Cinematic, submerged). */
  get aoRunning(): boolean {
    return this.supported && this.underwater?.ao === true;
  }

  /** Whether the underwater depth of field draws this frame (Cinematic, submerged). */
  get dofRunning(): boolean {
    return this.supported && this.underwater?.dof === true;
  }

  /** Whether the sun glint and lightning should be boosted above 1.0 for the bloom pass. */
  get bloomOn(): boolean {
    return this.supported && this.settings.bloom;
  }

  setSettings(settings: PostSettings): void {
    this.settings = { ...settings };
    this.applySettings();
    // Every effect off (a drop to Low quality): free the full-resolution HDR targets now rather
    // than carrying them, unused, until the page closes. They rebuild when something needs them.
    if (this.composer && !this.active) this.disposeComposer();
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.pixelRatio = pixelRatio;
    if (this.composer) {
      this.composer.setPixelRatio(pixelRatio);
      this.composer.setSize(this.width, this.height);
    }
    this.resetTaa();
  }

  /**
   * Draw one frame to the canvas. Grain animates on wall-clock time, even while paused.
   * `afterScene` runs once the scene itself is drawn, before the post passes (GPU timing).
   */
  render(afterScene: (() => void) | null = null): void {
    if (!this.active) return;
    this.composer ??= this.build();
    if (this.grade) this.grade.uniforms.uTime!.value = performance.now() / 1000;
    if (this.taaPass) {
      this.taaPass.enabled = this.taaRunning;
      // The pass may be newer than this frame's jitter (first frame after a rebuild).
      if (!this.jittered) this.taaPass.jitter.fill(0);
    }
    if (this.lensPass) {
      this.lensPass.enabled = this.lensRunning;
      if (this.lensPass.enabled) this.lensPass.setDrops(this.lensDrops);
    }
    if (this.shaftPass) {
      this.shaftPass.enabled = this.shaftsRunning;
      if (this.shaftPass.enabled && this.shaftParams) this.shaftPass.set(this.shaftParams);
    }
    this.sceneDone.onReached = () => {
      this.shaftPass?.setDepth(this.sceneDone.depth);
      // Everything after the scene sees the plain camera (TAA reprojects with it).
      this.endJitter();
      afterScene?.();
    };
    this.composer.render();
    this.sceneDone.onReached = null;
  }

  /** Rebuild the targets after a WebGL context restore. */
  restore(): void {
    this.disposeComposer();
  }

  dispose(): void {
    this.disposeComposer();
  }

  private build(): EffectComposer {
    const w = Math.round(this.width * this.pixelRatio);
    const h = Math.round(this.height * this.pixelRatio);
    const maxSamples = this.renderer.capabilities.maxSamples;
    const target = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: this.tier === 'full' ? Math.min(4, maxSamples) : 0,
      // The depth texture is kept for later passes (underwater fog reads scene depth).
      depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType),
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(this.pixelRatio);
    composer.setSize(this.width, this.height);

    const bloom = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      BLOOM_STRENGTH,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    );
    const grade = new ShaderPass(GradeShader);
    const underwater = new UnderwaterPass(this.camera);
    underwater.set(this.underwater);
    const ao = new UnderwaterAoPass(this.camera);
    ao.enabled = this.aoRunning;
    underwater.setAoTexture(ao.texture);
    const shipAo = new ShipAoPass(this.scene, this.camera);
    if (this.shipAo !== 'off') shipAo.mode = this.shipAo;
    shipAo.enabled = this.shipAoRunning;
    const dof = new UnderwaterDofPass(this.camera);
    dof.enabled = this.dofRunning;
    const taa = new TaaPass(this.camera);
    const lens = new LensPass();
    const shafts = new SunShaftPass();
    const passes: Pass[] = [
      new RenderPass(this.scene, this.camera),
      this.sceneDone,
      // Above water: multiplies contact shadows into the ships, in place (no swap).
      shipAo,
      // Draws into its own half-size targets only; the underwater pass multiplies it in.
      ao,
      underwater,
      // Right after the underwater pass's swap: the scene depth is in the write buffer. Blurs
      // into its own target and copies back, so the buffers after it are unchanged.
      dof,
      // Reads the scene target's depth: only ever on while the underwater pass is off.
      taa,
      // In the air, so after TAA (its noise stays out of the history) and before the lens.
      shafts,
      // On the lens, in front of everything: after TAA so drops never enter its history.
      lens,
      bloom,
      grade,
      new OutputPass(),
    ];
    for (const pass of passes) composer.addPass(pass);
    this.bloom = bloom;
    this.grade = grade;
    this.underwaterPass = underwater;
    this.aoPass = ao;
    this.shipAoPass = shipAo;
    this.dofPass = dof;
    this.taaPass = taa;
    this.lensPass = lens;
    this.shaftPass = shafts;
    this.composer = composer;
    this.applySettings();
    return composer;
  }

  private applySettings(): void {
    if (this.bloom) this.bloom.enabled = this.settings.bloom;
    if (this.taaPass) this.taaPass.enabled = this.taaRunning;
    if (this.lensPass) this.lensPass.enabled = this.lensRunning;
    if (this.shaftPass) this.shaftPass.enabled = this.shaftsRunning;
    if (this.grade) {
      const { grain, vignette } = this.settings;
      this.grade.enabled = grain || vignette;
      this.grade.uniforms.uGrain!.value = grain ? 1 : 0;
      this.grade.uniforms.uVignette!.value = vignette ? 1 : 0;
    }
  }

  private disposeComposer(): void {
    for (const pass of this.composer?.passes ?? []) pass.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.bloom = null;
    this.grade = null;
    this.underwaterPass = null;
    this.aoPass = null;
    this.shipAoPass = null;
    this.dofPass = null;
    this.taaPass = null;
    this.lensPass = null;
    this.shaftPass = null;
  }
}
