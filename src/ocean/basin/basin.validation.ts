/** V5, V6 and the dispersive checks of the grid solver, against published solutions. */
import { describe, expect, it } from 'vitest';
import { GridSolver } from './solver';

const G = 9.81;
const flume = (nx: number, dx: number, bed: (x: number) => number, dispersive = false) =>
  new GridSolver({
    nx,
    ny: 1,
    dx,
    dy: 1e3,
    gravity: G,
    bed: Array.from({ length: nx }, (_, i) => bed((i + 0.5) * dx)),
    dispersive,
  });
const run = (s: GridSolver, t: number) => {
  while (s.t < t - 1e-9) s.step(t - s.t);
};
const level = (s: GridSolver, i: number) => s.h[s.at(i, 0)]! + s.z[s.at(i, 0)]!;

describe('V5 — dam break on a dry bed (Ritter 1892)', () => {
  const [L, at, h0, t] = [100, 50, 1, 6];
  const c0 = Math.sqrt(G * h0);
  const ritter = (x: number) => {
    const s = (x - at) / t;
    if (s <= -c0) return h0;
    if (s >= 2 * c0) return 0;
    return (2 * c0 - s) ** 2 / (9 * G);
  };
  const error = (nx: number) => {
    const dx = L / nx;
    const s = flume(nx, dx, () => 0);
    s.setState((i) => ({ eta: (i + 0.5) * dx < at ? h0 : 0 }));
    run(s, t);
    let e = 0;
    for (let i = 0; i < nx; i++) e += Math.abs(s.h[s.at(i, 0)]! - ritter((i + 0.5) * dx)) * dx;
    return e / (h0 * L);
  };
  it('converges on the exact profile at first order or better', () => {
    const e = [100, 200, 400].map(error);
    console.info('V5 L1 error', e.map((v) => v.toExponential(2)).join(' '));
    expect(e[2]).toBeLessThan(1.5e-3);
    expect(Math.log2(e[0]! / e[2]!) / 2).toBeGreaterThan(0.9);
  });
});

describe('V6 — solitary wave run-up on a plane beach (Synolakis 1987)', () => {
  // His law R/d = 2.831 √cotβ (H/d)^1.25 is for waves that do not break (H/d < 0.82 cotβ^−1.11)
  // on beaches with √cotβ well above 0.288 (H/d)^−½; both cases here are.
  const runUp = (H: number, cot: number, dx: number) => {
    const d = 1;
    const k = Math.sqrt((3 * H) / 4);
    // The wave starts half a wavelength (Synolakis' measure) in front of the toe.
    const x0 = 25;
    const toe = x0 + Math.acosh(Math.sqrt(20)) / k;
    const L = toe + cot * (d + 0.15);
    const s = flume(Math.round(L / dx), dx, (x) => Math.max(-d, -d + (x - toe) / cot));
    s.setState((i) => {
      const eta = H / Math.cosh(k * ((i + 0.5) * dx - x0)) ** 2;
      return { eta, u: (Math.sqrt(G * (d + H)) * eta) / (d + eta) };
    });
    let top = 0;
    while (s.t < 45) {
      s.step();
      for (let i = s.nx - 1; i > 0 && top < level(s, i); i--)
        if (s.h[s.at(i, 0)]! > 1e-3) top = level(s, i);
    }
    return top;
  };
  it.each([
    [0.0185, 19.85],
    [0.01, 30],
  ])('H/d = %s on a 1:%s beach', (H, cot) => {
    const theory = 2.831 * Math.sqrt(cot) * H ** 1.25;
    const e = [0.2, 0.1, 0.05].map((dx) => runUp(H, cot, dx) / theory - 1);
    console.info(`V6 run-up error ${e.map((v) => `${(100 * v).toFixed(1)} %`).join(', ')}`);
    expect(Math.abs(e[2]!)).toBeLessThan(0.05);
  });
});

/** Period of the first standing wave in a closed flume of depth 1, from its zero crossings. */
function seichePeriod(kh: number, dispersive: boolean): number {
  const L = Math.PI / kh;
  const nx = 40;
  const dx = L / nx;
  const s = flume(nx, dx, () => -1, dispersive);
  s.setState((i) => ({ eta: 0.002 * Math.cos((kh * (i + 0.5) * L) / nx) }));
  const crossings: number[] = [];
  let last = level(s, 0);
  while (crossings.length < 9) {
    s.step();
    const now = level(s, 0);
    if (now * last < 0) crossings.push(s.t - (s.dt * now) / (now - last));
    last = now;
  }
  return (crossings[8]! - crossings[0]!) / 4;
}

describe('standing waves in a closed basin', () => {
  it('shallow water: the period is twice the length over √(gd) (Merian 1828)', () => {
    const kh = 0.2;
    expect(seichePeriod(kh, false) / ((2 * Math.PI) / kh / Math.sqrt(G))).toBeCloseTo(1, 2);
  });
  it.each([0.5, 1, 2, 3])('with dispersion: linear wave theory within 3 %% at kd = %s', (kh) => {
    const airy = (2 * Math.PI) / Math.sqrt(G * kh * Math.tanh(kh));
    const T = seichePeriod(kh, true);
    console.info(`kd ${kh}: T/T_Airy ${(T / airy).toFixed(4)}`);
    expect(Math.abs(T / airy - 1)).toBeLessThan(0.03);
  });
});

describe('solitary wave with dispersion', () => {
  it('keeps its height and speed where shallow water would steepen it into a bore', () => {
    const [H, d, dx] = [0.1, 1, 0.1];
    const c = Math.sqrt(G * (d + H));
    const k = Math.sqrt((3 * H) / (4 * d ** 3));
    const travel = (dispersive: boolean) => {
      const s = flume(1200, dx, () => -d, dispersive);
      s.setState((i) => {
        const eta = H / Math.cosh(k * ((i + 0.5) * dx - 25)) ** 2;
        return { eta, u: (c * eta) / (d + eta) };
      });
      run(s, 60 / c);
      let best = 0;
      for (let i = 0; i < s.nx; i++) if (level(s, i) > level(s, best)) best = i;
      let steep = 0;
      for (let i = 1; i < s.nx; i++) steep = Math.max(steep, level(s, i - 1) - level(s, i));
      // Steepest face of the crest it started with.
      const face = (4 * H * k * dx) / Math.sqrt(27);
      return { height: level(s, best) / H, x: (best + 0.5) * dx - 25, steepening: steep / face };
    };
    const wave = travel(true);
    const bore = travel(false);
    console.info('solitary', wave, 'shallow water', bore);
    expect(Math.abs(wave.height - 1)).toBeLessThan(0.05);
    expect(Math.abs(wave.x / 60 - 1)).toBeLessThan(0.02);
    expect(wave.steepening).toBeLessThan(1.1);
    expect(bore.steepening).toBeGreaterThan(3);
  });
});
