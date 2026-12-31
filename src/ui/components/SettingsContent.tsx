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
import { NumberField, SelectField, Switch } from './fields';
import { formatClock } from './clock';

export default function SettingsContent() {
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
