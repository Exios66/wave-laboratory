// A small offline sculpting kit for the app's animals, crew and scenery ("sprites").
//
// A model is a set of patches. A patch is a smooth surface fn(u, v) → [x, y, z] with a paint
// function that colours every texel from its place on the model. All models of a pack share one
// colour atlas and one normal atlas, so the app draws a whole pack with a single material.
//
// Units are metres, y is up, +x is forward (the bow or beak) and +z is the right-hand side.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

// ------------------------------------------------------------------ maths

export const TAU = Math.PI * 2;
export const clamp = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
export const mix = (a, b, t) => a + (b - a) * t;
export const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 1 inside a band of half-width w about c, soft over s. */
export const band = (x, c, w, s) => 1 - smooth(w, w + s, Math.abs(x - c));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** '#rrggbb' → [r, g, b] in 0–1 (sRGB). */
export const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);

/** Smooth (monotone where the keys are) curve through [t, value] keys; values may be arrays. */
export function curve(keys) {
  const n = keys.length;
  const dims = Array.isArray(keys[0][1]) ? keys[0][1].length : 0;
  const at = (i, d) => (dims ? keys[i][1][d] : keys[i][1]);
  const slopes = [];
  for (let d = 0; d < (dims || 1); d++) {
    const s = [];
    const m = [];
    for (let i = 0; i < n - 1; i++)
      s.push((at(i + 1, d) - at(i, d)) / Math.max(keys[i + 1][0] - keys[i][0], 1e-9));
    for (let i = 0; i < n; i++) {
      const a = s[Math.max(i - 1, 0)];
      const b = s[Math.min(i, n - 2)];
      m.push(i === 0 ? s[0] : i === n - 1 ? s[n - 2] : a * b <= 0 ? 0 : (2 * a * b) / (a + b));
    }
    slopes.push(m);
  }
  return (t) => {
    let i = 0;
    while (i < n - 2 && t > keys[i + 1][0]) i++;
    const w = Math.max(keys[i + 1][0] - keys[i][0], 1e-9);
    const x = clamp((t - keys[i][0]) / w);
    const x2 = x * x;
    const x3 = x2 * x;
    const f = (d) =>
      (2 * x3 - 3 * x2 + 1) * at(i, d) +
      (x3 - 2 * x2 + x) * w * slopes[d][i] +
      (-2 * x3 + 3 * x2) * at(i + 1, d) +
      (x3 - x2) * w * slopes[d][i + 1];
    return dims ? Array.from({ length: dims }, (_, d) => f(d)) : f(0);
  };
}

function hash(x, y, z) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Value noise in 0–1. */
export function noise(x, y, z = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const s = (t) => t * t * t * (t * (6 * t - 15) + 10);
  const fx = s(x - ix);
  const fy = s(y - iy);
  const fz = s(z - iz);
  const l = (dz) =>
    mix(
      mix(hash(ix, iy, iz + dz), hash(ix + 1, iy, iz + dz), fx),
      mix(hash(ix, iy + 1, iz + dz), hash(ix + 1, iy + 1, iz + dz), fx),
      fy,
    );
  return mix(l(0), l(1), fz);
}
export function fbm(x, y, z = 0, octaves = 4) {
  let a = 0.5;
  let s = 0;
  let t = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * noise(x, y, z);
    t += a;
    x = 2.03 * x + 17.1;
    y = 2.03 * y + 9.2;
    z = 2.03 * z + 4.7;
    a *= 0.5;
  }
  return s / t;
}
/** Cellular noise: distance to the nearest and second nearest cell point, and the cell's id. */
export function cells(x, y, z = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let d1 = 9;
  let d2 = 9;
  let id = 0;
  for (let k = -1; k <= 1; k++)
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const a = ix + i;
        const b = iy + j;
        const c = iz + k;
        const d = Math.hypot(
          a + hash(a, b, c) - x,
          b + hash(a + 57, b, c) - y,
          c + hash(a, b + 91, c) - z,
        );
        if (d < d1) {
          d2 = d1;
          d1 = d;
          id = hash(a, b, c + 33);
        } else if (d < d2) d2 = d;
      }
  return { d1, d2, id };
}

// ------------------------------------------------------------------ surfaces

/**
 * A body lofted along a spine. `keys` are [t, { x, y, z, h, w, e, top }]: centre, half height,
 * half width, squareness exponent (2 = ellipse, more = boxier) and how much fuller the upper
 * half is. The spine runs along +x unless `axis` says otherwise.
 */
export function loft(keys, { flip = false } = {}) {
  const c = curve(
    keys.map(([t, k]) => [t, [k.x ?? 0, k.y ?? 0, k.z ?? 0, k.h, k.w, k.e ?? 2, k.top ?? 0]]),
  );
  return (u, v) => {
    const [x, y, z, h, w, e, top] = c(u);
    const a = (flip ? -1 : 1) * v * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const p = 2 / e;
    const cy = Math.sign(ca) * Math.pow(Math.abs(ca), p);
    const cz = Math.sign(sa) * Math.pow(Math.abs(sa), p);
    return [x, y + h * cy * (cy > 0 ? 1 + top : 1), z + w * cz];
  };
}

/**
 * `loft` from a list of [x, y, h, w, extra?] sections, nose to tail. Rings crowd towards both
 * ends, so noses and tails stay round.
 */
export function hull(sections) {
  const x0 = sections[0][0];
  const x1 = sections.at(-1)[0];
  const f = loft(
    sections.map(([x, y, h, w, more]) => [(x - x0) / (x1 - x0), { x, y, h, w, ...more }]),
  );
  const g = (u, v) => f(mix(u, 0.5 - 0.5 * Math.cos(Math.PI * u), 0.75), v);
  return g;
}

/**
 * A standing shape: rings stacked up the y axis. `rings` are [y, half depth, half width, extra?],
 * bottom to top, with extra { x, z, e }. v = 0.5 is the front (+x), so the seam runs down the back.
 */
export function column(rings) {
  const y0 = rings[0][0];
  const y1 = rings.at(-1)[0];
  const c = curve(
    rings.map(([y, d, w, k]) => [(y - y0) / (y1 - y0), [k?.x ?? 0, y, k?.z ?? 0, d, w, k?.e ?? 2]]),
  );
  return (t, v) => {
    // Rings crowd towards the ends, so crowns, hems and fingertips stay round.
    const [x, y, z, d, w, e] = c(mix(t, 0.5 - 0.5 * Math.cos(Math.PI * t), 0.7));
    const a = v * TAU;
    const s = (t) => Math.sign(t) * Math.pow(Math.abs(t), 2 / e);
    return [x - d * s(Math.cos(a)), y, z + w * s(Math.sin(a))];
  };
}

/** Limb or stalk: a round tube through the points of `path` ([t, [x, y, z]]) with radius r(t). */
export function tube(path, radius, squash = 1) {
  const c = curve(path);
  const r = curve(radius);
  return (u, v) => {
    const p = c(u);
    const t = norm(sub(c(Math.min(u + 0.01, 1)), c(Math.max(u - 0.01, 0))));
    const ref = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const side = norm(cross(t, ref));
    const up = cross(side, t);
    const a = v * TAU;
    const k = r(u);
    return [0, 1, 2].map((i) => p[i] + k * (Math.cos(a) * up[i] + squash * Math.sin(a) * side[i]));
  };
}

/**
 * A fin, flipper or wing: spans from root (u = 0) to tip (u = 1). Leading and trailing edges are
 * curves of 3D points; the section between them is a thin aerofoil. `normal` is roughly the
 * thickness direction; `thick` is a number, keys along the span or a function. `camber(u, c)` lifts the surface along it.
 */
export function fin(lead, trail, thick, normal, camber = () => 0) {
  const L = curve(lead);
  const T = curve(trail);
  const th =
    typeof thick === 'function' ? thick : Array.isArray(thick) ? curve(thick) : () => thick;
  const n = norm(normal);
  return (u, v) => {
    const a = L(u);
    const b = T(u);
    // Around the section: trailing edge → over the top → leading edge → underneath.
    const top = v < 0.5;
    const s = top ? 1 - 2 * v : 2 * v - 1; // 1 at the trailing edge, 0 at the leading one
    const c = s * s * (3 - 2 * s) * 0.35 + s * 0.65;
    const k = 2.6 * Math.sqrt(c) * (1 - c) * (1 - 0.25 * c) * th(u);
    const lift = (top ? k : -k) + camber(u, c);
    return [0, 1, 2].map((i) => mix(a[i], b[i], c) + lift * n[i]);
  };
}
/** Chord position 0 (leading edge) … 1 (trailing edge) and side of a `fin` at section angle v. */
export function finAt(v) {
  const s = v < 0.5 ? 1 - 2 * v : 2 * v - 1;
  return { c: s * s * (3 - 2 * s) * 0.35 + s * 0.65, top: v < 0.5 };
}

export function ball(cx, cy, cz, rx, ry = rx, rz = rx) {
  return (u, v) => {
    const p = u * Math.PI;
    const a = v * TAU;
    return [
      cx + rx * Math.cos(p),
      cy + ry * Math.sin(p) * Math.cos(a),
      cz + rz * Math.sin(p) * Math.sin(a),
    ];
  };
}

/** A box with rounded edges as one patch: fine for straps, crates and other fittings. */
export function block(cx, cy, cz, sx, sy, sz, e = 6) {
  return (u, v) => {
    const p = (u - 0.5) * Math.PI;
    const a = v * TAU;
    const pw = (x) => Math.sign(x) * Math.pow(Math.abs(x), 2 / e);
    const r = pw(Math.cos(p));
    return [
      cx + (sx / 2) * pw(Math.sin(p)),
      cy + (sy / 2) * r * pw(Math.cos(a)),
      cz + (sz / 2) * r * pw(Math.sin(a)),
    ];
  };
}

/** The faces of a plain box (no underside) as [surface, facing] pairs, for `exact` 1 × 1 patches. */
export function slab(x0, x1, y0, y1, z0, z1) {
  const quad = (a, b, d) => (u, v) => a.map((k, i) => k + (b[i] - k) * u + (d[i] - k) * v);
  return [
    [quad([x0, y0, z1], [x1, y0, z1], [x0, y1, z1]), [0, 0, 1]],
    [quad([x0, y0, z0], [x1, y0, z0], [x0, y1, z0]), [0, 0, -1]],
    [quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z0]), [1, 0, 0]],
    [quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z0]), [-1, 0, 0]],
    [quad([x0, y1, z0], [x1, y1, z0], [x0, y1, z1]), [0, 1, 0]],
  ];
}

export const mirrorZ = (fn) => (u, v) => {
  const p = fn(u, 1 - v);
  return [p[0], p[1], -p[2]];
};
export const move =
  (fn, dx, dy, dz, s = 1) =>
  (u, v) => {
    const p = fn(u, v);
    return [p[0] * s + dx, p[1] * s + dy, p[2] * s + dz];
  };
/** Turn a surface about an axis through `at` by `angle` (right-handed). */
export const turn =
  (fn, axis, angle, at = [0, 0, 0]) =>
  (u, v) => {
    const p = sub(fn(u, v), at);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const q =
      axis === 'x'
        ? [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]
        : axis === 'y'
          ? [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]
          : [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
    return [q[0] + at[0], q[1] + at[1], q[2] + at[2]];
  };

// ------------------------------------------------------------------ packs

const PAD = 3;

export class Pack {
  /** Set `far` to write a half-detail `<name>-far` beside every model. @param size atlas edge [px] */
  constructor(name, size) {
    this.name = name;
    this.size = size;
    this.models = [];
    this.shared = new Map();
  }

  model(name) {
    const m = { name, patches: [], ao: 1 };
    this.models.push(m);
    const api = {
      /**
       * Add a surface. `seg` = [along u, around v]; `paint(ctx)` gets { p, n, u, v } and returns
       * { c: [r, g, b], h?: relief [m] }; `tex` scales the share of the atlas; `rig`: up to three
       * values in 0–1 the app's shaders animate and tint by, as an array or (p, u, v) → array;
       * `share`: patches given the same key are painted once and use the same picture;
       * `exact`: use `seg` as given, however coarse; `near`: leave it out of the far model;
       * `out`: which way a flat surface faces (closed shapes work that out for themselves).
       */
      patch: (
        fn,
        seg,
        paint,
        {
          tex = 1,
          rig = null,
          inside = false,
          twin = null,
          share = null,
          exact = false,
          near = false,
          out = null,
        } = {},
      ) => {
        const like = share ? this.shared.get(share) : undefined;
        const d = this.detail ?? 1;
        const patch = {
          fn,
          seg: exact ? seg : seg.map((n) => Math.max(4, Math.round(n * d))),
          exact,
          near,
          out,
          paint,
          tex,
          rig,
          inside,
          twin,
          like,
        };
        if (share && !like) this.shared.set(share, patch);
        m.patches.push(patch);
        return api;
      },
      /** The same surface on both sides (z and −z), sharing one piece of the atlas. */
      pair: (fn, seg, paint, o = {}) => {
        api.patch(fn, seg, paint, o);
        const twin = m.patches.at(-1);
        return api.patch(mirrorZ(fn), seg, paint, { ...o, rig: o.rigLeft ?? o.rig, twin });
      },
    };
    return api;
  }

  /** Build geometry, paint the atlases and write `<dir>/<name>.glb`. Returns a summary line. */
  async write(dir) {
    const S = this.size;
    for (const m of this.models) for (const p of m.patches) tessellate(p);
    const scale = this.layout();
    const color = new Float32Array(S * S * 3).fill(0.5);
    const height = new Float32Array(S * S);
    const texel = new Float32Array(S * S).fill(1);
    const owner = new Int32Array(S * S).fill(-1);
    let id = 0;
    for (const m of this.models) {
      const bvh = occluder(m);
      for (const p of m.patches)
        if (!p.twin && !p.like) this.paintPatch(p, id++, color, height, texel, owner, bvh);
    }
    const normal = normals(height, texel, owner, S);
    const io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
    await MeshoptEncoder.ready;
    const doc = new Document();
    const buffer = doc.createBuffer();
    const rgb = Buffer.alloc(S * S * 3);
    for (let i = 0; i < rgb.length; i++) rgb[i] = Math.round(clamp(color[i]) * 255);
    const raw = { raw: { width: S, height: S, channels: 3 } };
    const webp = (buf, size, quality) =>
      sharp(buf, raw).resize(size, size).webp({ quality, effort: 6 }).toBuffer();
    const map = doc
      .createTexture(`${this.name}-colour`)
      .setMimeType('image/webp')
      .setImage(await webp(rgb, S, 78));
    const bump = doc
      .createTexture(`${this.name}-normal`)
      .setMimeType('image/webp')
      .setImage(await webp(normal, S / 2, 76));
    doc
      .createExtension(ALL_EXTENSIONS.find((e) => e.EXTENSION_NAME === 'EXT_texture_webp'))
      .setRequired(true);
    const material = doc
      .createMaterial(this.name)
      .setBaseColorTexture(map)
      .setNormalTexture(bump)
      .setRoughnessFactor(0.6)
      .setMetallicFactor(0);
    const scene = doc.createScene();
    let total = 0;
    const out = this.models.flatMap((m) =>
      this.far
        ? [m, { name: `${m.name}-far`, patches: m.patches.filter((p) => !p.near).map(coarser) }]
        : [m],
    );
    for (const m of out) {
      const g = join(m.patches, S);
      total += g.index.length / 3;
      const acc = (type, array) =>
        doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
      const prim = doc
        .createPrimitive()
        .setMaterial(material)
        .setIndices(acc('SCALAR', g.index))
        .setAttribute('POSITION', acc('VEC3', g.position))
        .setAttribute('NORMAL', acc('VEC3', g.normal))
        .setAttribute('TEXCOORD_0', acc('VEC2', g.uv));
      if (g.rig) prim.setAttribute('_RIG', acc('VEC3', g.rig).setNormalized(true));
      scene.addChild(doc.createNode(m.name).setMesh(doc.createMesh(m.name).addPrimitive(prim)));
    }
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 13 }));
    const file = `${dir}/${this.name}.glb`;
    await io.write(file, doc);
    return `${this.name}: ${out.length} models, ${total} triangles, atlas ${S} px filled ${Math.round(100 * scale.fill)} %`;
  }

  /** Give every patch a rectangle of the atlas in proportion to its real size (shelf packing). */
  layout() {
    const S = this.size;
    const all = this.models.flatMap((m) => {
      const r = this.span ?? Math.max(...m.patches.map((p) => Math.max(p.du, p.dv)));
      // Every model gets about the same detail whatever its size: texels per model length.
      return m.patches
        .filter((p) => !p.twin && !p.like)
        .map((p) => ({ p, w: (p.du / r) * p.tex, h: (p.dv / r) * p.tex }));
    });
    const fit = (k) => {
      const rects = all.map((a) => ({
        p: a.p,
        w: Math.max(8, Math.round(a.w * k)) + 2 * PAD,
        h: Math.max(8, Math.round(a.h * k)) + 2 * PAD,
      }));
      rects.sort((a, b) => b.h - a.h);
      let x = 0;
      let y = 0;
      let row = 0;
      let used = 0;
      for (const r of rects) {
        if (r.w > S) return null;
        if (x + r.w > S) {
          y += row;
          x = 0;
          row = 0;
        }
        row = Math.max(row, r.h);
        if (y + r.h > S) return null;
        r.x = x;
        r.y = y;
        x += r.w;
        used += r.w * r.h;
      }
      return { rects, fill: used / (S * S) };
    };
    let lo = 1;
    let hi = 4 * S;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (fit(mid)) lo = mid;
      else hi = mid;
    }
    const best = fit(lo);
    if (!best) throw new Error(`${this.name}: the atlas is too small`);
    for (const r of best.rects)
      r.p.rect = { x: r.x + PAD, y: r.y + PAD, w: r.w - 2 * PAD, h: r.h - 2 * PAD };
    for (const m of this.models)
      for (const p of m.patches) {
        if (p.like) p.rect = p.like.rect;
        else if (p.twin) p.rect = (p.twin.like ?? p.twin).rect;
      }
    return best;
  }

  paintPatch(p, id, color, height, texel, owner, occluded) {
    const S = this.size;
    const { x: rx, y: ry, w, h } = p.rect;
    // Ambient occlusion on a coarse grid, blended across the patch.
    const au = Math.min(24, p.seg[0]) + 1;
    const av = Math.min(24, p.seg[1]) + 1;
    const ao = new Float32Array(au * av);
    for (let j = 0; j < av; j++)
      for (let i = 0; i < au; i++) {
        const u = clamp(i / (au - 1), 0.01, 0.99);
        const s = frame(p, u, j / (av - 1));
        ao[j * au + i] = occluded(s.p, s.n);
      }
    for (let j = -PAD; j < h + PAD; j++)
      for (let i = -PAD; i < w + PAD; i++) {
        const u = clamp((i + 0.5) / w);
        const v = clamp((j + 0.5) / h);
        const s = frame(p, u, v);
        const out = p.paint({ p: s.p, n: s.n, u, v });
        const fu = u * (au - 1);
        const fv = v * (av - 1);
        const iu = Math.min(Math.floor(fu), au - 2);
        const iv = Math.min(Math.floor(fv), av - 2);
        const a = mix(
          mix(ao[iv * au + iu], ao[iv * au + iu + 1], fu - iu),
          mix(ao[(iv + 1) * au + iu], ao[(iv + 1) * au + iu + 1], fu - iu),
          fv - iv,
        );
        const k = (ry + j) * S + rx + i;
        const dark = mix(0.5, 1, a);
        for (let c = 0; c < 3; c++) color[3 * k + c] = out.c[c] * dark;
        height[k] = out.h ?? 0;
        texel[k] = Math.max((p.du / w + p.dv / h) / 2, 1e-6);
        owner[k] = id;
      }
  }
}

/** The same patch with half as many segments, reading the same picture. */
function coarser(p) {
  const least = p.exact ? 1 : 3;
  const q = { ...p, seg: p.seg.map((n) => Math.max(least, Math.round(n / 2))) };
  if (p.exact) q.seg[1] = Math.max(q.seg[1], Math.min(3, p.seg[1]));
  tessellate(q);
  return q;
}

/** Point and outward normal of a patch. */
function frame(p, u, v) {
  const e = 0.004;
  const at = p.fn(u, v);
  const u0 = Math.max(u - e, 0);
  const u1 = Math.min(u + e, 1);
  const a = sub(p.fn(u1, v), p.fn(u0, v));
  const b = sub(p.fn(u, v + e), p.fn(u, v - e));
  let n = cross(b, a);
  if (Math.hypot(...n) < 1e-14) {
    // At a pole: lean on the next ring in.
    const w = u < 0.5 ? 0.02 : 0.98;
    n = cross(sub(p.fn(w, v + e), p.fn(w, v - e)), sub(p.fn(w + e, v), p.fn(w - e, v)));
  }
  n = norm(n);
  return { p: at, n: p.sign < 0 ? [-n[0], -n[1], -n[2]] : n };
}

/** 1 where the patch's own normals point out of it, -1 where they have to be turned round. */
function facing(p) {
  const probe = [];
  for (let i = 0; i <= 8; i++)
    for (let j = 0; j < 8; j++) {
      const u = 0.06 + (0.88 * i) / 8;
      probe.push([u, j / 8, p.fn(u, j / 8)]);
    }
  // Against the local ring centre rather than the whole patch, so bent tubes come out right.
  let vote = 0;
  for (let i = 0; i <= 8; i++) {
    const ring = probe.slice(i * 8, i * 8 + 8);
    const c = [0, 1, 2].map((k) => ring.reduce((s, r) => s + r[2][k], 0) / 8);
    for (const [u, v, q] of ring) vote += Math.sign(dot(frame(p, u, v).n, p.out ?? sub(q, c)));
  }
  return (vote >= 0 ? 1 : -1) * (p.inside ? -1 : 1);
}

/** Two triangles per cell of the patch, wound to match its normals; those without area are left out. */
function triangles(p) {
  const [nu, nv] = p.seg;
  const index = [];
  const P = (k) => p.position.subarray(3 * k, 3 * k + 3);
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j;
      const b = a + nv + 1;
      for (const t of [
        [a, b, a + 1],
        [a + 1, b, b + 1],
      ]) {
        const g = cross(sub(P(t[1]), P(t[0])), sub(P(t[2]), P(t[0])));
        if (Math.hypot(...g) < 1e-13) continue;
        const m = [0, 1, 2].map((c) => t.reduce((s, k) => s + p.normal[3 * k + c], 0));
        if (dot(g, m) >= 0) index.push(...t);
        else index.push(t[0], t[2], t[1]);
      }
    }
  return index;
}

function tessellate(p) {
  const [nu, nv] = p.seg;
  p.sign = 1; // facing() measures with it
  p.sign = facing(p);
  const n = (nu + 1) * (nv + 1);
  p.position = new Float32Array(3 * n);
  p.normal = new Float32Array(3 * n);
  p.uvs = new Float32Array(2 * n);
  p.rigs = new Uint8Array(3 * n);
  for (let i = 0; i <= nu; i++)
    for (let j = 0; j <= nv; j++) {
      const k = i * (nv + 1) + j;
      const s = frame(p, i / nu, j / nv);
      p.position.set(s.p, 3 * k);
      p.normal.set(s.n, 3 * k);
      p.uvs[2 * k] = i / nu;
      // A mirrored twin runs around the other way but reads the same picture.
      p.uvs[2 * k + 1] = p.twin ? 1 - j / nv : j / nv;
      const rig = typeof p.rig === 'function' ? p.rig(s.p, i / nu, j / nv) : p.rig;
      rig?.forEach((x, c) => (p.rigs[3 * k + c] = Math.round(255 * clamp(x))));
    }
  p.index = triangles(p);
  // Real size along u and around v, for the atlas.
  const len = (f) => {
    let s = 0;
    for (let i = 0; i < 24; i++) {
      const a = f(i / 24);
      const b = f((i + 1) / 24);
      s += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    }
    return s;
  };
  p.du = Math.max(
    len((t) => p.fn(t, 0.1)),
    len((t) => p.fn(t, 0.6)),
    1e-6,
  );
  p.dv = Math.max(
    len((t) => p.fn(0.3, t)),
    len((t) => p.fn(0.55, t)),
    1e-6,
  );
}

/** Share of the sky a point sees past the model's own triangles (1 = open). */
function occluder(m) {
  const tris = [];
  for (const p of m.patches) {
    const P = (k) => [...p.position.subarray(3 * k, 3 * k + 3)];
    for (let i = 0; i < p.index.length; i += 3)
      tris.push([P(p.index[i]), P(p.index[i + 1]), P(p.index[i + 2])]);
  }
  let lo = [1e9, 1e9, 1e9];
  let hi = [-1e9, -1e9, -1e9];
  for (const t of tris)
    for (const q of t) {
      lo = lo.map((x, i) => Math.min(x, q[i]));
      hi = hi.map((x, i) => Math.max(x, q[i]));
    }
  const size = Math.hypot(...sub(hi, lo));
  const reach = 0.16 * size;
  const eps = 0.004 * size;
  // A uniform grid keeps the ray tests local.
  const cell = Math.max(size / 24, 1e-6);
  const grid = new Map();
  const key = (i, j, k) => (i + 64) * 65536 + (j + 64) * 256 + k + 64;
  tris.forEach((t, id) => {
    const a = [0, 1, 2].map((c) => Math.floor(Math.min(t[0][c], t[1][c], t[2][c]) / cell));
    const b = [0, 1, 2].map((c) => Math.floor(Math.max(t[0][c], t[1][c], t[2][c]) / cell));
    for (let i = a[0]; i <= b[0]; i++)
      for (let j = a[1]; j <= b[1]; j++)
        for (let k = a[2]; k <= b[2]; k++) {
          const q = key(i, j, k);
          if (!grid.has(q)) grid.set(q, []);
          grid.get(q).push(id);
        }
  });
  const hit = (o, d) => {
    const seen = new Set();
    for (let s = 0; s < reach; s += cell * 0.5) {
      const c = key(...[0, 1, 2].map((i) => Math.floor((o[i] + d[i] * s) / cell)));
      for (const id of grid.get(c) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        const [a, b, e] = tris[id];
        const e1 = sub(b, a);
        const e2 = sub(e, a);
        const h = cross(d, e2);
        const det = dot(e1, h);
        if (Math.abs(det) < 1e-14) continue;
        const q = sub(o, a);
        const u = dot(q, h) / det;
        if (u < 0 || u > 1) continue;
        const r = cross(q, e1);
        const v = dot(d, r) / det;
        if (v < 0 || u + v > 1) continue;
        const t = dot(e2, r) / det;
        if (t > eps * 0.2 && t < reach) return true;
      }
    }
    return false;
  };
  const RAYS = 20;
  return (p, n) => {
    const t = norm(Math.abs(n[1]) > 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
    const b = cross(n, t);
    const o = [0, 1, 2].map((i) => p[i] + n[i] * eps);
    let open = 0;
    for (let i = 0; i < RAYS; i++) {
      const z = Math.sqrt((i + 0.5) / RAYS);
      const r = Math.sqrt(1 - z * z);
      const a = i * 2.399963;
      const d = [0, 1, 2].map((c) => r * (Math.cos(a) * t[c] + Math.sin(a) * b[c]) + z * n[c]);
      if (!hit(o, d)) open++;
    }
    return open / RAYS;
  };
}

/** Tangent-space normal map (green up) from the relief, per texel's real size. */
function normals(height, texel, owner, S) {
  const out = Buffer.alloc(S * S * 3);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const k = y * S + x;
      const at = (dx, dy) => {
        const q = clamp(y + dy, 0, S - 1) * S + clamp(x + dx, 0, S - 1);
        return owner[q] === owner[k] ? height[q] : height[k];
      };
      const sx = (at(1, 0) - at(-1, 0)) / (2 * texel[k]);
      const sy = (at(0, 1) - at(0, -1)) / (2 * texel[k]);
      const n = norm([clamp(-sx, -1.2, 1.2), clamp(sy, -1.2, 1.2), 1]);
      for (let c = 0; c < 3; c++) out[3 * k + c] = Math.round((n[c] * 0.5 + 0.5) * 255);
    }
  return out;
}

function join(patches, S) {
  let nv = 0;
  let ni = 0;
  for (const p of patches) {
    nv += p.position.length / 3;
    ni += p.index.length;
  }
  const g = {
    position: new Float32Array(3 * nv),
    normal: new Float32Array(3 * nv),
    uv: new Float32Array(2 * nv),
    rig: patches.some((p) => p.rig) ? new Uint8Array(3 * nv) : null,
    index: new Uint32Array(ni),
  };
  let v = 0;
  let i = 0;
  for (const p of patches) {
    g.position.set(p.position, 3 * v);
    g.normal.set(p.normal, 3 * v);
    g.rig?.set(p.rigs, 3 * v);
    const n = p.position.length / 3;
    for (let k = 0; k < n; k++) {
      g.uv[2 * (v + k)] = (p.rect.x + p.uvs[2 * k] * p.rect.w) / S;
      g.uv[2 * (v + k) + 1] = (p.rect.y + p.uvs[2 * k + 1] * p.rect.h) / S;
    }
    for (const t of p.index) g.index[i++] = v + t;
    v += n;
  }
  return g;
}
