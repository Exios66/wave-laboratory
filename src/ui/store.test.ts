import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { presetExperiment } from '../schema/presets';
import { DEFAULT_AMBIENCE } from '../render/scenery/types';
import { readDisplay, readRideView, sanitizeAmbience, sanitizeRideView, useLab } from './store';

const lab = useLab.getState;

describe('lab store', () => {
  beforeEach(() => {
    lab().loadExperiment(presetExperiment('moderate-sea'));
    lab().simLoaded({}, { hs: 0, systems: [], warnings: [] });
  });

  it('reports whether an edit was accepted', () => {
    expect(lab().updateExperiment((d) => void (d.environment.windSpeed = 12))).toBe(true);
    expect(lab().updateExperiment((d) => void (d.environment.windSpeed = -5))).toBe(false);
    expect(lab().experiment.environment.windSpeed).toBe(12);
  });

  it('drops a selection and a followed camera when the vessel is removed', () => {
    const id = lab().experiment.vessels[0]!.id;
    lab().select({ kind: 'vessel', id });
    lab().setCamera('follow', id);
    lab().updateExperiment((d) => void d.vessels.splice(0, 1));
    expect(lab().selection).toBeNull();
    expect(lab().cameraTarget).toBeNull();
    expect(lab().camera).toBe('orbit');
  });

  it('opens the cross-section in Orbit or Follow and closes it for the other cameras', () => {
    const id = lab().experiment.vessels[0]!.id;
    lab().setCamera('top');
    lab().setSection({ on: true });
    expect(lab().camera).toBe('orbit');
    lab().setCamera('follow', id);
    expect(lab().section.on).toBe(true);
    lab().setSection({ field: 'speed' });
    lab().setCamera('bridge', id);
    expect(lab().section).toMatchObject({ on: false, field: 'speed' });
    // Closed, a change of settings leaves the camera alone.
    lab().setSection({ align: 'ship' });
    expect(lab().camera).toBe('bridge');
    lab().setCamera('orbit');
  });

  it('drops a selection that undo removes', () => {
    const before = lab().experiment.probes.length;
    lab().updateExperiment((d) => {
      d.probes.push({ id: 'probe-new', name: 'New gauge', kind: 'wave-gauge', x: 10, y: 0 });
    });
    lab().select({ kind: 'probe', id: 'probe-new' });
    lab().undo();
    expect(lab().experiment.probes).toHaveLength(before);
    expect(lab().selection).toBeNull();
  });

  it('keeps reporting a missing WebGL 2 renderer after the simulation loads', () => {
    lab().simUnsupported('WebGL 2 is not available');
    lab().updateExperiment((d) => void (d.environment.windSpeed = 9));
    expect(lab().status).toBe('unsupported');
    lab().simLoaded({}, { hs: 0, systems: [], warnings: [] });
    expect(lab().status).toBe('unsupported');
  });

  it('enlarges the 3D view by collapsing the chrome and restores it', () => {
    lab().resetLayout();
    expect(lab().layout.sceneCollapsed).toBe(false);
    lab().toggleExpandedView();
    expect(lab().layout.sceneCollapsed).toBe(true);
    expect(lab().layout.inspectorCollapsed).toBe(true);
    expect(lab().layout.dockCollapsed).toBe(true);
    lab().toggleExpandedView();
    expect(lab().layout.sceneCollapsed).toBe(false);
    lab().patchLayout({ inspectorCollapsed: true });
    lab().select({ kind: 'environment' });
    expect(lab().layout.inspectorCollapsed).toBe(false);
  });

  it('does not persist an inspector reveal when selecting on a phone-sized window', () => {
    lab().resetLayout();
    lab().patchLayout({ inspectorCollapsed: true });
    const g = globalThis as { window?: { innerWidth: number; innerHeight: number } };
    const prev = g.window;
    g.window = { innerWidth: 390, innerHeight: 844 };
    try {
      lab().select({ kind: 'environment' });
      expect(lab().mobilePanel).toBe('inspector');
      expect(lab().layout.inspectorCollapsed).toBe(true);
    } finally {
      if (prev) g.window = prev;
      else delete g.window;
    }
  });
});

describe('display preferences', () => {
  const saved = new Map<string, string>();
  beforeEach(() => {
    saved.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => void saved.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to automatic bloom with grain and vignette off', () => {
    expect(readDisplay()).toEqual({
      bloom: 'auto',
      grain: false,
      vignette: false,
      taa: 'auto',
      lensDroplets: true,
      frameCap: 'auto',
      cinematic: false,
      sunShafts: 'auto',
    });
  });

  it('persists changes and reads them back', () => {
    lab().setDisplay({ bloom: 'on', grain: true });
    expect(lab().display).toEqual({
      bloom: 'on',
      grain: true,
      vignette: false,
      taa: 'auto',
      lensDroplets: true,
      frameCap: 'auto',
      cinematic: false,
      sunShafts: 'auto',
    });
    expect(JSON.parse(saved.get('wave-lab:display')!)).toEqual(lab().display);
    expect(readDisplay()).toEqual(lab().display);
    lab().setDisplay({ bloom: 'auto', grain: false });
  });

  it('survives corrupt storage', () => {
    saved.set('wave-lab:display', '{not json');
    expect(readDisplay()).toEqual({
      bloom: 'auto',
      grain: false,
      vignette: false,
      taa: 'auto',
      lensDroplets: true,
      frameCap: 'auto',
      cinematic: false,
      sunShafts: 'auto',
    });
    saved.set('wave-lab:display', JSON.stringify({ bloom: 7, grain: true }));
    expect(readDisplay()).toEqual({
      bloom: 'auto',
      grain: true,
      vignette: false,
      taa: 'auto',
      lensDroplets: true,
      frameCap: 'auto',
      cinematic: false,
      sunShafts: 'auto',
    });
  });
});

describe('plane view camera preference', () => {
  const saved = new Map<string, string>();
  beforeEach(() => {
    saved.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => void saved.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('falls back to the chase seat for anything it does not know', () => {
    expect(sanitizeRideView('barrel-roll')).toBe('chase');
    expect(sanitizeRideView(undefined)).toBe('chase');
    expect(sanitizeRideView('cockpit')).toBe('cockpit');
    saved.set('wave-lab:rideView', 'loop-the-loop');
    expect(readRideView()).toBe('chase');
  });

  it('persists the chosen view', () => {
    useLab.getState().setRideView('wing');
    expect(useLab.getState().rideView).toBe('wing');
    expect(saved.get('wave-lab:rideView')).toBe('wing');
    expect(readRideView()).toBe('wing');
    useLab.getState().setRideView('chase');
  });
});

describe('ambience sanitising (traffic families)', () => {
  it('falls back to defaults for missing or mistyped traffic flags from old storage', () => {
    const old = { traffic: 'yes', structures: 1, hostiles: null, underwater: undefined };
    const s = sanitizeAmbience(old as never);
    expect(s.traffic).toBe(DEFAULT_AMBIENCE.traffic);
    expect(s.structures).toBe(DEFAULT_AMBIENCE.structures);
    expect(s.hostiles).toBe(DEFAULT_AMBIENCE.hostiles);
    expect(s.underwater).toBe(DEFAULT_AMBIENCE.underwater);
    expect(sanitizeAmbience({})).toEqual(DEFAULT_AMBIENCE);
  });

  it('reads a pre-buoys saved `structures: true` as navigation buoys on', () => {
    expect(sanitizeAmbience({ structures: true }).structures).toBe(true);
    expect(sanitizeAmbience({ structures: false }).structures).toBe(false);
  });

  it('keeps explicit booleans', () => {
    const s = sanitizeAmbience({ traffic: false, hostiles: true });
    expect(s.traffic).toBe(false);
    expect(s.hostiles).toBe(true);
  });
});
