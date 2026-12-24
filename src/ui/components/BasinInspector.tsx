/** Editor of the walled basin. Loaded when the basin is first selected. */
import { basinGrid } from '../../ocean/basin/basin';
import type { Basin } from '../../schema/experiment';
import { useLab } from '../store';
import { fmt, NumberField, Readout, SelectField } from './fields';

type Set = (patch: Partial<Basin>) => void;
type Bed = Basin['bed'];
type Start = Basin['start'];
type Waves = Basin['waves'];

export default function BasinInspector({ basin: b }: { basin: Basin }) {
  const gravity = useLab((s) => s.experiment.environment.gravity);
  const set: Set = (patch) =>
    void useLab.getState().updateExperiment((d) => {
      if (d.basin) Object.assign(d.basin, patch);
    });
  const { nx, ny } = basinGrid(b, gravity);
  return (
    <>
      <Readout
        items={[
          {
            label: 'Grid',
            value: `${nx} × ${ny}`,
            title: 'Cells along and across, as fine as the running cost allows',
          },
          { label: 'Cell', value: fmt(b.length / nx, 2, 'm') },
          {
            label: '√(g·d)',
            value: fmt(Math.sqrt(gravity * b.depth), 2, 'm/s'),
            title: 'Speed of long waves over the flat part',
          },
        ]}
      />
      <SelectField
        label="Water model"
        value={b.model}
        options={[
          { value: 'dispersive', label: 'Boussinesq (dispersive)' },
          { value: 'shallow', label: 'Shallow water' },
        ]}
        onChange={(model) => set({ model })}
        hint={
          b.model === 'shallow'
            ? 'For bores, floods and tides: every wave travels at the same speed.'
            : 'For waves down to twice the depth long: shorter ones travel slower, and crests keep their shape.'
        }
      />
      <Metres
        label="Length"
        value={b.length}
        min={10}
        max={2000}
        onCommit={(length) => set({ length })}
      />
      <Metres
        label="Width"
        value={b.width}
        min={2}
        max={2000}
        onCommit={(width) => set({ width })}
      />
      <Metres
        label="Depth"
        value={b.depth}
        min={0.2}
        max={50}
        step={0.1}
        onCommit={(depth) => set({ depth })}
      />
      <BedFields bed={b.bed} width={b.width} set={set} />
      <StartFields start={b.start} depth={b.depth} set={set} />
      <WavesFields waves={b.waves} set={set} />
      <NumberField
        label="Roughness (Manning)"
        value={b.roughness}
        min={0}
        max={0.1}
        step={0.001}
        unit="s/m^⅓"
        unitLabel="seconds per cube root of a metre"
        onCommit={(roughness) => set({ roughness })}
        hint="0.012 smooth concrete, 0.03 gravel, 0.05 weeds."
      />
      <Metres label="East (x)" value={b.x} min={-2000} max={2000} onCommit={(x) => set({ x })} />
      <Metres label="North (y)" value={b.y} min={-2000} max={2000} onCommit={(y) => set({ y })} />
      <NumberField
        label="Points towards"
        value={b.headingDeg}
        min={0}
        max={360}
        step={5}
        unit="°"
        unitLabel="degrees"
        onCommit={(headingDeg) => set({ headingDeg })}
        hint="Waves come in at the near end and run this way."
      />
      <p className="field__hint">
        Ships and gauges inside feel the basin’s water. The sea outside does not feel the basin, and
        ships do not feel its walls.
      </p>
    </>
  );
}

function BedFields({ bed, width, set }: { bed: Bed; width: number; set: Set }) {
  const kinds: Record<Bed['kind'], Bed> = {
    flat: { kind: 'flat' },
    beach: { kind: 'beach', toe: 0.5, slope: 20 },
    shoal: { kind: 'shoal', at: 0.4, radius: Math.max(1, width / 4), height: 0.6 },
    harbour: { kind: 'harbour', at: 0.4, gap: Math.max(1, width / 4) },
  };
  return (
    <>
      <SelectField
        label="Bed"
        value={bed.kind}
        options={[
          { value: 'flat', label: 'Flat' },
          { value: 'beach', label: 'Beach' },
          { value: 'shoal', label: 'Round shoal' },
          { value: 'harbour', label: 'Breakwater with entrance' },
        ]}
        onChange={(k) => set({ bed: kinds[k] })}
      />
      {bed.kind === 'beach' && (
        <>
          <Share
            label="Beach starts at"
            value={bed.toe}
            onCommit={(toe) => set({ bed: { ...bed, toe } })}
          />
          <NumberField
            label="Slope 1 :"
            value={bed.slope}
            min={2}
            max={200}
            step={1}
            onCommit={(slope) => set({ bed: { ...bed, slope } })}
          />
        </>
      )}
      {bed.kind === 'shoal' && (
        <>
          <Share label="Shoal at" value={bed.at} onCommit={(at) => set({ bed: { ...bed, at } })} />
          <Metres
            label="Radius"
            value={bed.radius}
            min={1}
            max={1000}
            onCommit={(radius) => set({ bed: { ...bed, radius } })}
          />
          <NumberField
            label="Height (share of depth)"
            value={bed.height}
            min={0.05}
            max={0.95}
            step={0.05}
            onCommit={(height) => set({ bed: { ...bed, height } })}
          />
        </>
      )}
      {bed.kind === 'harbour' && (
        <>
          <Share
            label="Breakwater at"
            value={bed.at}
            onCommit={(at) => set({ bed: { ...bed, at } })}
          />
          <Metres
            label="Entrance"
            value={bed.gap}
            min={1}
            max={1000}
            onCommit={(gap) => set({ bed: { ...bed, gap } })}
          />
        </>
      )}
    </>
  );
}

function StartFields({ start, depth, set }: { start: Start; depth: number; set: Set }) {
  const low = Math.max(0.01, 0.2 * depth);
  const kinds: Record<Start['kind'], Start> = {
    still: { kind: 'still' },
    dam: { kind: 'dam', at: 0.4, rise: 0.5 * depth, drop: 0.5 * depth },
    solitary: { kind: 'solitary', height: low },
    hump: { kind: 'hump', at: 0.3, across: 0.5, radius: 2 * depth, height: low },
    tilt: { kind: 'tilt', height: low },
  };
  return (
    <>
      <SelectField
        label="Starts as"
        value={start.kind}
        options={[
          { value: 'still', label: 'Still water' },
          { value: 'dam', label: 'Dam break' },
          { value: 'solitary', label: 'Solitary wave' },
          { value: 'hump', label: 'Hump of water' },
          { value: 'tilt', label: 'Slosh (first mode)' },
        ]}
        onChange={(k) => set({ start: kinds[k] })}
      />
      {start.kind === 'dam' && (
        <>
          <Share
            label="Dam at"
            value={start.at}
            onCommit={(at) => set({ start: { ...start, at } })}
          />
          <Metres
            label="Water behind, above still level"
            value={start.rise}
            min={0}
            max={20}
            step={0.1}
            onCommit={(rise) => set({ start: { ...start, rise } })}
          />
          <Metres
            label="Water ahead, below still level"
            value={start.drop}
            min={0}
            max={50}
            step={0.1}
            onCommit={(drop) => set({ start: { ...start, drop } })}
            hint="As much as the depth or more: the bed ahead is dry."
          />
        </>
      )}
      {'height' in start && (
        <Metres
          label="Height"
          value={start.height}
          min={0.01}
          max={20}
          step={0.05}
          onCommit={(height) => set({ start: { ...start, height } })}
        />
      )}
      {start.kind === 'hump' && (
        <>
          <Share
            label="Hump at"
            value={start.at}
            onCommit={(at) => set({ start: { ...start, at } })}
          />
          <Share
            label="Across"
            value={start.across}
            onCommit={(across) => set({ start: { ...start, across } })}
          />
          <Metres
            label="Radius"
            value={start.radius}
            min={0.5}
            max={500}
            step={0.5}
            onCommit={(radius) => set({ start: { ...start, radius } })}
          />
        </>
      )}
    </>
  );
}

function WavesFields({ waves, set }: { waves: Waves; set: Set }) {
  const kinds: Record<Waves['kind'], Waves> = {
    none: { kind: 'none' },
    maker: { kind: 'maker', height: 0.4, period: 6 },
    sea: { kind: 'sea' },
  };
  return (
    <>
      <SelectField
        label="Waves in"
        value={waves.kind}
        options={[
          { value: 'none', label: 'None (wall)' },
          { value: 'maker', label: 'Wavemaker' },
          { value: 'sea', label: 'From the sea outside' },
        ]}
        onChange={(k) => set({ waves: kinds[k] })}
        {...(waves.kind === 'none'
          ? {}
          : { hint: 'They come in at the near end, which lets waves out too.' })}
      />
      {waves.kind === 'maker' && (
        <>
          <Metres
            label="Wave height"
            value={waves.height}
            min={0}
            max={10}
            step={0.05}
            onCommit={(height) => set({ waves: { ...waves, height } })}
          />
          <NumberField
            label="Wave period"
            value={waves.period}
            min={0.5}
            max={600}
            step={0.5}
            unit="s"
            unitLabel="seconds"
            onCommit={(period) => set({ waves: { ...waves, period } })}
          />
        </>
      )}
    </>
  );
}

function Metres(p: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  hint?: string;
  onCommit: (v: number) => void;
}) {
  return <NumberField step={1} {...p} unit="m" unitLabel="metres" />;
}

/** A place along (or across) the basin, as a share of it. */
function Share(p: { label: string; value: number; onCommit: (v: number) => void }) {
  return (
    <NumberField
      label={p.label}
      value={100 * p.value}
      min={5}
      max={95}
      step={1}
      unit="%"
      unitLabel="percent of the basin"
      onCommit={(v) => p.onCommit(v / 100)}
    />
  );
}
