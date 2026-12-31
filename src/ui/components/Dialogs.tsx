import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { PRESETS, presetExperiment } from '../../schema/presets';
import { useLab } from '../store';
import { Dialog } from './Dialog';
import { ErrorBoundary } from './ErrorBoundary';

const loadHelp = () => import('./HelpContent');
const loadSettings = () => import('./SettingsContent');
const HelpContent = lazy(loadHelp);
const SettingsContent = lazy(loadSettings);

function Loaded({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary area="dialog">
      <Suspense fallback={<p className="field__hint">Loading…</p>}>{children}</Suspense>
    </ErrorBoundary>
  );
}

export function Dialogs() {
  const dialog = useLab((s) => s.dialog);
  const close = () => useLab.getState().openDialog(null);
  // Fetched once the lab has settled, so that both open at once; a failure shows when opened.
  useEffect(() => {
    const id = setTimeout(() => {
      loadHelp().catch(() => {});
      loadSettings().catch(() => {});
    }, 4000);
    return () => clearTimeout(id);
  }, []);
  return (
    <>
      <Dialog open={dialog === 'presets'} title="Experiment presets" onClose={close}>
        <p className="field__hint" style={{ marginTop: 0 }}>
          Each preset is a complete experiment. Loading one replaces the current scene (you can undo
          with Ctrl+Z).
        </p>
        <ul className="preset-grid">
          {PRESETS.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="preset-card"
                onClick={() => {
                  useLab.getState().loadExperiment(presetExperiment(p.id), `Loaded “${p.title}”`);
                  close();
                }}
              >
                <strong>{p.title}</strong>
                <span>{p.summary}</span>
              </button>
            </li>
          ))}
        </ul>
      </Dialog>
      <Dialog open={dialog === 'help'} title="Help & keyboard shortcuts" onClose={close}>
        <Loaded>
          <HelpContent />
        </Loaded>
      </Dialog>
      <Dialog open={dialog === 'settings'} title="Settings" onClose={close}>
        <Loaded>
          <SettingsContent />
        </Loaded>
      </Dialog>
    </>
  );
}
