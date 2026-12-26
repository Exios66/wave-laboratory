// The sea floor: rocks, corals, sponges, kelp and seagrass, the animals that live among them, and
// two wrecks. Everything stands on y = 0 (or sinks a little under it).
//
// Rig: x = how far a point sways with the water, y = how much of the piece's tint it takes.
import {
  ball,
  band,
  block,
  cells,
  clamp,
  column,
  curve,
  fbm,
  fin,
  finAt,
  hex,
  hull,
  mix,
  mix3,
  move,
  noise,
  norm,
  smooth,
  TAU,
  tube,
  turn,
} from './sculpt.mjs';

const white = [1, 1, 1];
const grey = (k) => [k, k, k];

/** A small seeded generator, so a sculpture is the same every time it is built. */
const seeded = (a) => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A mound: from its top (u = 0) down past its waist; `r(dir, u, v)` scales each direction. */
const dome =
  (rx, ry, rz, r = () => 1, down = 0.62) =>
  (u, v) => {
    const a = u * Math.PI * down;
    const d = [Math.sin(a) * Math.cos(v * TAU), Math.cos(a), Math.sin(a) * Math.sin(v * TAU)];
    const k = r(d, u, v);
    return [d[0] * rx * k, d[1] * ry * k, d[2] * rz * k];
  };

const craggy =
  (seed, rough = 0.34) =>
  (d) => {
    const q = d.map((x) => x * 1.7 + seed);
    const facet = cells(q[0] * 1.3, q[1] * 1.3, q[2] * 1.3).d1;
    return 0.82 + rough * (fbm(q[0], q[1], q[2], 4) + 0.55 * facet) * 0.9;
  };

/** Weathered stone with algae on top and pink crusts in its hollows. */
const stone = (seed, base = hex('#8b867c')) => {
  return ({ p, n }) => {
    const [x, y, z] = p.map((k) => k * 2 + seed);
    const f = fbm(x * 2, y * 2, z * 2, 5);
    const crack =
      0.55 *
      smooth(0.3, 0.6, fbm(x * 0.9 + 5, y * 0.9, z * 0.9)) *
      smooth(
        0.06,
        0.0,
        cells(x * 1.1 + 0.5 * f, y * 1.1, z * 1.1 + 0.5 * f).d2 -
          cells(x * 1.1 + 0.5 * f, y * 1.1, z * 1.1 + 0.5 * f).d1,
      );
    const grain = noise(x * 26, y * 26, z * 26);
    let c = base.map((k) => k * (0.62 + 0.55 * f + 0.16 * grain) * (1 - 0.45 * crack));
    const moss = smooth(0.35, 0.8, n[1]) * smooth(0.42, 0.62, fbm(x * 3 + 9, y * 3, z * 3, 4));
    c = mix3(c, mix3(hex('#4c5a2c'), hex('#7f8a45'), grain), 0.75 * moss);
    const crust = smooth(0.58, 0.66, fbm(x * 2.4, y * 2.4 + 20, z * 2.4, 4));
    c = mix3(
      c,
      mix3(hex('#a8627a'), hex('#d49aa6'), noise(x * 14, y * 14, z * 14)),
      0.7 * crust * (1 - moss),
    );
    return { c, h: 0.035 * f - 0.03 * crack + 0.01 * grain };
  };
};

/** A crust of small coral polyps. */
const polyps = (p, k, size = 0.3) => {
  const d = cells(p[0] * k, p[1] * k, p[2] * k);
  return { cup: 1 - smooth(size * 0.5, size, d.d1), rim: band(d.d1, size, 0.05, 0.08), id: d.id };
};

function rocks(pack) {
  const boulder = (name, seed, r, colour, rough) => {
    const f = craggy(seed, rough);
    pack.model(name).patch(dome(r[0], r[1], r[2], f, 0.72), [13, 18], stone(seed, colour), {
      tex: 1.1,
      rig: [0, 1],
    });
  };
  boulder('rock-a', 3.1, [1.05, 0.95, 0.95], undefined, 0.36);
  boulder('rock-b', 11.7, [1.15, 0.72, 0.9], hex('#83807c'), 0.5);
  const encrusted = (name, seed) => {
    const r = seeded(seed * 100);
    const f = craggy(seed, 0.42);
    const m = pack
      .model(name)
      .patch(dome(1.0, 0.82, 0.9, f, 0.7), [15, 22], stone(seed), { tex: 1.5, rig: [0, 0] });
    // Corals and sponges growing on it.
    for (let i = 0; i < 9; i++) {
      const a = r() * TAU;
      const e = 0.15 + 0.75 * r();
      const d = [Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a)];
      const k = f(d);
      const at = [d[0] * k, d[1] * 0.82 * k - 0.02, d[2] * 0.9 * k];
      const s = 0.1 + 0.13 * r();
      const kind = i % 3;
      const col = [hex('#d8794a'), hex('#c9a24c'), hex('#9a5a9c')][kind];
      m.patch(
        move(
          dome(
            s,
            s * (kind === 1 ? 1.3 : 0.75),
            s,
            (q) => 0.9 + 0.25 * noise(q[0] * 3 + i, q[1] * 3, q[2] * 3),
          ),
          ...at,
        ),
        [5, 8],
        ({ p }) => {
          const q = polyps(p, 34);
          return {
            c: mix3(col, white, 0.45 * q.rim).map((c) => c * (1 - 0.45 * q.cup)),
            h: -0.012 * q.cup,
          };
        },
        { tex: 0.9, share: `${name}-crust-${kind}`, near: i > 5 },
      );
    }
  };
  encrusted('life-outcrop-a', 5.3);
  encrusted('life-outcrop-b', 21.9);
  // A bow of rock, 1 across its span (z) and about half as high; its feet are sunk.
  const path = (t) => {
    const th = t * Math.PI;
    return [0.035 * Math.sin(t * 9), -0.09 + Math.sin(th) * 0.58, -Math.cos(th) * 0.5];
  };
  const arch = (u, v) => {
    const c = path(u);
    const th = u * Math.PI;
    const a = v * TAU;
    const q = [Math.cos(a) * 1.5 + 4, u * 9, Math.sin(a) * 1.5];
    const r = (0.135 - 0.05 * Math.sin(th)) * (0.7 + 0.65 * fbm(q[0], q[1], q[2], 4));
    const s = Math.sin(a) * r;
    return [c[0] + Math.cos(a) * r * 1.15, c[1] + s * Math.sin(th), c[2] - s * Math.cos(th)];
  };
  const m = pack.model('life-arch');
  m.patch(arch, [30, 14], (o) => stone(8.8)({ ...o, p: o.p.map((k) => k * 5) }), { tex: 2.2 });
  const r = seeded(77);
  for (let i = 0; i < 12; i++) {
    const u = 0.2 + 0.6 * r();
    const at = arch(u, r());
    m.patch(
      move(dome(0.03, 0.028, 0.03), at[0], at[1] - 0.004, at[2]),
      [4, 6],
      ({ p }) => {
        const q = polyps(p, 220);
        return { c: mix3(hex('#d0804e'), white, 0.4 * q.rim).map((c) => c * (1 - 0.4 * q.cup)) };
      },
      { tex: 0.5, share: 'arch-crust', near: true },
    );
  }
}

/** Grooved brain coral: winding ridges with a pale line down each. */
const brainPaint =
  (light, groove, k = 7) =>
  ({ p }) => {
    const [x, y, z] = p.map((q) => q * k);
    const w = 1.5 * fbm(x * 0.9, y * 0.9, z * 0.9, 3);
    const s = Math.sin(
      (x + 2.2 * w) * 3 + 2.4 * Math.sin(z * 1.6 + 3 * w) + 1.7 * Math.sin(y * 2.1 + w * 4),
    );
    const ridge = smooth(-0.35, 0.45, s);
    const line = band(s, 0.9, 0.05, 0.1);
    const f = 0.85 + 0.3 * fbm(x * 0.5, y * 0.5, z * 0.5);
    return {
      c: mix3(mix3(groove, light, ridge), white, 0.25 * line).map((c) => c * f),
      h: (0.05 * ridge) / k,
    };
  };

function corals(pack) {
  // Heads about 1 in radius, for the reef's big colonies.
  pack.model('coral-brain').patch(
    dome(1, 0.86, 1, (d) => 0.95 + 0.12 * noise(d[0] * 2 + 3, d[1] * 2, d[2] * 2), 0.66),
    [11, 18],
    brainPaint(hex('#c0a95c'), hex('#6d6a38'), 8),
    { tex: 1.2 },
  );

  const branching = (name, { seed, count, levels, lean, len, r0, paint, share, tips = 1 }) => {
    const m = pack.model(name);
    const r = seeded(seed);
    const grow = (from, dir, l, r1, level) => {
      const bend = norm([dir[0] + (r() - 0.5) * 0.35, dir[1] + 0.18, dir[2] + (r() - 0.5) * 0.35]);
      const mid = from.map((x, i) => x + dir[i] * l * 0.5);
      const tip = mid.map((x, i) => x + bend[i] * l * 0.5);
      const last = level === levels;
      m.patch(
        tube(
          [
            [0, from],
            [0.5, mid],
            [1, tip],
          ],
          [
            [0, r1],
            [0.8, r1 * 0.74],
            [0.95, r1 * (last ? 0.5 * tips : 0.7)],
            [1, last ? 0.002 : r1 * 0.62],
          ],
        ),
        [last ? 4 : 3, 5],
        paint(last),
        { exact: true, tex: 0.75, share: `${share}-${last}`, near: level === levels && r() < 0.35 },
      );
      if (last) return;
      const kids = level === 1 ? 3 : 2;
      const turnBy = r() * TAU;
      for (let i = 0; i < kids; i++) {
        const a = turnBy + (i / kids) * TAU;
        const s = 0.55 + 0.35 * r();
        grow(
          tip,
          norm([bend[0] + Math.cos(a) * s, bend[1] * 0.9 + 0.1, bend[2] + Math.sin(a) * s]),
          l * (0.72 + 0.2 * r()),
          r1 * 0.76,
          level + 1,
        );
      }
    };
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + r() * 0.5;
      const o = 0.14 + 0.2 * r();
      grow(
        [Math.cos(a) * o, -0.08, Math.sin(a) * o],
        norm([Math.cos(a) * lean, 1, Math.sin(a) * lean]),
        len * (0.8 + 0.4 * r()),
        r0,
        1,
      );
    }
  };
  const skin =
    (base, pale, k) =>
    (last) =>
    ({ p, u }) => {
      const q = polyps(p, k, 0.34);
      const c = mix3(base, pale, last ? smooth(0.45, 0.95, u) : 0);
      return {
        c: mix3(c, white, 0.22 * q.rim).map((x) => x * (1 - 0.35 * q.cup)),
        h: 0.012 * q.rim,
      };
    };
  branching('coral-staghorn', {
    seed: 5,
    count: 6,
    levels: 3,
    lean: 0.85,
    len: 0.5,
    r0: 0.085,
    share: 'stag',
    paint: skin(hex('#b98a4e'), hex('#f4ead2'), 26),
  });
  branching('coral-blue', {
    seed: 19,
    count: 7,
    levels: 3,
    lean: 0.6,
    len: 0.42,
    r0: 0.075,
    share: 'blue',
    paint: skin(hex('#5568b4'), hex('#cfd8ff'), 26),
    tips: 1.3,
  });
  {
    // Pillar coral: a clump of fuzzy columns.
    const m = pack.model('coral-pillar');
    const r = seeded(31);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU * 1.9;
      const o = 0.1 + 0.07 * i;
      const h = (1.55 - 0.1 * i) * (0.75 + 0.4 * r());
      const w = 0.17 + 0.05 * r();
      const x = Math.cos(a) * o;
      const z = Math.sin(a) * o;
      m.patch(
        tube(
          [
            [0, [x, -0.1, z]],
            [0.5, [x * 1.15 + 0.03, h * 0.5, z * 1.15]],
            [1, [x * 1.3, h, z * 1.3]],
          ],
          [
            [0, w * 0.8],
            [0.35, w],
            [0.7, w * 0.88],
            [0.92, w * 0.6],
            [1, 0.004],
          ],
        ),
        [8, 8],
        ({ p }) => {
          const q = polyps(p, 22, 0.32);
          const f = 0.8 + 0.4 * fbm(p[0] * 4, p[1] * 4, p[2] * 4);
          return {
            c: mix3(hex('#a98a50'), hex('#e6d59c'), 0.7 * q.rim).map(
              (c) => c * f * (1 - 0.35 * q.cup),
            ),
            h: 0.015 * q.rim,
          };
        },
        { tex: 0.8, share: `pillar-${i % 3}` },
      );
    }
  }
  {
    // Cabbage coral: overlapping scrolled plates.
    const m = pack.model('coral-plate');
    const r = seeded(47);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU * 2.2;
      const rise = 0.12 + 0.1 * i;
      const reach = 1.05 - 0.07 * i;
      const wide = 0.95;
      const ph = r() * 9;
      const plate = (u, v) => {
        const s = (v < 0.5 ? v * 2 : 2 - v * 2) * 2 - 1;
        const side = v < 0.5 ? 1 : -1;
        const w = a + s * wide * (0.6 + 0.4 * u);
        const rad = 0.08 + reach * u * (1 - 0.18 * s * s + 0.05 * Math.sin(s * 9 + ph));
        const y =
          rise * 0.6 +
          rise * u +
          0.42 * u * u +
          0.05 * u * Math.sin(s * 7 + ph) +
          side * 0.018 * (1 - u * 0.6);
        return [Math.cos(w) * rad, y, Math.sin(w) * rad];
      };
      m.patch(
        plate,
        [6, 14],
        ({ p, u, v }) => {
          const ridge = Math.pow(Math.abs(Math.sin(((v * 2) % 1) * 34 + 2 * Math.sin(u * 5))), 2);
          const q = polyps(p, 18, 0.26);
          const c = mix3(
            mix3(hex('#7c8a4e'), hex('#b7b06a'), 0.6 * ridge),
            hex('#f0e6c0'),
            smooth(0.88, 0.99, u),
          );
          return { c: c.map((x) => x * (1 - 0.3 * q.cup) * (v < 0.5 ? 1 : 0.62)), h: 0.02 * ridge };
        },
        { tex: 0.9, share: `plate-${i % 2}` },
      );
    }
  }
  // Smaller colonies for the reef's floor.
  pack.model('life-brain').patch(
    dome(0.36, 0.28, 0.36, (d) => 0.95 + 0.14 * noise(d[0] * 2, d[1] * 2 + 7, d[2] * 2), 0.6),
    [10, 16],
    brainPaint(hex('#e8dfc0'), hex('#a09870'), 24),
    { tex: 1, rig: [0, 1] },
  );
  {
    const m = pack.model('life-table');
    const rim = (v) =>
      0.56 * (0.86 + 0.12 * Math.sin(v * TAU * 3 + 1) + 0.06 * Math.sin(v * TAU * 7));
    m.patch(
      column([
        [-0.05, 0.24, 0.24],
        [0.1, 0.14, 0.14],
        [0.26, 0.12, 0.12],
        [0.36, 0.3, 0.3],
      ]),
      [6, 9],
      ({ p }) => ({
        c: hex('#9a8f74').map((c) => c * (0.75 + 0.4 * fbm(p[0] * 12, p[1] * 12, p[2] * 12))),
      }),
      { tex: 0.5, rig: [0, 0.6] },
    );
    m.patch(
      (u, v) => {
        // Over the top to the rim, then back underneath.
        const out = u < 2 / 3 ? u * 1.5 : 3 - 3 * u;
        const top = u <= 2 / 3;
        const k = rim(v) * out;
        const lump = top ? 0.022 * Math.sin(k * 60 + v * 40) * noise(k * 30, v * 40) : 0;
        return [
          Math.cos(v * TAU) * k,
          0.4 + 0.07 * out * out + (top ? 0.02 + lump : -0.035 * (1 - out)),
          Math.sin(v * TAU) * k,
        ];
      },
      [12, 20],
      ({ p, u }) => {
        if (u > 0.68)
          return { c: hex('#756b52').map((c) => c * (0.8 + 0.3 * noise(p[0] * 30, p[2] * 30))) };
        const q = polyps(p, 34, 0.34);
        const edge = smooth(0.56, 0.65, u);
        return {
          c: mix3(mix3(hex('#cbbf98'), hex('#f3ecd2'), q.cup), white, 0.6 * edge).map(
            (c) => c * (0.72 + 0.28 * q.cup + 0.15 * edge),
          ),
          h: 0.02 * q.cup,
        };
      },
      { tex: 1.2, rig: [0, 1] },
    );
  }
  // Sea fans, thin along x.
  const fan = (name, seed, spread) => {
    const m = pack.model(name);
    const r = seeded(seed);
    const W = 0.85;
    const grow = (y, z, a, l, w, level) => {
      const b = a + (r() - 0.5) * 0.3;
      const y1 = y + Math.cos(b) * l;
      const z1 = z + Math.sin(b) * l;
      const x = 0.015 * Math.sin(z * 9 + y * 5);
      const x1 = 0.015 * Math.sin(z1 * 9 + y1 * 5);
      const last = level >= 5;
      m.patch(
        tube(
          [
            [0, [x, y, z]],
            [1, [x1, y1, z1]],
          ],
          [
            [0, w],
            [1, last ? w * 0.35 : w * 0.8],
          ],
        ),
        [2, 3],
        ({ p, u, v }) => {
          const q = noise(u * 26, v * 9, level);
          return { c: mix3(grey(0.72), white, q), h: 0 * p[0] };
        },
        {
          exact: true,
          tex: 0.5,
          share: `fan-${last}`,
          near: level >= 5,
          rig: ([, py]) => [0.85 * clamp(py / 0.85) ** 2, 1],
        },
      );
      if (last || Math.abs(z1) > W * 0.58) return;
      const n = level <= 2 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const s = n === 3 ? (i - 1) * spread * 1.25 : (i - 0.5) * spread * (1.5 - 0.12 * level);
        grow(y1, z1, b * 0.92 + s, l * (0.82 + 0.16 * r()), w * 0.72, level + 1);
      }
    };
    grow(-0.03, 0, 0, 0.16, 0.026, 1);
    m.patch(dome(0.07, 0.04, 0.07), [3, 6], () => ({ c: grey(0.6) }), {
      exact: true,
      tex: 0.4,
      rig: [0, 0.7],
    });
  };
  fan('life-fan-a', 9, 0.62);
  fan('life-fan-b', 24, 0.5);
  // Soft corals: a fleshy trunk with branches tipped in polyp clusters.
  const soft = (name, seed, tall) => {
    const m = pack.model(name);
    const r = seeded(seed);
    const flesh = ({ p, u, v }) => ({
      c: mix3(
        grey(0.7),
        white,
        0.6 * fbm(p[0] * 20, p[1] * 8, p[2] * 20) + 0.3 * Math.abs(Math.sin(v * 30 + u)),
      ),
      h: 0,
    });
    const sway = ([, y]) => [0.9 * clamp((y / tall - 0.12) / 0.88) ** 1.3, 0.75];
    m.patch(
      tube(
        [
          [0, [0, -0.04, 0]],
          [1, [0.02, tall * 0.72, 0.01]],
        ],
        [
          [0, 0.1],
          [0.3, 0.07],
          [1, 0.03],
        ],
      ),
      [5, 7],
      flesh,
      { tex: 0.7, rig: sway },
    );
    for (let i = 0; i < 20; i++) {
      const a = i * 2.4;
      const y = tall * (0.24 + 0.032 * i);
      const l = 0.3 * (1.1 - 0.03 * i) * (0.85 + 0.3 * r());
      const to = [Math.cos(a) * l, y + l * 0.75, Math.sin(a) * l];
      m.patch(
        tube(
          [
            [0, [0.01, y - 0.05, 0]],
            [0.6, [to[0] * 0.6, y + l * 0.3, to[2] * 0.6]],
            [1, to],
          ],
          [
            [0, 0.028],
            [1, 0.016],
          ],
        ),
        [3, 4],
        flesh,
        { exact: true, tex: 0.5, share: `${name}-arm`, rig: sway },
      );
      m.patch(
        move(
          dome(
            0.056,
            0.05,
            0.056,
            (d) => 0.85 + 0.5 * noise(d[0] * 2.4 + 9, d[1] * 2.4, d[2] * 2.4),
            0.95,
          ),
          ...to,
        ),
        [5, 7],
        ({ p }) => {
          const q = polyps([p[0] - to[0], p[1] - to[1], p[2] - to[2]], 62, 0.36);
          return { c: mix3(grey(0.62), white, q.cup), h: 0.012 * q.cup };
        },
        { exact: true, tex: 0.7, share: `${name}-tuft`, rig: (p) => [sway(p)[0], 1] },
      );
    }
  };
  soft('life-softcoral-a', 3, 0.62);
  soft('life-softcoral-b', 14, 0.42);
}

function sponges(pack) {
  const pore =
    (k, mouth) =>
    ({ p, u, v }) => {
      const q = polyps(p, k, 0.24);
      const rib = 0.5 + 0.5 * Math.sin(v * TAU * 9 + 2 * fbm(p[0] * 9, p[1] * 5, p[2] * 9));
      const f = 0.68 + 0.3 * rib;
      return {
        c: mix3(grey(f), grey(0.28), 0.75 * q.cup).map((c) =>
          mix(c, 1, 0.35 * smooth(mouth - 0.08, mouth, u)),
        ),
        h: 0.012 * rib - 0.012 * q.cup,
      };
    };
  /** A hollow tube: up the outside, over the lip and down inside. */
  const pipe = (m, x, z, h, r, lean, share, near = false) => {
    const wall = (u, v) => {
      const out = u <= 0.7;
      const t = out ? u / 0.7 : 1 - ((u - 0.7) / 0.3) * 0.45;
      const w =
        r *
        (0.72 + 0.34 * t + 0.05 * Math.sin(t * 9 + x * 20)) *
        (out ? 1 : 0.72) *
        (u > 0.68 && u < 0.72 ? 0.95 : 1);
      return [
        x + lean[0] * t * t + Math.cos(v * TAU) * w,
        -0.03 + (h + 0.03) * t,
        z + lean[1] * t * t + Math.sin(v * TAU) * w,
      ];
    };
    m.patch(
      wall,
      [10, 9],
      (o) => {
        const c = pore(24 / (r * 12), 0.72)(o);
        return o.u > 0.74 ? { c: grey(mix(0.5, 0.05, smooth(0.74, 0.9, o.u))) } : c;
      },
      { exact: true, tex: 0.9, rig: [0, 1], share, near },
    );
  };
  const m = pack.model('life-tube');
  const r = seeded(8);
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const o = 0.05 + 0.033 * i;
    pipe(
      m,
      Math.cos(a) * o,
      Math.sin(a) * o,
      0.82 - 0.075 * i + 0.1 * r(),
      0.075 - 0.004 * i,
      [Math.cos(a) * 0.12, Math.sin(a) * 0.12],
      `tube-${i % 2}`,
      i > 4,
    );
  }
  const b = pack.model('life-barrel');
  pipe(b, 0, 0, 0.62, 0.3, [0.02, 0], 'barrel');
  pipe(b, 0.36, 0.14, 0.34, 0.16, [0.03, 0.02], 'barrel-small');
}

function animals(pack) {
  // Sea stars: five tapering arms, painted neutral so each can be tinted.
  const star = (name, { arm, fat, n = 5, paint }) => {
    const m = pack.model(name);
    const f = (u, v) => {
      // Top half and underside in one sheet: u from the crown to the rim and back under.
      const top = u < 0.75;
      const s = top ? u / 0.75 : 1 - ((u - 0.75) / 0.25) * 0.9;
      const w = v * n - Math.floor(v * n) - 0.5; // -0.5…0.5 within an arm, 0 at its tip
      const a = (Math.floor(v * n) + 0.5 + w * mix(1, 0.62, s)) * (TAU / n);
      const lobe = Math.pow(1 - Math.abs(w) * 2, 1.25);
      const rim = mix(arm * fat, arm, lobe);
      const k = rim * s;
      const high = 0.062 * (1 - (k / arm) * 0.72) * Math.sqrt(Math.max(0, 1 - s ** 3));
      return [Math.cos(a) * k, top ? 0.012 + high : 0.004, Math.sin(a) * k];
    };
    m.patch(f, [9, n * 8], paint, { exact: true, tex: 1.3, rig: [0, 1] });
  };
  star('life-starfish', {
    arm: 0.33,
    fat: 0.32,
    paint: ({ p, u, v }) => {
      const w = Math.abs(((v * 5) % 1) - 0.5);
      const q = polyps(p, 62, 0.3);
      const c = mix3(
        mix3(grey(0.82), grey(0.55), smooth(0.1, 0.4, w)),
        white,
        0.7 * Math.max(q.cup, band(w, 0, 0.03, 0.04)),
      );
      return { c: u > 0.75 ? grey(0.8) : c, h: 0.01 * q.cup };
    },
  });
  star('life-starfish-cushion', {
    arm: 0.27,
    fat: 0.58,
    paint: ({ p, u, v }) => {
      const w = Math.abs(((v * 5) % 1) - 0.5);
      const net = cells(p[0] * 30, p[1] * 30, p[2] * 30);
      const line = smooth(0.12, 0.03, net.d2 - net.d1);
      const knob = band(w, 0, 0.05, 0.05) * smooth(0.55, 0.8, Math.sin(u * 48));
      return {
        c: mix3(mix3(grey(0.6), white, line), hex('#7a2a20'), knob),
        h: 0.012 * line + 0.02 * knob,
      };
    },
  });
  // Sea urchins.
  const spiny = (name, { count, len, r, body, spine }) => {
    const m = pack.model(name);
    m.patch(
      move(
        dome(0.13, 0.1, 0.13, () => 1, 0.7),
        0,
        0.05,
        0,
      ),
      [6, 12],
      body,
      { tex: 0.7, rig: [0, 0.6] },
    );
    for (let i = 0; i < count; i++) {
      const y = 1 - ((i + 0.5) / count) * 0.98;
      const a = i * 2.39996;
      const k = Math.sqrt(1 - y * y);
      const d = [Math.cos(a) * k, y, Math.sin(a) * k];
      const l = len * (0.8 + 0.3 * noise(i * 3.7, 1.3));
      const at = [d[0] * 0.12, 0.05 + d[1] * 0.09, d[2] * 0.12];
      m.patch(
        tube(
          [
            [0, at],
            [1, at.map((x, q) => x + d[q] * l)],
          ],
          r,
        ),
        [1, 3],
        spine,
        { exact: true, tex: 0.4, share: `${name}-spine`, rig: [0, 1], near: i % 4 !== 1 },
      );
    }
  };
  spiny('life-urchin', {
    count: 90,
    len: 0.29,
    r: [
      [0, 0.007],
      [1, 0.0012],
    ],
    body: ({ p }) => ({ c: grey(0.25 + 0.3 * noise(p[0] * 70, p[1] * 70, p[2] * 70)) }),
    spine: ({ u }) => ({ c: mix3(grey(0.45), grey(0.9), smooth(0.4, 1, u)) }),
  });
  spiny('life-urchin-pencil', {
    count: 34,
    len: 0.24,
    r: [
      [0, 0.013],
      [0.6, 0.02],
      [1, 0.013],
    ],
    body: ({ p }) => ({
      c: mix3(hex('#5a2f22'), hex('#c98a60'), noise(p[0] * 60, p[1] * 60, p[2] * 60)),
    }),
    spine: ({ u }) => ({
      c: mix3(hex('#a0563a'), hex('#f0d8c0'), band((u * 4) % 1, 0.5, 0.18, 0.1)),
    }),
  });
  // Sea cucumber.
  pack.model('life-cucumber').patch(
    (u, v) => {
      const s = 2 * u - 1;
      const k = 0.09 * Math.pow(Math.max(0, 1 - s ** 6), 0.5) * (1 + 0.06 * Math.sin(u * 26));
      const a = v * TAU;
      return [0.3 * s, 0.062 + k * 0.85 * Math.cos(a), k * Math.sin(a) + 0.05 * Math.sin(u * 4)];
    },
    [16, 11],
    ({ p, v }) => {
      const q = polyps(p, 34, 0.26);
      const belly = smooth(0.32, 0.45, Math.min(v, 1 - v));
      return {
        c: mix3(mix3(grey(0.6), grey(0.95), q.cup), grey(1), 0.5 * belly).map(
          (c) => c * (0.8 + 0.3 * fbm(p[0] * 9, p[1] * 9, p[2] * 9)),
        ),
        h: 0.025 * q.cup,
      };
    },
    { tex: 1.1, rig: [0, 1] },
  );
  {
    // Giant clam: fluted shells with a bright mantle between them.
    const m = pack.model('life-clam');
    for (const s of [1, -1]) {
      const shell = (u, v) => {
        const a = (v - 0.5) * Math.PI * 1.05;
        const flute = Math.cos(a * 9);
        const k = Math.sin(u * Math.PI * 0.5);
        const w = 0.3 * k * (1 + 0.05 * flute * k);
        return [
          Math.sin(a) * w * 1.1,
          0.02 + 0.3 * k * Math.cos(a * 0.92) * (1 + 0.07 * flute * k),
          s *
            (0.015 +
              0.17 * Math.sin(u * Math.PI * 0.8) * (0.55 + 0.45 * Math.cos(a)) +
              0.012 * flute * k),
        ];
      };
      m.patch(
        shell,
        [8, 26],
        ({ p, u, v }) => {
          const band1 = band((u * 9) % 1, 0.5, 0.1, 0.25);
          return {
            c: mix3(
              hex('#d8cfb8'),
              hex('#8c8468'),
              0.45 * band1 + 0.5 * fbm(p[0] * 14, p[1] * 14, p[2] * 14),
            ).map((c) => c * (0.75 + 0.25 * Math.cos((v - 0.5) * Math.PI * 1.05 * 9))),
            h: 0.01 * band1,
          };
        },
        { tex: 0.9, share: 'clam-shell', rig: [0, 0] },
      );
      m.patch(
        (u, v) => {
          const a = (v - 0.5) * Math.PI * 0.94;
          const e = shell(0.96, clamp(0.5 + (v - 0.5) * 0.9));
          return [
            mix(Math.sin(a) * 0.27, e[0], u),
            mix(0.24 * Math.cos(a) + 0.02, e[1] - 0.01, u) + 0.02 * Math.sin(u * Math.PI),
            mix(0.0, e[2] * 0.92, u),
          ];
        },
        [4, 22],
        ({ p, u }) => {
          const q = polyps(p, 44, 0.3);
          const c = mix3(hex('#1f6fb0'), hex('#23c2b0'), fbm(p[0] * 12, p[1] * 12, p[2] * 12 + 3));
          return {
            c: mix3(
              mix3(c, hex('#0e2c50'), q.cup * 0.8),
              hex('#c7f26a'),
              smooth(0.8, 0.95, u) * 0.8,
            ),
          };
        },
        { tex: 0.9, share: 'clam-mantle', rig: [0, 0] },
      );
    }
  }
  // Anemones: a stout column under a crown of tentacles.
  const anemone = (name, { count, len, r, tip, rise }) => {
    const m = pack.model(name);
    m.patch(
      column([
        [-0.03, 0.13, 0.13],
        [0.06, 0.105, 0.105],
        [0.17, 0.1, 0.1],
        [0.23, 0.13, 0.13],
        [0.25, 0.09, 0.09],
        [0.245, 0.002, 0.002],
      ]),
      [9, 11],
      ({ p, v }) => ({
        c: grey(0.62 + 0.25 * Math.abs(Math.sin(v * 40)) + 0.1 * noise(p[0] * 40, p[1] * 40)),
      }),
      { tex: 0.7, rig: [0, 0.75] },
    );
    for (let i = 0; i < count; i++) {
      const k = Math.sqrt((i + 0.6) / count);
      const a = i * 2.39996;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const l = len * (0.8 + 0.35 * noise(i * 1.7, 4.2));
      const out = 0.25 + 0.75 * k;
      const o = 0.105 * k;
      m.patch(
        tube(
          [
            [0, [c * o, 0.235, s * o]],
            [
              0.5,
              [
                c * (o + l * 0.4 * out),
                0.235 + l * rise * (1.05 - 0.45 * k),
                s * (o + l * 0.4 * out),
              ],
            ],
            [
              1,
              [
                c * (o + l * 0.95 * out),
                0.235 + l * rise * (1.5 - 0.95 * k),
                s * (o + l * 0.95 * out),
              ],
            ],
          ],
          r,
        ),
        [4, 3],
        tip,
        {
          exact: true,
          tex: 0.5,
          share: `${name}-arm`,
          near: i % 3 !== 0,
          rig: (_, u) => [0.95 * u * u, 1],
        },
      );
    }
  };
  anemone('life-anemone', {
    count: 64,
    len: 0.3,
    r: [
      [0, 0.013],
      [0.7, 0.01],
      [0.93, 0.009],
      [1, 0.002],
    ],
    rise: 0.72,
    tip: ({ u }) => ({ c: mix3(mix3(grey(0.6), grey(0.95), u), white, smooth(0.86, 0.93, u)) }),
  });
  anemone('life-anemone-bubble', {
    count: 44,
    len: 0.21,
    r: [
      [0, 0.013],
      [0.55, 0.014],
      [0.8, 0.03],
      [0.95, 0.02],
      [1, 0.003],
    ],
    rise: 0.85,
    tip: ({ u }) => ({ c: mix3(mix3(grey(0.55), grey(0.9), u), white, band(u, 0.86, 0.04, 0.05)) }),
  });
  {
    // Crab: a broad shell, eight jointed legs and two claws.
    const m = pack.model('life-crab');
    const shell = ({ p, n }) => {
      const f = fbm(p[0] * 26, p[1] * 26, p[2] * 26, 4);
      const q = polyps(p, 60, 0.24);
      const c = mix3(grey(0.62), white, 0.6 * f + 0.4 * q.cup);
      return { c: n[1] < -0.2 ? hex('#e8d8bc') : c, h: 0.012 * q.cup };
    };
    m.patch(
      (u, v) => {
        const p = u * Math.PI;
        const a = v * TAU;
        const e = Math.sin(p) ** 0.8;
        const teeth = 1 + 0.03 * Math.sin(a * 13) * Math.max(0, Math.cos(a));
        return [
          0.115 * e * Math.cos(a) * teeth * (1 - 0.15 * Math.abs(Math.sin(a))),
          0.085 + 0.045 * Math.cos(p) * (Math.cos(p) > 0 ? 1 : 0.7),
          0.165 * e * Math.sin(a) * teeth,
        ];
      },
      [9, 18],
      shell,
      { tex: 1.3, rig: [0, 1] },
    );
    const limb = (path, r, share, near) =>
      m.pair(
        tube(path, r),
        [6, 4],
        ({ p, u }) => ({
          c: mix3(grey(0.62), white, 0.6 * noise(p[0] * 60, p[1] * 60, p[2] * 60)).map(
            (c) => c * (1 - 0.35 * band((u * 3) % 1, 0, 0.05, 0.05)),
          ),
        }),
        { exact: true, tex: 0.6, share, rig: [0, 1], near },
      );
    for (let k = 0; k < 4; k++) {
      const a = 0.45 - 0.42 * k;
      const x = 0.055 - 0.04 * k;
      limb(
        [
          [0, [x, 0.08, 0.12]],
          [0.4, [x + a * 0.08, 0.15, 0.235]],
          [0.75, [x + a * 0.16, 0.075, 0.315]],
          [1, [x + a * 0.2, -0.005, 0.345]],
        ],
        [
          [0, 0.015],
          [0.4, 0.014],
          [0.75, 0.009],
          [1, 0.002],
        ],
        'crab-leg',
      );
    }
    limb(
      [
        [0, [0.07, 0.075, 0.11]],
        [0.55, [0.13, 0.1, 0.2]],
        [1, [0.21, 0.075, 0.15]],
      ],
      [
        [0, 0.018],
        [0.55, 0.022],
        [1, 0.026],
      ],
      'crab-arm',
    );
    m.pair(
      turn(ball(0.255, 0.075, 0.12, 0.066, 0.034, 0.027), 'y', 0.35, [0.21, 0.075, 0.15]),
      [6, 7],
      shell,
      { tex: 0.7, share: 'crab-claw', rig: [0, 1] },
    );
    m.pair(
      tube(
        [
          [0, [0.255, 0.1, 0.085]],
          [0.5, [0.315, 0.105, 0.07]],
          [1, [0.34, 0.075, 0.055]],
        ],
        [
          [0, 0.016],
          [1, 0.003],
        ],
      ),
      [4, 4],
      () => ({ c: hex('#f2e6d6') }),
      { exact: true, tex: 0.4, rig: [0, 0.2] },
    );
    m.pair(ball(0.112, 0.112, 0.035, 0.012), [4, 5], () => ({ c: hex('#0b0c0e') }), {
      exact: true,
      tex: 0.3,
      rig: [0, 0],
      near: true,
    });
  }
}

function plants(pack) {
  const H = 6.5; // UW_BLADE_H: the app bends plants over this height
  /** A leaf as a single sheet, seen from both sides. `at(t)` its midline, `w(t)` half width. */
  const leaf =
    (at, w, side, curl = () => 0) =>
    (u, v) => {
      const c = at(u);
      const s = (v - 0.5) * 2;
      const k = w(u) * s;
      const l = curl(u, s);
      return [c[0] + side[0] * k - side[2] * l, c[1] + l * 0.3, c[2] + side[2] * k + side[0] * l];
    };
  const blade =
    (dark, light, veins) =>
    ({ p, u, v }) => {
      const s = Math.abs(v - 0.5) * 2;
      const f = fbm(p[0] * 5, p[1] * 2.4, p[2] * 5, 4);
      const rib = band(s, 0, 0.07, 0.07);
      const vein = Math.pow(Math.abs(Math.sin((u * veins + s * 0.9) * Math.PI)), 8);
      const c = mix3(dark, light, clamp(0.35 + 0.5 * f + 0.3 * smooth(0.6, 1, s)));
      return {
        c: mix3(mix3(c, dark, 0.45 * vein), light, 0.5 * rib),
        h: 0.02 * rib - 0.008 * vein,
      };
    };
  {
    // Giant kelp: a stipe with a leaf and a float at every step.
    const m = pack.model('kelp-giant');
    const stem = (t) => [0.22 * Math.sin(t * 4), t * H, 0.18 * Math.sin(t * 3 + 1)];
    m.patch(
      tube(
        [0, 0.25, 0.5, 0.75, 1].map((t) => [t, stem(t)]),
        [
          [0, 0.045],
          [1, 0.015],
        ],
      ),
      [5, 3],
      ({ p }) => ({
        c: hex('#8a7a34').map((c) => c * (0.8 + 0.3 * noise(p[0] * 9, p[1] * 3, p[2] * 9))),
      }),
      { exact: true, tex: 0.4 },
    );
    for (let i = 0; i < 13; i++) {
      const t = 0.1 + i * 0.072;
      const a = i * 2.4;
      const at = stem(t);
      const l = 1.25 * (1.15 - 0.55 * Math.abs(t - 0.45));
      const c = Math.cos(a);
      const s = Math.sin(a);
      const side = norm([-s, 0, c]);
      m.patch(
        leaf(
          (u) => [at[0] + c * l * u, at[1] + l * (0.55 * u - 0.75 * u * u), at[2] + s * l * u],
          (u) => 0.15 * Math.sin(Math.PI * Math.pow(clamp(u * 0.97 + 0.03), 0.6)) + 0.004,
          side,
          (u, q) => 0.05 * Math.sin(u * 13 + q * 2) * Math.abs(q),
        ),
        [4, 2],
        blade(hex('#6b6a24'), hex('#b9ab4e'), 9),
        { exact: true, tex: 0.7, share: `kelp-leaf-${i % 2}`, near: i % 3 === 2 },
      );
    }
  }
  {
    // Ribbon kelp: broad ruffled straps from one holdfast.
    const m = pack.model('kelp-ribbon');
    for (let i = 0; i < 4; i++) {
      const a = i * 1.7 + 0.3;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const h = H * (1 - 0.13 * i);
      m.patch(
        leaf(
          (u) => [c * (0.08 + 0.95 * u * u), h * u * (1 - 0.1 * u), s * (0.08 + 0.95 * u * u)],
          (u) =>
            0.33 * Math.pow(Math.sin(Math.PI * clamp(0.04 + 0.95 * Math.pow(u, 0.75))), 0.7) + 0.01,
          [-s, 0, c],
          (u, q) => 0.13 * Math.sin(u * 21 + i * 2 + q) * q * q,
        ),
        [11, 2],
        blade(hex('#4f6a2a'), hex('#a5b052'), 24),
        { exact: true, tex: 1, share: `kelp-strap-${i % 2}` },
      );
    }
  }
  {
    // Seagrass: a tuft of narrow blades (the app squashes it to about a metre).
    const m = pack.model('seagrass');
    const r = seeded(61);
    for (let i = 0; i < 21; i++) {
      const a = i * 2.4;
      const o = 0.04 + 0.62 * Math.sqrt(r());
      const h = H * (0.6 + 0.4 * r());
      const lean = 0.15 + 0.3 * r();
      const c = Math.cos(a);
      const s = Math.sin(a);
      m.patch(
        leaf(
          (u) => [c * (o + lean * u * u), -0.1 + h * u, s * (o + lean * u * u)],
          (u) => 0.021 * (1 - 0.75 * u ** 3),
          [-s, 0, c],
        ),
        [3, 1],
        ({ u, v }) => {
          const stripe = 0.5 + 0.5 * Math.cos((v - 0.5) * TAU * 3);
          return {
            c: mix3(
              mix3(hex('#6c9c48'), hex('#b4d96c'), smooth(0, 0.7, u)),
              hex('#8a7a44'),
              0.7 * smooth(0.85, 1, u),
            ).map((k) => k * (0.82 + 0.25 * stripe)),
          };
        },
        { exact: true, tex: 0.45, share: `grass-${i % 3}`, near: i % 3 === 2 },
      );
    }
  }
}

/** Metal long under water: rust, streaks, and a skin of growth on whatever faces up. */
const sunk =
  (paint, scale = 1) =>
  (o) => {
    const base = paint(o);
    const [x, y, z] = o.p.map((k) => k * scale);
    const f = fbm(x * 1.6, y * 1.6, z * 1.6, 5);
    const fine = noise(x * 14, y * 14, z * 14);
    let c = base.c ?? base;
    const rust = smooth(0.46, 0.66, fbm(x * 1.1 + 7, y * 0.6, z * 1.1, 5));
    c = mix3(c, mix3(hex('#5c2f1c'), hex('#a4603a'), fine), 0.8 * rust);
    const grow = smooth(0.1, 0.8, o.n[1] + 0.9 * (f - 0.5)) * smooth(0.36, 0.6, f + 0.12 * fine);
    c = mix3(c, mix3(hex('#5a6a4a'), hex('#a7a27c'), fine), 0.78 * grow);
    const spot = polyps([x, y, z], 1.9, 0.2);
    c = mix3(
      c,
      spot.id > 0.5 ? hex('#c0705a') : hex('#b9a058'),
      0.8 * spot.cup * (spot.id > 0.3 ? 1 : 0),
    );
    return {
      c: c.map((k) => k * (1.12 + 0.42 * f)),
      h: (base.h ?? 0) + 0.03 * grow * fine + 0.05 * spot.cup,
    };
  };

function wrecks(pack) {
  {
    // Grumman TBM Avenger: 12.5 m long, 16.5 m across, one wing tip broken off.
    const m = pack.model('wreck-avenger');
    const blue = hex('#2f4659');
    const pale = hex('#a9b4b4');
    const seams = (x, y, k) =>
      Math.max(
        band((((x * k) % 1) + 1) % 1, 0, 0.012, 0.02),
        band((((y * k * 1.3) % 1) + 1) % 1, 0, 0.012, 0.02),
      );
    const skin =
      (star) =>
      ({ p, n }) => {
        let c = mix3(blue, pale, smooth(-0.15, -0.55, n[1]));
        const s = seams(p[0], p[1] + p[2], 0.9);
        if (star) {
          const d = star(p);
          const five = d.r < 0.72 * (0.62 + 0.38 * Math.abs(Math.cos(2.5 * d.a)) ** 0.0) ? 1 : 0;
          const r1 =
            ((0.7 * Math.cos(Math.PI / 5)) /
              Math.cos((((d.a % (TAU / 5)) + TAU / 5) % (TAU / 5)) - Math.PI / 5)) *
            0.62;
          const tip =
            Math.abs((((d.a % (TAU / 5)) + TAU / 5) % (TAU / 5)) - Math.PI / 5) / (Math.PI / 5);
          const edge = mix(r1 * 0.62, 0.7, tip ** 1.4);
          c = mix3(c, hex('#22344f'), five * 0.6);
          c = mix3(c, hex('#d9d9cf'), d.r < edge ? 0.85 : 0);
        }
        return { c: mix3(c, [0.08, 0.1, 0.12], 0.6 * s), h: -0.02 * s };
      };
    m.patch(
      hull([
        [5.35, 1.0, 0.72, 0.72],
        [5.2, 1.0, 0.86, 0.86],
        [4.2, 1.0, 0.92, 0.9],
        [3.0, 1.0, 0.98, 0.86],
        [0.8, 1.0, 1.0, 0.82],
        [-1.6, 1.1, 0.84, 0.66],
        [-3.8, 1.3, 0.55, 0.42],
        [-5.8, 1.5, 0.3, 0.18],
        [-6.5, 1.6, 0.14, 0.06],
      ]),
      [26, 18],
      sunk((o) =>
        skin((p) => ({
          r: Math.hypot(p[0] + 2.6, p[1] - 1.15) / 0.62,
          a: Math.atan2(p[1] - 1.15, p[0] + 2.6) - Math.PI / 2,
        }))(o),
      ),
      { tex: 1.4 },
    );
    // Engine: cowling lip, cylinders in shadow, and a bent three-bladed propeller.
    m.patch(
      (u, v) => {
        const r = [0.86, 0.74, 0.62, 0.3, 0.002][Math.min(4, Math.floor(u * 4.999))];
        const q = curve([
          [0, 0.86],
          [0.25, 0.8],
          [0.45, 0.62],
          [0.8, 0.3],
          [1, 0.002],
        ])(u);
        return [
          curve([
            [0, 5.1],
            [0.22, 5.46],
            [0.45, 5.2],
            [1, 5.0],
          ])(u),
          1 + Math.cos(v * TAU) * q,
          Math.sin(v * TAU) * q + 0 * r,
        ];
      },
      [8, 16],
      sunk(({ u, v }) => ({
        c:
          u < 0.35
            ? blue
            : mix3(grey(0.05), grey(0.3), Math.max(0, Math.sin(v * TAU * 9)) * smooth(1, 0.5, u)),
      })),
      { tex: 0.9 },
    );
    m.patch(
      ball(5.5, 1, 0, 0.34, 0.2, 0.2),
      [6, 8],
      sunk(() => ({ c: grey(0.42) })),
      { tex: 0.7 },
    );
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.4;
      const bent = k === 1 ? 0.9 : k === 2 ? 0.35 : 0.1;
      const at = (t, w) => {
        const q = a + w;
        return [5.6 - bent * t * t, 1 + Math.cos(q) * 1.95 * t, Math.sin(q) * 1.95 * t];
      };
      m.patch(
        fin(
          [
            [0, at(0.08, 0.5)],
            [0.5, at(0.55, 0.1)],
            [1, at(1, 0.03)],
          ],
          [
            [0, at(0.08, -0.5)],
            [0.5, at(0.55, -0.1)],
            [1, at(1, -0.03)],
          ],
          0.04,
          [1, 0, 0],
        ),
        [7, 6],
        sunk(({ u }) => ({ c: mix3(grey(0.16), hex('#c9a227'), smooth(0.9, 0.93, u)) })),
        { tex: 0.6, share: 'prop-blade' },
      );
    }
    // Greenhouse canopy: framed panes, some of them gone dark.
    m.patch(
      hull([
        [3.0, 1.75, 0.06, 0.2],
        [2.5, 1.95, 0.42, 0.42],
        [1.2, 2.05, 0.55, 0.46],
        [-0.6, 2.05, 0.54, 0.46],
        [-1.5, 2.0, 0.46, 0.44],
        [-2.2, 1.85, 0.12, 0.2],
      ]),
      [16, 14],
      sunk(({ p, v }) => {
        const bar = Math.max(
          band((((p[0] * 1.45) % 1) + 1) % 1, 0, 0.05, 0.03),
          band(Math.abs(v < 0.5 ? v : 1 - v), 0.13, 0.008, 0.008),
        );
        const pane = 0.12 + 0.2 * noise(Math.floor(p[0] * 1.45), v > 0.5 ? 3 : 8);
        return { c: mix3([pane * 0.6, pane, pane * 1.05], hex('#4b5f6e'), bar), h: 0.03 * bar };
      }),
      { tex: 1.2 },
    );
    // Wings: the port one whole, the starboard one snapped beyond its fold.
    const wing = (s, end) =>
      fin(
        [
          [0, [2.45, 0.62, s * 0.5]],
          [0.35, [2.35, 0.55, s * 3]],
          [1, [s > 0 ? 1.6 : 2.0, 0.62 + (s < 0 ? -0.35 : 0), s * end]],
        ],
        [
          [0, [-0.75, 0.6, s * 0.5]],
          [0.35, [-0.6, 0.55, s * 3]],
          [1, [s > 0 ? 0.15 : -0.45, 0.6 + (s < 0 ? -0.35 : 0), s * end]],
        ],
        [
          [0, 0.24],
          [0.4, 0.19],
          [1, s > 0 ? 0.05 : 0.14],
        ],
        [0, 1, 0],
      );
    const marks = (s) =>
      sunk((o) => {
        const { c, top } = finAt(o.v);
        const base = skin(
          top
            ? (p) => ({
                r: Math.hypot(p[0] - 0.95, p[2] - s * 5.2) / 0.95,
                a: Math.atan2(p[0] - 0.95, p[2] - s * 5.2),
              })
            : null,
        )(o);
        const flap = band(c, 0.76, 0.006, 0.01) + band((o.u * 7) % 1, 0, 0.012, 0.015) * 0.6;
        return { c: mix3(base.c, grey(0.07), clamp(flap)), h: base.h - 0.03 * flap };
      });
    m.patch(wing(1, 8.25), [16, 14], marks(1), { tex: 1.3 });
    m.patch(wing(-1, 5.3), [11, 14], marks(-1), { tex: 1.3 });
    // The broken tip lies on the sand.
    m.patch(
      turn(
        fin(
          [
            [0, [1.0, 0.05, -6.3]],
            [1, [0.4, 0.3, -8.6]],
          ],
          [
            [0, [-1.2, 0.0, -6.0]],
            [1, [-1.0, 0.2, -8.5]],
          ],
          [
            [0, 0.12],
            [1, 0.04],
          ],
          [0, 1, 0],
        ),
        'y',
        0.3,
        [0, 0, -7],
      ),
      [7, 10],
      sunk(skin(null)),
      { tex: 0.9 },
    );
    m.patch(
      fin(
        [
          [0, [-4.6, 1.75, 0]],
          [0.5, [-5.2, 2.9, 0]],
          [1, [-5.85, 3.75, 0]],
        ],
        [
          [0, [-6.6, 1.6, 0]],
          [0.5, [-6.75, 2.9, 0]],
          [1, [-6.6, 3.7, 0]],
        ],
        [
          [0, 0.12],
          [1, 0.04],
        ],
        [0, 0, 1],
      ),
      [9, 10],
      sunk(({ p }) => ({
        c: mix3(
          mix3(blue, hex('#c9cbbf'), band(p[1], 2.7, 0.14, 0.03) * (p[0] > -6.2 ? 0.7 : 0)),
          grey(0.07),
          band(p[0], -6.05, 0.02, 0.02),
        ),
      })),
      { tex: 1 },
    );
    m.pair(
      fin(
        [
          [0, [-4.9, 1.75, 0.1]],
          [1, [-5.45, 1.8, 2.7]],
        ],
        [
          [0, [-6.5, 1.72, 0.1]],
          [1, [-6.4, 1.78, 2.65]],
        ],
        [
          [0, 0.1],
          [1, 0.03],
        ],
        [0, 1, 0],
      ),
      [7, 10],
      sunk(skin(null)),
      { tex: 0.9 },
    );
  }
  {
    // A side trawler, 13 m long here (the app draws it larger), down by the head.
    const m = pack.model('wreck-trawler');
    const black = hex('#2b2f31');
    const red = hex('#6e3026');
    const sheer = curve([
      [-6.4, 2.15],
      [-3, 1.8],
      [1, 1.85],
      [6.6, 3.1],
    ]);
    const beam = curve([
      [-6.4, 0.95],
      [-5, 1.6],
      [-1, 1.85],
      [3, 1.5],
      [5.6, 0.62],
      [6.6, 0.05],
    ]);
    const section = (u, v) => {
      const x = mix(6.6, -6.4, u);
      const s = 1 - 2 * v; // 1 port rail … −1 starboard rail, round the keel
      const a = Math.abs(s);
      const y =
        sheer(x) * Math.pow(a, 1.7) +
        (1 - a) * 0.05 * (x > 5 ? 3 : 0) +
        smooth(4, 6.6, x) * 1.6 * (1 - a);
      const w = beam(x) * Math.pow(Math.sin(Math.min(1, a * 1.35) * Math.PI * 0.5), 0.75);
      return [x - smooth(5, 6.6, x) * (1 - a) * 0.9, y - 0.25, Math.sign(s) * w];
    };
    m.patch(
      section,
      [26, 20],
      sunk(({ p }) => {
        const plate = Math.max(
          band((((p[0] * 0.8) % 1) + 1) % 1, 0, 0.012, 0.02),
          band((((p[1] * 1.6) % 1) + 1) % 1, 0, 0.02, 0.03),
        );
        const hole = smooth(0.62, 0.66, fbm(p[0] * 0.7 + 3, p[1] * 1.2, p[2] > 0 ? 1 : 9, 3));
        let c = p[1] < 0.85 ? red : black;
        c = mix3(c, hex('#d0cdbd'), band(p[1], sheer(p[0]) - 0.45, 0.04, 0.02) * 0.6);
        return {
          c: mix3(mix3(c, grey(0.06), 0.6 * plate), grey(0.03), hole),
          h: -0.02 * plate - 0.05 * hole,
        };
      }),
      { tex: 1.5, exact: true },
    );
    // Deck, set below the rail.
    m.patch(
      (u, v) => {
        const x = mix(6.1, -6.2, u);
        return [x, sheer(x) - 0.75, (v - 0.5) * 2 * beam(x) * 0.93];
      },
      [14, 5],
      sunk(({ p }) => ({
        c: mix3(hex('#6d5a42'), grey(0.1), band((((p[2] * 5) % 1) + 1) % 1, 0, 0.05, 0.05)),
      })),
      { tex: 1.1, exact: true },
    );
    const box = (x, y, z, sx, sy, sz, paint, tex = 0.9, e = 14) =>
      m.patch(block(x, y, z, sx, sy, sz, e), [10, 16], sunk(paint), { tex });
    const house = ({ p, n }) => {
      const side = Math.abs(n[2]) > 0.6;
      const t = side ? p[0] : p[2];
      const pane =
        band(p[1], 3.25, 0.24, 0.03) *
        band((((t * 1.15 + 0.5) % 1) + 1) % 1, 0.5, 0.3, 0.03) *
        (Math.abs(n[1]) < 0.5 ? 1 : 0);
      return { c: mix3(hex('#b9b8a8'), grey(0.03), pane), h: -0.05 * pane };
    };
    box(-2.7, 2.6, 0, 2.6, 2.6, 2.1, house, 1.1);
    box(-2.7, 3.98, 0, 3.0, 0.14, 2.5, () => ({ c: hex('#8d8c80') }), 0.7);
    box(-4.9, 1.95, 0, 1.6, 1.0, 1.7, () => ({ c: hex('#a3a293') }), 0.7);
    box(0.9, 1.45, 0, 1.9, 0.5, 1.4, () => ({ c: hex('#6b4a34') }), 0.7);
    m.patch(
      tube(
        [
          [0, [-4.6, 2.3, 0]],
          [1, [-4.75, 4.3, 0]],
        ],
        [
          [0, 0.42],
          [1, 0.38],
        ],
      ),
      [5, 10],
      sunk(({ u }) => ({ c: mix3(hex('#a33f2c'), black, smooth(0.78, 0.82, u)) })),
      { tex: 0.8 },
    );
    const spar = (a, b, r) =>
      m.patch(
        tube(
          [
            [0, a],
            [1, b],
          ],
          [
            [0, r],
            [1, r * 0.55],
          ],
        ),
        [5, 5],
        sunk(() => ({ c: hex('#7d6a4c') })),
        { exact: true, tex: 0.6, share: 'spar' },
      );
    spar([2.9, 1.2, 0], [3.2, 6.4, 0.25], 0.13);
    spar([2.95, 1.8, 0], [-0.1, 4.6, 1.3], 0.08);
    // Gallows for the trawl on the rail, a winch, and net draped over the side.
    for (const x of [4.0, -0.3])
      m.patch(
        tube(
          [
            [0, [x - 0.45, 1.2, 1.45]],
            [0.3, [x - 0.3, 3.0, 1.6]],
            [0.7, [x + 0.3, 3.0, 1.6]],
            [1, [x + 0.45, 1.2, 1.45]],
          ],
          [
            [0, 0.08],
            [1, 0.08],
          ],
        ),
        [12, 6],
        sunk(() => ({ c: grey(0.3) })),
        { tex: 0.6, share: 'gallows' },
      );
    m.patch(
      turn(
        tube(
          [
            [0, [0, 0, -0.7]],
            [0.15, [0, 0, -0.68]],
            [0.85, [0, 0, 0.68]],
            [1, [0, 0, 0.7]],
          ],
          [
            [0, 0.42],
            [0.14, 0.42],
            [0.18, 0.2],
            [0.82, 0.2],
            [0.86, 0.42],
            [1, 0.42],
          ],
        ),
        'y',
        0,
        [0, 0, 0],
      ),
      [14, 10],
      (o) => sunk(() => ({ c: hex('#5a5048') }))(o),
      { tex: 0.6 },
    );
    m.patch(
      (u, v) => {
        const s = v - 0.5;
        return [
          1.6 + s * 2.4 + 0.15 * Math.sin(u * 7),
          1.95 - 2.1 * u + 0.1 * Math.sin(s * 9),
          1.72 + 0.35 * u + 0.12 * Math.sin(s * 12 + u * 4),
        ];
      },
      [8, 10],
      ({ p, u, v }) => {
        const g = Math.max(
          band((u * 26 + v * 26) % 1, 0.5, 0.16, 0.1),
          band((((u * 26 - v * 26) % 1) + 1) % 1, 0.5, 0.16, 0.1),
        );
        return {
          c: mix3(hex('#22302a'), hex('#5f8a72'), g).map(
            (c) => c * (0.8 + 0.3 * noise(p[0] * 5, p[1] * 5)),
          ),
          h: 0.03 * g,
        };
      },
      { tex: 0.9, exact: true },
    );
  }
}

export function build(pack) {
  pack.far = true;
  rocks(pack);
  corals(pack);
  sponges(pack);
  animals(pack);
  plants(pack);
  wrecks(pack);
}
