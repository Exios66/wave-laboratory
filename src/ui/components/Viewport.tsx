import { beaufortFromWind } from '../../core/units';
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { CameraMode, OverlayMode, RideTelemetry } from '../../render/api';
import { legendSpec } from '../overlayLegend';
import { RIDE_VIEW_LABELS, RIDE_VIEWS } from '../../render/rideViews';
import { errorText, isChunkLoadError } from '../errorText';
import { getRuntime } from '../runtime';
import { useLab } from '../store';
import { useLinger } from '../useLinger';
import { dayPhase, formatClock } from './clock';
import { ErrorBoundary } from './ErrorBoundary';
import { fmt } from './fields';
import { Icon } from './icons';
import { Minimap } from './Minimap';
import { formatRideTelemetry } from './rideHud';
import { ExpandViewButton, RevealButtons } from './Splitters';

/** The second view and everything only it needs. */
const ComparePane = lazy(() => import('./ComparePane'));
const SectionCard = lazy(() => import('./SectionCard'));

const CAMERAS: { mode: CameraMode; label: string; needsVessel: boolean }[] = [
  { mode: 'orbit', label: 'Orbit', needsVessel: false },
  { mode: 'top', label: 'Top', needsVessel: false },
  { mode: 'follow', label: 'Follow', needsVessel: true },
  { mode: 'bridge', label: 'Bridge', needsVessel: true },
  { mode: 'underwater', label: 'Underwater', needsVessel: false },
];

const OVERLAYS: { mode: OverlayMode; label: string }[] = [
  { mode: 'none', label: 'Realistic' },
  { mode: 'height', label: 'Surface height η' },
  { mode: 'steepness', label: 'Slope / steepness' },
  { mode: 'foam', label: 'Breaking & foam' },
  { mode: 'jacobian', label: 'Jacobian (breaking flag)' },
  { mode: 'velocity', label: 'Orbital velocity' },
  { mode: 'pressure', label: 'Dynamic pressure' },
  { mode: 'energy', label: 'Energy density' },
];

/** The overlay's own colours, for the swatch beside its name where the browser can draw one. */
function swatch(mode: OverlayMode): CSSProperties | undefined {
  if (mode === 'none') return undefined;
  const { gradient } = legendSpec(mode, { hs: 1, rho: 1025, g: 9.81, depth: 0 });
  return { '--swatch': gradient } as CSSProperties;
}

export function Viewport() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const status = useLab((s) => s.status);
  const error = useLab((s) => s.error);
  const compare = useLab((s) => s.compare);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rt = getRuntime();
    // The renderer (three.js and every scenery layer) is its own chunk: the app shell paints
    // first. The runtime disposes a renderer that resolves after this effect was cleaned up.
    void rt.attach(canvas, async (c, current) => {
      const { LabRenderer } = await import('../../render/LabRenderer');
      if (!current()) return null;
      return new LabRenderer(c, {
        onContextLost: () =>
          useLab.getState().notify('warning', 'Graphics context lost — trying to restore…'),
        onContextRestored: () => useLab.getState().notify('success', 'Graphics restored.'),
      });
    });
    return () => rt.detach();
  }, []);

  return (
    <main
      className="viewport app__viewport"
      aria-labelledby="viewport-title"
      id="viewport"
      data-compare={compare || undefined}
    >
      <h2 id="viewport-title" className="visually-hidden">
        3D view
      </h2>
      <div className="viewport__stage">
        <div className="viewport__pane">
          <canvas
            ref={canvasRef}
            id="viewport-canvas"
            tabIndex={0}
            aria-label="3D ocean view. Drag to orbit, scroll to zoom, click a vessel or gauge to select it. With the view focused, use arrow keys to orbit, plus and minus to zoom and Home to reset."
            aria-describedby="viewport-desc"
            onKeyDown={(e) => {
              const r = getRuntime().rendererApi;
              if (!r) return;
              const map: Record<string, Parameters<typeof r.nudgeCamera>[0]> = {
                ArrowLeft: 'left',
                ArrowRight: 'right',
                ArrowUp: 'up',
                ArrowDown: 'down',
                '+': 'in',
                '=': 'in',
                '-': 'out',
                Home: 'reset',
              };
              const action = map[e.key];
              if (action) {
                e.preventDefault();
                r.nudgeCamera(action);
              }
            }}
            onClick={(e) => {
              const r = getRuntime().rendererApi;
              if (!r) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const hit = r.pick(e.clientX - rect.left, e.clientY - rect.top);
              const lab = useLab.getState();
              if (hit?.kind === 'vessel' && hit.id) lab.select({ kind: 'vessel', id: hit.id });
              else if (hit?.kind === 'probe' && hit.id) lab.select({ kind: 'probe', id: hit.id });
            }}
          />
        </div>
        {compare && status !== 'unsupported' && (
          <ErrorBoundary area="comparison">
            <Suspense fallback={null}>
              <ComparePane />
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
      <p id="viewport-desc" className="visually-hidden">
        The scene shows the simulated sea surface and vessels. All values shown visually are also
        available as text in the inspector and in the statistics tab.
      </p>
      {status === 'unsupported' && isChunkLoadError(error) ? (
        <div className="viewport__message" role="alert">
          <div>
            <h3>3D view needs a reload</h3>
            <p>{errorText(error)}</p>
            <button type="button" className="btn" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      ) : status === 'unsupported' ? (
        <div className="viewport__message" role="alert">
          <div>
            <h3>3D view unavailable</h3>
            <p>
              This browser could not start WebGL 2, which the ocean renderer needs. The physics
              still runs: the inspector, charts and statistics stay fully usable.
            </p>
            <p style={{ opacity: 0.8, fontSize: 13 }}>{error}</p>
          </div>
        </div>
      ) : (
        <Hud />
      )}
    </main>
  );
}

/** Time, sea and wind of the moment. */
function HudStats() {
  const t = useLab((s) => s.frame?.t ?? 0);
  const lagging = useLab((s) => s.frame?.lagging ?? false);
  const hs = useLab((s) => s.frame?.hs ?? s.diagnostics?.hs);
  const weather = useLab((s) => s.frame?.weather);
  return (
    <dl className="hud__stats">
      <div data-minor>
        <dt>t</dt>
        <dd>{fmt(t, 1, 's')}</dd>
      </div>
      <div>
        <dt>Hs</dt>
        <dd>{fmt(hs, 2, 'm')}</dd>
      </div>
      {weather && (
        <div title={`Wind from ${weather.windFromDeg.toFixed(0)}° (at the origin)`}>
          <dt>Wind</dt>
          <dd>
            {fmt(weather.windSpeed, 0, 'm/s')}
            <span data-minor> · Bf {beaufortFromWind(weather.windSpeed)}</span>
            {weather.squall > 0.3 ? ' · squall' : weather.rainMmH > 0.5 ? ' · rain' : ''}
          </dd>
        </div>
      )}
      <HudClock />
      {lagging && (
        <div>
          <dt className="visually-hidden">Status</dt>
          <dd style={{ color: '#fbbf24' }}>slower than real time</dd>
        </div>
      )}
    </dl>
  );
}

function CameraPicker() {
  const camera = useLab((s) => s.camera);
  const cameraTarget = useLab((s) => s.cameraTarget);
  const groundCamera = useLab((s) => s.groundCamera);
  const selection = useLab((s) => s.selection);
  const vessels = useLab((s) => s.experiment.vessels);
  const lab = useLab.getState;

  const selectedVessel =
    selection?.kind === 'vessel' ? selection.id : (cameraTarget ?? vessels[0]?.id ?? null);

  return (
    <div className="segmented" role="radiogroup" aria-label="Camera">
      {CAMERAS.map((c) => {
        const disabled = c.needsVessel && !selectedVessel;
        return (
          <button
            key={c.mode}
            type="button"
            role="radio"
            aria-checked={camera === c.mode}
            disabled={disabled}
            onClick={() => lab().setCamera(c.mode, c.needsVessel ? selectedVessel : cameraTarget)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              const enabled = CAMERAS.filter((x) => !(x.needsVessel && !selectedVessel));
              const i = enabled.findIndex((x) => x.mode === camera);
              const next =
                enabled[(i + (e.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length]!;
              lab().setCamera(next.mode, next.needsVessel ? selectedVessel : cameraTarget);
              const group = e.currentTarget.parentElement;
              requestAnimationFrame(() =>
                group?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus(),
              );
            }}
            tabIndex={camera === c.mode || (camera === 'plane' && groundCamera === c.mode) ? 0 : -1}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

/** A button of the view that stays pressed while its view is open. */
function HudToggle(props: {
  icon: ComponentProps<typeof Icon>['name'];
  on: boolean;
  title: string;
  titleOn: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="hud__plane"
      aria-pressed={props.on}
      title={props.on ? props.titleOn : props.title}
      onClick={props.onClick}
    >
      <Icon name={props.icon} size={16} />
      <span>{props.children}</span>
    </button>
  );
}

/**
 * The view's buttons. In a wide window they stand in a row. On a phone they are a sheet behind one
 * button, which closes once something is chosen; closed, only the buttons that are on stay in
 * sight, as icons, to turn them off again.
 */
function ViewControls({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const shown = useLinger(open);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      if (sheet.current?.contains(document.activeElement)) button.current?.focus();
      setOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!sheet.current?.contains(t) && !button.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // closes only the sheet, not the selection behind it
      close();
    };
    // Any button or menu choice closes it, the camera already in use included.
    const choices = sheet.current;
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest('button')) close();
    };
    choices?.addEventListener('click', onClick);
    choices?.addEventListener('change', close);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    return () => {
      choices?.removeEventListener('click', onClick);
      choices?.removeEventListener('change', close);
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="hud__plane hud__view mobile-only"
        aria-label="View controls"
        aria-expanded={open}
        aria-controls="view-controls"
        onClick={() => setOpen(!open)}
      >
        <Icon name="camera" size={16} />
        View
        <Icon name="chevron-down" size={14} />
      </button>
      <div
        ref={sheet}
        id="view-controls"
        className="hud__controls"
        data-open={shown || undefined}
        data-leaving={(shown && !open) || undefined}
        inert={shown && !open}
      >
        {children}
      </div>
    </>
  );
}

function Hud() {
  const status = useLab((s) => s.status);
  const error = useLab((s) => s.error);
  const camera = useLab((s) => s.camera);
  const overlay = useLab((s) => s.overlay);
  const sectionOn = useLab((s) => s.section.on);
  const compare = useLab((s) => s.compare);
  const lab = useLab.getState;

  return (
    <div className="hud">
      <div className="hud__row">
        <div className="hud__card">
          <HudStats />
        </div>
        <ViewControls>
          <CameraPicker />
          <HudToggle
            icon="plane"
            on={camera === 'plane'}
            title="Ride one of the lost flights for a bird’s-eye view of the lab"
            titleOn="Back to the previous view"
            onClick={() => lab().togglePlaneView()}
          >
            {camera === 'plane' ? 'Land' : 'Plane'}
          </HudToggle>
          <HudToggle
            icon="section"
            on={sectionOn}
            title="Cut the sea open to see how the water moves below the surface (X)"
            titleOn="Close the cross-section"
            onClick={() => lab().setSection({ on: !sectionOn })}
          >
            Cross-section
          </HudToggle>
          <HudToggle
            icon="split"
            on={compare}
            title="Run another version of this scene beside it, on the same clock (S)"
            titleOn="Close the split screen"
            onClick={() => useLab.setState({ compare: !compare })}
          >
            Split screen
          </HudToggle>
          <ExpandViewButton />
          <label className="visually-hidden" htmlFor="overlay-select">
            Surface overlay
          </label>
          <select
            id="overlay-select"
            value={overlay}
            onChange={(e) => lab().setOverlay(e.target.value as OverlayMode)}
          >
            {OVERLAYS.map((o) => (
              <option key={o.mode} value={o.mode} style={swatch(o.mode)}>
                {o.label}
              </option>
            ))}
          </select>
        </ViewControls>
      </div>
      <div className="hud__row" style={{ alignItems: 'flex-end' }}>
        <div
          role="status"
          aria-live="polite"
          className={status === 'ready' ? 'visually-hidden' : 'hud__card'}
        >
          {status === 'loading' && 'Synthesising the sea…'}
          {status === 'error' && `Simulation error: ${error ?? 'unknown'}`}
          {status === 'ready' && 'Simulation running'}
        </div>
        {camera === 'plane' && <RideHud />}
        <DepthBadge />
        <div className="hud__corner">
          {sectionOn && (
            <ErrorBoundary area="section">
              <Suspense fallback={null}>
                <SectionCard />
              </Suspense>
            </ErrorBoundary>
          )}
          {overlay !== 'none' && <Legend mode={overlay} />}
          <Minimap />
        </div>
      </div>
      <RevealButtons />
    </div>
  );
}

/** Live "Underwater · 4.2 m" badge while the camera is under the sea, whichever view is active. */
function DepthBadge() {
  const [depth, setDepth] = useState<number | null>(null);
  useEffect(() => {
    const read = () => {
      const stats = getRuntime().rendererApi?.stats;
      setDepth(stats?.underwater ? stats.cameraDepth : null);
    };
    read();
    const id = window.setInterval(read, 250);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className={depth === null ? 'visually-hidden' : 'hud__card hud__depth'}>
      <span
        aria-live="polite"
        role="status"
        className={depth === null ? undefined : 'visually-hidden'}
      >
        {depth === null ? '' : 'Underwater'}
      </span>
      {depth !== null && <span aria-hidden="true">Underwater · {depth.toFixed(1)} m</span>}
    </div>
  );
}

/** Which flight the plane view is riding, where the camera sits, and how it is flying. */
function RideHud() {
  const rideView = useLab((s) => s.rideView);
  const [telemetry, setTelemetry] = useState<RideTelemetry | null>(null);
  useEffect(() => {
    const read = () => setTelemetry(getRuntime().rendererApi?.planeTelemetry() ?? null);
    read();
    const id = window.setInterval(read, 250);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="hud__card hud__ride">
      <strong role="status">
        {telemetry ? `Riding with ${telemetry.label}` : 'Joining a lost flight…'}
      </strong>
      <div className="hud__ride-controls">
        <div className="segmented" role="radiogroup" aria-label="Plane camera">
          {RIDE_VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={rideView === v}
              tabIndex={rideView === v ? 0 : -1}
              onClick={() => useLab.getState().setRideView(v)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                const i = RIDE_VIEWS.indexOf(rideView);
                const step = e.key === 'ArrowRight' ? 1 : -1;
                useLab
                  .getState()
                  .setRideView(RIDE_VIEWS[(i + step + RIDE_VIEWS.length) % RIDE_VIEWS.length]!);
                const group = e.currentTarget.parentElement;
                requestAnimationFrame(() =>
                  group?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus(),
                );
              }}
            >
              {RIDE_VIEW_LABELS[v]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="hud__plane"
          onClick={() => getRuntime().rendererApi?.nextRide()}
          title="Change to the next aircraft (N)"
        >
          Next aircraft
        </button>
      </div>
      {telemetry && <code className="hud__telemetry">{formatRideTelemetry(telemetry)}</code>}
      <span className="hud__ride-tip">
        C changes camera · Drag to look around · scroll to sit further back · Esc lands
      </span>
    </div>
  );
}

const PHASE_LABEL = { night: 'night', dawn: 'dawn', day: 'daytime', dusk: 'dusk' } as const;

/** Clock time of the day:night cycle with a sun or moon glyph. Hidden when the cycle is off. */
function HudClock() {
  const on = useLab((s) => s.ambience.dayNight);
  const clock = useLab((s) => formatClock(s.timeOfDay));
  const phase = useLab((s) => dayPhase(s.timeOfDay));
  if (!on) return null;
  const moon = phase === 'night';
  return (
    <div className="hud__clock" data-minor title="Time of day (Settings → Day & night)">
      <dt>
        <svg
          viewBox="0 0 16 16"
          width="13"
          height="13"
          aria-hidden="true"
          focusable="false"
          style={{ verticalAlign: '-2px' }}
        >
          {moon ? (
            <path d="M10.5 1.5a6.5 6.5 0 1 0 4 11.2A5.5 5.5 0 0 1 10.5 1.5z" fill="#c7d2fe" />
          ) : (
            <g fill="none" stroke={phase === 'day' ? '#fcd34d' : '#fb923c'} strokeWidth="1.6">
              <circle cx="8" cy="8" r="3.2" fill={phase === 'day' ? '#fcd34d' : '#fb923c'} />
              <path
                d="M8 .8v2.2M8 13v2.2M.8 8H3M13 8h2.2M2.9 2.9l1.6 1.6M11.5 11.5l1.6 1.6M2.9 13.1l1.6-1.6M11.5 4.5l1.6-1.6"
                strokeLinecap="round"
              />
            </g>
          )}
        </svg>
        <span className="visually-hidden">Time of day</span>
      </dt>
      <dd>
        <time>{clock}</time>
        <span className="visually-hidden">, {PHASE_LABEL[phase]}</span>
      </dd>
    </div>
  );
}

function Legend({ mode }: { mode: Exclude<OverlayMode, 'none'> }) {
  // The same H_s the renderer scales the colours by, so the printed range matches the water.
  const hs = useLab((s) => s.oceanHs);
  const rho = useLab((s) => s.experiment.environment.waterDensity);
  const g = useLab((s) => s.experiment.environment.gravity);
  const waterDepth = useLab((s) => s.experiment.environment.depth);
  const requested = useLab((s) => s.overlayDepth);
  // The shader stops at the seabed: label the depth actually drawn.
  const maxDepth = Math.max(0, Math.min(200, waterDepth));
  const depth = Math.min(requested, maxDepth);
  const spec = legendSpec(mode, { hs, rho, g, depth });
  // A phone starts with the scale alone; a wide window has room for what it means.
  const [open, setOpen] = useState(() => window.innerWidth > 900);
  return (
    <figure className="hud__card legend" style={{ margin: 0 }} data-open={open || undefined}>
      <figcaption className="legend__title">
        {spec.title}
        <button
          type="button"
          className="legend__more"
          aria-label="Details of this scale"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Icon name="chevron-down" size={16} />
        </button>
      </figcaption>
      <div className="legend__bar" style={{ background: spec.gradient }} aria-hidden="true" />
      <div className="legend__ticks">
        {spec.ticks.map((t, i) => (
          <span key={i}>{t}</span>
        ))}
      </div>
      <p className="legend__note">{spec.note}</p>
      {mode === 'velocity' && <ArrowsToggle />}
      {mode === 'pressure' && <DepthInput depth={depth} max={maxDepth} />}
    </figure>
  );
}

function ArrowsToggle() {
  const on = useLab((s) => s.overlayArrows);
  return (
    <label className="legend__toggle">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => useLab.getState().setOverlayArrows(e.target.checked)}
      />
      Velocity arrows
    </label>
  );
}

/** Pressure-overlay depth. Keeps its own text while typing, so the field can be cleared and retyped. */
function DepthInput({ depth, max }: { depth: number; max: number }) {
  const [text, setText] = useState(String(depth));
  const [shown, setShown] = useState(depth);
  if (shown !== depth) {
    // The depth changed from outside (clamped, or a new sea): follow it.
    setShown(depth);
    setText(String(depth));
  }
  return (
    <label className="legend__depth">
      Depth below surface (m)
      <input
        type="number"
        min={0}
        max={max}
        step={1}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const v = e.target.valueAsNumber;
          if (Number.isFinite(v)) useLab.getState().setOverlayDepth(Math.min(v, max));
        }}
        onBlur={() => setText(String(depth))}
      />
    </label>
  );
}
