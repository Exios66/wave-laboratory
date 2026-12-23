/** Wording and action of the notice shown when the sea and the wind disagree. */
import { beaufortFromWind } from '../core/units';
import type { SeaMismatch } from '../ocean/seaAgreement';
import { MAX_WAVE_SYSTEMS, type WaveSystem } from '../schema/experiment';

export type SeaNoticeAction =
  { kind: 'add-weather-sea'; label: string } | { kind: 'select'; label: string; systemId: string };

export function seaNotice(
  m: SeaMismatch,
  waves: readonly WaveSystem[],
  windSpeed: number,
): { text: string; action: SeaNoticeAction | null } {
  const bf = beaufortFromWind(windSpeed);
  if (m.kind === 'sea-too-low') {
    const found =
      `A Bf ${bf} wind raises about ${m.expectedHs.toFixed(1)} m of wind sea here; the wind sea ` +
      `is ${m.seaHs.toFixed(1)} m.`;
    if (waves.length >= MAX_WAVE_SYSTEMS) {
      return {
        text: `${found} Remove a wave system to make room for a sea that follows the weather.`,
        action: null,
      };
    }
    return {
      text: `${found} Add a sea that follows the weather to match it.`,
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
