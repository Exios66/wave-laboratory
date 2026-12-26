// Ships' crews. What people wear, their hair, beards and hats are separate models that the app
// combines over one face, so three dozen sculptures make thousands of different people.
//
// Everyone stands 1.8 m tall facing +x with the arms hanging. The `rig` of every point says how it
// moves and how it is coloured:
//   x  part / 5: 0 torso, 1 head, 2 right arm, 3 left arm, 4 right leg, 5 left leg
//   y  how far below the elbow or knee it is, 0–1
//   z  tint slot / 5: 0 as painted, 1 skin, 2 hair, 3 top, 4 legs, 5 hat
// The app bends arms at (0.0, 1.43, ±0.185), elbows at y = 1.17, hips at y = 0.93, z = ±0.09 and
// knees at y = 0.5, and turns the head about (0, 1.5, 0).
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
  noise,
  smooth,
  TAU,
  tube,
} from './sculpt.mjs';

const TORSO = 0;
const HEAD = 0.2;
const ARM = 0.4;
const ARM_L = 0.6;
const LEG = 0.8;
const LEG_L = 1;
const SKIN = 0.2;
const HAIR = 0.4;
const TOP = 0.6;
const LEGS = 0.8;
const HAT = 1;

const white = [0.93, 0.93, 0.92];
const navy = hex('#1b2740');
const gold = hex('#d9a93c');
const leather = hex('#3a2a20');
/** How far round from the front, 0 (front) to 1 (back). */
const round = (v) => Math.abs(v - 0.5) * 2;

/** Woven cloth: colour, thread, folds and a little wear. `k` scales the folds. */
function cloth(c, p, { k = 1, fold = 1, seed = 0 } = {}) {
  const [x, y, z] = p;
  // Folds hang and gather: long soft ridges, tighter where the cloth bunches.
  const f = fbm(x * 9 * k + seed, y * 5 * k, z * 9 * k, 4);
  const bend = 2.2 * fbm(x * 6 + seed, y * 4, z * 6, 3);
  const g = 0.5 + 0.5 * Math.sin((y * 34 + bend * 9 + (x - z) * 14) * k);
  const gather = smooth(0.42, 0.72, fbm(x * 5 + seed + 9, y * 6, z * 5, 3));
  const thread = 0.5 + 0.5 * Math.sin(y * 1900) * Math.sin((x + z) * 1900);
  const shade = 0.88 + 0.2 * f + 0.03 * thread - 0.13 * fold * gather * (1 - g);
  return { c: c.map((q) => q * shade), h: 0.005 * fold * f + 0.004 * fold * gather * g };
}

// ------------------------------------------------------------------ bodies

const torsoShape = (k = 0) =>
  column([
    [0.86, 0.02, 0.02],
    [0.868, 0.088 + k, 0.13 + k],
    [0.92, 0.108 + k, 0.158 + k],
    [1.0, 0.105 + k, 0.152 + k],
    [1.08, 0.1 + k, 0.143 + k],
    [1.2, 0.112 + k, 0.158 + k],
    [1.32, 0.12 + k, 0.176 + k, { e: 2.3 }],
    [1.4, 0.11 + k, 0.184 + k, { e: 2.4, x: -0.004 }],
    [1.46, 0.082 + k, 0.152 + k, { e: 2.2, x: -0.01 }],
    [1.5, 0.058 + k * 0.6, 0.082 + k * 0.6, { x: -0.012 }],
    [1.515, 0.012, 0.016, { x: -0.012 }],
  ]);

const armRig = (slot, part) => (p) => [part, smooth(1.22, 1.12, p[1]), slot];
const legRig = (slot, part) => (p) => [part, smooth(0.56, 0.44, p[1]), slot];

/** Both arms with sleeves to height `to`, the bare forearm below it, and hands. */
function arms(
  m,
  key,
  paint,
  { slot = TOP, to = 0.93, loose = 0, cuff = null, gloves = null } = {},
) {
  const z = 0.2;
  const sleeve = column([
    [to, 0.01, 0.01, { z: z + 0.035 - (1.43 - to) * 0.0 }],
    [to + 0.004, 0.036 + loose, 0.034 + loose, { z: z + 0.034 }],
    [mix(to, 1.17, 0.4), 0.042 + loose * 0.8, 0.039 + loose * 0.8, { z: z + 0.03 }],
    [
      Math.max(1.17, to + 0.09),
      0.046 + loose * 0.4,
      0.043 + loose * 0.4,
      { z: z + 0.022, x: -0.006 },
    ],
    [1.33, 0.058, 0.053, { z: z + 0.006, x: -0.004 }],
    [1.42, 0.064, 0.058, { z: z - 0.018 }],
    [1.465, 0.044, 0.042, { z: z - 0.045 }],
    [1.478, 0.008, 0.008, { z: z - 0.055 }],
  ]);
  m.pair(sleeve, [12, 10], paint, {
    rig: armRig(slot, ARM),
    rigLeft: armRig(slot, ARM_L),
    share: `${key}-sleeve`,
  });
  if (to > 0.96)
    m.pair(
      column([
        [0.885, 0.024, 0.019, { z: z + 0.036, x: 0.006 }],
        [0.95, 0.028, 0.024, { z: z + 0.035 }],
        [1.08, 0.039, 0.035, { z: z + 0.03 }],
        [1.17, 0.04, 0.037, { z: z + 0.022, x: -0.006 }],
        [1.26, 0.044, 0.04, { z: z + 0.014 }],
        [1.3, 0.01, 0.01, { z: z + 0.01 }],
      ]),
      [9, 9],
      ({ p }) => ({
        c: [1, 0.985, 0.97].map((q) => q * (0.94 + 0.1 * fbm(p[0] * 40, p[1] * 25, p[2] * 40))),
      }),
      { rig: armRig(SKIN, ARM), rigLeft: armRig(SKIN, ARM_L), share: 'forearm' },
    );
  if (cuff)
    m.pair(
      column([
        [to - 0.004, 0.02, 0.02, { z: z + 0.034 }],
        [to, 0.042 + loose, 0.04 + loose, { z: z + 0.034 }],
        [to + 0.05, 0.043 + loose, 0.041 + loose, { z: z + 0.033 }],
        [to + 0.055, 0.02, 0.02, { z: z + 0.033 }],
      ]),
      [5, 10],
      cuff.paint,
      {
        rig: armRig(cuff.slot ?? 0, ARM),
        rigLeft: armRig(cuff.slot ?? 0, ARM_L),
        share: `${key}-cuff`,
      },
    );
  // Hand: a relaxed mitten with finger grooves, and a thumb.
  const slotH = gloves ? 0 : SKIN;
  const hand = ({ p, u, v }) => {
    const grooves = u < 0.55 ? band(((v * 8) % 1) - 0.5, 0, 0.06, 0.12) * smooth(0.6, 0.35, u) : 0;
    return {
      c: (gloves ?? [1, 0.97, 0.94]).map(
        (q) => q * (1 - 0.3 * grooves) * (0.95 + 0.1 * noise(p[0] * 90, p[1] * 90)),
      ),
      h: -0.002 * grooves,
    };
  };
  m.pair(
    column([
      [0.765, 0.006, 0.006, { z: z + 0.028, x: 0.022 }],
      [0.772, 0.026, 0.013, { z: z + 0.029, x: 0.021 }],
      [0.81, 0.036, 0.017, { z: z + 0.033, x: 0.017, e: 2.6 }],
      [0.855, 0.039, 0.019, { z: z + 0.036, x: 0.012, e: 2.6 }],
      [0.9, 0.025, 0.019, { z: z + 0.037, x: 0.006 }],
      [0.93, 0.02, 0.017, { z: z + 0.036, x: 0.004 }],
    ]),
    [7, 10],
    hand,
    {
      rig: armRig(slotH, ARM),
      rigLeft: armRig(slotH, ARM_L),
      share: gloves ? `${key}-glove` : 'hand',
    },
  ).pair(
    tube(
      [
        [0, [0.03, 0.885, z + 0.034]],
        [0.5, [0.054, 0.856, z + 0.026]],
        [1, [0.058, 0.822, z + 0.02]],
      ],
      [
        [0, 0.012],
        [0.7, 0.0115],
        [1, 0.004],
      ],
    ),
    [4, 6],
    ({ p }) => ({
      c: (gloves ?? [1, 0.97, 0.94]).map((q) => q * (0.95 + 0.1 * noise(p[0] * 90, p[1] * 90))),
    }),
    {
      rig: armRig(slotH, ARM),
      rigLeft: armRig(slotH, ARM_L),
      share: gloves ? `${key}-thumb` : 'thumb',
      tex: 0.7,
    },
  );
}

/** Both legs: trousers down to height `to`, bare shins below that, and footwear. */
function legs(m, key, paint, { slot = LEGS, to = 0.075, flare = 0, shoe } = {}) {
  const z = 0.088;
  m.pair(
    column([
      [to, 0.012, 0.012, { z: z + 0.004 }],
      [to + 0.006, 0.056 + flare, 0.05 + flare, { z: z + 0.004, x: flare * 0.3 }],
      [mix(to, 0.5, 0.45), 0.062 + flare * 0.55, 0.056 + flare * 0.5, { z: z + 0.002, x: -0.006 }],
      [Math.max(0.5, to + 0.07), 0.064 + flare * 0.2, 0.06 + flare * 0.2, { z, x: 0.004 }],
      [0.72, 0.08, 0.076, { z: z - 0.002 }],
      [0.86, 0.093, 0.086, { z: z - 0.006 }],
      [0.93, 0.07, 0.065, { z: z - 0.01 }],
      [0.95, 0.01, 0.01, { z: z - 0.01 }],
    ]),
    [14, 11],
    paint,
    { rig: legRig(slot, LEG), rigLeft: legRig(slot, LEG_L), share: `${key}-leg` },
  );
  if (to > 0.2)
    m.pair(
      column([
        [0.05, 0.033, 0.03, { z: z + 0.004, x: -0.012 }],
        [0.12, 0.032, 0.029, { z: z + 0.004, x: -0.01 }],
        [0.3, 0.052, 0.046, { z: z + 0.002, x: -0.012 }],
        [0.46, 0.05, 0.047, { z, x: 0.002 }],
        [0.58, 0.056, 0.053, { z }],
        [0.6, 0.02, 0.02, { z }],
      ]),
      [9, 9],
      ({ p }) => ({
        c: [1, 0.985, 0.97].map((q) => q * (0.94 + 0.1 * fbm(p[0] * 40, p[1] * 25, p[2] * 40))),
      }),
      { rig: legRig(SKIN, LEG), rigLeft: legRig(SKIN, LEG_L), share: 'shin' },
    );
  // Footwear: a last with a sole, and a shaft for boots.
  m.pair(
    hull([
      [0.175, 0.03, 0.006, 0.008, { z }],
      [0.17, 0.031, 0.024, 0.032, { z: z + 0.004 }],
      [0.11, 0.037, 0.036, 0.047, { z: z + 0.004, e: 2.4 }],
      [0.03, 0.046, 0.045, 0.042, { z: z + 0.003, e: 2.4 }],
      [-0.04, 0.05, 0.05, 0.039, { z: z + 0.002, e: 2.4 }],
      [-0.082, 0.045, 0.044, 0.033, { z: z + 0.002 }],
      [-0.092, 0.042, 0.01, 0.01, { z: z + 0.002 }],
    ]),
    [10, 10],
    ({ p }) => {
      const sole = smooth(0.024, 0.017, p[1]);
      const lace =
        shoe.lace && p[0] > 0.01 && p[0] < 0.1 && p[1] > 0.06
          ? band((p[0] * 60) % 1, 0.5, 0.12, 0.1) * band(p[2], z + 0.003, 0.014, 0.004)
          : 0;
      const c = mix3(shoe.c, shoe.sole ?? hex('#1a1614'), sole);
      const gloss = 0.86 + 0.3 * fbm(p[0] * 22, p[1] * 22, p[2] * 22);
      return {
        c: mix3(
          c.map((q) => q * gloss),
          shoe.lace ?? c,
          lace,
        ),
        h: 0.002 * lace - 0.002 * band(p[1], 0.024, 0.002, 0.002),
      };
    },
    { rig: () => [LEG, 1, 0], rigLeft: () => [LEG_L, 1, 0], share: `shoe-${shoe.key}` },
  );
  if (shoe.shaft)
    m.pair(
      column([
        [0.05, 0.046, 0.043, { z: z + 0.003, x: -0.02 }],
        [0.12, 0.05, 0.047, { z: z + 0.003, x: -0.012 }],
        [shoe.shaft * 0.7, 0.066, 0.06, { z: z + 0.002, x: -0.008 }],
        [shoe.shaft, 0.074, 0.067, { z, x: -0.002 }],
        [shoe.shaft + 0.004, 0.04, 0.04, { z }],
      ]),
      [7, 10],
      ({ p }) => {
        const rim = smooth(shoe.shaft - 0.035, shoe.shaft - 0.028, p[1]);
        const f = fbm(p[0] * 16, p[1] * 16, p[2] * 16);
        return {
          c: mix3(shoe.c, shoe.rim ?? shoe.c, rim).map((q) => q * (0.84 + 0.32 * f)),
          h: 0.004 * f,
        };
      },
      { rig: legRig(0, LEG), rigLeft: legRig(0, LEG_L), share: `shaft-${shoe.key}` },
    );
}

const BOOT = { key: 'boot', c: hex('#26211e'), lace: hex('#5b5148') };
const SHOE = { key: 'shoe', c: hex('#191a1d') };
const RUBBER = {
  key: 'rubber',
  c: hex('#23402f'),
  sole: hex('#c9b27a'),
  rim: hex('#c9b27a'),
  shaft: 0.36,
};
const DECK = { key: 'deck', c: hex('#8a5a34'), sole: hex('#efe8da'), lace: hex('#efe8da') };
const PIRATE = {
  key: 'pirate',
  c: hex('#3b2618'),
  sole: hex('#1c120c'),
  rim: hex('#6a4a30'),
  shaft: 0.42,
};

const line = (x, at, w) => band(x, at, w, w * 0.8);
/** A row of buttons down the front. */
const buttons = (p, z0, from, to, step, r = 0.0075) => {
  if (p[0] < 0 || p[1] < from || p[1] > to) return 0;
  const y = ((p[1] - from) % step) - step / 2;
  return 1 - smooth(r * 0.8, r, Math.hypot(y, p[2] - z0));
};
const pocket = (p, y, z, w, h) => {
  if (p[0] < 0) return 0;
  const dx = Math.abs(p[2] - z) - w;
  const dy = Math.abs(p[1] - y) - h;
  return 1 - smooth(0.001, 0.004, Math.abs(Math.max(dx, dy)));
};

/** Sheet-metal-flat collar or lapels standing off the chest. */
const collar = (m, key, paint, slot, { h = 0.05, k = 0.012 } = {}) =>
  m.patch(
    column([
      [1.455, 0.03, 0.03, { x: -0.012 }],
      [1.458, 0.082 + k, 0.112 + k, { x: -0.008 }],
      [1.475, 0.072 + k, 0.088 + k, { x: -0.01 }],
      [1.475 + h, 0.064 + k * 0.6, 0.068 + k * 0.6, { x: -0.014 }],
      [1.477 + h, 0.04, 0.045, { x: -0.014 }],
    ]),
    [7, 14],
    paint,
    { rig: () => [TORSO, 0, slot], share: `${key}-collar` },
  );

/** An inflatable or foam lifejacket worn over everything. */
const lifejacket = (m, key, c, strap) =>
  m.patch(
    column([
      [1.075, 0.06, 0.1],
      [1.08, 0.142, 0.168, { e: 2.6, x: 0.006 }],
      [1.2, 0.162, 0.188, { e: 2.7, x: 0.008 }],
      [1.36, 0.158, 0.19, { e: 2.6, x: 0.006 }],
      [1.44, 0.118, 0.15, { e: 2.4 }],
      [1.485, 0.096, 0.105, { x: -0.006 }],
      [1.49, 0.05, 0.06, { x: -0.01 }],
    ]),
    [13, 20],
    ({ p, v }) => {
      const [x, y, z] = p;
      const q = cloth(c, p, { fold: 0.7, seed: 5 });
      const zip = x > 0 ? line(z, 0, 0.004) : 0;
      const belt = band(y, 1.16, 0.014, 0.004) + band(y, 1.29, 0.014, 0.004);
      const buckle = x > 0 ? belt * (Math.abs(z) < 0.03 ? 1 : 0) : 0;
      const tape = band(y, 1.385, 0.018, 0.003) * (round(v) > 0.12 ? 1 : 0);
      const seam = line(y, 1.225, 0.003);
      let k = mix3(q.c, strap, clamp(belt + zip));
      k = mix3(k, hex('#dfe5e6'), tape);
      return {
        c: mix3(k, hex('#14161a'), buckle * 0.8),
        h: q.h + 0.004 * clamp(belt) - 0.004 * (zip + seam) + 0.006 * buckle,
      };
    },
    { rig: () => [TORSO, 0, 0], share: `${key}-jacket` },
  );

const plain =
  (opts) =>
  ({ p }) =>
    cloth(white, p, opts);

function bodies(pack) {
  const body = (name) => pack.model(`body-${name}`);

  // --- navy: square-rig blues and whites, and blue working dress.
  const rig = (name, base, trim, lines) => {
    const m = body(name);
    m.patch(
      torsoShape(0.006),
      [18, 20],
      ({ p, v }) => {
        const [x, y, z] = p;
        const q = cloth(base, p, { seed: 1 });
        // V neck with a white shirt, and a silk tied at its point.
        const vee = x > 0 ? smooth(0.004, -0.002, Math.abs(z) - (y - 1.34) * 0.62) : 0;
        const inner = vee * (y > 1.34 ? 1 : 0);
        const tie =
          x > 0
            ? smooth(0.024, 0.02, Math.abs(z) * (y > 1.31 ? 1.6 : 1) + 0.12 * Math.abs(y - 1.31)) *
              (y < 1.352 && y > 1.2 ? 1 : 0)
            : 0;
        const shirt = band((y * 34) % 1, 0.5, 0.2, 0.08);
        let c = mix3(q.c, mix3(white, hex('#33507e'), shirt * 0.9), inner);
        c = mix3(c, hex('#121419'), tie);
        const hem = line(y, 0.9, 0.003);
        return {
          c: c.map((k) => k * (1 - 0.25 * hem)),
          h: q.h - 0.004 * inner + 0.005 * tie + 0 * v,
        };
      },
      { rig: () => [TORSO, 0, 0], share: `${name}-torso` },
    );
    // The square collar with its three white lines, lying flat over the shoulders and the back.
    m.patch(
      column([
        [1.31, 0.03, 0.06, { x: -0.06 }],
        [1.315, 0.07, 0.158, { x: -0.066, e: 3.2 }],
        [1.4, 0.098, 0.182, { x: -0.03, e: 2.8 }],
        [1.462, 0.096, 0.15, { x: -0.012, e: 2.3 }],
        [1.5, 0.072, 0.09, { x: -0.014 }],
        [1.503, 0.05, 0.06, { x: -0.014 }],
      ]),
      [9, 20],
      ({ p, u }) => {
        const l = lines ? [0.3, 0.38, 0.46].reduce((s, a) => s + band(u, a, 0.012, 0.01), 0) : 0;
        return { c: mix3(cloth(trim, p, { fold: 0.4 }).c, white, clamp(l)), h: 0.001 * l };
      },
      { rig: () => [TORSO, 0, 0], share: `${name}-flap` },
    );
    arms(
      m,
      name,
      ({ p }) => {
        const rings = [0.945, 0.957, 0.969].reduce((s, a) => s + line(p[1], a, 0.0022), 0);
        const q = cloth(base, p, { seed: 2 });
        const badge =
          p[2] > 0.24 && p[1] > 1.3 ? 1 - smooth(0.016, 0.02, Math.hypot(p[1] - 1.34, p[0])) : 0;
        return {
          c: mix3(mix3(q.c, trim === base ? white : trim, clamp(rings)), gold, badge * 0.8),
          h: q.h,
        };
      },
      { slot: 0 },
    );
    legs(m, name, ({ p }) => cloth(base, p, { seed: 3 }), { slot: 0, flare: 0.022, shoe: SHOE });
  };
  rig('navy-blues', navy, navy, true);
  rig('navy-whites', hex('#eceeec'), hex('#24407a'), true);

  const coverall = (name, base, tape, slot) => {
    const m = body(name);
    m.patch(
      torsoShape(0.01),
      [18, 20],
      ({ p, v }) => {
        const [x, y, z] = p;
        const q = cloth(base, p, { seed: 4 });
        const zip = x > 0 ? line(z, 0, 0.003) : 0;
        const pk =
          pocket(p, 1.32, 0.075, 0.036, 0.034) +
          pocket(p, 1.32, -0.075, 0.036, 0.034) +
          pocket(p, 1.352, 0.075, 0.037, 0.006) +
          pocket(p, 1.352, -0.075, 0.037, 0.006);
        const belt = band(y, 1.055, 0.017, 0.003);
        const reflect = tape
          ? band(y, 1.16, 0.022, 0.002) + band(Math.abs(z), 0.1, 0.016, 0.002) * (y > 1.17 ? 1 : 0)
          : 0;
        let c = mix3(q.c, hex('#d8dddc'), clamp(reflect) * 0.95);
        c = mix3(
          c,
          base.map((k) => k * 0.62),
          clamp(belt * 0.7 + zip + 0.8 * clamp(pk)),
        );
        const name_ = x > 0 && Math.abs(z - 0.075) < 0.026 && Math.abs(y - 1.375) < 0.007 ? 1 : 0;
        return {
          c: mix3(c, white, name_ * 0.7),
          h: q.h + 0.004 * belt - 0.002 * clamp(pk) + 0.001 * clamp(reflect) + 0 * v,
        };
      },
      { rig: () => [TORSO, 0, slot], share: `${name}-torso` },
    );
    collar(m, name, plain({ seed: 6 }), slot);
    arms(
      m,
      name,
      ({ p }) => {
        const q = cloth(base, p, { seed: 7 });
        const r = tape ? band(p[1], 1.09, 0.02, 0.002) : 0;
        return { c: mix3(q.c, hex('#d8dddc'), r * 0.95), h: q.h + 0.001 * r };
      },
      { slot, loose: 0.005, gloves: tape ? hex('#c7b48c') : null },
    );
    legs(
      m,
      name,
      ({ p }) => {
        const q = cloth(base, p, { seed: 8 });
        const r = tape ? band(p[1], 0.3, 0.022, 0.002) : 0;
        const pk = p[2] > 0.13 && Math.abs(Math.abs(p[1] - 0.66) - 0.06) < 0.004 ? 1 : 0;
        return {
          c: mix3(q.c, hex('#d8dddc'), r * 0.95).map((k) => k * (1 - 0.3 * pk)),
          h: q.h + 0.001 * r,
        };
      },
      { slot, flare: 0.006, shoe: BOOT },
    );
  };
  coverall('coverall', white, true, TOP);
  coverall('navy-working', white, false, TOP);

  // --- merchant: hi-vis waistcoat over a work shirt.
  {
    const m = body('hivis');
    m.patch(
      torsoShape(0.004),
      [16, 18],
      ({ p }) => {
        const q = cloth(white, p, { seed: 9 });
        const belt = band(p[1], 0.945, 0.016, 0.003);
        return { c: q.c.map((k) => k * (1 - 0.6 * belt)), h: q.h + 0.003 * belt };
      },
      { rig: () => [TORSO, 0, LEGS], share: 'hivis-torso' },
    );
    m.patch(
      column([
        [0.965, 0.05, 0.08],
        [0.97, 0.128, 0.176],
        [1.08, 0.124, 0.168],
        [1.22, 0.132, 0.18],
        [1.34, 0.136, 0.194, { e: 2.3 }],
        [1.42, 0.12, 0.19, { e: 2.3 }],
        [1.478, 0.086, 0.12, { x: -0.008 }],
        [1.482, 0.05, 0.07, { x: -0.01 }],
      ]),
      [14, 20],
      ({ p, v }) => {
        const [x, y, z] = p;
        const q = cloth(hex('#e4f03a'), p, { seed: 10 });
        const tape =
          band(y, 1.05, 0.024, 0.002) +
          band(y, 1.17, 0.024, 0.002) +
          band(Math.abs(z), 0.105, 0.02, 0.002) * (y > 1.19 ? 1 : 0);
        const edge = clamp(tape) * 0;
        const open =
          x > 0 ? smooth(0.004, -0.002, Math.abs(z) - (y - 1.3) * 0.4) * (y > 1.3 ? 1 : 0) : 0;
        const zip = x > 0 && y < 1.3 ? line(z, 0, 0.004) : 0;
        let c = mix3(q.c, hex('#dfe3e2'), clamp(tape));
        c = mix3(c, hex('#ef6a1c'), clamp(zip + band(y, 0.985, 0.012, 0.002)));
        return { c: mix3(c, hex('#4a5a6c'), open), h: q.h - 0.004 * open + edge + 0 * v };
      },
      { rig: () => [TORSO, 0, 0], share: 'hivis-vest' },
    );
    collar(m, 'hivis', plain({ seed: 11 }), TOP);
    arms(m, 'hivis', plain({ seed: 12 }), {
      slot: TOP,
      to: 1.1,
      loose: 0.008,
      gloves: hex('#d9cda8'),
    });
    legs(m, 'hivis', plain({ seed: 13 }), { flare: 0.006, shoe: BOOT });
  }

  // --- fishing: bib-and-brace oilskins over a jersey, and a long oilskin coat.
  const oil = (p, seed) => {
    const f = fbm(p[0] * 8 + seed, p[1] * 6, p[2] * 8, 4);
    const shine = smooth(0.56, 0.7, fbm(p[0] * 11 + seed, p[1] * 5, p[2] * 11 + 9, 3));
    return { c: white.map((k) => Math.min(1, k * (0.84 + 0.2 * f) + 0.1 * shine)), h: 0.009 * f };
  };
  const knit = (c, p) => {
    const rib = 0.5 + 0.5 * Math.sin(Math.atan2(p[2], p[0]) * 90);
    const row = 0.5 + 0.5 * Math.sin(p[1] * 700);
    return { c: c.map((k) => k * (0.8 + 0.14 * rib + 0.1 * row)), h: 0.0016 * rib + 0.0008 * row };
  };
  {
    const m = body('oilskin-bib');
    m.patch(torsoShape(0.004), [16, 18], ({ p }) => knit(hex('#39465e'), p), {
      rig: () => [TORSO, 0, 0],
      share: 'bib-jersey',
    });
    m.patch(
      column([
        [0.86, 0.05, 0.08],
        [0.87, 0.118, 0.158],
        [0.96, 0.13, 0.174],
        [1.1, 0.122, 0.162],
        [1.24, 0.128, 0.15, { x: 0.003, e: 2.4 }],
        [1.33, 0.13, 0.112, { x: 0.003, e: 2.8 }],
        [1.335, 0.06, 0.07, { x: 0.02 }],
      ]),
      [12, 18],
      ({ p }) => {
        const q = oil(p, 1);
        const seam = line(p[1], 1.09, 0.003) + pocket(p, 1.24, 0, 0.055, 0.045);
        return { c: q.c.map((k) => k * (1 - 0.3 * clamp(seam))), h: q.h - 0.003 * clamp(seam) };
      },
      { rig: () => [TORSO, 0, TOP], share: 'bib-front' },
    );
    m.pair(
      tube(
        [
          [0, [0.125, 1.32, 0.085]],
          [0.3, [0.112, 1.42, 0.098]],
          [0.5, [0.0, 1.487, 0.1]],
          [0.75, [-0.11, 1.4, 0.07]],
          [1, [-0.128, 1.24, 0.03]],
        ],
        [
          [0, 0.011],
          [1, 0.011],
        ],
        1.9,
      ),
      [12, 6],
      ({ u }) => ({ c: u < 0.1 ? hex('#c8ccd0') : hex('#2a2c30') }),
      { rig: () => [TORSO, 0, 0], share: 'bib-strap' },
    );
    collar(m, 'bib', ({ p }) => knit(hex('#39465e'), p), 0, { h: 0.045, k: 0 });
    arms(m, 'bib', ({ p }) => knit(hex('#39465e'), p), {
      slot: 0,
      gloves: hex('#d9732c'),
      loose: 0.004,
    });
    legs(m, 'bib', ({ p }) => oil(p, 2), { slot: TOP, flare: 0.004, to: 0.33, shoe: RUBBER });
  }
  {
    const m = body('oilskin-coat');
    m.patch(
      column([
        [0.62, 0.1, 0.12],
        [0.63, 0.168, 0.208],
        [0.8, 0.152, 0.192],
        [1.0, 0.136, 0.178],
        [1.18, 0.138, 0.184],
        [1.34, 0.142, 0.2, { e: 2.3 }],
        [1.42, 0.122, 0.196, { e: 2.3 }],
        [1.48, 0.08, 0.11, { x: -0.01 }],
        [1.5, 0.03, 0.04, { x: -0.012 }],
      ]),
      [18, 20],
      ({ p }) => {
        const [x, y, z] = p;
        const q = oil(p, 3);
        const flap = x > 0 ? line(z, 0.028, 0.003) : 0;
        const clasp =
          x > 0 && Math.abs(z - 0.004) < 0.02
            ? band(((y - 0.7) % 0.14) - 0.07, 0, 0.007, 0.003) * (y > 0.7 ? 1 : 0)
            : 0;
        const pk = pocket(p, 0.92, 0.1, 0.045, 0.006) + pocket(p, 0.92, -0.1, 0.045, 0.006);
        const tape = band(y, 1.24, 0.016, 0.002);
        let c = q.c.map((k) => k * (1 - 0.35 * clamp(flap + pk)));
        c = mix3(c, hex('#dfe3e2'), tape * 0.9);
        return {
          c: mix3(c, hex('#1d1f22'), clasp),
          h: q.h - 0.003 * clamp(flap + pk) + 0.004 * clasp,
        };
      },
      { rig: () => [TORSO, 0, TOP], share: 'coat-torso' },
    );
    collar(m, 'coat', ({ p }) => oil(p, 4), TOP, { h: 0.06, k: 0.016 });
    arms(m, 'coat', ({ p }) => oil(p, 5), { slot: TOP, loose: 0.012, gloves: hex('#2f5a78') });
    legs(m, 'coat', ({ p }) => oil(p, 6), { slot: TOP, flare: 0.002, to: 0.33, shoe: RUBBER });
  }

  // --- rescue: a drysuit under a big orange lifejacket.
  {
    const m = body('rescue');
    m.patch(torsoShape(0.01), [16, 18], plain({ seed: 14 }), {
      rig: () => [TORSO, 0, TOP],
      share: 'rescue-torso',
    });
    lifejacket(m, 'rescue', hex('#ee5a1c'), hex('#22262c'));
    collar(m, 'rescue', ({ p }) => cloth(hex('#1c2026'), p), 0, { h: 0.04, k: 0 });
    arms(
      m,
      'rescue',
      ({ p }) => {
        const q = cloth(white, p, { seed: 15 });
        const tape = band(p[1], 1.27, 0.016, 0.002) + band(p[1], 1.05, 0.016, 0.002);
        return { c: mix3(q.c, [1, 1, 1], clamp(tape) * 0.7), h: q.h + 0.001 * clamp(tape) };
      },
      { slot: TOP, loose: 0.007, gloves: hex('#1f242b') },
    );
    legs(
      m,
      'rescue',
      ({ p }) => {
        const q = cloth(white, p, { seed: 16 });
        const pad =
          p[0] > 0.02 ? 1 - smooth(0.05, 0.06, Math.hypot(p[1] - 0.5, (p[2] - 0.088) * 1.3)) : 0;
        return { c: q.c.map((k) => k * (1 - 0.55 * pad)), h: q.h + 0.003 * pad };
      },
      { slot: TOP, flare: 0.01, shoe: { ...BOOT, key: 'rescue-boot', c: hex('#23272d') } },
    );
  }

  // --- yacht: polo and shorts, Breton stripes, and a spray jacket with a lifejacket.
  {
    const m = body('polo');
    m.patch(
      torsoShape(0.003),
      [16, 18],
      ({ p }) => {
        const [x, y, z] = p;
        const q = cloth(white, p, { seed: 17 });
        const placket = x > 0 && y > 1.34 ? line(Math.abs(z), 0.014, 0.0015) : 0;
        const b = y > 1.35 ? buttons(p, 0, 1.35, 1.46, 0.04, 0.005) : 0;
        const logo = x > 0 ? 1 - smooth(0.01, 0.013, Math.hypot(y - 1.34, z - 0.08)) : 0;
        return {
          c: mix3(
            q.c.map((k) => k * (1 - 0.25 * placket)),
            hex('#1c3a5e'),
            clamp(b + logo) * 0.8,
          ),
          h: q.h,
        };
      },
      { rig: () => [TORSO, 0, TOP], share: 'polo-torso' },
    );
    collar(m, 'polo', plain({ seed: 18, fold: 0.3 }), TOP, { h: 0.03, k: 0.006 });
    arms(m, 'polo', plain({ seed: 19 }), { slot: TOP, to: 1.24, loose: 0.014 });
    legs(
      m,
      'polo',
      ({ p }) => {
        const q = cloth(white, p, { seed: 20 });
        const belt = band(p[1], 0.925, 0.012, 0.003);
        return {
          c: mix3(
            q.c,
            hex('#6a4a2c').map((k) => k),
            belt * 0.6,
          ),
          h: q.h,
        };
      },
      { to: 0.52, flare: 0.018, shoe: DECK },
    );
  }
  {
    const m = body('breton');
    const stripes = (p, seed) => {
      const q = cloth(hex('#f1eee4'), p, { seed });
      const s = band((p[1] * 27) % 1, 0.5, 0.17, 0.05);
      return { c: mix3(q.c, navy, s * 0.95), h: q.h };
    };
    m.patch(
      torsoShape(0.004),
      [16, 18],
      ({ p }) => {
        const q = stripes(p, 21);
        return p[1] > 1.43 ? cloth(hex('#f1eee4'), p, { seed: 21 }) : q;
      },
      { rig: () => [TORSO, 0, 0], share: 'breton-torso' },
    );
    arms(m, 'breton', ({ p }) => stripes(p, 22), { slot: 0, to: 1.02, loose: 0.006 });
    legs(m, 'breton', plain({ seed: 23 }), { to: 0.22, flare: 0.012, shoe: DECK });
  }
  {
    const m = body('spray-jacket');
    m.patch(torsoShape(0.014), [16, 18], ({ p }) => oil(p, 7), {
      rig: () => [TORSO, 0, TOP],
      share: 'spray-torso',
    });
    lifejacket(m, 'spray', hex('#2a3038'), hex('#d23a2a'));
    collar(m, 'spray', ({ p }) => oil(p, 8), TOP, { h: 0.055, k: 0.01 });
    arms(m, 'spray', ({ p }) => oil(p, 9), {
      slot: TOP,
      loose: 0.01,
      cuff: { paint: ({ p }) => cloth(hex('#24282e'), p, { fold: 0.3 }) },
    });
    legs(m, 'spray', plain({ seed: 24 }), { flare: 0.008, shoe: DECK });
  }

  // --- officers: a double-breasted reefer, and tropical whites.
  {
    const m = body('officer');
    m.patch(
      column([
        [0.8, 0.09, 0.12],
        [0.81, 0.126, 0.176],
        [0.92, 0.124, 0.172],
        [1.07, 0.112, 0.155],
        [1.2, 0.124, 0.17],
        [1.33, 0.132, 0.188, { e: 2.4 }],
        [1.41, 0.118, 0.194, { e: 2.4 }],
        [1.465, 0.088, 0.152, { x: -0.01 }],
        [1.5, 0.062, 0.084, { x: -0.012 }],
        [1.512, 0.02, 0.02, { x: -0.012 }],
      ]),
      [20, 22],
      ({ p }) => {
        const [x, y, z] = p;
        const q = cloth(navy, p, { seed: 25, fold: 0.6 });
        const open =
          x > 0 ? smooth(0.003, -0.002, Math.abs(z) - (y - 1.27) * 0.4) * (y > 1.27 ? 1 : 0) : 0;
        const lapel =
          x > 0 && y > 1.27
            ? band(Math.abs(z) - (y - 1.27) * 0.4, 0.018, 0.018, 0.003) * (1 - open)
            : 0;
        const tie = open * smooth(0.017, 0.014, Math.abs(z) + (y > 1.45 ? 0.004 : 0));
        const b =
          buttons(p, 0.052, 1.0, 1.3, 0.1, 0.0105) + buttons(p, -0.052, 1.0, 1.3, 0.1, 0.0105);
        const edge = x > 0 && y < 1.27 ? line(z, -0.078, 0.002) : 0;
        const ribbon = x > 0 && Math.abs(y - 1.36) < 0.013 && Math.abs(z - 0.1) < 0.032 ? 1 : 0;
        const bar = [hex('#b03a34'), hex('#e8d47a'), hex('#3b6fb0'), white][
          Math.floor(clamp((z - 0.068) / 0.064, 0, 0.99) * 8) % 4
        ];
        let c = mix3(
          q.c,
          white.map((k) => k * 0.98),
          open,
        );
        c = mix3(c, hex('#0e1016'), tie);
        c = mix3(
          c,
          navy.map((k) => k * 1.35),
          lapel,
        );
        c = mix3(c, bar, ribbon);
        return {
          c: mix3(
            c.map((k) => k * (1 - 0.4 * edge)),
            gold,
            clamp(b),
          ),
          h: q.h + 0.004 * clamp(b) + 0.003 * lapel - 0.004 * open + 0.002 * tie,
        };
      },
      { rig: () => [TORSO, 0, 0], share: 'officer-torso', tex: 1.2 },
    );
    arms(
      m,
      'officer',
      ({ p }) => {
        const q = cloth(navy, p, { seed: 26, fold: 0.6 });
        const rings = [0.95, 0.97, 0.99, 1.01].reduce(
          (s, a) => s + band(p[1], a, 0.005, 0.0015),
          0,
        );
        return { c: mix3(q.c, gold, clamp(rings)), h: q.h + 0.001 * clamp(rings) };
      },
      { slot: 0 },
    );
    legs(m, 'officer', ({ p }) => cloth(navy, p, { seed: 27, fold: 0.6 }), {
      slot: 0,
      flare: 0.006,
      shoe: SHOE,
    });
  }
  {
    const m = body('officer-whites');
    m.patch(
      torsoShape(0.004),
      [18, 20],
      ({ p }) => {
        const q = cloth(hex('#f2f3f0'), p, { seed: 28, fold: 0.7 });
        const pk = pocket(p, 1.31, 0.078, 0.034, 0.036) + pocket(p, 1.31, -0.078, 0.034, 0.036);
        const b = buttons(p, 0, 1.0, 1.44, 0.075, 0.006);
        const belt = band(p[1], 0.975, 0.015, 0.002);
        const buckle = p[0] > 0 && Math.abs(p[2]) < 0.02 ? belt : 0;
        const c = mix3(
          q.c.map((k) => k * (1 - 0.18 * clamp(pk))),
          hex('#e4e2d8'),
          belt,
        );
        return {
          c: mix3(c, gold, clamp(b * 0.9 + buckle)),
          h: q.h - 0.002 * clamp(pk) + 0.003 * belt,
        };
      },
      { rig: () => [TORSO, 0, 0], share: 'whites-torso' },
    );
    collar(m, 'whites', ({ p }) => cloth(hex('#f2f3f0'), p, { fold: 0.3 }), 0, {
      h: 0.026,
      k: 0.006,
    });
    m.pair(
      block(-0.006, 1.468, 0.135, 0.07, 0.014, 0.1),
      [6, 10],
      ({ p }) => ({
        c: mix3(
          navy,
          gold,
          clamp([0.11, 0.128, 0.146].reduce((s, a) => s + band(p[2], a, 0.0045, 0.001), 0)),
        ),
      }),
      { rig: () => [TORSO, 0, 0], share: 'whites-epaulette' },
    );
    arms(m, 'whites', ({ p }) => cloth(hex('#f2f3f0'), p, { seed: 29, fold: 0.7 }), {
      slot: 0,
      to: 1.21,
      loose: 0.013,
    });
    legs(m, 'whites', ({ p }) => cloth(hex('#f2f3f0'), p, { seed: 30, fold: 0.7 }), {
      slot: 0,
      flare: 0.006,
      shoe: { key: 'white-shoe', c: hex('#e9e8e2'), sole: hex('#b9b3a4') },
    });
  }

  // --- pirates.
  const linen = hex('#e2d6ba');
  const sash = (m, key, c, k = 0) =>
    m
      .patch(
        column([
          [0.965, 0.06, 0.09],
          [0.97, 0.124 + k, 0.168 + k],
          [1.01, 0.128 + k, 0.17 + k],
          [1.055, 0.12 + k, 0.162 + k],
          [1.06, 0.06, 0.09],
        ]),
        [6, 18],
        ({ p }) => cloth(c, p, { seed: 31, k: 2, fold: 1.6 }),
        { rig: () => [TORSO, 0, 0], share: `${key}-sash` },
      )
      .patch(
        fin(
          [
            [0, [0.09, 1.02, 0.11]],
            [0.5, [0.115, 0.87, 0.13]],
            [1, [0.12, 0.72, 0.125]],
          ],
          [
            [0, [0.05, 1.02, 0.155]],
            [0.5, [0.05, 0.86, 0.18]],
            [1, [0.055, 0.7, 0.175]],
          ],
          [
            [0, 0.012],
            [1, 0.006],
          ],
          [0.7, 0, 0.7],
        ),
        [6, 8],
        ({ p }) => cloth(c, p, { seed: 32, k: 2, fold: 1.4 }),
        { rig: () => [TORSO, 0, 0], share: `${key}-tail` },
      );
  {
    const m = body('pirate-shirt');
    m.patch(
      torsoShape(0.012),
      [16, 18],
      ({ p }) => {
        const q = cloth(linen, p, { seed: 33, fold: 1.5 });
        const open =
          p[0] > 0 && p[1] > 1.33 ? smooth(0.003, -0.002, Math.abs(p[2]) - (p[1] - 1.33) * 0.4) : 0;
        const lacing = open * band(((p[1] * 40) % 1) - 0.5, (p[2] * 9) % 0.5, 0.06, 0.06);
        const c = mix3(q.c, hex('#a87850'), open * 0.9);
        return { c: mix3(c, hex('#4a3524'), clamp(lacing)), h: q.h - 0.003 * open };
      },
      { rig: () => [TORSO, 0, 0], share: 'pshirt-torso' },
    );
    sash(m, 'pshirt', hex('#a3261f'));
    arms(m, 'pshirt', ({ p }) => cloth(linen, p, { seed: 34, fold: 1.6 }), {
      slot: 0,
      to: 1.0,
      loose: 0.026,
    });
    legs(
      m,
      'pshirt',
      ({ p }) => {
        const q = cloth(white, p, { seed: 35 });
        const patch =
          p[0] > 0 ? (Math.max(Math.abs(p[1] - 0.6), Math.abs(p[2] - 0.09)) < 0.03 ? 1 : 0) : 0;
        return { c: q.c.map((k) => k * (1 - 0.35 * patch)), h: q.h };
      },
      { flare: 0.012, to: 0.38, shoe: PIRATE },
    );
  }
  {
    const m = body('pirate-vest');
    const stripe = (p, seed) => {
      const q = cloth(linen, p, { seed });
      return { c: mix3(q.c, hex('#7d2420'), band((p[1] * 20) % 1, 0.5, 0.2, 0.06) * 0.9), h: q.h };
    };
    m.patch(torsoShape(0.004), [16, 18], ({ p }) => stripe(p, 36), {
      rig: () => [TORSO, 0, 0],
      share: 'pvest-torso',
    });
    m.patch(
      column([
        [0.94, 0.05, 0.08],
        [0.945, 0.12, 0.166],
        [1.08, 0.114, 0.158],
        [1.24, 0.126, 0.174],
        [1.36, 0.132, 0.192, { e: 2.3 }],
        [1.43, 0.112, 0.176, { e: 2.3 }],
        [1.478, 0.08, 0.108, { x: -0.01 }],
        [1.482, 0.05, 0.07, { x: -0.01 }],
      ]),
      [13, 20],
      ({ p }) => {
        // Open down the front: the paint shows the shirt through the gap.
        const gap = 0.03 + 0.09 * smooth(1.05, 1.45, p[1]);
        const open = p[0] > 0 ? smooth(0.003, -0.002, Math.abs(p[2]) - gap) : 0;
        const f = fbm(p[0] * 20, p[1] * 20, p[2] * 20);
        const vest = leather.map((k) => k * (0.85 + 0.5 * f) * 1.35);
        const stitch =
          p[0] > 0
            ? band(Math.abs(p[2]) - gap, 0.012, 0.0015, 0.001) * ((p[1] * 90) % 1 > 0.4 ? 1 : 0)
            : 0;
        const s = stripe(p, 36);
        return {
          c: mix3(
            mix3(vest, hex('#c9a873'), stitch * 0.7),
            s.c.map((k) => k * 0.92),
            open,
          ),
          h: 0.004 * f - 0.006 * open,
        };
      },
      { rig: () => [TORSO, 0, 0], share: 'pvest-vest' },
    );
    sash(m, 'pvest', hex('#2f5a68'));
    arms(m, 'pvest', ({ p }) => stripe(p, 37), { slot: 0, to: 1.22, loose: 0.012 });
    legs(m, 'pvest', plain({ seed: 38 }), { flare: 0.014, to: 0.38, shoe: PIRATE });
  }
  {
    // The captain's long frock coat with turned-back cuffs, a crossbelt and brass buttons.
    const m = body('pirate-coat');
    m.patch(
      column([
        [0.5, 0.12, 0.15, { x: -0.02 }],
        [0.51, 0.2, 0.236, { x: -0.03 }],
        [0.7, 0.172, 0.21, { x: -0.018 }],
        [0.92, 0.138, 0.184],
        [1.06, 0.12, 0.164],
        [1.2, 0.13, 0.178],
        [1.34, 0.138, 0.198, { e: 2.4 }],
        [1.42, 0.12, 0.196, { e: 2.4 }],
        [1.478, 0.084, 0.118, { x: -0.01 }],
        [1.5, 0.04, 0.05, { x: -0.012 }],
      ]),
      [22, 24],
      ({ p }) => {
        const [x, y, z] = p;
        const q = cloth(white, p, { seed: 39, fold: 1.1 });
        const gap = 0.035 + 0.05 * smooth(1.25, 1.45, y) + 0.12 * smooth(1.0, 0.55, y);
        const open = x > 0 ? smooth(0.003, -0.002, Math.abs(z) - gap) : 0;
        const braid = x > 0 ? band(Math.abs(z) - gap, 0.012, 0.007, 0.0015) : 0;
        const b =
          x > 0
            ? 1 -
              smooth(
                0.007,
                0.009,
                Math.hypot(((y - 0.6) % 0.075) - 0.0375, Math.abs(z) - gap - 0.036),
              )
            : 0;
        const inner =
          y > 1.03
            ? cloth(linen, p, { seed: 40, fold: 1.5 }).c
            : hex('#3b2c22').map((k) => k * (0.6 + 0.5 * smooth(0.5, 1, y)));
        return {
          c: mix3(mix3(q.c, gold, clamp(braid + b)), inner, open),
          h: q.h + 0.002 * clamp(braid + b) - 0.008 * open,
        };
      },
      { rig: () => [TORSO, 0, TOP], share: 'pcoat-torso', tex: 1.2 },
    );
    sash(m, 'pcoat', hex('#6d1c1a'), 0.016);
    m.patch(
      tube(
        [
          [0, [0.09, 1.42, -0.12]],
          [0.3, [0.148, 1.27, -0.02]],
          [0.6, [0.135, 1.1, 0.1]],
          [1, [0.06, 0.98, 0.17]],
        ],
        [
          [0, 0.02],
          [1, 0.02],
        ],
        0.35,
      ),
      [12, 7],
      ({ p, u }) => ({
        c: mix3(
          leather.map((k) => k * (1.1 + 0.5 * noise(p[1] * 60, p[2] * 60))),
          gold,
          band(u, 0.42, 0.03, 0.01),
        ),
      }),
      { rig: () => [TORSO, 0, 0], share: 'pcoat-belt' },
    );
    collar(m, 'pcoat', plain({ seed: 41 }), TOP, { h: 0.05, k: 0.018 });
    arms(m, 'pcoat', plain({ seed: 42 }), {
      slot: TOP,
      loose: 0.012,
      to: 0.98,
      cuff: {
        paint: ({ p }) => ({ c: mix3(hex('#7a2620'), gold, band(p[1], 1.024, 0.005, 0.001)) }),
      },
    });
    legs(m, 'pcoat', plain({ seed: 43 }), { flare: 0.008, to: 0.38, shoe: PIRATE });
  }
}

// ------------------------------------------------------------------ heads

/** Heads are drawn a little large, so faces read at a distance. */
const BIG = 1.13;
const H = (fn) => (u, v) => {
  const p = fn(u, v);
  return [p[0] * BIG, 1.515 + (p[1] - 1.515) * BIG, p[2] * BIG];
};
/** Painter for a head patch, in the unscaled coordinates the shapes are written in. */
const HP = (paint) => (q) =>
  paint({ ...q, p: [q.p[0] / BIG, 1.515 + (q.p[1] - 1.515) / BIG, q.p[2] / BIG] });

const skull = column([
  [1.528, 0.004, 0.004, { x: 0.03 }],
  [1.533, 0.034, 0.03, { x: 0.03 }],
  [1.55, 0.058, 0.046, { x: 0.023 }],
  [1.58, 0.077, 0.061, { x: 0.012 }],
  [1.62, 0.09, 0.071, { x: 0.003 }],
  [1.66, 0.095, 0.0755, { x: -0.001 }],
  [1.71, 0.097, 0.077, { x: -0.004 }],
  [1.755, 0.083, 0.067, { x: -0.006 }],
  [1.785, 0.053, 0.044, { x: -0.008 }],
  [1.8, 0.004, 0.004, { x: -0.01 }],
]);
/** A shell over the skull, `t(p, φ)` metres proud of it; φ is the angle from straight ahead. */
const shell = (t) => (u, v) => {
  const p = skull(u, v);
  const n = [p[0] / 0.0095, (p[1] - 1.66) / 0.0196, p[2] / 0.0059];
  const l = Math.hypot(...n) || 1;
  const k = t(p, Math.abs(v - 0.5) * TAU);
  return p.map((q, i) => q + (k * n[i]) / l);
};
const hairline = curve([
  [0, 1.752],
  [0.5, 1.748],
  [0.85, 1.722],
  [1.15, 1.672],
  [1.42, 1.632],
  [1.75, 1.628],
  [2.2, 1.585],
  [Math.PI, 1.566],
]);

const strands = (p, v, k = 1) => {
  const n = noise(v * 190 * k, p[1] * 16, 3);
  const w = fbm(v * 42 * k, p[1] * 11, 7, 3);
  return { c: [1, 1, 1].map(() => 0.62 + 0.34 * n + 0.2 * (w - 0.5)), h: 0.003 * n + 0.004 * w };
};
const headRig = (slot) => ({ rig: () => [HEAD, 0, slot] });

function face(m) {
  m.patch(
    column([
      [1.44, 0.05, 0.052, { x: -0.014 }],
      [1.5, 0.046, 0.047, { x: -0.012 }],
      [1.57, 0.049, 0.05, { x: -0.008 }],
      [1.6, 0.02, 0.02, { x: -0.008 }],
    ]),
    [5, 12],
    ({ p }) => ({
      c: [0.93, 0.9, 0.88].map((k) => k * (0.96 + 0.08 * noise(p[0] * 50, p[2] * 50))),
    }),
    { ...headRig(SKIN), share: 'neck' },
  )
    .patch(
      H(skull),
      [18, 20],
      HP(({ p }) => {
        const [x, y, z] = p;
        const front = smooth(0.02, 0.05, x);
        const az = Math.abs(z);
        const pore = 0.97 + 0.06 * fbm(x * 90, y * 90, z * 90, 3);
        // Multiplied by the skin tone: warm cheeks and nose, darker sockets, lips.
        const cheek = front * (1 - smooth(0.012, 0.03, Math.hypot(az - 0.043, y - 1.612)));
        const socket =
          front * (1 - smooth(0.012, 0.024, Math.hypot((az - 0.031) * 0.85, (y - 1.664) * 1.2)));
        const lipTop = y > 1.5815 ? 0.0065 : 0.0085;
        const lips =
          front * (1 - smooth(0.75, 1.05, Math.hypot(az / 0.023, (y - 1.5815) / lipTop)));
        const mouth =
          front *
          (1 - smooth(0.0008, 0.002, Math.abs(y - 1.5815 - 0.9 * z * z * 6))) *
          (az < 0.022 ? 1 : 0);
        const chin = front * band(y, 1.566, 0.003, 0.006) * (az < 0.014 ? 1 : 0);
        const fold =
          front *
          band(az - 0.024 - (1.612 - y) * 0.35, 0, 0.001, 0.004) *
          smooth(1.578, 1.588, y) *
          smooth(1.618, 1.608, y);
        let c = [1, 0.985, 0.975].map((k) => k * pore);
        c = mix3(c, [1.0, 0.8, 0.76], cheek * 0.42);
        c = mix3(c, [0.8, 0.68, 0.66], socket * 0.4);
        c = mix3(c, [0.86, 0.55, 0.52], lips * 0.75);
        c = mix3(c, [0.4, 0.2, 0.19], mouth * 0.8);
        c = c.map((k) => k * (1 - 0.1 * chin - 0.14 * fold));
        return { c, h: -0.006 * socket + 0.003 * lips - 0.003 * mouth - 0.002 * fold };
      }),
      { ...headRig(SKIN), share: 'face', tex: 1.5 },
    )
    // Nose, ears, eyes and brows.
    .patch(
      H(
        tube(
          [
            [0, [0.083, 1.678, 0]],
            [0.45, [0.101, 1.648, 0]],
            [0.8, [0.113, 1.622, 0]],
            [1, [0.094, 1.609, 0]],
          ],
          [
            [0, 0.007],
            [0.5, 0.0105],
            [0.8, 0.0135],
            [1, 0.006],
          ],
          1.12,
        ),
      ),
      [8, 9],
      HP(({ p }) => {
        const tip = 1 - smooth(0.008, 0.022, Math.hypot(p[1] - 1.622, p[2]));
        const nostril =
          p[1] < 1.6125 ? 1 - smooth(0.0015, 0.0045, Math.abs(Math.abs(p[2]) - 0.006)) : 0;
        return {
          c: mix3(
            mix3([1, 0.97, 0.955], [1, 0.8, 0.76], tip * 0.4),
            [0.42, 0.24, 0.22],
            nostril * 0.5,
          ),
        };
      }),
      { ...headRig(SKIN), share: 'nose' },
    )
    .pair(
      H(ball(-0.004, 1.645, 0.079, 0.0165, 0.026, 0.0095)),
      [6, 8],
      HP(({ p }) => {
        const r = Math.hypot((p[0] + 0.002) / 0.0165, (p[1] - 1.646) / 0.026);
        return {
          c: mix3([0.98, 0.86, 0.83], [0.68, 0.48, 0.45], smooth(0.62, 0.3, r) * 0.7),
          h: -0.004 * smooth(0.6, 0.3, r),
        };
      }),
      { ...headRig(SKIN), share: 'ear', tex: 0.8 },
    )
    .pair(
      H(ball(0.0775, 1.664, 0.0305, 0.013, 0.0092, 0.0158)),
      [6, 10],
      HP(({ p }) => {
        const d = Math.hypot(p[1] - 1.6635, p[2] - 0.0302);
        const iris = 1 - smooth(0.0056, 0.0066, d);
        const pupil = 1 - smooth(0.0026, 0.0034, d);
        const lid = smooth(1.6685, 1.6705, p[1] + 9 * (p[2] - 0.0305) ** 2);
        const glint = 1 - smooth(0.0012, 0.0022, Math.hypot(p[1] - 1.666, p[2] - 0.0325));
        let c = mix3([0.95, 0.94, 0.92], hex('#4b3a28'), iris);
        c = mix3(c, hex('#0a0908'), pupil);
        c = mix3(c, [1, 1, 1], glint);
        return { c: mix3(c, hex('#241a16'), lid) };
      }),
      { ...headRig(0), share: 'eye', tex: 1.6 },
    )
    .pair(
      H(
        tube(
          [
            [0, [0.093, 1.6835, 0.0135]],
            [0.5, [0.089, 1.689, 0.032]],
            [1, [0.075, 1.6805, 0.0495]],
          ],
          [
            [0, 0.0045],
            [0.5, 0.0045],
            [1, 0.0015],
          ],
          0.7,
        ),
      ),
      [6, 6],
      ({ p, u }) => ({ c: [1, 1, 1].map(() => 0.6 + 0.3 * noise(u * 40, p[1] * 300)) }),
      { ...headRig(HAIR), share: 'brow', tex: 0.7 },
    );
}

const HAIRS = {
  short: 0.016,
  trim: 0.011,
  crop: 0.006,
  curly: 0.034,
  bun: 0.012,
  tail: 0.012,
  long: 0.015,
};

function hair(m, style) {
  const thick = HAIRS[style];
  const curls = style === 'curly';
  m.patch(
    H(
      shell((p, a) => {
        const on = smooth(-0.004, 0.011, p[1] - hairline(a));
        const bump = curls ? 0.016 * (noise(p[0] * 52, p[1] * 52, p[2] * 52) - 0.3) : 0;
        const lift = style === 'short' ? 0.007 * smooth(1.2, 0.2, a) * smooth(1.74, 1.77, p[1]) : 0;
        return mix(-0.012, thick + bump + lift, on);
      }),
    ),
    [18, 22],
    HP(({ p, v }) => {
      if (!curls) return strands(p, v);
      const d = cells(p[0] * 95, p[1] * 95, p[2] * 95);
      return {
        c: [1, 1, 1].map(() => 0.5 + 0.45 * smooth(0.75, 0.1, d.d1)),
        h: 0.009 * (1 - d.d1),
      };
    }),
    { ...headRig(HAIR), share: `hair-${curls ? 'curly' : 'plain'}` },
  );
  const wisps = ({ p, v }) => strands(p, v * 0.5);
  if (style === 'bun')
    m.patch(H(ball(-0.108, 1.69, 0, 0.034, 0.033, 0.036)), [8, 12], wisps, {
      ...headRig(HAIR),
      share: 'bun',
    });
  if (style === 'tail')
    m.patch(
      H(
        tube(
          [
            [0, [-0.095, 1.7, 0]],
            [0.2, [-0.135, 1.695, 0]],
            [0.6, [-0.15, 1.61, 0]],
            [1, [-0.128, 1.5, 0]],
          ],
          [
            [0, 0.013],
            [0.12, 0.017],
            [0.4, 0.027],
            [0.8, 0.02],
            [1, 0.003],
          ],
        ),
      ),
      [12, 9],
      ({ p, u, v }) =>
        u > 0.08 && u < 0.17 ? { c: [0.25, 0.25, 0.28] } : strands([p[0], p[1] * 0.4, p[2]], v),
      { ...headRig(HAIR), share: 'tail' },
    );
  if (style === 'long')
    m.patch(
      H(
        column([
          [1.44, 0.01, 0.03, { x: -0.066 }],
          [1.452, 0.024, 0.074, { x: -0.07 }],
          [1.53, 0.038, 0.09, { x: -0.066 }],
          [1.62, 0.05, 0.094, { x: -0.052 }],
          [1.7, 0.06, 0.088, { x: -0.042 }],
          [1.74, 0.02, 0.04, { x: -0.03 }],
        ]),
      ),
      [11, 14],
      ({ p, v }) => strands([p[0], p[1] * 0.4, p[2]], v),
      { ...headRig(HAIR), share: 'long' },
    );
}

function beard(m, full) {
  m.patch(
    H(
      shell((p, a) => {
        const jaw = smooth(1.625 + 0.02 * smooth(0.9, 1.3, a), 1.6, p[1]) * smooth(1.62, 1.4, a);
        const lip =
          1 -
          (1 - smooth(1.0, 1.35, Math.hypot(p[2] / 0.022, (p[1] - 1.581) / 0.0085))) *
            (a < 0.6 ? 1 : 0);
        const nose = 1 - smooth(1.602, 1.61, p[1]) * smooth(0.45, 0.3, a);
        const on = jaw * lip * nose;
        const tuft = full * 0.026 * smooth(1.57, 1.54, p[1]) * smooth(1.0, 0.2, a);
        return mix(-0.01, 0.0085 + 0.007 * full + tuft, on);
      }),
    ),
    [16, 22],
    HP(({ p, v }) => {
      const n = noise(v * 160, p[1] * 60, 5);
      return { c: [1, 1, 1].map(() => 0.55 + 0.42 * n), h: 0.004 * n };
    }),
    { ...headRig(HAIR), share: `beard-${full}` },
  );
}

/** A brim: inner radius follows the head, outer radius r(φ), raised by lift(φ, t). */
const brim =
  (y, r, lift, thick = 0.004) =>
  (u, v) => {
    const a = v * TAU;
    const f = Math.abs(v - 0.5) * TAU;
    const top = u < 0.5;
    const t = top ? 2 * u : 2 - 2 * u;
    const out = r(f, a);
    const d = mix(0.09, 0.098 + out, t);
    const w = mix(0.07, 0.08 + out, t);
    return [
      -0.006 - d * Math.cos(a),
      y + lift(f, t, a) + (top ? thick : -thick) * (1 - 0.6 * t),
      w * Math.sin(a),
    ];
  };
const visor = (y, len, droop) =>
  fin(
    [
      [0, [0.035, y + 0.004, -0.078]],
      [0.2, [0.07 + len * 0.55, y - droop * 0.6, -0.06]],
      [0.5, [0.092 + len, y - droop, 0]],
      [0.8, [0.07 + len * 0.55, y - droop * 0.6, 0.06]],
      [1, [0.035, y + 0.004, 0.078]],
    ],
    [
      [0, [0.028, y + 0.004, -0.076]],
      [0.2, [0.066, y + 0.004, -0.058]],
      [0.5, [0.088, y + 0.004, 0]],
      [0.8, [0.066, y + 0.004, 0.058]],
      [1, [0.028, y + 0.004, 0.076]],
    ],
    [
      [0, 0.003],
      [0.5, 0.005],
      [1, 0.003],
    ],
    [0.2, 1, 0],
  );
const above =
  (y0, t, soft = 0.006) =>
  (p) =>
    mix(-0.014, t, smooth(y0 - soft, y0 + soft, p[1]));

const HATS = {
  dixie(m) {
    // The American sailor's white cotton cap with its upturned brim.
    m.patch(
      H(shell(above(1.738, 0.02))),
      [14, 18],
      HP(({ p }) => cloth([0.95, 0.95, 0.94], p, { fold: 0.8, k: 2 })),
      { ...headRig(0), share: 'dixie-crown' },
    );
    m.patch(
      H(
        column([
          [1.722, 0.095, 0.075, { x: -0.005 }],
          [1.724, 0.108, 0.088, { x: -0.005 }],
          [1.75, 0.116, 0.096, { x: -0.005 }],
          [1.785, 0.121, 0.101, { x: -0.005 }],
          [1.79, 0.112, 0.092, { x: -0.005 }],
        ]),
      ),
      [7, 20],
      HP(({ p }) => {
        const rows = Math.sin((p[1] - 1.72) * 900);
        const q = cloth([0.97, 0.97, 0.96], p, { fold: 0.3 });
        return { c: q.c.map((k) => k * (0.97 + 0.03 * rows)), h: 0.0008 * rows };
      }),
      { ...headRig(0), share: 'dixie-brim' },
    );
  },
  beanie(m) {
    m.patch(
      H(shell((p) => above(1.715, 0.022)(p) + 0.018 * smooth(1.76, 1.8, p[1]))),
      [16, 20],
      HP(({ p, v }) => {
        const rib = 0.5 + 0.5 * Math.sin(v * TAU * 34);
        const cuff = smooth(1.752, 1.747, p[1]);
        const row = 0.5 + 0.5 * Math.sin(p[1] * 1500);
        return {
          c: [1, 1, 1].map(() => (0.7 + 0.22 * rib + 0.08 * row) * (1 - 0.12 * cuff)),
          h: 0.003 * rib + 0.006 * cuff,
        };
      }),
      { ...headRig(HAT), share: 'beanie' },
    );
  },
  cap(m) {
    m.patch(
      H(
        shell(
          (p, a) => above(1.722, 0.018)(p) + 0.006 * smooth(0.9, 0, a) * smooth(1.75, 1.77, p[1]),
        ),
      ),
      [14, 20],
      HP(({ p, v }) => {
        const q = cloth([0.94, 0.94, 0.94], p, { fold: 0.25 });
        const seam = band((v * 6) % 1, 0.5, 0.01, 0.012);
        const button = smooth(0.012, 0.009, Math.hypot(p[0] + 0.01, p[2]));
        const badge = p[0] > 0 ? smooth(0.02, 0.017, Math.hypot((p[1] - 1.752) * 1.2, p[2])) : 0;
        return {
          c: mix3(
            q.c.map((k) => k * (1 - 0.25 * seam) * (1 - 0.3 * button)),
            [1, 1, 1],
            badge * 0.8,
          ),
          h: -0.002 * seam + 0.003 * button + 0.002 * badge,
        };
      }),
      { ...headRig(HAT), share: 'cap' },
    ).patch(
      H(visor(1.724, 0.062, 0.012)),
      [14, 8],
      HP(({ p }) => cloth([0.9, 0.9, 0.9], p, { fold: 0.1 })),
      { ...headRig(HAT), share: 'cap-visor' },
    );
  },
  hardhat(m) {
    m.patch(
      H(shell((p) => above(1.712, 0.03)(p) + 0.012 * smooth(1.74, 1.8, p[1]))),
      [16, 20],
      HP(({ p }) => {
        const ridge = band(p[2], 0, 0.008, 0.004) + band(Math.abs(p[2]), 0.034, 0.005, 0.004);
        const scuff = smooth(0.62, 0.7, fbm(p[0] * 40, p[1] * 40, p[2] * 40));
        const badge =
          p[0] > 0.05
            ? smooth(0.014, 0.012, Math.max(Math.abs(p[2]) * 0.7, Math.abs(p[1] - 1.752)))
            : 0;
        return {
          c: mix3(
            [0.97, 0.97, 0.97].map((k) => k * (1 - 0.18 * scuff)),
            hex('#25406b'),
            badge,
          ),
          h: 0.006 * clamp(ridge),
        };
      }),
      { ...headRig(HAT), share: 'hardhat' },
    ).patch(
      H(
        brim(
          1.716,
          (f) => 0.022 + 0.026 * smooth(1.0, 0.2, f),
          (f, t) => -0.005 * t,
        ),
      ),
      [8, 22],
      () => ({ c: [0.93, 0.93, 0.93] }),
      { ...headRig(HAT), share: 'hardhat-brim' },
    );
  },
  helmet(m) {
    // Lifeboat crew helmet: over the ears, with a chin strap.
    m.patch(
      H(
        shell((p, a) => {
          const low = 1.735 - 0.115 * smooth(0.7, 1.25, a);
          return mix(
            -0.014,
            0.03 + 0.008 * smooth(1.75, 1.8, p[1]),
            smooth(low - 0.006, low + 0.006, p[1]),
          );
        }),
      ),
      [18, 22],
      HP(({ p }) => {
        const stripe = band(p[2], 0, 0.014, 0.002);
        const vent =
          band(Math.abs(p[2]), 0.036, 0.004, 0.002) *
          (Math.abs(((p[0] * 22 + 9) % 1) - 0.5) < 0.28 ? 1 : 0) *
          (p[1] > 1.755 ? 1 : 0);
        return {
          c: mix3(mix3([0.96, 0.96, 0.96], hex('#e8eef0'), stripe), hex('#16181c'), vent),
          h: -0.005 * vent,
        };
      }),
      { ...headRig(HAT), share: 'helmet' },
    ).patch(
      H(
        tube(
          [
            [0, [0.012, 1.64, 0.078]],
            [0.3, [0.028, 1.56, 0.052]],
            [0.5, [0.034, 1.527, 0]],
            [0.7, [0.028, 1.56, -0.052]],
            [1, [0.012, 1.64, -0.078]],
          ],
          [
            [0, 0.007],
            [1, 0.007],
          ],
          0.45,
        ),
      ),
      [12, 6],
      () => ({ c: hex('#1b1e23') }),
      { ...headRig(0), share: 'strap' },
    );
  },
  souwester(m) {
    const wax = HP(({ p }) => {
      const f = fbm(p[0] * 22, p[1] * 22, p[2] * 22);
      const seam = band(
        (Math.atan2(p[2], p[0]) / TAU) * 6 + 6 - Math.floor((Math.atan2(p[2], p[0]) / TAU) * 6 + 6),
        0.5,
        0.012,
        0.02,
      );
      return {
        c: [1, 1, 1].map(() => (0.84 + 0.22 * f) * (1 - 0.25 * seam)),
        h: 0.004 * f - 0.002 * seam,
      };
    });
    m.patch(
      H(shell((p) => above(1.716, 0.024)(p) + 0.01 * smooth(1.76, 1.8, p[1]))),
      [14, 20],
      wax,
      { ...headRig(HAT), share: 'souwester' },
    ).patch(
      H(
        brim(
          1.722,
          (f) => 0.034 + 0.062 * smooth(1.4, 3, f),
          (f, t) => -0.02 * t - 0.055 * t * smooth(1.2, 3, f) + 0.022 * t * smooth(0.8, 0, f),
        ),
      ),
      [10, 24],
      wax,
      { ...headRig(HAT), share: 'souwester-brim' },
    );
  },
  straw(m) {
    const weave = (hat) =>
      HP(({ p }) => {
        const r = Math.hypot(p[0], p[2]);
        const a = Math.atan2(p[2], p[0]);
        const w = 0.5 + 0.5 * Math.sin((hat ? p[1] : r) * 900) * Math.sin(a * 60);
        const ribbon = hat ? band(p[1], 1.742, 0.013, 0.002) : 0;
        return {
          c: mix3(
            hex('#e3c583').map((k) => k * (0.76 + 0.28 * w)),
            hex('#1f3b66'),
            ribbon,
          ),
          h: 0.0016 * w,
        };
      });
    m.patch(
      H(shell((p) => above(1.72, 0.024)(p) + 0.014 * smooth(1.76, 1.79, p[1]))),
      [14, 18],
      weave(true),
      { ...headRig(0), share: 'straw' },
    ).patch(
      H(
        brim(
          1.725,
          () => 0.066,
          (f, t, a) => -0.01 * t + 0.006 * t * Math.sin(3 * a),
        ),
      ),
      [8, 24],
      weave(false),
      { ...headRig(0), share: 'straw-brim' },
    );
  },
  bandana(m) {
    const dots = HP(({ p }) => {
      const d = cells(p[0] * 34, p[1] * 34, p[2] * 34);
      const q = cloth([0.86, 0.86, 0.86], p, { k: 3, fold: 1.3 });
      return { c: mix3(q.c, [1.0, 1.0, 1.0], smooth(0.25, 0.18, d.d1) * 0.9), h: q.h };
    });
    m.patch(
      H(
        shell((p, a) =>
          mix(-0.014, 0.017, smooth(-0.005, 0.005, p[1] - (1.722 - 0.045 * smooth(1.2, 2.6, a)))),
        ),
      ),
      [14, 20],
      dots,
      { ...headRig(HAT), share: 'bandana' },
    );
    m.patch(H(ball(-0.12, 1.682, 0, 0.016, 0.016, 0.02)), [6, 8], dots, {
      ...headRig(HAT),
      share: 'knot',
      tex: 0.6,
    });
    for (const s of [-1, 1])
      m.patch(
        H(
          fin(
            [
              [0, [-0.12, 1.69, 0.004 * s]],
              [1, [-0.158, 1.6, 0.034 * s]],
            ],
            [
              [0, [-0.126, 1.67, 0.002 * s]],
              [1, [-0.186, 1.585, 0.012 * s]],
            ],
            [
              [0, 0.004],
              [1, 0.002],
            ],
            [0, 0.3, 1],
          ),
        ),
        [5, 6],
        dots,
        { ...headRig(HAT), share: 'knot-tail', tex: 0.6 },
      );
  },
  peaked(m) {
    m.patch(
      H(
        column([
          [1.715, 0.09, 0.07, { x: -0.005 }],
          [1.718, 0.108, 0.088, { x: -0.005 }],
          [1.755, 0.11, 0.09, { x: -0.003 }],
          [1.76, 0.114, 0.095, { x: -0.002 }],
          [1.785, 0.142, 0.124, { x: 0.004 }],
          [1.802, 0.146, 0.128, { x: 0.008 }],
          [1.812, 0.128, 0.11, { x: 0.01 }],
          [1.82, 0.01, 0.01, { x: 0.01 }],
        ]),
      ),
      [15, 22],
      HP(({ p, u }) => {
        const bandC = smooth(1.758, 1.755, p[1]);
        const cord = band(p[1], 1.7225, 0.0035, 0.001) * (p[0] > -0.02 ? 1 : 0);
        const badge =
          p[0] > 0.05 ? 1 - smooth(0.015, 0.0175, Math.hypot(p[2], (p[1] - 1.75) * 0.72)) : 0;
        const wreath = badge * (0.7 + 0.3 * Math.sin(Math.atan2(p[1] - 1.75, p[2]) * 9));
        const pipe = band(u, 0.8, 0.012, 0.006);
        let c = mix3([0.96, 0.96, 0.95], hex('#12161f'), bandC);
        c = c.map((k) => k * (1 - 0.14 * pipe) * (0.95 + 0.07 * fbm(p[0] * 20, p[2] * 20)));
        return {
          c: mix3(mix3(c, gold, clamp(cord)), gold, wreath),
          h: 0.003 * clamp(cord) + 0.006 * badge,
        };
      }),
      { ...headRig(0), share: 'peaked', tex: 1.1 },
    ).patch(
      H(visor(1.72, 0.05, 0.022)),
      [14, 8],
      HP(({ p }) => {
        const oak =
          band(finAt(0).c, 0, 0, 1) * 0 +
          smooth(0.112, 0.118, Math.hypot(p[0], p[2] * 1.05)) *
            (noise(p[2] * 160, p[0] * 160) > 0.42 ? 1 : 0) *
            smooth(0.142, 0.136, Math.hypot(p[0], p[2]));
        return { c: mix3(hex('#0c0e12'), gold, oak * 0.9) };
      }),
      { ...headRig(0), share: 'peaked-visor' },
    );
  },
  tricorn(m) {
    const felt = hex('#2b211c');
    m.patch(
      H(shell((p) => above(1.722, 0.022)(p) + 0.016 * smooth(1.76, 1.79, p[1]))),
      [14, 18],
      HP(({ p }) => ({
        c: felt.map((k) => k * (0.8 + 0.5 * fbm(p[0] * 30, p[1] * 30, p[2] * 30))),
      })),
      { ...headRig(0), share: 'tricorn' },
    ).patch(
      // Turned up on three sides: points at the front and at both back corners.
      H(
        brim(
          1.726,
          (f, a) => 0.05 + 0.055 * Math.pow(0.5 - 0.5 * Math.cos(3 * a), 2) - 0.012,
          (f, t, a) => 0.088 * t * Math.pow(0.5 + 0.5 * Math.cos(3 * a), 0.8) + 0.018 * t,
          0.004,
        ),
      ),
      [12, 36],
      HP(({ p, u }) => {
        const edge = band(u, 0.5, 0.035, 0.012);
        const c = felt.map((k) => k * (0.8 + 0.5 * fbm(p[0] * 30, p[1] * 30, p[2] * 30)));
        return { c: mix3(c, gold, edge), h: 0.002 * edge };
      }),
      { ...headRig(0), share: 'tricorn-brim' },
    );
  },
};

function eyepatch(m) {
  m.patch(
    H(ball(0.082, 1.664, 0.031, 0.014, 0.017, 0.021)),
    [6, 8],
    ({ p }) => ({ c: hex('#15110f').map((k) => k * (0.8 + 0.6 * noise(p[1] * 80, p[2] * 80))) }),
    { ...headRig(0), share: 'eyepatch' },
  ).patch(
    H(
      shell((p, a) => {
        const s = p[2] > 0 ? 1.672 + 0.012 * smooth(0.4, 1.8, a) : 1.68 + 0.045 * smooth(0, 1.8, a);
        return mix(-0.01, 0.004, band(p[1], s, 0.003, 0.003));
      }),
    ),
    [40, 20],
    () => ({ c: hex('#15110f') }),
    { ...headRig(0), share: 'eyepatch-band', tex: 0.2 },
  );
}

/** Wrap-around sunglasses. */
function shades(m) {
  m.pair(
    H(ball(0.086, 1.664, 0.031, 0.011, 0.0155, 0.022)),
    [6, 9],
    ({ p }) => ({ c: mix3(hex('#0d1014'), hex('#4a6a86'), smooth(1.68, 1.71, p[1]) * 0.7) }),
    { ...headRig(0), share: 'lens' },
  ).pair(
    H(
      tube(
        [
          [0, [0.082, 1.669, 0.05]],
          [0.5, [0.04, 1.668, 0.079]],
          [1, [-0.006, 1.662, 0.084]],
        ],
        [
          [0, 0.004],
          [1, 0.0035],
        ],
      ),
    ),
    [6, 6],
    () => ({ c: hex('#0d1014') }),
    { ...headRig(0), share: 'temple', tex: 0.5 },
  );
}

/** Things people carry; `lantern` hangs from its ring at the origin. */
function gear(pack) {
  const brass = ({ p }) => ({
    c: hex('#b98d3e').map((k) => k * (0.75 + 0.4 * noise(p[0] * 90, p[1] * 90, p[2] * 90))),
  });
  const lamp = { rig: () => [TORSO, 0, 0] };
  pack
    .model('lantern')
    .patch(
      column([
        [-0.33, 0.05, 0.05],
        [-0.327, 0.066, 0.066],
        [-0.295, 0.066, 0.066],
        [-0.285, 0.05, 0.05],
        [-0.28, 0.02, 0.02],
      ]),
      [6, 14],
      brass,
      { ...lamp, share: 'lamp-base' },
    )
    .patch(
      column([
        [-0.29, 0.03, 0.03],
        [-0.28, 0.046, 0.046],
        [-0.22, 0.056, 0.056],
        [-0.15, 0.044, 0.044],
        [-0.14, 0.03, 0.03],
      ]),
      [7, 14],
      ({ p, v }) => {
        const wire = band((v * 4) % 1, 0.5, 0.03, 0.02);
        const flame = smooth(0.1, 0, Math.abs(p[1] + 0.225));
        return { c: mix3(mix3(hex('#ffd98a'), hex('#fff7dc'), flame), hex('#6a5126'), wire) };
      },
      { ...lamp, share: 'lamp-glass' },
    )
    .patch(
      column([
        [-0.15, 0.03, 0.03],
        [-0.147, 0.054, 0.054],
        [-0.125, 0.042, 0.042],
        [-0.1, 0.024, 0.024],
        [-0.085, 0.024, 0.024],
        [-0.08, 0.004, 0.004],
      ]),
      [7, 14],
      brass,
      { ...lamp, share: 'lamp-cap' },
    )
    .patch(
      tube(
        [
          [0, [0, -0.12, 0.05]],
          [0.25, [0, -0.04, 0.05]],
          [0.5, [0, 0, 0]],
          [0.75, [0, -0.04, -0.05]],
          [1, [0, -0.12, -0.05]],
        ],
        [
          [0, 0.0045],
          [1, 0.0045],
        ],
      ),
      [12, 5],
      brass,
      { ...lamp, share: 'lamp-bail', tex: 0.6 },
    );

  // Binoculars resting on the chest, on a strap round the neck.
  const black = ({ p }) => ({
    c: hex('#17191d').map((k) => k * (0.8 + 0.6 * noise(p[1] * 80, p[2] * 80))),
  });
  pack
    .model('gear-binoculars')
    .pair(
      tube(
        [
          [0, [0.15, 1.3, 0.034]],
          [0.5, [0.157, 1.255, 0.037]],
          [1, [0.165, 1.2, 0.04]],
        ],
        [
          [0, 0.02],
          [0.35, 0.023],
          [0.5, 0.032],
          [1, 0.034],
        ],
      ),
      [6, 9],
      ({ p }) => (p[1] < 1.205 ? { c: hex('#5d7f94') } : black({ p })),
      { ...lamp, share: 'barrel' },
    )
    .pair(
      tube(
        [
          [0, [0.148, 1.29, 0.045]],
          [0.45, [0.132, 1.42, 0.09]],
          [0.7, [0.03, 1.53, 0.09]],
          [1, [-0.075, 1.54, 0]],
        ],
        [
          [0, 0.006],
          [1, 0.006],
        ],
        1.8,
      ),
      [10, 5],
      black,
      { ...lamp, share: 'neckstrap', tex: 0.5 },
    );
  // A clipboard in the left hand.
  pack.model('gear-clipboard').patch(
    block(0.05, 0.79, -0.205, 0.2, 0.27, 0.012),
    [8, 12],
    ({ p }) => {
      const page = Math.abs(p[0] - 0.05) < 0.085 && p[1] < 0.89 && p[1] > 0.67 ? 1 : 0;
      const ink =
        page *
        band((p[1] * 55) % 1, 0.5, 0.12, 0.1) *
        (noise(p[0] * 120, Math.floor(p[1] * 55)) > 0.35 ? 1 : 0);
      const clip = Math.abs(p[0] - 0.05) < 0.03 && p[1] > 0.895 ? 1 : 0;
      return {
        c: mix3(
          mix3(mix3(hex('#8a6238'), hex('#f5f3ea'), page), hex('#37415a'), ink * 0.8),
          hex('#c9ced2'),
          clip,
        ),
      };
    },
    { rig: () => [ARM_L, 1, 0], share: 'clipboard' },
  );
  // A coil of line over the shoulder, across the body.
  const m = pack.model('gear-rope');
  for (const k of [0, 1, 2])
    m.patch(
      tube(
        [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => {
          const a = (i / 8) * TAU;
          const c = Math.cos(a);
          const s_ = Math.sin(a);
          return [
            i / 8,
            [
              (0.155 + 0.004 * k) * s_,
              1.25 + 0.27 * c - 0.02 * k,
              -0.02 + 0.17 * c + 0.02 * (k - 1),
            ],
          ];
        }),
        [
          [0, 0.0125],
          [1, 0.0125],
        ],
      ),
      [20, 6],
      ({ p, u, v }) => ({
        c: hex('#cdb282').map(
          (q) =>
            q *
            (0.7 + 0.35 * (0.5 + 0.5 * Math.sin((u * 70 + v) * TAU))) *
            (0.95 + 0.1 * noise(p[0] * 90, p[1] * 90)),
        ),
      }),
      { ...lamp, share: 'rope' },
    );
}

export function build(pack) {
  pack.span = 0.62;
  pack.detail = 0.78;
  bodies(pack);
  // One face for all; the app tints it and puts the head models over it.
  face(pack.model('face'));
  for (const style of Object.keys(HAIRS)) hair(pack.model(`hair-${style}`), style);
  beard(pack.model('beard-close'), 0);
  beard(pack.model('beard-full'), 1);
  for (const [name, make] of Object.entries(HATS)) make(pack.model(`hat-${name}`));
  eyepatch(pack.model('eyepatch'));
  shades(pack.model('shades'));
  gear(pack);
}
