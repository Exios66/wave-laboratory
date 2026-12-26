/**
 * Draws a walled basin: its bed, its walls, and the water the physics worker solves in it
 * (ocean/basin). The ocean shader leaves its own water out of the rectangle (`BASIN` define).
 */
import * as THREE from 'three';
import type { BasinFrame, BasinInfo } from '../../ocean/basin/basin';

const WATER_PARS = /* glsl */ `
uniform sampler2D uWaterA;
uniform sampler2D uWaterB;
uniform float uMix;
uniform ivec2 uCells;
uniform vec2 uCell;
uniform float uHide;
varying vec4 vBasin; // depth of the water [m], white water, elevation [m], slope along
varying vec2 vPlace;
// Elevation, white water and bed height of a cell, the edge ones repeated outside.
vec3 cell(ivec2 c) {
  c = clamp(c, ivec2(0), uCells - 1);
  vec4 a = texelFetch(uWaterA, c, 0);
  vec4 b = texelFetch(uWaterB, c, 0);
  return vec3(mix(a.x, b.x, uMix), mix(a.y, b.y, uMix), a.z);
}
// A dry cell's water sits below its bed, so that the bed hides it up to the shoreline.
float level(vec3 c) { return c.x - c.z > 1.0e-3 * uHide ? c.x : c.z - uHide; }
`;

const WATER_NORMAL = /* glsl */ `
ivec2 at = ivec2(position.xy);
vec3 c00 = cell(at + ivec2(-1, -1));
vec3 c10 = cell(at + ivec2(0, -1));
vec3 c01 = cell(at + ivec2(-1, 0));
vec3 c11 = cell(at);
// This vertex is the corner the four cells share.
vec4 e = vec4(level(c00), level(c10), level(c01), level(c11));
vec2 slope = vec2(e.y + e.w - e.x - e.z, e.z + e.w - e.x - e.y) / (2.0 * uCell);
vec3 objectNormal = normalize(vec3(-slope.x, 1.0, slope.y));
`;

const WATER_VERTEX = /* glsl */ `
float surface = 0.25 * (e.x + e.y + e.z + e.w);
vec4 ground = vec4(c00.z, c10.z, c01.z, c11.z);
vBasin = vec4(max(0.0, surface - 0.25 * (ground.x + ground.y + ground.z + ground.w)),
  max(max(c00.y, c10.y), max(c01.y, c11.y)), surface, slope.x);
vPlace = position.xy * uCell;
vec3 transformed = vec3(vPlace.x, surface, -vPlace.y);
`;

const WATER_COLOUR = /* glsl */ `
// Light lost in the water over the bed: the deeper, the bluer and the less bed shows through.
float through = exp(-vBasin.x * uClear);
vec3 deep = vec3(0.012, 0.085, 0.13);
vec3 shallow = vec3(0.05, 0.30, 0.32);
// Crests let more light through than troughs, and the face towards the far end is in their shade.
float relief = clamp(vBasin.z / uHeight, -1.0, 1.0);
float face = clamp(4.0 * vBasin.w, -0.6, 0.6);
diffuseColor.rgb = mix(deep, shallow, clamp(through + 0.45 * relief, 0.0, 1.0)) * (1.0 + face);
diffuseColor.a = mix(0.97, 0.45, through) * smoothstep(0.0, 0.02, vBasin.x * uClear + 0.004);
vec2 q = vPlace;
float cells = 0.0;
for (int i = 0; i < 3; i++) {
  vec2 f = abs(fract(q * uGrain + 0.31 * float(i)) - 0.5);
  cells += sin(q.x * uGrain * 5.1 + 2.0 * sin(q.y * uGrain * 3.7 + float(i)) + uFlow) *
    sin(q.y * uGrain * 4.3 - 1.7 * sin(q.x * uGrain * 2.9) - 0.8 * uFlow) * (0.5 + f.x);
  q = mat2(1.6, 1.2, -1.2, 1.6) * q;
}
float white = smoothstep(0.35, 0.85, vBasin.y + 0.22 * cells);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.91, 0.93), white);
diffuseColor.a = mix(diffuseColor.a, 0.96, white);
`;

const BED_COLOUR = /* glsl */ `
// Concrete in slabs, with a painted line every few metres to judge distances by.
vec2 slab = vPlace / uRule;
vec2 line = abs(fract(slab - 0.5) - 0.5) / max(fwidth(slab), vec2(1.0e-5));
float ruled = 1.0 - smoothstep(0.6, 1.6, min(line.x, line.y));
float grain = fract(sin(dot(floor(vPlace * 7.0 / uRule), vec2(12.9898, 78.233))) * 43758.5453);
diffuseColor.rgb *= 0.92 + 0.12 * grain;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.16, 0.18), 0.55 * ruled);
`;

/** Round length [m] that divides a basin into some ten squares. */
export function ruling(length: number): number {
  const raw = length / 12;
  const p = 10 ** Math.floor(Math.log10(raw));
  return (raw / p < 1.5 ? 1 : raw / p < 3.5 ? 2 : raw / p < 7.5 ? 5 : 10) * p;
}

/** Pack a frame and the bed for the shader: elevation, white water, bed height. */
export function packWater(frame: BasinFrame, bed: Float32Array, out: Float32Array): void {
  for (let c = 0; c < bed.length; c++) {
    out[4 * c] = frame.water[2 * c]!;
    out[4 * c + 1] = frame.water[2 * c + 1]!;
    out[4 * c + 2] = bed[c]!;
  }
}

function cellTexture(nx: number, ny: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Float32Array(4 * nx * ny), nx, ny);
  t.type = THREE.FloatType;
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

/** Quads between the corners of nx × ny cells; `height` of corner (i, j). */
function grid(
  nx: number,
  ny: number,
  position: (i: number, j: number) => [number, number, number],
) {
  const pos = new Float32Array(3 * (nx + 1) * (ny + 1));
  let o = 0;
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) for (const v of position(i, j)) pos[o++] = v;
  const index = new Uint32Array(6 * nx * ny);
  o = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + nx + 1;
      for (const v of [a, a + 1, b + 1, a, b + 1, b]) index[o++] = v;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}

export class BasinView {
  /** Child space: x along the basin, y up, −z across, from the near corner. */
  readonly object = new THREE.Group();
  /** For the ocean's hole: centre (x east, y north) and direction along; half sizes. */
  readonly place = new THREE.Vector4(0, 0, 1, 0);
  readonly half = new THREE.Vector2(-1, -1);
  private info: BasinInfo | null = null;
  private textures: [THREE.DataTexture, THREE.DataTexture] | null = null;
  private times: [number, number] = [0, 0];
  private readonly clip = new THREE.Plane();
  private isCut = false;
  private readonly uniforms = {
    uWaterA: { value: null as THREE.Texture | null },
    uWaterB: { value: null as THREE.Texture | null },
    uMix: { value: 1 },
    uCells: { value: new THREE.Vector2() },
    uCell: { value: new THREE.Vector2(1, 1) },
    uHide: { value: 0.1 },
    uClear: { value: 1 },
    uGrain: { value: 1 },
    uFlow: { value: 0 },
    uHeight: { value: 1 },
    uRule: { value: 1 },
  };

  get on(): boolean {
    return this.info !== null;
  }

  /** Longest side [m], for the camera; 0 without a basin. */
  get span(): number {
    return this.info ? Math.max(this.info.length, this.info.width) : 0;
  }

  /** The basin when a world point (x east, y north) lies in it. */
  at(x: number, y: number): BasinInfo | null {
    const b = this.info;
    if (!b) return null;
    const [ex, ey] = [x - b.x, y - b.y];
    const along = Math.abs(ex * b.dirX + ey * b.dirY);
    const across = Math.abs(ey * b.dirX - ex * b.dirY);
    return along <= b.length / 2 && across <= b.width / 2 ? b : null;
  }

  set(info: BasinInfo | null): void {
    this.clear();
    this.info = info;
    if (!info) {
      this.half.set(-1, -1);
      return;
    }
    const { nx, ny, length, width, dirX, dirY, depth } = info;
    this.place.set(info.x, info.y, dirX, dirY);
    this.half.set(length / 2, width / 2);
    this.object.rotation.y = Math.atan2(dirY, dirX);
    // The near corner to the right of the way in: half a length back, half a width right.
    this.object.position.set(
      info.x - (dirX * length) / 2 + (dirY * width) / 2,
      0,
      -(info.y - (dirY * length) / 2 - (dirX * width) / 2),
    );
    this.textures = [cellTexture(nx, ny), cellTexture(nx, ny)];
    const u = this.uniforms;
    u.uCells.value.set(nx, ny);
    u.uCell.value.set(length / nx, width / ny);
    u.uHide.value = 0.08 * depth;
    u.uHeight.value = info.height;
    u.uClear.value = 1.1 / depth;
    u.uGrain.value = 1 / Math.max(0.4, 0.8 * depth);
    u.uRule.value = ruling(length);
    this.object.add(this.water(info), this.bed(info), ...this.walls(info));
    if (this.isCut) this.applyCut();
    this.show({ t: 0, water: stillWater(info) });
    this.show({ t: 0, water: stillWater(info) });
  }

  /** The water at a new time. */
  show(frame: BasinFrame): void {
    if (!this.info || !this.textures) return;
    // A run that starts over has no earlier water to come from.
    const restart = frame.t < this.times[1];
    this.textures.reverse();
    this.times = [restart ? frame.t : this.times[1], frame.t];
    for (const tex of restart ? this.textures : [this.textures[1]]) {
      packWater(frame, this.info.bed, tex.image.data as Float32Array);
      tex.needsUpdate = true;
    }
    this.uniforms.uWaterA.value = this.textures[0];
    this.uniforms.uWaterB.value = this.textures[1];
  }

  /** Cut the basin away on the viewer's side of a cross-section, like the sea around it. */
  cut(plane: THREE.Vector3 | null): void {
    if (plane) {
      // Keep dot(xy, world) ≤ z, in three.js coordinates (x, up, −y).
      this.clip.normal.set(-plane.x, 0, plane.y);
      this.clip.constant = plane.z;
    }
    if (!!plane === this.isCut) return;
    this.isCut = !!plane;
    this.applyCut();
  }

  private applyCut(): void {
    this.object.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const m = o.material as THREE.Material;
      m.clippingPlanes = this.isCut ? [this.clip] : null;
      m.needsUpdate = true;
    });
  }

  /** Draw the water as at time t, between the last two frames. */
  update(t: number): void {
    const [a, b] = this.times;
    this.uniforms.uMix.value = b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 1;
    this.uniforms.uFlow.value = 0.6 * t;
  }

  dispose(): void {
    this.clear();
  }

  private clear(): void {
    this.object.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      (o.geometry as THREE.BufferGeometry).dispose();
      (o.material as THREE.Material).dispose();
    });
    this.object.clear();
    for (const t of this.textures ?? []) t.dispose();
    this.textures = null;
    this.times = [0, 0];
  }

  private water({ nx, ny, length, width }: BasinInfo): THREE.Mesh {
    const m = new THREE.MeshStandardMaterial({
      roughness: 0.12,
      // The basin's walls keep much of the bright horizon off its water.
      envMapIntensity: 0.45,
      transparent: true,
      side: THREE.DoubleSide,
    });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\n${WATER_PARS}`)
        .replace('#include <beginnormal_vertex>', WATER_NORMAL)
        .replace('#include <begin_vertex>', WATER_VERTEX);
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uClear;
uniform float uGrain;
uniform float uFlow;
uniform float uHeight;
varying vec4 vBasin;
varying vec2 vPlace;`,
        )
        .replace('#include <color_fragment>', WATER_COLOUR);
    };
    m.customProgramCacheKey = () => 'basin-water';
    const mesh = new THREE.Mesh(
      grid(nx, ny, (i, j) => [i, j, 0]),
      m,
    );
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    // After the ocean, before spray and rain.
    mesh.renderOrder = 1;
    mesh.name = `basin water ${length}×${width}`;
    return mesh;
  }

  private bed({ nx, ny, length, width, bed }: BasinInfo): THREE.Mesh {
    const at = (i: number, j: number) =>
      bed[Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))]!;
    const g = grid(nx, ny, (i, j) => [
      (i * length) / nx,
      (at(i - 1, j - 1) + at(i, j - 1) + at(i - 1, j) + at(i, j)) / 4,
      (-j * width) / ny,
    ]);
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({
      color: 0xb9b29c,
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
    m.onBeforeCompile = (s) => {
      s.uniforms.uRule = this.uniforms.uRule;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vPlace;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvPlace = vec2(position.x, -position.z);',
        );
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uRule;\nvarying vec2 vPlace;',
        )
        .replace('#include <color_fragment>', `#include <color_fragment>\n${BED_COLOUR}`);
    };
    m.customProgramCacheKey = () => 'basin-bed';
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    return mesh;
  }

  private walls({ length, width, depth, wall, open }: BasinInfo): THREE.Mesh[] {
    const thick = Math.max(0.15, 0.012 * Math.max(length, width));
    const low = -depth - 0.5 * thick;
    const box = (x: number, across: number, l: number, w: number, top: number, color: number) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(l, top - low, w),
        new THREE.MeshStandardMaterial({ color, roughness: 0.9 }),
      );
      mesh.position.set(x, (top + low) / 2, -across);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    };
    const concrete = 0xa3a59f;
    const full = length + 2 * thick;
    return [
      box(length / 2, -thick / 2, full, thick, wall, concrete),
      box(length / 2, width + thick / 2, full, thick, wall, concrete),
      box(length + thick / 2, width / 2, thick, width, wall, concrete),
      // The side the waves come in by: only a sill, just under the surface, in warning orange.
      box(
        -thick / 2,
        width / 2,
        thick,
        width,
        open ? 0.02 * depth : wall,
        open ? 0xd97706 : concrete,
      ),
    ];
  }
}

function stillWater({ bed }: BasinInfo): Float32Array {
  const water = new Float32Array(2 * bed.length);
  for (let c = 0; c < bed.length; c++) water[2 * c] = Math.max(0, bed[c]!);
  return water;
}
