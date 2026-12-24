// What stands on and passes by the islands: palms and bushes, and the ships on the horizon.
//
// Palms are 7.5 high with their crown at (2.25, 7.5): the app's wind shader sways them about that.
// Ships have their bow along +x, their middle at x = 0 and the still water at y = 0.
import {
  ball,
  band,
  cells,
  clamp,
  curve,
  fbm,
  hex,
  mix,
  mix3,
  noise,
  norm,
  slab,
  smooth,
  TAU,
  tube,
} from './sculpt.mjs';

const white = [1, 1, 1];
const grey = (k) => [k, k, k];
const frac = (x) => x - Math.floor(x);

const H = 7.5;
const LEAN = 0.3;

/** A leaf seen from both sides: midline `at(t)`, half width `w(t)`, edges dropped by `fold`. */
const leaf = (at, w, side, fold) => (u, v) => {
  const c = at(u);
  const s = v * 2 - 1;
  const k = w(u) * s;
  return [c[0] + side[0] * k, c[1] + side[1] * k - fold * Math.abs(k), c[2] + side[2] * k];
};

function palm(pack, name, { fronds, length, wide, droop, trunk, dead, nuts, feather }) {
  const m = pack.model(name);
  const stem = (t) => [LEAN * H * t * t, -0.15 + (H + 0.15) * t, 0];
  m.patch(
    tube(
      [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => [t, stem(t)]),
      [
        [0, trunk * 1.75],
        [0.05, trunk * 1.3],
        [0.15, trunk],
        [0.9, trunk * 0.62],
        [1, trunk * 0.8],
      ],
    ),
    [14, 8],
    ({ p, u, v }) => {
      const ring = frac(u * 34 + 0.12 * Math.sin(v * TAU));
      const scar = band(ring, 0, 0.12, 0.12) + band(ring, 1, 0.12, 0.12);
      const f = fbm(p[0] * 5, p[1] * 7, p[2] * 5);
      const c = mix3(hex('#8f7a5e'), hex('#c4b190'), f);
      return { c: mix3(c, hex('#4d3d2b'), 0.75 * clamp(scar)), h: 0.05 * (1 - scar) };
    },
    { exact: true, tex: 1.1 },
  );
  const crown = [LEAN * H, H, 0];
  const frond = (i, brown) => {
    const a = i * 2.39996 + 0.3;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const lift = brown ? -0.2 : 1.55 - 1.6 * (i / fronds);
    const l = length * (brown ? 0.62 : 0.86 + 0.16 * noise(i * 3.1, 2));
    const at = (u) => [
      crown[0] + c * l * u * (brown ? 0.5 : 1 - 0.14 * u),
      crown[1] - 0.05 + lift * u * (1 - 0.3 * u) - (brown ? 2.6 : droop) * u * u,
      crown[2] + s * l * u * (brown ? 0.5 : 1 - 0.14 * u),
    ];
    // Leaflets: the edge runs in and out, at every other row of points.
    const edge = (u) => {
      const tooth = 0.5 + 0.5 * Math.cos(u * TAU * 9);
      return (
        wide *
          Math.pow(Math.sin(Math.PI * clamp(0.05 + 0.95 * Math.pow(u, 0.8))), 0.55) *
          mix(0.4, 1, tooth) +
        0.02
      );
    };
    const paint = ({ u, v }) => {
      const s2 = Math.abs(v * 2 - 1);
      const line = Math.pow(Math.abs(Math.sin((u * 27 - s2 * 1.6) * Math.PI)), 0.7);
      const green = mix3(hex('#2f6b26'), hex('#86b544'), clamp(0.25 + 0.55 * u + 0.25 * s2));
      let c = brown
        ? mix3(hex('#7a5a34'), hex('#c09a5e'), 0.3 + 0.7 * u)
        : mix3(green, hex('#c9b75a'), 0.5 * smooth(0.86, 1, u));
      c = c.map((k) => k * mix(0.5, 1.05, line));
      return {
        c: mix3(c, brown ? hex('#a78350') : hex('#cfd98a'), band(s2, 0, 0.035, 0.03)),
        h: 0.03 * line,
      };
    };
    m.patch(leaf(at, edge, [-s, 0, c], 0.42), [18, 2], paint, {
      exact: true,
      tex: 0.8,
      share: `${name}-${brown ? 'dead' : i % 3}`,
      out: [0, 1, 0],
    });
  };
  if (feather) {
    for (let i = 0; i < fronds; i++) frond(i, false);
    for (let i = 0; i < dead; i++) frond(i + 40, true);
  } else {
    // Fan palm: round pleated leaves on stalks.
    for (let i = 0; i < fronds; i++) {
      const a = i * 2.39996;
      const e = 1.25 - 1.75 * (i / fronds);
      const dir = [Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)];
      const stalk = 1.15;
      const hub = crown.map((k, j) => k + dir[j] * stalk);
      m.patch(
        tube(
          [
            [0, crown],
            [1, hub],
          ],
          [
            [0, 0.05],
            [1, 0.03],
          ],
        ),
        [1, 3],
        () => ({ c: hex('#7f8a45') }),
        { exact: true, tex: 0.3, share: 'fan-stalk', near: true },
      );
      const side = [-Math.sin(a), 0, Math.cos(a)];
      const upv = norm([dir[1] * -Math.cos(a), Math.cos(e), dir[1] * -Math.sin(a)]);
      m.patch(
        (u, v) => {
          const w = (v - 0.5) * 4.6;
          const pleat = Math.cos(v * TAU * 8);
          const r = u * length * mix(0.72, 1, 0.5 + 0.5 * pleat) * (1 - 0.1 * Math.abs(w));
          const fall = 0.32 * r * r * 0.35;
          return hub.map(
            (k, j) =>
              k +
              r * (Math.cos(w) * dir[j] + Math.sin(w) * side[j]) +
              0.05 * u * pleat * upv[j] -
              (j === 1 ? fall : 0),
          );
        },
        [3, 16],
        ({ u, v }) => {
          const line = 0.5 + 0.5 * Math.cos(v * TAU * 8);
          const c = mix3(hex('#3f7a35'), hex('#a3c257'), clamp(0.15 + 0.7 * u));
          return {
            c: mix3(c, hex('#c8b060'), 0.7 * smooth(0.88, 1, u)).map(
              (k) => k * mix(0.62, 1.05, line),
            ),
            h: 0.03 * line,
          };
        },
        { exact: true, tex: 0.8, share: `fan-leaf-${i % 2}`, out: upv },
      );
    }
    for (let i = 0; i < dead; i++) frond(i + 40, true);
  }
  for (let i = 0; i < nuts; i++) {
    const a = i * 2.4;
    m.patch(
      ball(
        crown[0] + 0.26 * Math.cos(a),
        crown[1] - 0.32 - 0.05 * (i % 2),
        0.26 * Math.sin(a),
        0.15,
        0.18,
        0.15,
      ),
      [4, 6],
      ({ p }) => ({ c: mix3(hex('#5d7a2c'), hex('#8a6a34'), noise(p[0] * 9, p[1] * 9, p[2] * 9)) }),
      { exact: true, tex: 0.5, share: 'nut', near: i > 2 },
    );
  }
}

function bushes(pack) {
  /** A leafy mound about 1 in radius: a textured core with leaves standing out of it. */
  const mound = (name, { dark, light, flower, leafLong }) => {
    const m = pack.model(name);
    const body = (u, v) => {
      const a = u * Math.PI * 0.56;
      const d = [Math.sin(a) * Math.cos(v * TAU), Math.cos(a), Math.sin(a) * Math.sin(v * TAU)];
      const k = 0.78 + 0.34 * noise(d[0] * 2.3 + 5, d[1] * 2.3, d[2] * 2.3);
      return [d[0] * k, d[1] * k * 0.85 - 0.05, d[2] * k];
    };
    m.patch(
      body,
      [9, 16],
      ({ p }) => {
        const d = cells(p[0] * 7, p[1] * 7, p[2] * 7);
        const vein = smooth(0.05, 0.3, d.d2 - d.d1);
        const c = mix3(dark, light, clamp(0.15 + 0.75 * d.id) * vein);
        const bloom = flower && cells(p[0] * 2.6, p[1] * 2.6, p[2] * 2.6);
        return {
          c: mix3(c, flower ?? c, bloom && bloom.d1 < 0.16 ? 0.9 : 0).map(
            (k) => k * (0.7 + 0.35 * clamp(p[1] + 0.3)),
          ),
          h: 0.05 * vein,
        };
      },
      { exact: true, tex: 1.3 },
    );
    for (let i = 0; i < 40; i++) {
      const v = frac(i * 0.618);
      const u = 0.12 + 0.8 * frac(i * 0.7549);
      const at = body(u, v);
      const d = norm([at[0], at[1] + 0.35, at[2]]);
      const side = norm([-d[2], 0.2 * (i % 2 ? 1 : -1), d[0]]);
      const l = leafLong * (0.8 + 0.4 * noise(i * 2.2, 7));
      m.patch(
        leaf(
          (t) => [
            at[0] + d[0] * l * t - d[0] * 0.06,
            at[1] + d[1] * l * t - 0.28 * l * t * t,
            at[2] + d[2] * l * t - d[2] * 0.06,
          ],
          (t) => 0.1 * Math.sin(Math.PI * clamp(0.12 + 0.86 * t)) + 0.004,
          side,
          0.3,
        ),
        [3, 2],
        ({ u: t, v: w }) => {
          const s = Math.abs(w * 2 - 1);
          return {
            c: mix3(mix3(dark, light, 0.3 + 0.7 * t), white, 0.25 * band(s, 0, 0.06, 0.08)).map(
              (k) => k * (0.85 + 0.2 * Math.cos((t * 7 - s) * TAU)),
            ),
          };
        },
        {
          exact: true,
          tex: 0.5,
          share: `${name}-leaf-${i % 2}`,
          near: i % 2 === 1,
          out: [0, 1, 0],
        },
      );
      if (flower && i % 4 === 0) {
        const c = at.map((k, j) => k + d[j] * 0.13);
        m.patch(
          (t, w) => {
            const a = w * TAU;
            const r = 0.15 * t * (0.72 + 0.28 * Math.cos(a * 5));
            const s2 = [
              d[1] * side[2] - d[2] * side[1],
              d[2] * side[0] - d[0] * side[2],
              d[0] * side[1] - d[1] * side[0],
            ];
            return c.map(
              (k, j) => k + r * (Math.cos(a) * side[j] + Math.sin(a) * s2[j]) + 0.05 * t * t * d[j],
            );
          },
          [2, 10],
          ({ u: t }) => ({
            c: mix3(
              mix3(hex('#fff3a8'), flower, smooth(0.15, 0.4, t)),
              white,
              0.35 * smooth(0.6, 1, t),
            ),
          }),
          { exact: true, tex: 0.6, share: `${name}-flower`, out: d },
        );
      }
    }
  };
  mound('bush-green', { dark: hex('#2c5a26'), light: hex('#79ab46'), leafLong: 0.34 });
  mound('bush-hibiscus', {
    dark: hex('#24512c'),
    light: hex('#5f9a4a'),
    flower: hex('#e8467c'),
    leafLong: 0.28,
  });
  mound('bush-allamanda', {
    dark: hex('#3a6428'),
    light: hex('#93b552'),
    flower: hex('#f6c21f'),
    leafLong: 0.3,
  });
  {
    // Agave: a rosette of stiff blue-green swords.
    const m = pack.model('bush-agave');
    for (let i = 0; i < 24; i++) {
      const a = i * 2.39996;
      const e = 0.25 + 1.15 * (1 - i / 24);
      const d = [Math.cos(a) * Math.sin(e), Math.cos(e), Math.sin(a) * Math.sin(e)];
      const l = 1.05 - 0.2 * (i / 24);
      m.patch(
        leaf(
          (t) => [d[0] * l * t, d[1] * l * t + 0.12 * t * t, d[2] * l * t],
          (t) => 0.11 * Math.pow(1 - t, 0.6) * (0.7 + 0.8 * t * (1 - t) * 2) + 0.003,
          [-Math.sin(a), 0, Math.cos(a)],
          -0.5,
        ),
        [5, 2],
        ({ u, v }) => ({
          c: mix3(
            mix3(hex('#4d7a6c'), hex('#a9c4a2'), u),
            hex('#e8dfa0'),
            smooth(0.7, 0.95, Math.abs(v * 2 - 1)),
          ).map((k) => k * (0.7 + 0.4 * u)),
        }),
        { exact: true, tex: 0.6, share: `agave-${i % 2}`, near: i % 3 === 2, out: [0, 1, 0] },
      );
    }
  }
}

/** Salt, rust and plating on painted steel; `k` sets the size of the plates [1/m]. */
const steel =
  (paint, k, wear = 0.5) =>
  (o) => {
    const { p, n } = o;
    const base = paint(o);
    let c = base.c ?? base;
    const seam = Math.max(
      band(frac(p[0] * k), 0, 0.012, 0.012),
      band(frac(p[1] * k * 2.2), 0, 0.02, 0.02) * (Math.abs(n[1]) < 0.6 ? 1 : 0),
    );
    const streak =
      smooth(0.6, 0.78, fbm((p[0] + p[2] * 0.4) * k * 5, p[1] * k * 0.7, 2.7, 4)) * wear;
    const f = fbm(p[0] * k * 2, p[1] * k * 2, p[2] * k * 2, 4);
    c = mix3(c, hex('#7d4a2c'), 0.55 * streak * (Math.abs(n[1]) < 0.6 ? 1 : 0.5));
    return {
      c: c.map((q) => q * (0.86 + 0.24 * f) * (1 - 0.22 * seam)),
      h: (base.h ?? 0) - 0.02 * seam,
    };
  };

/** A row of windows or ports: 1 on the glass. `pitch` apart [m], `y` centre, `w`, `h` half sizes. */
const windows = (t, y, { at, pitch, w, h }) =>
  band(y, at, h, 0.06 * h) * band(frac(t / pitch), 0.5, w / pitch, 0.02);

/**
 * A ship's hull: `L` long, `B` wide at the deck, `draft` deep; `deck(x)` the height of the rail.
 * `full` = [entrance, run]: how much of the length the bow and stern take to fill out.
 */
function shipHull(
  m,
  {
    L,
    B,
    draft,
    deck,
    full,
    flare = 0.55,
    rake = 0.05,
    transom = 0.8,
    paint,
    tex = 1.6,
    well = 1,
    floor,
  },
) {
  const half = curve([
    [-L / 2, transom],
    [-L / 2 + full[1] * L * 0.5, 0.95],
    [-L / 2 + full[1] * L, 1],
    [L / 2 - full[0] * L, 1],
    [L / 2 - full[0] * L * 0.45, 0.72],
    [L / 2 - full[0] * L * 0.15, 0.32],
    [L / 2, 0.015],
  ]);
  const low = curve([
    [-L / 2, transom * 0.35],
    [-L / 2 + full[1] * L * 0.5, 0.72],
    [-L / 2 + full[1] * L, 0.94],
    [L / 2 - full[0] * L, 0.94],
    [L / 2 - full[0] * L * 0.45, 0.5],
    [L / 2 - full[0] * L * 0.15, 0.14],
    [L / 2, 0.01],
  ]);
  const section = (u, v) => {
    // Points crowd towards the ends, where the shape turns.
    const x0 = mix(L / 2, -L / 2, mix(u, 0.5 - 0.5 * Math.cos(Math.PI * u), 0.5));
    const s = 1 - 2 * v;
    const a = Math.abs(s);
    const t = clamp((a - 0.25) / 0.75);
    const rail = deck(x0);
    const rise = smooth(-L / 2 + full[1] * L * 0.6, -L / 2, x0) * draft * 0.75;
    const y = a < 0.25 ? -draft + rise : mix(-draft + rise, rail, t);
    const w =
      (B / 2) * (a < 0.25 ? low(x0) * (a / 0.25) : mix(low(x0), half(x0), Math.pow(t, flare)));
    const lean = smooth(L / 2 - full[0] * L, L / 2, x0) * rake * L;
    return [x0 - lean * (1 - (y + draft) / (rail + draft)), y, Math.sign(s) * w];
  };
  m.patch(section, [28, 8], paint, { exact: true, tex });
  m.patch(
    (u, v) => {
      const e = section(1, v);
      return [e[0], mix(deck(-L / 2) * 0.4, e[1], u), e[2] * u];
    },
    [1, 8],
    paint,
    { exact: true, tex: tex * 0.5, out: [-1, 0, 0] },
  );
  m.patch(
    (u, v) => {
      const x = mix(L / 2 - 0.005 * L, -L / 2, u);
      return [x, deck(x) - well, (v * 2 - 1) * (B / 2) * half(x) * 0.985];
    },
    [16, 2],
    floor,
    { exact: true, tex: tex * 0.7, out: [0, 1, 0] },
  );
  // The inside of the bulwark.
  m.pair(
    (u, v) => {
      const x = mix(L / 2 - 0.005 * L, -L / 2, u);
      return [x, deck(x) - well * v, (B / 2) * half(x) * 0.985];
    },
    [16, 1],
    ({ p }) => ({ c: grey(0.62 + 0.1 * noise(p[0], 1)) }),
    { exact: true, tex: 0.3, out: [0, 0, -1], near: true },
  );
}

const box = (m, b, paint, tex = 1, o = {}) => {
  for (const [f, out] of slab(...b)) m.patch(f, [1, 1], paint, { exact: true, tex, out, ...o });
};
const pole = (m, a, b, r, c, o = {}) =>
  m.patch(
    tube(
      [
        [0, a],
        [1, b],
      ],
      [
        [0, r],
        [1, r * 0.6],
      ],
    ),
    [1, 5],
    () => ({ c }),
    { exact: true, tex: 0.3, share: `pole-${c.join()}`, ...o },
  );
const funnel = (m, x, y0, y1, rx, rz, paint, z = 0) => {
  m.patch(
    (u, v) => [
      x + rx * Math.cos(v * TAU) - 0.12 * (y1 - y0) * u,
      mix(y0, y1, u),
      z + rz * Math.sin(v * TAU),
    ],
    [2, 10],
    paint,
    { exact: true, tex: 1 },
  );
  m.patch(
    (u, v) => [
      x + rx * u * Math.cos(v * TAU) - 0.12 * (y1 - y0),
      y1 - 0.02,
      z + rz * u * Math.sin(v * TAU),
    ],
    [1, 10],
    () => ({ c: grey(0.05) }),
    { exact: true, tex: 0.3, out: [0, 1, 0] },
  );
};
const glass = hex('#1b2e3c');

/** Painted topsides over a red bottom, with a boot-top and an optional stripe. */
const topsides = (
  colour,
  { bottom = hex('#8a2f26'), stripe, ports, boot = 0.5, k = 0.08, wear = 0.5 },
) =>
  steel(
    ({ p }) => {
      let c = p[1] < 0 ? bottom : colour;
      c = mix3(c, hex('#e6e3da'), band(p[1], boot * 0.5, boot * 0.18, boot * 0.1) * 0.9);
      if (stripe) c = mix3(c, stripe.c, stripe.on(p));
      if (ports)
        c = mix3(
          c,
          glass,
          Math.max(...ports.map((q) => windows(p[0], p[1], q))) * (Math.abs(p[2]) > 1 ? 1 : 0),
        );
      return { c };
    },
    k,
    wear,
  );

function ships(pack) {
  const trawler = (name, { hull, stripe, house, deckBox }) => {
    const m = pack.model(name);
    const deck = curve([
      [-12.5, 2.3],
      [-6, 1.75],
      [2, 1.9],
      [8, 3.0],
      [12.5, 4.3],
    ]);
    shipHull(m, {
      L: 25,
      B: 7.2,
      draft: 2.6,
      deck,
      full: [0.42, 0.28],
      rake: 0.09,
      transom: 0.72,
      well: 0.8,
      paint: topsides(hull, {
        stripe: { c: stripe, on: (p) => band(p[1], deck(p[0]) - 0.35, 0.16, 0.04) },
        k: 0.35,
        wear: 0.9,
        boot: 0.35,
      }),
      floor: steel(
        ({ p }) => ({
          c: mix3(hex('#7a6a52'), hex('#4f4436'), band(frac(p[2] * 3), 0, 0.08, 0.06)),
        }),
        0.3,
      ),
    });
    const wall = (lo) =>
      steel(
        ({ p, n }) => {
          const t = Math.abs(n[2]) > 0.5 ? p[0] : p[2];
          const pane =
            Math.abs(n[1]) > 0.5 ? 0 : windows(t, p[1], { at: lo, pitch: 1.05, w: 0.38, h: 0.36 });
          return { c: mix3(n[1] > 0.5 ? grey(0.55) : house, glass, pane) };
        },
        0.4,
        0.8,
      );
    box(m, [-1.2, 5.2, 1.2, 4.6, -2.3, 2.3], wall(3.7), 1.2);
    box(m, [0.6, 4.4, 4.6, 6.8, -1.7, 1.7], wall(5.9), 1.3);
    box(m, [0.3, 4.9, 6.8, 7.0, -2.0, 2.0], () => ({ c: grey(0.75) }), 0.6);
    funnel(
      m,
      -0.3,
      4.6,
      6.4,
      0.55,
      0.4,
      steel(({ u }) => ({ c: u > 0.8 ? grey(0.1) : stripe }), 0.4),
      1.2,
    );
    // Mast, gallows, trawl drum and net, fish boxes, a boat.
    pole(m, [2.4, 7, 0], [2.4, 10.4, 0], 0.12, hex('#c9c4b4'));
    pole(m, [2.4, 8.6, -1.1], [2.4, 8.6, 1.1], 0.05, hex('#c9c4b4'), { near: true });
    for (const z of [2.6, -2.6]) pole(m, [-9.6, 1, z], [-10.2, 5.6, z * 0.8], 0.17, hex('#d08a2a'));
    pole(m, [-10.2, 5.6, -2.2], [-10.2, 5.6, 2.2], 0.15, hex('#d08a2a'));
    pole(m, [-1, 5, 0], [-9.8, 6.4, 0], 0.09, hex('#d08a2a'));
    m.patch(
      tube(
        [
          [0, [-6.4, 2, -1.8]],
          [1, [-6.4, 2, 1.8]],
        ],
        [
          [0, 0.75],
          [1, 0.75],
        ],
      ),
      [1, 9],
      ({ u, v }) => ({
        c: mix3(
          hex('#1f5a48'),
          hex('#5fb08a'),
          Math.max(
            band(frac(u * 14 + v * 9), 0.5, 0.15, 0.12),
            band(frac(u * 14 - v * 9), 0.5, 0.15, 0.12),
          ),
        ),
      }),
      { exact: true, tex: 0.9 },
    );
    for (const [x, z] of [
      [-3.2, 1.6],
      [-3.2, -1.7],
      [-4.6, 1.9],
    ])
      box(
        m,
        [x - 0.6, x + 0.6, 1, 1.9, z - 0.55, z + 0.55],
        ({ p }) => ({
          c: deckBox.map((k) => k * (0.8 + 0.25 * band(frac(p[1] * 3), 0.5, 0.3, 0.1))),
        }),
        0.5,
      );
  };
  trawler('ship-trawler-blue', {
    hull: hex('#1f4f86'),
    stripe: hex('#f2f0e6'),
    house: hex('#eceae0'),
    deckBox: hex('#e0a030'),
  });
  trawler('ship-trawler-red', {
    hull: hex('#a8322a'),
    stripe: hex('#f0e2c0'),
    house: hex('#f1ead2'),
    deckBox: hex('#3f86b8'),
  });
  trawler('ship-trawler-green', {
    hull: hex('#1d5a44'),
    stripe: hex('#e9c23a'),
    house: hex('#e4e6df'),
    deckBox: hex('#c8503a'),
  });

  const accommodation = (
    m,
    b,
    { decks, colour = hex('#f0efe8'), pitch = 2.6, tex = 1.2, first = 1.7 },
  ) =>
    box(
      m,
      b,
      steel(
        ({ p, n }) => {
          if (n[1] > 0.5) return { c: hex('#8f9a92') };
          const t = Math.abs(n[2]) > 0.5 ? p[0] : p[2];
          const h = (b[3] - b[2]) / decks;
          const d = Math.floor((p[1] - b[2]) / h);
          const pane = windows(t, p[1] - b[2] - d * h, { at: first, pitch, w: 0.42, h: 0.42 });
          return {
            c: mix3(
              mix3(colour, glass, pane),
              grey(0.45),
              band(frac((p[1] - b[2]) / h), 0, 0.03, 0.02),
            ),
          };
        },
        0.12,
        0.35,
      ),
      tex,
    );
  const bridge = (m, b, colour = hex('#f0efe8')) =>
    box(
      m,
      b,
      steel(
        ({ p, n }) => ({
          c: mix3(
            n[1] > 0.5 ? hex('#8f9a92') : colour,
            glass,
            Math.abs(n[1]) > 0.5
              ? 0
              : windows(Math.abs(n[2]) > 0.5 ? p[0] : p[2], p[1], {
                  at: mix(b[2], b[3], 0.58),
                  pitch: 1.5,
                  w: 0.62,
                  h: (b[3] - b[2]) * 0.2,
                }),
          ),
        }),
        0.12,
        0.2,
      ),
      1,
    );

  {
    // Container feeder, stacked with boxes.
    const m = pack.model('ship-container');
    const deck = curve([
      [-59, 7.4],
      [-20, 6.8],
      [30, 6.8],
      [46, 9.6],
      [59, 11],
    ]);
    shipHull(m, {
      L: 118,
      B: 20,
      draft: 6.2,
      deck,
      full: [0.3, 0.2],
      rake: 0.06,
      transom: 0.85,
      well: 1.1,
      paint: topsides(hex('#1c3f66'), { boot: 1.1, k: 0.09 }),
      floor: steel(() => ({ c: hex('#7c3a2e') }), 0.09),
    });
    const colours = [
      '#b5452c',
      '#2a5f9e',
      '#d9a02c',
      '#3f7f58',
      '#c9ccc6',
      '#7a2f4a',
      '#e07a2a',
      '#56707e',
    ].map(hex);
    const stack = ({ p, n }) => {
      const side = Math.abs(n[2]) > 0.5;
      const end = Math.abs(n[0]) > 0.5;
      const ix = Math.floor(p[0] / 12.4 + 50);
      const iy = Math.floor((p[1] - 6.6) / 2.6 - (n[1] > 0.5 ? 0.1 : 0));
      const iz = Math.floor(p[2] / 2.5 + 20 - 0.02 * Math.sign(n[2]));
      const id = noise(ix * 7.3 + 0.5, iy * 5.1 + 0.5, iz * 3.7 + 0.5) * 2.2 - 0.6;
      const base =
        colours[Math.floor(frac(id * 5.17 + ix * 0.37 + iy * 0.21 + iz * 0.43) * colours.length)];
      const rib = 0.5 + 0.5 * Math.sin((side ? p[0] : end ? p[2] : p[0]) * TAU * 1.2);
      const gap = Math.max(
        side || n[1] > 0.5 ? band(frac(p[0] / 12.4), 0, 0.012, 0.01) : 0,
        n[1] > 0.5 ? 0 : band(frac((p[1] - 6.6) / 2.6), 0, 0.03, 0.03),
        !side ? band(frac(p[2] / 2.5), 0, 0.03, 0.03) : 0,
      );
      const logo = side
        ? band(frac((p[1] - 6.6) / 2.6), 0.55, 0.12, 0.03) *
          band(frac(p[0] / 12.4), 0.3, 0.13, 0.01) *
          (id > 0.6 ? 1 : 0)
        : 0;
      return {
        c: mix3(
          mix3(base, white, 0.75 * logo).map((k) => k * (0.84 + 0.16 * rib)),
          grey(0.06),
          gap,
        ),
      };
    };
    const bays = [
      [46, 2],
      [33.4, 4],
      [20.8, 5],
      [8.2, 5],
      [-4.4, 4],
      [-17, 5],
      [-29.6, 3],
    ];
    bays.forEach(([x, high], i) =>
      box(m, [x - 12, x, 5.6, 6.6 + 2.6 * high, -(i === 0 ? 5 : 10), i === 0 ? 5 : 10], stack, 1.3),
    );
    accommodation(m, [-44, -33, 6, 20, -9, 9], { decks: 5 });
    bridge(m, [-42.5, -34.5, 20, 23, -10, 10]);
    funnel(
      m,
      -48.5,
      6,
      21,
      3,
      2.4,
      steel(
        ({ u }) => ({
          c: u > 0.9 ? grey(0.08) : band(u, 0.68, 0.09, 0.01) ? hex('#d9a02c') : hex('#1c3f66'),
        }),
        0.1,
      ),
    );
    pole(m, [-38, 23, 0], [-38, 29, 0], 0.35, grey(0.85));
    pole(m, [52, 9, 0], [52, 19, 0], 0.35, grey(0.85));
  }
  {
    // Bulk carrier with deck cranes.
    const m = pack.model('ship-bulker');
    const deck = curve([
      [-59, 7.4],
      [-20, 6.6],
      [34, 6.6],
      [48, 9.2],
      [59, 10.4],
    ]);
    shipHull(m, {
      L: 118,
      B: 20,
      draft: 6.6,
      deck,
      full: [0.22, 0.18],
      rake: 0.03,
      transom: 0.85,
      well: 1,
      paint: topsides(hex('#23292b'), { boot: 1.1, k: 0.09, wear: 0.9 }),
      floor: steel(() => ({ c: hex('#4f7a58') }), 0.09, 0.8),
    });
    for (let i = 0; i < 5; i++) {
      const x = 40 - i * 16;
      box(
        m,
        [x - 11, x, 5.4, 8.2, -6, 6],
        steel(
          ({ p, n }) => ({
            c: hex('#c06a34').map(
              (k) => k * (n[1] > 0.5 ? 0.8 + 0.25 * band(frac(p[0] / 2.75), 0.5, 0.4, 0.05) : 0.85),
            ),
          }),
          0.1,
          0.8,
        ),
        1,
      );
      if (i < 4) {
        const c = hex('#e0c23a');
        const at = x - 13.5;
        box(
          m,
          [at - 1.5, at + 1.5, 6, 16, -1.5, 1.5],
          steel(
            ({ p, n }) => ({ c: mix3(c, glass, n[0] > 0.5 ? band(p[1], 14.4, 0.8, 0.1) : 0) }),
            0.15,
          ),
          0.7,
        );
        pole(m, [at, 15, 0], [at + (i % 2 ? -13 : 14), 19, 3], 0.55, c);
      }
    }
    accommodation(m, [-50, -40, 6, 20, -9, 9], { decks: 5 });
    bridge(m, [-49, -41.5, 20, 23, -10, 10]);
    funnel(
      m,
      -53,
      6,
      21,
      2.6,
      2.2,
      steel(
        ({ u }) => ({
          c: u > 0.9 ? grey(0.08) : band(u, 0.66, 0.12, 0.01) ? white : hex('#8a2f26'),
        }),
        0.1,
      ),
    );
    pole(m, [-45, 23, 0], [-45, 29, 0], 0.35, grey(0.85));
    pole(m, [53, 9, 0], [53, 17, 0], 0.35, hex('#e0c23a'));
  }
  const cutter = (name, { hull, house, stripe, gun }) => {
    const m = pack.model(name);
    const deck = curve([
      [-15, 1.9],
      [-4, 2.1],
      [6, 2.7],
      [15, 3.9],
    ]);
    shipHull(m, {
      L: 30,
      B: 6.4,
      draft: 1.7,
      deck,
      full: [0.5, 0.15],
      rake: 0.13,
      transom: 0.92,
      well: 0.35,
      paint: topsides(hull, {
        boot: 0.3,
        k: 0.3,
        wear: 0.2,
        bottom: hex('#5a2620'),
        stripe: stripe && {
          c: stripe,
          on: (p) => band(p[0] - 0.5 * p[1], 5.2, 0.9, 0.05) * (p[1] > 0 ? 1 : 0),
        },
      }),
      floor: steel(() => ({ c: hex('#59636a') }), 0.3, 0.2),
    });
    const wall = (at) =>
      steel(
        ({ p, n }) => ({
          c: mix3(
            n[1] > 0.5 ? hex('#6b757b') : house,
            glass,
            Math.abs(n[1]) > 0.5
              ? 0
              : windows(Math.abs(n[2]) > 0.5 ? p[0] : p[2], p[1], {
                  at,
                  pitch: 1.1,
                  w: 0.42,
                  h: 0.3,
                }),
          ),
        }),
        0.3,
        0.2,
      );
    box(m, [-6, 5.4, 1.8, 4.2, -2.2, 2.2], wall(3.4), 1.2);
    box(m, [-0.8, 4, 4.2, 6.1, -1.8, 1.8], wall(5.3), 1.2);
    pole(m, [0.4, 6.1, 0], [-0.3, 9.4, 0], 0.16, house);
    pole(m, [0, 7.8, -1.2], [0, 7.8, 1.2], 0.06, house);
    m.patch(ball(0.2, 8.3, 0, 0.5, 0.32, 0.5), [5, 7], () => ({ c: grey(0.92) }), {
      exact: true,
      tex: 0.4,
    });
    if (gun) {
      m.patch(
        ball(8.4, 3.2, 0, 1, 0.75, 0.8),
        [5, 8],
        steel(() => ({ c: house }), 0.4, 0.1),
        { exact: true, tex: 0.6 },
      );
      pole(m, [9, 3.45, 0], [11.4, 3.9, 0], 0.09, grey(0.25));
    }
    // The boat on its cradle aft.
    m.patch(
      ball(-10, 2.7, 0, 2.6, 0.5, 0.95),
      [7, 8],
      ({ p }) => ({ c: p[1] > 2.75 ? grey(0.2) : hex('#e0632a') }),
      { exact: true, tex: 0.7 },
    );
  };
  cutter('ship-patrol', { hull: hex('#79868f'), house: hex('#8a979f'), gun: true });
  cutter('ship-cutter', {
    hull: hex('#f2f3f1'),
    house: hex('#f4f5f3'),
    stripe: hex('#d8402c'),
    gun: false,
  });

  {
    // Cruise liner: tiers of balconies.
    const m = pack.model('ship-liner');
    const deck = curve([
      [-82, 10],
      [-30, 9.5],
      [40, 9.5],
      [66, 11.5],
      [82, 13],
    ]);
    shipHull(m, {
      L: 165,
      B: 24,
      draft: 6.4,
      deck,
      full: [0.32, 0.16],
      rake: 0.08,
      transom: 0.86,
      well: 0.9,
      paint: topsides(hex('#f4f5f4'), {
        boot: 1.2,
        k: 0.06,
        wear: 0.1,
        bottom: hex('#7a2626'),
        stripe: { c: hex('#1d3f73'), on: (p) => band(p[1], 1.9 + 0.012 * p[0], 0.45, 0.05) },
        ports: [
          { at: 4.4, pitch: 3, w: 0.5, h: 0.45 },
          { at: 7.2, pitch: 3, w: 0.8, h: 0.55 },
        ],
      }),
      floor: steel(() => ({ c: hex('#9a7a55') }), 0.06, 0.1),
    });
    const tier = (b, decks) =>
      box(
        m,
        b,
        ({ p, n }) => {
          if (n[1] > 0.5)
            return { c: mix3(hex('#a5835c'), hex('#8a6a48'), band(frac(p[2] * 1.2), 0, 0.1, 0.1)) };
          const h = (b[3] - b[2]) / decks;
          const y = frac((p[1] - b[2]) / h);
          const t = Math.abs(n[2]) > 0.5 ? p[0] : p[2];
          const bay = frac(t / 2.9);
          const open = band(y, 0.66, 0.26, 0.03) * band(bay, 0.5, 0.44, 0.02);
          const rail = band(y, 0.28, 0.13, 0.02) * band(bay, 0.5, 0.46, 0.02);
          const inside =
            noise(Math.floor(t / 2.9) * 3.3, Math.floor((p[1] - b[2]) / h) * 5.7) > 0.72
              ? hex('#8a7448')
              : glass;
          return {
            c: mix3(mix3(hex('#f3f4f2'), inside, open), hex('#8fb4c4'), 0.7 * rail).map(
              (k) => k * (0.94 + 0.08 * noise(t, p[1])),
            ),
            h: -0.2 * open,
          };
        },
        1.6,
      );
    tier([-66, 50, 8.6, 17.6, -11.2, 11.2], 3);
    tier([-60, 43, 17.6, 26.6, -10.4, 10.4], 3);
    bridge(m, [43, 48, 17.6, 20.6, -13, 13], hex('#f3f4f2'));
    box(
      m,
      [-50, 30, 26.6, 29.4, -8, 8],
      ({ p, n }) => ({
        c:
          n[1] > 0.5
            ? mix3(hex('#caa87a'), hex('#2fa9c4'), band(p[0], -2, 9, 0.3) * band(p[2], 0, 4.4, 0.2))
            : mix3(hex('#f3f4f2'), glass, band(p[1], 28.2, 0.75, 0.1)),
      }),
      1,
    );
    funnel(
      m,
      -36,
      29.4,
      38,
      5.5,
      3,
      steel(
        ({ u, p }) => ({
          c:
            u > 0.92
              ? grey(0.1)
              : mix3(hex('#1d3f73'), white, band(p[1] - 0.35 * p[0], 47, 1, 0.1)),
        }),
        0.08,
        0.05,
      ),
    );
    pole(m, [36, 29, 0], [34, 38, 0], 0.4, grey(0.95));
    for (let i = 0; i < 9; i++)
      for (const z of [11.9, -11.9])
        m.patch(
          ball(-46 + i * 10, 11.4, z, 3.6, 1.1, 1),
          [5, 6],
          ({ p }) => ({ c: p[1] > 11.6 ? hex('#e8702a') : grey(0.95) }),
          { exact: true, tex: 0.5, share: 'lifeboat', near: i % 2 === 1 },
        );
  }
  {
    // Crude oil tanker, part laden.
    const m = pack.model('ship-tanker');
    const deck = curve([
      [-120, 11.5],
      [80, 10.5],
      [104, 12.5],
      [120, 14],
    ]);
    shipHull(m, {
      L: 240,
      B: 44,
      draft: 12.5,
      deck,
      full: [0.16, 0.18],
      rake: 0.01,
      transom: 0.8,
      well: 1,
      paint: topsides(hex('#2a2d30'), { boot: 1.6, k: 0.05, wear: 0.8 }),
      floor: steel(
        ({ p }) => ({ c: mix3(hex('#8a3c30'), hex('#c8a040'), band(Math.abs(p[2]), 9, 0.4, 0.1)) }),
        0.05,
        0.8,
      ),
    });
    for (const z of [-3, -1, 1, 3]) pole(m, [104, 10.8, z], [-70, 11.2, z], 0.75, hex('#a9a69a'));
    for (let i = 0; i < 9; i++) {
      const x = 90 - i * 19;
      box(m, [x - 0.7, x + 0.7, 9.6, 11.8, -20, 20], () => ({ c: hex('#7a3228') }), 0.4, {
        near: i % 2 === 1,
      });
    }
    // Manifold and its cranes amidships.
    box(
      m,
      [8, 16, 9.6, 13.4, -17, 17],
      steel(
        ({ p }) => ({
          c: mix3(hex('#a9a69a'), grey(0.25), band(frac(p[2] / 2.4), 0.5, 0.18, 0.05)),
        }),
        0.1,
      ),
      0.9,
    );
    for (const z of [12, -12]) {
      pole(m, [18, 10, z], [18, 23, z], 1, hex('#e0c23a'));
      pole(m, [18, 22, z], [2, 26, z], 0.7, hex('#e0c23a'));
    }
    accommodation(m, [-102, -84, 10, 28, -17, 17], { decks: 6, pitch: 3 });
    bridge(m, [-100, -86, 28, 32, -22, 22]);
    funnel(
      m,
      -109,
      10,
      32,
      5,
      4,
      steel(
        ({ u }) => ({
          c: u > 0.92 ? grey(0.08) : band(u, 0.62, 0.12, 0.01) ? hex('#d8a22a') : hex('#1f4a6e'),
        }),
        0.06,
      ),
    );
    pole(m, [-93, 32, 0], [-93, 41, 0], 0.6, grey(0.9));
    pole(m, [112, 12, 0], [112, 24, 0], 0.6, grey(0.9));
  }
  {
    // Aircraft carrier: angled deck, island to starboard, jets parked on deck.
    const m = pack.model('ship-carrier');
    const steelGrey = hex('#77828a');
    const deck = curve([
      [-140, 14],
      [100, 14],
      [140, 15],
    ]);
    shipHull(m, {
      L: 270,
      B: 38,
      draft: 10,
      deck: (x) => Math.min(deck(x), 15),
      full: [0.26, 0.16],
      rake: 0.07,
      transom: 0.85,
      well: 0.2,
      paint: topsides(steelGrey, { boot: 1.6, k: 0.045, wear: 0.35, bottom: hex('#5a2a26') }),
      floor: () => ({ c: grey(0.2) }),
    });
    // Outline of the flight deck, port (+z is starboard: bow +x, z south).
    const port = curve([
      [-136, -17],
      [-120, -29],
      [30, -29],
      [62, -17],
      [138, -13],
    ]);
    const star = curve([
      [-136, 17],
      [-90, 26],
      [60, 26],
      [84, 17],
      [138, 13],
    ]);
    const at = (x, side) => (side < 0 ? port(x) : star(x));
    const mark = ({ p }) => {
      const [x, , z] = p;
      const f = 0.85 + 0.3 * fbm(x * 0.06, z * 0.06, 3);
      let c = hex('#3a4045').map((k) => k * f);
      // Skid marks along the landing area.
      const a = 0.16;
      const l = (x + 136) * Math.cos(a) - (z - 4) * Math.sin(a);
      const w = (x + 136) * Math.sin(a) + (z - 4) * Math.cos(a);
      c = c.map((k) => k * (1 - 0.35 * band(w, 0, 3, 4) * smooth(20, 50, l) * smooth(150, 90, l)));
      const line =
        Math.max(
          band(w, 0, 0.35, 0.1) * band(frac(l / 9), 0.5, 0.3, 0.03),
          band(Math.abs(w), 11, 0.4, 0.1),
        ) *
        smooth(2, 6, l) *
        smooth(212, 208, l);
      const bow = band(z, -6, 0.35, 0.1) + band(z, 7, 0.35, 0.1);
      const wires =
        band(frac(l / 12), 0.5, 0.012, 0.01) *
        smooth(38, 40, l) *
        smooth(88, 86, l) *
        (Math.abs(w) < 12 ? 1 : 0);
      c = mix3(c, hex('#e6e4d8'), clamp(line + (x > 45 ? bow : 0)) * 0.85);
      return {
        c: mix3(
          c,
          hex('#d8b23a'),
          0.8 * clamp(wires + band(Math.min(z - port(x), star(x) - z), 1.2, 0.3, 0.1)),
        ),
      };
    };
    m.patch(
      (u, v) => {
        const x = mix(138, -136, u);
        return [x, 17, mix(port(x), star(x), v)];
      },
      [20, 1],
      mark,
      { exact: true, tex: 2.4, out: [0, 1, 0] },
    );
    for (const side of [-1, 1])
      m.patch(
        (u, v) => {
          const x = mix(138, -136, u);
          return [x, 17 - 3.4 * v, at(x, side) * (1 - 0.14 * v)];
        },
        [20, 1],
        steel(() => ({ c: steelGrey }), 0.045),
        { exact: true, tex: 0.8, out: [0, 0, side] },
      );
    for (const x of [138, -136])
      m.patch(
        (u, v) => [x, 17 - 3.4 * u, mix(port(x), star(x), v)],
        [1, 1],
        () => ({ c: steelGrey }),
        { exact: true, tex: 0.4, out: [Math.sign(x), 0, 0] },
      );
    accommodation(m, [-8, 16, 17, 25, 17, 25], { decks: 3, colour: steelGrey, pitch: 2.4 });
    bridge(m, [-4, 14, 25, 29, 17.5, 25.5], steelGrey);
    pole(m, [2, 29, 21], [0, 46, 21], 0.9, hex('#6a757c'));
    pole(m, [1, 38, 16], [1, 38, 26], 0.35, hex('#6a757c'));
    box(m, [-5, -3.6, 29, 33, 18, 24.5], () => ({ c: hex('#5e696f') }), 0.5);
    // Parked jets: a body and a swept wing each.
    for (let i = 0; i < 11; i++) {
      const x = i < 7 ? -30 - i * 13 : 30 + (i - 7) * 13;
      const z = i < 7 ? 19 : 18 - (i - 7) * 1.5;
      const jet = hex('#aab4ba');
      m.patch(
        tube(
          [
            [0, [x + 5, 18.7, z - 5]],
            [0.5, [x, 18.8, z]],
            [1, [x - 5, 18.7, z + 5]],
          ],
          [
            [0, 0.15],
            [0.3, 0.85],
            [0.8, 0.9],
            [1, 0.5],
          ],
        ),
        [4, 6],
        ({ u }) => ({ c: u < 0.3 && u > 0.18 ? glass : jet }),
        { exact: true, tex: 0.5, share: 'jet' },
      );
      m.patch(
        (u, v) => {
          const s = v * 2 - 1;
          const q = u - 0.55 + Math.abs(s) * 0.35;
          return [x - q * 5 - s * 3.4, 18.9, z + q * 5 - s * 3.4];
        },
        [1, 2],
        () => ({ c: jet.map((k) => k * 0.92) }),
        { exact: true, tex: 0.5, share: 'jet-wing', out: [0, 1, 0], near: i % 2 === 1 },
      );
    }
  }
}

export function build(pack) {
  pack.far = true;
  palm(pack, 'palm-coconut', {
    fronds: 15,
    length: 3.9,
    wide: 0.62,
    droop: 2.5,
    trunk: 0.24,
    dead: 3,
    nuts: 6,
    feather: true,
  });
  palm(pack, 'palm-queen', {
    fronds: 20,
    length: 3.3,
    wide: 0.5,
    droop: 3.1,
    trunk: 0.3,
    dead: 5,
    nuts: 0,
    feather: true,
  });
  palm(pack, 'palm-fan', {
    fronds: 17,
    length: 1.45,
    wide: 0.5,
    droop: 2,
    trunk: 0.27,
    dead: 5,
    nuts: 0,
    feather: false,
  });
  bushes(pack);
  ships(pack);
}
