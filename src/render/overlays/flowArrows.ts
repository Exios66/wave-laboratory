/**
 * Arrows for the orbital-velocity overlay: a grid of points fixed in the world, each drawing the
 * full velocity (east, north, up) of the surface water there. The vertex shader samples the
 * ocean's own displacement and velocity (the same GLSL as the colours under the arrows), so the
 * arrows ride the drawn surface and can never disagree with it. One instanced draw call.
 */
import * as THREE from 'three';
import { OCEAN_DISPLACEMENT_GLSL, OCEAN_OVERLAY_GLSL } from '../ocean/shaders';
import { setCoastDefine } from '../ocean/coastWater';

/** Arrows along each side of the grid. */
export const ARROW_GRID = 48;
/** Arrows across one camera distance, before the spacing is rounded to 1, 2 or 5. */
const PER_DISTANCE = 20;
/** Length of an arrow at the top of the colour scale, in grid spacings. */
const LENGTH = 1.6;

/** Grid spacing [m] for a camera `distance` metres from what it looks at. */
export function arrowSpacing(distance: number): number {
  const want = Math.max(distance / PER_DISTANCE, 0.5);
  const decade = Math.pow(10, Math.floor(Math.log10(want) + 1e-9));
  const m = want / decade;
  return decade * (m < 1.0001 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10);
}

export function arrowGridOrigin(centre: number, spacing: number): number {
  return Math.round(centre / spacing) * spacing;
}

/** Length [m] of the arrow for `speed` when the colour scale tops out at `top` [m/s]. */
export function arrowLength(speed: number, top: number, spacing: number): number {
  return LENGTH * spacing * Math.min(Math.max(speed, 0) / Math.max(top, 1e-6), 1);
}

/**
 * A flat arrow in (along, side): position.x runs from tail 0 to tip 1, position.y is the half
 * width. Layer 0 is the outline (grown by `aGrow` in the shader), drawn first; layer 1 the arrow.
 */
export function arrowGeometry(): THREE.InstancedBufferGeometry {
  // Shaft corners, then head corners, with the direction the outline grows in.
  const outline: [number, number, number, number][] = [
    [0, -0.05, -1, -1],
    [0.62, -0.05, 0, -1],
    [0.62, 0.05, 0, 1],
    [0, 0.05, -1, 1],
    [0.58, -0.17, -1, -1.6],
    [1, 0, 2.2, 0],
    [0.58, 0.17, -1, 1.6],
  ];
  const pos: number[] = [];
  const grow: number[] = [];
  const layer: number[] = [];
  for (const l of [0, 1]) {
    for (const [a, s, ga, gs] of outline) {
      pos.push(a, s, 0);
      grow.push(ga, gs);
      layer.push(l);
    }
  }
  const tris = [0, 1, 2, 0, 2, 3, 4, 5, 6];
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aGrow', new THREE.Float32BufferAttribute(grow, 2));
  g.setAttribute('aLayer', new THREE.Float32BufferAttribute(layer, 1));
  g.setIndex([...tris, ...tris.map((i) => i + outline.length)]);
  const cells = new Float32Array(2 * ARROW_GRID * ARROW_GRID);
  for (let j = 0, k = 0; j < ARROW_GRID; j++) {
    for (let i = 0; i < ARROW_GRID; i++) {
      cells[k++] = i - (ARROW_GRID - 1) / 2;
      cells[k++] = j - (ARROW_GRID - 1) / 2;
    }
  }
  g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
  g.instanceCount = ARROW_GRID * ARROW_GRID;
  return g;
}

const VERT = /* glsl */ `
attribute vec2 aGrow;
attribute float aLayer;
attribute vec2 aCell;
uniform vec2 uDrift;
uniform vec3 uGrid; // origin (east, north), spacing [m]
varying float vLayer;
${OCEAN_DISPLACEMENT_GLSL}
${OCEAN_OVERLAY_GLSL}
void main() {
  vLayer = aLayer;
  vec2 worldXY = uGrid.xy + aCell * uGrid.z;
  vec2 waterXY = worldXY - uDrift;
  float h = clamp(0.25 * uGrid.z, 0.25, 2.0);
  vec4 regSlope;
  vec3 d = seaDisplacement(waterXY, h, regSlope);
  vec3 v = seaOrbital(waterXY, h).xyz;
  float speed = length(v);
  // Shrink to nothing at the rim of the grid, so it has no visible edge.
  float rim = 1.0 - smoothstep(0.8, 1.0, length(aCell) / ${(ARROW_GRID / 2).toFixed(1)});
  float len = ${LENGTH.toFixed(1)} * uGrid.z * min(speed / max(uOverlayP.w, 1.0e-6), 1.0) * rim;
  if (len < 0.04 * uGrid.z) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 dir = vec3(v.x, v.z, -v.y) / speed;
  vec3 tail = vec3(worldXY.x + d.x, d.z, -(worldXY.y + d.y));
  // Clear of the water: an arrow pointing down ends at the surface, any other starts there.
  tail.y += 0.05 * uGrid.z + max(0.0, -dir.y) * len;
  vec3 side = cross(dir, cameraPosition - tail);
  side /= max(length(side), 1.0e-4);
  vec2 q = position.xy + (1.0 - aLayer) * aGrow * 0.035;
  vec3 p = tail + dir * (q.x * len) + side * (q.y * len);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
varying float vLayer;
void main() {
  gl_FragColor = vec4(vLayer > 0.5 ? vec3(1.0) : vec3(0.02, 0.03, 0.05), 1.0);
  #include <colorspace_fragment>
}
`;

export class FlowArrows {
  readonly object: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly grid = new THREE.Vector3(0, 0, 10);

  /** `ocean`: the ocean mesh's uniforms, shared by reference. */
  constructor(ocean: Record<string, THREE.IUniform>) {
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...ocean, uGrid: { value: this.grid } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    this.object = new THREE.Mesh(arrowGeometry(), this.material);
    this.object.name = 'flow-arrows';
    this.object.frustumCulled = false;
    this.object.visible = false;
    this.object.renderOrder = 5;
  }

  /** Whether the arrows follow the coast window (the ocean's `COAST` define). */
  setCoast(on: boolean): void {
    setCoastDefine(this.material, on);
  }

  /** Centre the grid on what the camera looks at (world plane, x east, y north). */
  update(centreX: number, centreY: number, distance: number): void {
    const s = arrowSpacing(distance);
    this.grid.set(arrowGridOrigin(centreX, s), arrowGridOrigin(centreY, s), s);
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}
