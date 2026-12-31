import { useEffect, useLayoutEffect, useRef } from 'react';
import type { CameraMode, OverlayMode } from '../render/api';
import { RIDE_VIEW_LABELS, RIDE_VIEWS } from '../render/rideViews';
import { Dialogs } from './components/Dialogs';
import { Dock } from './components/Dock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Inspector } from './components/Inspector';
import { Notices } from './components/Notices';
import { ScenePanel } from './components/ScenePanel';
import { Splitters } from './components/Splitters';
import { TopBar } from './components/TopBar';
import { Viewport } from './components/Viewport';
import { useEasterEggs } from './easterEggs';
import { experimentFromLocation } from './fileOps';
import { layoutCssVars } from './layout';
import { getRuntime } from './runtime';
import { Icon } from './components/icons';
import { useLab, type MobilePanel } from './store';
import './styles.css';
import './motion.css';

const CAMERA_CYCLE: CameraMode[] = ['orbit', 'top', 'follow', 'bridge', 'underwater', 'plane'];
const OVERLAY_CYCLE: OverlayMode[] = [
  'none',
  'height',
  'steepness',
  'foam',
  'jacobian',
  'velocity',
  'pressure',
  'energy',
];

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    target.isContentEditable ||
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.closest('dialog') !== null
  );
}

function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const lab = useLab.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !isTyping(e.target)) {
        e.preventDefault();
        if (e.shiftKey) lab.redo();
        else lab.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y' && !isTyping(e.target)) {
        e.preventDefault();
        lab.redo();
        return;
      }
      if (mod || e.altKey || isTyping(e.target)) return;
      const target = e.target as HTMLElement | null;
      const onButton = target?.tagName === 'BUTTON' || target?.getAttribute('role') === 'tab';
      switch (e.key) {
        case ' ':
          if (onButton) return; // let Space activate the focused button
          e.preventDefault();
          if (lab.status === 'ready') lab.setPlaying(!lab.playing);
          break;
        case '.':
          if (!lab.playing) getRuntime().stepOnce();
          break;
        case 'r':
        case 'R':
          getRuntime().restart();
          break;
        case '[':
          lab.setTimeScale(lab.timeScale / 2);
          break;
        case ']':
          lab.setTimeScale(lab.timeScale * 2);
          break;
        case 'c':
        case 'C': {
          if (lab.camera === 'plane') {
            const next = RIDE_VIEWS[(RIDE_VIEWS.indexOf(lab.rideView) + 1) % RIDE_VIEWS.length]!;
            lab.setRideView(next);
            lab.notify('info', `Plane camera: ${RIDE_VIEW_LABELS[next]}`);
            break;
          }
          const vesselId =
            lab.selection?.kind === 'vessel'
              ? lab.selection.id
              : (lab.experiment.vessels[0]?.id ?? null);
          const options = CAMERA_CYCLE.filter(
            (m) => vesselId || m === 'orbit' || m === 'top' || m === 'underwater' || m === 'plane',
          );
          const next = options[(options.indexOf(lab.camera) + 1) % options.length]!;
          lab.setCamera(next, next === 'follow' || next === 'bridge' ? vesselId : lab.cameraTarget);
          lab.notify('info', `Camera: ${next}`);
          break;
        }
        case 'o':
        case 'O': {
          const next =
            OVERLAY_CYCLE[(OVERLAY_CYCLE.indexOf(lab.overlay) + 1) % OVERLAY_CYCLE.length]!;
          lab.setOverlay(next);
          lab.notify('info', `Overlay: ${next === 'none' ? 'realistic' : next}`);
          break;
        }
        case 'f':
        case 'F':
          if (lab.selection?.kind === 'vessel') lab.setCamera('follow', lab.selection.id);
          break;
        case 'v':
        case 'V':
          lab.toggleExpandedView();
          lab.notify(
            'info',
            useLab.getState().layout.sceneCollapsed ? '3D view enlarged' : 'Panels restored',
          );
          break;
        case 'x':
        case 'X':
          lab.setSection({ on: !lab.section.on });
          lab.notify('info', lab.section.on ? 'Cross-section closed' : 'Cross-section open');
          break;
        case 's':
        case 'S':
          useLab.setState({ compare: !lab.compare });
          lab.notify('info', lab.compare ? 'Split screen closed' : 'Split screen open');
          break;
        case 'n':
        case 'N':
          if (lab.camera !== 'plane') return;
          getRuntime().rendererApi?.nextRide();
          break;
        case 'Escape':
          // From a plane, Esc lands; elsewhere it clears the selection.
          if (lab.camera === 'plane' && !lab.dialog) lab.togglePlaneView();
          else lab.select(null);
          break;
        case 'Delete':
        case 'Backspace': {
          const sel = lab.selection;
          if (!sel || sel.kind === 'environment' || sel.kind === 'weather') return;
          const removed = lab.updateExperiment((d) => {
            if (sel.kind === 'basin') {
              delete d.basin;
              return;
            }
            const lists = { wave: d.waves, vessel: d.vessels, probe: d.probes, event: d.events };
            const list: { id: string }[] = lists[sel.kind];
            const i = list.findIndex((x) => x.id === sel.id);
            if (i >= 0) list.splice(i, 1);
          });
          if (removed) lab.notify('info', 'Item removed. Undo with Ctrl+Z.');
          break;
        }
        case '?':
          lab.openDialog('help');
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Styled tooltips. Without them (a chunk that did not load) the browser shows its own. */
function useTooltips(): void {
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    import('./tooltips').then(
      (m) => {
        if (!gone) stop = m.installTooltips();
      },
      () => {},
    );
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
}

function useLayoutChrome(): void {
  const layout = useLab((s) => s.layout);
  useEffect(() => {
    const apply = () => {
      useLab.getState().patchLayout({});
    };
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, []);
  useEffect(() => {
    const vars = layoutCssVars(layout);
    const root = document.documentElement;
    root.style.setProperty('--panel-w', `${vars.scene}px`);
    root.style.setProperty('--inspector-w', `${vars.inspector}px`);
    root.style.setProperty('--dock-h', `${vars.dock}px`);
    const app = document.querySelector('.app');
    if (!(app instanceof HTMLElement)) return;
    app.dataset.sceneCollapsed = layout.sceneCollapsed ? 'true' : 'false';
    app.dataset.inspectorCollapsed = layout.inspectorCollapsed ? 'true' : 'false';
    app.dataset.dockCollapsed = layout.dockCollapsed ? 'true' : 'false';
  }, [layout]);
}

let themeTimer = 0;

function useTheme(): void {
  const theme = useLab((s) => s.theme);
  const last = useRef(theme);
  // Before the graphs' own effects, which read the new colours from the page.
  useLayoutEffect(() => {
    const root = document.documentElement;
    // The surfaces cross-fade for this long; the rest of the time they change at once.
    if (last.current !== theme) {
      last.current = theme;
      root.classList.add('theme-switching');
      clearTimeout(themeTimer);
      themeTimer = window.setTimeout(() => root.classList.remove('theme-switching'), 320);
    }
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
  }, [theme]);
}

function useInitialExperimentFromUrl(): void {
  useEffect(() => {
    const load = () => {
      const r = experimentFromLocation();
      if (!r) return;
      if (r.ok)
        useLab
          .getState()
          .loadExperiment(r.experiment, `Loaded shared experiment “${r.experiment.name}”`);
      else useLab.getState().notify('error', `The shared link is invalid: ${r.errors[0] ?? ''}`);
      history.replaceState(null, '', window.location.pathname + window.location.search);
    };
    load();
    // A share link pasted into an already open tab only changes the hash.
    window.addEventListener('hashchange', load);
    return () => window.removeEventListener('hashchange', load);
  }, []);
}

function useDocumentTitle(): void {
  const name = useLab((s) => s.experiment.name);
  useEffect(() => {
    document.title = `${name} · Wave Laboratory`;
  }, [name]);
}

const MOBILE_PANELS: { id: MobilePanel; label: string; controls: string }[] = [
  { id: 'scene', label: 'Scene', controls: 'scene' },
  { id: 'inspector', label: 'Inspector', controls: 'inspector' },
  { id: 'data', label: 'Data', controls: 'dock' },
];

/**
 * The bar under the 3D view on narrow screens (hidden on desktop): play, the panel switcher, and
 * a button that folds the panel away. Tapping the open panel's tab folds it too.
 */
function MobileBar() {
  const panel = useLab((s) => s.mobilePanel);
  const open = useLab((s) => s.mobilePanelOpen);
  const playing = useLab((s) => s.playing);
  const ready = useLab((s) => s.status === 'ready');
  return (
    <div className="mobile-bar">
      <button
        type="button"
        className="mobile-bar__button"
        aria-label={playing ? 'Pause' : 'Play'}
        disabled={!ready}
        onClick={() => useLab.getState().setPlaying(!playing)}
      >
        <Icon name={playing ? 'pause' : 'play'} />
      </button>
      <MobileTabs />
      <button
        type="button"
        className="mobile-bar__button"
        aria-label="Panel"
        aria-expanded={open}
        title={open ? 'Fold the panel away' : 'Open the panel'}
        onClick={() => useLab.getState().setMobilePanel(panel, !open)}
      >
        <Icon name="chevron-down" />
      </button>
    </div>
  );
}

function MobileTabs() {
  const panel = useLab((s) => s.mobilePanel);
  const open = useLab((s) => s.mobilePanelOpen);
  const set = useLab.getState().setMobilePanel;
  return (
    <div className="mobile-tabs" role="tablist" aria-label="Panels">
      {MOBILE_PANELS.map((p, i) => (
        <button
          key={p.id}
          id={`mtab-${p.id}`}
          type="button"
          role="tab"
          aria-selected={open && panel === p.id}
          aria-controls={p.controls}
          tabIndex={panel === p.id ? 0 : -1}
          onClick={() => set(p.id, !(open && panel === p.id))}
          onKeyDown={(e) => {
            const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!d) return;
            e.preventDefault();
            const next = MOBILE_PANELS[(i + d + MOBILE_PANELS.length) % MOBILE_PANELS.length]!;
            set(next.id);
            requestAnimationFrame(() => document.getElementById(`mtab-${next.id}`)?.focus());
          }}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

export function App() {
  useGlobalShortcuts();
  useEasterEggs();
  useTheme();
  useTooltips();
  useLayoutChrome();
  useInitialExperimentFromUrl();
  useDocumentTitle();
  const mobilePanel = useLab((s) => (s.mobilePanelOpen ? s.mobilePanel : 'none'));
  return (
    <>
      <a className="skip-link" href="#viewport-canvas">
        Skip to 3D view
      </a>
      <a className="skip-link" href="#inspector">
        Skip to inspector
      </a>
      <div className="app" data-mobile-panel={mobilePanel}>
        <TopBar />
        <ErrorBoundary area="scene" className="panel app__scene">
          <ScenePanel />
        </ErrorBoundary>
        <ErrorBoundary area="viewport" className="app__viewport">
          <Viewport />
        </ErrorBoundary>
        <Splitters />
        <MobileBar />
        <ErrorBoundary area="inspector" className="panel app__inspector">
          <Inspector />
        </ErrorBoundary>
        <Dock />
      </div>
      <Notices />
      <Dialogs />
    </>
  );
}
