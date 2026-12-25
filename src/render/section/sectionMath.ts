/**
 * The cross-section's geometry and its tracer particles, free of Three.js so they are unit
 * tested. World frame: x east, y north, z up.
 */
import { SECTION_CHANNELS, type SectionRequest, type SectionSlice } from '../../sim/section';

/** `v` rounded up to 1, 2 or 5 times a power of ten. */
export function niceStep(v: number): number {
  const decade = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-6)) + 1e-9));
  const m = v / decade;
  return decade * (m <= 1.0001 ? 1 : m <= 2.0001 ? 2 : m <= 5.0001 ? 5 : 10);
}

/**
 * Length and depth of the slice for a camera `distance` metres away: wide enough to fill the
 * view, deep enough for the keel, never below the seabed. Both move in steps, so a slow zoom
 * does not re-grid the slice every frame.
 */
export function sectionSize(
  distance: number,
  draft: number,
  waterDepth: number,
): { length: number; depth: number } {
  const length = Math.pow(1.25, Math.ceil(Math.log(Math.max(2.4 * distance, 30)) / Math.log(1.25)));
  const wanted = Math.max(0.35 * distance, 1.6 * draft, 5);
  const step = niceStep(wanted / 5);
  return { length, depth: Math.min(waterDepth, Math.ceil(wanted / step - 1e-9) * step) };
}

/** Unit normal of the slice on the side of `eye` (world), where the sea is cut away. */
export function sectionNormal(
  r: Pick<SectionRequest, 'x' | 'y' | 'dirX' | 'dirY'>,
  eye: { x: number; y: number },
): [number, number] {
  const side = (eye.x - r.x) * -r.dirY + (eye.y - r.y) * r.dirX;
  return side >= 0 ? [-r.dirY, r.dirX] : [r.dirY, -r.dirX];
}

/** Whether two slices share a grid, so one can be blended into the other. */
export function sameGrid(a: SectionSlice, b: SectionSlice): boolean {
  return (
    a.columns === b.columns &&
    a.levels === b.levels &&
    a.length === b.length &&
    a.depth === b.depth &&
    a.dirX * b.dirX + a.dirY * b.dirY > 0.9999 &&
    Math.hypot(a.x - b.x, a.y - b.y) < 0.1 * a.length
  );
}

/** Blend of two slices on the same grid at weight w (0 = a, 1 = b), into `out` (b's shape). */
export function blendSlices(
  a: SectionSlice,
  b: SectionSlice,
  w: number,
  out: SectionSlice,
): SectionSlice {
  const mix = (p: number, q: number) => p + (q - p) * w;
  out.x = mix(a.x, b.x);
  out.y = mix(a.y, b.y);
  out.t = mix(a.t, b.t);
  for (let i = 0; i < b.eta.length; i++) out.eta[i] = mix(a.eta[i]!, b.eta[i]!);
  for (let i = 0; i < b.field.length; i++) out.field[i] = mix(a.field[i]!, b.field[i]!);
  return out;
}

export interface SliceSample {
  eta: number;
  head: number;
  u: number;
  w: number;
}

/** Column left of `s` metres along the slice, and the share of the way to the next one. */
function columnAt(slice: SectionSlice, s: number): [number, number] {
  const last = slice.columns - 1;
  const f = Math.min(Math.max((s / slice.length + 0.5) * last, 0), last - 1e-6);
  const i = Math.floor(f);
  return [i, f - i];
}

/** Where the slice's water ends at `s` metres along it: the seabed, or the slice's own floor. */
export function bedHeight(slice: SectionSlice, s: number): number {
  const [i, tx] = columnAt(slice, s);
  const z = (col: number) =>
    slice.field[((slice.levels - 1) * slice.columns + col) * SECTION_CHANNELS]!;
  return z(i) + (z(i + 1) - z(i)) * tx;
}

/** Read the slice at `s` metres along it and height z (clamped into the water). */
export function sampleSlice(slice: SectionSlice, s: number, z: number): SliceSample {
  const { columns, levels, field, eta } = slice;
  const [i, tx] = columnAt(slice, s);
  const read = (col: number): [number, number, number] => {
    const o = (j: number) => (j * columns + col) * SECTION_CHANNELS;
    let j = 0;
    while (j < levels - 2 && field[o(j + 1)]! > z) j++;
    const z0 = field[o(j)]!;
    const z1 = field[o(j + 1)]!;
    const t = z0 > z1 ? Math.min(Math.max((z0 - z) / (z0 - z1), 0), 1) : 0;
    const v = (c: number) => field[o(j) + c]! + (field[o(j + 1) + c]! - field[o(j) + c]!) * t;
    return [v(1), v(2), v(3)];
  };
  const a = read(i);
  const b = read(i + 1);
  return {
    eta: eta[i]! + (eta[i + 1]! - eta[i]!) * tx,
    head: a[0] + (b[0] - a[0]) * tx,
    u: a[1] + (b[1] - a[1]) * tx,
    w: a[2] + (b[2] - a[2]) * tx,
  };
}

/** Rest depths of the tracers, as shares of the slice's depth. */
export const TRACER_ROWS = [0.06, 0.15, 0.27, 0.42, 0.62, 0.85] as const;
export const TRACER_COLUMNS = 17;
export const TRAIL_POINTS = 30;
/**
 * Time over which a tracer is drawn back to its rest point [s]. Water in waves drifts slowly
 * forward (Stokes drift); without this the particles would leave the picture.
 */
const RETURN_TIME = 45;

/**
 * Water particles that ride the slice's velocity and leave a trail about one wave period long.
 * Rest points sit on a grid fixed in the world along the slice, so a moving ship passes them.
 */
export class SectionTracers {
  readonly count = TRACER_COLUMNS * TRACER_ROWS.length;
  /** Offsets from rest: (along, up) per tracer [m]. */
  private readonly offset = new Float64Array(2 * this.count);
  /** Rest points: (absolute distance along the slice direction, height) per tracer. */
  private readonly rest = new Float64Array(2 * this.count);
  /** Newest-first trail of offsets: (along, up) × TRAIL_POINTS per tracer. */
  private readonly trail = new Float32Array(2 * TRAIL_POINTS * this.count);
  private spacing = 0;
  private depth = 0;
  private dir: [number, number] = [0, 0];
  private t = Number.NaN;
  private trailT = Number.NaN;

  reset(): void {
    this.offset.fill(0);
    this.trail.fill(0);
    this.t = this.trailT = Number.NaN;
  }

  /** Move the particles to the slice's time. `period`: the sea's mean period [s]. */
  update(slice: SectionSlice, period: number): void {
    const origin = slice.x * slice.dirX + slice.y * slice.dirY;
    const spacing = niceStep(slice.length / TRACER_COLUMNS / 1.4);
    const turned = this.dir[0] * slice.dirX + this.dir[1] * slice.dirY < 0.9999;
    if (turned || spacing !== this.spacing || slice.depth !== this.depth) {
      this.reset();
      this.rest.fill(Number.NaN);
      this.spacing = spacing;
      this.depth = slice.depth;
      this.dir = [slice.dirX, slice.dirY];
    }
    const first = Math.round(origin / spacing) - (TRACER_COLUMNS - 1) / 2;
    for (let c = 0; c < TRACER_COLUMNS; c++) {
      const slot = (((first + c) % TRACER_COLUMNS) + TRACER_COLUMNS) % TRACER_COLUMNS;
      for (let r = 0; r < TRACER_ROWS.length; r++) {
        const n = slot * TRACER_ROWS.length + r;
        const s = (first + c) * spacing;
        if (this.rest[2 * n] !== s) {
          // This particle now marks a new place: it starts at rest there.
          this.rest[2 * n] = s;
          this.rest[2 * n + 1] = -slice.depth * TRACER_ROWS[r]!;
          this.offset.fill(0, 2 * n, 2 * n + 2);
          this.trail.fill(0, 2 * TRAIL_POINTS * n, 2 * TRAIL_POINTS * (n + 1));
        }
      }
    }
    const dt = slice.t - this.t;
    if (dt < 0 || dt > 1) this.reset();
    this.t = slice.t;
    if (dt > 0 && dt <= 1) this.advance(slice, origin, dt);
    const interval = (Number.isFinite(period) && period > 0 ? period : 8) / (TRAIL_POINTS - 2);
    const push = !(slice.t - this.trailT < interval);
    if (push) this.trailT = slice.t;
    for (let n = 0; n < this.count; n++) {
      const o = 2 * TRAIL_POINTS * n;
      if (push) this.trail.copyWithin(o + 2, o, o + 2 * (TRAIL_POINTS - 1));
      this.trail[o] = this.offset[2 * n]!;
      this.trail[o + 1] = this.offset[2 * n + 1]!;
    }
  }

  private advance(slice: SectionSlice, origin: number, dt: number): void {
    const steps = Math.ceil(dt / 0.1);
    const h = dt / steps;
    for (let n = 0; n < this.count; n++) {
      let a = this.offset[2 * n]!;
      let b = this.offset[2 * n + 1]!;
      const s0 = this.rest[2 * n]! - origin;
      const z0 = this.rest[2 * n + 1]!;
      for (let k = 0; k < steps; k++) {
        const v = sampleSlice(slice, s0 + a, z0 + b);
        a += h * (v.u - a / RETURN_TIME);
        b += h * (v.w - b / RETURN_TIME);
      }
      this.offset[2 * n] = a;
      this.offset[2 * n + 1] = b;
    }
  }

  /**
   * Point q of tracer n's trail (0 = the particle now): distance along the slice from its
   * middle, and height.
   */
  point(n: number, q: number, slice: SectionSlice, out: [number, number]): [number, number] {
    const origin = slice.x * slice.dirX + slice.y * slice.dirY;
    const o = 2 * (TRAIL_POINTS * n + q);
    out[0] = this.rest[2 * n]! - origin + this.trail[o]!;
    out[1] = this.rest[2 * n + 1]! + this.trail[o + 1]!;
    return out;
  }
}
