import { describe, expect, it, vi } from 'vitest';
import { quatIdentity } from '../core/vec';
import { presetExperiment } from '../schema/presets';
import type { VesselDefinition, VesselTelemetry } from '../vessel/api';
import { Recorder } from './recorder';
import { Simulation, type SimVessel } from './Simulation';
import { islandsNear } from '../world/islandLayout';

function stubVessel(id: string): SimVessel & { steps: number } {
  const def = { type: 'box-barge', displayName: 'Stub' } as unknown as VesselDefinition;
  return {
    id,
    definition: def,
    steps: 0,
    step() {
      this.steps++;
    },
    command() {},
    telemetry(): VesselTelemetry {
      return {
        id,
        position: { x: 0, y: 0, z: 0 },
        attitude: quatIdentity(),
        velocity: { x: 0, y: 0, z: 0 },
        angularVelocity: { x: 0, y: 0, z: 0 },
        rollDeg: 0,
        pitchDeg: 0,
        headingDeg: 0,
        heave: 0,
        speedKn: 0,
        rudderDeg: 0,
        thrust: 0,
        bowAccel: 0,
        bridgeAccel: 0,
        submergence: 1,
        slamming: false,
        greenWater: false,
        capsized: false,
        grounded: false,
        windSpeed: 0,
        windFromDeg: 0,
        apparentWind: 0,
        apparentWindAngleDeg: 0,
        windForce: 0,
        sailSet: 0,
        braceDeg: 90,
        jibDeg: 0,
        sailAlphaDeg: 0,
        leewayDeg: 0,
        vmgKn: 0,
        health: 1,
        disabled: false,
        damageCause: null,
        flooding: {
          fill: [],
          volume: [],
          breachArea: [],
          totalVolume: 0,
          totalFraction: 0,
          gmIntact: 1,
          gmEffective: 1,
          freeSurfaceLoss: 0,
          pumping: false,
          foundered: false,
        },
        mooring: {
          deployed: false,
          kind: 'anchor',
          available: true,
          chainCapacity: 0,
          lineLength: 0,
          scope: 0,
          tension: 0,
          horizontalTension: 0,
          fairleadAngleDeg: 0,
          suspendedLength: 0,
          groundedLength: 0,
          touchdownDistance: 0,
          holdingLimit: 0,
          loadFraction: 0,
          anchor: { x: 0, y: 0, z: 0 },
          fairlead: { x: 0, y: 0, z: 0 },
          distance: 0,
          dragging: false,
          regime: 'slack',
          profile: [],
        },
      };
    },
  };
}

describe('Simulation', () => {
  const exp = presetExperiment('moderate-sea');

  it('sends each second-order spectrum with one frame only, and none when it is off', () => {
    const make = (secondOrder: boolean) =>
      new Simulation(
        { ...exp, environment: { ...exp.environment, secondOrder } },
        { createVessel: (v) => stubVessel(v.id) },
      );
    const off = make(false);
    expect(off.frame().bound).toBeUndefined();
    expect(off.diagnostics().secondOrder).toBeUndefined();
    const sim = make(true);
    expect(sim.diagnostics().secondOrder!.share).toBeGreaterThan(0.5);
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      times.push(...(sim.frame().bound ?? []).map((b) => Math.round(b.t * 1000)));
      sim.step(2);
    }
    expect(new Set(times).size).toBe(times.length);
    expect(times.slice(0, 4)).toEqual([0, 50, 100, 150]);
  });

  it('advances in fixed steps and records at a fixed rate', () => {
    const vessels: ReturnType<typeof stubVessel>[] = [];
    const sim = new Simulation(exp, {
      createVessel: (c) => {
        const v = stubVessel(c.id);
        vessels.push(v);
        return v;
      },
    });
    sim.frame(); // flush the t = 0 sample
    const steps = sim.advance(0.5);
    expect(steps).toBe(60);
    expect(vessels[0]!.steps).toBe(60);
    expect(sim.time).toBeCloseTo(0.5, 12);
    const f = sim.frame();
    expect(f.t).toBeCloseTo(0.5, 12);
    expect(f.samples?.rate).toBe(10);
    expect(f.samples?.t0).toBeCloseTo(0.1, 12);
    expect(f.samples?.channels['gauge-1:eta']).toHaveLength(5);
    expect(f.probes[0]!.eta).toBeCloseTo(f.samples!.channels['gauge-1:eta']!.at(-1)!, 9);
    expect(sim.frame().samples).toBeNull();
  });

  it('reports the sea surface under the camera probe, matching the ocean field', () => {
    const sim = new Simulation(exp, { createVessel: (c) => stubVessel(c.id) });
    expect(sim.frame().cameraSurface).toBeUndefined();
    sim.advance(1.5);
    const probe = { x: 37.5, y: -12.25 };
    const f = sim.frame(probe);
    const s = sim.field.surface(probe.x, probe.y, sim.time);
    expect(f.cameraSurface).toEqual({ eta: s.eta, etaT: s.etaT });
    expect(Math.abs(f.cameraSurface!.eta)).toBeGreaterThan(0);
    expect(sim.frame({ x: Number.NaN, y: 0 }).cameraSurface).toBeUndefined();
  });

  it('reports crests round the probe’s crest focus only when asked', () => {
    const sim = new Simulation(exp, { createVessel: (c) => stubVessel(c.id) });
    sim.advance(2);
    expect(sim.frame({ x: 0, y: 0 }).crests).toBeUndefined();
    const f = sim.frame({ x: 0, y: 0, crests: { x: 50, y: 20 } });
    expect(f.crests!.length).toBeGreaterThan(0);
    for (const c of f.crests!) {
      expect(c.eta).toBeCloseTo(sim.field.surface(c.x, c.y, sim.time).eta, 9);
      expect(Math.hypot(c.x - 50, c.y - 20)).toBeLessThanOrEqual(200);
    }
    // Held within a time slot.
    expect(sim.frame({ x: 0, y: 0, crests: { x: 50, y: 20 } }).crests).toBe(f.crests);
  });

  it('samples the cross-section the probe asks for, and only then', () => {
    const sim = new Simulation(exp, { createVessel: (c) => stubVessel(c.id) });
    const section = { x: 5, y: -3, dirX: 0.6, dirY: 0.8, length: 200, depth: 30 };
    expect(sim.frame({ x: 0, y: 0 }).section).toBeUndefined();
    const slice = sim.frame({ x: 0, y: 0, section }).section!;
    expect(slice.t).toBe(sim.time);
    expect(slice.eta[(slice.columns - 1) / 2]).toBeCloseTo(
      sim.field.surface(5, -3, sim.time).eta,
      5,
    );
    expect(sim.frame({ x: 0, y: 0, section: { ...section, dirX: 0, dirY: 0 } }).section).toBe(
      undefined,
    );
  });

  it('reports diagnostics with the represented Hs', () => {
    const sim = new Simulation(exp, { createVessel: (c) => stubVessel(c.id) });
    const d = sim.diagnostics();
    expect(d.hs).toBeGreaterThan(2.3);
    expect(d.hs).toBeLessThan(2.6);
    expect(d.systems[0]!.wavelength).toBeGreaterThan(100);
  });
});

describe('Recorder', () => {
  it('back-fills channels that appear mid-block', () => {
    const r = new Recorder(10);
    r.record({ a: 1 });
    r.record({ a: 2, b: 5 });
    const b = r.flush()!;
    expect(b.channels.a).toEqual([1, 2]);
    expect(b.channels.b![0]).toBeNaN();
    expect(b.channels.b![1]).toBe(5);
  });
});

describe('collision damage contact propagation', () => {
  it.each([true, false])(
    'passes the shared world contact only when damage is enabled (%s)',
    (damage) => {
      const exp = presetExperiment();
      exp.damage = damage;
      exp.waves = [];
      exp.probes = [];
      exp.environment.windSpeed = 0;
      exp.vessels = ['a', 'b'].map((id) => ({ ...exp.vessels[0]!, id }));
      const bodies = ['a', 'b'].map((id, i) => ({
        ...stubVessel(id),
        hullFootprint: () => ({
          x: 100,
          y: -50 + 39 * i,
          fx: 0,
          fy: 1,
          halfLength: 20,
          halfBeam: 4,
          mass: 1e6,
          vx: 0,
          vy: i === 0 ? 3 : -3,
        }),
        applyCollision: vi.fn(),
        applyDamage: vi.fn(),
      }));
      const sim = new Simulation(exp, { createVessel: (c) => bodies.find((v) => v.id === c.id)! });
      sim.stepOnce();
      const events = sim.flushCollisions();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ a: 'a', b: 'b', x: 100, y: -30.5 });
      for (const body of bodies) {
        expect(body.applyCollision).toHaveBeenCalledTimes(1);
        if (damage) {
          expect(body.applyDamage).toHaveBeenCalledExactlyOnceWith(
            expect.any(Number),
            'collision',
            expect.objectContaining({ x: 100, y: -30.5 }),
          );
          expect(body.applyDamage.mock.calls[0]![0]).toBeGreaterThan(0);
        } else {
          expect(body.applyDamage).not.toHaveBeenCalled();
        }
      }
      if (damage)
        expect(bodies[0]!.applyDamage.mock.calls[0]![2]).toBe(
          bodies[1]!.applyDamage.mock.calls[0]![2],
        );
    },
  );
});

describe('Simulation on a coast', () => {
  const stub = { createVessel: (c: { id: string }) => stubVessel(c.id) };
  function withCoast(
    kind: 'none' | 'homeReef' | 'islands',
    probes: { id: string; x: number; y: number }[] = [],
  ) {
    const e = structuredClone(presetExperiment('moderate-sea'));
    e.environment.coast = { kind, version: 1 };
    e.probes = probes.map((p) => ({ ...p, name: p.id }) as (typeof e.probes)[number]);
    return new Simulation(e, stub);
  }

  it('builds no coast for the open sea', () => {
    expect(withCoast('none').field.coast).toBeNull();
  });

  it('feels the home reef from the first step', () => {
    const reef = withCoast('homeReef');
    const open = withCoast('none');
    expect(reef.field.coastBands).not.toBeNull();
    expect(reef.field.surface(0, 0, 0).eta).not.toBe(open.field.surface(0, 0, 0).eta);
    expect(reef.field.seabedDepth(0, 0)).toBeGreaterThanOrEqual(21);
    // Sheltered, not merely different: the rim (4 m deep) breaks part of this 2.5 m sea.
    let lagoon = 0;
    let outside = 0;
    for (let t = 0; t < 300; t += 3) {
      lagoon += reef.field.surface(0, 0, t).eta ** 2;
      outside += open.field.surface(0, 0, t).eta ** 2;
    }
    expect(lagoon).toBeLessThan(0.9 * outside);
  }, 60_000);

  it('shelters a gauge far from the start in an island’s lee', () => {
    const far = islandsNear(0, 0, 9000).find((i) => Math.hypot(i.x, i.y) > 5000 && i.radius > 40)!;
    const e = presetExperiment('moderate-sea');
    const sea = e.waves.find((w) => w.enabled)!;
    // Downwave: the sea comes from `directionDeg`, so it travels toward the opposite bearing.
    const to = ((('directionDeg' in sea ? sea.directionDeg : 270) + 180) * Math.PI) / 180;
    const r = far.radius * 1.5;
    const probe = { id: 'lee', x: far.x + r * Math.sin(to), y: far.y + r * Math.cos(to) };
    const islands = withCoast('islands', [probe]);
    const open = withCoast('none', [probe]);
    islands.step(10);
    open.step(10);
    expect(islands.probeReadings()[0]!.eta).not.toBe(open.probeReadings()[0]!.eta);
    // And sheltered: over five minutes the gauge in the lee reads well under half the open sea.
    let lee = 0;
    let outside = 0;
    for (let t = 0; t < 300; t += 3) {
      lee += islands.probeReadings(t)[0]!.eta ** 2;
      outside += open.probeReadings(t)[0]!.eta ** 2;
    }
    expect(lee).toBeLessThan(0.25 * outside);
  }, 60_000);
});

describe('the coast window for the view', () => {
  const stub = { createVessel: (c: { id: string }) => stubVessel(c.id) };
  function sim(kind: 'none' | 'homeReef') {
    const e = structuredClone(presetExperiment('moderate-sea'));
    e.environment.coast = { kind, version: 1 };
    return new Simulation(e, stub);
  }

  it('sends an open sea no window, once', () => {
    const s = sim('none');
    expect(s.coastUpdate({ x: 0, y: 0 }, Infinity)).toBeNull();
    expect(s.coastUpdate({ x: 500, y: 0 }, Infinity)).toBeUndefined();
  });

  it('sends the home reef’s cells round the camera', () => {
    const s = sim('homeReef');
    const win = s.coastUpdate({ x: 0, y: 0 }, Infinity)!;
    expect(win.originX).toBe(-1024);
    expect(win.originY).toBe(-1024);
    expect(win.cells).toBe(256);
    const tile = s.field.coast!.tile(-1, 0);
    // World cell (−32 + 3, 0 + 7) relative to the window's origin cell (−128, −128).
    for (let c = 0; c < 4; c++) {
      expect(win.factors[((128 + 7) * 256 + (128 - 32 + 3)) * 4 + c]).toBe(
        tile.factors[(7 * 32 + 3) * 4 + c],
      );
    }
  });

  it('sends a new window when the camera crosses into another tile', () => {
    const s = sim('homeReef');
    s.coastUpdate({ x: 0, y: 0 }, Infinity);
    expect(s.coastUpdate({ x: 100, y: 0 })).toBeUndefined();
    let win: ReturnType<typeof s.coastUpdate>;
    for (let i = 0; i < 200 && win === undefined; i++) win = s.coastUpdate({ x: 300, y: 0 });
    expect(win?.originX).toBe(-768);
    expect(s.coastUpdate({ x: 300, y: 0 })).toBeUndefined();
  });

  it('says when the time budget left a window unfinished, so a paused view still gets it', () => {
    const s = sim('homeReef');
    s.coastUpdate({ x: 0, y: 0 }, Infinity);
    expect(s.coastPending).toBe(false);
    expect(s.coastUpdate({ x: 1300, y: 0 }, 0)).toBeUndefined();
    expect(s.coastPending).toBe(true);
    expect(s.coastUpdate({ x: 1300, y: 0 }, Infinity)).toBeTruthy();
    expect(s.coastPending).toBe(false);
  });
});

describe('crest spray on a transient sea', () => {
  it('finds the crest of a lone rogue wave', () => {
    const e = structuredClone(presetExperiment('moderate-sea'));
    e.waves = [
      {
        id: 'g',
        name: 'Rogue',
        kind: 'focused',
        enabled: true,
        directionDeg: 270,
        crestHeight: 9,
        tp: 12,
        focusX: 0,
        focusY: 0,
        focusTime: 0,
        seed: 1,
      },
    ];
    const s = new Simulation(e, { createVessel: (c) => stubVessel(c.id) });
    const spots = s.frame({ x: 0, y: 0, crests: { x: 0, y: 0 } }).crests!;
    expect(spots.length).toBeGreaterThan(0);
    expect(Math.max(...spots.map((p) => p.eta))).toBeGreaterThan(4);
  });

  it('finds none on a flat sea', () => {
    const e = structuredClone(presetExperiment('moderate-sea'));
    e.waves = [];
    const s = new Simulation(e, { createVessel: (c) => stubVessel(c.id) });
    expect(s.frame({ x: 0, y: 0, crests: { x: 0, y: 0 } }).crests).toEqual([]);
  });
});
