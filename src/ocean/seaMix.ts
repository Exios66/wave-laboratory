/**
 * The cascades of a sea whose wave systems grow and die down on a schedule. Each scheduled
 * system's h₀ is kept apart, and the cascades' h₀ is their sum at the current heights: phases carry
 * on, only amplitudes change.
 */
import { buildCascadeSpectrum, type CascadeSpec, type CascadeSpectrum } from './cascades';
import type { DispersionParams } from './dispersion';
import type { ResolvedSpectralSystem } from './systems';

/** Height factors over time of the wave systems that scheduled events raise or lower. */
export interface SeaGains {
  /** Ids of the systems that change. */
  readonly ids: readonly string[];
  has(id: string): boolean;
  at(id: string, t: number): number;
  /** The greatest factor the system ever has. */
  peak(id: string): number;
}

export class SeaMix {
  /** The mixed cascades. The objects stay; `setTime` changes what they hold. */
  readonly cascades: CascadeSpectrum[];
  private readonly parts: { id: string | null; cascades: CascadeSpectrum[] }[];
  private last: number[] = [];

  /** Starts with every system at its greatest height. */
  constructor(
    specs: readonly CascadeSpec[],
    n: number,
    systems: readonly ResolvedSpectralSystem[],
    disp: DispersionParams,
    private readonly gains: SeaGains,
  ) {
    const build = (list: readonly ResolvedSpectralSystem[]) =>
      specs.map((s) => buildCascadeSpectrum(s, n, list, disp));
    this.parts = [{ id: null, cascades: build(systems.filter((s) => !gains.has(s.id))) }];
    for (const s of systems)
      if (gains.has(s.id)) this.parts.push({ id: s.id, cascades: build([s]) });
    this.cascades = this.parts[0]!.cascades.map((c) => ({ ...c, h0: new Float64Array(c.h0) }));
    this.apply(this.parts.map((p) => (p.id === null ? 1 : gains.peak(p.id))));
  }

  /** Bring the cascades to time t; false when nothing changed. */
  setTime(t: number): boolean {
    return this.apply(this.parts.map((p) => (p.id === null ? 1 : this.gains.at(p.id, t))));
  }

  /** Elevation variance of the cascades at time t [m²], without going there. */
  varianceAt(t: number): number {
    let v = 0;
    for (const p of this.parts) {
      const g = p.id === null ? 1 : this.gains.at(p.id, t);
      for (const c of p.cascades) v += g * g * c.variance;
    }
    return v;
  }

  private apply(g: number[]): boolean {
    if (g.every((v, i) => v === this.last[i])) return false;
    this.last = g;
    this.cascades.forEach((out, c) => {
      out.h0.fill(0);
      out.variance = 0;
      let kWeighted = 0;
      this.parts.forEach((p, i) => {
        const from = p.cascades[c]!;
        const f = g[i]!;
        if (f === 0 || from.variance === 0) return;
        for (let q = 0; q < out.h0.length; q++) out.h0[q]! += f * from.h0[q]!;
        out.variance += f * f * from.variance;
        kWeighted += f * f * from.variance * from.kMean;
      });
      // A sea that has died down keeps the wavenumber its pressure levels were set by.
      if (out.variance > 0) out.kMean = kWeighted / out.variance;
    });
    return true;
  }
}
