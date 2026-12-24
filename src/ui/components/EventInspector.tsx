/** Editor of one scheduled event. Loaded when an event is first selected. */
import type { EventAction, Experiment, ScheduledEvent } from '../../schema/experiment';
import { canScale } from '../../sim/schedule';
import { useLab } from '../store';
import { fmt, NumberField, Readout, SelectField, Switch, TextField } from './fields';

type Edit = (recipe: (e: ScheduledEvent) => void, reload?: boolean) => void;

export default function EventInspector({ event }: { event: ScheduledEvent }) {
  const exp = useLab((s) => s.experiment);
  const update: Edit = (recipe, reload = true) =>
    void useLab.getState().updateExperiment(
      (d) => {
        const e = d.events.find((x) => x.id === event.id);
        if (e) recipe(e);
      },
      { reload },
    );
  const a = event.action;
  return (
    <>
      <TextField
        label="Name"
        value={event.name}
        onCommit={(v) => update((e) => void (e.name = v), false)}
      />
      <Switch
        label="Enabled"
        checked={event.enabled}
        onChange={(c) => update((e) => void (e.enabled = c))}
      />
      <NumberField
        label={a.kind === 'rogue' ? 'Time of the crest' : 'Starts at'}
        value={event.time}
        min={0}
        max={3600}
        step={5}
        unit="s"
        unitLabel="seconds"
        onCommit={(v) => update((e) => void (e.time = v))}
        hint="Simulated time from the start of the run. Editing the schedule restarts the run."
      />
      {'duration' in a && (
        <NumberField
          label="Takes"
          value={a.duration}
          min={0}
          max={3600}
          step={5}
          unit="s"
          unitLabel="seconds"
          onCommit={(v) => update((e) => 'duration' in e.action && void (e.action.duration = v))}
          hint="It changes steadily over this time, from whatever holds when it starts."
        />
      )}
      <ActionFields action={a} exp={exp} update={update} id={event.id} />
    </>
  );
}

interface FieldsProps<K extends EventAction['kind']> {
  action: Extract<EventAction, { kind: K }>;
  exp: Experiment;
  id: string;
  set: (patch: Partial<Extract<EventAction, { kind: K }>>) => void;
}

function ActionFields({
  action: a,
  exp,
  id,
  update,
}: {
  action: EventAction;
  exp: Experiment;
  id: string;
  update: Edit;
}) {
  const set = (patch: Partial<EventAction>) => update((e) => void Object.assign(e.action, patch));
  switch (a.kind) {
    case 'wind':
      return <WindFields action={a} exp={exp} id={id} set={set} />;
    case 'waves':
      return <WavesFields action={a} exp={exp} id={id} set={set} />;
    case 'rogue':
      return <RogueFields action={a} exp={exp} id={id} set={set} />;
    case 'order':
      return <OrderFields action={a} exp={exp} id={id} set={set} />;
    case 'weather':
      return <WeatherFields action={a} exp={exp} id={id} set={set} />;
  }
}

function WindFields({ action: a, exp, set }: FieldsProps<'wind'>) {
  return (
    <>
      <NumberField
        label="Wind speed (10 m)"
        value={a.windSpeed}
        min={0}
        max={45}
        step={0.5}
        unit="m/s"
        unitLabel="metres per second"
        onCommit={(windSpeed) => set({ windSpeed })}
        hint="The sea does not grow with it by itself: schedule a wave change too."
      />
      <Switch
        label="Turn the wind"
        checked={a.windDirectionDeg !== undefined}
        onChange={(on) =>
          set({ windDirectionDeg: on ? exp.environment.windDirectionDeg : undefined })
        }
      />
      {a.windDirectionDeg !== undefined && (
        <Bearing
          label="Wind from"
          value={a.windDirectionDeg}
          onCommit={(windDirectionDeg) => set({ windDirectionDeg })}
        />
      )}
    </>
  );
}

function WavesFields({ action: a, exp, set }: FieldsProps<'waves'>) {
  const options = exp.waves.filter(canScale).map((w) => ({ value: w.id, label: w.name }));
  return (
    <>
      <Target
        label="Wave system"
        value={a.waveId}
        options={options}
        missing="This wave system is gone, or its height cannot be scheduled."
        onChange={(waveId) => set({ waveId })}
      />
      <NumberField
        label="Height factor"
        value={a.gain}
        min={0}
        max={3}
        step={0.05}
        onCommit={(gain) => set({ gain })}
        hint="1 is the height set in the wave system, 0 is flat. Periods stay the same."
      />
    </>
  );
}

function RogueFields({ action: a, id, set }: FieldsProps<'rogue'>) {
  const diag = useLab((s) => s.diagnostics?.systems.find((x) => x.id === id));
  return (
    <>
      {diag && (
        <Readout
          items={[
            { label: 'λ peak', value: fmt(diag.wavelength, 0, 'm') },
            {
              label: 'Steepness',
              value: fmt((2 * diag.hs) / diag.wavelength, 3),
              title: 'Equivalent crest steepness 2A / λp (breaking limit ≈ 0.14 in deep water)',
            },
          ]}
        />
      )}
      <NumberField
        label="Crest height"
        value={a.crestHeight}
        min={0}
        max={30}
        step={0.5}
        unit="m"
        unitLabel="metres"
        onCommit={(crestHeight) => set({ crestHeight })}
        hint="Added to the sea that is there. The group builds up before this time and runs apart after it."
      />
      <NumberField
        label="Peak period Tp"
        value={a.tp}
        min={2}
        max={25}
        step={0.5}
        unit="s"
        unitLabel="seconds"
        onCommit={(tp) => set({ tp })}
      />
      <Bearing
        label="Coming from"
        value={a.directionDeg}
        onCommit={(directionDeg) => set({ directionDeg })}
      />
      <NumberField
        label="East (x)"
        value={a.x}
        min={-2000}
        max={2000}
        step={5}
        unit="m"
        unitLabel="metres"
        onCommit={(x) => set({ x })}
      />
      <NumberField
        label="North (y)"
        value={a.y}
        min={-2000}
        max={2000}
        step={5}
        unit="m"
        unitLabel="metres"
        onCommit={(y) => set({ y })}
      />
    </>
  );
}

function OrderFields({ action: a, exp, set }: FieldsProps<'order'>) {
  return (
    <>
      <Target
        label="Vessel"
        value={a.vesselId}
        options={exp.vessels.map((v) => ({ value: v.id, label: v.name }))}
        missing="This vessel is gone."
        onChange={(vesselId) => set({ vesselId })}
      />
      <Switch
        label="New heading"
        checked={a.headingDeg !== undefined}
        onChange={(on) => set({ headingDeg: on ? 0 : undefined })}
        hint="Heading and speed orders switch the autopilot on."
      />
      {a.headingDeg !== undefined && (
        <Bearing
          label="Heading"
          value={a.headingDeg}
          onCommit={(headingDeg) => set({ headingDeg })}
        />
      )}
      <Switch
        label="New speed"
        checked={a.speedKn !== undefined}
        onChange={(on) => set({ speedKn: on ? 5 : undefined })}
      />
      {a.speedKn !== undefined && (
        <NumberField
          label="Speed"
          value={a.speedKn}
          min={0}
          max={40}
          step={0.5}
          unit="kn"
          unitLabel="knots"
          onCommit={(speedKn) => set({ speedKn })}
        />
      )}
      <SelectField
        label="Anchor"
        value={a.anchor ?? 'none'}
        options={[
          { value: 'none', label: 'No order' },
          { value: 'drop', label: 'Let go' },
          { value: 'weigh', label: 'Weigh' },
        ]}
        onChange={(v) => set({ anchor: v === 'none' ? undefined : v })}
      />
    </>
  );
}

function WeatherFields({ action: a, set }: FieldsProps<'weather'>) {
  return (
    <>
      <NumberField
        label="Rain"
        value={a.rainMmH}
        min={0}
        max={150}
        step={1}
        unit="mm/h"
        unitLabel="millimetres per hour"
        onCommit={(rainMmH) => set({ rainMmH })}
      />
      <NumberField
        label="Cloud cover"
        value={a.cloudCover}
        min={0}
        max={1}
        step={0.05}
        onCommit={(cloudCover) => set({ cloudCover })}
      />
      <NumberField
        label="Visibility"
        value={a.visibilityKm}
        min={0.1}
        max={60}
        step={0.5}
        unit="km"
        unitLabel="kilometres"
        onCommit={(visibilityKm) => set({ visibilityKm })}
      />
      <Switch
        label="Lightning"
        checked={a.lightning}
        onChange={(lightning) => set({ lightning })}
      />
    </>
  );
}

function Bearing(p: { label: string; value: number; onCommit: (v: number) => void }) {
  return <NumberField {...p} min={0} max={360} step={5} unit="°" unitLabel="degrees" />;
}

/** What an event acts on; says so when that has been removed. */
function Target({
  label,
  value,
  options,
  missing,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  missing: string;
  onChange: (v: string) => void;
}) {
  const known = options.some((o) => o.value === value);
  return (
    <SelectField
      label={label}
      value={value}
      options={known ? options : [{ value, label: '— choose —' }, ...options]}
      onChange={onChange}
      {...(known ? {} : { hint: missing })}
    />
  );
}
