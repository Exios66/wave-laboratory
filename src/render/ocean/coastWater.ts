/**
 * The drawn sea's side of the coastal field (ocean/coast/coastField.ts): the window of 8 m cells
 * the sim worker posts round the camera, as textures and uniforms, and the GLSL that reads it
 * under the `COAST` define. With no coast the define is absent and every program is the
 * open-sea one, byte for byte.
 *
 * The vertex shader reads the window once per vertex (`coastF`) and scales each cascade and each
 * analytic wave by its band's factor; it hands the factors and the breaking strength to the
 * fragment shader as varyings, which keeps the fragment program within 16 texture units.
 */
import * as THREE from 'three';
import { COAST_CELL, type CoastWindow } from '../../ocean/coast/coastField';
import { MAX_REGULAR } from '../../ocean/gpuData';

/** Width of the window's rim over which the factors ease to the open sea's 1 [m]. */
export const COAST_EDGE = 128;

/** Analytic waves' bands, four to a vec4. */
const REG_BAND_VECS = Math.ceil(MAX_REGULAR / 4);

const CELL = COAST_CELL.toFixed(1);
const EDGE = COAST_EDGE.toFixed(1);

/** Window sampling, included in the displacement chunk under `#ifdef COAST`. */
export const COAST_GLSL = /* glsl */ `uniform sampler2D uCoastA;
uniform sampler2D uCoastB;
uniform vec2 uCoastOrigin;
uniform float uCoastCells;
uniform vec2 uCoastDrift;
uniform vec4 uRegBand[${REG_BAND_VECS}];
uniform vec4 uNlBand;
// The four band factors where this point's sea is drawn (set by seaDisplacement).
vec4 coastF = vec4(1.0);
// 0 at the window's edge (and outside it), 1 from ${EDGE} m in.
float coastEdge(vec2 world) {
  float span = uCoastCells * ${CELL};
  vec2 q = world - uCoastOrigin;
  return smoothstep(0.0, ${EDGE}, min(min(q.x, q.y), min(span - q.x, span - q.y)));
}
// Bilinear between cell centres, as CoastField reads its tiles.
vec4 coastTexel(sampler2D tex, vec2 world) {
  vec2 c = (world - uCoastOrigin) / ${CELL} - 0.5;
  vec2 g = floor(c);
  vec2 t = c - g;
  ivec2 hi = ivec2(int(uCoastCells) - 1);
  ivec2 a = clamp(ivec2(g), ivec2(0), hi);
  ivec2 b = clamp(ivec2(g) + 1, ivec2(0), hi);
  vec4 top = mix(texelFetch(tex, a, 0), texelFetch(tex, ivec2(b.x, a.y), 0), t.x);
  vec4 bot = mix(texelFetch(tex, ivec2(a.x, b.y), 0), texelFetch(tex, b, 0), t.x);
  return mix(top, bot, t.y);
}
// Outside the window (most of a far view) the factors are 1: skip the four texel reads.
vec4 coastFactors(vec2 world) {
  float e = coastEdge(world);
  if (e <= 0.0) return vec4(1.0);
  return mix(vec4(1.0), coastTexel(uCoastA, world), e);
}
float coastFactor(vec2 world, int band) {
  return coastFactors(world)[band];
}
float coastBreaking(vec2 world) {
  float e = coastEdge(world);
  if (e <= 0.0) return 0.0;
  return coastTexel(uCoastB, world).r * e;
}
float coastBand(int band) {
  return coastF[band];
}
float coastRegFactor(int i) {
  return coastF[int(uRegBand[i / 4][i - 4 * (i / 4)] + 0.5)];
}
float coastNlFactor(int i) {
  return coastF[int(uNlBand[i] + 0.5)];
}`;

/**
 * CPU mirror of the shader's read of band `band` at world (x, y): bilinear between cell centres
 * with the edge fade, 1 outside the window.
 */
export function sampleCoastWindow(w: CoastWindow, x: number, y: number, band: number): number {
  const span = w.cells * COAST_CELL;
  const qx = x - w.originX;
  const qy = y - w.originY;
  const edge = smoothstep(0, COAST_EDGE, Math.min(qx, qy, span - qx, span - qy));
  if (edge === 0) return 1;
  const cx = qx / COAST_CELL - 0.5;
  const cy = qy / COAST_CELL - 0.5;
  const gx = Math.floor(cx);
  const gy = Math.floor(cy);
  const tx = cx - gx;
  const ty = cy - gy;
  const hi = w.cells - 1;
  const ax = clampInt(gx, hi);
  const ay = clampInt(gy, hi);
  const bx = clampInt(gx + 1, hi);
  const by = clampInt(gy + 1, hi);
  const v = (i: number, j: number) => w.factors[(j * w.cells + i) * 4 + band]!;
  const top = v(ax, ay) + (v(bx, ay) - v(ax, ay)) * tx;
  const bot = v(ax, by) + (v(bx, by) - v(ax, by)) * tx;
  const f = top + (bot - top) * ty;
  return 1 + (f - 1) * edge;
}

function clampInt(i: number, hi: number): number {
  return Math.min(Math.max(i, 0), hi);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Add or remove the `COAST` define; recompiles only when it changes. */
export function setCoastDefine(mat: THREE.Material, on: boolean): void {
  const defines = ((mat as THREE.ShaderMaterial).defines ??= {}) as Record<string, unknown>;
  if ('COAST' in defines === on) return;
  if (on) defines.COAST = '';
  else delete defines.COAST;
  mat.needsUpdate = true;
}

/** The coast window's textures and uniforms, shared by reference with every program reading it. */
export class CoastWater {
  readonly uniforms: Record<string, THREE.IUniform>;
  private a: THREE.DataTexture | null = null;
  private b: THREE.DataTexture | null = null;

  /** `drift`: the water's drift (current × time) the drawn sea is offset by, shared by reference. */
  constructor(drift = new THREE.Vector2()) {
    this.uniforms = {
      uCoastA: { value: null },
      uCoastB: { value: null },
      uCoastOrigin: { value: new THREE.Vector2() },
      uCoastCells: { value: 1 },
      uCoastDrift: { value: drift },
      uRegBand: { value: Array.from({ length: REG_BAND_VECS }, () => new THREE.Vector4()) },
      uNlBand: { value: new THREE.Vector4() },
    };
  }

  /** Whether a window is loaded (programs reading it want the `COAST` define). */
  get on(): boolean {
    return this.a !== null;
  }

  /** Show `w`, or the open sea for null; the old window's textures are freed. */
  setWindow(w: CoastWindow | null): void {
    this.a?.dispose();
    this.b?.dispose();
    this.a = this.b = null;
    if (w) {
      this.a = texture(w.factors, w.cells, THREE.RGBAFormat);
      this.b = texture(w.aux, w.cells, THREE.RGFormat);
      (this.uniforms.uCoastOrigin!.value as THREE.Vector2).set(w.originX, w.originY);
      this.uniforms.uCoastCells!.value = w.cells;
    }
    this.uniforms.uCoastA!.value = this.a;
    this.uniforms.uCoastB!.value = this.b;
  }

  /** Band of each drawn analytic wave, in `gpuRegular` order. */
  setRegularBands(bands: Uint8Array): void {
    const v = this.uniforms.uRegBand!.value as THREE.Vector4[];
    for (let i = 0; i < v.length; i++) {
      v[i]!.set(
        bands[4 * i] ?? 0,
        bands[4 * i + 1] ?? 0,
        bands[4 * i + 2] ?? 0,
        bands[4 * i + 3] ?? 0,
      );
    }
  }

  /** Band of each drawn nonlinear wave (at most four). */
  setNonlinearBands(bands: Uint8Array): void {
    (this.uniforms.uNlBand!.value as THREE.Vector4).set(
      bands[0] ?? 0,
      bands[1] ?? 0,
      bands[2] ?? 0,
      bands[3] ?? 0,
    );
  }

  dispose(): void {
    this.setWindow(null);
  }
}

function texture(data: Float32Array, cells: number, format: THREE.PixelFormat): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, cells, cells, format, THREE.FloatType);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
