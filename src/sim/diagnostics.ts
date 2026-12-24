/** Sea-state diagnostics and model-validity warnings shown in the inspector. */
import { MAX_NONLINEAR, MAX_REGULAR } from '../ocean/gpuData';
import { groupVelocity, micheLimit, ursellNumber, wavenumberOf } from '../ocean/dispersion';
import type {
  ResolvedFocusedGroup,
  ResolvedRegularWave,
  ResolvedSea,
  ResolvedSpectralSystem,
} from '../ocean/systems';
import type { SecondOrder } from '../ocean/secondOrder';
import type { SeaDiagnostics } from './types';

/** The diagnostics being built, with the water and current they are judged in. */
interface Report extends SeaDiagnostics {
  dispersion: ResolvedSea['dispersion'];
  current: { x: number; y: number };
}

type NonlinearWave = ResolvedSea['nonlinear'][number];

export function seaDiagnostics(
  sea: ResolvedSea,
  representedHs: number,
  current: { x: number; y: number } = { x: 0, y: 0 },
  /** The second-order part when it is asked for (null: the sea has no spectral waves). */
  secondOrder?: SecondOrder | null,
  /** The sea's Hs over time, when scheduled events change it. */
  hsAt: (t: number) => number = () => representedHs,
): SeaDiagnostics {
  const out: Report = {
    hs: representedHs,
    systems: [],
    warnings: [],
    dispersion: sea.dispersion,
    current,
  };
  for (const s of [...sea.spectral, ...sea.longSwells]) reportSpectral(out, s);
  for (const f of sea.focused) reportFocused(out, f, hsAt(f.focusTime));
  for (const r of sea.regular) reportRegular(out, r);
  if (sea.regular.length > MAX_REGULAR) {
    out.warnings.push(
      `The view draws the ${MAX_REGULAR} largest of ${sea.regular.length} analytic waves; ` +
        'ships feel all of them.',
    );
  }

  if (sea.nonlinear.length > MAX_NONLINEAR) {
    out.warnings.push(
      `The view draws the first ${MAX_NONLINEAR} of ${sea.nonlinear.length} nonlinear waves; ` +
        'ships feel all of them.',
    );
  }

  for (const w of sea.nonlinear) {
    out.systems.push({
      id: w.id,
      hs: w.height,
      tp: (2 * Math.PI) / w.omega,
      wavelength: (2 * Math.PI) / w.k,
      note: w.notice ? `${w.notice} ${nonlinearNote(w)}` : nonlinearNote(w),
    });
    if (w.notice) out.warnings.push(`${w.id}: ${w.notice}`);
  }
  if (secondOrder !== undefined) reportSecondOrder(out, sea, secondOrder);
  return {
    hs: out.hs,
    systems: out.systems,
    warnings: out.warnings,
    ...(out.secondOrder ? { secondOrder: out.secondOrder } : {}),
  };
}

function reportSecondOrder(out: Report, sea: ResolvedSea, so: SecondOrder | null): void {
  if (!so) {
    out.warnings.push(
      'Second-order waves need an irregular sea: this sea has none, so none are added.',
    );
    return;
  }
  out.secondOrder = { share: so.share, ratio: so.ratio * so.limit };
  if (so.limit < 1) {
    out.warnings.push(
      `Second-order theory breaks down in this sea (its part would be ${(100 * so.ratio).toFixed(0)} % ` +
        `of the linear waves), so it is held at ${(100 * so.ratio * so.limit).toFixed(0)} %. ` +
        'Use deeper water or lower waves for trustworthy crest heights.',
    );
  }
  if (sea.focused.length + sea.longSwells.length > 0) {
    out.warnings.push(
      'Second-order waves are added for the irregular seas only, not for rogue groups or very long swells.',
    );
  }
}

function reportSpectral(out: Report, s: ResolvedSpectralSystem): void {
  const kp = wavenumberOf(s.spectrum.omegaPeak, out.dispersion);
  const wavelength = (2 * Math.PI) / kp;
  out.systems.push({
    id: s.id,
    hs: s.hs,
    tp: s.tp,
    wavelength,
    ...(s.note ? { note: s.note } : {}),
  });
  const steepness = s.hs / wavelength;
  if (steepness > 0.07) {
    out.warnings.push(
      `${s.id}: very steep sea (Hs/Lp = ${steepness.toFixed(3)}). Many crests exceed the ` +
        'breaking limit; linear theory and the foam model become approximate.',
    );
  }
  checkShallow(out, s.id, s.hs, wavelength, kp);
  checkCurrent(out, s.id, kp, Math.cos(s.theta0), Math.sin(s.theta0));
}

function reportFocused(out: Report, f: ResolvedFocusedGroup, hs: number): void {
  out.systems.push({
    id: f.id,
    hs: f.crestHeight,
    tp: f.tp,
    wavelength: f.wavelength,
    note: `Focused crest of ${f.crestHeight.toFixed(1)} m at t = ${f.focusTime.toFixed(0)} s`,
  });
  // Crest steepness as the H/L of a sinusoid with the same crest elevation A. Miche's
  // limit is the regular-wave breaking steepness; a NewWave crest past it would break
  // even if the group's troughs are shallower than −A.
  const kp = (2 * Math.PI) / f.wavelength;
  const steep = (2 * f.crestHeight) / f.wavelength;
  const limit = micheLimit(kp, out.dispersion.depth);
  if (steep > limit) {
    out.warnings.push(
      `${f.id}: the focused crest is past breaking (2A/λp = ${steep.toFixed(3)}, Miche limit ` +
        `${limit.toFixed(3)}). A real group would break before reaching it, and linear ` +
        'NewWave under-predicts the crest.',
    );
  } else if (steep > 0.85 * limit) {
    out.warnings.push(
      `${f.id}: steep focused crest (2A/λp = ${steep.toFixed(3)}; Miche limit ` +
        `${limit.toFixed(3)}). Linear theory is approximate this close to breaking.`,
    );
  }
  if (hs > 0.05) {
    const ratio = f.crestHeight / hs;
    if (ratio > 1.8) {
      out.warnings.push(
        `${f.id}: focused crest is ${ratio.toFixed(1)} Hs of the background sea. Recorded ` +
          'rogue crests are typically 1.2–1.6 Hs (Draupner 1.55 Hs); this amplitude is a ' +
          'design wave, not a likely sea.',
      );
    }
  }
  checkShallow(out, f.id, 2 * f.crestHeight, f.wavelength, kp);
}

function reportRegular(out: Report, r: ResolvedRegularWave): void {
  if (r.group || r.swellOf) return;
  const wavelength = (2 * Math.PI) / r.k;
  out.systems.push({ id: r.id, hs: 2 * r.amplitude, tp: (2 * Math.PI) / r.omega, wavelength });
  const steep = (2 * r.amplitude) / wavelength;
  const limit = micheLimit(r.k, out.dispersion.depth);
  if (steep > limit) {
    out.warnings.push(
      `${r.id}: H/L = ${steep.toFixed(3)} exceeds the Miche breaking limit ` +
        `(${limit.toFixed(3)}). Such a wave cannot exist without breaking.`,
    );
  } else if (steep > 0.85 * limit) {
    out.warnings.push(
      `${r.id}: steep wave (H/L = ${steep.toFixed(3)}). A second-order Stokes correction ` +
        'sharpens the crests, but the wave is close to breaking and higher-order effects remain.',
    );
  }
  checkShallow(out, r.id, 2 * r.amplitude, wavelength, r.k);
}

/** One line on the theory a nonlinear wave follows and what it gives. */
function nonlinearNote(w: NonlinearWave): string {
  if (w.theory === 'solitary') {
    return (
      `Solitary wave: H ${w.height.toFixed(2)} m, speed ${w.c.toFixed(2)} m/s, a hump every ` +
      `${w.solitary!.spacing.toFixed(0)} m. First-order (Boussinesq) profile.`
    );
  }
  if (w.breather) {
    const crest = 3 * w.breather.a0;
    return (
      `Peregrine breather: a crest of ${crest.toFixed(1)} m at ` +
      `t = ${w.breather.focusTime.toFixed(0)} s, three times the background amplitude. ` +
      `Background steepness kA ${(w.k * w.breather.a0).toFixed(3)}; the group moves at ` +
      `${w.breather.cg.toFixed(1)} m/s.`
    );
  }
  if (w.theory === 'cnoidal') {
    return (
      `Cnoidal (KdV): Ursell ${(w.ursell ?? 0).toFixed(0)}, m = ${(w.m ?? 0).toFixed(5)}, ` +
      `speed ${w.c.toFixed(2)} m/s. Ursell above ~20 is the cnoidal regime; the profile is a ` +
      `24-term series (error ${(100 * w.truncationError).toFixed(2)} % of H).`
    );
  }
  return (
    `Stokes fifth order (Fenton 1985): speed ${w.c.toFixed(2)} m/s, ` +
    `wavelength ${((2 * Math.PI) / w.k).toFixed(1)} m, zero mean current.`
  );
}

/**
 * Wave–current interaction. The lab advects the sea with a uniform current, which is exact for
 * the Doppler shift, but against a strong opposing current real waves shorten and steepen,
 * and once the current matches their group velocity they are blocked and break.
 */
function checkCurrent(out: Report, id: string, k: number, dirX: number, dirY: number): void {
  const opposing = -(out.current.x * dirX + out.current.y * dirY);
  if (opposing <= 0) return;
  const cg = groupVelocity(k, out.dispersion);
  if (opposing >= cg) {
    out.warnings.push(
      `${id}: the current opposes these waves faster than their group velocity ` +
        `(${opposing.toFixed(2)} ≥ ${cg.toFixed(2)} m/s). Real waves would be blocked and break; ` +
        'here they are only drifted, so treat the result with care.',
    );
  } else if (opposing >= 0.5 * cg) {
    out.warnings.push(
      `${id}: strong opposing current (${opposing.toFixed(2)} m/s, half the group velocity). ` +
        'Real waves would shorten and steepen against it; this uniform-current model only ' +
        'Doppler shifts them.',
    );
  }
}

function checkShallow(
  out: Report,
  id: string,
  height: number,
  wavelength: number,
  k: number,
): void {
  const depth = out.dispersion.depth;
  if (depth >= 1000) return;
  if (height > 0.78 * depth) {
    out.warnings.push(
      `${id}: wave height exceeds the depth-limited breaking criterion (H > 0.78 h); ` +
        'waves of this size would break in this depth.',
    );
  }
  const ur = ursellNumber(height, wavelength, depth);
  if (k * depth < Math.PI && ur > 26) {
    out.warnings.push(
      `${id}: Ursell number ${ur.toFixed(0)} > 26 — shallow-water nonlinearity is strong; ` +
        'linear theory under-predicts crest heights (cnoidal/Boussinesq regime).',
    );
  }
}
