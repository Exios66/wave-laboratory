// Seabirds in gliding pose. The app flaps them: rig x is how much a point follows the shoulder
// and y how much it follows the wrist. The shoulder is at z = 0.07 and the wrist at z = 0.57.
import {
  ball,
  band,
  cells,
  clamp,
  curve,
  fbm,
  fin,
  finAt,
  hex,
  hull,
  mix,
  mix3,
  noise,
  smooth,
  TAU,
} from './sculpt.mjs';

const up = (v) => Math.cos(v * TAU);
const SHOULDER = 0.07;
const WRIST = 0.57;

/** Overlapping feather tips: a shade and a relief for a point on the plumage. */
function feathers(x, y, rows, across) {
  const row = x * rows;
  const i = Math.floor(row);
  const f = row - i;
  const j = y * across + (i % 2 ? 0.5 : 0);
  const d = Math.abs(j - Math.floor(j) - 0.5) * 2;
  // Each tip is a rounded scallop over the row behind it.
  const tip = smooth(0.12, 0, Math.abs(f - 0.75 * (1 - d * d)));
  return {
    shade: 1 - 0.13 * tip + 0.07 * (noise(i * 3.1, Math.floor(j) * 5.7) - 0.5),
    h: 0.0022 * (1 - tip),
  };
}

function bird(pack, name, k) {
  const { head, bill, tail, wing } = k;
  const g = k.girth ?? 1;
  const neck = k.neck ?? 0;
  const body = hull([
    [0.42 + neck, 0.022, 0.004, 0.004],
    [0.412 + neck, 0.022, 0.026, 0.024],
    [0.385 + neck, 0.026, 0.047, 0.041],
    [0.34 + neck, 0.026, 0.057, 0.05],
    [0.29 + neck * 0.7, 0.016, 0.054, 0.051],
    [0.235 + neck * 0.3, 0.004, 0.06, 0.06],
    [0.15, -0.006, 0.083 * g, 0.082 * g],
    [0.02, -0.01, 0.1 * g, 0.098 * g],
    [-0.13, -0.004, 0.088 * g, 0.085 * g],
    [-0.28, 0.008, 0.052, 0.054],
    [-0.4, 0.018, 0.02, 0.032],
    [-0.44, 0.02, 0.003, 0.006],
  ]);
  const eyeX = 0.362 + neck;
  const m = pack
    .model(name)
    .patch(
      body,
      [20, 12],
      ({ p, v }) => {
        const [x, y, z] = p;
        const t = up(v);
        const f = feathers(-x + 1, Math.atan2(z, y) / TAU + 0.5, 20, 16);
        const soft = 0.92 + 0.16 * fbm(x * 18, y * 24, z * 24, 4);
        let c = k.body(x - neck * smooth(0.2, 0.3, x), t, p).map((q) => q * f.shade * soft);
        const ring = band(Math.hypot(x - eyeX, y - 0.037), 0.0165, 0.002, 0.003);
        c = mix3(c, k.eyeRing ?? c, ring * 0.9);
        return { c, h: f.h };
      },
      { tex: 1.25 },
    )
    .pair(
      ball(eyeX, 0.037, 0.0395 * (k.eyeOut ?? 1), 0.0125, 0.0125, 0.009),
      [5, 8],
      ({ u, v }) => {
        const d = Math.hypot((u - 0.5) * 2, (v - 0.25) * 2);
        const glint = Math.hypot((u - 0.42) * 2, (v - 0.14) * 2) < 0.1;
        return {
          c: glint
            ? [1, 1, 1]
            : d < 0.27
              ? hex('#050505')
              : mix3(k.iris, hex('#101010'), smooth(0.4, 0.55, d)),
        };
      },
      { tex: 1.6 },
    )
    // Bill.
    .patch(
      hull([
        [0.4 + neck + bill.length, 0.012 - bill.hook, 0.002, 0.002],
        [0.392 + neck + bill.length, 0.014 - bill.hook * 0.6, bill.deep * 0.45, 0.006],
        [0.4 + neck + bill.length * 0.7, 0.016, bill.deep * (bill.bump ?? 0.72), 0.009],
        [0.4 + neck + bill.length * 0.3, 0.018, bill.deep * 0.86, 0.013],
        [0.395 + neck, 0.02, bill.deep, 0.019],
        [0.37 + neck, 0.02, bill.deep * 0.5, 0.008],
      ]),
      [9, 8],
      ({ p, v }) => {
        const a = clamp((p[0] - 0.4 - neck) / bill.length);
        const gape = band(p[1], 0.012 - bill.hook * a * a, 0.0012, 0.0016);
        return { c: mix3(bill.paint(a, up(v)), hex('#2a1c14'), gape * 0.6) };
      },
      { tex: 1.2 },
    );
  if (bill.pouch)
    m.patch(
      hull([
        [0.36 + neck + bill.length, 0.006, 0.002, 0.003],
        [0.4 + neck + bill.length * 0.55, -0.006, 0.02, 0.012],
        [0.41 + neck, -0.02, 0.036, 0.022],
        [0.33 + neck, -0.03, 0.02, 0.02],
        [0.28 + neck, -0.03, 0.002, 0.004],
      ]),
      [8, 8],
      ({ p }) => ({ c: bill.pouch.map((q) => q * (0.85 + 0.3 * noise(p[0] * 60, p[1] * 40))) }),
    );
  // Tail: a fan, or two long streamers when forked.
  const { length, spread, fork = 0, colour } = tail;
  m.pair(
    fin(
      [
        [0, [-0.3, 0.022, 0.0]],
        [0.5, [-0.33, 0.022, 0.028]],
        [1, [-0.37, 0.022, 0.045]],
      ],
      [
        [0, [-0.42 - length * (1 - fork), 0.022, 0]],
        [0.5, [-0.42 - length * (1 - fork * 0.45), 0.022, spread * 0.6]],
        [1, [-0.42 - length * (1 + fork * 0.4), 0.022, spread]],
      ],
      [
        [0, 0.007],
        [1, 0.003],
      ],
      [0, 1, 0],
    ),
    [6, 8],
    ({ u, v }) => {
      const { c, top } = finAt(v);
      const vane = Math.abs(((u * 5) % 1) - 0.5) * 2;
      return {
        c: colour(c, u, top).map((q) => q * (0.86 + 0.14 * smooth(0, 0.25, vane))),
        h: 0.001 * vane,
      };
    },
  );
  if (k.feet)
    m.pair(
      ball(-0.33, -0.022, 0.022, 0.055, 0.008, 0.01),
      [5, 6],
      ({ p }) => ({ c: k.feet.map((q) => q * (0.8 + 0.4 * noise(p[0] * 90, 3))) }),
      { tex: 0.6 },
    );

  // Wings: one smooth surface from inside the body to the tip, bending at the wrist.
  const tip = WRIST + wing.hand;
  const c0 = wing.chord;
  const lead = [
    [0, [0.17, 0.035, 0.03]],
    [0.12, [0.165, 0.045, 0.11]],
    [0.32, [0.185 + wing.crook, 0.05, 0.34]],
    [0.5, [0.19 + wing.crook, 0.05, WRIST - 0.02]],
    [0.62, [0.165 + wing.crook, 0.05, WRIST + wing.hand * 0.2]],
    [0.82, [0.03 + wing.crook - wing.sweep * 0.4, 0.05, WRIST + wing.hand * 0.62]],
    [1, [-0.05 - wing.sweep, 0.05, tip]],
  ];
  const trail = curve([
    [0, [0.17 - c0, 0.035, 0.03]],
    [0.12, [0.155 - c0, 0.04, 0.11]],
    [0.32, [0.17 - c0, 0.045, 0.32]],
    [0.5, [0.185 - c0 * 0.94, 0.048, WRIST - 0.05]],
    [0.62, [0.15 + wing.crook - c0 * 0.86 - wing.sweep * 0.1, 0.05, WRIST + wing.hand * 0.13]],
    [0.82, [0.0 + wing.crook - c0 * 0.52 - wing.sweep * 0.5, 0.05, WRIST + wing.hand * 0.52]],
    [1, [-0.062 - wing.sweep, 0.05, tip - 0.006]],
  ]);
  // Feather tips notch the trailing edge; the primaries open like fingers on broad wings.
  const notched = Array.from({ length: 45 }, (_, i) => {
    const t = i / 44;
    const p = trail(t);
    const n =
      i % 2 ? (0.006 + 0.03 * (wing.fingers ?? 0) * smooth(0.6, 0.85, t)) * smooth(1, 0.94, t) : 0;
    return [t, [p[0] + n, p[1], p[2]]];
  });
  m.pair(
    fin(
      lead,
      notched,
      [
        [0, 0.016],
        [0.3, 0.012],
        [0.6, 0.007],
        [1, 0.0015],
      ],
      [0, 1, 0],
      (u, c) => 0.03 * Math.sin(Math.PI * Math.pow(c, 0.7)) * (1 - 0.6 * u),
    ),
    [22, 8],
    ({ u, v }) => {
      const { c, top } = finAt(v);
      // Flight feathers behind c = 0.45: long vanes with a shaft; coverts are scalloped rows.
      const n = u * 26;
      const vane = n - Math.floor(n);
      const flight = smooth(0.4, 0.46, c + 0.22 * smooth(0.5, 0.9, u));
      const shaft = band(vane, 0.42, 0.02, 0.04);
      const lap = 0.8 + 0.2 * smooth(0, 0.22, vane);
      const f = feathers(c, u, 11, 34);
      const shade = mix(
        f.shade,
        lap * (1 - 0.12 * shaft) * (0.96 + 0.08 * noise(Math.floor(n) * 4.3, 2)),
        flight,
      );
      return {
        c: wing.paint(u, c, top).map((q) => q * shade),
        h: mix(f.h, 0.002 * smooth(0, 0.25, vane) + 0.001 * shaft, flight),
      };
    },
    {
      tex: 1.15,
      rig: (p) => [
        smooth(SHOULDER - 0.03, SHOULDER + 0.06, Math.abs(p[2])),
        smooth(WRIST - 0.09, WRIST + 0.09, Math.abs(p[2])),
        0,
      ],
    },
  );
}

const white = hex('#f4f5f3');
const black = hex('#17191c');
/** Primary tips: how far a point of the hand is towards the feather ends. */
const hand = (u, c) => smooth(0.56, 1, u) * 0.75 + 0.45 * c * smooth(0.5, 0.8, u);

export function build(pack) {
  // Herring gull: silver-grey mantle, black tips with white mirrors, yellow bill, red spot.
  bird(pack, 'gull-herring', {
    girth: 1.08,
    iris: hex('#e8d678'),
    eyeRing: hex('#d8a23a'),
    feet: hex('#d79a94'),
    body: (x, t) =>
      mix3(
        white,
        hex('#a9b3bb'),
        smooth(0.35, 0.7, t) * smooth(0.22, 0.14, x) * smooth(-0.32, -0.22, x),
      ),
    bill: {
      length: 0.1,
      deep: 0.0165,
      hook: 0.006,
      bump: 0.9,
      paint: (a, t) =>
        mix3(hex('#eec23c'), hex('#c8301c'), band(a, 0.68, 0.06, 0.05) * smooth(0.1, -0.3, t)),
    },
    tail: { length: 0.17, spread: 0.115, colour: () => white },
    wing: {
      chord: 0.29,
      hand: 0.66,
      crook: 0.01,
      sweep: 0.22,
      paint: (u, c, top) => {
        const mantle = top ? hex('#a6b1ba') : hex('#e6e9ea');
        let q = mix3(mantle, white, smooth(0.9, 0.95, c) * smooth(0.75, 0.6, u));
        const h = hand(u, c);
        q = mix3(q, black, smooth(0.62, 0.72, h));
        const mirror = 1 - smooth(0.03, 0.05, Math.hypot(u - 0.92, (c - 0.45) * 0.16));
        return mix3(q, white, Math.max(mirror, smooth(0.975, 0.99, u)));
      },
    },
  });
  // Black-headed gull: chocolate hood, red bill, white flash along the front of the hand.
  bird(pack, 'gull-black-headed', {
    girth: 0.94,
    iris: hex('#2a1a12'),
    eyeRing: hex('#efeae2'),
    feet: hex('#a83224'),
    body: (x, t) => {
      const mantle = mix3(
        white,
        hex('#b4bfc7'),
        smooth(0.3, 0.65, t) * smooth(0.2, 0.12, x) * smooth(-0.3, -0.2, x),
      );
      return mix3(mantle, hex('#3b241b'), smooth(0.285, 0.305, x + 0.03 * (t < 0 ? -t : 0)));
    },
    bill: {
      length: 0.08,
      deep: 0.011,
      hook: 0.003,
      paint: (a) => mix3(hex('#a02a20'), hex('#5c1712'), a),
    },
    tail: { length: 0.16, spread: 0.11, colour: () => white },
    wing: {
      chord: 0.27,
      hand: 0.66,
      crook: 0.012,
      sweep: 0.25,
      paint: (u, c, top) => {
        const mantle = top
          ? hex('#b3bec6')
          : mix3(hex('#dfe3e5'), hex('#6d7479'), smooth(0.6, 0.72, u) * smooth(0.4, 0.6, c));
        let q = mix3(mantle, white, smooth(0.56, 0.66, u) * smooth(0.55, 0.4, c));
        return mix3(
          q,
          black,
          Math.max(smooth(0.82, 0.92, c) * smooth(0.56, 0.68, u), smooth(0.94, 0.97, u)),
        );
      },
    },
  });
  // Great skua: mottled brown with a white flash at the base of the primaries.
  bird(pack, 'gull-skua', {
    girth: 1.25,
    iris: hex('#33231a'),
    feet: hex('#22201e'),
    body: (x, t, p) => {
      const n = fbm(p[0] * 26, p[1] * 26, p[2] * 26, 3);
      return mix3(
        mix3(hex('#4c3626'), hex('#87684a'), smooth(0.42, 0.68, n)),
        hex('#33251b'),
        smooth(0.36, 0.4, x) * 0.6,
      );
    },
    bill: { length: 0.085, deep: 0.017, hook: 0.01, bump: 0.95, paint: () => hex('#26221f') },
    tail: { length: 0.15, spread: 0.1, colour: () => hex('#3a2a1f') },
    wing: {
      chord: 0.31,
      hand: 0.6,
      crook: 0.012,
      sweep: 0.2,
      paint: (u, c, top) => {
        const n = fbm(u * 40, c * 12, top ? 1 : 5, 3);
        const q = mix3(
          hex(top ? '#4a3425' : '#5a4433'),
          hex('#8a6b4d'),
          smooth(0.5, 0.75, n) * smooth(0.6, 0.4, c),
        );
        const dark = mix3(
          q,
          hex('#241a14'),
          smooth(0.45, 0.6, c) * 0.7 + 0.5 * smooth(0.7, 0.9, u),
        );
        return mix3(
          dark,
          white,
          band(u, 0.68, 0.035, 0.03) * smooth(0.3, 0.45, c) * smooth(0.98, 0.85, c),
        );
      },
    },
  });
  // Arctic tern: black cap, blood-red bill, long tail streamers, pale translucent wings.
  bird(pack, 'tern-arctic', {
    girth: 0.82,
    iris: hex('#1c1410'),
    feet: hex('#b22a20'),
    body: (x, t) => {
      const c = mix3(hex('#e9edef'), hex('#b9c4cc'), smooth(0.2, 0.6, t) * smooth(0.24, 0.15, x));
      return mix3(c, black, smooth(0.16, 0.26, t) * smooth(0.235, 0.255, x));
    },
    bill: {
      length: 0.1,
      deep: 0.0105,
      hook: 0,
      bump: 0.55,
      paint: (a) => mix3(hex('#c4281c'), hex('#8c160e'), a),
    },
    tail: {
      length: 0.27,
      spread: 0.1,
      fork: 0.85,
      colour: (c, u) => mix3(white, hex('#9aa5ad'), smooth(0.8, 0.95, u)),
    },
    wing: {
      chord: 0.215,
      hand: 0.72,
      crook: 0.02,
      sweep: 0.32,
      paint: (u, c, top) => {
        const q = top ? hex('#bcc7cf') : hex('#eef1f2');
        return mix3(q, hex('#3a4046'), smooth(0.9, 0.96, c) * smooth(0.55, 0.65, u) * 0.85);
      },
    },
  });
  // Northern gannet: white, straw-yellow head, black hands, dagger bill.
  bird(pack, 'gannet', {
    girth: 0.98,
    neck: 0.05,
    iris: hex('#cfe0e6'),
    eyeRing: hex('#5b8ea6'),
    feet: hex('#33413f'),
    body: (x) => {
      const c = mix3(white, hex('#ecc987'), smooth(0.25, 0.36, x));
      return mix3(c, black, smooth(0.392, 0.402, x));
    },
    bill: {
      length: 0.13,
      deep: 0.018,
      hook: 0.002,
      bump: 0.62,
      paint: (a) => mix3(hex('#b9c8d0'), hex('#8296a2'), a),
    },
    tail: { length: 0.2, spread: 0.045, fork: -0.35, colour: () => white },
    wing: {
      chord: 0.23,
      hand: 0.68,
      crook: 0.012,
      sweep: 0.24,
      paint: (u, c) => mix3(white, black, smooth(0.6, 0.65, u + 0.05 * c)),
    },
  });
  // Brown pelican: long bill and pouch, broad fingered wings.
  bird(pack, 'pelican', {
    girth: 1.2,
    neck: 0.02,
    iris: hex('#dfe6d8'),
    feet: hex('#3a3c3e'),
    body: (x, t) => {
      const c = mix3(hex('#4a4038'), hex('#8d8579'), smooth(0.1, 0.5, t));
      const h = mix3(c, hex('#6e3a22'), band(x, 0.24, 0.03, 0.04) * smooth(0.3, 0, t));
      return mix3(h, hex('#efe3bd'), smooth(0.26, 0.31, x));
    },
    bill: {
      length: 0.3,
      deep: 0.0125,
      hook: 0.012,
      bump: 0.8,
      pouch: hex('#4d3b30'),
      paint: (a) => mix3(hex('#b7a48c'), hex('#c9713a'), smooth(0.6, 0.95, a)),
    },
    tail: { length: 0.08, spread: 0.09, colour: () => hex('#6f675d') },
    wing: {
      chord: 0.34,
      hand: 0.72,
      crook: 0.0,
      sweep: 0.12,
      fingers: 1,
      paint: (u, c, top) => {
        const q = top
          ? mix3(hex('#9a9389'), hex('#5a5048'), smooth(0.42, 0.55, c))
          : hex('#8f877c');
        return mix3(
          q,
          hex('#2b2622'),
          smooth(0.5, 0.85, u) * smooth(0.25, 0.5, c + 0.5 * smooth(0.7, 1, u)),
        );
      },
    },
  });
  // Wandering albatross: white back, black wings, heavy pink bill.
  bird(pack, 'albatross-wandering', {
    girth: 1.2,
    iris: hex('#2a1c14'),
    feet: hex('#b9a7a2'),
    body: (x, t, p) => {
      const n = fbm(p[0] * 9, p[1] * 70, p[2] * 70, 3);
      return mix3(white, hex('#9aa0a4'), smooth(0.55, 0.7, n) * 0.35 * smooth(0.3, 0.2, x));
    },
    bill: {
      length: 0.13,
      deep: 0.018,
      hook: 0.012,
      bump: 0.8,
      paint: (a) => mix3(hex('#e6b3a0'), hex('#d8bfa0'), a),
    },
    tail: { length: 0.1, spread: 0.085, colour: (c) => mix3(white, black, smooth(0.8, 0.9, c)) },
    wing: {
      chord: 0.215,
      hand: 1.0,
      crook: 0.012,
      sweep: 0.2,
      paint: (u, c, top) => {
        if (!top) return mix3(white, black, Math.max(smooth(0.93, 0.97, c), smooth(0.9, 0.95, u)));
        const n = fbm(u * 30, c * 9, 2, 3);
        const w = smooth(0.34, 0.12, u + 0.25 * (n - 0.5) + 0.25 * c);
        return mix3(mix3(black, hex('#4a4846'), 0.35 * n), white, w);
      },
    },
  });
  // Black-browed albatross: dark mantle, orange bill, a stern dark brow.
  bird(pack, 'albatross-black-browed', {
    girth: 1.15,
    iris: hex('#2a1c14'),
    feet: hex('#9aa4ac'),
    body: (x, t) => {
      const c = mix3(
        white,
        hex('#3a3d40'),
        smooth(0.4, 0.6, t) * smooth(0.18, 0.1, x) * smooth(-0.24, -0.16, x),
      );
      return mix3(c, hex('#2b2e31'), band(x, 0.37, 0.02, 0.015) * band(t, 0.62, 0.12, 0.12));
    },
    bill: {
      length: 0.12,
      deep: 0.017,
      hook: 0.01,
      bump: 0.8,
      paint: (a) => mix3(hex('#f0a03c'), hex('#d8502a'), smooth(0.6, 1, a)),
    },
    tail: { length: 0.1, spread: 0.085, colour: () => hex('#54585c') },
    wing: {
      chord: 0.215,
      hand: 0.92,
      crook: 0.012,
      sweep: 0.2,
      paint: (u, c, top) => {
        if (top) return mix3(hex('#26282b'), hex('#45484b'), smooth(0.5, 0.2, c));
        return mix3(
          white,
          hex('#1f2124'),
          Math.max(smooth(0.26, 0.16, c), smooth(0.86, 0.92, c), smooth(0.85, 0.92, u)),
        );
      },
    },
  });
  // Frigatebird: black with a red throat, deeply forked tail and crooked wings.
  bird(pack, 'frigatebird', {
    girth: 0.86,
    iris: hex('#1c1410'),
    feet: hex('#5a4a44'),
    body: (x, t, p) => {
      const sheen = mix3(hex('#15161a'), hex('#2c3f46'), fbm(p[0] * 14, p[1] * 20, p[2] * 20, 3));
      return mix3(sheen, hex('#b8231c'), band(x, 0.29, 0.05, 0.03) * smooth(-0.25, -0.5, t));
    },
    bill: { length: 0.13, deep: 0.013, hook: 0.014, bump: 0.7, paint: () => hex('#8f959a') },
    tail: { length: 0.3, spread: 0.12, fork: 0.88, colour: () => hex('#1a1b1f') },
    wing: {
      chord: 0.26,
      hand: 0.86,
      crook: 0.045,
      sweep: 0.36,
      paint: (u, c, top) =>
        mix3(
          hex('#1b1c21'),
          hex('#4d443c'),
          top ? band(c, 0.36, 0.06, 0.08) * smooth(0.55, 0.4, u) : 0.1,
        ),
    },
  });
}
