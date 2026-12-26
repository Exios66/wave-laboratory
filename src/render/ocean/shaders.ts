import { SPRAY_SPRITE_GLSL } from '../scene/effects';
import { COAST_GLSL } from './coastWater';
import {
  FINE_NEAR,
  FINE_TILE_C,
  FINE_TILE_D,
  FINE_WIND,
  SPARKLE_FOOT,
  SPARKLE_SUN,
} from './heroWater';

/** A GLSL float literal. */
const glf = (v: number): string => v.toFixed(4);

/**
 * GLSL for the GPU ocean. Three.js compiles these as GLSL 3 and maps `gl_FragColor` /
 * `varying` for us. The FFT passes are a line-by-line port of `ifftPasses.ts`.
 */

import { BREAKING_JACOBIAN } from '../../ocean/overlays';
import { FOAM_GATE_GLSL, FOAM_STRETCH_FLOOR, glslFloat } from './foamGate';
import { RIPPLE_ROUGHNESS_GLSL, SUBGRID_SLOPE_VARIANCE_GLSL } from './calmWater';

export const FFT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const FFT_FRAG = /* glsl */ `
uniform sampler2D uSrc;
uniform int uMode;
uniform int uBits;
uniform int uLen;
uniform float uSign;
varying vec2 vUv;

int bitReverse(int x, int bits) {
  int r = 0;
  for (int i = 0; i < 9; i++) {
    if (i >= bits) break;
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  return r;
}

vec2 cmul(vec2 a, vec2 b) {
  return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

void main() {
  int ix = int(gl_FragCoord.x);
  int iy = int(gl_FragCoord.y);
  vec2 result;
  if (uMode == 0) {
    result = texelFetch(uSrc, ivec2(bitReverse(ix, uBits), iy), 0).rg;
  } else if (uMode == 2) {
    result = texelFetch(uSrc, ivec2(ix, bitReverse(iy, uBits)), 0).rg;
  } else {
    int along = uMode == 1 ? ix : iy;
    int other = uMode == 1 ? iy : ix;
    int span = uLen >> 1;
    int pos = along & (uLen - 1);
    int block = along - pos;
    int k = pos < span ? pos : pos - span;
    int idxA = block + k;
    int idxB = idxA + span;
    ivec2 cA = uMode == 1 ? ivec2(idxA, other) : ivec2(other, idxA);
    ivec2 cB = uMode == 1 ? ivec2(idxB, other) : ivec2(other, idxB);
    vec2 a = texelFetch(uSrc, cA, 0).rg;
    vec2 b = texelFetch(uSrc, cB, 0).rg;
    float theta = uSign * 6.283185307179586 * float(k) / float(uLen);
    vec2 t = cmul(vec2(cos(theta), sin(theta)), b);
    result = pos < span ? a + t : a - t;
  }
  gl_FragColor = vec4(result, 0.0, 1.0);
}
`;

export const SPECTRUM_FRAG = /* glsl */ `
uniform sampler2D uH0;
uniform int uN;
uniform float uSize;
uniform float uTime;
uniform float uDepth;
uniform float uLambda;
uniform int uField;
// Overlay fields only (uField 3): metres under the mean surface the elevation is attenuated to.
uniform float uDepthBelow;
// Second-order bound waves (ocean/secondOrder.ts): their elevation spectrum on a uBoundN² grid of
// this same patch, natural FFT order. uBoundN = 0: none.
uniform sampler2D uBound;
uniform int uBoundN;

int wrapNeg(int i, int n) {
  return i == 0 ? 0 : n - i;
}

void main() {
  int ix = int(gl_FragCoord.x);
  int iy = int(gl_FragCoord.y);
  int n = uN;
  vec4 h = texelFetch(uH0, ivec2(ix, iy), 0);
  vec4 hn = texelFetch(uH0, ivec2(wrapNeg(ix, n), wrapNeg(iy, n)), 0);
  float ar = h.r;
  float ai = h.g;
  float omega = h.b;
  float br = hn.r;
  float bi = hn.g;
  float c = cos(omega * uTime);
  float s = sin(omega * uTime);
  float e1r = ar * c + ai * s;
  float e1i = ai * c - ar * s;
  float e2r = br * c + bi * s;
  float e2i = br * s - bi * c;
  float hr = e1r + e2r;
  float hi = e1i + e2i;
  int mx = ix < n / 2 ? ix : ix - n;
  int my = iy < n / 2 ? iy : iy - n;
  if (uField == 0) {
    int half_ = min(n, uBoundN) / 2;
    if (abs(mx) < half_ && abs(my) < half_) {
      ivec2 cell = ivec2(mx < 0 ? mx + uBoundN : mx, my < 0 ? my + uBoundN : my);
      vec2 b2 = texelFetch(uBound, cell, 0).rg;
      hr += b2.x;
      hi += b2.y;
    }
    gl_FragColor = vec4(hr, hi, 0.0, 1.0);
    return;
  }
  float dk = 6.283185307179586 / uSize;
  float kx = float(mx) * dk;
  float ky = float(my) * dk;
  float k = length(vec2(kx, ky));
  if (k < 1.0e-6) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float kh = min(k * uDepth, 20.0);
  float coth = 1.0 / tanh(kh);
  float ux = (kx / k) * coth;
  float uy = (ky / k) * coth;
  if (uField >= 2) {
    // Orbital-velocity overlay (mirrors evolveVelocitySpectra): dh/dt = -i w e1 + i w e2.
    float tr = omega * (e1i - e2i);
    float ti = omega * (e2r - e1r);
    if (uField == 3) {
      // w + i (h attenuated to depth d): cosh(k(h - d)) / cosh(kh), written without overflow.
      float hd = min(uDepth, 1.0e4);
      float dd = min(uDepthBelow, hd);
      float att = (exp(-k * dd) + exp(-k * (2.0 * hd - dd))) / (1.0 + exp(-2.0 * k * hd));
      gl_FragColor = vec4(tr - hi * att, ti + hr * att, 0.0, 1.0);
    } else {
      // Vx + i Vy: the displacement operator on dh/dt, without the choppiness factor.
      gl_FragColor = vec4(-ux * ti - uy * tr, ux * tr - uy * ti, 0.0, 1.0);
    }
    return;
  }
  float dxr = -uLambda * ux * hi;
  float dxi = uLambda * ux * hr;
  float dyr = -uLambda * uy * hi;
  float dyi = uLambda * uy * hr;
  gl_FragColor = vec4(dxr - dyi, dxi + dyr, 0.0, 1.0);
}
`;

/**
 * Slopes of one cascade by central differences in texel space:
 *   RGBA = (∂η/∂x, ∂η/∂y, ∂Dx/∂x, ∂Dy/∂y).
 * The fragment shader builds per-pixel normals and the Jacobian (foam) from these, so the
 * surface detail no longer depends on how dense the mesh is near the camera.
 */
export const GRADIENT_FRAG = /* glsl */ `
uniform sampler2D uDisp;
uniform int uN;
uniform float uTexel;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int n = uN;
  vec3 xp = texelFetch(uDisp, ivec2((p.x + 1) % n, p.y), 0).rgb;
  vec3 xm = texelFetch(uDisp, ivec2((p.x + n - 1) % n, p.y), 0).rgb;
  vec3 yp = texelFetch(uDisp, ivec2(p.x, (p.y + 1) % n), 0).rgb;
  vec3 ym = texelFetch(uDisp, ivec2(p.x, (p.y + n - 1) % n), 0).rgb;
  float inv = 0.5 / uTexel;
  gl_FragColor = vec4((xp.r - xm.r) * inv, (yp.r - ym.r) * inv, (xp.g - xm.g) * inv, (yp.b - ym.b) * inv);
}
`;

export const COMBINE_FRAG = /* glsl */ `
uniform sampler2D uHeight;
uniform sampler2D uDisp;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float eta = texelFetch(uHeight, p, 0).r;
  vec2 d = texelFetch(uDisp, p, 0).rg;
  gl_FragColor = vec4(eta, d.x, d.y, 1.0);
}
`;

/** Packs the two velocity transforms into one RGBA target: (ux, uy, w, elevation at depth d). */
export const COMBINE_VEL_FRAG = /* glsl */ `
uniform sampler2D uHoriz;
uniform sampler2D uVert;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 h = texelFetch(uHoriz, p, 0).rg;
  vec2 v = texelFetch(uVert, p, 0).rg;
  gl_FragColor = vec4(h.x, h.y, v.x, v.y);
}
`;

/** Shared noise helpers. */
export const NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

/**
 * Sky with weather: a clear-sky gradient that turns grey and darker as the cloud cover rises,
 * procedural clouds on a deck at 1.5 km drifting with the wind, the sun disc hidden behind
 * them, and lightning flashes. Shared by the sky dome and the water's reflections.
 */
const SKY = /* glsl */ `
uniform vec3 uSunDir;
uniform float uCloud;
uniform float uFlash;
// HDR boost of the sun disc, the sharp sun glint and lightning (1 = off, no bloom pass).
uniform float uSunHdr;
uniform float uSkyTime;
uniform vec2 uCloudDrift;
uniform float uCloudOctaves;
// Volumetric deck (sky/clouds.ts): march steps (0 = the flat deck) and base, top [km].
uniform float uCloudSteps;
uniform vec2 uCloudDeck;
// Baked coverage noise (sky/cloudMap.ts): centre [km, drifting frame] and width [km].
uniform sampler2D uCloudMapTex;
uniform vec3 uCloudMap;
// Day:night (scenery/lighting.ts). All 0 = plain daytime.
uniform float uNight;
uniform float uDusk;
uniform vec3 uMoonDir;
// Clear sky from single scattering (sky/atmosphere.ts): the sky-view table, its mean horizon
// and zenith, and the sunlight's colour after the air (1 at noon).
uniform sampler2D uSkyLut;
uniform vec3 uSkyHorizon;
uniform vec3 uSkyZenith;
uniform vec3 uSunTint;
${NOISE}
vec3 srgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}
// Mirrored by skyLightLevel() in scenery/lighting.ts: brighter through the golden hour, with
// a moonlight floor at night.
float daylight() {
  return min(1.0, clamp(uSunDir.y * 4.0 + 0.25, 0.08 + 0.14 * uNight, 1.0) + uDusk * 0.25);
}
// Overcast luminance follows the CIE overcast sky, L(θ) ∝ (1 + 2 sin θ) / 3: the horizon is a
// third as bright as the zenith, which is what keeps wave slopes visible under a grey sky.
vec3 overcastBase() {
  vec3 grey = srgbToLinear(vec3(0.62, 0.66, 0.70));
  vec3 storm = srgbToLinear(vec3(0.36, 0.39, 0.42));
  return mix(grey, storm, smoothstep(0.75, 1.0, uCloud));
}
float overcastAmount() {
  return smoothstep(0.2, 0.85, uCloud);
}
// Mirrored by horizonColor() in LabRenderer.ts (fog and clear colour).
// Clear-sky radiance along nd, read from the sky-view table (see sky/atmosphere.ts for the
// layout). Directions below the horizon read the horizon row.
const float SKY_LUT_N = 32.0;
vec3 clearSky(vec3 nd, vec3 sun) {
  vec2 hd = normalize(nd.xz + vec2(1e-5));
  vec2 hs = normalize(sun.xz + vec2(1e-5));
  float a = acos(clamp(dot(hd, hs), -1.0, 1.0)) / 3.14159265;
  float v = sqrt(clamp(nd.y, 0.0, 1.0) > 0.0 ? asin(clamp(nd.y, 0.0, 1.0)) / 1.5707963 : 0.0);
  vec2 uv = (vec2(a, v) * (SKY_LUT_N - 1.0) + 0.5) / SKY_LUT_N;
  return texture2D(uSkyLut, uv).rgb;
}
vec3 horizonColor() {
  vec3 c = mix(uSkyHorizon, overcastBase() * 0.62 * daylight(), overcastAmount());
  c = mix(c, srgbToLinear(vec3(0.15, 0.20, 0.30)) * (1.0 - 0.5 * overcastAmount()), uNight);
  return c + vec3(0.55, 0.6, 0.75) * uFlash * 0.6;
}
// The horizon in direction nd: the clear part varies with the azimuth from the sun (warm toward
// it, cool away), the overcast, night and lightning parts do not.
vec3 horizonColorDir(vec3 nd, vec3 sun) {
  float clearPart = (1.0 - overcastAmount()) * (1.0 - uNight);
  return horizonColor() + (clearSky(vec3(nd.x, 0.0, nd.z), sun) - uSkyHorizon) * clearPart;
}
// Coverage of the deck 0–1 at a point on it [km, world-anchored, drifting with the wind].
float deckCoverage(vec2 pKm, float octaves) {
  vec2 q = (pKm + uCloudDrift) * 0.35;
  float f = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 6; i++) {
    if (float(i) >= octaves) break;
    f += amp * vnoise(q);
    q = q * 2.03 + vec2(17.1, 3.7);
    amp *= 0.5;
  }
  float cover = uCloud;
  return smoothstep(1.0 - cover - 0.08, 1.0 - cover + 0.32, f + 0.12 * cover);
}
// The same coverage read from the baked map (one fetch); outside it, a cheap procedural stand-in.
float deckCoverageMap(vec2 pKm) {
  vec2 uv = (pKm + uCloudDrift - uCloudMap.xy) / uCloudMap.z + 0.5;
  if (uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return deckCoverage(pKm, 3.0);
  float f = texture2D(uCloudMapTex, uv).r;
  float cover = uCloud;
  return smoothstep(1.0 - cover - 0.08, 1.0 - cover + 0.32, f + 0.12 * cover);
}
// Where cloud rays start (world, metres) when gCloudOriginSet > 0.5; otherwise the camera. The
// water sets it to its own surface point so reflected clouds are the world-anchored deck.
vec3 gCloudOrigin = vec3(0.0);
float gCloudOriginSet = 0.0;
vec3 cloudEyeKm() {
  return (gCloudOriginSet > 0.5 ? gCloudOrigin : cameraPosition) * 1.0e-3;
}
// Opacity of the cloud the last skyColorSteps call composited (the dome masks its stars with it).
float gSkyCloudA = 0.0;
// Flat estimate: the coverage where the ray meets the middle of the deck.
float cloudDensity(vec3 dir) {
  if (uCloud < 0.02) return 0.0;
  vec3 eye = cloudEyeKm();
  float mid = 0.5 * (uCloudDeck.x + uCloudDeck.y);
  float rise = mid - eye.y;
  if (dir.y * rise <= 0.0) return 0.0;
  vec2 p = eye.xz + dir.xz / max(abs(dir.y), 0.03) * abs(rise);
  return deckCoverage(p, uCloudOctaves) * smoothstep(0.0, 0.12, abs(dir.y));
}
vec3 zenithColor() {
  vec3 zenith = mix(uSkyZenith, overcastBase() * 1.6 * daylight(), overcastAmount());
  return mix(zenith, srgbToLinear(vec3(0.04, 0.07, 0.15)) * (1.0 - 0.5 * overcastAmount()), uNight);
}
// Cloud: bright tops toward the sun, dark bases when the deck is thick.
vec3 cloudColor(vec3 nd, vec3 sun, float d) {
  float lit = 0.55 + 0.45 * max(dot(nd, sun), 0.0);
  vec3 cloudCol = mix(srgbToLinear(vec3(0.95, 0.96, 0.97)), srgbToLinear(vec3(0.30, 0.32, 0.36)), smoothstep(0.35, 1.0, uCloud));
  cloudCol *= lit * daylight();
  return cloudCol + vec3(0.8, 0.85, 1.0) * uFlash * (0.6 + 0.8 * d) * (1.0 + 0.5 * (uSunHdr - 1.0));
}
// Volumetric deck (mirrors sky/clouds.ts). Density 0–1 at a point [km]: the coverage sets how
// high the column towers, over a flat base. 'oct' trades detail for cost (light samples use 2).
float deckDensity(vec3 pKm, float detail) {
  float hf = (pKm.y - uCloudDeck.x) / max(uCloudDeck.y - uCloudDeck.x, 1.0e-3);
  if (hf <= 0.0 || hf >= 1.0) return 0.0;
  float cov = deckCoverageMap(pKm.xz);
  if (cov <= 0.001) return 0.0;
  float colH = 0.15 + 0.85 * cov;
  // Wisps on the flanks, near the eye only (one noise lookup).
  float wisp = detail > 0.5 ? 0.75 + 0.5 * vnoise(pKm.xz * 3.7 + vec2(hf * 2.3, -hf * 1.7)) : 1.0;
  return cov * smoothstep(0.0, 0.08, hf) * (1.0 - smoothstep(colH - 0.25, colH, hf * wisp));
}
float hgPhase(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * c, 1.0e-6), 1.5));
}
float cloudPhase(float c) {
  return 0.7 * hgPhase(c, 0.6) + 0.3 * hgPhase(c, -0.25);
}
float powderSun(float tau) {
  return exp(-tau) - 0.5 * exp(-3.0 * tau);
}
const float CLOUD_SIGMA = 14.0; // extinction at full density [1/km]
const float CLOUD_PATH_CAP = 8.0; // CLOUD_PATH_CAP_KM
// Radiance of the deck along dir (premultiplied) and its opacity. steps ≥ 1.
vec4 cloudMarch(vec3 dir, vec3 sun, float steps) {
  if (uCloud < 0.02) return vec4(0.0);
  vec3 eye = cloudEyeKm();
  float base = uCloudDeck.x;
  float top = uCloudDeck.y;
  float t0;
  float t1;
  bool inside = eye.y >= base && eye.y <= top;
  if (abs(dir.y) < 1.0e-4) {
    if (!inside) return vec4(0.0);
    t0 = 0.0;
    t1 = CLOUD_PATH_CAP;
  } else {
    float ta = (base - eye.y) / dir.y;
    float tb = (top - eye.y) / dir.y;
    t0 = max(0.0, min(ta, tb));
    t1 = max(ta, tb);
    if (t1 <= 0.0) return vec4(0.0);
    t1 = min(t1, t0 + CLOUD_PATH_CAP);
  }
  float dt = (t1 - t0) / steps;
  // Per-pixel offset along the ray (temporal AA smooths it).
  // Interleaved gradient noise (Jimenez 2014): finer and more even than white noise.
  float jit = steps > 1.5 ? fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) : 0.5;
  float mu = dot(dir, sun);
  float phase = min(cloudPhase(mu) * 12.566371, 4.0);
  float sunUp = smoothstep(-0.05, 0.05, sun.y);
  // A deep deck shades its own lower layers: less direct light gets in under heavy overcast.
  vec3 sunC = vec3(1.0, 0.97, 0.92) * uSunTint * daylight() * 2.4 * sunUp
    * (1.0 - 0.7 * smoothstep(0.7, 1.0, uCloud));
  vec3 amb = (0.45 * horizonColor() + 0.55 * zenithColor()) * 1.15;
  vec3 moonC = srgbToLinear(vec3(0.75, 0.82, 0.95)) * 0.12 * uNight * smoothstep(-0.04, 0.05, uMoonDir.y);
  float detail = t0 < 6.0 ? 1.0 : 0.0;
  vec3 col = vec3(0.0);
  float T = 1.0;
  for (int i = 0; i < 12; i++) {
    if (float(i) >= steps || T < 0.02) break;
    float t = t0 + (float(i) + jit) * dt;
    vec3 p = eye + dir * t;
    float d = deckDensity(p, detail);
    if (d <= 0.001) continue;
    float hf = (p.y - base) / max(top - base, 1.0e-3);
    float tauL = CLOUD_SIGMA * (deckDensity(p + sun * 0.1, 0.0) * 0.2 + deckDensity(p + sun * 0.4, 0.0) * 0.4);
    vec3 light = sunC * powderSun(tauL) * phase + amb * mix(0.35, 1.0, hf)
      + moonC * powderSun(tauL);
    float a = 1.0 - exp(-d * CLOUD_SIGMA * dt);
    col += T * a * light;
    T *= 1.0 - a;
  }
  float alpha = 1.0 - T;
  col += vec3(0.8, 0.85, 1.0) * uFlash * alpha * 0.9;
  // Distant cloud melts into the horizon haze; grazing rays below the deck fade out.
  float far = smoothstep(4.0, 25.0, t0);
  col = mix(col, horizonColor() * alpha, far * 0.75);
  float fade = inside ? 1.0 : smoothstep(0.0, 0.1, abs(dir.y));
  return vec4(col, alpha) * fade;
}
// The legacy flat deck, as premultiplied colour and opacity (low quality).
vec4 cloudFlat(vec3 dir, vec3 sun) {
  float d = cloudDensity(dir);
  return vec4(cloudColor(normalize(dir), sun, d), 1.0) * d * 0.92;
}
vec4 cloudLayer(vec3 dir, vec3 sun, float steps) {
  return steps > 0.5 ? cloudMarch(normalize(dir), sun, steps) : cloudFlat(dir, sun);
}
// discs = 0 leaves out the sun and moon discs (the water draws their glitter itself).
vec3 skyColorSteps(vec3 dir, vec3 sun, float discs, float steps);
vec3 skyColorExt(vec3 dir, vec3 sun, float discs) {
  return skyColorSteps(dir, sun, discs, uCloudSteps);
}
vec3 skyColorSteps(vec3 dir, vec3 sun, float discs, float steps) {
  vec3 horizon = horizonColor();
  vec3 zenith = zenithColor();
  vec3 below = horizon * 0.8;
  float up = pow(clamp(dir.y, 0.0, 1.0), 0.55);
  vec3 col = dir.y >= 0.0 ? mix(horizon, zenith, up) : mix(horizon, below, clamp(-dir.y, 0.0, 1.0));
  vec3 nd = normalize(dir);
  float clear = 1.0 - overcastAmount();
  // Clear sky: the table adds what the zenith-horizon gradient lacks (glow round the sun, a warm
  // horizon toward it at golden hour, a cooler one away from it).
  float clearPart = clear * (1.0 - uNight);
  vec3 lut = clearSky(nd, sun);
  col += (lut - mix(uSkyHorizon, uSkyZenith, dir.y >= 0.0 ? up : 0.0)) * clearPart
    * (dir.y >= 0.0 ? 1.0 : 1.0 - clamp(-dir.y * 4.0, 0.0, 1.0));
  vec4 cloud = cloudLayer(dir, sun, steps);
  float cloudA = clamp(cloud.a, 0.0, 1.0);
  gSkyCloudA = cloudA;
  if (uNight > 0.001) {
    float md = max(dot(nd, uMoonDir), 0.0);
    float moonUp = smoothstep(-0.04, 0.02, uMoonDir.y) * uNight * (1.0 - cloudA) * (1.0 - 0.8 * overcastAmount());
    col += srgbToLinear(vec3(0.85, 0.90, 1.0)) * (smoothstep(0.99965, 0.99985, md) * 0.9 * discs + pow(md, 60.0) * 0.06) * moonUp;
  }
  float clearSun = 1.0 - smoothstep(0.55, 0.95, uCloud);
  float sunGate = 1.0 - uNight * (1.0 - smoothstep(-0.06, 0.0, sun.y));
  float sunDisc = pow(max(dot(nd, sun), 0.0), 1400.0) * (1.0 - cloudA) * clearSun * sunGate * discs;
  // The clear-sky glow round the sun is in the table; thin cloud keeps a diffuse aureole.
  float glow = pow(max(dot(nd, sun), 0.0), 8.0) * overcastAmount() * (1.0 - 0.7 * uCloud);
  vec3 glowCol = mix(srgbToLinear(vec3(1.0, 0.85, 0.65)), srgbToLinear(vec3(1.0, 0.55, 0.25)), uDusk);
  col += srgbToLinear(vec3(1.0, 0.96, 0.88)) * uSunTint * sunDisc * 1.6 * uSunHdr;
  col += glowCol * glow * (0.28 + 0.35 * uDusk) * daylight() * (1.0 - uNight * (1.0 - smoothstep(-0.2, 0.0, sun.y)));
  col = col * (1.0 - cloudA) + cloud.rgb;
  col += vec3(0.6, 0.65, 0.85) * uFlash * 0.25;
  return col;
}
vec3 skyColor(vec3 dir, vec3 sun) {
  return skyColorExt(dir, sun, 1.0);
}
// The sky averaged over a wide cone about dir (no discs, clouds smeared to their mean): what
// very rough water reflects.
vec3 skyBlurred(vec3 dir, vec3 sun) {
  vec3 nd = normalize(dir);
  float up = pow(clamp(nd.y, 0.0, 1.0), 0.55);
  vec3 col = mix(horizonColor(), zenithColor(), up * 0.85);
  col += (clearSky(nd, sun) - mix(uSkyHorizon, uSkyZenith, up)) * (1.0 - overcastAmount()) * (1.0 - uNight) * 0.85;
  float glow = pow(max(dot(nd, sun), 0.0), 4.0) * overcastAmount() * (1.0 - 0.7 * uCloud);
  vec3 glowCol = mix(srgbToLinear(vec3(1.0, 0.85, 0.65)), srgbToLinear(vec3(1.0, 0.55, 0.25)), uDusk);
  col += glowCol * glow * (0.2 + 0.3 * uDusk) * daylight() * (1.0 - uNight * (1.0 - smoothstep(-0.2, 0.0, sun.y)));
  float cover = uCloud * smoothstep(0.0, 0.15, nd.y);
  col = mix(col, cloudColor(nd, sun, cover), cover * 0.75);
  return col + vec3(0.6, 0.65, 0.85) * uFlash * 0.25;
}
// Mean radiance of the sky dome (ambient light on foam and into the water).
vec3 skyAmbient() {
  return 0.45 * horizonColor() + 0.55 * zenithColor();
}
`;

/** Bakes the deck's raw coverage noise into the cloud map (sky/cloudMap.ts). */
export const CLOUD_MAP_FRAG = /* glsl */ `
uniform vec3 uOrigin;
varying vec2 vUv;
${NOISE}
void main() {
  vec2 w = uOrigin.xy + (vUv - 0.5) * uOrigin.z;
  vec2 q = w * 0.35;
  float f = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 6; i++) {
    f += amp * vnoise(q);
    q = q * 2.03 + vec2(17.1, 3.7);
    amp *= 0.5;
  }
  gl_FragColor = vec4(f, f, f, 1.0);
}
`;

/**
 * Breaking gate and foam injection; mirrored by whitecapGate() and foamInject() in foamSim.ts.
 * 'share' is a cascade's share of the surface compression (1 for the whole sea).
 */
const FOAM_GLSL = /* glsl */ `
${FOAM_GATE_GLSL}
float foamInject(float jacobian, float gate, float share, float onCrest) {
  float width = max(0.25 * share, 1.0e-3);
  return (1.0 - smoothstep(gate - width, gate, jacobian)) * (0.35 + 0.65 * onCrest);
}
`;

/**
 * One step of a cascade's foam map (see foamSim.ts): RG = (foam, fresh foam) decayed by the
 * step's survival fractions, topped up wherever the cascade breaks now.
 */
export const FOAM_SIM_FRAG = /* glsl */ `
uniform sampler2D uPrev;
uniform sampler2D uSlope;
uniform sampler2D uDisp;
uniform float uDecay;
uniform float uFreshDecay;
uniform float uWhitecap;
uniform float uShare;
uniform float uMargin;
uniform float uCascadeHs;
${FOAM_GLSL}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec2 prev = texelFetch(uPrev, p, 0).rg;
  vec4 s = texelFetch(uSlope, p, 0);
  float eta = texelFetch(uDisp, p, 0).r;
  float jacobian = (1.0 + s.z) * (1.0 + s.w);
  float onCrest = smoothstep(-0.15, 0.45, eta / uCascadeHs);
  float inject = foamInject(jacobian, foamGate(uWhitecap, 0.0, uShare, uMargin), uShare, onCrest);
  float foam = max(prev.r * uDecay, inject);
  float fresh = max(prev.g * uFreshDecay, inject);
  gl_FragColor = vec4(foam, fresh, 0.0, 1.0);
}
`;

/**
 * The sea's surface displacement at a point of the water frame: the cascades and the regular
 * (Stokes) waves. Shared by the ocean mesh and by the hull-wetting hook, which finds the
 * waterline with it (the render side has no CPU ocean; these textures are the drawn sea).
 */
export const OCEAN_DISPLACEMENT_GLSL = /* glsl */ `
uniform sampler2D uC0;
uniform sampler2D uC1;
uniform sampler2D uC2;
uniform sampler2D uC3;
uniform float uSize0;
uniform float uSize1;
uniform float uSize2;
uniform float uSize3;
uniform float uCount;
uniform float uN;
uniform float uTime;
uniform float uLambda;
uniform float uHasMips;
uniform vec4 uRegA[48];
uniform vec4 uRegB[48];
uniform float uRegularCount;
#ifdef COAST
${COAST_GLSL}
#endif
// Nonlinear steady waves (Stokes 5, cnoidal, solitary); layout in render/ocean/nonlinearMirror.ts.
uniform vec4 uNlA[4];
uniform vec4 uNlB[4];
uniform vec4 uNlH[24];
uniform float uNlCount;
uniform float uNlDepth;
// Displacement of one cascade, low-passed to the local vertex spacing h: the mip level whose
// texels are about as large as the mesh cells (or a fade when mips are unavailable).
vec3 cascadeSample(sampler2D tex, float size, vec2 worldXY, float h) {
  float texel = size / uN;
  float lod = max(0.0, log2(h / texel) + 0.5);
  vec4 t = textureLod(tex, worldXY / size + (0.5 / uN), lod);
  float w = uHasMips > 0.5 ? 1.0 : 1.0 - smoothstep(0.5, 2.0, lod);
  return vec3(t.g, t.b, t.r) * w;
}

// Nonlinear waves: a cosine series of the elevation (harmonic n has wavenumber n k and the
// orbital ratio coth(n k h)), or an analytic sech2 hump. Mirrored by mirrorNonlinearSample().
// Peregrine breather (ocean/breather.ts): (η, quadrature, ∂η/∂s, ∂quadrature/∂s) for a unit fade.
vec4 breatherSample(vec4 a, vec4 b, vec2 focus, float theta, vec2 worldXY) {
  float eps = a.y * b.z;
  float xs = 2.8284271 * eps * a.y;
  float t = uTime - focus.y;
  float X = xs * (dot(b.xy, worldXY) - focus.x - b.w * t);
  float T = eps * eps * a.x * t;
  float D = 1.0 + X * X + T * T;
  float f = 4.0 / D;
  float fs = -f / D * 2.0 * X * xs;
  vec2 env = vec2(f - 1.0, -T * f);
  vec2 envS = vec2(fs, -T * fs);
  float c = b.z * cos(theta - 0.5 * T);
  float s = b.z * sin(theta - 0.5 * T);
  float re = c * env.x - s * env.y;
  float im = s * env.x + c * env.y;
  return vec4(re, im, -a.y * im + c * envS.x - s * envS.y, a.y * re + s * envS.x + c * envS.y);
}

vec3 nonlinearSample(vec2 worldXY, float h, out vec4 slope) {
  vec3 d = vec3(0.0);
  slope = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    if (float(i) + 0.5 > uNlCount) break;
    vec4 a = uNlA[i];
    vec4 b = uNlB[i];
    float shelter = 1.0;
#ifdef COAST
    shelter = coastNlFactor(i);
#endif
    float theta = a.y * dot(b.xy, worldXY) - a.x * uTime + a.z;
    if (a.w < 1.5) {
      for (int q = 0; q < 6; q++) {
        vec4 hv = uNlH[i * 6 + q];
        for (int c4 = 0; c4 < 4; c4++) {
          float amp0 = hv[c4];
          if (amp0 == 0.0) continue;
          float n = float(q * 4 + c4 + 1);
          float wavelength = 6.2831853 / (n * a.y);
          float amp = shelter * amp0 * smoothstep(2.0 * h, 4.0 * h, wavelength);
          float xk = n * a.y * uNlDepth;
          float coth = xk > 20.0 ? 1.0 : 1.0 / tanh(xk);
          float s = sin(n * theta);
          float c = cos(n * theta);
          float horiz = -uLambda * amp * coth * s;
          d.xy += horiz * b.xy;
          d.z += amp * c;
          float deta = -amp * n * a.y * s;
          float dd = -uLambda * amp * coth * n * a.y * c;
          slope += vec4(deta * b.x, deta * b.y, dd * b.x * b.x, dd * b.y * b.y);
        }
      }
    } else if (a.w > 2.5) {
      vec4 e = shelter * smoothstep(2.0 * h, 4.0 * h, 6.2831853 / a.y)
        * breatherSample(a, b, uNlH[i * 6].xy, theta, worldXY);
      d.xy -= uLambda * e.y * b.xy;
      d.z += e.x;
      slope += vec4(e.z * b.xy, -uLambda * e.w * b.xy * b.xy);
    } else {
      float spacing = uNlH[i * 6].x;
      float kappa = b.w;
      float amp = shelter * b.z * smoothstep(2.0 * h, 4.0 * h, 4.0 / kappa);
      float xi = theta / a.y;
      float x = xi - spacing * floor(xi / spacing + 0.5);
      float q = min(kappa * abs(x), 30.0);
      float ch = cosh(q);
      float sech2 = 1.0 / (ch * ch);
      float th = tanh(clamp(kappa * x, -20.0, 20.0));
      float thHalf = tanh(min(0.5 * kappa * spacing, 20.0));
      float disp = -(amp / (uNlDepth * kappa)) * (th - 2.0 * x / spacing * thHalf);
      d.xy += uLambda * disp * b.xy;
      d.z += amp * sech2;
      float deta = -2.0 * amp * kappa * sech2 * th;
      float dd = uLambda * (-(amp / uNlDepth) * sech2 + amp / (uNlDepth * kappa) * (2.0 / spacing) * thHalf);
      slope += vec4(deta * b.x, deta * b.y, dd * b.x * b.x, dd * b.y * b.y);
    }
  }
  return d;
}

vec3 regularSample(vec2 worldXY, float h, out vec4 slope) {
  vec3 d = vec3(0.0);
  slope = vec4(0.0);
  for (int i = 0; i < 48; i++) {
    if (float(i) + 0.5 > uRegularCount) break;
    vec4 a = uRegA[i];
    vec4 b = uRegB[i];
    float wavelength = 6.2831853 / max(a.z, 1.0e-6);
    float fade = smoothstep(2.0 * h, 4.0 * h, wavelength);
    float amp = a.x * fade;
#ifdef COAST
    amp *= coastRegFactor(i);
#endif
    float theta = a.z * dot(b.xy, worldXY) - a.y * uTime + a.w;
    float s = sin(theta);
    float c = cos(theta);
    float coth = b.z;
    float sigma = 1.0 / max(coth, 1.0e-3);
    // Same as stokesSecondAmplitude(): held at a/4 so shallow water gets no second crest.
    float a2 = (uLambda > 0.001 && b.w > 0.5)
      ? min((a.z * amp * amp * 0.25) * (3.0 - sigma * sigma) / (sigma * sigma * sigma), 0.25 * amp)
      : 0.0;
    float horiz = -uLambda * amp * coth * s;
    d.x += horiz * b.x;
    d.y += horiz * b.y;
    d.z += amp * c + a2 * cos(2.0 * theta);
    float deta = -amp * a.z * s - 2.0 * a2 * a.z * sin(2.0 * theta);
    float dd = -uLambda * amp * coth * a.z * c;
    slope += vec4(deta * b.x, deta * b.y, dd * b.x * b.x, dd * b.y * b.y);
  }
  if (uNlCount > 0.5) {
    vec4 nlSlope;
    d += nonlinearSample(worldXY, h, nlSlope);
    slope += nlSlope;
  }
  return d;
}

/** Total displacement (x, y, z-up) at a water-frame point; h is the local mesh spacing [m]. */
vec3 seaDisplacement(vec2 waterXY, float h, out vec4 regSlope) {
#ifdef COAST
  // The coast's shelter, shoaling and breaking where this water is now (coastWater.ts).
  coastF = coastFactors(waterXY + uCoastDrift);
#endif
  vec3 d = regularSample(waterXY, h, regSlope);
#ifdef COAST
  if (uCount > 0.5) d += coastBand(0) * cascadeSample(uC0, uSize0, waterXY, h);
  if (uCount > 1.5) d += coastBand(1) * cascadeSample(uC1, uSize1, waterXY, h);
  if (uCount > 2.5) d += coastBand(2) * cascadeSample(uC2, uSize2, waterXY, h);
  if (uCount > 3.5) d += coastBand(3) * cascadeSample(uC3, uSize3, waterXY, h);
#else
  if (uCount > 0.5) d += cascadeSample(uC0, uSize0, waterXY, h);
  if (uCount > 1.5) d += cascadeSample(uC1, uSize1, waterXY, h);
  if (uCount > 2.5) d += cascadeSample(uC2, uSize2, waterXY, h);
  if (uCount > 3.5) d += cascadeSample(uC3, uSize3, waterXY, h);
#endif
  return d;
}
`;

/**
 * Orbital velocity and attenuated elevation of the sea at a water-frame point, for the velocity
 * and dynamic-pressure overlays. Per-cascade textures hold (ux, uy, w, elevation at depth d), made
 * by SPECTRUM_FRAG fields 2 and 3 only while one of those overlays is on. Regular and focused
 * components are summed analytically (mirror: `regularOverlay` in ocean/overlays.ts).
 * uOverlayP = (depth d under the mean surface [m], water depth [m], elevation scale [m], speed scale [m/s]).
 */
export const OCEAN_OVERLAY_GLSL = /* glsl */ `
uniform sampler2D uV0;
uniform sampler2D uV1;
uniform sampler2D uV2;
uniform sampler2D uV3;
uniform float uOverlay;
uniform vec4 uOverlayP;

// cosh(k(h - d)) / cosh(kh) without overflow.
float depthAtten(float k, float d, float h) {
  return (exp(-k * d) + exp(-k * (2.0 * h - d))) / (1.0 + exp(-2.0 * k * h));
}

vec4 cascadeVelocity(sampler2D tex, float size, vec2 worldXY, float h) {
  float texel = size / uN;
  float lod = max(0.0, log2(h / texel) + 0.5);
  float w = uHasMips > 0.5 ? 1.0 : 1.0 - smoothstep(0.5, 2.0, lod);
  return textureLod(tex, worldXY / size + (0.5 / uN), lod) * w;
}

// The nonlinear waves' part of seaOrbital (mirror: nonlinearOverlay in ocean/overlays.ts).
vec4 nonlinearOrbital(vec2 waterXY, float h, float d, float hd) {
  vec4 o = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    if (float(i) + 0.5 > uNlCount) break;
    vec4 a = uNlA[i];
    vec4 b = uNlB[i];
    float shelter = 1.0;
#ifdef COAST
    shelter = coastNlFactor(i);
#endif
    float theta = a.y * dot(b.xy, waterXY) - a.x * uTime + a.z;
    if (a.w < 1.5) {
      for (int q = 0; q < 6; q++) {
        vec4 hv = uNlH[i * 6 + q];
        for (int c4 = 0; c4 < 4; c4++) {
          if (hv[c4] == 0.0) continue;
          float n = float(q * 4 + c4 + 1);
          float k = n * a.y;
          float amp = shelter * hv[c4] * smoothstep(2.0 * h, 4.0 * h, 6.2831853 / k);
          float xk = k * uNlDepth;
          float coth = xk > 20.0 ? 1.0 : 1.0 / tanh(xk);
          float c = cos(n * theta);
          o.xy += amp * n * a.x * coth * c * b.xy;
          o.z += amp * n * a.x * sin(n * theta);
          o.w += amp * c * depthAtten(k, d, hd);
        }
      }
    } else if (a.w > 2.5) {
      vec4 e = shelter * smoothstep(2.0 * h, 4.0 * h, 6.2831853 / a.y)
        * breatherSample(a, b, uNlH[i * 6].xy, theta, waterXY);
      o.xy += a.x * e.x * b.xy;
      o.z += a.x * e.y;
      o.w += e.x * depthAtten(a.y, d, hd);
    } else {
      float spacing = uNlH[i * 6].x;
      float kappa = b.w;
      float amp = shelter * b.z * smoothstep(2.0 * h, 4.0 * h, 4.0 / kappa);
      float xi = theta / a.y;
      float x = xi - spacing * floor(xi / spacing + 0.5);
      float ch = cosh(min(kappa * abs(x), 30.0));
      float eta = amp / (ch * ch);
      float speed = a.x / a.y;
      o.xy += speed * eta / uNlDepth * b.xy;
      o.z += speed * 2.0 * kappa * eta * tanh(clamp(kappa * x, -20.0, 20.0));
      o.w += eta;
    }
  }
  return o;
}

/** (u, v, w, elevation at depth d) */
vec4 seaOrbital(vec2 waterXY, float h) {
  vec4 o = vec4(0.0);
  float hd = min(uOverlayP.y, 1.0e4);
  float d = min(uOverlayP.x, hd);
  for (int i = 0; i < 48; i++) {
    if (float(i) + 0.5 > uRegularCount) break;
    vec4 a = uRegA[i];
    vec4 b = uRegB[i];
    float wavelength = 6.2831853 / max(a.z, 1.0e-6);
    float amp = a.x * smoothstep(2.0 * h, 4.0 * h, wavelength);
#ifdef COAST
    amp *= coastRegFactor(i);
#endif
    float theta = a.z * dot(b.xy, waterXY) - a.y * uTime + a.w;
    float s = sin(theta);
    float c = cos(theta);
    float sigma = 1.0 / max(b.z, 1.0e-3);
    float a2 = (uLambda > 0.001 && b.w > 0.5)
      ? min((a.z * amp * amp * 0.25) * (3.0 - sigma * sigma) / (sigma * sigma * sigma), 0.25 * amp)
      : 0.0;
    float uh = amp * a.y * b.z * c;
    o.xy += uh * b.xy;
    o.z += amp * a.y * s;
    o.w += amp * c * depthAtten(a.z, d, hd) + a2 * cos(2.0 * theta) * depthAtten(2.0 * a.z, d, hd);
  }
  if (uNlCount > 0.5) o += nonlinearOrbital(waterXY, h, d, hd);
#ifdef COAST
  // coastF was set for this point by seaDisplacement.
  if (uCount > 0.5) o += coastBand(0) * cascadeVelocity(uV0, uSize0, waterXY, h);
  if (uCount > 1.5) o += coastBand(1) * cascadeVelocity(uV1, uSize1, waterXY, h);
  if (uCount > 2.5) o += coastBand(2) * cascadeVelocity(uV2, uSize2, waterXY, h);
  if (uCount > 3.5) o += coastBand(3) * cascadeVelocity(uV3, uSize3, waterXY, h);
#else
  if (uCount > 0.5) o += cascadeVelocity(uV0, uSize0, waterXY, h);
  if (uCount > 1.5) o += cascadeVelocity(uV1, uSize1, waterXY, h);
  if (uCount > 2.5) o += cascadeVelocity(uV2, uSize2, waterXY, h);
  if (uCount > 3.5) o += cascadeVelocity(uV3, uSize3, waterXY, h);
#endif
  return o;
}
`;

export const OCEAN_VERT = /* glsl */ `
attribute float aCell;
uniform float uMeshScale;
uniform vec2 uDrift;
varying vec3 vThreePos;
varying vec2 vLabel;
varying float vEta;
varying vec4 vRegSlope;
varying float vCell;
varying vec4 vOrbital;
#ifdef COAST
varying vec4 vCoast;
varying float vCoastBreak;
#endif
${OCEAN_DISPLACEMENT_GLSL}
${OCEAN_OVERLAY_GLSL}

void main() {
  vec3 base = (modelMatrix * vec4(position, 1.0)).xyz;
  vec2 worldXY = vec2(base.x, -base.z);
  // The sea lives in the frame of the moving water: sample it where the current carried this
  // point from (uDrift = current × time), as the CPU physics does.
  vec2 waterXY = worldXY - uDrift;
  float h = max(aCell * uMeshScale, 0.02);
  vec4 regSlope;
  vec3 d = seaDisplacement(waterXY, h, regSlope);
#ifdef COAST
  vCoast = coastF;
  vCoastBreak = coastBreaking(worldXY);
#endif
  vec3 p = vec3(worldXY.x + d.x, d.z, -(worldXY.y + d.y));
  vThreePos = p;
  vLabel = waterXY;
  vEta = d.z;
  vRegSlope = regSlope;
  vCell = h;
  // Velocity and pressure overlays only (modes 5 and 6).
  vOrbital = (uOverlay > 4.5 && uOverlay < 6.5) ? seaOrbital(waterXY, h) : vec4(0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

/**
 * Stars and the Milky Way in the star frame (`uCelestial`, `uGalPole`, `uGalCentre`): the sky
 * dome's, shared with the ocean's view of the night sky from below (High and Ultra).
 */
export const STARS_GLSL = /* glsl */ `float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z);
}
float fbm3(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * vnoise3(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    amp *= 0.5;
  }
  return sum;
}
// One layer of procedural stars on a grid of cells over the star frame: one candidate star per
// cell, kept when its hash beats the threshold. Returns colour-weighted brightness.
vec3 starLayer(vec3 c, float scale, float keep, float twinkleT) {
  vec3 p = c * scale;
  vec3 cell = floor(p);
  float n = hash13(cell);
  if (n < keep) return vec3(0.0);
  vec3 jitter = vec3(hash13(cell + 11.3), hash13(cell + 27.1), hash13(cell + 43.7)) * 0.5 + 0.25;
  float r = length(fract(p) - jitter);
  float mag = (n - keep) / (1.0 - keep);
  float core = (1.0 - smoothstep(0.0, 0.22, r)) * (0.25 + 0.75 * mag * mag);
  float tw = 0.78 + 0.22 * sin(twinkleT * (2.0 + 5.0 * fract(n * 91.7)) + n * 400.0);
  // Blue-white to warm orange, most stars near white.
  float temp = fract(n * 53.1);
  vec3 tint = temp < 0.2 ? vec3(1.0, 0.78, 0.6) : temp < 0.5 ? vec3(1.0, 0.95, 0.88) : vec3(0.78, 0.86, 1.0);
  return tint * core * tw;
}
// The Milky Way: a band along the galactic plane, broad and bright toward the core, with
// star clouds, a dark dust rift down the middle and dust lanes breaking it up.
// Returns linear radiance; 'density' (0-1) says how crowded with stars the band is here.
vec3 milkyWay(vec3 c, out float density) {
  vec3 east = normalize(cross(uGalPole, uGalCentre));
  float lat = asin(clamp(dot(c, uGalPole), -1.0, 1.0));
  density = 0.0;
  if (abs(lat) > 0.8) return vec3(0.0);
  float lon = atan(dot(c, east), dot(c, uGalCentre));
  float toCore = exp(-lon * lon / (2.0 * 0.75 * 0.75));
  // Warp the band so it meanders rather than running as a perfect great circle.
  float warp = (fbm3(c * 2.2) - 0.5) * 0.1;
  float l = lat + warp;
  float width = 0.1 + 0.12 * toCore;
  float band = exp(-l * l / (2.0 * width * width));
  // The bulge: a fat glow around the core.
  float bulge = exp(-(l * l * 1.8 + lon * lon * 0.8) / (2.0 * 0.15 * 0.15));
  // Knotty star clouds at two scales.
  float clouds = fbm3(c * 8.0);
  float fine = fbm3(c * 44.0);
  float knots = smoothstep(0.35, 0.8, clouds) * (0.3 + 0.7 * smoothstep(0.32, 0.72, fine));
  float glow = band * (0.15 + 0.85 * knots) * (0.45 + 0.9 * toCore);
  glow += bulge * (0.8 + 0.6 * fine);
  // The Great Rift: a ragged dark lane just off the plane, widest toward the core.
  float riftOff = l - 0.02 - 0.03 * sin(lon * 2.3) - (fbm3(c * 14.0) - 0.5) * 0.05;
  float riftW = 0.022 + 0.03 * toCore;
  float rift = exp(-riftOff * riftOff / (2.0 * riftW * riftW));
  rift *= smoothstep(0.3, 0.6, fbm3(c * 5.0 + 4.0)) * (1.0 - smoothstep(0.3, 2.4, abs(lon)));
  // Filaments of dust across the band.
  float dust = smoothstep(0.52, 0.72, fbm3(c * 13.0 + 9.0)) * band;
  glow *= (1.0 - 0.92 * rift) * (1.0 - 0.7 * dust);
  density = clamp(band * (0.4 + 0.6 * knots) * (1.0 - 0.8 * rift) * (1.0 - 0.5 * dust), 0.0, 1.0);
  vec3 armCol = vec3(0.66, 0.74, 1.0);
  vec3 coreCol = vec3(1.0, 0.8, 0.56);
  vec3 col = mix(armCol, coreCol, clamp(toCore * 0.7 + bulge * 0.8, 0.0, 1.0));
  // Pink glow of emission nebulae dotted along the plane.
  float neb = smoothstep(0.66, 0.86, fbm3(c * 10.0 + 21.0)) * band * (1.0 - rift);
  return col * glow + vec3(0.95, 0.3, 0.45) * neb * 0.3;
}`;

export const OCEAN_FRAG = /* glsl */ `
#ifdef SECTION
uniform vec3 uSection;
#endif
#ifdef BASIN
uniform vec4 uBasin;
uniform vec2 uBasinHalf;
#endif
uniform vec2 uDrift;
uniform float uWind;
uniform float uTime;
uniform float uHs;
uniform vec3 uScatter;
uniform vec3 uAtten;
uniform float uWaterDepth;
// Camera under the sea (renderer sets both): 1 = seen from below, and the water's in-scatter.
uniform float uUnderwater;
uniform vec3 uUwScatter;
uniform float uOverlay;
uniform float uFogDensity;
uniform float uWakeCount;
uniform sampler2D uWakeTex;
uniform vec4 uWakeShip[8];
uniform vec4 uWakeInfo[8];
uniform vec4 uWakeBox[8];
uniform sampler2D uS0;
uniform sampler2D uS1;
uniform sampler2D uS2;
uniform sampler2D uS3;
uniform float uSize0;
uniform float uSize1;
uniform float uSize2;
uniform float uSize3;
uniform float uCount;
uniform float uN;
uniform float uHasMips;
uniform float uDetailCascades;
uniform float uWhitecap;
uniform vec2 uWindDir;
uniform float uRain;
uniform float uAdvect;
uniform vec4 uGust[24];
uniform float uGustCount;
uniform vec4 uSquall;
uniform float uSquallOn;
uniform float uSquallDur;
// Persistent foam maps of cascades 0-2 (foamSim.ts) and how many are live (0 = instantaneous).
uniform sampler2D uF0;
uniform sampler2D uF1;
uniform sampler2D uF2;
uniform float uFoamCascades;
// The rest of the scene as the water sees it (water/ScenePrepass.ts): colour and depth behind
// the surface, and the mirrored view above it. uDepthParams = (near, far, reversed depth, -).
uniform float uScene;
uniform float uReflOn;
uniform sampler2D uRefrTex;
uniform sampler2D uRefrDepth;
uniform sampler2D uReflTex;
uniform mat4 uReflMatrix;
uniform vec2 uResolution;
uniform vec4 uDepthParams;
uniform vec2 uTanHalf;
uniform vec4 uFoamShare;
uniform vec4 uFoamMargin;
// Mean-square slope of each cascade [-] (GpuCascade.slopeVariance).
uniform vec4 uSlopeVar;
// RG ripple slopes, B foam lace, A foam body (scene/textures.ts surfaceDetailData).
uniform sampler2D uSurfaceTex;
varying vec3 vThreePos;
varying vec2 vLabel;
varying float vEta;
varying vec4 vRegSlope;
varying float vCell;
varying vec4 vOrbital;
#ifdef COAST
// The coast's band factors and breaking strength at this point (OCEAN_VERT, coastWater.ts).
varying vec4 vCoast;
varying float vCoastBreak;
#endif
// (depth under the mean surface [m], water depth [m], elevation scale [m], speed scale [m/s])
uniform vec4 uOverlayP;

${SKY}
${FOAM_GLSL}

const float PI = 3.14159265;
// DETAIL_SLOPE_RANGE in textures.ts.
const float DETAIL_RANGE = 4.0;
// Ripple tiles of the two detail octaves [m].
const float DETAIL_TILE_A = 5.3;
const float DETAIL_TILE_B = 1.37;
#ifdef HERO_WATER
const float FINE_TILE_C = ${glf(FINE_TILE_C)};
const float FINE_TILE_D = ${glf(FINE_TILE_D)};
#endif
// Foam texture tiles [m].
const float FOAM_TILE_A = 11.0;
#ifdef HERO_WATER
// Height of the foam's relief [m] (lace walls over the bubble hollows).
const float FOAM_RELIEF = 0.02;
#endif
const float FOAM_TILE_B = 2.3;

vec3 ramp5(float u, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e) {
  float x = clamp(u, 0.0, 1.0);
  if (x < 0.25) return mix(a, b, x / 0.25);
  if (x < 0.5) return mix(b, c, (x - 0.25) / 0.25);
  if (x < 0.75) return mix(c, d, (x - 0.5) / 0.25);
  return mix(d, e, (x - 0.75) / 0.25);
}

vec4 slopeSample(sampler2D tex, float size, vec2 p) {
  vec2 uv = p / size + (0.5 / uN);
  vec4 s = texture(tex, uv);
  if (uHasMips < 0.5) {
    // Without mip chains, fade detail finer than a pixel instead of letting it alias.
    float texel = size / uN;
    float foot = length(fwidth(p));
    s *= 1.0 - smoothstep(1.0, 3.0, foot / texel);
  }
  return s;
}

// Half-width of a hull of length L and beam B at s aft of the stem; mirrors hullHalfWidth() in
// scene/wakes.ts.
float hullHalfWidth(float s, float L, float B) {
  return 0.5 * B * pow(smoothstep(0.0, 0.3 * L, s), 0.6) * (1.0 - 0.25 * smoothstep(0.8 * L, L, s));
}

// Where the hull meets the water (see ship.z = contact): a foam collar hugging the live hull
// (segment 0-1 of the track), a cushion of white water ahead of the stem and a bow-wave crest
// along the forward flanks, all growing with Froude number and sea state. p is the water-frame
// label, so the breakup rides with the water while the hull moves through it. Mirrors
// collarWidth() in scene/wakes.ts.
float hullContactFoam(vec2 p, int i, float L, float B, float contact) {
  vec4 h0 = texelFetch(uWakeTex, ivec2(0, 2 * i), 0);
  vec4 h1 = texelFetch(uWakeTex, ivec2(1, 2 * i), 0);
  float u = texelFetch(uWakeTex, ivec2(0, 2 * i + 1), 0).x;
  vec2 hd = h1.xy - h0.xy;
  float hl = max(length(hd), 1.0);
  vec2 hdir = hd / hl;
  vec2 rel = p - h0.xy;
  float s = dot(rel, hdir);
  float lat = abs(rel.x * hdir.y - rel.y * hdir.x);
  float fn = u / sqrt(9.81 * hl);
  float go = smoothstep(0.4, 3.0, u);
  float hw = hullHalfWidth(s, hl, B);
  float noise = vnoise(p * 0.9 + vec2(uTime * 0.12, -uTime * 0.07));
  float breakup = smoothstep(0.35, 0.75, noise);

  // Collar along the hull, from just ahead of the stem to just past the transom.
  float w = 0.35 + 0.04 * B + 0.12 * u + 0.2 * uHs;
  float along = smoothstep(-0.03 * hl, 0.0, s) * (1.0 - smoothstep(hl, 1.02 * hl, s));
  float band = (1.0 - smoothstep(0.0, w, lat - hw)) * smoothstep(hw - 0.4, hw - 0.1, lat);
  float collar = band * along * breakup
    * (0.3 + 0.35 * go + 0.25 * min(uHs / 3.0, 1.0));

  // Cushion ahead of the stem, only once the hull pushes water (Froude number).
  float r = 0.4 * B * (0.4 + fn);
  float cushion = (1.0 - smoothstep(0.5 * r, r, length(p - (h0.xy - hdir * 0.2 * r))))
    * smoothstep(0.05, 0.15, fn) * (0.4 + 0.6 * breakup);

  // Bow-wave crest: a band riding a little outside the forward flanks.
  float crestLat = hw + 0.15 * B * fn;
  float crest = (1.0 - smoothstep(0.0, 0.1 * B + 0.3, abs(lat - crestLat)))
    * smoothstep(-0.03 * hl, 0.0, s) * (1.0 - smoothstep(0.15 * hl, 0.25 * hl, s))
    * smoothstep(0.08, 0.3, fn) * (0.5 + 0.5 * breakup);

  return clamp(max(collar, max(0.7 * cushion, 0.85 * crest)) * contact, 0.0, 1.0);
}

#ifdef HERO_WATER
// The bow-wave crest of hullContactFoam, lifted: its outer face tilts the normal away from the
// hull, so the crest catches the light (bowWaveLift in scene/wakes.ts). Normals only, no
// displacement; computed only inside a vessel's wake box. Returns a slope in label (x, y).
vec2 bowWaveTilt(vec2 p) {
  vec2 tilt = vec2(0.0);
  for (int i = 0; i < 8; i++) {
    if (float(i) + 0.5 > uWakeCount) break;
    vec4 box = uWakeBox[i];
    if (p.x < box.x || p.y < box.y || p.x > box.z || p.y > box.w) continue;
    vec4 ship = uWakeShip[i];
    if (ship.z < 0.01) continue;
    vec4 h0 = texelFetch(uWakeTex, ivec2(0, 2 * i), 0);
    vec4 h1 = texelFetch(uWakeTex, ivec2(1, 2 * i), 0);
    float u = max(texelFetch(uWakeTex, ivec2(0, 2 * i + 1), 0).x, 0.0);
    vec2 hd = h1.xy - h0.xy;
    float hl = max(length(hd), 1.0);
    float fn = u / sqrt(9.81 * hl);
    float lift = 0.25 * smoothstep(0.08, 0.3, fn);
    if (lift <= 0.0) continue;
    float B = max(ship.y, 1.0);
    vec2 hdir = hd / hl;
    vec2 rel = p - h0.xy;
    float s = dot(rel, hdir);
    vec2 perp = vec2(hdir.y, -hdir.x);
    float cr = dot(rel, perp);
    float hw = hullHalfWidth(s, hl, B);
    // The same band as the crest's foam in hullContactFoam.
    float band = (1.0 - smoothstep(0.0, 0.1 * B + 0.3, abs(abs(cr) - (hw + 0.15 * B * fn))))
      * smoothstep(-0.03 * hl, 0.0, s) * (1.0 - smoothstep(0.15 * hl, 0.25 * hl, s));
    // Height falls away from the hull on the crest's outer face: a negative slope outward.
    tilt -= (cr < 0.0 ? -perp : perp) * lift * band * ship.z;
  }
  return tilt;
}

#endif
// Ship wakes along each hull's recorded track (see render/scene/wakes.ts). Row 2i of uWakeTex
// holds (x, y, time laid, odometer) in the water frame, bow first; row 2i + 1 the speed then.
// p is the water-frame label, so the foam rides the orbital motion and drifts with the current.
float wakeFoam(vec2 p, float foot) {
  float foam = 0.0;
  // Fine noise averages out once a pixel covers it, instead of shimmering.
  float fine = 1.0 - smoothstep(0.6, 2.5, foot);
  for (int i = 0; i < 8; i++) {
    if (float(i) + 0.5 > uWakeCount) break;
    vec4 box = uWakeBox[i];
    if (p.x < box.x || p.y < box.y || p.x > box.z || p.y > box.w) continue;
    vec4 ship = uWakeShip[i];
    vec4 info = uWakeInfo[i];
    float L = max(ship.x, 2.0);
    float B = max(ship.y, 1.0);
    float hullFoam = ship.z > 0.01 ? hullContactFoam(p, i, L, B, ship.z) : 0.0;
    // Nearest point on the track polyline.
    float best = 1e20;
    float age = 0.0;
    float s = 0.0;
    float u = 0.0;
    float odo = 0.0;
    float side = 0.0;
    vec2 aft = vec2(1.0, 0.0);
    bool outside = false;
    vec4 a = texelFetch(uWakeTex, ivec2(0, 2 * i), 0);
    float ua = texelFetch(uWakeTex, ivec2(0, 2 * i + 1), 0).x;
    for (int j = 1; j < 32; j++) {
      if (float(j) + 0.5 > info.x) break;
      vec4 b = texelFetch(uWakeTex, ivec2(j, 2 * i), 0);
      float ub = texelFetch(uWakeTex, ivec2(j, 2 * i + 1), 0).x;
      vec2 ab = b.xy - a.xy;
      float l2 = max(dot(ab, ab), 1e-6);
      float h = clamp(dot(p - a.xy, ab) / l2, 0.0, 1.0);
      vec2 d = p - (a.xy + ab * h);
      float dd = dot(d, d);
      if (dd < best) {
        best = dd;
        // Nearest to an open end of the track (ahead of the bow, or past the oldest point):
        // nothing is drawn there, or the arms would close into circles.
        outside = (j == 1 && h <= 0.0) || (float(j) + 1.5 > info.x && h >= 1.0);
        age = uTime - mix(a.z, b.z, h);
        s = ship.w - mix(a.w, b.w, h);
        u = mix(ua, ub, h);
        odo = mix(a.w, b.w, h);
        aft = ab * inversesqrt(l2);
        side = d.x * aft.y - d.y * aft.x;
      }
      a = b;
      ua = ub;
    }
    if (outside) {
      foam = max(foam, hullFoam);
      continue;
    }
    float lat = sqrt(best);
    float tau = info.z;
    float life = 1.0 - smoothstep(0.6, 1.0, age / info.w);
    float fn = u / sqrt(9.81 * L);
    float go = smoothstep(0.4, 3.0, u);

    // Turbulent wake from the stern aft (from a little forward of it along the hull sides).
    float astern = s - L;
    float c = 0.0;
    if (astern > -0.25 * L) {
      float halfW = 0.5 * B * (0.85 + 0.55 * pow(max(astern, 0.0) / B, 0.3333));
      halfW *= smoothstep(-0.25 * L, 0.05 * L, astern) * 0.4 + 0.6;
      // Screw race: water thrown aft at ~30 % of ship speed, settling within a few seconds.
      float race = 0.3 * u * 3.0 * (1.0 - exp(-age / 3.0));
      vec2 q = p - aft * race;
      vec2 qr = mat2(0.8, -0.6, 0.6, 0.8) * q;
      float n1 = vnoise(q * 0.13 + vec2(float(i) * 7.3, uTime * 0.025));
      float n2 = vnoise(qr * 0.55 - vec2(uTime * 0.05, float(i) * 3.1));
      float n3 = vnoise(q * 1.9 + vec2(0.0, uTime * 0.09));
      // Streaks along the track, fixed to the water (odometer, signed offset).
      float streak = vnoise(vec2((odo + race) * 0.025, side * 0.3 + float(i) * 11.0));
      float tex = n1 * 0.36 + streak * 0.3 + mix(0.5, n2, fine) * 0.22 + mix(0.5, n3, fine) * 0.12;
      // Ragged edges that wander along the track.
      float edge = halfW * (0.75 + 0.45 * vnoise(vec2(odo * 0.04, float(i))));
      float prof = 1.0 - smoothstep(0.35 * edge, edge, lat);
      float bright = exp(-age / tau);
      float lane = exp(-age / (3.0 * tau));
      // Fresh foam is nearly solid; as bubbles burst it breaks into patches, then streaks.
      float thr = mix(0.68, 0.3, bright);
      float patches = smoothstep(thr - 0.12, thr + 0.2, tex);
      float core = (1.0 - smoothstep(0.0, 0.45 * halfW, lat)) * exp(-age / (0.35 * tau));
      c = prof * go * (bright * (0.55 * patches + 0.3 * core) + 0.14 * lane * patches) * life;
    }

    // Kelvin arms: divergent waves at 19.47° from the bow, breaking along their cusps.
    float arm = 0.0;
    if (fn > 0.12 && s < 4.0 * L) {
      float off = abs(lat - 0.35355 * s);
      float wa = 0.4 + 0.02 * s + 0.03 * B;
      float lambdaD = 4.18879 * u * u / 9.81; // (2/3) 2π U² / g
      float cusps = 0.7 + 0.3 * cos(6.28318 * s / max(lambdaD, 0.5));
      float broken = smoothstep(0.3, 0.8, vnoise(vec2(odo * 0.09, off * 0.35 + side * 0.01)));
      arm = (1.0 - smoothstep(0.3 * wa, wa, off)) * cusps * mix(0.6, broken, fine)
        * smoothstep(0.12, 0.3, fn) * exp(-s / (1.3 * L)) * exp(-age / tau) * 0.45;
    }
    foam = max(foam, max(c + arm, hullFoam));
  }
  return foam;
}

/** Relative gust u'/U at a point: the same Fourier modes the vessels feel. */
float gustAt(vec2 p) {
  float along = dot(p, uWindDir);
  float across = -p.x * uWindDir.y + p.y * uWindDir.x;
  float g = 0.0;
  for (int i = 0; i < 24; i++) {
    if (float(i) + 0.5 > uGustCount) break;
    vec4 m = uGust[i];
    float kx = m.x / uAdvect;
    g += m.y * cos(m.x * uTime - kx * along + kx * m.w * across + m.z);
  }
  return g;
}

float squallAt(vec2 p) {
  if (uSquallOn < 0.5) return 0.0;
  float tau = uTime - dot(p, uWindDir) / uAdvect;
  float e = 0.0;
  for (int i = 0; i < 3; i++) {
    float s = tau - uSquall[i];
    float rise = smoothstep(-0.08 * uSquallDur, 0.0, s);
    float fall = 1.0 - smoothstep(0.55 * uSquallDur, 1.4 * uSquallDur, s);
    e = max(e, rise * fall);
  }
  return e;
}

/** Expanding rain-drop rings on a cell grid (normal perturbation). */
vec2 rainRipples(vec2 p, float rate) {
  vec2 n = vec2(0.0);
  for (int layer = 0; layer < 2; layer++) {
    vec2 q = p * (1.6 + float(layer) * 0.9) + float(layer) * 13.7;
    vec2 cell = floor(q);
    vec2 f = fract(q) - 0.5;
    float h = hash12(cell);
    vec2 c = vec2(hash12(cell + 7.1), hash12(cell + 3.3)) - 0.5;
    float phase = fract(uTime * (0.7 + h) * rate + h * 9.0);
    vec2 d = f - c * 0.6;
    float r = length(d);
    float front = 0.45 * phase;
    float mask = 1.0 - smoothstep(front - 0.02, front + 0.05, r);
    float ring = sin((r - front) * 40.0) * (1.0 - phase) * mask;
    n += (r > 1.0e-4 ? d / r : vec2(0.0)) * ring;
  }
  return n;
}

// The surface seen from below (UNDERWATER_INDEX mirrors WATER_INDEX in underwater/optics.ts).
// Inside Snell's window the ray refracts out and sees the sky, scaled by the Fresnel
// transmittance, so the window is rippled by the waves; beyond it the ray is totally internally
// reflected and shows the water's own colour. Foam occludes the sky, so it reads dark.
#ifdef HERO_WATER
// Glow nights (heroWater.ts seaGlow): dinoflagellates flash where the water is disturbed.
uniform float uBloomSea;
const vec3 SEA_GLOW_CYAN = vec3(0.25, 0.9, 1.0);
uniform float uStars;
uniform mat3 uCelestial;
uniform vec3 uGalPole;
uniform vec3 uGalCentre;
${STARS_GLSL}
// The night sky through Snell's window (High and Ultra): the Milky Way and the brighter stars,
// as the sky dome draws them; the finest star dust is lost in the ripples.
vec3 uwNightSky(vec3 dir) {
  if (uStars < 0.001 || dir.y <= 0.0) return vec3(0.0);
  float seen = uStars * (1.0 - gSkyCloudA) * (1.0 - overcastAmount());
  seen *= mix(0.15, 1.0, smoothstep(0.0, 0.25, dir.y));
  // Under cloud there is nothing to see: skip the star and Milky Way noise.
  if (seen < 0.001) return vec3(0.0);
  float moonWash = smoothstep(-0.05, 0.3, uMoonDir.y);
  vec3 c = uCelestial * dir;
  float density;
  vec3 mw = milkyWay(c, density);
  vec3 st = starLayer(c, 260.0, 0.982, uSkyTime);
  st += starLayer(c, 520.0, mix(0.993, 0.955, density), uSkyTime * 1.3) * 0.45;
  return (mw * 0.1 * (1.0 - 0.3 * moonWash) + st * 0.85) * seen;
}
#endif
vec3 underwaterSurface(vec3 V, vec3 N, float foam) {
  const float UNDERWATER_INDEX = 1.333;
  vec3 T = refract(-V, N, UNDERWATER_INDEX);
  vec3 col = uUwScatter;
  if (dot(T, T) > 1.0e-4) {
    float cosT = clamp(dot(T, -N), 0.0, 1.0);
    // Schlick on the transmitted side: reflectance climbs to 1 at the edge of the window.
    float r0 = pow((UNDERWATER_INDEX - 1.0) / (UNDERWATER_INDEX + 1.0), 2.0);
    float refl = r0 + (1.0 - r0) * pow(1.0 - cosT, 5.0);
    // One cloud sample is enough through the rippled window (a full march per fragment is not).
    gCloudOrigin = vThreePos;
    gCloudOriginSet = 1.0;
    col = mix(skyColorSteps(normalize(T), uSunDir, 1.0, min(uCloudSteps, 1.0)), uUwScatter, refl);
#ifdef HERO_WATER
    col += uwNightSky(normalize(T)) * (1.0 - refl);
#endif
    gCloudOriginSet = 0.0;
  }
  return mix(col, uUwScatter * 0.35, foam * 0.85);
}

// Share of a cascade's slope variance that a mip level of 'lod' averages away: each cascade
// owns the wavenumbers 6–24 cells across its patch (the last one up to Nyquist), and its slope
// variance spreads about evenly over those two octaves.
float unresolvedShare(float lod, bool last) {
  float lo = last ? -0.5 : log2(uN / 48.0) - 0.5;
  float hi = log2(uN / 12.0) + 0.5;
  return smoothstep(lo, hi, lod);
}

// GGX (Trowbridge-Reitz) reflection of a distant light with roughness a2 = α² ≈ mss: radiance
// per unit irradiance, with the height-correlated Smith visibility and Schlick's Fresnel.
float ggx(vec3 N, vec3 V, vec3 L, float a2) {
  float nl = dot(N, L);
  if (nl <= 0.0) return 0.0;
  float nv = max(dot(N, V), 1.0e-3);
  vec3 H = normalize(V + L);
  float nh = max(dot(N, H), 0.0);
  float d = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / max(PI * d * d, 1.0e-6);
  float vis = 0.5 / max(nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2), 1.0e-5);
  float F = 0.02 + 0.98 * pow(1.0 - clamp(dot(V, H), 0.0, 1.0), 5.0);
  return D * vis * F * nl;
}

// Soft ceiling: linear for small x, tending to cap.
float softCap(float x, float cap) {
  return x / (1.0 + x / cap);
}

// The sun's shadow map (LabRenderer.updateShadows): 1 = in sunlight, 0 = in a hull's shadow.
// The water keeps a little of the sun even in shadow: light scattered in from the sunlit sea round
// about.
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform vec4 uShadowParams; // (on, bias, texel size in shadow-map uv, 1 = cast by the moon)
// Direct sunlight left at a water point p [m] under the volumetric deck: the coverage where the
// ray toward the sun meets the middle of the deck, so shadows drift with the clouds the sky shows.
// A deep overcast deck dims everywhere on top (as cloudDim does for the flat deck).
float cloudShadow(vec3 p, vec3 L) {
  float overcast = 1.0 - 0.85 * smoothstep(0.75, 1.0, uCloud);
  if (uCloud < 0.02) return 1.0;
  float mid = 0.5 * (uCloudDeck.x + uCloudDeck.y);
  vec3 q = p * 1.0e-3;
  vec2 hit = q.xz + L.xz / max(L.y, 0.05) * (mid - q.y);
  float d = deckCoverageMap(hit);
  // Grazing sun: the shadow field is smeared far out; fall back toward the mean.
  d = mix(uCloud * 0.8, d, smoothstep(0.05, 0.2, L.y));
  return mix(1.0, 0.22, d) * overcast;
}
float oceanShadow(vec3 p) {
  if (uShadowParams.x < 0.5) return 1.0;
  vec4 c = uShadowMatrix * vec4(p, 1.0);
  c.xyz /= c.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float z = c.z + uShadowParams.y;
  float t = uShadowParams.z;
  float s = texture(uShadowMap, vec3(c.xy + vec2(-t, -t), z))
    + texture(uShadowMap, vec3(c.xy + vec2(t, -t), z))
    + texture(uShadowMap, vec3(c.xy + vec2(-t, t), z))
    + texture(uShadowMap, vec3(c.xy + vec2(t, t), z));
  // Fade out toward the edge of the shadow box, so a long low-sun shadow never ends in a cut.
  float edge = smoothstep(0.0, 0.08, min(min(c.x, 1.0 - c.x), min(c.y, 1.0 - c.y)));
  return mix(1.0, s * 0.25, 0.85 * edge);
}

// Distance from the camera to whatever the prepass drew at screen position uv [m].
float sceneDistance(vec2 uv) {
  float z = texture(uRefrDepth, uv).x;
  float near = uDepthParams.x;
  float far = uDepthParams.y;
  float viewZ = uDepthParams.z > 0.5
    ? (near * far) / (near + z * (far - near))
    : (2.0 * near * far) / (far + near - (2.0 * z - 1.0) * (far - near));
  return viewZ * length(vec3((uv * 2.0 - 1.0) * uTanHalf, 1.0));
}

vec2 foamSample(sampler2D tex, float size, vec2 p) {
  return texture(tex, p / size + (0.5 / uN)).rg;
}

void main() {
#ifdef SECTION
  // The cross-section view: the sea on the camera's side of the slice is cut away.
  if (dot(uSection.xy, vec2(vThreePos.x, -vThreePos.z)) > uSection.z) discard;
#endif
#ifdef BASIN
  // A walled basin holds water of its own.
  vec2 inBasin = vec2(vThreePos.x, -vThreePos.z) - uBasin.xy;
  if (abs(dot(inBasin, uBasin.zw)) < uBasinHalf.x &&
      abs(dot(inBasin, vec2(-uBasin.w, uBasin.z))) < uBasinHalf.y) discard;
#endif
  vec2 label = vLabel;
  // Total slopes of the surface (spectral cascades + analytic waves) at this particle label.
  vec4 s0 = vec4(0.0);
  vec4 s1 = vec4(0.0);
  vec4 s2 = vec4(0.0);
  vec4 s3 = vec4(0.0);
  if (uCount > 0.5) s0 = slopeSample(uS0, uSize0, label);
  if (uCount > 1.5) s1 = slopeSample(uS1, uSize1, label);
  if (uCount > 2.5 && uDetailCascades > 2.5) s2 = slopeSample(uS2, uSize2, label);
  if (uCount > 3.5 && uDetailCascades > 3.5) s3 = slopeSample(uS3, uSize3, label);
#ifdef COAST
  s0 *= vCoast.x;
  s1 *= vCoast.y;
  s2 *= vCoast.z;
  s3 *= vCoast.w;
#endif
  vec4 sl = vRegSlope + s0 + s1 + s2 + s3;
  float jx = 1.0 + sl.z;
  float jy = 1.0 + sl.w;
  float jacobian = jx * jy;

  float dist = distance(cameraPosition, vThreePos);
  float foot = length(fwidth(label));
  float near = 1.0 - smoothstep(30.0, 250.0, dist);
  // Pixel footprint as the (×4 anisotropic) texture filter sees it [m].
  vec2 dLx = dFdx(label);
  vec2 dLy = dFdy(label);
  float fa = length(dLx);
  float fb = length(dLy);
  float footAniso = max(max(min(fa, fb), 0.25 * max(fa, fb)), 1.0e-5);

  // Weather on the water: gust patches ("cat's paws") roughen it, squall lines darken it.
  // Wind, rain and ship wakes are anchored to the world, not to the drifting water.
  vec2 world = label + uDrift;
  float gust = uGustCount > 0.5 ? gustAt(world) : 0.0;
  float squall = squallAt(world);
  float rough = ${RIPPLE_ROUGHNESS_GLSL} * (1.0 + 2.5 * max(gust, 0.0)) * (1.0 + squall);

  // Close-range ripples: two octaves of the tileable slope texture, aligned with and drifting
  // down the wind. Their mip chains low-pass them with distance; what is filtered away turns
  // into roughness below.
  vec2 wd = uWindDir;
  vec2 wq = vec2(dot(label, wd), -label.x * wd.y + label.y * wd.x);
  vec2 qa = wq / DETAIL_TILE_A - vec2(uTime * 0.55 / DETAIL_TILE_A, 0.0);
  vec2 qb = mat2(0.96, 0.28, -0.28, 0.96) * wq / DETAIL_TILE_B - vec2(uTime * 0.32 / DETAIL_TILE_B, 0.17);
  vec4 ta = texture(uSurfaceTex, qa);
  vec4 tb = texture(uSurfaceTex, qb);
  float ampA = 0.075 * rough;
  float ampB = 0.05 * rough;
  vec2 rip = (ta.rg - 0.5) * (2.0 * DETAIL_RANGE) * ampA;
  vec2 ripB = (tb.rg - 0.5) * (2.0 * DETAIL_RANGE) * ampB;
  ripB = mat2(0.96, -0.28, 0.28, 0.96) * ripB;
  rip += ripB;
#ifdef HERO_WATER
  // Fine ripples on the near water (fineRippleWeight in ocean/heroWater.ts): a third octave and,
  // with Cinematic, a fourth, each turned against the last so their tiles never line up. Skipped
  // (a branch coherent over whole regions) where they would not show.
  float fineW = smoothstep(${glf(FINE_WIND[0])}, ${glf(FINE_WIND[1])}, uWind)
    * (1.0 - smoothstep(${glf(FINE_NEAR[0])}, ${glf(FINE_NEAR[1])}, dist));
  float ampC = 0.035 * rough;
  if (fineW > 0.0) {
    vec2 qc = mat2(0.80, 0.60, -0.60, 0.80) * wq / FINE_TILE_C - vec2(uTime * 0.18 / FINE_TILE_C, 0.41);
    vec2 ripC = (texture(uSurfaceTex, qc).rg - 0.5) * (2.0 * DETAIL_RANGE) * ampC * fineW;
    rip += mat2(0.80, -0.60, 0.60, 0.80) * ripC;
  }
#ifdef HERO_CINEMATIC
  float ampD = 0.02 * rough;
  if (fineW > 0.0) {
    vec2 qd = mat2(0.28, 0.96, -0.96, 0.28) * wq / FINE_TILE_D - vec2(uTime * 0.1 / FINE_TILE_D, 0.73);
    vec2 ripD = (texture(uSurfaceTex, qd).rg - 0.5) * (2.0 * DETAIL_RANGE) * ampD * fineW;
    rip += mat2(0.28, -0.96, 0.96, 0.28) * ripD;
  }
#endif
#endif
  vec2 cap = rip.x * wd + rip.y * vec2(-wd.y, wd.x);
#ifdef HERO_WATER
  cap += bowWaveTilt(label);
#endif
  if (uRain > 0.1 && near > 0.0) {
    cap += rainRipples(world, clamp(uRain / 20.0, 0.3, 3.0)) * 0.08 * near * clamp(uRain / 15.0, 0.2, 1.0);
  }

  // Slope variance the pixel does not resolve [-]: the filtered-away part of every cascade,
  // all of the cascades this quality level skips, the filtered ripples and a capillary floor.
  float mss = ${SUBGRID_SLOPE_VARIANCE_GLSL} + 0.0011 * uWind * (1.0 + 1.5 * max(gust, 0.0));
  float sizes[4] = float[4](uSize0, uSize1, uSize2, uSize3);
  for (int i = 0; i < 4; i++) {
    if (float(i) + 0.5 > uCount) break;
    float texel = sizes[i] / uN;
    float share = uHasMips > 0.5
      ? unresolvedShare(log2(footAniso / texel), i == 3)
      : smoothstep(1.0, 3.0, foot / texel);
    if (float(i) + 0.5 > uDetailCascades) share = 1.0;
    mss += uSlopeVar[i] * share;
  }
  // Ripple octaves: unit-variance slopes spread over cells 3–51 of the 256-texel tile.
  float lodA = log2(footAniso * 256.0 / DETAIL_TILE_A);
  float lodB = log2(footAniso * 256.0 / DETAIL_TILE_B);
  mss += 2.0 * (ampA * ampA * smoothstep(0.8, 5.9, lodA) + ampB * ampB * smoothstep(0.8, 5.9, lodB));
#ifdef HERO_WATER
  // The fine octaves resolve part of the capillary floor above: the share they draw comes out
  // of the roughness, so far water (fineW = 0) keeps exactly the roughness it had.
  float lodC = log2(footAniso * 256.0 / FINE_TILE_C);
  mss -= 2.0 * ampC * ampC * fineW * (1.0 - smoothstep(0.8, 5.9, lodC));
#ifdef HERO_CINEMATIC
  float lodD = log2(footAniso * 256.0 / FINE_TILE_D);
  mss -= 2.0 * ampD * ampD * fineW * (1.0 - smoothstep(0.8, 5.9, lodD));
#endif
#endif
  // Capped near the largest slope variance measured at sea (Cox and Munk at storm winds).
  float a2 = clamp(mss, 2.0e-4, 0.14);
  float alpha = sqrt(a2);

  // Lagrangian normal: tangents (1 + Dxx, 0, ηx) and (0, 1 + Dyy, ηy) in world (x, y, z).
  vec3 nWorld = normalize(vec3(-(sl.x + cap.x) * jy, -(sl.y + cap.y) * jx, jx * jy));
  vec3 N = normalize(vec3(nWorld.x, nWorld.z, -nWorld.y));
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vThreePos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  // Fresnel averaged over the unresolved facets (Schlick with Lagarde's roughness term).
  float fresnel = 0.02 + (max(1.0 - alpha, 0.02) - 0.02) * pow(1.0 - ndv, 5.0);
  float crest = clamp(vEta / max(uHs, 0.4) * 0.5 + 0.5, 0.0, 1.0);

  // Light on the water: direct sun and moon irradiance as the scene's directional light has them
  // (scenery/lighting.ts), dimmed under cloud the same way, plus the sky dome.
  vec3 L = uSunDir;
  float cloudDim = 1.0 - 0.85 * smoothstep(0.3, 1.0, uCloud);
  float sunElev = degrees(asin(clamp(L.y, -1.0, 1.0)));
  float sunE = clamp(0.35 + sunElev / 28.0, 0.25, 2.6) * smoothstep(-4.0, 3.0, sunElev)
    * (uCloudSteps > 0.5 ? cloudShadow(vThreePos, L) : cloudDim);
  // In a hull's shadow the light that cast it (the sun, or the moon at night) is gone and the
  // hull also hides part of the sky beside it.
  float shade = oceanShadow(vThreePos);
  float moonShade = uShadowParams.w > 0.5 ? shade : 1.0;
  sunE *= uShadowParams.w > 0.5 ? 1.0 : shade;
  float skyShade = mix(0.6, 1.0, shade);
  float sunVis = (1.0 - smoothstep(0.5, 0.95, uCloud)) * smoothstep(-0.02, 0.04, L.y);
  vec3 sunCol = vec3(1.0, 0.97, 0.92) * uSunTint;
  float moonElev = degrees(asin(clamp(uMoonDir.y, -1.0, 1.0)));
  float moonE = (0.7 * smoothstep(2.0, 20.0, moonElev) + 0.25) * smoothstep(-2.0, 2.0, moonElev)
    * uNight * (1.0 - smoothstep(-4.0, 3.0, sunElev)) * cloudDim * moonShade;
  vec3 moonCol = srgbToLinear(vec3(0.75, 0.82, 0.95));
  vec3 ambient = skyAmbient();
  // Downwelling irradiance below the surface: direct sun and moon, the sky dome, lightning.
  vec3 ed = sunE * max(L.y, 0.0) * sunCol + moonE * max(uMoonDir.y, 0.0) * moonCol
    + PI * ambient * skyShade + vec3(uFlash * 0.5);

  // Refracted / body light: what comes up out of the water. Jerlov in-scatter and light
  // through the wave faces here; further down, whatever lies behind the surface.
  vec3 scatter = uScatter;
  vec3 kd = max(uAtten, vec3(1.0e-4));
  vec3 body = scatter * ed * 1.1;
  // Toward sunset the light going into the sea is weak and warm: the body greys instead of
  // holding its midday blue.
  body = mix(body, vec3(dot(body, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.0, 0.95, 0.92), 0.45 * uDusk);
  float height = smoothstep(-0.1, 0.65, vEta / max(uHs, 0.3));
  // Upwelling light escapes more easily through the thin upper part of a wave than from under
  // its trough: crests read a little lighter.
  body *= (0.6 + 0.9 * height) * (1.0 - 0.25 * squall);
  // Slopes tilted toward the sun take in more of its light.
  body *= 1.0 + 0.45 * sunVis * clamp(dot(N.xz, normalize(L.xz + vec2(1.0e-5))) * 2.5, -0.5, 1.0);
  // Under cloud there is no sun to model the waves: the diffuse sky still lights the faces
  // turned toward the viewer more than those turned away, and a grey sea scatters back more
  // of it than the same sea under a blue sky.
  float overcast = smoothstep(0.4, 1.0, uCloud);
  body *= 1.0 + 0.6 * overcast;
  body *= 1.0 + 0.7 * overcast * clamp(dot(N.xz, normalize(V.xz + vec2(1.0e-5))) * 3.0, -0.5, 1.0);
  // Subsurface: sunlight that enters the back of a wave, travels through it bent toward the
  // horizon, and leaves through the face toward the viewer. Strongest looking toward a low sun,
  // high on steep faces, tinted by what the water transmits over the path.
  vec3 Lb = normalize(vec3(L.x, max(L.y, 0.0) * 0.35, L.z) + vec3(0.0, 1.0e-4, 0.0));
  float toward = pow(max(dot(V, -Lb), 0.0), 3.0);
  vec2 nh = N.xz;
  vec2 vh = normalize(V.xz + vec2(1.0e-5));
  float facing = clamp(dot(nh, vh) * 3.0 + 0.15, 0.0, 1.0);
  float path = mix(2.5, 0.35, height * facing);
  vec3 trans = exp(-kd * path);
  vec3 sssTint = scatter * 8.0 + trans * vec3(0.03, 0.12, 0.10);
  float sssSun = (0.15 + 1.6 * toward) * height * facing * sunE * sunVis;
  vec3 refracted = body + sssTint * (sssSun * sunCol + PI * ambient * 0.4 * height * (0.4 + 0.6 * facing)) * 0.35;
  // What lies behind the surface. With the scene prepass: the refracted picture of hulls, shores
  // and the seabed, absorbed along the real path through the water, and a line of foam where
  // the sea meets them. Without it: a flat bottom showing through optically shallow water.
  float contact = 0.0;
  // Whether the prepass found geometry behind this pixel; where it found none, the flat-bottom
  // fallback still applies.
  float sceneHit = 0.0;
  if (uScene > 0.5) {
    vec2 suv = gl_FragCoord.xy / uResolution;
    float d0 = sceneDistance(suv);
    float path0 = max(d0 - dist, 0.0);
    vec2 bend = (viewMatrix * vec4(N, 0.0)).xy * 0.05 * clamp(path0 * 0.4, 0.0, 1.0) / (1.0 + dist * 0.01);
    vec2 suv2 = clamp(suv + bend, vec2(0.002), vec2(0.998));
    float d1 = sceneDistance(suv2);
    // Never bend the ray onto something in front of the water.
    if (d1 < dist) {
      suv2 = suv;
      d1 = d0;
    }
    float path = max(d1 - dist, 0.0);
    float hit = 1.0 - step(uDepthParams.y * 0.8, d1);
    vec3 through = exp(-kd * path * 1.5) * hit;
    refracted = mix(refracted, texture(uRefrTex, suv2).rgb, through);
    contact = (1.0 - smoothstep(0.0, 0.9, path0)) * step(dist - 0.5, d0) * (1.0 - step(uDepthParams.y * 0.8, d0));
    sceneHit = hit;
  }
  if (sceneHit < 0.5) {
    vec3 transCrest = exp(-kd * mix(1.6, 0.22, crest));
    vec3 bottom = srgbToLinear(vec3(0.30, 0.26, 0.16));
    float kdMean = dot(kd, vec3(0.3, 0.45, 0.25));
    float seeBottom = exp(-kdMean * uWaterDepth) * (1.0 - smoothstep(20.0, 70.0, uWaterDepth));
    refracted = mix(refracted, mix(refracted, bottom * transCrest * ed * 0.18, 0.6), seeBottom);
  }

  // Reflected light. Rough water
  // reflects a wider cone of sky: the lookup is lifted (the facets turned toward the viewer
  // see higher sky) and blurred. A ray reflected downward meets another wave: it sees that
  // wave's mix of low sky and water.
  vec3 R = reflect(-V, N);
  vec3 Rs = vec3(R.x, max(R.y, 0.0), R.z);
  Rs.y += alpha * 0.6 * (1.0 - Rs.y);
  Rs = normalize(Rs);
  // Each sky lookup is evaluated only where it carries weight: the sky (one cloud sample, a
  // deliberate cost trade-off: the blurred, wave-broken reflection hides the coarser cloud, and a
  // full march per water fragment is too dear) is skipped for rays that only see the next wave,
  // the blurred one on smooth water.
  vec3 lowSea = mix(horizonColor() * 0.85, refracted, 0.55);
  float lowW = smoothstep(0.0, 0.25, -R.y);
  vec3 skyR = vec3(0.0);
  if (lowW < 1.0) {
    float blurW = smoothstep(0.08, 0.45, alpha);
    gCloudOrigin = vThreePos;
    gCloudOriginSet = 1.0;
    skyR = skyColorSteps(Rs, uSunDir, 0.0, min(uCloudSteps, 1.0));
    gCloudOriginSet = 0.0;
    if (blurW > 0.0) skyR = mix(skyR, skyBlurred(Rs, uSunDir), blurW);
  }
  vec3 reflection = mix(skyR, lowSea, lowW);
  // Ships, islands and structures mirrored in the mean sea level, displaced by the wave normal
  // and fading out as the water gets too rough to hold an image.
  if (uReflOn > 0.5) {
    vec4 rc = uReflMatrix * vec4(vThreePos.x, 0.0, vThreePos.z, 1.0);
    if (rc.w > 0.0) {
      vec2 ruv = rc.xy / rc.w + N.xz * vec2(0.06, 0.12);
      vec4 mirrored = texture(uReflTex, clamp(ruv, vec2(0.002), vec2(0.998)));
      // The target is cleared to transparent black, so its colour is premultiplied by coverage.
      float w = 1.0 - smoothstep(0.3, 0.55, alpha);
      reflection = reflection * (1.0 - clamp(mirrored.a, 0.0, 1.0) * w) + mirrored.rgb * w;
    }
  }

  vec3 col = mix(refracted, reflection, fresnel);

  // Whitecaps. With foam maps: what each cascade's breaking left behind, decaying over seconds;
  // cascades without a map add their breaking now. Without maps (quality low): the Jacobian of
  // the whole sea against the Monahan gate, weighted toward the crests.
  float onCrest = smoothstep(-0.15, 0.45, vEta / max(uHs, 0.3));
  // Foam texture at two scales: lace walls between bubbles and a soft body. Its body channel
  // also jitters the foam-map lookups, so patches get ragged outlines instead of the smooth
  // contours of bilinear filtering.
  vec4 fa1 = texture(uSurfaceTex, label / FOAM_TILE_A + vec2(0.31, 0.77));
  vec4 fa2 = texture(uSurfaceTex, mat2(0.8, -0.6, 0.6, 0.8) * label / FOAM_TILE_B);
  vec4 fa3 = texture(uSurfaceTex, label / 23.0 + vec2(0.53, 0.11));
  vec2 foamAt = label + (vec2(fa1.a, fa3.a) - 0.5) * 1.4 + (fa3.ba - 0.5) * 3.0;
  float foamAcc = 0.0;
  float fresh = 0.0;
  if (uFoamCascades > 0.5) {
    vec2 f = foamSample(uF0, uSize0, foamAt);
#ifdef COAST
    f *= min(vCoast.x, 1.0); // the maps grow from the open sea: shelter thins their trails
#endif
    foamAcc = f.r;
    fresh = f.g;
    if (uFoamCascades > 1.5) {
      f = foamSample(uF1, uSize1, foamAt);
#ifdef COAST
      f *= min(vCoast.y, 1.0);
#endif
      foamAcc = 1.0 - (1.0 - foamAcc) * (1.0 - f.r);
      fresh = max(fresh, f.g);
    } else if (uCount > 1.5) {
      float inst = foamInject((1.0 + s1.z) * (1.0 + s1.w), foamGate(uWhitecap, 0.0, uFoamShare.y, uFoamMargin.y), uFoamShare.y, onCrest);
      foamAcc = 1.0 - (1.0 - foamAcc) * (1.0 - inst);
      fresh = max(fresh, inst);
    }
    if (uFoamCascades > 2.5) {
      f = foamSample(uF2, uSize2, foamAt);
#ifdef COAST
      f *= min(vCoast.z, 1.0);
#endif
      foamAcc = 1.0 - (1.0 - foamAcc) * (1.0 - f.r * 0.8);
      fresh = max(fresh, f.g * 0.8);
    } else if (uCount > 2.5 && uDetailCascades > 2.5) {
      float inst = foamInject((1.0 + s2.z) * (1.0 + s2.w), foamGate(uWhitecap, 0.0, uFoamShare.z, uFoamMargin.z), uFoamShare.z, onCrest) * 0.8;
      foamAcc = 1.0 - (1.0 - foamAcc) * (1.0 - inst);
      fresh = max(fresh, inst);
    }
    // Left-behind foam thins where the surface is stretching again and stays dense where the
    // fine waves still compress it, which gives a 4 m foam texel its metre-scale structure.
    foamAcc *= mix(${glslFloat(FOAM_STRETCH_FLOOR)}, 1.0, 1.0 - smoothstep(0.8, 1.15, jacobian));
    // Crests breaking this instant show at once, before the maps have built up their trails.
    float instAll = foamInject(jacobian, foamGate(uWhitecap, squall, 1.0, 0.0), 1.0, onCrest);
    foamAcc = max(foamAcc, instAll);
    fresh = max(fresh, instAll);
    // Squall lines whip up more of it.
    foamAcc = clamp(foamAcc * (1.0 + 0.8 * squall), 0.0, 1.0);
  } else {
    float gate = foamGate(uWhitecap, squall, 1.0, 0.0);
    foamAcc = foamInject(jacobian, gate, 1.0, onCrest);
    fresh = foamAcc;
  }
  // Streaks: long, narrow, wavy bands along the wind, faded where a pixel spans a band.
  // Below 16 m/s there are none: skip their four noise lookups (a uniform branch).
  float streaks = 0.0;
  float bandFade = 1.0 - smoothstep(0.4, 1.2, foot);
  if (uWind > 16.0 && bandFade > 0.0) {
    float alongW = dot(label, uWindDir);
    float acrossW = -label.x * uWindDir.y + label.y * uWindDir.x;
    float wobble = vnoise(vec2(alongW * 0.01, acrossW * 0.02)) * 6.0;
    float band = vnoise(vec2(alongW * 0.03, (acrossW + wobble) * 0.6));
    streaks = smoothstep(0.7, 0.92, band) * vnoise(vec2(alongW, acrossW) * 0.08)
      * smoothstep(16.0, 24.0, uWind) * 0.6 * bandFade
      // Streaks come and go along their length instead of running unbroken for kilometres.
      * smoothstep(0.25, 0.65, vnoise(vec2(alongW * 0.004, acrossW * 0.015 + 7.0)));
  }
#ifdef COAST
  streaks *= min(1.0, dot(vCoast, vec4(0.25))); // sheltered water keeps fewer wind streaks
#endif
  float lace = max(fa1.b, fa2.b * 0.85);
  float pattern = clamp(lace * 0.7 + (fa1.a * 0.6 + fa2.a * 0.4) * 0.4, 0.0, 1.0);
  float wake = wakeFoam(label, foot);
#ifdef COAST
  // Surf: the coast breaks the sea here (coastField.ts breaking strength).
  foamAcc = max(foamAcc, smoothstep(0.05, 0.4, vCoastBreak));
#endif
  float coverage = clamp(foamAcc + streaks * (0.6 + 0.4 * fa1.a) + wake + contact * 0.55, 0.0, 1.0);
  // As foam ages its sheet breaks up into lace: erode the texture by the coverage. Where the
  // texture is filtered away (distance), the coverage itself is the mean.
  // Fresh breaking and the churned water of a wake are denser than residual foam.
  float solid = clamp(coverage * 0.7 + 0.2 * fresh + 0.4 * wake, 0.0, 0.9);
  float eroded = smoothstep(1.0 - solid, 1.0 - solid + 0.45, pattern) * (0.55 + 0.45 * solid);
  float texFar = smoothstep(3.0, 6.0, log2(footAniso * 256.0 / FOAM_TILE_A));
  float foam = clamp(mix(eroded, coverage, texFar), 0.0, 1.0);
  // Wind streaks are thin already: they keep their own shape instead of eroding away.
  foam = max(foam, streaks * (0.5 + 0.5 * fa1.a));
  // Bubbles below the surface: decaying foam leaves a pale blue-green cloud under the water.
  float bubbles = clamp(foamAcc - fresh, 0.0, 1.0) * (1.0 - foam);
  col = mix(col, (scatter * 6.0 + vec3(0.02, 0.07, 0.065)) * ed * 0.45, bubbles * 0.4);

  // Sun and moon glitter: GGX on the unresolved slope variance, so the glitter path widens with
  // distance instead of sparkling, energy-capped below a bloomable ceiling.
  vec3 glint = srgbToLinear(vec3(1.0, 0.97, 0.90)) * uSunTint;
  // Only tight, sharp glints get the HDR headroom that blooms; a broad, rough glitter path
  // stays just under the bloom threshold.
  float sharpGlint = 1.0 - smoothstep(0.05, 0.18, alpha);
  float sunSpec = ggx(N, V, L, a2 + 2.0e-5) * sunE * sunVis;
  sunSpec = softCap(sunSpec * mix(1.0, uSunHdr, sharpGlint), 1.0 + (uSunHdr - 1.0) * 1.5 * sharpGlint);
  float moonVis = smoothstep(-0.02, 0.05, uMoonDir.y) * (1.0 - smoothstep(0.4, 0.9, uCloud));
  float moonSpec = softCap(ggx(N, V, uMoonDir, a2 + 2.0e-5) * moonE * moonVis, 0.6);
  vec3 spec = glint * sunSpec + moonCol * moonSpec;
  col += spec * (1.0 - foam);

#ifdef HERO_WATER
  // Foam as a material. Its lace and body give it relief: a normal of its own (a surface
  // gradient of the foam height through screen derivatives), lit on the sun side and dark in the
  // hollows between bubbles. Fresh foam glints where its wet walls face the sun, and thin foam
  // lets the water's colour through. All of it fades to the plain mean as the texture filters
  // away with distance. The sun term already carries the hull shadow (sunE).
  float fh = lace * 0.6 + (fa1.a * 0.6 + fa2.a * 0.4) * 0.4;
  float reliefOn = 1.0 - texFar;
  vec3 dpdx = dFdx(vThreePos);
  vec3 dpdy = dFdy(vThreePos);
  vec3 r1 = cross(dpdy, N);
  vec3 r2 = cross(N, dpdx);
  float det = dot(dpdx, r1);
  vec3 fgrad = sign(det) * (dFdx(fh) * r1 + dFdy(fh) * r2) / max(abs(det), 1.0e-8);
  vec3 Nf = normalize(N - fgrad * FOAM_RELIEF * reliefOn);
  float wrap = clamp((dot(Nf, L) + 0.3) / 1.3, 0.0, 1.0);
  float foamAo = mix(mix(0.55, 1.0, smoothstep(0.15, 0.6, fh)), 1.0, texFar);
  vec3 foamAlb = mix(srgbToLinear(vec3(0.90, 0.94, 0.96)), scatter * 6.0,
    (1.0 - smoothstep(0.15, 0.5, foam)) * 0.5);
  vec3 foamCol = foamAlb * foamAo
    * ((sunE * sunCol * wrap + moonE * moonCol * clamp((dot(Nf, uMoonDir) + 0.3) / 1.3, 0.0, 1.0)) / PI
      + ambient * (1.3 + 0.4 * Nf.y) + vec3(uFlash * 0.5));
  col = mix(col, foamCol, foam * 0.95);
  // Wet glints on fresh foam (sparkleGain in ocean/heroWater.ts).
  float sparkleK = smoothstep(${glf(SPARKLE_SUN[0])}, ${glf(SPARKLE_SUN[1])}, L.y)
    * (1.0 - smoothstep(${glf(SPARKLE_FOOT[0])}, ${glf(SPARKLE_FOOT[1])}, foot));
  if (sparkleK > 0.0 && fresh > 0.0) {
    float sparkle = ggx(Nf, V, L, 0.002) * sunE * sunVis * fresh * step(0.75, lace) * sparkleK;
    col += glint * softCap(sparkle * uSunHdr, 1.0 + (uSunHdr - 1.0) * 1.5) * foam;
  }
#else
  // Foam is a rough white scatterer lit by the sun (softened Lambert) and the sky: at night only
  // a faint grey, not a glowing band.
  float wrap = clamp((dot(N, L) + 0.3) / 1.3, 0.0, 1.0);
  vec3 foamCol = srgbToLinear(vec3(0.90, 0.94, 0.96))
    * ((sunE * sunCol * wrap + moonE * moonCol * clamp((dot(N, uMoonDir) + 0.3) / 1.3, 0.0, 1.0)) / PI
      + ambient * (1.3 + 0.4 * N.y) + vec3(uFlash * 0.5));
  col = mix(col, foamCol, foam * 0.95);
#endif

#ifdef HERO_WATER
  // Glow nights: wakes, breaking crests and foam flash cyan-white and the sea body glows faintly
  // (before the data overlays, which replace the colour).
  col += uBloomSea * (0.02 * SEA_GLOW_CYAN + 0.6 * foam * mix(SEA_GLOW_CYAN, vec3(1.0), 0.5));
#endif
  if (uOverlay > 0.5 && uOverlay < 1.5) {
    float u = clamp(vEta / max(0.25, uHs * 0.75) * 0.5 + 0.5, 0.0, 1.0);
    col = ramp5(u,
      srgbToLinear(vec3(0.129, 0.400, 0.675)),
      srgbToLinear(vec3(0.404, 0.663, 0.812)),
      srgbToLinear(vec3(0.969, 0.969, 0.969)),
      srgbToLinear(vec3(0.937, 0.541, 0.384)),
      srgbToLinear(vec3(0.698, 0.094, 0.169)));
  } else if (uOverlay > 1.5 && uOverlay < 2.5) {
    float slope = length(sl.xy);
    col = ramp5(clamp(slope / 0.3, 0.0, 1.0),
      srgbToLinear(vec3(0.051, 0.031, 0.529)),
      srgbToLinear(vec3(0.494, 0.012, 0.659)),
      srgbToLinear(vec3(0.800, 0.278, 0.471)),
      srgbToLinear(vec3(0.973, 0.584, 0.251)),
      srgbToLinear(vec3(0.941, 0.976, 0.129)));
  } else if (uOverlay > 2.5 && uOverlay < 3.5) {
    // Foam overlay: the accumulated whitecap foam, or the compression without foam maps.
    float u = uFoamCascades > 0.5 ? foamAcc : clamp(1.0 - jacobian, 0.0, 1.0);
    col = mix(srgbToLinear(vec3(0.031, 0.188, 0.420)), srgbToLinear(vec3(0.969, 0.984, 1.0)), u);
  } else if (uOverlay > 3.5 && uOverlay < 4.5) {
    // Jacobian: 0 (folded) orange-red, 1 (undisturbed) white at the ramp's middle stop, 2 and up
    // (stretched) blue. Diagonal black stripes flag J below the breaking threshold, so the flag
    // does not rely on colour. The legend (src/ui/overlayLegend.ts) uses the same 0–1–2 scale.
    col = ramp5(clamp(jacobian * 0.5, 0.0, 1.0),
      srgbToLinear(vec3(0.698, 0.094, 0.169)),
      srgbToLinear(vec3(0.937, 0.541, 0.384)),
      srgbToLinear(vec3(0.969, 0.969, 0.969)),
      srgbToLinear(vec3(0.404, 0.663, 0.812)),
      srgbToLinear(vec3(0.129, 0.400, 0.675)));
    float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 8.0));
    col = mix(col, vec3(0.0), stripe * (1.0 - smoothstep(${BREAKING_JACOBIAN.toFixed(2)} - 0.03, ${BREAKING_JACOBIAN.toFixed(2)}, jacobian)));
  } else if (uOverlay > 4.5 && uOverlay < 5.5) {
    // Orbital speed |(u, v, w)| of the surface particle, cividis ramp (colour-blind safe).
    float u = clamp(length(vOrbital.xyz) / max(uOverlayP.w, 1.0e-3), 0.0, 1.0);
    col = ramp5(u,
      srgbToLinear(vec3(0.000, 0.126, 0.302)),
      srgbToLinear(vec3(0.255, 0.302, 0.420)),
      srgbToLinear(vec3(0.486, 0.482, 0.471)),
      srgbToLinear(vec3(0.737, 0.682, 0.424)),
      srgbToLinear(vec3(1.000, 0.918, 0.275)));
  } else if (uOverlay > 5.5 && uOverlay < 6.5) {
    // Dynamic pressure rho g eta_d at depth d: signed, diverging blue-white-orange like height.
    float u = clamp(vOrbital.w / max(uOverlayP.z, 1.0e-3) * 0.5 + 0.5, 0.0, 1.0);
    col = ramp5(u,
      srgbToLinear(vec3(0.129, 0.400, 0.675)),
      srgbToLinear(vec3(0.404, 0.663, 0.812)),
      srgbToLinear(vec3(0.969, 0.969, 0.969)),
      srgbToLinear(vec3(0.937, 0.541, 0.384)),
      srgbToLinear(vec3(0.698, 0.094, 0.169)));
  } else if (uOverlay > 6.5) {
    // Instantaneous potential energy density 1/2 rho g eta^2, viridis ramp, 0 at the mean level.
    float e = vEta / max(uOverlayP.z, 1.0e-3);
    col = ramp5(clamp(e * e, 0.0, 1.0),
      srgbToLinear(vec3(0.267, 0.005, 0.329)),
      srgbToLinear(vec3(0.231, 0.322, 0.545)),
      srgbToLinear(vec3(0.129, 0.569, 0.549)),
      srgbToLinear(vec3(0.369, 0.788, 0.384)),
      srgbToLinear(vec3(0.993, 0.906, 0.145)));
  }

  // From below the sea is its own medium: shade the underside and leave the fog to the
  // absorption pass (or the scene fog on the fallback path).
  if (uUnderwater > 0.5) {
    col = underwaterSurface(V, dot(N, V) < 0.0 ? -N : N, foam);
  } else {
    float fogAmount = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    col = mix(col, horizonColorDir(-V, uSunDir), clamp(fogAmount, 0.0, 1.0));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = clip.xyww;
}
`;

export const SKY_FRAG = /* glsl */ `
uniform float uFogDensity;
uniform float uStars;
uniform mat3 uCelestial;
uniform vec3 uGalPole;
uniform vec3 uGalCentre;
varying vec3 vDir;
${SKY}
${STARS_GLSL}
void main() {
  vec3 dir = normalize(vDir);
  vec3 col = skyColor(dir, uSunDir);
  if (uStars > 0.001 && dir.y > 0.0) {
    // The cloud the sky just drew (the march from inside a deck sees what the flat estimate misses).
    float seen = uStars * (1.0 - max(cloudDensity(dir), gSkyCloudA)) * (1.0 - overcastAmount());
    // Extinction: everything dims and reddens toward the horizon.
    float alt = smoothstep(0.0, 0.25, dir.y);
    seen *= mix(0.15, 1.0, alt);
    // A bright moon washes out the faint glow (but not the stars) .
    float moonWash = smoothstep(-0.05, 0.3, uMoonDir.y);
    vec3 c = uCelestial * dir;
    float density;
    vec3 mw = milkyWay(c, density);
    col += mw * 0.1 * seen * (1.0 - 0.3 * moonWash);
    vec3 st = starLayer(c, 260.0, 0.982, uSkyTime) * 1.0;
    st += starLayer(c, 520.0, mix(0.993, 0.955, density), uSkyTime * 1.3) * 0.45;
    st += starLayer(c, 900.0, mix(0.999, 0.93, density), uSkyTime * 0.7) * 0.25 * (1.0 - 0.5 * moonWash);
    // Unresolved star dust: a fine sparkle that makes the band grainy rather than misty.
    st += starLayer(c, 380.0, mix(1.0, 0.7, density), 0.0) * 0.8 * density;
    st += starLayer(c.zxy, 470.0, mix(1.0, 0.75, density), 0.0) * 0.6 * density;
    col += st * 0.85 * seen * vec3(1.0, mix(0.85, 1.0, alt), mix(0.7, 1.0, alt));
  }
  // Low visibility (rain, fog) hides the horizon and the lower sky.
  float haze = clamp(uFogDensity * 4000.0, 0.0, 1.0);
  col = mix(col, horizonColorDir(dir, uSunDir), haze * (1.0 - smoothstep(0.0, 0.35, dir.y)));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Rain streaks in a box that follows the camera: each streak falls at the drops' terminal
 * velocity, drifts with the wind and wraps around the box.
 */
export const RAIN_VERT = /* glsl */ `
attribute vec3 aSeed;
attribute float aEnd;
uniform float uTime;
uniform vec3 uVel;
uniform vec3 uBox;
uniform float uStreak;
varying float vFade;
void main() {
  vec3 p = aSeed * uBox + uVel * uTime;
  vec3 origin = cameraPosition - uBox * 0.5;
  p = mod(p - origin, uBox) + origin;
  p -= uVel * uStreak * aEnd;
  vec3 rel = p - cameraPosition;
  vFade = (1.0 - smoothstep(uBox.x * 0.25, uBox.x * 0.5, length(rel.xz))) * (0.4 + 0.6 * aEnd);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

export const RAIN_FRAG = /* glsl */ `
uniform float uOpacity;
uniform vec3 uColor;
varying float vFade;
void main() {
  gl_FragColor = vec4(uColor, uOpacity * vFade);
  #include <colorspace_fragment>
}
`;

/** Soft round sprites for spray and spindrift. */
export const SPRAY_VERT = /* glsl */ `
attribute float aAlpha;
attribute float aSize;
uniform float uPixelScale;
varying float vAlpha;
varying float vRnd;
void main() {
  vRnd = fract(aSize * 91.7);
  vec4 mv = viewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uPixelScale / max(-mv.z, 0.5), 1.0, 64.0);
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * mv;
}
`;

export const SPRAY_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
varying float vRnd;
${SPRAY_SPRITE_GLSL}
void main() {
  vec2 c = (gl_PointCoord - 0.5) * vec2(2.0, -2.0);
  float r = dot(c, c);
  if (r > 1.0) discard;
  vec4 puff = spraySprite(c, vRnd, 1.0);
  gl_FragColor = vec4(uColor * puff.r * 1.15, vAlpha * mix(1.0 - r, 1.5 * puff.a, 0.7));
  #include <colorspace_fragment>
}
`;

/**
 * GPU spray: every vertex evaluates its own ballistic flight in closed form from the birth state
 * (see scene/sprayMath.ts), so the CPU only writes a ring buffer when particles are emitted.
 * aVel = (v0, lifetime), aMisc = (birth time, size, wind x, wind z). Dead or unborn slots are
 * collapsed outside the clip volume.
 */
export const GPU_SPRAY_VERT = /* glsl */ `
attribute vec4 aVel;
attribute vec4 aMisc;
uniform float uTime;
uniform float uPixelScale;
uniform float uAspect;
uniform float uDrag;
uniform float uGravity;
uniform float uGrowth;
uniform float uAlpha;
uniform vec3 uSunDir;
uniform float uSunK;
varying float vAlpha;
varying vec2 vDir;
varying float vStretch;
varying float vLit;
varying float vViewZ;
#ifdef SPRITE
varying float vRnd;
#endif
void main() {
  vViewZ = 1.0;
#ifdef SPRITE
  // A birth never repeats its time, speed and size together: a steady number per droplet.
  vRnd = fract(aMisc.y * 57.31 + aVel.x * 3.17 + aVel.w * 11.9);
#endif
  float age = uTime - aMisc.x;
  float life = max(aVel.w, 1e-3);
  float u = age / life;
  if (age < 0.0 || u >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    vDir = vec2(1.0, 0.0);
    vStretch = 0.0;
    vLit = 0.0;
    return;
  }
  float k = max(uDrag, 1e-4);
  vec3 vt = vec3(aMisc.z, -uGravity / k, aMisc.w);
  float decay = exp(-k * age);
  vec3 p = position + vt * age + (aVel.xyz - vt) * ((1.0 - decay) / k);
  vec3 v = vt + (aVel.xyz - vt) * decay;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec4 clip = projectionMatrix * mv;
  vViewZ = -mv.z;
  // Screen-space direction of travel: fast spray is drawn as a short streak along it.
  vec4 clip2 = projectionMatrix * (mv + vec4((viewMatrix * vec4(v, 0.0)).xyz * 0.05, 0.0));
  vec2 d = (clip2.xy / clip2.w - clip.xy / clip.w) * vec2(uAspect, 1.0);
  vDir = dot(d, d) > 1e-12 ? normalize(d) : vec2(1.0, 0.0);
  vStretch = clamp(length(v) * 0.05 - 0.2, 0.0, 2.5);
  float size = aMisc.y * (1.0 + uGrowth * u) * (1.0 + 0.8 * vStretch);
#ifdef MIST
  gl_PointSize = clamp(size * uPixelScale / max(-mv.z, 0.5), 1.0, 256.0);
#else
  gl_PointSize = clamp(size * uPixelScale / max(-mv.z, 0.5), 1.0, 64.0);
#endif
  vAlpha = uAlpha * min(1.0, u * 8.0) * (1.0 - u) * (1.0 - u);
  // Forward scattering: droplets glow when the sun is behind them, never past the bloom threshold.
  vec3 view = normalize(p - cameraPosition);
  float fs = pow(max(dot(view, uSunDir), 0.0), 4.0);
#ifdef MIST
  // Mist: Henyey-Greenstein forward scattering (g = 0.7), normalised to its peak (mistGlow in
  // scene/particles.ts), so it glows toward the sun and stays under the bloom threshold.
  float cosSun = dot(view, uSunDir);
  float hgK = 1.0 + 0.49 - 1.4 * cosSun;
  vLit = 0.8 + 0.9 * (0.027 / (hgK * sqrt(hgK))) * uSunK;
#else
  vLit = 0.82 + 0.28 * fs * uSunK;
#endif
  gl_Position = clip;
}
`;

export const GPU_SPRAY_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uSoft;
uniform sampler2D uSceneDepth;
uniform vec2 uResolution;
uniform vec3 uDepthParams;
varying float vAlpha;
varying vec2 vDir;
varying float vStretch;
varying float vLit;
varying float vViewZ;
#ifdef SPRITE
varying float vRnd;
${SPRAY_SPRITE_GLSL}
#endif
void main() {
  vec2 c = (gl_PointCoord - 0.5) * 2.0;
  c.y = -c.y;
  vec2 q = vec2(dot(c, vDir), dot(c, vec2(-vDir.y, vDir.x)));
#ifdef MIST
  float r = dot(c, c);
  if (r > 1.0) discard;
  float soft = (1.0 - r) * (1.0 - r);
#else
  q.y *= 1.0 + 0.8 * vStretch;
  float r = dot(q, q);
  if (r > 1.0) discard;
  float soft = (1.0 - r) * sqrt(1.0 - r);
#endif
#ifdef SPRITE
  // Painted drops and torn mist in place of a plain disc; tiny sprites keep the disc.
  #ifdef MIST
  vec4 art = spraySprite(c, vRnd, 1.0);
  soft *= 0.35 + 1.1 * art.a;
  #else
  vec4 art = spraySprite(q, vRnd, 0.0);
  soft = mix(soft, art.a * (1.0 - smoothstep(0.8, 1.0, r)), 0.8);
  #endif
#endif
  // Soft particles: fade out over the last 0.8 m in front of whatever the prepass drew (hulls,
  // islands) instead of being cut off along a hard line.
  if (uSoft > 0.5) {
    float z = texture2D(uSceneDepth, gl_FragCoord.xy / uResolution).x;
    float near = uDepthParams.x;
    float far = uDepthParams.y;
    float sceneZ = uDepthParams.z > 0.5
      ? (near * far) / (near + z * (far - near))
      : (2.0 * near * far) / (far + near - (2.0 * z - 1.0) * (far - near));
    soft *= clamp((sceneZ - vViewZ) / 0.8, 0.0, 1.0);
  }
  gl_FragColor = vec4(uColor * vLit, vAlpha * soft);
#ifdef SPRITE
  gl_FragColor.rgb *= 0.18 + 0.9 * art.r;
#endif
  #include <colorspace_fragment>
}
`;
