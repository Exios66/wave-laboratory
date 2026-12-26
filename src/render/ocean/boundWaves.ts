/**
 * The second-order bound waves for the view. The physics worker works out their elevation
 * spectrum at its field snapshots (20 a second) and sends it with the frames; here it is
 * interpolated to the time drawn, exactly as the physics does between the same snapshots, and
 * uploaded for SPECTRUM_FRAG to add to the cascade it belongs to.
 */
import * as THREE from 'three';
import type { BoundSnapshot } from '../../ocean/oceanField';

/** Snapshots kept: the picture runs up to 0.45 s behind the physics. */
const KEEP = 16;

export class BoundWaves {
  private list: BoundSnapshot[] = [];
  private texture: THREE.DataTexture | null = null;
  private n = 0;

  /** Take newer snapshots. Times that go back (a restart) replace what is held. */
  add(snapshots: readonly BoundSnapshot[]): boolean {
    for (const s of snapshots) {
      this.list = this.list.filter(
        (o) => o.t < s.t - 1e-6 && o.n === s.n && o.cascade === s.cascade,
      );
      this.list.push(s);
    }
    if (this.list.length > KEEP) this.list = this.list.slice(-KEEP);
    return snapshots.length > 0;
  }

  /** The spectrum at time t for a cascade, or null when it has none. */
  at(cascade: number, t: number): { texture: THREE.Texture; n: number } | null {
    const mix = this.interpolated(cascade, t);
    if (!mix) return null;
    const n = this.list[0]!.n;
    if (!this.texture || this.n !== n) {
      this.texture?.dispose();
      this.n = n;
      this.texture = new THREE.DataTexture(
        new Float32Array(2 * n * n),
        n,
        n,
        THREE.RGFormat,
        THREE.FloatType,
      );
      this.texture.colorSpace = THREE.NoColorSpace;
    }
    const data = this.texture.image.data as Float32Array;
    for (let i = 0; i < data.length; i++) data[i] = mix.a[i]! + (mix.b[i]! - mix.a[i]!) * mix.w;
    this.texture.needsUpdate = true;
    return { texture: this.texture, n };
  }

  /** The two spectra round t and the weight of the later one (held at either end). */
  interpolated(cascade: number, t: number): { a: Float32Array; b: Float32Array; w: number } | null {
    const l = this.list;
    if (l.length === 0 || l[0]!.cascade !== cascade) return null;
    let i = l.length - 1;
    while (i > 0 && l[i]!.t > t) i--;
    const a = l[i]!;
    const b = l[Math.min(i + 1, l.length - 1)]!;
    const w = b.t > a.t ? Math.min(Math.max((t - a.t) / (b.t - a.t), 0), 1) : 0;
    return { a: a.h, b: b.h, w };
  }

  /** The same sum SPECTRUM_FRAG makes, on the CPU: add the spectrum at t to an n² one. */
  addTo(height: Float64Array, n: number, cascade: number, t: number): void {
    const mix = this.interpolated(cascade, t);
    if (!mix) return;
    const bn = this.list[0]!.n;
    const half = Math.min(n, bn) / 2;
    for (let my = 1 - half; my < half; my++)
      for (let mx = 1 - half; mx < half; mx++) {
        const from = 2 * (((my + bn) % bn) * bn + ((mx + bn) % bn));
        const to = 2 * (((my + n) % n) * n + ((mx + n) % n));
        for (let q = 0; q < 2; q++)
          height[to + q]! += mix.a[from + q]! + (mix.b[from + q]! - mix.a[from + q]!) * mix.w;
      }
  }

  get empty(): boolean {
    return this.list.length === 0;
  }

  clear(): void {
    this.list = [];
  }

  dispose(): void {
    this.clear();
    this.texture?.dispose();
    this.texture = null;
  }
}
