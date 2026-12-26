// Underwater animals: reef fish, shoaling fish, hunters, sharks, rays and jellyfish.
//
// Fish are 1 long along +x and bend from x = 0.3 back; rays are about 1.6 across; a jellyfish bell
// is 1 across with its rim at y = 0 and its tentacles hanging below. The app scales them.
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
  tube,
} from './sculpt.mjs';

const up = (v) => Math.cos(v * TAU);
const dark = hex('#10151c');

/** Overlapping scales: a shade per scale and a groove round each. */
const scales = (p, k) => {
  const d = cells(p[0] * k, p[1] * k * 1.25, p[2] * k);
  return {
    shade: 0.9 + 0.2 * d.id - 0.12 * smooth(0.14, 0, d.d2 - d.d1),
    h: 0.004 * smooth(0, 0.25, d.d2 - d.d1),
  };
};

/** A thin fin held between two edge curves, with rays running from root to tip. */
const finPaint =
  (paint, rays = 9) =>
  ({ p, u, v }) => {
    const { c } = finAt(v);
    const ray = Math.pow(Math.abs(Math.sin((c * rays + 0.3 * u) * Math.PI)), 5);
    const q = paint({ p, u, c });
    return { c: q.map((k) => k * (0.82 + 0.26 * ray)), h: 0.003 * ray };
  };

/** Tail fin: two lobes from the peduncle, which is the `last` point of the body. */
function tailFin(m, o, last) {
  const { span, fork, x0, x1, low = 1, high = 1 } = o.tail;
  const ty = last[1];
  const th = last[2];
  for (const s of [1, -1]) {
    const k = s > 0 ? high : low;
    m.patch(
      fin(
        [
          [0, [x0 + 0.03, ty - s * 0.004, 0]],
          [0.16, [x0 + 0.03, ty + s * th * 0.95, 0]],
          [0.5, [mix(x0, x1, 0.45), ty + s * mix(th, span * k, 0.62), 0]],
          [1, [x1 - (k - 1) * 0.08, ty + s * span * k, 0]],
        ],
        [
          [0, [mix(x0, x1, 1 - fork), ty - s * 0.002, 0]],
          [0.5, [mix(x0, x1, 1 - fork * 0.55), ty + s * span * k * 0.36, 0]],
          [1, [x1 - 0.006 - (k - 1) * 0.08, ty + s * span * k * 0.985, 0]],
        ],
        [
          [0, 0.011],
          [0.4, 0.006],
          [1, 0.002],
        ],
        [0, 0, 1],
      ),
      [9, 8],
      finPaint(({ p, u, c }) => o.tail.paint({ x: p[0], y: p[1] - ty, u, c, s })),
      { tex: 0.9 },
    );
  }
}

/** A fin along the back (`s` = 1) or belly (-1): a strip from the body out to its edge. */
function finStrip(m, at, f, s) {
  const n = 7;
  const L = [];
  const T = [];
  for (let i = 0; i <= n; i++) {
    const w = i / n;
    const x = mix(f.from, f.to, w);
    const [cy, hh] = at(x);
    const rise =
      f.height *
      Math.pow(
        Math.sin(Math.PI * clamp(0.12 + 0.88 * w * (f.peak ? 0.5 / f.peak : 1), 0, 1)),
        0.7,
      ) *
      (f.shape ? f.shape(w) : 1);
    L.push([w, [x - (f.sweep ?? 0.5) * rise, cy + s * (hh * 0.94 + rise), 0]]);
    T.push([w, [x, cy + s * hh * 0.86, 0]]);
  }
  m.patch(
    fin(L, T, f.thick ?? 0.006, [0, 0, 1]),
    [12, 8],
    ({ p, u, v }) => {
      const { c } = finAt(v);
      const ray = Math.pow(Math.abs(Math.sin(u * (f.rays ?? 13) * Math.PI)), 4);
      const q = f.paint({ x: p[0], y: p[1], u, c: 1 - c });
      return { c: q.map((k) => k * (0.8 + 0.28 * ray)), h: 0.003 * ray };
    },
    { tex: 0.9 },
  );
}

/** Pectoral fins, held out from behind the gills. */
function pectorals(m, at, pc) {
  const [cy, , w] = at(pc.x);
  const y = cy + (pc.y ?? -0.02);
  m.pair(
    fin(
      [
        [0, [pc.x, y + 0.012, w * 0.92]],
        [
          0.5,
          [pc.x - pc.len * 0.35, y - pc.len * (pc.droop ?? 0.15), w + pc.len * (pc.out ?? 0.35)],
        ],
        [
          1,
          [
            pc.x - pc.len * 0.9,
            y - pc.len * (pc.droop ?? 0.15) * 1.9,
            w + pc.len * (pc.out ?? 0.35) * 1.7,
          ],
        ],
      ],
      [
        [0, [pc.x - 0.012, y - 0.02, w * 0.92]],
        [
          0.5,
          [
            pc.x - pc.len * 0.6,
            y - pc.len * ((pc.droop ?? 0.15) + (pc.broad ?? 0.3)),
            w + pc.len * (pc.out ?? 0.35) * 0.8,
          ],
        ],
        [
          1,
          [
            pc.x - pc.len * 0.95,
            y - pc.len * ((pc.droop ?? 0.15) * 1.9 + 0.05),
            w + pc.len * (pc.out ?? 0.35) * 1.65,
          ],
        ],
      ],
      pc.thick ?? 0.005,
      [0.3, 0.5, 1],
    ),
    [7, 8],
    finPaint(({ p, u, c }) => pc.paint({ x: p[0], y: p[1], u, c }), pc.rays ?? 9),
    { tex: 0.8 },
  );
}

function eyes(m, at, e) {
  const [ecy, ehh, ew] = at(e.x);
  const k = clamp((e.y - ecy) / ehh, -0.95, 0.95);
  m.pair(
    ball(e.x, e.y, ew * Math.sqrt(1 - k * k) * 0.93, e.r, e.r, e.r * 0.45),
    [6, 10],
    ({ p }) => {
      const d = Math.hypot(p[0] - e.x, p[1] - e.y) / e.r;
      const glint =
        1 - smooth(0.12, 0.2, Math.hypot(p[0] - e.x - e.r * 0.22, p[1] - e.y - e.r * 0.25) / e.r);
      const c = mix3(hex('#05070a'), e.iris, smooth(0.42, 0.5, d));
      return { c: mix3(mix3(c, dark, smooth(0.82, 0.95, d)), [1, 1, 1], glint) };
    },
    { tex: 1.3 },
  );
}

/**
 * A bony fish. `body` lists [x, centre height, half height, half width] from the snout back;
 * `tail` = { span, fork, x0, x1 }; `dorsal` and `anal` are { from, to, height, spike, sweep }.
 */
function fish(pack, name, o) {
  const m = pack.model(name);
  const shape = curve(o.body.map(([x, y, h, w]) => [-x, [y, h, w]]));
  const at = (x) => shape(-x);
  const first = o.body[0];
  const last = o.body.at(-1);
  m.patch(
    hull([
      [first[0] + 0.006, first[1], first[2] * 0.25, first[3] * 0.25],
      ...o.body,
      [last[0] - 0.012, last[1], last[2] * 0.3, last[3] * 0.3],
    ]),
    o.seg ?? [18, 14],
    ({ p, v }) => {
      const [x, y] = p;
      const [cy, hh] = at(clamp(x, last[0], first[0]));
      const t = clamp((y - cy) / Math.max(hh, 1e-3), -1, 1);
      const s = o.scales === 0 ? { shade: 1, h: 0 } : scales(p, o.scales ?? 60);
      let c = o.paint({ x, y, t, p, v }).map((k) => k * s.shade);
      const gill =
        band(Math.hypot(x - o.gill[0], (y - cy) * 0.75), o.gill[1], 0.002, 0.007) *
        (x < o.gill[0] - 0.02 ? 1 : 0);
      const mouthY = first[1] + (o.mouth?.y ?? -0.004) - (first[0] - x) * (o.mouth?.drop ?? 0.25);
      const mouth = x > first[0] - (o.mouth?.len ?? 0.035) ? band(y, mouthY, 0.0018, 0.004) : 0;
      c = mix3(c, dark, clamp(0.4 * gill + 0.85 * mouth));
      return { c, h: s.h - 0.006 * gill - 0.004 * mouth };
    },
    { tex: o.tex ?? 1.3 },
  );
  tailFin(m, o, last);
  for (const f of o.back ?? []) finStrip(m, at, f, 1);
  for (const f of o.belly ?? []) finStrip(m, at, f, -1);
  if (o.pectoral) pectorals(m, at, o.pectoral);
  eyes(m, at, o.eye);
  return m;
}

const wave = (x, k, a) => a * Math.sin(x * k);

function reefFish(pack) {
  // Clownfish: orange with three white bars edged in black.
  {
    const orange = hex('#f0701a');
    const deep = hex('#c9460d');
    const bars = (x, y) => {
      const at = [
        [0.27 + 0.5 * y * y, 0.034],
        [0.015 + 0.09 * Math.cos(y * 11), 0.045],
        [-0.265, 0.024],
      ];
      let white = 0;
      let edge = 0;
      for (const [c, w] of at) {
        white = Math.max(white, band(x, c, w, 0.006));
        edge = Math.max(edge, band(x, c, w + 0.014, 0.006));
      }
      return { white, edge };
    };
    const rim = ({ c, u, y }) =>
      mix3(mix3(orange, hex('#fdf6ea'), 0 * y), dark, smooth(0.72, 0.86, Math.max(c, 0.9 * u)));
    const strip = ({ c }) => mix3(orange, dark, smooth(0.62, 0.78, c));
    fish(pack, 'reef-clown', {
      body: [
        [0.44, 0, 0.03, 0.03],
        [0.4, 0.004, 0.075, 0.055],
        [0.3, 0.008, 0.135, 0.085],
        [0.12, 0.004, 0.172, 0.096],
        [-0.06, 0, 0.158, 0.082],
        [-0.2, 0, 0.105, 0.05],
        [-0.29, 0, 0.066, 0.024],
        [-0.32, 0, 0.06, 0.016],
      ],
      gill: [0.32, 0.1],
      mouth: { y: -0.012 },
      paint: ({ x, y, t }) => {
        const b = bars(x, y);
        let c = mix3(orange, deep, smooth(0.2, 1, t) * 0.6);
        c = mix3(c, hex('#f7a24a'), smooth(-0.3, -1, t) * 0.7);
        c = mix3(c, dark, b.edge);
        return mix3(c, hex('#f8f5ee'), b.white);
      },
      tail: {
        span: 0.105,
        fork: 0.02,
        x0: -0.31,
        x1: -0.49,
        paint: ({ x, y }) =>
          mix3(orange, dark, smooth(0.075, 0.095, Math.hypot((x + 0.36) * 0.66, y))),
      },
      back: [
        {
          from: 0.24,
          to: -0.24,
          height: 0.062,
          shape: (w) => 1 - 0.35 * band(w, 0.52, 0.03, 0.12),
          paint: strip,
        },
      ],
      belly: [{ from: -0.06, to: -0.24, height: 0.06, rays: 8, paint: strip }],
      pectoral: { x: 0.2, y: -0.03, len: 0.15, broad: 0.55, out: 0.5, paint: rim },
      eye: { x: 0.345, y: 0.034, r: 0.026, iris: hex('#d8762a') },
    });
  }
  // Blue tang: royal blue with a black palette mark and a yellow tail.
  {
    const blue = hex('#1f5fd8');
    const yellow = hex('#f6cf1e');
    const mark = (x, y) => {
      const outer = 1 - smooth(0.98, 1.04, Math.hypot((x + 0.02) / 0.31, (y - 0.035) / 0.115));
      const hole = 1 - smooth(0.95, 1.06, Math.hypot((x + 0.03) / 0.15, (y - 0.0) / 0.045));
      return clamp(outer - hole);
    };
    fish(pack, 'reef-tang', {
      body: [
        [0.44, -0.01, 0.022, 0.018],
        [0.4, 0, 0.07, 0.032],
        [0.3, 0.008, 0.15, 0.052],
        [0.1, 0.006, 0.195, 0.06],
        [-0.1, 0, 0.165, 0.048],
        [-0.24, 0, 0.09, 0.028],
        [-0.32, 0, 0.038, 0.014],
        [-0.34, 0, 0.036, 0.012],
      ],
      gill: [0.3, 0.09],
      scales: 90,
      paint: ({ x, y, t }) => {
        let c = mix3(blue, hex('#4d8cf2'), smooth(0, -0.9, t) * 0.6);
        c = mix3(c, hex('#0b1230'), mark(x, y));
        return mix3(c, yellow, smooth(-0.24, -0.33, x + 0.35 * Math.abs(y)));
      },
      tail: {
        span: 0.15,
        fork: 0.42,
        x0: -0.33,
        x1: -0.49,
        paint: ({ y }) => mix3(yellow, hex('#0b1230'), smooth(0.1, 0.135, Math.abs(y))),
      },
      back: [
        {
          from: 0.27,
          to: -0.29,
          height: 0.055,
          peak: 0.5,
          rays: 22,
          paint: ({ c }) => mix3(blue, hex('#0b1230'), smooth(0.6, 0.85, c)),
        },
      ],
      belly: [
        {
          from: 0.02,
          to: -0.29,
          height: 0.05,
          rays: 16,
          paint: ({ c }) => mix3(blue, hex('#0b1230'), smooth(0.6, 0.85, c)),
        },
      ],
      pectoral: {
        x: 0.21,
        y: -0.02,
        len: 0.14,
        broad: 0.35,
        paint: ({ u }) => mix3(blue, yellow, smooth(0.35, 0.6, u)),
      },
      eye: { x: 0.335, y: 0.045, r: 0.019, iris: hex('#e8c84a') },
    });
  }
  // Queen angelfish: blue and gold, with trailing fins and a spotted crown.
  {
    const gold = hex('#f3c62a');
    const teal = hex('#1e8fb8');
    const trail = ({ c, x }) =>
      mix3(mix3(teal, hex('#2a62c9'), c), gold, smooth(-0.25, -0.45, x) * 0.9);
    fish(pack, 'reef-angel', {
      body: [
        [0.43, -0.012, 0.024, 0.02],
        [0.39, -0.002, 0.08, 0.036],
        [0.3, 0.012, 0.165, 0.056],
        [0.12, 0.014, 0.225, 0.064],
        [-0.06, 0.006, 0.205, 0.052],
        [-0.2, 0, 0.12, 0.03],
        [-0.27, 0, 0.066, 0.018],
        [-0.3, 0, 0.06, 0.013],
      ],
      gill: [0.28, 0.1],
      scales: 46,
      paint: ({ x, y, t, p }) => {
        const d = cells(p[0] * 46, p[1] * 57, p[2] * 46);
        let c = mix3(teal, hex('#46b7a5'), smooth(0.2, -0.8, t) * 0.7);
        c = mix3(c, gold, smooth(0.42, 0.3, d.d1) * 0.75 * smooth(0.3, 0.1, x));
        c = mix3(c, gold, smooth(0.33, 0.38, x) * smooth(0.05, -0.02, y));
        const crown = 1 - smooth(0.024, 0.03, Math.hypot(x - 0.2, y - 0.215));
        return mix3(
          c,
          hex('#122a63'),
          clamp(crown + band(x, 0.255 - 0.4 * y * y, 0.006, 0.012) * 0.8),
        );
      },
      tail: {
        span: 0.12,
        fork: 0.03,
        x0: -0.29,
        x1: -0.49,
        paint: ({ x }) => mix3(gold, hex('#e99a1c'), smooth(-0.42, -0.49, x)),
      },
      back: [
        {
          from: 0.22,
          to: -0.22,
          height: 0.14,
          sweep: 1.1,
          shape: (w) => 0.35 + 0.95 * w,
          rays: 18,
          paint: trail,
        },
      ],
      belly: [
        {
          from: 0.02,
          to: -0.22,
          height: 0.15,
          sweep: 1.05,
          shape: (w) => 0.4 + 0.9 * w,
          rays: 14,
          paint: trail,
        },
      ],
      pectoral: {
        x: 0.2,
        y: -0.03,
        len: 0.15,
        broad: 0.45,
        paint: ({ u }) => mix3(gold, hex('#e2ad1a'), u),
      },
      eye: { x: 0.325, y: 0.045, r: 0.02, iris: hex('#e3b020') },
    });
  }
  // Threadfin butterflyfish: white and yellow with chevron pinstripes.
  {
    const white = hex('#f3f3ee');
    const yellow = hex('#f5cc22');
    fish(pack, 'reef-butterfly', {
      body: [
        [0.47, -0.022, 0.014, 0.012],
        [0.42, -0.016, 0.028, 0.022],
        [0.35, 0.0, 0.1, 0.038],
        [0.22, 0.012, 0.19, 0.052],
        [0.04, 0.012, 0.225, 0.055],
        [-0.12, 0.004, 0.185, 0.044],
        [-0.24, 0, 0.09, 0.024],
        [-0.3, 0, 0.045, 0.013],
        [-0.32, 0, 0.042, 0.011],
      ],
      gill: [0.27, 0.085],
      scales: 55,
      paint: ({ x, y }) => {
        const s1 =
          band(((((x + y) * 17) % 1) + 1) % 1, 0.5, 0.09, 0.08) * smooth(-0.02, 0.05, y + 0.5 * x);
        const s2 =
          band(((((x - y) * 17) % 1) + 1) % 1, 0.5, 0.09, 0.08) * smooth(0.05, -0.02, y + 0.5 * x);
        let c = mix3(white, hex('#5a6470'), 0.75 * Math.max(s1, s2) * smooth(0.27, 0.2, x));
        c = mix3(c, yellow, smooth(-0.08, -0.24, x));
        return mix3(c, dark, band(x, 0.345 - 0.3 * Math.abs(y), 0.017, 0.006));
      },
      tail: {
        span: 0.1,
        fork: 0.03,
        x0: -0.31,
        x1: -0.48,
        paint: ({ x }) => mix3(yellow, dark, band(x, -0.435, 0.006, 0.006)),
      },
      back: [
        {
          from: 0.2,
          to: -0.24,
          height: 0.08,
          sweep: 0.8,
          rays: 19,
          shape: (w) => 0.7 + 0.5 * w,
          paint: ({ x, c }) =>
            mix3(
              mix3(white, yellow, smooth(0.08, -0.08, x)),
              dark,
              smooth(0.8, 0.95, c) * smooth(-0.02, -0.1, x),
            ),
        },
      ],
      belly: [
        {
          from: -0.02,
          to: -0.24,
          height: 0.08,
          sweep: 0.8,
          rays: 13,
          paint: ({ c }) => mix3(yellow, dark, smooth(0.85, 0.96, c)),
        },
      ],
      pectoral: { x: 0.18, y: -0.03, len: 0.13, broad: 0.4, paint: () => hex('#f1ecd0') },
      eye: { x: 0.35, y: 0.032, r: 0.019, iris: hex('#2a2620') },
    });
  }
  // Parrotfish: turquoise and pink with a beak.
  {
    const teal = hex('#23a89a');
    const pink = hex('#e8668a');
    const edge = ({ c }) =>
      mix3(mix3(pink, hex('#f2a45e'), smooth(0.3, 0.5, c)), hex('#1f7fd0'), smooth(0.68, 0.8, c));
    fish(pack, 'reef-parrot', {
      body: [
        [0.46, -0.004, 0.036, 0.032],
        [0.42, 0.002, 0.07, 0.05],
        [0.32, 0.006, 0.112, 0.07],
        [0.12, 0.004, 0.138, 0.078],
        [-0.08, 0, 0.12, 0.062],
        [-0.24, 0, 0.074, 0.034],
        [-0.32, 0, 0.056, 0.02],
        [-0.34, 0, 0.055, 0.016],
      ],
      gill: [0.33, 0.1],
      scales: 34,
      mouth: { y: -0.004, len: 0.045, drop: 0.05 },
      paint: ({ x, y, t, p }) => {
        const d = cells(p[0] * 34, p[1] * 42.5, p[2] * 34);
        let c = mix3(teal, hex('#3f7fd6'), smooth(0.1, 0.9, t) * 0.7);
        c = mix3(c, pink, smooth(0.22, 0.05, d.d2 - d.d1) * 0.7 * smooth(0.36, 0.28, x));
        c = mix3(c, hex('#7fd8a8'), smooth(-0.35, -0.95, t) * 0.7);
        c = mix3(
          c,
          pink,
          clamp(
            band(y - 0.02, 0.05 * (x - 0.36) * 8, 0.006, 0.006) +
              band(y + 0.03, -0.1 * (x - 0.3), 0.007, 0.006),
          ) * smooth(0.24, 0.3, x),
        );
        return mix3(c, hex('#e9f1e4'), smooth(0.425, 0.44, x));
      },
      tail: {
        span: 0.12,
        fork: 0.18,
        x0: -0.33,
        x1: -0.49,
        high: 1,
        paint: ({ x, y }) =>
          mix3(
            mix3(teal, pink, band(Math.abs(y), 0.075, 0.012, 0.01)),
            hex('#2b6fd0'),
            smooth(-0.44, -0.48, x),
          ),
      },
      back: [
        {
          from: 0.26,
          to: -0.27,
          height: 0.048,
          rays: 20,
          sweep: 0.3,
          shape: () => 1.1,
          paint: edge,
        },
      ],
      belly: [{ from: -0.04, to: -0.27, height: 0.044, rays: 11, sweep: 0.3, paint: edge }],
      pectoral: {
        x: 0.22,
        y: -0.014,
        len: 0.16,
        broad: 0.35,
        out: 0.5,
        paint: ({ u, c }) =>
          mix3(mix3(teal, pink, smooth(0.35, 0.2, c)), hex('#2b6fd0'), smooth(0.7, 0.95, u)),
      },
      eye: { x: 0.36, y: 0.045, r: 0.018, iris: hex('#e89a3a') },
    });
  }
  // Grouper: big-headed, brown and mottled.
  {
    const base = hex('#8a6a4c');
    const blot = (p, k) => smooth(0.48, 0.6, fbm(p[0] * k, p[1] * k, p[2] * k + 4, 3));
    const f = ({ x, y, c }) =>
      mix3(
        mix3(base, hex('#4a3626'), blot([x, y, 0], 16) * 0.8),
        hex('#d8c4a0'),
        smooth(0.88, 0.96, c) * 0.6,
      );
    fish(pack, 'reef-grouper', {
      body: [
        [0.46, -0.03, 0.03, 0.045],
        [0.42, -0.02, 0.07, 0.072],
        [0.32, 0, 0.12, 0.096],
        [0.14, 0.006, 0.148, 0.1],
        [-0.06, 0, 0.128, 0.078],
        [-0.24, 0, 0.076, 0.04],
        [-0.33, 0, 0.056, 0.022],
        [-0.35, 0, 0.055, 0.018],
      ],
      gill: [0.34, 0.14],
      scales: 78,
      mouth: { y: -0.012, len: 0.1, drop: 0.5 },
      paint: ({ x, t, p }) => {
        let c = mix3(base, hex('#cbb392'), smooth(-0.2, -0.95, t) * 0.85);
        c = mix3(c, hex('#4a3626'), blot(p, 13) * 0.8 * smooth(-0.9, 0, t));
        c = mix3(
          c,
          hex('#4a3626'),
          band((((x * 7.2 + 0.1) % 1) + 1) % 1, 0.5, 0.16, 0.12) * 0.35 * smooth(-0.4, 0.2, t),
        );
        const d = cells(p[0] * 62, p[1] * 62, p[2] * 62);
        return mix3(c, hex('#c9502c'), smooth(0.22, 0.14, d.d1) * (d.id > 0.35 ? 0.8 : 0));
      },
      tail: {
        span: 0.105,
        fork: 0.0,
        x0: -0.34,
        x1: -0.49,
        paint: ({ x, y }) => f({ x, y, c: smooth(-0.4, -0.49, x) }),
      },
      back: [
        {
          from: 0.24,
          to: -0.28,
          height: 0.066,
          rays: 17,
          sweep: 0.35,
          shape: (w) => 0.85 + 0.35 * smooth(0.45, 0.75, w),
          paint: f,
        },
      ],
      belly: [{ from: -0.06, to: -0.27, height: 0.066, rays: 9, paint: f }],
      pectoral: { x: 0.2, y: -0.06, len: 0.17, broad: 0.6, out: 0.55, paint: f },
      eye: { x: 0.345, y: 0.055, r: 0.021, iris: hex('#c8a14a') },
    });
  }
}

function shoalers(pack) {
  const silver = hex('#dfe8ec');
  // Sardine: blue-green back, silver flanks and a row of spots.
  fish(pack, 'bait-sardine', {
    seg: [13, 10],
    body: [
      [0.47, 0, 0.016, 0.012],
      [0.42, -0.002, 0.04, 0.025],
      [0.3, -0.004, 0.07, 0.036],
      [0.1, -0.006, 0.082, 0.04],
      [-0.12, -0.004, 0.062, 0.03],
      [-0.28, 0, 0.032, 0.016],
      [-0.34, 0, 0.02, 0.009],
      [-0.36, 0, 0.018, 0.007],
    ],
    gill: [0.36, 0.09],
    scales: 85,
    paint: ({ x, y, t }) => {
      let c = mix3(silver, hex('#f7fafa'), smooth(-0.2, -0.8, t));
      c = mix3(c, hex('#3f8fb0'), smooth(0.25, 0.5, t));
      c = mix3(c, hex('#143f5e'), smooth(0.55, 0.9, t));
      const spot =
        1 - smooth(0.006, 0.01, Math.hypot(((((x * 14) % 1) + 1) % 1) / 14 - 0.036, y - 0.016));
      return mix3(c, hex('#1a3a50'), spot * smooth(0.32, 0.28, x) * smooth(-0.2, -0.1, x) * 0.85);
    },
    tail: {
      span: 0.105,
      fork: 0.72,
      x0: -0.35,
      x1: -0.5,
      paint: ({ x }) => mix3(hex('#a8bcc4'), hex('#4a6470'), smooth(-0.42, -0.5, x)),
    },
    back: [{ from: 0.08, to: -0.06, height: 0.05, rays: 9, paint: () => hex('#8fa9b4') }],
    belly: [{ from: -0.18, to: -0.29, height: 0.02, rays: 7, paint: () => hex('#c4d2d8') }],
    pectoral: { x: 0.3, y: -0.045, len: 0.09, paint: () => hex('#c4d2d8') },
    eye: { x: 0.4, y: 0.008, r: 0.017, iris: hex('#e9edf0') },
  });
  // Yellowtail fusilier: blue with a yellow back and tail.
  fish(pack, 'bait-fusilier', {
    seg: [13, 10],
    body: [
      [0.46, 0, 0.018, 0.015],
      [0.41, 0.002, 0.05, 0.03],
      [0.28, 0.004, 0.092, 0.045],
      [0.08, 0.002, 0.108, 0.05],
      [-0.12, 0, 0.082, 0.038],
      [-0.27, 0, 0.042, 0.018],
      [-0.33, 0, 0.024, 0.01],
      [-0.35, 0, 0.022, 0.008],
    ],
    gill: [0.34, 0.08],
    scales: 75,
    paint: ({ x, t }) => {
      const line = t - (0.15 + 0.9 * (0.25 - x));
      let c = mix3(hex('#3f8fe0'), hex('#d5ecf7'), smooth(-0.15, -0.9, t));
      c = mix3(c, hex('#7ec8f2'), band(t, -0.1, 0.05, 0.12) * 0.6);
      return mix3(c, hex('#f4cf2a'), Math.max(smooth(0.0, 0.18, line), smooth(-0.2, -0.3, x)));
    },
    tail: { span: 0.12, fork: 0.7, x0: -0.34, x1: -0.5, paint: () => hex('#f3cb24') },
    back: [
      {
        from: 0.18,
        to: -0.24,
        height: 0.04,
        rays: 16,
        shape: (w) => 1.2 - 0.6 * w,
        paint: () => hex('#e9c42c'),
      },
    ],
    belly: [{ from: -0.08, to: -0.25, height: 0.034, rays: 9, paint: () => hex('#a9cfe6') }],
    pectoral: { x: 0.25, y: -0.02, len: 0.11, paint: () => hex('#a9cfe6') },
    eye: { x: 0.375, y: 0.018, r: 0.018, iris: hex('#e8edf0') },
  });
  // Bluefin tuna: a barrel with a lunate tail and yellow finlets.
  const m = fish(pack, 'tuna-bluefin', {
    body: [
      [0.48, -0.004, 0.012, 0.012],
      [0.44, -0.003, 0.05, 0.042],
      [0.33, 0, 0.108, 0.082],
      [0.14, 0, 0.138, 0.098],
      [-0.04, 0, 0.118, 0.078],
      [-0.22, 0, 0.062, 0.036],
      [-0.34, 0, 0.022, 0.016],
      [-0.4, 0, 0.012, 0.016],
    ],
    gill: [0.31, 0.1],
    scales: 0,
    paint: ({ x, t, p }) => {
      const f = 0.94 + 0.12 * fbm(p[0] * 40, p[1] * 40, p[2] * 40);
      let c = mix3(hex('#cfd9dd'), hex('#f2f5f4'), smooth(-0.2, -0.85, t));
      c = mix3(c, hex('#5d87a0'), smooth(0.05, 0.3, t));
      c = mix3(c, hex('#0f2947'), smooth(0.3, 0.62, t));
      c = mix3(
        c,
        white3,
        band((((x * 13) % 1) + 1) % 1, 0.5, 0.05, 0.08) * 0.25 * smooth(0.1, -0.2, t),
      );
      return c.map((k) => k * f);
    },
    tail: { span: 0.17, fork: 0.86, x0: -0.39, x1: -0.5, paint: () => hex('#2b3a4c') },
    back: [
      { from: 0.16, to: 0.0, height: 0.055, rays: 9, paint: () => hex('#33475c') },
      {
        from: -0.01,
        to: -0.09,
        height: 0.1,
        sweep: 0.75,
        rays: 6,
        paint: ({ c }) => mix3(hex('#3a4a56'), hex('#b0902c'), c * 0.6),
      },
    ],
    belly: [
      {
        from: -0.05,
        to: -0.12,
        height: 0.1,
        sweep: 0.75,
        rays: 6,
        paint: ({ c }) => mix3(hex('#8a98a0'), hex('#b0902c'), c * 0.6),
      },
    ],
    pectoral: {
      x: 0.23,
      y: -0.004,
      len: 0.15,
      broad: 0.12,
      out: 0.35,
      paint: () => hex('#24384f'),
    },
    eye: { x: 0.4, y: 0.012, r: 0.017, iris: hex('#cfd8dc') },
  });
  for (const s of [1, -1])
    for (let i = 0; i < 6; i++) {
      const x = -0.14 - i * 0.036;
      const y = s * mix(0.082, 0.02, i / 5.5);
      m.patch(
        fin(
          [
            [0, [x + 0.008, y * 0.9, 0]],
            [1, [x - 0.016, y + s * 0.022, 0]],
          ],
          [
            [0, [x - 0.01, y * 0.86, 0]],
            [1, [x - 0.02, y + s * 0.02, 0]],
          ],
          0.004,
          [0, 0, 1],
        ),
        [4, 5],
        () => ({ c: hex('#e8c01e') }),
        { share: 'finlet', tex: 0.6 },
      );
    }
  // Great barracuda: long, silver, with dark blotches and an underbite.
  fish(pack, 'tuna-barracuda', {
    body: [
      [0.49, -0.012, 0.01, 0.008],
      [0.44, -0.008, 0.026, 0.018],
      [0.34, -0.002, 0.046, 0.034],
      [0.2, 0, 0.056, 0.044],
      [0.0, 0, 0.058, 0.046],
      [-0.18, 0, 0.049, 0.036],
      [-0.32, 0, 0.032, 0.02],
      [-0.37, 0, 0.028, 0.013],
      [-0.38, 0, 0.027, 0.011],
    ],
    gill: [0.32, 0.07],
    scales: 95,
    mouth: { y: -0.006, len: 0.12, drop: 0.12 },
    paint: ({ x, t, p }) => {
      let c = mix3(hex('#cdd7d8'), hex('#f4f6f3'), smooth(-0.1, -0.8, t));
      c = mix3(c, hex('#5b7078'), smooth(0.3, 0.75, t));
      const barsUp =
        band((((x * 24 + wave(t, 2, 0.12)) % 1) + 1) % 1, 0.5, 0.14, 0.12) * smooth(0.05, 0.4, t);
      const blot =
        smooth(0.6, 0.68, noise(p[0] * 24, 2.5, 3)) *
        band(t, -0.25, 0.25, 0.2) *
        smooth(0.12, 0, x);
      return mix3(c, hex('#22303a'), clamp(0.45 * barsUp + 0.85 * blot));
    },
    tail: {
      span: 0.095,
      fork: 0.5,
      x0: -0.37,
      x1: -0.5,
      paint: ({ x, y }) =>
        mix3(
          hex('#26333c'),
          hex('#c8d0d0'),
          smooth(0.075, 0.09, Math.abs(y)) * smooth(-0.44, -0.48, x),
        ),
    },
    back: [
      { from: 0.1, to: 0.02, height: 0.042, rays: 5, paint: () => hex('#4e626b') },
      {
        from: -0.16,
        to: -0.25,
        height: 0.05,
        rays: 7,
        paint: ({ c }) => mix3(hex('#4e626b'), hex('#1f2a32'), c),
      },
    ],
    belly: [{ from: -0.17, to: -0.25, height: 0.048, rays: 7, paint: () => hex('#55666e') }],
    pectoral: { x: 0.26, y: -0.014, len: 0.08, paint: () => hex('#7d9098') },
    eye: { x: 0.375, y: 0.016, r: 0.013, iris: hex('#e6e2c8') },
  });
}
const white3 = [1, 1, 1];

/** Sharks: rough skin, five gill slits, a mouth underneath and stiff fins. */
function shark(pack, name, { back, belly, tips, hammer }) {
  const body = hammer
    ? [
        [0.47, 0.0, 0.016, 0.05],
        [0.43, 0.0, 0.03, 0.056],
        [0.34, 0.002, 0.05, 0.052],
        [0.2, 0.004, 0.082, 0.07],
        [0.06, 0.004, 0.088, 0.074],
        [-0.12, 0, 0.062, 0.05],
        [-0.28, 0, 0.032, 0.025],
        [-0.36, 0.002, 0.02, 0.016],
        [-0.39, 0.006, 0.018, 0.012],
      ]
    : [
        [0.49, 0.004, 0.012, 0.016],
        [0.45, 0.002, 0.034, 0.04],
        [0.36, 0.002, 0.06, 0.064],
        [0.2, 0.004, 0.086, 0.078],
        [0.06, 0.004, 0.088, 0.076],
        [-0.12, 0, 0.062, 0.05],
        [-0.28, 0, 0.032, 0.025],
        [-0.36, 0.002, 0.02, 0.016],
        [-0.39, 0.006, 0.018, 0.012],
      ];
  const tip = (c, u) => mix3(c, tips ?? c, smooth(0.72, 0.86, u));
  const grain = (p) => 0.93 + 0.14 * noise(p[0] * 260, p[1] * 260, p[2] * 260);
  const m = fish(pack, name, {
    seg: [20, 14],
    body,
    gill: [9, 0],
    scales: 0,
    mouth: { y: -9 },
    paint: ({ x, y, t, p }) => {
      const edge = 0.02 + 0.14 * (fbm(x * 9, t * 2, 3) - 0.5);
      let c = mix3(belly, back, smooth(edge - 0.16, edge + 0.12, t));
      c = c.map((k) => k * grain(p) * (0.95 + 0.1 * fbm(x * 14, y * 14, p[2] * 14)));
      let slits = 0;
      for (let i = 0; i < 5; i++)
        slits += band(x, 0.275 - i * 0.017 + 0.1 * (y - 0.01) * 0.6, 0.0014, 0.003);
      slits *= band(y, -0.004, 0.022, 0.012) * (Math.abs(p[2]) > 0.03 ? 1 : 0);
      const mouth =
        t < -0.25
          ? band(Math.hypot((x - 0.355) * 1.1, p[2]), 0.046, 0.0022, 0.004) * (x > 0.35 ? 1 : 0)
          : 0;
      return mix3(c, hex('#1b1f24'), clamp(0.75 * slits + 0.8 * mouth));
    },
    tail: {
      span: 0.105,
      fork: 0.72,
      x0: -0.385,
      x1: -0.49,
      high: 1.6,
      low: 0.95,
      paint: ({ u, s }) => tip(mix3(back, belly, s < 0 ? 0.25 : 0), u),
    },
    pectoral: {
      x: 0.2,
      y: -0.045,
      len: 0.2,
      broad: 0.22,
      out: 0.72,
      droop: 0.24,
      thick: 0.009,
      rays: 3,
      paint: ({ u }) => tip(back, u),
    },
    eye: hammer
      ? { x: 0.44, y: 0.004, r: 0.0001, iris: back }
      : { x: 0.405, y: 0.018, r: 0.0085, iris: hex('#c8c9b0') },
  });
  const upright = (x, y, h, c, s = 1, sweep = 0.75) =>
    m.patch(
      fin(
        [
          [0, [x, y, 0]],
          [0.5, [x - h * sweep * 0.62, y + s * h * 0.62, 0]],
          [1, [x - h * sweep * 1.12, y + s * h, 0]],
        ],
        [
          [0, [x - c, y - s * 0.012, 0]],
          [0.4, [x - c * 0.86, y + s * h * 0.28, 0]],
          [1, [x - h * sweep * 1.12 - c * 0.1, y + s * h * 0.96, 0]],
        ],
        [
          [0, 0.011],
          [0.6, 0.006],
          [1, 0.002],
        ],
        [0, 0, 1],
      ),
      [8, 8],
      ({ p, u }) => ({ c: tip(back, u).map((k) => k * grain(p)) }),
      { tex: 0.8 },
    );
  upright(0.115, 0.082, hammer ? 0.16 : 0.115, 0.115, 1, hammer ? 0.6 : 0.75);
  upright(-0.215, 0.044, 0.035, 0.05);
  upright(-0.215, -0.044, 0.035, 0.05, -1);
  if (hammer) {
    // The cephalofoil, with an eye at each end.
    m.pair(
      fin(
        [
          [0, [0.487, 0.002, -0.004]],
          [0.35, [0.482, 0.002, 0.06]],
          [0.75, [0.466, 0.002, 0.125]],
          [1, [0.438, 0.002, 0.155]],
        ],
        [
          [0, [0.405, 0.0, -0.004]],
          [0.35, [0.41, 0.0, 0.06]],
          [0.75, [0.402, 0.0, 0.13]],
          [1, [0.41, 0.0, 0.157]],
        ],
        [
          [0, 0.02],
          [0.7, 0.014],
          [1, 0.009],
        ],
        [0, 1, 0],
      ),
      [9, 10],
      ({ p, v }) => ({ c: (finAt(v).top ? back : belly).map((k) => k * grain(p)) }),
      {},
    ).pair(ball(0.428, 0.002, 0.156, 0.009, 0.009, 0.006), [5, 7], () => ({ c: hex('#0c0f12') }), {
      tex: 0.7,
    });
  }
}

function rays(pack) {
  /** `half` span, body length and how the wing's edges run. */
  const ray = (name, { lead, trail, thick, paint, body, tail, lobes }) => {
    const m = pack.model(name);
    m.pair(fin(lead, trail, thick, [0, 1, 0]), [16, 14], ({ p, v }) => paint(p, finAt(v).top), {
      tex: 1.1,
    });
    m.patch(hull(body), [16, 14], ({ p, v }) => paint(p, up(v) > 0, true), { tex: 1.1 });
    m.patch(
      tube(
        [
          [0, [tail.x, 0.005, 0]],
          [0.5, [tail.x - tail.len * 0.5, 0.02, 0]],
          [1, [tail.x - tail.len, -0.01, 0]],
        ],
        [
          [0, tail.r],
          [0.3, tail.r * 0.55],
          [1, 0.002],
        ],
      ),
      [12, 6],
      () => ({ c: tail.c }),
      { tex: 0.6 },
    );
    m.patch(
      fin(
        [
          [0, [tail.x + 0.02, 0.02, 0]],
          [1, [tail.x - 0.05, 0.075, 0]],
        ],
        [
          [0, [tail.x - 0.05, 0.012, 0]],
          [1, [tail.x - 0.075, 0.07, 0]],
        ],
        0.006,
        [0, 0, 1],
      ),
      [4, 6],
      () => ({ c: tail.c }),
      { tex: 0.6 },
    );
    lobes?.(m);
  };
  // Oceanic manta: black above with white shoulder flashes, white below.
  const ink = hex('#1c232b');
  ray('ray-manta', {
    lead: [
      [0, [0.33, 0, 0.05]],
      [0.3, [0.27, 0.01, 0.3]],
      [0.65, [0.08, 0.01, 0.6]],
      [1, [-0.2, -0.01, 0.82]],
    ],
    trail: [
      [0, [-0.36, 0, 0.03]],
      [0.25, [-0.27, 0, 0.2]],
      [0.6, [-0.16, 0, 0.5]],
      [1, [-0.225, -0.012, 0.825]],
    ],
    thick: [
      [0, 0.055],
      [0.3, 0.036],
      [0.7, 0.016],
      [1, 0.003],
    ],
    paint: ([x, y, z], top, mid) => {
      const f = 0.92 + 0.16 * fbm(x * 9, y * 9, z * 9);
      if (!top) {
        const d = cells(x * 11, z * 11, 2);
        const spot =
          smooth(0.3, 0.2, d.d1) *
          (d.id > 0.55 ? 1 : 0) *
          smooth(0.45, 0.2, Math.hypot(x + 0.08, z));
        let gills = 0;
        for (let i = 0; i < 5; i++)
          gills += band(x, 0.17 - 0.05 * i, 0.004, 0.006) * band(Math.abs(z), 0.1, 0.045, 0.01);
        const trim = smooth(0.62, 0.78, Math.abs(z) + 0.4 * Math.max(0, -x - 0.1));
        return {
          c: mix3(mix3(hex('#eceeea'), ink, clamp(spot + 0.7 * gills)), hex('#59626a'), trim).map(
            (k) => k * f,
          ),
        };
      }
      const flash =
        band(x + 0.55 * Math.abs(z), 0.27, 0.035, 0.05) * band(Math.abs(z), 0.2, 0.08, 0.06);
      return {
        c: mix3(ink, hex('#cfd5d6'), flash * 0.85).map((k) => k * f),
        h: mid ? 0 : 0.002 * f,
      };
    },
    body: [
      [0.36, 0, 0.012, 0.09, { e: 2.6 }],
      [0.33, 0, 0.034, 0.12, { e: 2.6 }],
      [0.15, 0.004, 0.07, 0.15],
      [-0.1, 0.004, 0.066, 0.12],
      [-0.3, 0, 0.034, 0.06],
      [-0.4, 0, 0.014, 0.024],
      [-0.42, 0, 0.004, 0.006],
    ],
    tail: { x: -0.4, len: 0.62, r: 0.011, c: ink },
    lobes: (m) =>
      m
        .pair(
          fin(
            [
              [0, [0.31, 0.02, 0.115]],
              [0.6, [0.42, 0.0, 0.12]],
              [1, [0.5, -0.02, 0.1]],
            ],
            [
              [0, [0.3, -0.03, 0.1]],
              [0.6, [0.4, -0.045, 0.1]],
              [1, [0.48, -0.035, 0.092]],
            ],
            0.008,
            [0, 0.1, 1],
          ),
          [6, 7],
          () => ({ c: ink }),
          { tex: 0.7 },
        )
        .pair(ball(0.3, 0.012, 0.122, 0.014, 0.014, 0.01), [5, 7], () => ({ c: hex('#07090b') }), {
          tex: 0.6,
        }),
  });
  // Spotted eagle ray: white rings and spots on dark blue, with a snout.
  const deep = hex('#24405a');
  ray('ray-eagle', {
    lead: [
      [0, [0.24, 0, 0.04]],
      [0.35, [0.18, 0.012, 0.32]],
      [0.7, [0.02, 0.01, 0.6]],
      [1, [-0.16, -0.01, 0.76]],
    ],
    trail: [
      [0, [-0.27, 0, 0.03]],
      [0.3, [-0.22, 0, 0.22]],
      [0.65, [-0.13, 0, 0.5]],
      [1, [-0.18, -0.012, 0.765]],
    ],
    thick: [
      [0, 0.06],
      [0.3, 0.036],
      [0.7, 0.014],
      [1, 0.003],
    ],
    paint: ([x, , z], top) => {
      if (!top) return { c: mix3(hex('#f0f1ec'), hex('#8c9aa4'), smooth(0.5, 0.72, Math.abs(z))) };
      const d = cells(x * 17, z * 17, 5);
      const ring = band(d.d1, 0.24, 0.05, 0.05) * (d.id > 0.35 ? 1 : 0);
      const dot = (1 - smooth(0.16, 0.24, d.d1)) * (d.id > 0.35 ? 0 : 1);
      const f = 0.92 + 0.16 * fbm(x * 12, z * 12);
      return { c: mix3(deep, hex('#eef3f2'), clamp(ring + dot) * 0.92).map((k) => k * f) };
    },
    body: [
      [0.43, -0.006, 0.008, 0.02],
      [0.41, -0.004, 0.022, 0.036],
      [0.33, 0.004, 0.045, 0.06],
      [0.24, 0.01, 0.07, 0.074],
      [0.08, 0.008, 0.075, 0.11],
      [-0.12, 0.004, 0.056, 0.09],
      [-0.26, 0, 0.026, 0.04],
      [-0.31, 0, 0.012, 0.014],
    ],
    tail: { x: -0.3, len: 0.95, r: 0.01, c: hex('#1b2a3a') },
    lobes: (m) =>
      m.pair(ball(0.29, 0.024, 0.062, 0.013, 0.013, 0.01), [5, 7], () => ({ c: hex('#07090b') }), {
        tex: 0.6,
      }),
  });
}

function jellies(pack) {
  /** A pulsing bell: outside, underside and a scalloped rim, with arms and tentacles below. */
  const bell = (m, h, paint, scallops, under) => {
    const dome = (k, t) => (u, v) => {
      const a = u * Math.PI * 0.5;
      const lap = 1 + 0.028 * smooth(0.8, 1, u) * Math.cos(v * TAU * scallops);
      const r = 0.5 * k * Math.sin(a) * lap * (1 - 0.05 * smooth(0.9, 1, u));
      return [
        r * Math.cos(v * TAU),
        h * k * Math.pow(Math.cos(a), 0.85) - t,
        r * Math.sin(v * TAU),
      ];
    };
    m.patch(dome(1, 0), [12, 28], ({ u, v }) => paint(u, v), { tex: 1.2 });
    m.patch(dome(0.93, 0.03), [7, 20], ({ u, v }) => under(u, v), { tex: 0.6, inside: true });
  };
  const arm = (m, a, r, len, w, c, seed) => {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const keys = [0, 1, 2, 3, 4, 5].map((i) => {
      const t = i / 5;
      const s = 0.035 * Math.sin(seed + t * 7) * t;
      return [t, [ca * (r + s) - sa * s, 0.14 - len * t, sa * (r + s) + ca * s]];
    });
    const side = (k) =>
      keys.map(([t, [x, y, z]]) => [
        t,
        [x + k * ca * w * (1 - 0.75 * t), y, z + k * sa * w * (1 - 0.75 * t)],
      ]);
    m.patch(
      fin(
        side(1),
        side(-1),
        0.004,
        [-sa, 0, ca],
        (u, q) => 0.035 * Math.sin(u * 34 + q * 5) * (1 - 0.6 * u),
      ),
      [22, 7],
      ({ u }) => ({ c: mix3(c, [1, 1, 1], 0.3 * (0.5 + 0.5 * Math.sin(u * 60))) }),
      { tex: 0.5, share: `arm-${m.name}` },
    );
  };
  const tentacles = (m, n, len, r, c, thick) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + 0.12;
      const l = len * (0.7 + 0.3 * Math.sin(i * 2.4) ** 2);
      m.patch(
        tube(
          [0, 0.33, 0.66, 1].map((t) => [
            t,
            [
              r * Math.cos(a) * (1 - 0.15 * t) + 0.03 * Math.sin(t * 5 + i),
              0.015 - l * t,
              r * Math.sin(a) * (1 - 0.15 * t) + 0.03 * Math.cos(t * 4 + i * 1.7),
            ],
          ]),
          [
            [0, thick],
            [1, thick * 0.35],
          ],
        ),
        [7, 4],
        ({ u }) => ({ c: mix3(c, [1, 1, 1], 0.35 * band((u * 22) % 1, 0.5, 0.15, 0.2)) }),
        { tex: 0.35, share: `thread-${m.name}` },
      );
    }
  };
  {
    // Moon jelly: a clear saucer with four horseshoe rings.
    const m = pack.model('jelly-moon');
    const skin = (u, v) => {
      let ring = 0;
      for (let k = 0; k < 4; k++) {
        const a = (k + 0.5) * (TAU / 4);
        const x = u * Math.cos(v * TAU) - 0.3 * Math.cos(a);
        const y = u * Math.sin(v * TAU) - 0.3 * Math.sin(a);
        const open = x * Math.cos(a) + y * Math.sin(a) < 0.06 ? 1 : 0.25;
        ring = Math.max(ring, band(Math.hypot(x, y), 0.125, 0.022, 0.03) * open);
      }
      const veins = Math.pow(Math.abs(Math.cos(v * TAU * 16)), 14) * smooth(0.35, 0.6, u);
      const rim = smooth(0.9, 0.98, u);
      return {
        c: mix3(
          mix3(hex('#a9c9de'), hex('#f3f8fb'), clamp(0.45 * veins + 0.7 * rim)),
          hex('#f0b3d8'),
          ring,
        ),
        h: 0.004 * ring,
      };
    };
    bell(m, 0.27, skin, 16, (u, v) => skin(u * 0.95, v));
    for (let k = 0; k < 4; k++) arm(m, (k * TAU) / 4, 0.07, 0.6, 0.05, hex('#e8d9ee'), k * 2);
    tentacles(m, 20, 0.34, 0.47, hex('#dbe8f2'), 0.006);
  }
  {
    // Compass jelly: a tall amber bell with brown V marks and long frilled arms.
    const m = pack.model('jelly-compass');
    const skin = (u, v) => {
      const w = ((v * 16) % 1) - 0.5;
      const line =
        band(Math.abs(w), 0.36 * smooth(0.25, 0.95, u), 0.03, 0.05) *
        smooth(0.24, 0.34, u) *
        smooth(0.97, 0.9, u);
      const spot = 1 - smooth(0.1, 0.15, u);
      const lobes = smooth(0.92, 0.97, u) * (0.5 + 0.5 * Math.cos(v * TAU * 32));
      const speck = noise(u * 60, v * 200) > 0.72 ? 0.35 : 0;
      return {
        c: mix3(
          mix3(hex('#f4d9a2'), hex('#fff3d6'), 0.5 * fbm(u * 6, v * 20)),
          hex('#a4521f'),
          clamp(line + spot + 0.7 * lobes + speck * 0.5),
        ),
        h: 0.004 * line,
      };
    };
    bell(m, 0.38, skin, 32, () => ({ c: hex('#e8c48a') }));
    for (let k = 0; k < 4; k++)
      arm(m, (k * TAU) / 4 + 0.4, 0.06, 1.05, 0.075, hex('#f3dcb8'), k * 1.7);
    tentacles(m, 14, 0.95, 0.47, hex('#c9793e'), 0.007);
  }
}

export function build(pack) {
  reefFish(pack);
  shoalers(pack);
  shark(pack, 'shark-reef', { back: hex('#6f7f8a'), belly: hex('#e6e9e6'), tips: hex('#23282d') });
  shark(pack, 'shark-hammerhead', { back: hex('#7a7f74'), belly: hex('#e9e8df'), hammer: true });
  rays(pack);
  jellies(pack);
}
