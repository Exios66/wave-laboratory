/** The Response tab: a sweep of small regular waves that measures a ship's RAOs. */
import { lazy, useState } from 'react';
import type { VesselConfig } from '../../schema/experiment';
import { downloadText, slug } from '../fileOps';
import { useRao } from '../raoStore';
import { useLab } from '../store';
import type { ChartSeries } from './Chart';
import { Icon } from './icons';

const Chart = lazy(() => import('./Chart'));

const HEADINGS = [
  { value: 0, label: 'Head seas (from ahead)' },
  { value: 45, label: 'Bow quartering (45° off the bow)' },
  { value: 90, label: 'Beam seas (from the side)' },
  { value: 135, label: 'Stern quartering (135°)' },
  { value: 180, label: 'Following seas (from astern)' },
];

const SERIES: ChartSeries[] = [
  { label: 'Heave / a', colorVar: '--chart-3', unit: '–', points: true },
  { label: 'Pitch / ka', colorVar: '--chart-2', unit: '–', points: true },
  { label: 'Roll / ka', colorVar: '--chart-1', unit: '–', points: true, dash: [4, 3] },
];

/** A measured value, or `none` for a period the ship kept pace with (NaN). */
const measured = (v: number, digits: number, none: string) =>
  Number.isFinite(v) ? v.toFixed(digits) : none;
/** Chart values: a gap where nothing was measured. */
const orGap = (v: number) => (Number.isFinite(v) ? v : (null as unknown as number));

export function Response({ vessel }: { vessel: VesselConfig | undefined }) {
  const { status, run, points, total, error, start, cancel } = useRao();
  const [fromBow, setFromBow] = useState(run?.fromBow ?? 0);
  const running = status === 'running';
  const heading = HEADINGS.find((h) => h.value === run?.fromBow)?.label ?? '';

  const exportCsv = () =>
    downloadText(
      `${slug(run?.shipName ?? 'ship')}-response.csv`,
      [
        'period_s,wavelength_m,heave_per_a,pitch_per_ka,roll_per_ka',
        ...points.map((p) =>
          [p.period, p.wavelength, p.heave, p.pitch, p.roll]
            .map((v) => measured(v, 4, ''))
            .join(','),
        ),
      ].join('\n'),
      'text/csv',
    );

  return (
    <div className="response">
      <div className="response__bar">
        <label htmlFor="response-heading">Waves</label>
        <select
          id="response-heading"
          className="select"
          value={fromBow}
          disabled={running}
          onChange={(e) => setFromBow(Number(e.target.value))}
        >
          {HEADINGS.map((h) => (
            <option key={h.value} value={h.value}>
              {h.label}
            </option>
          ))}
        </select>
        {running ? (
          <button type="button" className="btn" onClick={cancel}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--primary"
            disabled={!vessel}
            onClick={() => vessel && start(useLab.getState().experiment, vessel.id, fromBow)}
          >
            {vessel ? `Measure ${vessel.name}` : 'Add a vessel to measure'}
          </button>
        )}
        {points.length > 0 && !running && (
          <button type="button" className="btn" onClick={exportCsv}>
            <Icon name="download" size={16} /> CSV
          </button>
        )}
        <span role="status">
          {running && `Period ${Math.min(points.length + 1, total || 14)} of ${total || 14}…`}
          {!running &&
            run &&
            run.speedKn !== run.setSpeedKn &&
            points.length > 0 &&
            'Measured at rest: she has no engine, and the test has no wind.'}
          {status === 'error' && `The sweep failed: ${error ?? 'unknown error'}`}
        </span>
      </div>
      {points.length > 1 && run ? (
        <Chart
          title={`${run.shipName} at ${run.speedKn.toFixed(0)} kn · ${heading}`}
          series={SERIES}
          xLabel="Wave period [s]"
          yLabel="Response"
          revision={points.length}
          summary={points
            .map((p) =>
              Number.isFinite(p.heave)
                ? `${p.period.toFixed(1)} s: heave ${p.heave.toFixed(2)}, pitch ${p.pitch.toFixed(2)}, roll ${p.roll.toFixed(2)}`
                : `${p.period.toFixed(1)} s: not measured, she keeps pace with these waves`,
            )
            .join('; ')}
          getData={() => [
            points.map((p) => p.period),
            points.map((p) => orGap(p.heave)),
            points.map((p) => orGap(p.pitch)),
            points.map((p) => orGap(p.roll)),
          ]}
        />
      ) : (
        <p className="empty">
          {running
            ? 'Running the first waves…'
            : 'Runs the selected ship alone through small regular waves, from a third of her length to five times it, and plots how strongly she answers. 1 means she follows the water exactly.'}
        </p>
      )}
    </div>
  );
}
