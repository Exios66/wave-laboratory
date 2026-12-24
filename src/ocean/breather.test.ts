import { describe, expect, it } from 'vitest';
import type { WaveSystem } from '../schema/experiment';
import { WaveSystemSchema } from '../schema/experiment';
import { env } from '../test/fixtures';
import { BREATHER_MAX_STEEPNESS, breatherEnvelope, solveBreather } from './breather';
import { nonlinearKinematics, nonlinearSurface } from './nonlinearEval';
import { OceanField } from './oceanField';
import { mirrorNonlinearSample, packNonlinear } from '../render/ocean/nonlinearMirror';
import { resolveSea } from './systems';

const breather = (o: Record<string, unknown> = {}): WaveSystem =>
  WaveSystemSchema.parse({
    id: 'b',
    name: 'Breather',
    kind: 'breather',
    directionDeg: 270,
    height: 4,
    period: 9,
    focusX: 0,
    focusY: 0,
    focusTime: 60,
    ...o,
  });
const G = 9.80665;
const flat = () => ({ eta: 0, dEta: 0, etaT: 0, disp: 0 });

describe('Peregrine breather', () => {
  it('solves the nonlinear Schrödinger equation of deep-water waves', () => {
    // i(q_t + c_g q_x) − ω/(8k²) q_xx − ½ ω k² |q|² q = 0, checked by finite differences.
    const s = solveBreather({ height: 4, period: 9, gravity: G });
    const { a0, k, omega, cg } = s;
    const q = (x: number, t: number): [number, number] => {
      const e = breatherEnvelope(s, x, t);
      const c = Math.cos(-e.turn);
      const sn = Math.sin(-e.turn);
      return [a0 * (e.re * c - e.im * sn), a0 * (e.re * sn + e.im * c)];
    };
    const hx = 0.5;
    const ht = 0.05;
    let worst = 0;
    for (const [x, t] of [
      [0, 0],
      [30, 5],
      [-80, 40],
      [250, -60],
      [12, 90],
    ] as const) {
      const d = (i: 0 | 1) => {
        const f = (dx: number, dt: number) => q(x + dx, t + dt)[i];
        return {
          t: (f(0, ht) - f(0, -ht)) / (2 * ht),
          x: (f(hx, 0) - f(-hx, 0)) / (2 * hx),
          xx: (f(hx, 0) - 2 * f(0, 0) + f(-hx, 0)) / (hx * hx),
        };
      };
      const re = d(0);
      const im = d(1);
      const [qr, qi] = q(x, t);
      const m2 = qr * qr + qi * qi;
      const disp = omega / (8 * k * k);
      const nl = 0.5 * omega * k * k * m2;
      const r1 = -(im.t + cg * im.x) - disp * re.xx - nl * qr;
      const r2 = re.t + cg * re.x - disp * im.xx - nl * qi;
      worst = Math.max(worst, Math.hypot(r1, r2) / (0.5 * omega * k * k * a0 ** 3));
    }
    expect(worst).toBeLessThan(2e-3);
  });

  it('peaks at three times the background amplitude, as a crest, at the focus', () => {
    const sea = resolveSea([breather({ focusX: 120, focusY: -40, focusTime: 75 })], env({}));
    const w = sea.nonlinear[0]!;
    expect(w.kind).toBe('breather');
    expect(nonlinearSurface(w, 120, -40, 75, flat()).eta).toBeCloseTo(6, 6);
    // Far away it is the plain background wave.
    let max = 0;
    for (let x = 0; x < 200; x += 1) {
      max = Math.max(max, nonlinearSurface(w, 60_000 + x, 0, 75, flat()).eta);
    }
    expect(max).toBeGreaterThan(1.95);
    expect(max).toBeLessThan(2.05);
  });

  it('gives slopes, rates and velocities that match its own surface', () => {
    const w = resolveSea([breather({ directionDeg: 235 })], env({})).nonlinear[0]!;
    const h = 1e-3;
    for (let i = 0; i < 60; i++) {
      const x = Math.sin(i * 12.9) * 200;
      const y = Math.cos(i * 7.3) * 200;
      const t = (i * 2.7) % 120;
      const s = nonlinearSurface(w, x, y, t, flat());
      const f = (dx: number, dt: number) =>
        nonlinearSurface(w, x + dx * w.dirX, y + dx * w.dirY, t + dt, flat()).eta;
      expect(s.dEta).toBeCloseTo((f(h, 0) - f(-h, 0)) / (2 * h), 5);
      expect(s.etaT).toBeCloseTo((f(0, h) - f(0, -h)) / (2 * h), 5);
      const kin = nonlinearKinematics(w, x, y, t, 0, { head: 0, uh: 0, w: 0 });
      expect(kin.head).toBeCloseTo(s.eta, 6);
      // To the order of the theory the surface rises with the water in it.
      expect(Math.abs(kin.w - s.etaT)).toBeLessThan(0.15 * w.omega * 6);
    }
  });

  it('holds the background below the steepness at which the peak would break, and says so', () => {
    const s = solveBreather({ height: 12, period: 8, gravity: G });
    expect(s.k * s.a0).toBeCloseTo(BREATHER_MAX_STEEPNESS, 6);
    expect(s.notice).toMatch(/break/);
    expect(solveBreather({ height: 4, period: 9, gravity: G }).notice).toBeUndefined();
  });

  it('warns when the water is too shallow for a breather', () => {
    const w = resolveSea([breather({ period: 12 })], env({ depth: 15 })).nonlinear[0]!;
    expect(w.notice).toMatch(/deep water/);
  });

  it('is drawn as the physics feels it (shader mirror)', () => {
    const e = env({ choppiness: 0.8 });
    const sea = resolveSea([breather({ directionDeg: 200, focusX: 50 })], e);
    const packed = packNonlinear(sea.nonlinear, e.depth);
    const w = sea.nonlinear[0]!;
    for (let i = 0; i < 300; i++) {
      const x = Math.sin(i * 12.9898) * 400;
      const y = Math.cos(i * 78.233) * 400;
      const t = (i % 40) * 3.1;
      const s = nonlinearSurface(w, x, y, t, flat());
      const m = mirrorNonlinearSample(packed, x, y, t, 0.8, 0.01);
      expect(Math.abs(m.z - s.eta)).toBeLessThan(1e-3);
      expect(Math.abs(m.x - 0.8 * s.disp * w.dirX)).toBeLessThan(1e-3);
      expect(Math.abs(m.slope[0] - s.dEta * w.dirX)).toBeLessThan(1e-3);
    }
  });

  it('counts its background, not its peak, toward the significant height', () => {
    const f = new OceanField([breather()], env({}), { physicsGrid: 32 });
    expect(4 * Math.sqrt(f.representedVariance)).toBeCloseTo(Math.SQRT2 * 4, 2);
  });
});

describe('focus points in a current', () => {
  // Waves live in the moving water, but the focus is set (and marked) in the world.
  const e = env({ currentSpeed: 1.5, currentDirectionDeg: 90, choppiness: 0 });
  const peakAt = (w: WaveSystem) => {
    const f = new OceanField([w], e, { physicsGrid: 32 });
    f.prepare(60);
    let best = { x: 0, eta: -Infinity };
    for (let x = -150; x <= 150; x += 1) {
      const eta = f.surface(x, 0, 60).eta;
      if (eta > best.eta) best = { x, eta };
    }
    return best;
  };
  it('puts the breather’s peak where it was asked for', () => {
    const p = peakAt(breather());
    expect(Math.abs(p.x)).toBeLessThan(3);
    expect(p.eta).toBeGreaterThan(5.8);
  });
  it('puts a focused group’s crest where it was asked for', () => {
    const p = peakAt({
      id: 'f',
      name: 'F',
      kind: 'focused',
      enabled: true,
      directionDeg: 270,
      crestHeight: 6,
      tp: 10,
      focusX: 0,
      focusY: 0,
      focusTime: 60,
      seed: 1,
    });
    expect(Math.abs(p.x)).toBeLessThan(3);
  });
});
