// Animals met at the surface: dolphins, whales, turtles and flying fish, several species of each.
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
const eyePaint =
  (iris) =>
  ({ u, v }) => {
    // The ball's pole faces +x; look sideways from ±z, which is v = 0.25.
    const d = Math.hypot((u - 0.5) * 2, (v - 0.25) * 2);
    return { c: d < 0.16 ? hex('#050608') : mix3(iris, hex('#0b0d10'), smooth(0.16, 0.42, d)) };
  };
/** Fine skin: slow mottling and a few pale rake marks. */
const skin = (c, p, k = 1) => {
  const m = fbm(p[0] * 4 * k, p[1] * 5 * k, p[2] * 5 * k, 5) - 0.5;
  const scar = smooth(
    0.79,
    0.84,
    noise(p[0] * 2.2 * k + 7, p[1] * 34 * k + p[0] * 9 * k, p[2] * 34 * k),
  );
  return mix3(
    c.map((x) => x * (1 + 0.32 * m)),
    hex('#c9d2d8'),
    scar * 0.22,
  );
};

// ------------------------------------------------------------------ dolphins

const DOLPHIN = [
  [1.27, -0.05, 0.004, 0.004],
  [1.262, -0.05, 0.026, 0.03],
  [1.22, -0.05, 0.04, 0.047],
  [1.12, -0.045, 0.049, 0.056],
  [1.03, -0.038, 0.062, 0.07],
  [0.985, -0.015, 0.1, 0.094],
  [0.94, 0.008, 0.14, 0.12],
  [0.86, 0.02, 0.178, 0.152],
  [0.72, 0.018, 0.218, 0.186],
  [0.45, 0.01, 0.262, 0.222],
  [0.12, 0.005, 0.28, 0.232],
  [-0.2, 0.004, 0.248, 0.195],
  [-0.55, 0.01, 0.168, 0.118],
  [-0.85, 0.014, 0.1, 0.056],
  [-1.05, 0.012, 0.056, 0.03],
  [-1.15, 0.01, 0.03, 0.02],
  [-1.2, 0.01, 0.004, 0.004],
];

function dolphin(pack, name, coat, fins, { beak = 1, girth = 1 } = {}) {
  const body = hull(
    DOLPHIN.map(([x, y, h, w]) => [x > 1 ? 1 + (x - 1) * beak : x, y, h * girth, w * girth]),
  );
  const finPaint = ({ p, u, v }) => {
    const { c } = finAt(v);
    return {
      c: skin(
        mix3(
          fins,
          fins.map((x) => x * 0.7),
          smooth(0.6, 1, c) + 0.3 * u,
        ),
        p,
      ),
    };
  };
  pack
    .model(name)
    .patch(
      body,
      [30, 18],
      ({ p, v }) => {
        const [x, y] = p;
        const c = skin(coat(x, up(v), p), p);
        // Mouth line, turned up at the corner; blowhole; eye ring.
        const line = -0.052 + 0.05 * smooth(1.02, 0.9, x) + 0.012 * Math.sin((x - 0.9) * 9);
        const mouth = x > 0.9 ? band(y, line, 0.003, 0.005) * smooth(0.9, 0.93, x) : 0;
        const hole = band(Math.hypot((x - 0.78) * 1.4, p[2]), 0.022, 0.006, 0.01) * (up(v) > 0.7);
        const eye = 1 - smooth(0.018, 0.045, Math.hypot(x - 0.86, y + 0.012));
        return {
          c: mix3(c, hex('#15191d'), clamp(mouth * 0.9 + hole * 0.8 + eye * 0.75)),
          h: -0.004 * mouth - 0.004 * hole,
        };
      },
      { tex: 1.15 },
    )
    .pair(ball(0.86, -0.008, 0.14 * girth, 0.019, 0.017, 0.013), [6, 8], eyePaint(hex('#3a2a1c')), {
      tex: 0.8,
    })
    .patch(
      fin(
        [
          [0, [0.12, 0.2, 0]],
          [0.45, [-0.05, 0.39, 0]],
          [0.8, [-0.23, 0.5, 0]],
          [1, [-0.35, 0.53, 0]],
        ],
        [
          [0, [-0.27, 0.19, 0]],
          [0.45, [-0.26, 0.36, 0]],
          [0.8, [-0.31, 0.47, 0]],
          [1, [-0.36, 0.53, 0]],
        ],
        [
          [0, 0.026],
          [0.7, 0.012],
          [1, 0.002],
        ],
        [0, 0, 1],
      ),
      [9, 10],
      finPaint,
    )
    .pair(
      fin(
        [
          [0, [0.57, -0.1, 0.15]],
          [0.5, [0.44, -0.2, 0.32]],
          [0.85, [0.26, -0.27, 0.44]],
          [1, [0.17, -0.29, 0.475]],
        ],
        [
          [0, [0.34, -0.12, 0.15]],
          [0.5, [0.27, -0.2, 0.3]],
          [0.85, [0.19, -0.27, 0.43]],
          [1, [0.16, -0.29, 0.475]],
        ],
        [
          [0, 0.024],
          [0.7, 0.01],
          [1, 0.002],
        ],
        [0, 0.85, 0.5],
      ),
      [9, 10],
      finPaint,
    )
    .pair(
      fin(
        [
          [0, [-0.98, 0.01, 0]],
          [0.35, [-1.09, 0.01, 0.13]],
          [0.75, [-1.22, 0.01, 0.29]],
          [1, [-1.33, 0.01, 0.38]],
        ],
        [
          [0, [-1.2, 0.01, 0]],
          [0.12, [-1.235, 0.01, 0.045]],
          [0.5, [-1.255, 0.01, 0.19]],
          [1, [-1.335, 0.01, 0.38]],
        ],
        [
          [0, 0.024],
          [0.6, 0.011],
          [1, 0.002],
        ],
        [0, 1, 0],
      ),
      [9, 10],
      finPaint,
    );
}

function dolphins(pack) {
  const grey = [hex('#46525e'), hex('#7d8b97'), hex('#e3e4e2')];
  dolphin(
    pack,
    'dolphin-bottlenose',
    (x, t) => {
      const back = smooth(0.1, 0.62, t + 0.12 * Math.sin(x * 3));
      return mix3(mix3(grey[2], grey[1], smooth(-0.72, -0.35, t)), grey[0], back);
    },
    hex('#434e59'),
    { beak: 0.86 },
  );
  // Common dolphin: a dark cape dipping to a point under the fin, a tan flank ahead of it and a
  // grey one behind: the hourglass.
  dolphin(
    pack,
    'dolphin-common',
    (x, t) => {
      const cape = mix(0.62, 0.02, Math.exp(-Math.pow((x - 0.02) / 0.34, 2)));
      const low = mix(-0.5, -0.05, Math.exp(-Math.pow((x - 0.02) / 0.3, 2)));
      const flank = mix3(hex('#9aa5ac'), hex('#d8b878'), smooth(-0.1, 0.18, x));
      let c = mix3(hex('#f3f3ef'), flank, smooth(low - 0.06, low + 0.06, t));
      c = mix3(c, hex('#2c3640'), smooth(cape - 0.05, cape + 0.05, t));
      // The dark stripe from the chin to the flipper.
      return mix3(
        c,
        hex('#39434c'),
        band(t, -0.42 + (0.9 - x) * 0.35, 0.05, 0.06) *
          smooth(0.5, 0.56, x) *
          smooth(1.04, 0.98, x),
      );
    },
    hex('#2c3640'),
    { beak: 1.12, girth: 0.92 },
  );
  dolphin(
    pack,
    'dolphin-spotted',
    (x, t, p) => {
      let c = mix3(hex('#d9dcda'), hex('#8996a0'), smooth(-0.5, 0.0, t));
      c = mix3(c, hex('#3b4753'), smooth(0.15, 0.55, t + 0.15 * Math.sin(x * 4)));
      const d = cells(p[0] * 26, p[1] * 26, p[2] * 26);
      const spot = (1 - smooth(0.2, 0.34, d.d1)) * smooth(0.35, 0.5, d.id) * smooth(1.0, 0.8, x);
      return mix3(c, t > 0.12 ? hex('#cfd6d9') : hex('#4b5761'), spot * 0.75);
    },
    hex('#3a4651'),
    { beak: 1.05, girth: 0.96 },
  );
}

// ------------------------------------------------------------------ whales

/** Throat grooves: how deep at angle v (0–1), strongest underneath and towards the chin. */
const pleats = (x, v, from, to, n) => {
  const t = up(v);
  const on = smooth(-0.1, -0.4, t) * smooth(from, from + 0.9, x) * smooth(to, to - 0.6, x);
  return on * Math.pow(0.5 + 0.5 * Math.cos(v * TAU * n), 4);
};
const fluke = (pack, half, chord, x, thick, paint, y = 0.05) =>
  pack.pair(
    fin(
      [
        [0, [x + chord, y, 0]],
        [0.35, [x + chord * 0.52, y, half * 0.33]],
        [0.75, [x + chord * 0.12, y, half * 0.76]],
        [1, [x - chord * 0.22, y, half]],
      ],
      [
        [0, [x + chord * 0.16, y, 0]],
        [0.1, [x, y, half * 0.09]],
        [0.5, [x + chord * 0.0, y, half * 0.5]],
        [0.8, [x - chord * 0.08, y, half * 0.82]],
        [1, [x - chord * 0.24, y, half]],
      ],
      [
        [0, thick],
        [0.6, thick * 0.4],
        [1, thick * 0.08],
      ],
      [0, 1, 0],
    ),
    [14, 12],
    paint,
  );
/** Eyes and a mouth line drawn on the body. */
const face = (c, x, y, ex, ey, line, r) => {
  const eye = 1 - smooth(r, r * 2.6, Math.hypot(x - ex, y - ey));
  return mix3(c, hex('#0c0f12'), clamp(line + eye * 0.7));
};

function humpback(pack) {
  const body = hull([
    [7.05, -0.3, 0.02, 0.02],
    [7.0, -0.3, 0.2, 0.32],
    [6.75, -0.27, 0.42, 0.66],
    [6.2, -0.23, 0.72, 0.98],
    [5.2, -0.2, 1.12, 1.34],
    [4.0, -0.16, 1.5, 1.62],
    [2.4, -0.12, 1.74, 1.78],
    [0.8, -0.06, 1.7, 1.68],
    [-1, 0, 1.46, 1.36],
    [-3, 0.04, 1.02, 0.86],
    [-4.8, 0.05, 0.6, 0.42],
    [-6, 0.05, 0.34, 0.2],
    [-6.7, 0.05, 0.18, 0.13],
    [-7.0, 0.05, 0.02, 0.02],
  ]);
  const dark = hex('#2b343d');
  const white = hex('#d5dbdd');
  const finPaint =
    (inner, outer) =>
    ({ p, u, v }) => {
      const { c, top } = finAt(v);
      const n = fbm(p[0] * 1.6, p[2] * 1.6, top ? 3 : 9, 5);
      const w = smooth(
        0.36,
        0.6,
        n + (top ? inner : outer) + 0.15 * (c - 0.5) - 0.12 * smooth(0.85, 1, u),
      );
      return {
        c: mix3(dark, white, w).map((x) => x * (0.92 + 0.16 * noise(p[0] * 9, p[2] * 9))),
        h: 0,
      };
    };
  const m = pack
    .model('whale-humpback')
    .patch(
      body,
      [40, 26],
      ({ p, v }) => {
        const [x, y, z] = p;
        const t = up(v);
        const n = fbm(x * 0.9, y * 1.4, z * 1.4, 5);
        let c = mix3(white, dark, smooth(-0.62, -0.3, t + 0.9 * (n - 0.5)));
        c = c.map((k) => k * (0.85 + 0.4 * fbm(x * 3, y * 4, z * 4, 4)));
        const line = x > 4.4 ? band(y, -0.28 - 0.22 * smooth(5.6, 4.4, x), 0.02, 0.03) : 0;
        c = face(c, x, y, 4.95, -0.28, line * 0.85, 0.09);
        // Tubercles on the rostrum and jaw; barnacles on the chin; twin blowholes.
        const cell = cells(x * 2.1, y * 2.4, z * 2.1);
        const knob =
          (1 - smooth(0.12, 0.3, cell.d1)) *
          smooth(4.6, 5.3, x) *
          smooth(0.35, 0.5, cell.id) *
          (t > -0.5);
        c = mix3(c, hex('#4d5963'), knob * 0.8);
        const barn = cells(x * 7, y * 7, z * 7);
        const crust =
          (1 - smooth(0.16, 0.3, barn.d1)) *
          smooth(0.62, 0.7, fbm(x * 0.8 + 4, y, z)) *
          (x > 3 || x < -5);
        c = mix3(c, hex('#c8c4b2'), crust * 0.85);
        const hole =
          band(Math.abs(z), 0.1 + (4.55 - x) * 0.22, 0.025, 0.04) *
          band(x, 4.4, 0.16, 0.05) *
          (t > 0.6);
        const g = pleats(x, v, 1, 6.7, 34);
        return {
          c: mix3(c, hex('#0f1316'), clamp(hole + g * 0.55)),
          h: 0.09 * knob + 0.03 * crust - 0.06 * g,
        };
      },
      { tex: 1.2 },
    )
    .pair(ball(4.95, -0.28, 1.36, 0.075, 0.065, 0.05), [6, 8], eyePaint(hex('#2c2018')), {
      tex: 0.7,
    })
    .patch(
      fin(
        [
          [0, [-1.9, 1.05, 0]],
          [0.5, [-2.4, 1.5, 0]],
          [1, [-3.0, 1.78, 0]],
        ],
        [
          [0, [-3.7, 0.75, 0]],
          [0.5, [-3.0, 1.25, 0]],
          [1, [-3.12, 1.76, 0]],
        ],
        [
          [0, 0.2],
          [0.6, 0.09],
          [1, 0.02],
        ],
        [0, 0, 1],
      ),
      [8, 10],
      ({ p }) => ({ c: dark.map((k) => k * (0.8 + 0.5 * fbm(p[0] * 3, p[1] * 3, 0))) }),
    );
  const knobbly = curve([
    [0, [3.6, -0.85, 1.3]],
    [0.25, [3.15, -1.15, 2.1]],
    [0.6, [2.1, -1.5, 3.3]],
    [0.9, [0.95, -1.72, 4.4]],
    [1, [0.5, -1.76, 4.72]],
  ]);
  const lead = Array.from({ length: 23 }, (_, i) => {
    const t = i / 22;
    const [x, y, z] = knobbly(t);
    const k = i > 0 && i < 22 && i % 2 ? 0.07 : -0.015;
    return [t, [x + k, y, z + k * 0.5]];
  });
  m.pair(
    fin(
      lead,
      [
        [0, [2.35, -0.95, 1.35]],
        [0.25, [2.15, -1.2, 2.05]],
        [0.6, [1.25, -1.52, 3.15]],
        [0.9, [0.5, -1.72, 4.3]],
        [1, [0.45, -1.76, 4.7]],
      ],
      [
        [0, 0.17],
        [0.5, 0.1],
        [1, 0.02],
      ],
      [0.05, 0.95, 0.35],
    ),
    [22, 12],
    finPaint(0.04, 0.3),
  );
  fluke(m, 2.3, 1.15, -7.05, 0.15, finPaint(-0.22, 0.2));
}

function blueWhale(pack) {
  const body = hull([
    [7.1, -0.1, 0.02, 0.02],
    [7.05, -0.1, 0.12, 0.34],
    [6.8, -0.1, 0.26, 0.64],
    [6, -0.12, 0.56, 0.98],
    [4.8, -0.14, 0.95, 1.22],
    [3, -0.12, 1.25, 1.36],
    [1, -0.06, 1.26, 1.28],
    [-1, 0, 1.08, 1.0],
    [-3, 0.04, 0.78, 0.64],
    [-5, 0.05, 0.44, 0.31],
    [-6.2, 0.05, 0.25, 0.16],
    [-6.8, 0.05, 0.14, 0.1],
    [-7.05, 0.05, 0.02, 0.02],
  ]);
  const base = hex('#5a7286');
  const pale = hex('#a9bac3');
  const coat = (p) => {
    const n = fbm(p[0] * 1.7, p[1] * 2.2, p[2] * 2.2, 5);
    const d = cells(p[0] * 2.6, p[1] * 3, p[2] * 3);
    return mix3(
      base.map((x) => x * (0.78 + 0.45 * n)),
      pale,
      (1 - smooth(0.15, 0.42, d.d1)) * smooth(0.45, 0.62, n) * 0.75,
    );
  };
  const fins = ({ p }) => ({ c: coat(p).map((x) => x * 0.92) });
  const m = pack
    .model('whale-blue')
    .patch(
      body,
      [40, 26],
      ({ p, v }) => {
        const [x, y, z] = p;
        const t = up(v);
        const line = x > 4.3 ? band(y, -0.16 - 0.24 * smooth(5.4, 4.3, x), 0.018, 0.028) : 0;
        let c = mix3(coat(p), hex('#8fa3ae'), smooth(-0.5, -0.9, t) * 0.5);
        c = face(c, x, y, 4.75, -0.24, line * 0.85, 0.07);
        const ridge = band(z, 0, 0.04, 0.07) * smooth(4.6, 5, x) * (t > 0.5);
        const hole = band(Math.abs(z), 0.08, 0.025, 0.04) * band(x, 4.4, 0.18, 0.05) * (t > 0.6);
        const g = pleats(x, v, -1, 6.8, 48);
        return { c: mix3(c, hex('#1a242c'), clamp(hole + g * 0.42)), h: 0.05 * ridge - 0.045 * g };
      },
      { tex: 1.2 },
    )
    .pair(ball(4.75, -0.24, 1.19, 0.06, 0.05, 0.04), [6, 8], eyePaint(hex('#2c2018')), { tex: 0.7 })
    .patch(
      fin(
        [
          [0, [-4.3, 0.5, 0]],
          [0.5, [-4.55, 0.72, 0]],
          [1, [-4.85, 0.86, 0]],
        ],
        [
          [0, [-5.0, 0.42, 0]],
          [0.5, [-4.82, 0.66, 0]],
          [1, [-4.9, 0.86, 0]],
        ],
        [
          [0, 0.07],
          [1, 0.015],
        ],
        [0, 0, 1],
      ),
      [6, 8],
      fins,
    )
    .pair(
      fin(
        [
          [0, [3.6, -0.75, 1.0]],
          [0.5, [3.0, -1.1, 1.75]],
          [1, [2.0, -1.4, 2.45]],
        ],
        [
          [0, [2.8, -0.8, 1.0]],
          [0.5, [2.4, -1.1, 1.65]],
          [1, [1.92, -1.4, 2.42]],
        ],
        [
          [0, 0.12],
          [0.6, 0.06],
          [1, 0.01],
        ],
        [0, 0.9, 0.45],
      ),
      [10, 10],
      fins,
    );
  fluke(m, 1.85, 1.0, -7.05, 0.12, fins);
}

function rightWhale(pack) {
  const body = hull([
    [6.7, -0.35, 0.02, 0.02],
    [6.62, -0.35, 0.26, 0.3],
    [6.2, -0.3, 0.62, 0.62],
    [5.2, -0.2, 1.15, 1.12],
    [3.9, -0.15, 1.62, 1.66],
    [2, -0.12, 1.92, 1.95],
    [0, -0.05, 1.82, 1.8],
    [-2, 0, 1.36, 1.24],
    [-4, 0.04, 0.8, 0.62],
    [-5.6, 0.05, 0.42, 0.26],
    [-6.5, 0.05, 0.22, 0.14],
    [-6.95, 0.05, 0.02, 0.02],
  ]);
  const black = hex('#23272c');
  const coat = (p) => black.map((x) => x * (0.75 + 0.6 * fbm(p[0] * 2.4, p[1] * 3, p[2] * 3, 5)));
  const fins = ({ p }) => ({ c: coat(p) });
  const m = pack
    .model('whale-right')
    .patch(
      body,
      [40, 26],
      ({ p, v }) => {
        const [x, y, z] = p;
        const t = up(v);
        const belly = smooth(-0.55, -0.85, t) * smooth(0.5, 0.62, fbm(x * 0.7 + 3, z * 0.9, 2, 4));
        let c = mix3(coat(p), hex('#d9dcd8'), belly);
        // The strongly bowed lower lip, high on the side of the head.
        const lip = -0.75 + 1.15 * smooth(6.5, 5.1, x) * smooth(3.4, 4.6, x);
        const line = x > 3.6 ? band(y, lip, 0.03, 0.04) : 0;
        c = face(c, x, y, 3.75, -0.35, line * 0.9, 0.09);
        // Callosities: the bonnet, the brows and the chin.
        const wobble = 0.55 * (fbm(x * 2.6, y * 2.6, z * 2.6, 3) - 0.5);
        const at = (a, b, c, r) =>
          1 - smooth(r * 0.75, r, Math.hypot(x - a, y - b, Math.abs(z) - c) + wobble * r);
        const rough = fbm(x * 5, y * 5, z * 5, 4);
        const patch = clamp(
          at(6.25, 0.25, 0, 0.62) +
            at(5.55, 0.7, 0, 0.36) +
            at(4.5, 0.55, 1.2, 0.36) +
            at(6.1, -0.85, 0.3, 0.42) +
            at(5.2, -1.05, 0.7, 0.3),
        );
        const crust = smooth(0.35, 0.62, patch * (0.45 + rough));
        c = mix3(
          c,
          hex('#cfc8b4').map((k) => k * (0.7 + 0.6 * rough)),
          crust,
        );
        const hole = band(Math.abs(z), 0.12, 0.03, 0.04) * band(x, 4.4, 0.18, 0.05) * (t > 0.6);
        return {
          c: mix3(c, hex('#0a0c0e'), clamp(hole)),
          h: 0.12 * crust * (0.4 + rough) - 0.05 * line,
        };
      },
      { tex: 1.2 },
    )
    .pair(ball(3.75, -0.35, 1.66, 0.075, 0.065, 0.05), [6, 8], eyePaint(hex('#2c2018')), {
      tex: 0.7,
    })
    .pair(
      fin(
        [
          [0, [3.3, -1.1, 1.45]],
          [0.5, [2.9, -1.5, 2.4]],
          [1, [1.7, -1.8, 3.1]],
        ],
        [
          [0, [1.9, -1.15, 1.5]],
          [0.5, [1.5, -1.5, 2.2]],
          [0.9, [1.45, -1.78, 2.95]],
          [1, [1.6, -1.8, 3.08]],
        ],
        [
          [0, 0.2],
          [0.6, 0.1],
          [1, 0.02],
        ],
        [0, 0.9, 0.45],
      ),
      [10, 10],
      fins,
    );
  fluke(m, 2.6, 1.3, -6.95, 0.16, fins);
}

// ------------------------------------------------------------------ turtles

/** Horn plates of the shell: outline and distance from the plate's middle. */
function scutes(x, z) {
  const plates = [];
  for (const cx of [0.36, 0.19, 0.0, -0.18, -0.34]) plates.push([cx, 0, 1]);
  for (const cx of [0.27, 0.1, -0.09, -0.27])
    for (const s of [-1, 1]) plates.push([cx, 0.235 * s, 0.94]);
  const r = Math.hypot(x / 0.47, z / 0.4);
  if (r > 0.86) {
    const a = ((Math.atan2(z / 0.4, x / 0.47) / TAU) * 25 + 25) % 1;
    const edge = Math.min(a, 1 - a) * 0.11;
    return {
      edge: Math.min(edge, (r - 0.86) * 0.44),
      mid: 0.4 + 0.5 * Math.abs(a - 0.5),
      id: Math.floor((Math.atan2(z, x) / TAU) * 25),
    };
  }
  let d1 = 9;
  let d2 = 9;
  let id = 0;
  plates.forEach(([cx, cz, w], i) => {
    const d = Math.hypot(x - cx, (z - cz) * w);
    if (d < d1) {
      d2 = d1;
      d1 = d;
      id = i;
    } else if (d < d2) d2 = d;
  });
  const [cx, cz] = plates[id];
  return {
    edge: Math.min((d2 - d1) / 2, (0.86 - r) * 0.44),
    mid: d1 / 0.16,
    id,
    ang: Math.atan2(z - cz, x - cx),
  };
}

function turtle(pack, name, look) {
  const { shell, streak, hide, net, plastron, leather = false, flipper = 1 } = look;
  const scale = (p, k = 1) => {
    const d = cells(p[0] * 26 * k, p[1] * 26 * k, p[2] * 26 * k);
    const line = 1 - smooth(0.05, 0.2, d.d2 - d.d1);
    if (leather) {
      const dot = (1 - smooth(0.14, 0.26, d.d1)) * smooth(0.45, 0.55, d.id);
      return {
        c: mix3(hide, net, dot * 0.8).map((x) => x * (0.85 + 0.3 * noise(p[0] * 30, p[2] * 30))),
      };
    }
    return {
      c: mix3(
        hide.map((x) => x * (0.75 + 0.5 * d.id)),
        net,
        line * 0.85,
      ),
      h: -0.0025 * line,
    };
  };
  const m = pack
    .model(name)
    .patch(
      hull([
        [0.47, 0, 0.004, 0.02, { top: 0.4 }],
        [0.462, 0, 0.018, 0.09, { top: 0.6 }],
        [0.42, 0, 0.045, 0.2, { top: 0.9 }],
        [0.3, 0, 0.07, 0.325, { top: 1 }],
        [0.05, 0, 0.085, 0.4, { top: 1.1 }],
        [-0.2, 0, 0.075, 0.35, { top: 1 }],
        [-0.38, 0, 0.045, leather ? 0.16 : 0.215, { top: 0.8 }],
        [leather ? -0.56 : -0.47, 0, 0.004, 0.02, { top: 0.4 }],
      ]),
      [22, 28],
      ({ p, v, n }) => {
        const [x, , z] = p;
        if (up(v) < -0.12) {
          const seam = Math.min(Math.abs(z), Math.abs(((x + 1) % 0.15) - 0.075) + 0.004);
          const l = 1 - smooth(0.002, 0.008, seam);
          return {
            c: mix3(
              plastron.map((k) => k * (0.85 + 0.3 * fbm(x * 9, z * 9))),
              hex('#6b5a3c'),
              l * 0.5,
            ),
            h: -0.002 * l,
          };
        }
        const wet = 0.85 + 0.35 * fbm(x * 14, z * 14, 2);
        if (leather) {
          const w = mix(0.4, 0.12, clamp((0.3 - x) / 0.8));
          const k = Math.abs((((z / w) * 3.5 + 10.5) % 1) - 0.5) * 2;
          const ridge = 1 - smooth(0.0, 0.3, k);
          const d = cells(x * 30, z * 30, 0);
          const dot = (1 - smooth(0.12, 0.24, d.d1)) * smooth(0.55, 0.62, d.id);
          return {
            c: mix3(
              shell.map((q) => q * wet),
              streak,
              clamp(ridge * 0.35 + dot * 0.7),
            ),
            h: 0.012 * ridge,
          };
        }
        const s = scutes(x, z);
        const line = 1 - smooth(0.002, 0.009, s.edge);
        const ray = smooth(
          0.42,
          0.66,
          noise(
            s.ang === undefined ? s.mid * 9 : Math.cos(s.ang) * 4 + s.id * 5,
            s.ang === undefined ? s.id : Math.sin(s.ang) * 4,
            s.mid * 1.2,
          ),
        );
        let c = mix3(shell, streak, ray * smooth(0.05, 0.5, s.mid) * 0.85);
        c = mix3(
          c.map((k) => k * wet),
          hex('#e0cf98'),
          line * 0.55,
        );
        const algae = smooth(0.58, 0.72, fbm(x * 5 + 3, z * 5, 8)) * 0.35;
        c = mix3(c, hex('#5f6f3a'), algae);
        return { c, h: 0.006 * (1 - line) * (1 - 0.3 * s.mid) + 0 * n[0] };
      },
      { tex: 1.2 },
    )
    .patch(
      hull([
        [0.8, 0.03, 0.004, 0.004],
        [0.79, 0.032, 0.026, 0.02],
        [0.75, 0.042, 0.055, 0.044],
        [0.68, 0.052, 0.078, 0.07],
        [0.58, 0.045, 0.082, 0.08],
        [0.48, 0.025, 0.066, 0.075],
        [0.36, 0.01, 0.05, 0.07],
        [0.33, 0.01, 0.01, 0.02],
      ]),
      [16, 14],
      ({ p, v }) => {
        const s = scale(p, 1.5);
        const [x, y] = p;
        const beak = smooth(0.735, 0.775, x);
        const mouth = x > 0.68 ? band(y, 0.022, 0.002, 0.004) : 0;
        const under = smooth(-0.3, -0.7, up(v));
        let c = mix3(s.c, plastron, under * 0.7);
        c = mix3(c, leather ? hex('#5f6468') : hex('#b9a66e'), beak * 0.7);
        return { c: mix3(c, hex('#1d1a14'), mouth), h: s.h };
      },
      { tex: 1.1 },
    )
    .pair(ball(0.7, 0.072, 0.063, 0.017, 0.017, 0.012), [6, 8], eyePaint(hex('#2a2417')), {
      tex: 0.9,
    })
    .pair(
      fin(
        [
          [0, [0.36, 0.0, 0.24]],
          [0.3, [0.35, -0.01, 0.46]],
          [0.7, [0.18, -0.02, 0.46 + 0.28 * flipper]],
          [1, [-0.04, -0.02, 0.46 + 0.42 * flipper]],
        ],
        [
          [0, [0.14, 0.0, 0.28]],
          [0.3, [0.17, -0.01, 0.42]],
          [0.7, [0.02, -0.02, 0.44 + 0.22 * flipper]],
          [1, [-0.07, -0.02, 0.44 + 0.42 * flipper]],
        ],
        [
          [0, 0.024],
          [0.5, 0.015],
          [1, 0.003],
        ],
        [0, 1, 0],
      ),
      [12, 10],
      ({ p, u, v }) => {
        const s = scale(p, 0.9 + 0.7 * u);
        const edge = band(finAt(v).c, 1, 0.05, 0.08);
        return { c: mix3(s.c, net, edge * 0.5), h: s.h };
      },
      { rig: (_, u) => [smooth(0, 0.6, u), 0, 0], tex: 1.1 },
    )
    .pair(
      fin(
        [
          [0, [-0.22, 0, 0.2]],
          [0.5, [-0.38, -0.01, 0.33]],
          [1, [-0.55, -0.01, 0.37]],
        ],
        [
          [0, [-0.36, 0, 0.13]],
          [0.5, [-0.47, -0.01, 0.23]],
          [1, [-0.57, -0.01, 0.35]],
        ],
        [
          [0, 0.016],
          [1, 0.003],
        ],
        [0, 1, 0],
      ),
      [7, 8],
      ({ p }) => scale(p, 1.3),
      { rig: (_, u) => [0.4 * smooth(0, 0.6, u), 0, 0] },
    );
  if (!leather)
    m.patch(
      hull([
        [-0.42, 0, 0.012, 0.02],
        [-0.5, -0.005, 0.012, 0.014],
        [-0.56, -0.01, 0.003, 0.003],
      ]),
      [4, 6],
      ({ p }) => scale(p),
    );
}

function turtles(pack) {
  turtle(pack, 'turtle-green', {
    shell: hex('#4d4a22'),
    streak: hex('#a08a46'),
    hide: hex('#4f5a3a'),
    net: hex('#d3caa0'),
    plastron: hex('#e2d6a8'),
  });
  turtle(pack, 'turtle-loggerhead', {
    shell: hex('#6e3a1c'),
    streak: hex('#b5723a'),
    hide: hex('#8d5a30'),
    net: hex('#e3c68a'),
    plastron: hex('#ddc58c'),
    flipper: 0.88,
  });
  turtle(pack, 'turtle-leatherback', {
    shell: hex('#22282e'),
    streak: hex('#aab4ba'),
    hide: hex('#262c33'),
    net: hex('#c4ccd0'),
    plastron: hex('#a7a9a6'),
    leather: true,
    flipper: 1.18,
  });
}

// ------------------------------------------------------------------ flying fish

function flyingFish(pack, name, { back, belly, wing, rays, spots, bars, span = 1 }) {
  const lift = span < 1 ? -0.3 : 1;
  const wingPaint = ({ u, v, p }) => {
    const { c } = finAt(v);
    const ray = Math.pow(Math.abs(Math.sin((c * 11 + u * 1.5) * Math.PI)), 6);
    let q = mix3(wing, rays, ray * 0.75);
    const d = cells(p[0] * 70, p[2] * 70, 0);
    if (spots) q = mix3(q, hex('#1c2434'), (1 - smooth(0.2, 0.36, d.d1)) * smooth(0.5, 0.6, d.id));
    return { c: mix3(q, hex('#eef4f7'), smooth(0.9, 1, c) * 0.5), h: 0.0008 * ray };
  };
  pack
    .model(name)
    .patch(
      hull([
        [0.2, 0.004, 0.002, 0.002],
        [0.197, 0.004, 0.012, 0.011],
        [0.17, 0.002, 0.028, 0.023],
        [0.1, 0, 0.042, 0.034],
        [0.0, 0, 0.043, 0.034],
        [-0.08, 0, 0.031, 0.023],
        [-0.13, 0, 0.018, 0.011],
        [-0.16, 0, 0.012, 0.006],
        [-0.17, 0, 0.002, 0.002],
      ]),
      [18, 14],
      ({ p, v }) => {
        const [x, y] = p;
        const t = up(v);
        const d = cells(x * 95, y * 95, p[2] * 95);
        const flash = 0.9 + 0.22 * d.id;
        let c = mix3(belly, hex('#8fb3c9'), smooth(-0.2, 0.15, t));
        c = mix3(c, back, smooth(0.1, 0.45, t));
        // Mackerel: wavy dark bars over the back.
        if (bars)
          c = mix3(
            c,
            hex('#10222b'),
            smooth(0.15, 0.4, t) *
              smooth(0.1, 0.6, Math.sin(x * 210 + 1.6 * Math.sin(t * 7))) *
              smooth(0.16, 0.13, x) *
              0.85,
          );
        const gill = band(Math.hypot((x - 0.155) * 1, y), 0.036, 0.001, 0.003) * (x < 0.15);
        const mouth = x > 0.183 ? band(y, 0.004, 0.001, 0.002) : 0;
        return {
          c: mix3(
            c.map((k) => k * flash),
            hex('#1a2430'),
            clamp(gill * 0.5 + mouth),
          ),
          h: 0.0008 * smooth(0, 0.3, d.d2 - d.d1),
        };
      },
      { tex: 1.2 },
    )
    .pair(
      ball(0.165, 0.011, 0.0215, 0.0125, 0.0125, 0.006),
      [6, 8],
      ({ u, v }) => {
        const d = Math.hypot((u - 0.5) * 2, (v - 0.25) * 2);
        return {
          c: d < 0.24 ? hex('#07090c') : mix3(hex('#d7dfe2'), hex('#6e8494'), smooth(0.3, 0.6, d)),
        };
      },
      { tex: 1.4 },
    )
    .pair(
      fin(
        [
          [0, [0.105, 0.02 * lift, 0.028]],
          [0.5, [0.1 - 0.04 * span, 0.032 * lift, 0.03 + 0.12 * span]],
          [1, [0.1 - 0.15 * span, 0.036 * lift, 0.03 + 0.24 * span]],
        ],
        [
          [0, [0.05, 0.016 * lift, 0.03]],
          [0.3, [0.05 - 0.1 * span, 0.024 * lift, 0.03 + 0.06 * span]],
          [0.7, [0.05 - 0.16 * span, 0.032 * lift, 0.03 + 0.16 * span]],
          [1, [0.08 - 0.15 * span, 0.036 * lift, 0.03 + 0.238 * span]],
        ],
        [
          [0, 0.003],
          [1, 0.0008],
        ],
        [0, 1, 0],
        (u, c) => 0.012 * Math.sin(Math.PI * c) * (1 - u),
      ),
      [10, 10],
      wingPaint,
    )
    .pair(
      fin(
        [
          [0, [-0.04, -0.018, 0.018]],
          [0.5, [-0.06, -0.018, 0.07]],
          [1, [-0.11, -0.016, 0.115]],
        ],
        [
          [0, [-0.075, -0.018, 0.014]],
          [0.5, [-0.12, -0.018, 0.05]],
          [1, [-0.125, -0.016, 0.112]],
        ],
        [
          [0, 0.002],
          [1, 0.0006],
        ],
        [0, 1, 0],
      ),
      [6, 8],
      wingPaint,
    )
    .patch(
      fin(
        [
          [0, [-0.145, 0, 0]],
          [0.5, [-0.19, 0.035, 0]],
          [1, [-0.24, 0.07, 0]],
        ],
        [
          [0, [-0.185, 0, 0]],
          [0.5, [-0.2, 0.025, 0]],
          [1, [-0.243, 0.07, 0]],
        ],
        [
          [0, 0.003],
          [1, 0.0008],
        ],
        [0, 0, 1],
      ),
      [6, 8],
      wingPaint,
    )
    .patch(
      fin(
        [
          [0, [-0.145, 0, 0]],
          [0.5, [-0.2, -0.05, 0]],
          [1, [-0.28, -0.11, 0]],
        ],
        [
          [0, [-0.185, 0, 0]],
          [0.5, [-0.215, -0.038, 0]],
          [1, [-0.283, -0.11, 0]],
        ],
        [
          [0, 0.003],
          [1, 0.0008],
        ],
        [0, 0, 1],
      ),
      [6, 8],
      wingPaint,
    )
    .patch(
      fin(
        [
          [0, [-0.05, 0.03, 0]],
          [1, [-0.1, 0.062, 0]],
        ],
        [
          [0, [-0.125, 0.014, 0]],
          [1, [-0.12, 0.055, 0]],
        ],
        [
          [0, 0.002],
          [1, 0.0006],
        ],
        [0, 0, 1],
      ),
      [4, 8],
      wingPaint,
    );
}

export function build(pack) {
  dolphins(pack);
  humpback(pack);
  blueWhale(pack);
  rightWhale(pack);
  turtles(pack);
  flyingFish(pack, 'fish-blue', {
    back: hex('#1d4a7c'),
    belly: hex('#eef3f5'),
    wing: hex('#8fb4d0'),
    rays: hex('#2f5a86'),
  });
  flyingFish(pack, 'fish-spotted', {
    back: hex('#28566a'),
    belly: hex('#f3eee6'),
    wing: hex('#c9a878'),
    rays: hex('#6b4a34'),
    spots: true,
  });
  flyingFish(pack, 'fish-mackerel', {
    back: hex('#2f7a78'),
    belly: hex('#eef1ee'),
    wing: hex('#8a9a9e'),
    rays: hex('#4a5b62'),
    bars: true,
    span: 0.28,
  });
}
