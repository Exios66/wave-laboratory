/**
 * Thin uPlot wrapper. Charts redraw at most ~4 times per second from the telemetry history and
 * pick their colours from the active theme. Every chart also has a text summary (aria-label)
 * and the Statistics tab offers the same information as an accessible table.
 */
import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { telemetry } from '../telemetry';
import { useLab } from '../store';
import { useSystemLight } from '../systemTheme';

export interface ChartSeries {
  label: string;
  /** CSS custom property name for the colour, e.g. '--chart-1'. */
  colorVar: string;
  unit: string;
  dash?: number[];
  /** Mark every sample with a dot (few, separately measured points). */
  points?: boolean;
}

interface ChartProps {
  title: string;
  series: ChartSeries[];
  /** Produce x (shared) and y arrays. Called on every refresh. */
  getData: () => [ArrayLike<number>, ...ArrayLike<number>[]];
  xLabel: string;
  yLabel: string;
  logX?: boolean;
  logY?: boolean;
  /** Redraw when this changes, for data that does not come from the telemetry. */
  revision?: number;
  /** Moments to mark with a line across a time axis. */
  marks?: readonly { t: number; label: string }[];
  /** Text summary for assistive tech. */
  summary: string;
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

/**
 * The series key is drawn in the caption line (uPlot's own legend sat under the plot and took
 * a third of a short dock, leaving a plot area only 10–20 px tall), so the plot gets the
 * host's full height.
 */
function plotSize(host: HTMLElement): { width: number; height: number } {
  return {
    width: Math.max(160, host.clientWidth),
    height: Math.max(110, host.clientHeight),
  };
}

/** Dashed lines with a name at the moments given. */
function drawMarks(u: uPlot, marks: NonNullable<ChartProps['marks']>, colour: string): void {
  const { min, max } = u.scales.x ?? {};
  if (typeof min !== 'number' || typeof max !== 'number') return;
  const { left, top, width, height } = u.bbox;
  const px = window.devicePixelRatio || 1;
  u.ctx.save();
  u.ctx.strokeStyle = colour;
  u.ctx.fillStyle = colour;
  u.ctx.lineWidth = px;
  u.ctx.setLineDash([4 * px, 3 * px]);
  u.ctx.font = `${11 * px}px system-ui, sans-serif`;
  u.ctx.textBaseline = 'top';
  // Names that would run into each other go on lines of their own.
  const rowEnds: number[] = [];
  for (const { t, label } of [...marks].sort((a, b) => a.t - b.t)) {
    if (t < min || t > max) continue;
    const x = Math.round(u.valToPos(t, 'x', true));
    u.ctx.beginPath();
    u.ctx.moveTo(x, top);
    u.ctx.lineTo(x, top + height);
    u.ctx.stroke();
    const w = u.ctx.measureText(label).width + 8 * px;
    const right = x + w < left + width;
    const start = right ? x : x - w;
    let row = rowEnds.findIndex((end) => end <= start);
    if (row < 0) row = rowEnds.length;
    rowEnds[row] = start + w;
    u.ctx.textAlign = right ? 'left' : 'right';
    u.ctx.fillText(label, x + (right ? 4 : -4) * px, top + (2 + 13 * row) * px);
  }
  u.ctx.restore();
}

export default function Chart({
  title,
  series,
  getData,
  xLabel,
  yLabel,
  logX,
  logY,
  revision,
  marks,
  summary,
}: ChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const getDataRef = useRef(getData);
  useEffect(() => {
    getDataRef.current = getData;
  });
  const marksRef = useRef(marks);
  useEffect(() => {
    marksRef.current = marks;
  });
  const theme = useLab((s) => s.theme);
  const systemLight = useSystemLight();
  const seriesKey = series.map((s) => s.label).join('|');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const grid = { stroke: cssVar('--chart-grid'), width: 1 };
    const axis = {
      stroke: cssVar('--text-muted'),
      grid,
      ticks: { stroke: cssVar('--chart-grid') },
      font: '12px system-ui, sans-serif',
      labelFont: '12px system-ui, sans-serif',
    };
    const initial = plotSize(host);
    const opts: uPlot.Options = {
      width: initial.width,
      height: initial.height,
      legend: { show: false },
      cursor: { drag: { x: false, y: false } },
      scales: {
        x: { time: false, ...(logX ? { distr: 3 } : {}) },
        y: logY ? { distr: 3 } : {},
      },
      hooks: { draw: [(u) => drawMarks(u, marksRef.current ?? [], axis.stroke)] },
      axes: [
        { ...axis, label: xLabel, size: 34, labelSize: 14, labelGap: 0 },
        { ...axis, label: yLabel, size: 56 },
      ],
      series: [
        { label: xLabel },
        ...series.map((s) => ({
          label: `${s.label} [${s.unit}]`,
          stroke: cssVar(s.colorVar),
          width: 1.6,
          ...(s.dash ? { dash: s.dash } : {}),
          points: { show: s.points ?? false, size: 6 },
        })),
      ],
    };
    const plot = new uPlot(opts, getDataRef.current() as uPlot.AlignedData, host);
    plotRef.current = plot;
    const ro = new ResizeObserver(() => {
      plot.setSize(plotSize(host));
    });
    ro.observe(host);
    let pending = false;
    let last = 0;
    const refresh = () => {
      if (pending) return;
      pending = true;
      const delay = Math.max(0, 250 - (performance.now() - last));
      setTimeout(() => {
        pending = false;
        last = performance.now();
        plot.setData(getDataRef.current() as uPlot.AlignedData);
      }, delay);
    };
    const unsub = telemetry.subscribe(refresh);
    return () => {
      unsub();
      ro.disconnect();
      plot.destroy();
      plotRef.current = null;
    };
    // Rebuild when the series set, axes or theme change.
  }, [seriesKey, xLabel, yLabel, logX, logY, theme, systemLight, series]);

  useEffect(() => {
    if (revision !== undefined) plotRef.current?.setData(getDataRef.current() as uPlot.AlignedData);
  }, [revision]);

  return (
    <figure className="chart" aria-label={`${title}. ${summary}`}>
      <figcaption>
        <span>{title}</span>
        <span className="chart__key" aria-hidden="true">
          {series.map((s) => (
            <span key={s.label} className="chart__key-item">
              <i
                className={s.dash ? 'chart__swatch chart__swatch--dash' : 'chart__swatch'}
                style={{ borderColor: `var(${s.colorVar})` }}
              />
              {s.label} [{s.unit}]
            </span>
          ))}
        </span>
      </figcaption>
      <div className="chart__plot" ref={hostRef} aria-hidden="true" />
    </figure>
  );
}
