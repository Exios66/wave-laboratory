/** The right half of the split screen: another version of the scene, on the same clock. */
import { useEffect, useRef, useState } from 'react';
import { rms } from '../../instruments/analysis';
import {
  compareTelemetry,
  openingVariant,
  pinScene,
  startCompare,
  stopCompare,
  useCompare,
} from '../compare';
import { useLab } from '../store';
import { telemetry, type TelemetryHistory } from '../telemetry';
import { VARIANTS, type VariantId } from '../variants';
import { fmt } from './fields';
import { Icon } from './icons';

export default function ComparePane() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { variant, status, error } = useCompare();
  const experiment = useLab((s) => s.experiment);
  /** Counts restarts, so that pinning anew runs the new copy. */
  const [run, setRun] = useState(() => {
    const id = openingVariant(useLab.getState().experiment);
    if (id === 'pinned' && !useCompare.getState().pinned) pinScene();
    return { id, n: 0 };
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rt = startCompare(run.id);
    void rt.attach(canvas, async (c, current) => {
      const { LabRenderer } = await import('../../render/LabRenderer');
      return current() ? new LabRenderer(c) : null;
    });
    return stopCompare;
  }, [run]);

  const choose = (id: VariantId) => {
    if (id === 'pinned') pinScene();
    setRun((r) => ({ id, n: r.n + 1 }));
  };

  return (
    <section className="viewport__pane viewport__pane--compare" aria-label="Comparison view">
      <canvas
        // A canvas keeps its graphics context: every run of the comparison gets a new one.
        key={run.n}
        ref={canvasRef}
        tabIndex={-1}
        aria-label="3D view of the comparison. It shares the camera and the clock of the main view."
      />
      <div className="compare__bar">
        <label className="visually-hidden" htmlFor="compare-variant">
          Compare with
        </label>
        <select
          id="compare-variant"
          value={variant}
          onChange={(e) => choose(e.target.value as VariantId)}
        >
          {VARIANTS.map((v) => (
            <option key={v.id} value={v.id} disabled={!v.fits(experiment)}>
              {v.label}
            </option>
          ))}
        </select>
        {variant === 'pinned' && (
          <button
            type="button"
            className="hud__plane"
            title="Keep the scene as it is now on this side, then change the other"
            onClick={() => choose('pinned')}
          >
            Pin again
          </button>
        )}
        <button
          type="button"
          className="hud__plane"
          aria-label="Close the split screen"
          title="Close the split screen"
          onClick={() => useLab.setState({ compare: false })}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
      {status === 'error' ? (
        <p className="compare__error" role="alert">
          The comparison stopped: {error}
        </p>
      ) : (
        <Differences />
      )}
    </section>
  );
}

/** Root mean square of a channel over two minutes, up to time `until`. */
function recent(t: TelemetryHistory, channel: string, until: number): number | undefined {
  const w = t.window(channel, 125);
  const v = w.v.filter((_, i) => w.t[i]! <= until + 1e-6 && w.t[i]! > until - 120);
  return v.length > 20 ? rms(v) : undefined;
}

const lastTime = (t: TelemetryHistory) => t.time.last() ?? 0;

/** The numbers of both sides next to each other. */
function Differences() {
  const vessels = useLab((s) => s.experiment.vessels);
  const selection = useLab((s) => s.selection);
  const probes = useLab((s) => s.experiment.probes);
  const hsHere = useCompare((s) => s.hs);
  const hsThere = useLab((s) => s.oceanHs);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  const ship =
    vessels.find((v) => selection?.kind === 'vessel' && v.id === selection.id) ?? vessels[0];
  const rows: [label: string, unit: string, left?: number, right?: number][] = [
    ['Hs', 'm', hsThere, hsHere],
  ];
  // One side may be a moment ahead: both are measured up to where the other is.
  const until = Math.min(lastTime(telemetry), lastTime(compareTelemetry));
  const add = (label: string, unit: string, channel: string) =>
    rows.push([
      label,
      unit,
      recent(telemetry, channel, until),
      recent(compareTelemetry, channel, until),
    ]);
  if (ship) {
    add('Roll rms', '°', `${ship.id}:roll`);
    add('Pitch rms', '°', `${ship.id}:pitch`);
    add('Heave rms', 'm', `${ship.id}:heave`);
  }
  if (probes[0]) add('Gauge rms', 'm', `${probes[0].id}:eta`);
  return (
    <table className="compare__table">
      <caption className="visually-hidden">
        {ship ? `${ship.name}: both sides over the last two minutes` : 'Both sides'}
      </caption>
      <thead>
        <tr>
          <td>{ship?.name}</td>
          <th scope="col">Yours</th>
          <th scope="col">Other</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, unit, a, b]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{fmt(a, 2, unit)}</td>
            <td>{fmt(b, 2, unit)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
