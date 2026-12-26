/**
 * A walled basin in the open sea with water of its own, solved on a grid (solver.ts). It is a
 * rectangle: x' runs along it from the wave side at x' = 0 to the far end, y' across it.
 *
 * Waves can come in from the sea outside, but nothing goes the other way: the open sea does not
 * feel the basin.
 */
import type { Basin as BasinConfig } from '../../schema/experiment';
import type { FluidSample, SurfaceSample } from '../oceanField';
import { CFL, GridSolver, MS_B } from './solver';

/** Grid cells of a basin at most. */
export const MAX_CELLS = 40_000;
/**
 * Work the grid is sized for: cell updates per simulated second. Either comes to some 0.2 s of
 * a slow laptop's time.
 */
const CELL_STEPS_PER_SECOND = { shallow: 350_000, dispersive: 180_000 };
/** Cells across a basin at least. */
const MIN_ACROSS = 4;
/** Height of a breakwater above still water [depths]. */
const CREST = 0.35;

/** What the view needs once: where the basin is and what its bed looks like. */
export interface BasinInfo {
  /** Centre (x east, y north) [m]. */
  x: number;
  y: number;
  /** Unit vector along the basin. */
  dirX: number;
  dirY: number;
  length: number;
  width: number;
  depth: number;
  nx: number;
  ny: number;
  /** Bed height above still water at each cell centre, row by row [m]. */
  bed: Float32Array;
  /** Height of the walls above still water [m]. */
  wall: number;
  /** Height of the waves to expect, for shading them [m]. */
  height: number;
  /** The x' = 0 side is open to incoming waves. */
  open: boolean;
}

/** The water at one time: elevation [m] and white water (0–1) of each cell, interleaved. */
export interface BasinFrame {
  t: number;
  water: Float32Array;
}

/** Cells along and across a basin: as fine as its running cost allows. */
export function basinGrid(b: BasinConfig, gravity: number): { nx: number; ny: number } {
  const area = b.length * b.width;
  const c = Math.sqrt(gravity * b.depth);
  // Steps per second go as c/size, cells as area/size².
  const size = Math.max(
    Math.cbrt((2 * area * c) / (CFL * CELL_STEPS_PER_SECOND[b.model])),
    Math.sqrt(area / MAX_CELLS),
    b.length / 2000,
  );
  return {
    nx: Math.max(16, Math.round(b.length / size)),
    ny: Math.max(MIN_ACROSS, Math.round(b.width / size)),
  };
}

/** Bed height above still water at (x', y') [m]. */
export function bedHeight(b: BasinConfig, x: number, y: number): number {
  const { bed, depth, length, width } = b;
  switch (bed.kind) {
    case 'flat':
      return -depth;
    case 'beach':
      return -depth + Math.max(0, x - bed.toe * length) / bed.slope;
    case 'shoal': {
      const r = Math.hypot(x - bed.at * length, y - width / 2) / bed.radius;
      return -depth + (r < 1 ? bed.height * depth * (1 - r * r) : 0);
    }
    case 'harbour': {
      // A breakwater with sloping sides across the basin, and the entrance in its middle.
      const half = 0.02 * length + 0.5 * depth;
      const top = (CREST + 1) * depth;
      const along = Math.abs(x - bed.at * length);
      const end = Math.abs(y - width / 2) - bed.gap / 2;
      const face = Math.min(half - along, end);
      return -depth + Math.min(top, Math.max(0, face * 1.5));
    }
  }
}

/** Speed of a small wave of a period in the basin's own equations [m/s]. */
export function modelPhaseSpeed(b: BasinConfig, gravity: number, period: number): number {
  const d = b.depth;
  const w2 = ((2 * Math.PI) / period) ** 2;
  if (b.model === 'shallow') return Math.sqrt(gravity * d);
  // ω²(1 + (B+⅓)K) = g K (1 + B K)/d with K = (kd)².
  const [a2, a1, a0] = [(gravity * MS_B) / d, gravity / d - (MS_B + 1 / 3) * w2, -w2];
  const K = (-a1 + Math.sqrt(a1 * a1 - 4 * a2 * a0)) / (2 * a2);
  return Math.sqrt(w2 / K) * d;
}

type OpenSea = (x: number, y: number, t: number) => number;

interface Level {
  t: number;
  /** Elevation and velocities per solver cell, halo included. */
  eta: Float64Array;
  u: Float64Array;
  v: Float64Array;
}

export class Basin {
  readonly config: BasinConfig;
  readonly info: BasinInfo;
  readonly solver: GridSolver;
  private readonly rho: number;
  private readonly g: number;
  /** Steps shorter than this mean that the solution has run away [s]. */
  private readonly shortest: number;
  private a: Level;
  private b: Level;
  /** Elevation of the sea outside in each row of the open side, when it comes from there. */
  private readonly outside: Float64Array;
  private readonly local = { x: 0, y: 0 };

  constructor(config: BasinConfig, env: { gravity: number; waterDensity: number }) {
    this.config = config;
    this.g = env.gravity;
    this.rho = env.waterDensity;
    const { nx, ny } = basinGrid(config, env.gravity);
    const dx = config.length / nx;
    const dy = config.width / ny;
    const bed = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        bed[j * nx + i] = bedHeight(config, (i + 0.5) * dx, (j + 0.5) * dy);
    // A compass bearing β points along (sin β, cos β).
    const heading = (config.headingDeg * Math.PI) / 180;
    const waves = config.waves;
    this.info = {
      x: config.x,
      y: config.y,
      dirX: Math.sin(heading),
      dirY: Math.cos(heading),
      length: config.length,
      width: config.width,
      depth: config.depth,
      nx,
      ny,
      bed,
      wall: Math.max(0.6 * config.depth, 1.6 * startHeight(config)),
      height: Math.max(0.05 * config.depth, 0.6 * startHeight(config)),
      open: waves.kind !== 'none',
    };
    this.outside = new Float64Array(ny);
    this.solver = new GridSolver({
      nx,
      ny,
      dx,
      dy,
      gravity: env.gravity,
      bed,
      manning: config.roughness,
      dispersive: config.model === 'dispersive',
      incoming: this.incoming(),
    });
    this.start();
    this.shortest = this.solver.stableStep() / 100;
    this.a = this.level();
    this.b = this.level();
    this.save(this.a);
    this.save(this.b);
  }

  private incoming(): { eta: (row: number, t: number) => number; speed: number } | null {
    const w = this.config.waves;
    if (w.kind === 'none') return null;
    if (w.kind === 'sea')
      return { eta: (row) => this.outside[row]!, speed: Math.sqrt(this.g * this.config.depth) };
    const omega = (2 * Math.PI) / w.period;
    return {
      eta: (_, t) => (w.height / 2) * Math.min(1, t / (2 * w.period)) * Math.sin(omega * t),
      speed: modelPhaseSpeed(this.config, this.g, w.period),
    };
  }

  private start(): void {
    const { start, length, width, depth: d } = this.config;
    const { dx, dy } = this.solver;
    const x = (i: number) => (i + 0.5) * dx;
    const y = (j: number) => (j + 0.5) * dy;
    switch (start.kind) {
      case 'still':
        return;
      case 'dam':
        this.solver.setState((i) => ({ eta: x(i) < start.at * length ? start.rise : -start.drop }));
        return;
      case 'tilt':
        this.solver.setState((i) => ({
          eta: start.height * Math.cos((Math.PI * x(i)) / length),
        }));
        return;
      case 'hump':
        this.solver.setState((i, j) => {
          const r = Math.hypot(x(i) - start.at * length, y(j) - start.across * width);
          return { eta: start.height * Math.exp(-((r / start.radius) ** 2)) };
        });
        return;
      case 'solitary': {
        const H = start.height;
        const k = Math.sqrt((3 * H) / (4 * d ** 3));
        const c = Math.sqrt(this.g * (d + H));
        // It starts clear of the wall behind it: 2 % of its height reaches back that far.
        const x0 = Math.min(length / 3, Math.acosh(Math.sqrt(50)) / k);
        this.solver.setState((i) => {
          const eta = H / Math.cosh(k * (x(i) - x0)) ** 2;
          return { eta, u: (c * eta) / (d + eta) };
        });
      }
    }
  }

  private level(): Level {
    const n = this.solver.h.length;
    return { t: 0, eta: new Float64Array(n), u: new Float64Array(n), v: new Float64Array(n) };
  }

  private save(l: Level): void {
    const s = this.solver;
    l.t = s.t;
    for (let k = 0; k < s.h.length; k++) {
      l.eta[k] = s.h[k]! + s.z[k]!;
      l.u[k] = s.velocity(s.p[k]!, s.h[k]!);
      l.v[k] = s.velocity(s.q[k]!, s.h[k]!);
    }
  }

  /** Step the water on until it brackets time t. `openSea`: elevation of the sea outside. */
  advance(t: number, openSea: OpenSea): void {
    while (this.b.t < t - 1e-9) {
      if (this.config.waves.kind === 'sea') this.readOutside(openSea);
      const next = this.a;
      this.a = this.b;
      this.b = next;
      if (!(this.solver.step() > this.shortest)) {
        throw new Error(
          'The water in the basin became unstable. Try lower waves, a deeper basin or the ' +
            'shallow-water model.',
        );
      }
      this.save(this.b);
    }
  }

  private readOutside(openSea: OpenSea): void {
    const { x, y, dirX, dirY, length, width, ny } = this.info;
    for (let j = 0; j < ny; j++) {
      const across = ((j + 0.5) / ny - 0.5) * width;
      this.outside[j] = openSea(
        x - (dirX * length) / 2 - dirY * across,
        y - (dirY * length) / 2 + dirX * across,
        this.solver.t,
      );
    }
  }

  /** Whether a world point is over the basin; remembers its place in it for the next sample. */
  contains(x: number, y: number): boolean {
    const { dirX, dirY, length, width } = this.info;
    const ex = x - this.info.x;
    const ey = y - this.info.y;
    const along = ex * dirX + ey * dirY + length / 2;
    const across = -ex * dirY + ey * dirX + width / 2;
    this.local.x = along;
    this.local.y = across;
    return along >= 0 && along <= length && across >= 0 && across <= width;
  }

  private weights(): { k: number; fx: number; fy: number } {
    const s = this.solver;
    const gx = this.local.x / s.dx - 0.5;
    const gy = this.local.y / s.dy - 0.5;
    const i = Math.min(s.nx - 1, Math.max(-1, Math.floor(gx)));
    const j = Math.min(s.ny - 1, Math.max(-1, Math.floor(gy)));
    return { k: s.at(i, j), fx: gx - i, fy: gy - j };
  }

  /** Bed depth under still water at a point of the basin [m] (negative: dry land). */
  bedDepth(x: number, y: number): number {
    this.contains(x, y);
    const { k, fx, fy } = this.weights();
    return -bilinear(this.solver.z, k, this.solver.stride, fx, fy);
  }

  /** Surface at a world point in the basin (call `contains` first with the same point). */
  surface(t: number, out: SurfaceSample): SurfaceSample {
    const { k, fx, fy } = this.weights();
    const { a, b } = this;
    const s = this.solver.stride;
    const span = b.t - a.t;
    const w = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 1;
    const at = (l: Level, d: number) => bilinear(l.eta, k + d, s, fx, fy);
    const e0 = at(a, 0);
    const e1 = at(b, 0);
    out.eta = (1 - w) * e0 + w * e1;
    out.etaT = span > 0 ? (e1 - e0) / span : 0;
    const row = Math.floor(k / s);
    const col = k - row * s;
    const [l, r] = [col > 0 ? 1 : 0, col < s - 2 ? 1 : 0];
    const [dn, up] = [row > 0 ? s : 0, row < this.solver.ny + 2 ? s : 0];
    const grad = (lo: number, hi: number) =>
      (1 - w) * (at(a, hi) - at(a, -lo)) + w * (at(b, hi) - at(b, -lo));
    const sx = grad(l, r) / ((l + r) * this.solver.dx);
    const sy = grad(dn, up) / (((dn + up) / s) * this.solver.dy);
    const { dirX, dirY } = this.info;
    out.slopeX = sx * dirX - sy * dirY;
    out.slopeY = sx * dirY + sy * dirX;
    return out;
  }

  /** Flow at a height z in the water of the point last asked about (the same at every depth). */
  flow(z: number, t: number, eta: number, etaT: number, out: Omit<FluidSample, 'eta'>): void {
    const { k, fx, fy } = this.weights();
    const { a, b } = this;
    const s = this.solver.stride;
    const span = b.t - a.t;
    const w = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 1;
    const u = (1 - w) * bilinear(a.u, k, s, fx, fy) + w * bilinear(b.u, k, s, fx, fy);
    const v = (1 - w) * bilinear(a.v, k, s, fx, fy) + w * bilinear(b.v, k, s, fx, fy);
    const bed = bilinear(this.solver.z, k, s, fx, fy);
    const { dirX, dirY } = this.info;
    out.u = u * dirX - v * dirY;
    out.v = u * dirY + v * dirX;
    out.w = eta > bed ? (etaT * Math.max(0, z - bed)) / (eta - bed) : 0;
    out.pressure = this.rho * this.g * Math.max(0, eta - z);
  }

  /** The water for the view. */
  frame(t: number): BasinFrame {
    const s = this.solver;
    const { a, b } = this;
    const span = b.t - a.t;
    const w = span > 0 ? Math.min(1, Math.max(0, (t - a.t) / span)) : 1;
    const water = new Float32Array(2 * s.nx * s.ny);
    let o = 0;
    for (let j = 0; j < s.ny; j++) {
      let k = s.at(0, j);
      for (let i = 0; i < s.nx; i++, k++) {
        water[o++] = (1 - w) * a.eta[k]! + w * b.eta[k]!;
        water[o++] = s.foam[k]!;
      }
    }
    return { t, water };
  }
}

/** Largest height above still water the basin starts or is fed with [m]. */
function startHeight(b: BasinConfig): number {
  const s = b.start;
  const first = s.kind === 'still' ? 0 : s.kind === 'dam' ? s.rise : s.height;
  return Math.max(first, b.waves.kind === 'maker' ? b.waves.height : 0);
}

function bilinear(a: Float64Array, k: number, s: number, fx: number, fy: number): number {
  return (
    (1 - fy) * ((1 - fx) * a[k]! + fx * a[k + 1]!) +
    fy * ((1 - fx) * a[k + s]! + fx * a[k + s + 1]!)
  );
}

/** What the basin cannot show well, in words for the user. */
export function basinWarnings(b: BasinConfig, gravity: number): string[] {
  const out: string[] = [];
  const cell = b.length / basinGrid(b, gravity).nx;
  const { waves, start, depth } = b;
  const tooHigh = 'higher than 0.78 of the depth: it breaks at once.';
  if (waves.kind === 'maker' && waves.height > 0) {
    const length = modelPhaseSpeed(b, gravity, waves.period) * waves.period;
    const kd = (2 * Math.PI * depth) / length;
    if (length < 12 * cell) {
      out.push(
        `Basin: only ${(length / cell).toFixed(0)} grid cells to a wave, so waves die out on the ` +
          'way. Use longer waves or a smaller basin.',
      );
    }
    if (kd > (b.model === 'shallow' ? 0.5 : 3)) {
      out.push(
        b.model === 'shallow'
          ? 'Basin: these waves are too short for the shallow-water model. Use the Boussinesq model.'
          : 'Basin: these waves are too short for the Boussinesq model (under two depths long).',
      );
    }
    if (waves.height > 0.78 * depth) out.push(`Basin: the wavemaker's waves are ${tooHigh}`);
  }
  if (start.kind === 'solitary' && start.height > 0.78 * depth)
    out.push(`Basin: the solitary wave is ${tooHigh}`);
  return out;
}
