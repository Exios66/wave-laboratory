/**
 * Weathering on hull paint, drawn in the hull's own shader: a film of grime along the waterline,
 * rust weeping down the topsides from the deck edge, and the deck itself painted its own matte
 * deck colour rather than the topside's gloss. Render-only and procedural (no textures): a few
 * value-noise lookups per hull pixel.
 *
 * Coordinates: the hull mesh is in the vessel group's frame, body x forward and body z up, which
 * Three.js holds as (x, y): `position.y` is the height above the centre of gravity.
 */
import * as THREE from 'three';
import type { VesselType } from '../../schema/experiment';
import { CAUSTIC_GLSL, type UwUniforms } from '../underwater/uwMaterials';

export interface HullWeathering {
  /** Waterline grime, 0 (clean) to 1 (a working barge). */
  grime: number;
  /** Rust streaks from the deck edge, 0 (none: wood, composite, new paint) to 1. */
  rust: number;
  /** Whether the hull's top surface is an open deck, painted the deck colour. */
  deck: boolean;
}

const WEATHERING: Record<VesselType, HullWeathering> = {
  'box-barge': { grime: 1, rust: 1, deck: true },
  // A validation hull: kept clean and one colour so it reads as a model.
  wigley: { grime: 0, rust: 0, deck: false },
  'cargo-ship': { grime: 0.8, rust: 0.6, deck: true },
  trawler: { grime: 1, rust: 0.9, deck: true },
  'patrol-boat': { grime: 0.45, rust: 0.12, deck: true },
  // Composite and wooden hulls collect a waterline scum but do not rust. The lifeboat's top is
  // its enclosed canopy, not a deck.
  lifeboat: { grime: 0.4, rust: 0, deck: false },
  'oil-tanker': { grime: 0.8, rust: 0.5, deck: true },
  'aircraft-carrier': { grime: 0.5, rust: 0.25, deck: true },
  'pirate-ship': { grime: 0.7, rust: 0, deck: true },
  'sloop-yacht': { grime: 0.3, rust: 0, deck: true },
  // Anechoic tiles under water, and a casing rather than a deck on top: nothing to see.
  submarine: { grime: 0, rust: 0, deck: false },
  catamaran: { grime: 0.35, rust: 0, deck: true },
};

export function hullWeathering(type: VesselType): HullWeathering {
  return WEATHERING[type];
}

/**
 * Height of the deck edge above each vertex [m], as a per-vertex attribute: the highest hull
 * point within `bin` metres along the length. Rust weeps from the local sheer, which rises a
 * long way toward the bow of most ships. `positions` are Three.js (x forward, y up).
 */
export function sheerHeights(positions: ArrayLike<number>, bin = 1): Float32Array {
  const n = positions.length / 3;
  let minX = Infinity;
  for (let i = 0; i < n; i++) minX = Math.min(minX, positions[i * 3]!);
  const top = new Map<number, number>();
  const key = (x: number) => Math.floor((x - minX) / bin);
  for (let i = 0; i < n; i++) {
    const k = key(positions[i * 3]!);
    const y = positions[i * 3 + 1]!;
    if (y > (top.get(k) ?? -Infinity)) top.set(k, y);
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const k = key(positions[i * 3]!);
    // A vertex on a bin edge sees its neighbours too, so the sheer has no steps at bin edges.
    out[i] = Math.max(
      top.get(k) ?? -Infinity,
      top.get(k - 1) ?? -Infinity,
      top.get(k + 1) ?? -Infinity,
    );
  }
  return out;
}

const VERT_DECL = /* glsl */ `
attribute float aSheer;
varying vec3 vHullPos;
varying vec3 vHullNrm;
varying float vSheer;
#ifdef HULL_FOULING
varying vec3 vUwWorld;
#endif`;

/** Hash and value noise shared by the hull's weathering and the deckhouse wear (boxDetail.ts). */
export const WEATHER_NOISE_GLSL = /* glsl */ `float wHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float wNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
    mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`;

const FRAG_DECL = /* glsl */ `
uniform vec3 uWeather; // (waterline z [m] in the hull frame, grime, rust)
uniform vec4 uDeck; // deck paint (linear rgb), 1 to paint the deck
varying vec3 vHullPos;
varying vec3 vHullNrm;
varying float vSheer;
${WEATHER_NOISE_GLSL}`;

/**
 * Grime and rust amounts at this hull pixel; also used for roughness. `side` keeps both off the
 * deck and the flat of the bottom.
 */
const FRAG_WEATHER = /* glsl */ `
  float wSide = smoothstep(0.25, 0.6, 1.0 - abs(normalize(vHullNrm).y));
  float wUp = vHullPos.y - uWeather.x;
  // Grime: a dark, faintly green film from the boot top to ~1 m above it, its upper edge ragged
  // where waves have washed higher.
  float wRag = wNoise(vec2(vHullPos.x * 0.45, 3.1)) * 0.7 + wNoise(vec2(vHullPos.x * 2.3, wUp * 2.0)) * 0.3;
  float wGrime = uWeather.y * wSide * smoothstep(-0.25, 0.05, wUp)
    * (1.0 - smoothstep(0.15, 0.55 + 0.6 * wRag, wUp));
  // Rust: thin streaks weeping down from the deck edge (scuppers and fittings), each its own
  // length, broken along the way.
  // Distance along the hull surface across the streaks: length on the sides, beam on a transom.
  float wAcross = vHullPos.x + vHullPos.z;
  float wDown = vSheer - vHullPos.y;
  float wCol = wNoise(vec2(wAcross * 1.7, 0.5));
  float wLen = 0.6 + 3.2 * wNoise(vec2(wAcross * 0.6, 7.7));
  float wRust = uWeather.z * wSide * smoothstep(0.55, 0.8, wCol)
    * smoothstep(-0.05, 0.25, wDown) * (1.0 - smoothstep(0.0, wLen, wDown))
    * (0.55 + 0.45 * wNoise(vec2(wAcross * 6.0, vHullPos.y * 1.3)))
    * step(0.2, wUp);
  // Deck: faces looking straight up, well above the waterline. The face's own normal (from the
  // screen-space slope of the position) keeps the paint line on the deck edge instead of
  // smearing it across the topmost strake as the smoothed vertex normals would.
  vec3 wFace = normalize(cross(dFdx(vHullPos), dFdy(vHullPos)));
  float wDeck = uDeck.w * smoothstep(0.75, 0.85, abs(wFace.y)) * step(0.5, wUp);`;

/**
 * Bottom fouling (High and Ultra): a green-brown slime film from the boot top to about 1.5 m below
 * the waterline, its lower edge ragged, and a speckle of barnacle and weed at about 5 cm.
 */
const FRAG_FOULING = /* glsl */ `
#ifdef HULL_FOULING
  float wBelow = -wUp;
  float wFoulRag = wNoise(vec2(wAcross * 0.7, 9.3)) * 0.6 + wNoise(vec2(wAcross, vHullPos.y) * 2.7) * 0.4;
  float wFoul = (0.4 + 0.6 * uWeather.y) * smoothstep(0.0, 0.12, wBelow)
    * (1.0 - smoothstep(0.3, 0.9 + 0.6 * wFoulRag, wBelow));
  float wFilm = 0.8 + 0.4 * wNoise(vec2(wAcross, vHullPos.y) * 1.3 + 5.1);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.2, 0.09) * wFilm, wFoul * 0.75);
  // Round specks 3–5 cm across, one chance per 7 cm cell, gathered in clusters.
  vec2 wSp = vec2(wAcross, vHullPos.y) * 15.0;
  vec2 wCell = floor(wSp);
  vec2 wOff = vec2(wHash(wCell), wHash(wCell + 7.3)) * 0.5 + 0.25;
  float wR = 0.2 + 0.18 * wHash(wCell + 3.1);
  float wSpeck = (1.0 - smoothstep(wR * 0.5, wR, length(fract(wSp) - wOff)))
    * step(0.6, wHash(wCell + 11.7)) * smoothstep(0.35, 0.65, wNoise(wSp * 0.08 + 2.3))
    * (1.0 - smoothstep(0.15, 0.5, fwidth(wSp.x))) * smoothstep(0.0, 0.05, wBelow)
    * (0.4 + 0.6 * wFoul);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.28, 0.22), wSpeck * 0.5);
#endif`;

/**
 * Caustics on the hull below the waterline while the camera is underwater (\`uUwCaustic\` is 0
 * above it). Full on the sides; on the flat of the bottom, only what the sand reflects back up.
 */
const FRAG_HULL_CAUSTICS = /* glsl */ `
#ifdef HULL_FOULING
if (uUwCaustic > 0.0) {
  float wSub = smoothstep(0.0, 0.1, -(vHullPos.y - uWeather.x));
  float wFacing = mix(0.35, 1.0, smoothstep(-0.85, -0.3, wFace.y));
  // Sunlight that has come down to this depth: red goes first, so the light is blue-green.
  vec3 wFade = exp(-uUwKd * max(0.0, -vUwWorld.y));
  float wC = uwCaustic(vUwWorld.xz * 0.28, uUwTime * 0.5);
  #ifdef UW_SHADOW
  wC *= 1.0 - uwHullShadow(vUwWorld);
  #endif
  totalEmissiveRadiance += diffuseColor.rgb * wC * uUwCaustic * wFade * wFacing * wSub * 0.9;
}
#endif`;

/**
 * Add the weathering to a hull material. `waterline` is the body-frame height [m] of the design
 * waterline relative to the centre of gravity; the hull geometry carries an `aSheer` attribute
 * (`sheerHeights`). `deck` is the deck paint (sRGB hex). Does nothing for an unweathered type.
 */
export function applyHullWeathering(
  mat: THREE.MeshStandardMaterial,
  waterline: number,
  w: HullWeathering,
  deck: number,
  uw?: UwUniforms,
): void {
  if (w.grime <= 0 && w.rust <= 0 && !w.deck) return;
  // Fouling needs the underwater layer's caustic uniforms; `setHullFouling` switches it.
  mat.userData.hullFouling = uw !== undefined;
  const uWeather = { value: { x: waterline, y: w.grime, z: w.rust } };
  const c = new THREE.Color(deck);
  const uDeck = { value: { x: c.r, y: c.g, z: c.b, w: w.deck ? 1 : 0 } };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeather = uWeather;
    shader.uniforms.uDeck = uDeck;
    if (uw) {
      shader.uniforms.uUwTime = uw.uUwTime;
      shader.uniforms.uUwCaustic = uw.uUwCaustic;
      shader.uniforms.uUwKd = uw.uUwKd;
      shader.uniforms.uUwShadow = uw.uUwShadow;
      shader.uniforms.uUwShadowMatrix = uw.uUwShadowMatrix;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERT_DECL}`)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvHullPos = position;\nvHullNrm = normal;\nvSheer = aSheer;\n#ifdef HULL_FOULING\nvUwWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#endif',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>${FRAG_DECL}\n#ifdef HULL_FOULING\n${CAUSTIC_GLSL}\n#endif`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>${FRAG_WEATHER}
  // Worn deck paint: mottled where feet and cargo have scuffed it.
  float wScuff = wNoise(vHullPos.xz * 0.6) * 0.65 + wNoise(vHullPos.xz * 3.1) * 0.35;
  diffuseColor.rgb = mix(diffuseColor.rgb, uDeck.rgb * (0.86 + 0.24 * wScuff), wDeck);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.55, 0.6, 0.5), wGrime * 0.6);
  // Iron oxide (linear): brighter than dark hull paint, darker than white, so it reads on both.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.12, 0.04), wRust * 0.75);${FRAG_FOULING}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + 0.3 * wGrime + 0.4 * wRust, 0.0, 1.0);
  roughnessFactor = mix(roughnessFactor, 0.8, wDeck);
  #ifdef HULL_FOULING
  roughnessFactor = mix(roughnessFactor, 0.9, wFoul);
  #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>${FRAG_HULL_CAUSTICS}`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
  #ifdef USE_CLEARCOAT
  material.clearcoat *= 1.0 - wDeck;
  #ifdef HULL_FOULING
  material.clearcoat *= 1.0 - wFoul;
  #endif
  #endif`,
      );
  };
  mat.customProgramCacheKey = () =>
    `vessel-hull-weathering${'HULL_FOULING' in (mat.defines ?? {}) ? '-fouling' : ''}`;
}

/**
 * Switch bottom fouling and underwater caustics on a weathered hull (High and Ultra). A no-op on a
 * material that `applyHullWeathering` left unpatched or patched without underwater uniforms.
 */
export function setHullFouling(mat: THREE.MeshStandardMaterial, on: boolean): void {
  if (mat.userData.hullFouling !== true) return;
  const defines: Record<string, unknown> = { ...(mat.defines ?? {}) };
  if ('HULL_FOULING' in defines === on) return;
  if (on) defines.HULL_FOULING = '';
  else delete defines.HULL_FOULING;
  mat.defines = defines;
  mat.needsUpdate = true;
}
