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
varying float vSheer;`;

const FRAG_DECL = /* glsl */ `
uniform vec3 uWeather; // (waterline z [m] in the hull frame, grime, rust)
uniform vec4 uDeck; // deck paint (linear rgb), 1 to paint the deck
varying vec3 vHullPos;
varying vec3 vHullNrm;
varying float vSheer;
float wHash(vec2 p) {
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
 * Add the weathering to a hull material. `waterline` is the body-frame height [m] of the design
 * waterline relative to the centre of gravity; the hull geometry carries an `aSheer` attribute
 * (`sheerHeights`). `deck` is the deck paint (sRGB hex). Does nothing for an unweathered type.
 */
export function applyHullWeathering(
  mat: THREE.MeshStandardMaterial,
  waterline: number,
  w: HullWeathering,
  deck: number,
): void {
  if (w.grime <= 0 && w.rust <= 0 && !w.deck) return;
  const uWeather = { value: { x: waterline, y: w.grime, z: w.rust } };
  const c = new THREE.Color(deck);
  const uDeck = { value: { x: c.r, y: c.g, z: c.b, w: w.deck ? 1 : 0 } };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeather = uWeather;
    shader.uniforms.uDeck = uDeck;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERT_DECL}`)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvHullPos = position;\nvHullNrm = normal;\nvSheer = aSheer;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAG_DECL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>${FRAG_WEATHER}
  // Worn deck paint: mottled where feet and cargo have scuffed it.
  float wScuff = wNoise(vHullPos.xz * 0.6) * 0.65 + wNoise(vHullPos.xz * 3.1) * 0.35;
  diffuseColor.rgb = mix(diffuseColor.rgb, uDeck.rgb * (0.86 + 0.24 * wScuff), wDeck);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.55, 0.6, 0.5), wGrime * 0.6);
  // Iron oxide (linear): brighter than dark hull paint, darker than white, so it reads on both.
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.12, 0.04), wRust * 0.75);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + 0.3 * wGrime + 0.4 * wRust, 0.0, 1.0);
  roughnessFactor = mix(roughnessFactor, 0.8, wDeck);`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
  #ifdef USE_CLEARCOAT
  material.clearcoat *= 1.0 - wDeck;
  #endif`,
      );
  };
  mat.customProgramCacheKey = () => 'vessel-hull-weathering';
}
