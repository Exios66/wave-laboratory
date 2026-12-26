import { describe, expect, it } from 'vitest';
import { GridSolver } from './solver';

const G = 9.81;

describe('GridSolver', () => {
  it.each([false, true])(
    'leaves still water still over an uneven, partly dry bed (dispersive %s)',
    (dispersive) => {
      const [nx, ny] = [24, 18];
      const bed = Array.from({ length: nx * ny }, (_, c) => {
        const [i, j] = [c % nx, Math.floor(c / nx)];
        return -2 + 2.6 * Math.exp(-((i - 14) ** 2 + (j - 9) ** 2) / 12) + 0.3 * Math.sin(i * j);
      });
      const s = new GridSolver({ nx, ny, dx: 0.5, dy: 0.4, gravity: G, bed, dispersive });
      const v0 = s.volume();
      for (let n = 0; n < 40; n++) s.step();
      let fastest = 0;
      for (let k = 0; k < s.h.length; k++)
        fastest = Math.max(fastest, Math.abs(s.p[k]!), Math.abs(s.q[k]!));
      expect(fastest).toBeLessThan(1e-12);
      expect(s.volume()).toBeCloseTo(v0, 10);
    },
  );

  it.each([false, true])(
    'keeps the volume and never a negative depth in a violent slosh (dispersive %s)',
    (dispersive) => {
      const [nx, ny] = [30, 20];
      const bed = Array.from({ length: nx * ny }, (_, c) => -1 + 0.06 * (c % nx));
      const s = new GridSolver({
        nx,
        ny,
        dx: 0.5,
        dy: 0.5,
        gravity: G,
        bed,
        dispersive,
        manning: 0.01,
      });
      s.setState((i, j) => ({ eta: i < 8 && j < 10 ? 1.2 : -0.3 }));
      const v0 = s.volume();
      let low = 0;
      for (let n = 0; n < 200; n++) {
        s.step();
        low = Math.min(low, ...s.h);
      }
      expect(low).toBeGreaterThanOrEqual(0);
      expect(Math.abs(s.volume() / v0 - 1)).toBeLessThan(1e-3);
      expect(Number.isFinite(s.volume())).toBe(true);
    },
  );

  it('treats x and y alike', () => {
    const n = 24;
    const bed = Array.from({ length: n * n }, () => -1);
    const s = new GridSolver({ nx: n, ny: n, dx: 0.5, dy: 0.5, gravity: G, bed, dispersive: true });
    s.setState((i, j) => ({ eta: 0.2 * Math.exp(-((i - 8) ** 2 + (j - 8) ** 2) / 10) }));
    for (let k = 0; k < 30; k++) s.step();
    let worst = 0;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++)
        worst = Math.max(worst, Math.abs(s.h[s.at(i, j)]! - s.h[s.at(j, i)]!));
    // P is solved for before Q in each round, so the two agree to the coupling's tolerance.
    expect(worst).toBeLessThan(2e-4);
  });

  it('sends waves in through the open side and lets them out again', () => {
    const [nx, d, H] = [200, 1, 0.02];
    const c = Math.sqrt(G * d);
    const pulse = (t: number) => (t < 2 ? H * Math.sin((Math.PI * t) / 2) ** 2 : 0);
    const s = new GridSolver({
      nx,
      ny: 3,
      dx: 0.1,
      dy: 0.5,
      gravity: G,
      bed: new Array<number>(nx * 3).fill(-d),
      incoming: { eta: (_, t) => pulse(t), speed: c },
    });
    // The crest comes in at 1 s and is half-way, 10 m in, 3.2 s later.
    let high = 0;
    while (s.t < 5) {
      s.step();
      high = Math.max(high, s.h[s.at(nx / 2, 1)]! - d);
    }
    expect(high / H).toBeGreaterThan(0.985);
    expect(high / H).toBeLessThan(1.015);
    // Across, back from the far wall and out: hardly anything is left inside.
    while (s.t < 18) s.step();
    let left = 0;
    for (let i = 0; i < nx; i++) left = Math.max(left, Math.abs(s.h[s.at(i, 1)]! - d));
    expect(left / H).toBeLessThan(0.05);
  });
});
