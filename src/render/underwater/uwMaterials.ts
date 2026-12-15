/**
 * Shared shader patch for the underwater scenery materials. One `MeshStandardMaterial` per surface
 * type (seabed, plants, hard heads) is patched with
 *  - world-space animated caustics added as emission on every upward-facing surface, fading with depth
 *    by the water's K_d (so the seabed, kelp, rocks and wrecks all catch the same moving light);
 *  - optional vertex sway for plants (`UW_SWAY`), so instance matrices stay static between rebuilds.
 * The absorption pass fogs the result as for everything else underwater.
 */
import * as THREE from 'three';
import { HULL_SHADOW_GLSL } from './hullShadow';
import { UW_BLADE_H } from './uwGeometry';
import { SAND_GLSL } from './reefLook';

export interface UwUniforms {
  uUwTime: { value: number };
  /** Caustic brightness 0–1 (daylight × clarity). */
  uUwCaustic: { value: number };
  /** Diffuse attenuation K_d [1/m] of the water. */
  uUwKd: { value: THREE.Vector3 };
  /** Sway amplitude at the blade tip, in blade-local metres. */
  uUwSway: { value: number };
  /** Sand ripples: direction across the crests (Three.js x, z) and crest spacing [m]. */
  uUwRipple: { value: THREE.Vector3 };
  /** Refracted sun travel direction under the surface (unit, y-up). */
  uUwSunTravel: { value: THREE.Vector3 };
  /** Hull shadow map and its world → map matrix (`HullShadow`), while `UW_SHADOW` is on. */
  uUwShadow: { value: THREE.Texture | null };
  uUwShadowMatrix: { value: THREE.Matrix4 };
}

/**
 * Strength of the light a blade passes on when the sun is behind it: daylight caustic brightness
 * (0–1) times how squarely the eye looks into the refracted sun (0–1). Mirrored by `uwBacklit`.
 */
export function backlitGain(daylightCaustic: number, towardSun: number): number {
  return Math.min(1, Math.max(0, daylightCaustic * towardSun * BACKLIT_STRENGTH));
}
const BACKLIT_STRENGTH = 0.8;

/** Which surface a patched material draws: picks its detail branch. */
export type UwSurface = 'seabed' | 'plant' | 'hard';

export function createUwUniforms(): UwUniforms {
  return {
    uUwTime: { value: 0 },
    uUwCaustic: { value: 0 },
    uUwKd: { value: new THREE.Vector3(0.245, 0.052, 0.02) },
    uUwSway: { value: 0.4 },
    uUwRipple: { value: new THREE.Vector3(0, 1, 0.12) },
    uUwSunTravel: { value: new THREE.Vector3(0, -1, 0) },
    uUwShadow: { value: null },
    uUwShadowMatrix: { value: new THREE.Matrix4() },
  };
}

/**
 * Light focused by the wave facets at a point on the surface (0 dark, 1 bright): the god-ray
 * shafts in \`UnderwaterPass\` and the sparkle of marine snow inside them share it.
 */
export const SURFACE_LIGHT_GLSL = /* glsl */ `
float surfaceLight(vec2 q, float t) {
  float a = sin(q.x * 0.9 + t * 0.8 + sin(q.y * 0.6 - t * 0.5) * 1.4);
  float b = sin(q.y * 1.1 - t * 0.7 + sin(q.x * 0.5 + t * 0.4) * 1.2);
  float c = sin((q.x + q.y) * 0.55 + t * 0.6);
  return smoothstep(0.5, 0.95, (a * b + c * 0.5) * 0.5 + 0.5);
}`;

/** Caustic helpers (and the detail branch's noise), shared with the vessel hull's fouling. */
export const CAUSTIC_GLSL = /* glsl */ `
varying vec3 vUwWorld;
uniform float uUwTime;
uniform float uUwCaustic;
uniform vec3 uUwKd;
// Tiling interference caustics (three folded warps): bright, sharp networks of light.
float uwCaustic(vec2 p, float t) {
  vec2 i = p;
  float c = 1.0;
  float inten = 0.0075;
  for (int n = 0; n < 3; n++) {
    float tt = t * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 3.0;
  c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.5);
}
#if defined(UW_DETAIL) && defined(UW_PLANT)
varying vec3 vUwPlant;
#endif
#ifdef UW_SHADOW
${HULL_SHADOW_GLSL}
#endif
#ifdef UW_DETAIL
uniform vec3 uUwRipple;
uniform vec3 uUwSunTravel;
float uwBacklit(float daylightCaustic, float towardSun) {
  return clamp(daylightCaustic * towardSun * ${BACKLIT_STRENGTH.toFixed(2)}, 0.0, 1.0);
}
float uwHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float uwNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(uwHash(i), uwHash(i + vec2(1.0, 0.0)), u.x),
    mix(uwHash(i + vec2(0.0, 1.0)), uwHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float uwNoise3(vec3 p) {
  // Two value-noise slices blended along y: cheap 3D detail for rock and coral.
  float y = floor(p.y);
  float f = fract(p.y);
  f = f * f * (3.0 - 2.0 * f);
  return mix(uwNoise(p.xz + y * 17.13), uwNoise(p.xz + (y + 1.0) * 17.13), f);
}
#endif
`;

/** Seabed detail: sand ripples across `uUwRipple`, fine grain and silt patches (fragment). */
const SEABED_COLOR_GLSL = /* glsl */ `
#if defined(UW_DETAIL) && defined(UW_SEABED)
  vec2 uwP = vUwWorld.xz;
  vec2 uwDir = normalize(uUwRipple.xy);
  // Crests wander and break: warp the phase with noise along and across them.
  float uwAlong = dot(uwP, vec2(-uwDir.y, uwDir.x));
  float uwPh = (dot(uwP, uwDir) + 0.6 * uUwRipple.z * uwNoise(vec2(uwAlong * 1.3, 0.5))) / uUwRipple.z
    * 6.2831853 + 9.0 * uwNoise(uwP * 0.6) + 2.5 * uwNoise(uwP * 2.1);
  // Fade the ripples where they would alias (far away) and in calm patches between fields.
  float uwRAA = 1.0 - smoothstep(0.5, 1.5, fwidth(uwPh));
  float uwField = smoothstep(0.35, 0.65, uwNoise(uwP * 0.3 + 3.7)) * (0.55 + 0.45 * uwNoise(uwP * 0.9));
  float uwRip = uwRAA * uwField;
  float uwGrainAA = 1.0 - smoothstep(0.3, 1.0, fwidth(uwP.x * 30.0));
  float uwShade = 0.9 + 0.2 * uwNoise(uwP * 0.25)
    - 0.07 * sin(uwPh) * uwRip
    + (uwHash(floor(uwP * 30.0)) - 0.5) * 0.16 * uwGrainAA;
  // Darker, finer silt in the hollows of the relief noise.
  float uwSilt = smoothstep(0.55, 0.85, uwNoise(uwP * 0.07 + 11.0));
  diffuseColor.rgb *= uwShade * mix(1.0, 0.8, uwSilt);
#ifdef UW_DETAIL
  // Patches of pale-pink coral sand, green algal film and darker rubble (reefLook.ts sandPatch).
  // A guard of its own keeps the pinned base text of this block unchanged (reefPins.test.ts).
  diffuseColor.rgb *= uwSandPatch(uwP);
#endif
#endif
#if defined(UW_DETAIL) && defined(UW_PLANT)
  // Each blade its own green: up to 8% toward yellow or blue-green, and a little brighter or darker.
  float uwHue = vUwPlant.y * 2.0 - 1.0;
  diffuseColor.rgb *= vec3(1.0 + 0.08 * uwHue, 1.0, 1.0 - 0.08 * uwHue) * (0.92 + 0.16 * vUwPlant.z);
  // A darker midrib down the centre of each ribbon.
  diffuseColor.rgb *= mix(0.75, 1.0, smoothstep(0.06, 0.12, abs(vUwPlant.x)));
#endif
`;

/** Seabed and rock detail normals, added in world space and turned into view space. */
const DETAIL_NORMAL_GLSL = /* glsl */ `
#if defined(UW_DETAIL) && defined(UW_SEABED)
{
  vec3 uwFlat = normalize(cross(dFdx(vUwWorld), dFdy(vUwWorld)));
  float uwOnFloor = smoothstep(0.7, 0.9, abs(uwFlat.y));
  // Slope of an asymmetric ripple profile (steep lee face), about 1.5 cm high.
  float uwSlope = (cos(uwPh) + 0.35 * cos(2.0 * uwPh)) * 0.011 * 6.2831853 / uUwRipple.z;
  vec2 uwG = uwDir * uwSlope * uwRip * uwOnFloor;
  normal = normalize(normal + (viewMatrix * vec4(-uwG.x, 0.0, -uwG.y, 0.0)).xyz);
}
#endif
#if defined(UW_DETAIL) && defined(UW_HARD)
{
  vec3 uwQ = vUwWorld * 2.5;
  float uwE = 0.35;
  float uwN0 = uwNoise3(uwQ);
  vec3 uwG = vec3(uwNoise3(uwQ + vec3(uwE, 0.0, 0.0)), uwNoise3(uwQ + vec3(0.0, uwE, 0.0)),
    uwNoise3(uwQ + vec3(0.0, 0.0, uwE))) - uwN0;
  float uwAA = 1.0 - smoothstep(0.5, 1.5, fwidth(uwQ.x));
  normal = normalize(normal - (viewMatrix * vec4(uwG * 1.6 * uwAA, 0.0)).xyz);
  diffuseColor.rgb *= 0.85 + 0.3 * uwN0;
}
#endif
`;

/** Patch `material` in place. Call once per material, before its first render. */
export function patchUnderwaterMaterial(
  material: THREE.MeshStandardMaterial,
  uniforms: UwUniforms,
  opts: { sway?: boolean; surface?: UwSurface } = {},
): void {
  if (opts.sway) material.defines = { ...material.defines, UW_SWAY: '' };
  material.userData.uwSurface = opts.surface;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vUwWorld;
uniform float uUwTime;
uniform float uUwSway;
#if defined(UW_DETAIL) && defined(UW_PLANT)
attribute float aAcross;
varying vec3 vUwPlant;
#endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
#ifdef UW_SWAY
{
  float uwH = max(transformed.y, 0.0) / ${UW_BLADE_H.toFixed(1)};
  float uwPh = 0.0;
  #ifdef USE_INSTANCING
    uwPh = instanceMatrix[3][0] * 0.37 + instanceMatrix[3][2] * 0.53;
  #endif
  float uwBend = uwH * uwH * uUwSway;
  transformed.x += sin(uUwTime * 1.3 + uwPh + uwH * 1.7) * uwBend;
  transformed.z += cos(uUwTime * 1.05 + uwPh * 1.3 + uwH * 1.2) * uwBend * 0.6;
}
#endif`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
{
  vec4 uwP = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    uwP = instanceMatrix * uwP;
  #endif
  vUwWorld = (modelMatrix * uwP).xyz;
}
#if defined(UW_DETAIL) && defined(UW_PLANT)
{
  vec2 uwI = vec2(0.0);
  #ifdef USE_INSTANCING
    uwI = instanceMatrix[3].xz;
  #endif
  vUwPlant = vec3(aAcross, fract(sin(dot(uwI, vec2(12.9898, 78.233))) * 43758.5453),
    fract(sin(dot(uwI, vec2(39.3468, 11.135))) * 24634.6345));
}
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        // The sand helpers stay out of CAUSTIC_GLSL, which the hull's pinned fouling program shares.
        `#include <common>\n${CAUSTIC_GLSL}\n#ifdef UW_DETAIL\n${SAND_GLSL}\n#endif`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SEABED_COLOR_GLSL}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>\n${DETAIL_NORMAL_GLSL}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  float uwDepth = max(0.0, -vUwWorld.y);
  // Flat world normal from screen derivatives: caustics land on upward faces.
  vec3 uwN = normalize(cross(dFdx(vUwWorld), dFdy(vUwWorld)));
  float uwUp = smoothstep(0.25, 0.85, abs(uwN.y));
  float uwFade = exp(-uUwKd.g * 2.2 * uwDepth);
  float uwC = uwCaustic(vUwWorld.xz * 0.28, uUwTime * 0.5);
#ifdef UW_SHADOW
  // Caustics are the direct sun: none in the hull's shadow.
  uwC *= 1.0 - uwHullShadow(vUwWorld);
#endif
#ifdef UW_DETAIL
  // Brighter caustics on shallow floors (reefLook.ts shallowCaustic).
  uwC *= uwShallowCaustic(uwDepth);
#endif
  totalEmissiveRadiance += diffuseColor.rgb * uwC * uUwCaustic * uwFade * uwUp * 0.9;
#if defined(UW_DETAIL) && defined(UW_PLANT)
  // Back-lit translucency: with the refracted sun behind the blade, it glows green-gold.
  vec3 uwV = normalize(cameraPosition - vUwWorld);
  // Looking into the sun through the blade, or at the blade's shaded side (light passing through it).
  float uwBack = max(dot(uwN * sign(dot(uwN, uwV)), uUwSunTravel), 0.0);
  float uwToward = max(pow(max(dot(uwV, uUwSunTravel), 0.0), 4.0), 0.6 * uwBack * uwBack);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(0.9, 1.0, 0.55) * uwBacklit(uUwCaustic, uwToward) * uwFade;
#endif
}`,
      );
  };
  material.customProgramCacheKey = () =>
    `${opts.sway ? 'uw-sway' : 'uw'}${'UW_DETAIL' in (material.defines ?? {}) ? `-detail-${opts.surface ?? ''}` : ''}`;
}

const SURFACE_DEFINE: Record<UwSurface, string> = {
  seabed: 'UW_SEABED',
  plant: 'UW_PLANT',
  hard: 'UW_HARD',
};

/**
 * Switch a patched material's detail branch on or off (High, Ultra and Cinematic only). With it
 * off, every detail line is preprocessed away, so the lower tiers run their old programs.
 */
export function setUnderwaterDetail(material: THREE.Material, on: boolean): void {
  const defines: Record<string, unknown> = { ...(material.defines ?? {}) };
  const has = 'UW_DETAIL' in defines;
  if (has === on) return;
  const surface = material.userData.uwSurface as UwSurface | undefined;
  if (on) {
    defines.UW_DETAIL = '';
    if (surface) defines[SURFACE_DEFINE[surface]] = '';
  } else {
    delete defines.UW_DETAIL;
    for (const d of Object.values(SURFACE_DEFINE)) delete defines[d];
  }
  material.defines = defines;
  material.needsUpdate = true;
}

/**
 * Switch the hull-shadow test on a material whose shader includes `CAUSTIC_GLSL` (the scenery
 * materials and the fouled hull). On only while submerged with a shadow map drawn.
 */
export function setUnderwaterShadow(material: THREE.Material, on: boolean): void {
  // Called every frame: return before copying anything when there is nothing to change.
  if ('UW_SHADOW' in (material.defines ?? {}) === on) return;
  const defines: Record<string, unknown> = { ...(material.defines ?? {}) };
  if (on) defines.UW_SHADOW = '';
  else delete defines.UW_SHADOW;
  material.defines = defines;
  material.needsUpdate = true;
}
