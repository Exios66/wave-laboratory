import { PRESETS, presetExperiment } from '../../schema/presets';
import {
  cinematicAvailable,
  detectDeviceProfile,
  effectiveQuality,
  type BloomPreference,
  PERFORMANCE_LABELS,
  PERFORMANCE_MODES,
  type PerformanceMode,
} from '../deviceProfile';
import { DAY_LENGTH_RANGE } from '../../render/scenery/types';
import type { FrameCap } from '../framePacing';
import { useLab, type ThemePreference } from '../store';
import { Dialog } from './Dialog';
import { NumberField, SelectField, Switch } from './fields';
import { formatClock } from './clock';

export function Dialogs() {
  const dialog = useLab((s) => s.dialog);
  const close = () => useLab.getState().openDialog(null);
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
        <HelpContent />
      </Dialog>
      <Dialog open={dialog === 'settings'} title="Settings" onClose={close}>
        <SettingsContent />
      </Dialog>
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['.', 'Step 0.1 s (while paused)'],
  ['R', 'Restart the experiment from t = 0'],
  ['[ / ]', 'Slower / faster simulation'],
  ['C', 'Cycle camera (orbit, top, follow, bridge, plane)'],
  ['O', 'Cycle surface overlay'],
  ['F', 'Follow the selected vessel'],
  ['V', 'Enlarge the 3D view (hide or restore the side panels and charts)'],
  ['X', 'Open or close the cross-section'],
  ['S', 'Open or close the split screen'],
  ['Esc', 'Clear selection / close dialog (in the Plane view: land)'],
  ['C (Plane view)', 'Cycle the plane camera (chase, cockpit, wing, fly-by)'],
  ['N (Plane view)', 'Change to the next aircraft'],
  ['Delete', 'Remove the selected item'],
  ['Ctrl + Z / Ctrl + Shift + Z', 'Undo / redo'],
  ['Arrow keys, + / −, Home', 'Orbit, zoom and reset the 3D view (when the view is focused)'],
  ['?', 'This help'],
];

function HelpContent() {
  return (
    <div className="prose">
      <h3>What is this?</h3>
      <p>
        Wave Laboratory simulates ocean waves from oceanographic wave spectra and lets you put ships
        into them. Waves come from linear (Airy) wave theory with choppy Lagrangian displacement;
        ships feel the same waves through pressure integration over their instantaneous wetted hull,
        with added mass, damping, propulsion and steering.
      </p>
      <h3>Getting started</h3>
      <p>
        Pick a preset, or edit the sea in the <strong>Scene</strong> panel: add wave systems
        (spectra, wind seas or regular waves), vessels and wave gauges. Select anything to edit it
        in the <strong>Inspector</strong>. Data appears in the dock at the bottom; the Statistics
        tab can export everything as CSV, and the Response tab measures how a ship answers waves of
        each period. On a phone the ocean fills the top of the screen and Scene, Inspector and Data
        switch underneath it. Drag with one finger to orbit and pinch with two fingers to zoom. On a
        laptop, drag the edges of the 3D view to make it larger, hide a panel from its header, or
        press <kbd>V</kbd> to enlarge the ocean. Presets stays in the header; everything else is in
        the More menu, including Settings for theme and graphics quality.
      </p>
      <h3>Day, night and weather</h3>
      <p>
        The sky follows a day:night cycle: the sun rises in the east around 06:00, crosses the south
        and sets in the west around 18:00, and the moon and stars come out at night. The clock runs
        with the simulation (faster at higher speeds, stopped while paused). Clouds, rain and
        squalls come from the experiment's weather (Weather in the Scene panel) and darken the sky
        by day and night alike. Turn the cycle off, change the day length or set the time under{' '}
        <strong>Settings → Day &amp; night</strong>; islands, sea life, birds, sailors and planes
        can be switched off there too. None of this affects the physics.
      </p>
      <h3>Keyboard shortcuts</h3>
      <table className="data-table">
        <caption className="visually-hidden">Keyboard shortcuts</caption>
        <thead>
          <tr>
            <th scope="col">Keys</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map(([k, a]) => (
            <tr key={k}>
              <td style={{ textAlign: 'left' }}>
                <kbd>{k}</kbd>
              </td>
              <td style={{ textAlign: 'left', whiteSpace: 'normal' }}>{a}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Scientific notes</h3>
      <p>
        Spectra: JONSWAP, Pierson–Moskowitz and Bretschneider, with the TMA finite-depth factor;
        wind seas follow Hasselmann et al. (1973) fetch-limited growth. Directional spreading:
        Mitsuyasu, cos-2s or Donelan–Banner. Dispersion includes finite depth and surface tension.
        The sea is a sum of four FFT cascades (1 km down to centimetre ripples); the ship physics
        uses the same components at wavelengths above ~2.7 m.
      </p>
      <p>
        Limits: linear wave theory (no wave–wave interaction or true breaking dynamics), constant
        added mass and empirical damping. Model-validity warnings appear in the inspector when you
        leave the range where these assumptions hold.
      </p>
    </div>
  );
}

function SettingsContent() {
  const theme = useLab((s) => s.theme);
  const performance = useLab((s) => s.performance);
  const frameCap = useLab((s) => s.display.frameCap);
  const cinematic = useLab((s) => s.display.cinematic);
  const requested = useLab((s) => s.experiment.quality);
  const canCinematic = cinematicAvailable(
    effectiveQuality(requested, performance, detectDeviceProfile()),
  );
  const lab = useLab.getState;
  return (
    <>
      <SelectField<ThemePreference>
        label="Colour theme"
        value={theme}
        options={[
          { value: 'system', label: 'Match system' },
          { value: 'dark', label: 'Dark' },
          { value: 'light', label: 'Light' },
        ]}
        onChange={(v) => lab().setTheme(v)}
      />
      <SelectField<PerformanceMode>
        label="Graphics"
        value={performance}
        options={PERFORMANCE_MODES.map((m) => ({ value: m, label: PERFORMANCE_LABELS[m] }))}
        onChange={(v) => lab().setPerformance(v)}
        hint={`Detected: ${detectDeviceProfile().description}. Higher levels draw a denser sea, finer ripples and more rain and spray at a higher resolution. The physics is identical at every level.`}
      />
      <Switch
        label="Cinematic (for screenshots: slow)"
        checked={cinematic && canCinematic}
        disabled={!canCinematic}
        onChange={(v) => lab().setDisplay({ cinematic: v })}
        hint={
          canCinematic
            ? 'Richer underwater light and depth of field. Can drop to 20–30 fps.'
            : 'Needs Ultra graphics'
        }
      />
      <SelectField<FrameCap>
        label="Frame rate limit"
        value={frameCap}
        options={[
          { value: 'auto', label: 'Auto (30 fps on battery)' },
          { value: 'unlimited', label: 'No limit' },
          { value: '60', label: '60 fps' },
          { value: '30', label: '30 fps — saves the most power' },
        ]}
        onChange={(v) => lab().setDisplay({ frameCap: v })}
        hint="Drawing fewer frames keeps laptops and phones cooler and their batteries going longer. The simulation runs at the same speed either way. Nothing is drawn while the 3D view is out of sight."
      />
      <fieldset className="fieldset">
        <legend>Layout</legend>
        <p className="field__hint" style={{ marginTop: 0 }}>
          Drag the edges of the 3D view to resize the scene list, inspector and data dock. Hide a
          panel from its header, or press <kbd>V</kbd> to give the ocean the rest of the window.
        </p>
        <button type="button" className="btn" onClick={() => lab().resetLayout()}>
          Reset panel sizes
        </button>
      </fieldset>
      <DayNightSettings />
      <ScenerySettings />
      <PostSettings />
    </>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => ({
  value: String(h),
  label: formatClock(h),
}));

function DayNightSettings() {
  const ambience = useLab((s) => s.ambience);
  const timeOfDay = useLab((s) => s.timeOfDay);
  const set = useLab.getState().setAmbience;
  const currentHour = Math.floor(timeOfDay) % 24;
  return (
    <fieldset className="fieldset">
      <legend>Day &amp; night</legend>
      <Switch
        label="Day:night cycle"
        checked={ambience.dayNight}
        onChange={(v) => set({ dayNight: v })}
        hint="When off, the sun stays where the experiment puts it (Inspector → Environment)."
      />
      <NumberField
        label="Day length"
        value={ambience.dayLengthMin}
        min={DAY_LENGTH_RANGE.min}
        max={DAY_LENGTH_RANGE.max}
        step={1}
        unit="min"
        unitLabel="minutes"
        disabled={!ambience.dayNight}
        onCommit={(v) => set({ dayLengthMin: Math.round(v) })}
        hint="Real minutes per 24 h day at 1× simulation speed. The clock runs faster at higher speeds and stops while paused."
      />
      <SelectField
        label="Time of day"
        value={String(currentHour)}
        options={HOURS}
        disabled={!ambience.dayNight}
        onChange={(v) => set({ startHour: Number(v) })}
        hint={`Now ${formatClock(timeOfDay)}. Choosing an hour jumps the clock there and is remembered as the start time.`}
      />
    </fieldset>
  );
}

function PostSettings() {
  const display = useLab((s) => s.display);
  const set = useLab.getState().setDisplay;
  return (
    <fieldset className="fieldset">
      <legend>Post-processing</legend>
      <SelectField<BloomPreference>
        label="Bloom"
        value={display.bloom}
        options={[
          { value: 'auto', label: 'Auto (this device)' },
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(v) => set({ bloom: v })}
        hint="A soft glow around the sun, its glint on the water and lightning. Auto turns it on for medium quality and above, but not on phones or software rendering."
      />
      <SelectField<BloomPreference>
        label="Temporal antialiasing"
        value={display.taa}
        options={[
          { value: 'auto', label: 'Auto (this device)' },
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(v) => set({ taa: v })}
        hint="Blends recent frames so glints and foam on distant water stop shimmering. Not used underwater or in the Plane view. Auto turns it on for medium quality and above, but not on phones or software rendering."
      />
      <SelectField<BloomPreference>
        label="Sun shafts"
        value={display.sunShafts}
        options={[
          { value: 'auto', label: 'Auto (this device)' },
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ]}
        onChange={(v) => set({ sunShafts: v })}
        hint="Rays of sunlight streaming through gaps in the cloud and past masts and islands, strongest with broken cloud in hazy air and the sun in view. Needs bloom on. Not underwater or on the lowest graphics level. Auto follows the same rule as bloom."
      />
      <Switch
        label="Raindrops on the lens"
        checked={display.lensDroplets}
        onChange={(v) => set({ lensDroplets: v })}
        hint="In rain and gale spray, drops land on the camera near the sea and run off after a few seconds. Not on the lowest graphics level."
      />
      <Switch
        label="Film grain"
        checked={display.grain}
        onChange={(v) => set({ grain: v })}
        hint="Fine moving noise over the picture."
      />
      <Switch
        label="Vignette"
        checked={display.vignette}
        onChange={(v) => set({ vignette: v })}
        hint="Gently darkens the corners of the view."
      />
    </fieldset>
  );
}

function ScenerySettings() {
  const ambience = useLab((s) => s.ambience);
  const coastIslands = useLab((s) => s.experiment.environment.coast.kind === 'islands');
  const set = useLab.getState().setAmbience;
  return (
    <fieldset className="fieldset">
      <legend>Scenery</legend>
      <p className="field__hint" style={{ marginTop: 0 }}>
        Decoration only: none of it changes the waves or the ships.
      </p>
      <Switch
        label="Islands"
        checked={ambience.islands || coastIslands}
        onChange={(v) => set({ islands: v })}
        disabled={coastIslands}
        hint={coastIslands ? "This experiment's coast is the islands" : undefined}
      />
      <Switch
        label="Sea life & birds"
        checked={ambience.wildlife}
        onChange={(v) => set({ wildlife: v })}
        hint="Dolphins, whales, turtles, fish and seabirds appear in fair weather."
      />
      <Switch label="Sailors" checked={ambience.sailors} onChange={(v) => set({ sailors: v })} />
      <Switch
        label="Passing planes"
        checked={ambience.planes}
        onChange={(v) => set({ planes: v })}
        hint="The odd old aircraft droning overhead."
      />
      <Switch
        label="Naval traffic"
        checked={ambience.traffic}
        onChange={(v) => set({ traffic: v })}
        hint="Fishing fleets, merchant convoys, patrol boats and liners in the distance."
      />
      <Switch
        label="Navigation buoys"
        checked={ambience.structures}
        onChange={(v) => set({ structures: v })}
        hint="Red-and-white navigation buoys with a flashing beacon at night."
      />
      <Switch
        label="Underwater scenery"
        checked={ambience.underwater}
        onChange={(v) => set({ underwater: v })}
        hint="Seabed, kelp forests, coral, shipwrecks and marine snow when submerged."
      />
      <Switch
        label="Pirates & hostiles"
        checked={ambience.hostiles}
        onChange={(v) => set({ hostiles: v })}
        hint="Opt-in pirate lugger encounters and low recon passes (off by default)."
      />
    </fieldset>
  );
}
