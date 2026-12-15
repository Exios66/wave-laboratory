/**
 * Close-up detail on ship boxes (deckhouses, funnels, containers), drawn in their own shader on
 * High and Ultra: a rounded highlight along the edges of boxes that have no modelled bevel, and
 * worn paint (grime at the foot of walls, rust weeping from the top edge, wear along the edges),
 * scaled by the type's weathering.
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
import { WEATHER_NOISE_GLSL } from './weathering';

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
uniform vec2 uBoxWear; // (grime, rust) of the vessel type
uniform float uBoxFoot; // contact darkening at the foot of walls: 1 on deckhouses, 0 on containers
varying vec3 vBoxLocal;
varying vec4 vBoxHalf;
varying mat3 vBoxAxes;
float boxGrime = 0.0;
float boxRust = 0.0;
${WEATHER_NOISE_GLSL}
// Distance to the nearest edge of the face this fragment lies on [m], and the axis of the
// neighbouring face across that edge.
void boxEdge(out float edgeDist, out int across) {
  vec3 bd = vBoxHalf.xyz - abs(vBoxLocal);
  int i0 = bd.x <= bd.y ? (bd.x <= bd.z ? 0 : 2) : (bd.y <= bd.z ? 1 : 2);
  vec3 rest = bd;
  rest[i0] = 1e6;
  across = rest.x <= rest.y ? (rest.x <= rest.z ? 0 : 2) : (rest.y <= rest.z ? 1 : 2);
  edgeDist = rest[across];
}
#endif`;

/**
 * Worn paint (with Cinematic, a finer octave chips the worn edges), and the foot of deckhouse walls darkened by up to 35% where they meet the deck
 * (containers already carry a darker foot in their painted texture). Grime darkens the lowest 0.8 m of each wall; rust weeps in streaks of uneven
 * length (up to 2 m) from the top edge of walls; within 6 cm of any edge the paint is worn,
 * rust-tinted on rusting types and paler on lightly weathered ones. All of it scales with the
 * type's weathering, so the validation hull and the submarine stay clean.
 */
const FRAG_WEAR = `
#ifdef SHIP_DETAIL
{
  float wE;
  int wK;
  boxEdge(wE, wK);
  float footH = vBoxLocal.y + vBoxHalf.y;
  float fromTop = vBoxHalf.y - vBoxLocal.y;
  float across = vBoxLocal.x - vBoxLocal.z;
  vec2 wp = vec2(vBoxLocal.x + vBoxLocal.z, vBoxLocal.y);
  float wall = step(0.05, fromTop) * step(0.05, footH);
  boxGrime = uBoxWear.x * (1.0 - smoothstep(0.0, 0.8, footH)) * (0.6 + 0.4 * wNoise(wp * 2.3));
  float streak = smoothstep(0.55, 0.85, wNoise(vec2(across * 1.9, 3.7)));
  float reach = 0.3 + 1.7 * wNoise(vec2(across * 0.7, 9.1));
  float rust = uBoxWear.y * streak * (1.0 - smoothstep(0.0, reach, fromTop)) * wall;
  float wornN = wNoise(wp * 9.0);
  #ifdef SHIP_CINEMATIC
  // A second, finer octave chips the worn edges; it fades out before its cells shrink to a pixel.
  float fineCells = 23.0 * max(fwidth(wp.x), fwidth(wp.y));
  wornN = mix(wornN, wNoise(wp * 23.0), 0.35 * (1.0 - smoothstep(0.25, 0.75, fineCells)));
  #endif
  // Clean types (the validation hull, the submarine) carry no wear at all.
  float boxWeathered = smoothstep(0.0, 0.15, max(uBoxWear.x, uBoxWear.y));
  float worn = (1.0 - smoothstep(0.0, 0.06, wE)) * smoothstep(0.35, 0.65, wornN) * boxWeathered;
  boxRust = max(rust, worn * uBoxWear.y);
  // Contact darkening: light reaches the foot of a wall from half the sky at most.
  diffuseColor.rgb *= 1.0 - uBoxFoot * 0.35 * (1.0 - smoothstep(0.0, 0.8, footH)) * wall;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.55, 0.6, 0.5), boxGrime * 0.6);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.12, 0.04), boxRust * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb * 1.25 + 0.04, vec3(1.0)),
    worn * (1.0 - uBoxWear.y) * 0.5);
}
#endif`;

const FRAG_ROUGH = `
#ifdef SHIP_DETAIL
roughnessFactor = clamp(roughnessFactor + 0.3 * boxGrime + 0.4 * boxRust, 0.0, 1.0);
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
  float edgeDist;
  int i1;
  boxEdge(edgeDist, i1);
  float radius = vBoxHalf.w;
  // Derivatives are taken before the branch: inside control flow that differs between
  // neighbouring pixels they are undefined.
  float edgeFw = fwidth(edgeDist);
  if (radius > 0.0 && edgeDist < radius) {
    #ifdef SHIP_CINEMATIC
    float footprint = 1.0 * edgeFw;
    #else
    float footprint = 1.5 * edgeFw;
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
 * windows). `opts` carries the type's weathering, for the paint wear drawn with the detail, and
 * `foot` (0–1) the contact darkening at the foot of walls.
 */
export function applyBoxDetail(
  mat: THREE.MeshStandardMaterial,
  opts: { grime: number; rust: number; foot?: number },
): void {
  const previous = mat.onBeforeCompile;
  const previousKey = mat.customProgramCacheKey;
  mat.userData.boxDetail = true;
  const uniforms = {
    uBoxWear: { value: new THREE.Vector2(opts.grime, opts.rust) },
    uBoxFoot: { value: opts.foot ?? 0 },
  };
  mat.userData.boxDetailUniforms = uniforms;
  mat.onBeforeCompile = (shader, renderer) => {
    previous.call(mat, shader, renderer);
    shader.uniforms.uBoxWear = uniforms.uBoxWear;
    shader.uniforms.uBoxFoot = uniforms.uBoxFoot;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERT_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERT_MAIN}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAG_DECL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${FRAG_WEAR}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>${FRAG_ROUGH}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${FRAG_NORMAL}`);
  };
  // The key the material had before this patch. Three's default key is the source of
  // onBeforeCompile, so it is read with the previous hook in place.
  const baseKey = (): string => {
    const patched = mat.onBeforeCompile;
    mat.onBeforeCompile = previous;
    try {
      return previousKey.call(mat);
    } finally {
      mat.onBeforeCompile = patched;
    }
  };
  // With the detail off the patched source resolves to the unpatched one (every addition sits
  // behind SHIP_DETAIL), so it keeps the unpatched key and shares that program on Low and Medium.
  mat.customProgramCacheKey = () => {
    const d = mat.defines ?? {};
    if (!('SHIP_DETAIL' in d)) return baseKey();
    return `${baseKey()}|box-detail-ship` + ('SHIP_CINEMATIC' in d ? '-cine' : '');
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
