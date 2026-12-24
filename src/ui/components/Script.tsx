/** The Script tab: write a script against `lab`, run it beside the live view, read its results. */
import { lazy, useMemo, useState } from 'react';
import { EXAMPLES } from '../../script/examples';
import { show, type Row } from '../../script/lab';
import { downloadText } from '../fileOps';
import { useScript } from '../scriptStore';
import { useLab } from '../store';
import type { ChartSeries } from './Chart';
import { Icon } from './icons';

const Chart = lazy(() => import('./Chart'));

const COLORS = ['--chart-1', '--chart-2', '--chart-3', '--chart-4'];

function columnsOf(rows: readonly Row[]): string[] {
  return [...new Set(rows.flatMap((r) => Object.keys(r)))];
}

function toCsv(rows: readonly Row[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const columns = columnsOf(rows);
  return [columns, ...rows.map((r) => columns.map((c) => r[c]))]
    .map((line) => line.map(cell).join(','))
    .join('\n');
}

export default function Script() {
  const { code, status, log, rows, plot, problem, simulated, speed, setCode, run, stop } =
    useScript();
  const [example, setExample] = useState('');
  const running = status === 'running';
  const columns = useMemo(() => columnsOf(rows), [rows]);

  const start = () => run(useLab.getState().experiment);
  const load = (id: string) => {
    const e = EXAMPLES.find((x) => x.id === id);
    if (!e) return;
    const known = code.trim() === '' || EXAMPLES.some((x) => x.code === code);
    if (!known && !window.confirm('Replace your script with this example?')) return;
    setCode(e.code);
    setExample(id);
  };

  const text = {
    idle: '',
    running:
      simulated > 0
        ? `${simulated.toFixed(0)} s simulated, ${speed.toFixed(1)}× real time…`
        : 'Starting…',
    done: `Finished: ${simulated.toFixed(0)} s simulated.`,
    stopped: 'Stopped.',
    error: '',
  }[status];

  return (
    <div className="script">
      <div className="script__edit">
        <div className="response__bar">
          {running ? (
            <button type="button" className="btn" onClick={stop}>
              Stop
            </button>
          ) : (
            <button type="button" className="btn btn--primary" onClick={start}>
              <Icon name="play" size={16} /> Run script
            </button>
          )}
          <select
            className="select"
            aria-label="Example scripts"
            value={EXAMPLES.find((x) => x.code === code)?.id ?? example}
            disabled={running}
            onChange={(e) => load(e.target.value)}
          >
            <option value="" disabled>
              Examples
            </option>
            {EXAMPLES.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
          <span role="status">{text}</span>
        </div>
        <textarea
          className="script__code"
          aria-label="Script (JavaScript)"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            // The app's own single-key shortcuts must not fire while typing.
            e.stopPropagation();
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !running) {
              e.preventDefault();
              start();
            }
          }}
        />
      </div>
      <div className="script__out">
        {problem && (
          <p className="script__problem" role="alert">
            {problem.line !== null && <strong>Line {problem.line}: </strong>}
            {problem.message}
          </p>
        )}
        {rows.length === 0 && log.length === 0 && !problem && (
          <p className="empty">
            Results appear here. A script runs its own simulations beside the live view: it starts
            from a copy of the open experiment (<code>lab.scene</code>) and never changes it.
          </p>
        )}
        {rows.length === 0 && !running && <Reference />}
        {rows.length > 0 && (
          <>
            <div className="response__bar">
              <strong>
                {rows.length} {rows.length === 1 ? 'result' : 'results'}
              </strong>
              <button
                type="button"
                className="btn"
                onClick={() => downloadText('script-results.csv', toCsv(rows), 'text/csv')}
              >
                <Icon name="download" size={16} /> CSV
              </button>
            </div>
            {plot && rows.length > 1 && <ResultPlot rows={rows} x={plot.x} y={plot.y} />}
            <table className="data-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {columns.map((c) => (
                      <td key={c}>{r[c] === undefined ? '' : cellText(r[c])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {log.length > 0 && <pre className="script__log">{log.join('\n')}</pre>}
      </div>
    </div>
  );
}

const REFERENCE: readonly [string, string][] = [
  ['lab.scene', 'The experiment the next run starts from; change anything in it.'],
  ['lab.clear(depth), lab.load(id)', 'Start from an empty sea or a built-in experiment.'],
  ['lab.ocean.add(…)', 'Add jonswap(), wind(), regular(), solitary() or rogue() waves.'],
  ["lab.ships.spawn('trawler', { heading, speed })", 'Add a ship; lab.ships.get(name) finds one.'],
  ['lab.gauges.add({ x, y })', 'Add a wave gauge: gauge.stats, gauge.spectrum().'],
  ['lab.run({ seconds, settle, until })', 'Simulate; the next run goes on from there.'],
  ['ship.setHeading(), setSpeed(), command()', 'Set her up before a run, order her during one.'],
  ['ship.stats.roll.rms, ship.now', 'Her last run (mean, rms, min, max, values), and right now.'],
  ['lab.reset()', 'Back to time 0, with the scene as you changed it.'],
  ['lab.report.add({ … }), .plot(x, …y)', 'Fill the results table and draw its columns.'],
  ['range(a, b, step), print(…)', 'Numbers from a to b, both included; a line of text.'],
];

function Reference() {
  return (
    <details className="script__help">
      <summary>What a script can use</summary>
      <dl>
        {REFERENCE.map(([call, text]) => (
          <div key={call}>
            <dt>
              <code>{call}</code>
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

const cellText = (v: unknown): string =>
  typeof v === 'number' ? show(+v.toPrecision(4)) : show(v);

function ResultPlot({ rows, x, y }: { rows: readonly Row[]; x: string; y: string[] }) {
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const sorted = rows
    .filter((r) => number(r[x]) !== null)
    .sort((a, b) => (a[x] as number) - (b[x] as number));
  if (sorted.length < 2) return null;
  const series: ChartSeries[] = y.map((label, i) => ({
    label,
    colorVar: COLORS[i % COLORS.length]!,
    unit: '',
    points: true,
  }));
  return (
    <div className="script__chart">
      <Chart
        title={`${y.join(', ')} against ${x}`}
        series={series}
        getData={() => [
          sorted.map((r) => r[x] as number),
          ...y.map((c) => sorted.map((r) => number(r[c]) as number)),
        ]}
        xLabel={x}
        yLabel={y.length === 1 ? y[0]! : ''}
        revision={rows.length}
        summary={`${y.join(', ')} against ${x} for ${sorted.length} results.`}
      />
    </div>
  );
}
