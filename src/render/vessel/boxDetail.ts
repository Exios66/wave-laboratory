/**
 * Close-up detail on ship boxes (deckhouses, funnels, containers), drawn in their own shader on
 * High and Ultra: a rounded highlight along the edges of boxes that have no modelled bevel.
 *
 * Each box geometry carries its own frame as vertex attributes (`setBoxFrame`): the vertex
 * position in the box's frame and the box's half-size, with the bevel radius in w. Boxes are
 * merged into one mesh per material, so the frame travels with each vertex.
 *
 * Everything the patch adds sits inside `#ifdef SHIP_DETAIL` (finer touches inside
 * `SHIP_CINEMATIC`), so on Low and Medium, which compile neither, the program is the one three
 * builds for the material unpatched.
 */
import * as THREE from 'three';

/**
 * Store the box frame on every vertex. Call before the geometry is rotated or translated: the
 * position then is the position in the box's frame.
 */
export function setBoxFrame(geo: THREE.BufferGeometry, half: THREE.Vector3, bevel: number): void {
  const pos = geo.getAttribute('position');
  const n = pos.count;
  const local = new Float32Array(n * 3);
  const frame = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    local[i * 3] = pos.getX(i);
    local[i * 3 + 1] = pos.getY(i);
    local[i * 3 + 2] = pos.getZ(i);
    frame[i * 4] = half.x;
    frame[i * 4 + 1] = half.y;
    frame[i * 4 + 2] = half.z;
    frame[i * 4 + 3] = bevel;
  }
  geo.setAttribute('aBoxLocal', new THREE.BufferAttribute(local, 3));
  geo.setAttribute('aBoxHalf', new THREE.BufferAttribute(frame, 4));
}

const VERT_DECL = `
#ifdef SHIP_DETAIL
attribute vec3 aBoxLocal;
attribute vec4 aBoxHalf;
varying vec3 vBoxLocal;
varying vec4 vBoxHalf;
varying mat3 vBoxAxes;
#endif`;

const VERT_MAIN = `
#ifdef SHIP_DETAIL
vBoxLocal = aBoxLocal;
vBoxHalf = aBoxHalf;
vBoxAxes = normalMatrix;
#endif`;

const FRAG_DECL = `
#ifdef SHIP_DETAIL
varying vec3 vBoxLocal;
varying vec4 vBoxHalf;
varying mat3 vBoxAxes;
#endif`;

/**
 * The rounded edge. The face a fragment lies on is the one it is nearest (smallest distance);
 * the edge it approaches is the second nearest. Within the bevel radius of that edge the normal
 * turns toward the neighbouring face, reaching halfway at the edge itself, as on a rounded edge.
 * The turn fades out as the radius shrinks below a pixel and a half, so it never shimmers.
 */
const FRAG_NORMAL = `
#ifdef SHIP_DETAIL
{
  vec3 bd = vBoxHalf.xyz - abs(vBoxLocal);
  int i0 = bd.x <= bd.y ? (bd.x <= bd.z ? 0 : 2) : (bd.y <= bd.z ? 1 : 2);
  vec3 rest = bd;
  rest[i0] = 1e6;
  int i1 = rest.x <= rest.y ? (rest.x <= rest.z ? 0 : 2) : (rest.y <= rest.z ? 1 : 2);
  float edgeDist = rest[i1];
  float radius = vBoxHalf.w;
  if (radius > 0.0 && edgeDist < radius) {
    #ifdef SHIP_CINEMATIC
    float footprint = 1.0 * fwidth(edgeDist);
    #else
    float footprint = 1.5 * fwidth(edgeDist);
    #endif
    float fade = clamp(radius / max(footprint, 1e-5), 0.0, 1.0);
    vec3 axis = vec3(0.0);
    axis[i1] = vBoxLocal[i1] < 0.0 ? -1.0 : 1.0;
    vec3 side = normalize(vBoxAxes * axis);
    float w = 1.0 - edgeDist / radius;
    normal = normalize(mix(normal, side, 0.5 * w * fade));
  }
}
#endif`;

/**
 * Patch a ship box material. Chains onto whatever patch the material already has (the deckhouse
 * windows). `opts` carries the type's weathering, for the paint wear drawn with the detail.
 */
export function applyBoxDetail(
  mat: THREE.MeshStandardMaterial,
  opts: { grime: number; rust: number },
): void {
  const previous = mat.onBeforeCompile;
  const previousKey = mat.customProgramCacheKey;
  mat.userData.boxDetail = true;
  mat.userData.boxDetailWear = { grime: opts.grime, rust: opts.rust };
  mat.onBeforeCompile = (shader, renderer) => {
    previous.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERT_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERT_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAG_DECL}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${FRAG_NORMAL}`);
  };
  mat.customProgramCacheKey = () => {
    const d = mat.defines ?? {};
    return (
      `${previousKey.call(mat)}|box-detail` +
      ('SHIP_DETAIL' in d ? '-ship' : '') +
      ('SHIP_CINEMATIC' in d ? '-cine' : '')
    );
  };
}

/**
 * Switch the detail on (High and Ultra) and its Cinematic touches (Ultra with Cinematic). The
 * material recompiles only when its defines change. A no-op on a material `applyBoxDetail` left
 * unpatched.
 */
export function setShipDetail(mat: THREE.Material, on: boolean, cinematic: boolean): void {
  if (mat.userData.boxDetail !== true) return;
  const defines: Record<string, unknown> = { ...(mat.defines ?? {}) };
  const wantDetail = on;
  const wantCine = on && cinematic;
  if ('SHIP_DETAIL' in defines === wantDetail && 'SHIP_CINEMATIC' in defines === wantCine) return;
  delete defines.SHIP_DETAIL;
  delete defines.SHIP_CINEMATIC;
  if (wantDetail) defines.SHIP_DETAIL = '';
  if (wantCine) defines.SHIP_CINEMATIC = '';
  mat.defines = defines;
  mat.needsUpdate = true;
}
