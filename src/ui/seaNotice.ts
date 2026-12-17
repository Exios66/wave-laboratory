/** Wording and action of the notice shown when the sea and the wind disagree. */
import { beaufortFromWind } from '../core/units';
import type { SeaMismatch } from '../ocean/seaAgreement';
import type { WaveSystem } from '../schema/experiment';

export type SeaNoticeAction =
  { kind: 'add-weather-sea'; label: string } | { kind: 'select'; label: string; systemId: string };

export function seaNotice(
  m: SeaMismatch,
  waves: readonly WaveSystem[],
  windSpeed: number,
): { text: string; action: SeaNoticeAction } {
  const bf = beaufortFromWind(windSpeed);
  if (m.kind === 'sea-too-low') {
    return {
      text:
        `A Bf ${bf} wind raises about ${m.expectedHs.toFixed(1)} m of wind sea here; the wind sea ` +
        `is ${m.seaHs.toFixed(1)} m. Add a sea that follows the weather to match it.`,
      action: { kind: 'add-weather-sea', label: 'Add a weather sea' },
    };
  }
  const name = waves.find((w) => w.id === m.systemId)?.name ?? 'A wind sea';
  return {
    text:
      `“${name}” is driven by its own wind while the weather is near calm (Bf ${bf}). ` +
      'Turn on “Follow the weather wind” or lower its wind speed.',
    action: { kind: 'select', label: 'Show it', systemId: m.systemId },
  };
}
