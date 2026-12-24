/**
 * Painted water effects: droplet clusters, mist puffs, foam rings and splash crowns, shared by
 * the ship spray, the animals' splashes and the diving birds. Drawn once with seeded noise, so
 * every visit sees the same art and nothing is downloaded.
 */
import * as THREE from 'three';
import { mulberry32 } from '../../core/rng';
import { smoothstep } from '../../core/mathUtil';

/** Sheet layout: `SPRAY_CELLS` droplet clusters on the top row, as many mist puffs below. */
export const SPRAY_CELLS = 4;
const CELL = 64;

function lattice(seed: number, n: number): (x: number, y: number) => number {
  const rnd = mulberry32(seed);
  const v = Float32Array.from({ length: n * n }, () => rnd());
  const at = (i: number, j: number) => v[(((j % n) + n) % n) * n + (((i % n) + n) % n)]!;
  return (x, y) => {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const fx = smoothstep(0, 1, x - i);
    const fy = smoothstep(0, 1, y - j);
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
    const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
    return a + (b - a) * fy;
  };
}

/** Three octaves of tiling noise, 0–1; `n` is the period of the coarsest one. */
function clouds(seed: number, n: number): (x: number, y: number) => number {
  const a = lattice(seed, n);
  const b = lattice(seed + 1, 2 * n);
  const c = lattice(seed + 2, 4 * n);
  return (x, y) => (4 * a(x, y) + 2 * b(2 * x, 2 * y) + c(4 * x, 4 * y)) / 7;
}

/**
 * The spray sheet as RGBA bytes: brightness in RGB (lit from above, so clusters look round) and
 * coverage in alpha.
 */
export function spraySheetData(): { data: Uint8Array; width: number; height: number } {
  const width = SPRAY_CELLS * CELL;
  const height = 2 * CELL;
  const data = new Uint8Array(4 * width * height);
  const put = (cell: number, row: number, i: number, j: number, light: number, a: number) => {
    const k = 4 * ((row * CELL + j) * width + cell * CELL + i);
    const l = Math.round(255 * Math.min(1, Math.max(0, light)));
    data[k] = data[k + 1] = data[k + 2] = l;
    data[k + 3] = Math.round(255 * Math.min(1, Math.max(0, a)));
  };
  for (let c = 0; c < SPRAY_CELLS; c++) {
    const rnd = mulberry32(0x5b1a5 + c);
    // A few large drops with many small ones thrown around them.
    const drops: [number, number, number][] = [];
    for (let d = 0; d < 26; d++) {
      const big = d < 3 + c;
      const r = big ? 0.13 + 0.11 * rnd() : 0.022 + 0.05 * rnd() * rnd();
      const far = big ? 0.28 : 0.9 - r;
      const a = rnd() * 2 * Math.PI;
      const q = Math.sqrt(rnd()) * far;
      drops.push([q * Math.cos(a), q * Math.sin(a), r]);
    }
    const puff = clouds(0x90ff + 7 * c, 5);
    for (let j = 0; j < CELL; j++) {
      for (let i = 0; i < CELL; i++) {
        const x = (2 * (i + 0.5)) / CELL - 1;
        const y = 1 - (2 * (j + 0.5)) / CELL;
        const inside = 1 - smoothstep(0.86, 0.97, Math.hypot(x, y));
        const n = puff((x + 1) * 2.5, (y + 1) * 2.5);
        let cover = 0;
        let light = 0;
        for (const [dx, dy, r] of drops) {
          const wob = r * (0.86 + 0.42 * n);
          const u = Math.hypot(x - dx, y - dy) / wob;
          const a = 1 - smoothstep(0.72, 1.05, u);
          if (a <= cover) continue;
          cover = a;
          // Bright on top, glassy in the middle, a dark lower rim.
          light = 0.86 + (0.2 * (y - dy)) / wob - 0.12 * (1 - u) + 0.1 * n;
        }
        // Thin water torn between the drops.
        const haze =
          0.55 * smoothstep(0.5, 0.74, n) * (1 - smoothstep(0.25, 0.8, Math.hypot(x, y)));
        if (haze > cover) {
          cover = haze;
          light = 0.92;
        }
        put(c, 0, i, j, light, cover * inside);
        const r = Math.hypot(x, y);
        const m = smoothstep(0.98, 0.1, r + 0.62 * (n - 0.5));
        put(c, 1, i, j, 0.82 + 0.16 * y + 0.12 * (n - 0.5), m * (0.55 + 0.6 * n) * inside);
      }
    }
  }
  return { data, width, height };
}

/** Broken lace foam on a unit disc: a torn bright rim, thinner foam inside. */
export function foamRingData(size = 128): Uint8Array {
  const data = new Uint8Array(4 * size * size);
  const n1 = clouds(0xf0a3, 8);
  const n2 = clouds(0xf0b7, 16);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (2 * (i + 0.5)) / size - 1;
      const y = (2 * (j + 0.5)) / size - 1;
      const n = n1((x + 1) * 4, (y + 1) * 4);
      const fine = n2((x + 1) * 8, (y + 1) * 8);
      const r = Math.hypot(x, y) + 0.2 * (n - 0.5);
      const rim = Math.exp(-(((r - 0.8) / 0.075) ** 2));
      // Cells of foam with dark holes: ridges of the noise.
      const lace = 1 - smoothstep(0.02, 0.13, Math.abs(fine - 0.5));
      const inner = 0.55 * lace * smoothstep(0.15, 0.7, r) * (1 - smoothstep(0.78, 0.9, r));
      const a = Math.min(1, rim * (0.45 + 0.8 * fine) + inner);
      const k = 4 * (j * size + i);
      data[k] = data[k + 1] = data[k + 2] = Math.round(255 * (0.88 + 0.12 * fine));
      data[k + 3] = Math.round(255 * a * (1 - smoothstep(0.93, 1, Math.hypot(x, y))));
    }
  }
  return data;
}

/**
 * The sheet of water thrown up around an entry: jets of uneven height, wrapping around. The first
 * row is the one at the water.
 */
export function splashCrownData(width = 256, height = 64): Uint8Array {
  const data = new Uint8Array(4 * width * height);
  const jets = clouds(0xc40a, 16);
  const tear = clouds(0xc41b, 32);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const v = (j + 0.5) / height;
      const jet = jets((16 * i) / width, 0.3);
      const top = 0.25 + 0.95 * smoothstep(0.3, 0.72, jet);
      const t = tear((32 * i) / width, v * 9);
      const body = 1 - smoothstep(top - 0.22, top, v + 0.35 * (t - 0.5));
      const beads = v > top - 0.3 && v < top + 0.12 ? smoothstep(0.66, 0.76, t) : 0;
      const k = 4 * (j * width + i);
      data[k] =
        data[k + 1] =
        data[k + 2] =
          Math.round(255 * Math.min(1, 0.8 + 0.18 * v + 0.12 * t));
      data[k + 3] = Math.round(255 * Math.max(body * (0.5 + 0.5 * t), beads * 0.9));
    }
  }
  return data;
}

function texture(data: Uint8Array, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.wrapS = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

let sheet: THREE.DataTexture | null = null;
let ring: THREE.DataTexture | null = null;
let crown: THREE.DataTexture | null = null;

/** The shared textures, painted on first use. */
export function sprayTexture(): THREE.DataTexture {
  if (!sheet) {
    const s = spraySheetData();
    sheet = texture(s.data, s.width, s.height);
  }
  return sheet;
}
export function foamRingTexture(): THREE.DataTexture {
  return (ring ??= texture(foamRingData(), 128, 128));
}
export function splashCrownTexture(): THREE.DataTexture {
  return (crown ??= texture(splashCrownData(), 256, 64));
}

/**
 * GLSL: the spray sheet at `p` (−1…1 across the sprite, y up) for a random number `rnd` in 0–1,
 * which picks the picture and how it is turned. `row` 0 = drops, 1 = mist.
 */
export const SPRAY_SPRITE_GLSL = /* glsl */ `
uniform sampler2D uSprayTex;
vec4 spraySprite(vec2 p, float rnd, float row) {
  float cell = floor(rnd * ${SPRAY_CELLS}.0);
  float turn = fract(rnd * ${SPRAY_CELLS}.0) * 1.6 - 0.8;
  float cs = cos(turn);
  float sn = sin(turn);
  vec2 q = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
  // Stay a texel inside the cell, so neighbours never bleed in.
  vec2 uv = clamp(vec2(0.5 + 0.5 * q.x, 0.5 - 0.5 * q.y), 0.02, 0.98);
  return texture2D(uSprayTex, vec2((cell + uv.x) / ${SPRAY_CELLS}.0, (row + uv.y) / 2.0));
}
`;
