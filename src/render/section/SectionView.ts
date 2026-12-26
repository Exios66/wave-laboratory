/**
 * Draws the cross-section: the cut face coloured by dynamic pressure or water speed, the water
 * line, a floor in front of it, and tracer particles with their trails. All of it is built from
 * the slice the worker sampled (sim/section.ts); the ocean shader leaves out the sea on the
 * camera's side of the plane (`SECTION` define, `uSection`).
 */
import * as THREE from 'three';
import {
  SECTION_CHANNELS,
  SECTION_COLUMNS,
  SECTION_LEVELS,
  type SectionSlice,
} from '../../sim/section';
import {
  bedHeight,
  blendSlices,
  niceStep,
  sameGrid,
  SectionTracers,
  sectionNormal,
  TRAIL_POINTS,
} from './sectionMath';
import type { SectionField } from './settings';

/** The face runs on past the sampled slice by this much at mean level, to fill a wide view [m]. */
const APRON = 6000;
/** Columns drawn: the sampled ones and one far out on each side. */
const COLS = SECTION_COLUMNS + 2;
/** Levels drawn: the sampled ones and one on the floor, under a seabed that rises. */
const ROWS = SECTION_LEVELS + 1;

const FACE_VERT = /* glsl */ `
attribute vec4 aData; // head [m], speed [m/s], height z [m], 1 on the ground, -1 on the floor
varying vec4 vData;
void main() {
  vData = aData;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const FACE_FRAG = /* glsl */ `
uniform float uMode; // 0 dynamic pressure, 1 speed
uniform vec2 uRange; // head [m] and speed [m/s] at the ends of the colour scale
uniform float uDepth;
uniform float uStep; // depth between the ruled lines [m]
uniform float uLight;
varying vec4 vData;
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
float rule(float v, float width) {
  float f = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1.0e-6);
  return 1.0 - smoothstep(width - 0.5, width + 0.5, f);
}
void main() {
  float deep = clamp(-vData.z / uDepth, 0.0, 1.0);
  vec3 water = mix(lin(vec3(0.055, 0.29, 0.42)), lin(vec3(0.012, 0.07, 0.16)), deep);
  vec3 col = water;
  float u;
  if (uMode < 0.5) {
    u = clamp(vData.x / uRange.x, -1.0, 1.0);
    vec3 hot = mix(lin(vec3(0.94, 0.45, 0.15)), lin(vec3(1.0, 0.83, 0.45)), abs(u));
    vec3 cold = mix(lin(vec3(0.25, 0.55, 0.95)), lin(vec3(0.78, 0.92, 1.0)), abs(u));
    col = mix(water, u > 0.0 ? hot : cold, smoothstep(0.0, 0.6, abs(u)));
  } else {
    u = clamp(vData.y / uRange.y, 0.0, 1.0);
    vec3 mid = lin(vec3(0.20, 0.62, 0.55));
    col = mix(mix(water, mid, smoothstep(0.0, 0.45, u)), lin(vec3(1.0, 0.92, 0.35)), smoothstep(0.4, 1.0, u));
  }
  // Contours every fifth of the scale, then the depth ruling. The floor has neither.
  float face = step(0.0, vData.w);
  col = mix(col, vec3(1.0), 0.22 * face * rule(u * 5.0, 0.6) * step(0.06, abs(u)));
  float ruling = -vData.z / uStep;
  if (face * ruling > 0.5) col = mix(col, vec3(1.0), 0.13 * rule(ruling, 0.5));
  // Under the seabed: sand.
  col = mix(col, lin(vec3(0.42, 0.36, 0.26)), smoothstep(0.0, 0.02, vData.w));
  gl_FragColor = vec4(col * uLight, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const LINE_VERT = /* glsl */ `
attribute float aAlpha;
varying float vAlpha;
uniform float uPoint;
void main() {
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  gl_PointSize = uPoint;
}
`;
const LINE_FRAG = /* glsl */ `
varying float vAlpha;
uniform float uPoint;
uniform vec3 uColor;
void main() {
  float a = vAlpha;
  if (uPoint > 0.0) {
    float r = length(gl_PointCoord - 0.5);
    if (r > 0.5) discard;
    a *= 1.0 - smoothstep(0.38, 0.5, r);
  }
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}
`;

function attribute(g: THREE.BufferGeometry, name: string, size: number, count: number) {
  const a = new THREE.BufferAttribute(new Float32Array(size * count), size);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(name, a);
  return a;
}

function lineMaterial(color: number, point = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uPoint: { value: point }, uColor: { value: new THREE.Color(color) } },
    vertexShader: LINE_VERT,
    fragmentShader: LINE_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export class SectionView {
  readonly object = new THREE.Group();
  /** Slice plane for the ocean's cut: discard where dot(xy, world) > z. */
  readonly plane = new THREE.Vector3(0, 0, 1e9);
  private readonly face: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly facePos: THREE.BufferAttribute;
  private readonly faceData: THREE.BufferAttribute;
  private readonly ribbon: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly ribbonPos: THREE.BufferAttribute;
  private readonly ribbonAlpha: THREE.BufferAttribute;
  private readonly floor: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly floorPos: THREE.BufferAttribute;
  private readonly floorData: THREE.BufferAttribute;
  private readonly trails: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly trailPos: THREE.BufferAttribute;
  private readonly dots: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly dotPos: THREE.BufferAttribute;
  private readonly dotAlpha: THREE.BufferAttribute;
  private readonly tracers = new SectionTracers();
  private slice: SectionSlice | null = null;
  private previous: SectionSlice | null = null;
  private shown: SectionSlice | null = null;
  private orbits = true;

  constructor() {
    const faceGeo = new THREE.BufferGeometry();
    this.facePos = attribute(faceGeo, 'position', 3, COLS * ROWS);
    this.faceData = attribute(faceGeo, 'aData', 4, COLS * ROWS);
    const index: number[] = [];
    for (let j = 0; j < ROWS - 1; j++) {
      for (let i = 0; i < COLS - 1; i++) {
        const a = j * COLS + i;
        index.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1);
      }
    }
    faceGeo.setIndex(index);
    const faceMat = new THREE.ShaderMaterial({
      uniforms: {
        uMode: { value: 0 },
        uRange: { value: new THREE.Vector2(1, 1) },
        uDepth: { value: 50 },
        uStep: { value: 10 },
        uLight: { value: 1 },
      },
      vertexShader: FACE_VERT,
      fragmentShader: FACE_FRAG,
      side: THREE.DoubleSide,
    });
    this.face = new THREE.Mesh(faceGeo, faceMat);

    const floorGeo = new THREE.BufferGeometry();
    this.floorPos = attribute(floorGeo, 'position', 3, 4);
    this.floorData = attribute(floorGeo, 'aData', 4, 4);
    floorGeo.setIndex([0, 1, 2, 2, 1, 3]);
    this.floor = new THREE.Mesh(floorGeo, faceMat);

    const ribbonGeo = new THREE.BufferGeometry();
    this.ribbonPos = attribute(ribbonGeo, 'position', 3, 2 * COLS);
    this.ribbonAlpha = attribute(ribbonGeo, 'aAlpha', 1, 2 * COLS);
    const strip: number[] = [];
    for (let i = 0; i < COLS - 1; i++) {
      const a = 2 * i;
      strip.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    ribbonGeo.setIndex(strip);
    this.ribbon = new THREE.Mesh(ribbonGeo, lineMaterial(0xe8f6ff));

    const n = this.tracers.count;
    const trailGeo = new THREE.BufferGeometry();
    this.trailPos = attribute(trailGeo, 'position', 3, n * TRAIL_POINTS);
    const alpha = attribute(trailGeo, 'aAlpha', 1, n * TRAIL_POINTS);
    const segments: number[] = [];
    for (let k = 0; k < n; k++) {
      for (let q = 0; q < TRAIL_POINTS; q++) {
        alpha.setX(k * TRAIL_POINTS + q, 0.85 * (1 - q / TRAIL_POINTS));
        if (q > 0) segments.push(k * TRAIL_POINTS + q - 1, k * TRAIL_POINTS + q);
      }
    }
    trailGeo.setIndex(segments);
    this.trails = new THREE.LineSegments(trailGeo, lineMaterial(0xffffff));
    const dotGeo = new THREE.BufferGeometry();
    this.dotPos = attribute(dotGeo, 'position', 3, n);
    this.dotAlpha = attribute(dotGeo, 'aAlpha', 1, n);
    this.dots = new THREE.Points(dotGeo, lineMaterial(0xffffff, 6));

    this.object.name = 'cross-section';
    this.object.visible = false;
    this.object.add(this.face, this.floor, this.ribbon, this.trails, this.dots);
    this.object.children.forEach((c, i) => {
      c.frustumCulled = false;
      c.renderOrder = 4 + i;
    });
  }

  /** Whether there is a slice to draw. */
  get ready(): boolean {
    return this.slice !== null;
  }

  /** The slice as last drawn, for the readout. */
  get current(): SectionSlice | null {
    return this.shown;
  }

  setStyle(field: SectionField, orbits: boolean): void {
    this.face.material.uniforms.uMode!.value = field === 'speed' ? 1 : 0;
    this.orbits = orbits;
  }

  /** Newest slice from the worker, or null to forget them all. */
  setSlice(slice: SectionSlice | null, period: number): void {
    if (!slice) {
      this.slice = this.previous = this.shown = null;
      this.tracers.reset();
      return;
    }
    if (this.slice && slice.t > this.slice.t) this.previous = this.slice;
    else if (this.slice && slice.t < this.slice.t) this.previous = null;
    this.slice = slice;
    this.tracers.update(slice, period);
  }

  /**
   * Rebuild the drawing for time t (the one the sea is drawn at). `range`: the elevation and speed
   * scales of the colours; `light`: brightness of the face, so the cut darkens at night.
   */
  update(
    t: number,
    camera: THREE.PerspectiveCamera,
    range: { height: number; velocity: number },
    light: number,
    pixelRatio: number,
  ): void {
    const latest = this.slice;
    if (!latest) return;
    const s = this.sliceAt(latest, t);
    const eye = camera.position;
    const [nx, ny] = sectionNormal(s, { x: eye.x, y: -eye.z });
    this.plane.set(nx, ny, nx * s.x + ny * s.y);
    const uniforms = this.face.material.uniforms;
    (uniforms.uRange!.value as THREE.Vector2).set(range.height, range.velocity);
    uniforms.uDepth!.value = s.depth;
    uniforms.uStep!.value = niceStep(s.depth / 8);
    uniforms.uLight!.value = light;
    this.writeFace(s);
    const distance = Math.hypot(eye.x - s.x, eye.y, -eye.z - s.y);
    this.writeFloor(s, nx, ny);
    this.writeRibbon(s, nx, ny, distance);
    this.trails.visible = this.dots.visible = this.orbits;
    if (this.orbits) this.writeTracers(s, nx, ny, distance);
    this.dots.material.uniforms.uPoint!.value = 5 * pixelRatio;
  }

  /** The slice at the drawn time, between the last two when they share a grid. */
  private sliceAt(latest: SectionSlice, t: number): SectionSlice {
    const before = this.previous;
    if (!before || !sameGrid(before, latest) || t >= latest.t) return (this.shown = latest);
    const span = latest.t - before.t;
    const w = span > 0 ? Math.min(Math.max((t - before.t) / span, 0), 1) : 1;
    // Blend into a copy: `shown` may still be the worker's own slice.
    const reuse = this.shown && this.shown !== latest && this.shown !== before ? this.shown : null;
    const out =
      reuse?.field.length === latest.field.length
        ? Object.assign(reuse, { ...latest, eta: reuse.eta, field: reuse.field })
        : { ...latest, eta: latest.eta.slice(), field: latest.field.slice() };
    return (this.shown = blendSlices(before, latest, w, out));
  }

  private writeFace(s: SectionSlice): void {
    const pos = this.facePos.array as Float32Array;
    const data = this.faceData.array as Float32Array;
    for (let j = 0; j < ROWS; j++) {
      const ground = j >= s.levels;
      const level = Math.min(j, s.levels - 1);
      for (let i = 0; i < COLS; i++) {
        const apron = i === 0 || i === COLS - 1;
        const col = Math.min(Math.max(i - 1, 0), s.columns - 1);
        const o = (level * s.columns + col) * SECTION_CHANNELS;
        const along =
          (col / (s.columns - 1) - 0.5) * s.length + (i === 0 ? -APRON : apron ? APRON : 0);
        // Out on the apron the water lies flat, so the face ends level.
        let z = ground ? -s.depth : s.field[o]!;
        if (apron && !ground) z = Math.min(0, z - s.eta[col]! * (1 - j / ROWS));
        const v = j * COLS + i;
        pos[3 * v] = s.x + along * s.dirX;
        pos[3 * v + 1] = z;
        pos[3 * v + 2] = -(s.y + along * s.dirY);
        data[4 * v] = apron ? 0 : s.field[o + 1]!;
        data[4 * v + 1] = apron ? 0 : Math.hypot(s.field[o + 2]!, s.field[o + 3]!);
        data[4 * v + 2] = z;
        data[4 * v + 3] = ground ? 1 : 0;
      }
    }
    this.facePos.needsUpdate = this.faceData.needsUpdate = true;
  }

  /** A floor from the foot of the face toward the camera, so looking down never sees through. */
  private writeFloor(s: SectionSlice, nx: number, ny: number): void {
    const half = s.length / 2 + APRON;
    // Sand when the slice stands on the seabed, else dark deep water.
    const kind = s.onSeabed ? 1 : -1;
    for (let i = 0; i < 4; i++) {
      const a = i % 2 === 0 ? -half : half;
      const b = i < 2 ? 0 : 8000;
      this.floorPos.setXYZ(i, s.x + a * s.dirX + b * nx, -s.depth, -(s.y + a * s.dirY + b * ny));
      this.floorData.setXYZW(i, 0, 0, -s.depth, kind);
    }
    this.floorPos.needsUpdate = this.floorData.needsUpdate = true;
  }

  private writeRibbon(s: SectionSlice, nx: number, ny: number, distance: number): void {
    const thick = 0.0032 * distance;
    const lift = 0.002 * distance;
    for (let i = 0; i < COLS; i++) {
      const col = Math.min(Math.max(i - 1, 0), s.columns - 1);
      const apron = i === 0 ? -APRON : i === COLS - 1 ? APRON : 0;
      const along = (col / (s.columns - 1) - 0.5) * s.length + apron;
      const eta = apron === 0 ? s.eta[col]! : 0;
      const x = s.x + along * s.dirX + lift * nx;
      const y = s.y + along * s.dirY + lift * ny;
      this.ribbonPos.setXYZ(2 * i, x, eta + thick, -y);
      this.ribbonPos.setXYZ(2 * i + 1, x, eta - thick * 0.4, -y);
      // No water line on dry land.
      const bed = s.field[((s.levels - 1) * s.columns + col) * SECTION_CHANNELS]!;
      const alpha = apron === 0 && eta - bed < 1e-3 ? 0 : 0.95;
      this.ribbonAlpha.setX(2 * i, alpha);
      this.ribbonAlpha.setX(2 * i + 1, alpha);
    }
    this.ribbonPos.needsUpdate = this.ribbonAlpha.needsUpdate = true;
  }

  private writeTracers(s: SectionSlice, nx: number, ny: number, distance: number): void {
    const lift = 0.003 * distance;
    const p: [number, number] = [0, 0];
    const pos = this.trailPos.array as Float32Array;
    for (let n = 0; n < this.tracers.count; n++) {
      // No particle where there is ground: its trail shrinks to a point.
      this.tracers.point(n, 0, s, p);
      const wet = p[1] >= bedHeight(s, p[0]);
      this.dotAlpha.setX(n, wet ? 1 : 0);
      for (let q = 0; q < TRAIL_POINTS; q++) {
        if (wet) this.tracers.point(n, q, s, p);
        const v = 3 * (n * TRAIL_POINTS + q);
        pos[v] = s.x + p[0] * s.dirX + lift * nx;
        pos[v + 1] = p[1];
        pos[v + 2] = -(s.y + p[0] * s.dirY + lift * ny);
      }
      const o = 3 * n * TRAIL_POINTS;
      this.dotPos.setXYZ(n, pos[o]!, pos[o + 1]!, pos[o + 2]!);
    }
    this.trailPos.needsUpdate = this.dotPos.needsUpdate = this.dotAlpha.needsUpdate = true;
  }

  dispose(): void {
    for (const m of [this.face, this.floor, this.ribbon, this.trails, this.dots]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
