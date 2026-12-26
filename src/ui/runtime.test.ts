import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { presetExperiment } from '../schema/presets';
import type { Experiment } from '../schema/experiment';
import { useLab } from './store';
import { experimentFromLocation } from './fileOps';
import { LabRuntime } from './runtime';
import type { FromWorker, SimFrame, ToWorker } from '../sim/types';
import { telemetry, TelemetryHistory } from './telemetry';
import type { LabRendererApi } from '../render/api';

const lab = useLab.getState;

let now = 1000;

/** Records everything the runtime's SimClient sends; tests drive worker replies by hand. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((ev: { data: FromWorker }) => void) | null = null;
  onerror: ((ev: { message: string; preventDefault(): void }) => void) | null = null;
  sent: ToWorker[] = [];
  terminated = false;

  constructor(url: URL | string, _opts?: { type?: string }) {
    void url;
    FakeWorker.instances.push(this);
  }

  postMessage(msg: ToWorker): void {
    this.sent.push(msg);
  }

  dispatch(msg: FromWorker): void {
    this.onmessage?.({ data: msg });
  }

  terminate(): void {
    this.terminated = true;
  }
}

const LOADED: FromWorker = {
  type: 'loaded',
  ocean: {} as never,
  vessels: [],
  diagnostics: { hs: 1, systems: [], warnings: [] },
  coast: null,
} as unknown as FromWorker;

function frame(
  t: number,
  overrides: Partial<SimFrame> = {},
): Extract<FromWorker, { type: 'frame' }> {
  return {
    type: 'frame',
    frame: {
      t,
      vessels: [],
      probes: [],
      stepMs: 1,
      lagging: false,
      samples: null,
      weather: { windSpeed: 5, windFromDeg: 270, squall: 0, rainMmH: 0 },
      collisions: [],
      ...overrides,
    },
  };
}

let runtime: LabRuntime | null = null;
let worker: FakeWorker;

beforeEach(() => {
  now = 1000;
  FakeWorker.instances = [];
  const storage = new Map<string, string>();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const win = {
    matchMedia: () => ({ matches: false }),
    screen: { width: 1920, height: 1080 },
    devicePixelRatio: 1,
    innerWidth: 1440,
    innerHeight: 900,
    location: { hash: '', pathname: '/', search: '' },
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
  });
  lab().loadExperiment(presetExperiment('moderate-sea'));
  runtime = new LabRuntime();
  worker = FakeWorker.instances.at(-1)!;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Complete the load handshake the runtime waits for. */
function loadReply(t = 4): void {
  worker.dispatch(LOADED);
  worker.dispatch(frame(t));
}

function loadedCount(): number {
  return worker.sent.filter((m) => m.type === 'load').length;
}

describe('LabRuntime', () => {
  it('sends the initial load and opens the store only after the loaded + frame handshake', () => {
    expect(loadedCount()).toBe(1);
    expect(lab().status).toBe('loading');
    worker.dispatch(LOADED);
    expect(lab().status).toBe('ready');
  });

  it('reloads on a revision bump: worker reload, telemetry clear, simulated clock rewind', () => {
    loadReply();
    // Build some telemetry, then make an experiment edit (revision bump).
    now = 1090;
    worker.dispatch(frame(5, { samples: { rate: 10, t0: 0, channels: { 'v1:eta': [1, 2] } } }));
    expect(lab().frame!.t).toBe(5);
    expect(telemetry.time.length).toBe(2);
    expect(lab().updateExperiment((d) => void (d.environment.windSpeed = 11))).toBe(true);
    const loads = worker.sent.filter((m) => m.type === 'load') as {
      type: 'load';
      experiment: Experiment;
      visualQuality?: string;
    }[];
    expect(loads).toHaveLength(2);
    expect(loads[1]!.experiment.environment.windSpeed).toBe(11);
    expect(loads[1]!.visualQuality).toBe('high');
    expect(lab().status).toBe('loading');
    expect(telemetry.time.length).toBe(0); // the old experiment's history is gone
    // The reload's reply rewinds the simulated clock: no stale t = 5 metrics survive.
    now = 2200;
    worker.dispatch(LOADED);
    expect(lab().status).toBe('ready');
    worker.dispatch(frame(0));
    expect(lab().frame!.t).toBe(0);
    runtime!.dispose();
    expect(worker.terminated).toBe(true);
  });

  it('pushes live weather edits to the worker without reloading', () => {
    loadReply();
    const before = loadedCount();
    expect(
      lab().updateExperiment((d) => void (d.environment.windSpeed = 13), { reload: false }),
    ).toBe(true);
    expect(loadedCount()).toBe(before); // no reload
    expect(lab().status).toBe('ready');
    expect(worker.sent.at(-1)).toMatchObject({ type: 'weather' });
  });

  it('coalesces worker frames into the store on the ~80 ms rhythm while telemetry keeps every sample', () => {
    loadReply();
    const a = frame(1, { samples: { rate: 10, t0: 1, channels: { 'v1:eta': [1, 1] } } }).frame;
    const b = frame(2, { samples: { rate: 10, t0: 2, channels: { 'v1:eta': [2, 2] } } }).frame;
    const c = frame(3, { samples: { rate: 10, t0: 3, channels: { 'v1:eta': [3, 3, 3] } } }).frame;
    now = 1200; // 200 ms after the handshake frame: this one lands
    worker.dispatch({ type: 'frame', frame: a });
    expect(lab().frame).toBe(a);
    now = 1250; // 50 ms after the previous store update: coalesced away
    worker.dispatch({ type: 'frame', frame: b });
    expect(lab().frame).toBe(a);
    now = 1290; // 90 ms after the previous store update: lands
    worker.dispatch({ type: 'frame', frame: c });
    expect(lab().frame).toBe(c);
    // Telemetry is fed from every worker frame, coalesced or not.
    expect(telemetry.time.length).toBe(2 + 2 + 3);
    const eta = telemetry.channel('v1:eta')!;
    expect(eta.get(0)).toBe(1);
    expect(eta.get(2)).toBe(2);
    expect(eta.last()).toBe(3);
    // Paused, nothing is coalesced: the store tracks the simulation exactly.
    lab().setPlaying(false);
    const d = frame(4).frame;
    now = 1420;
    worker.dispatch({ type: 'frame', frame: d });
    expect(lab().frame).toBe(d);
  });

  it('caps undo history at 100 structured-cloned experiments', () => {
    loadReply();
    // Snapshots are independent copies, not aliases of the live experiment.
    const base = lab().experiment.environment.windSpeed;
    lab().updateExperiment((d) => void (d.environment.windSpeed = (base + 1) % 40));
    const top = lab().past.at(-1)!;
    expect(top.environment.windSpeed).toBe(base);
    expect(top).not.toBe(lab().experiment);
    // 105 more edits: the earliest snapshots fall off the front.
    for (let k = 2; k <= 106; k++) {
      expect(lab().updateExperiment((d) => void (d.environment.windSpeed = (base + k) % 40))).toBe(
        true,
      );
    }
    expect(lab().past).toHaveLength(100);
    // The six pre-eviction snapshots are gone; the oldest retained is the 7th edit's parent.
    expect(lab().past[0]!.environment.windSpeed).toBe((base + 6) % 40);
    lab().undo();
    expect(lab().experiment.environment.windSpeed).toBe((base + 105) % 40);
    expect(lab().future).toHaveLength(1);
    expect(lab().past).toHaveLength(99);
  });

  it('surfaces share-link and experiment parse errors as notices instead of throwing', () => {
    loadReply();
    const revision = lab().revision;
    expect(() => lab().loadExperiment({ garbage: true } as unknown as Experiment)).not.toThrow();
    const notice = lab().notices.at(-1)!;
    expect(notice.tone).toBe('error');
    expect(notice.message.startsWith('Could not load experiment')).toBe(true);
    // The broken document was never applied: no revision bump, no reload.
    expect(lab().revision).toBe(revision);
    expect(loadedCount()).toBe(1);
    // A corrupted share-link hash parses to a failed result rather than an exception.
    const w = globalThis.window as { location: { hash: string } };
    w.location.hash = '#exp=@@@not-base64@@@';
    const parsed = experimentFromLocation();
    expect(parsed?.ok).toBe(false);
    if (!parsed || parsed.ok) throw new Error('expected a failed parse');
    expect(parsed.errors.length).toBeGreaterThan(0);
    // No share payload at all → nothing to load (App treats that as "not a share link").
    w.location.hash = '#something-else';
    expect(experimentFromLocation()).toBeNull();
  });

  it('restart() reloads with the experiment as it is right now', () => {
    loadReply();
    const before = loadedCount();
    runtime!.restart();
    const loads = worker.sent.filter((m) => m.type === 'load');
    expect(loads).toHaveLength(before + 1);
    expect(telemetry.time.length).toBe(0);
    // restart() does not touch the store status: the reload reply decides when it's ready again.
    expect(lab().status).toBe('ready');
    now = 3000;
    worker.dispatch(LOADED);
    worker.dispatch(frame(0));
    expect(lab().frame!.t).toBe(0);
  });
});

describe('LabRuntime.attach with an async renderer', () => {
  /** A renderer whose every method is a recorded no-op. */
  function fakeRenderer(): LabRendererApi & Record<string, ReturnType<typeof vi.fn>> {
    const calls = new Map<PropertyKey, ReturnType<typeof vi.fn>>();
    return new Proxy({} as LabRendererApi & Record<string, ReturnType<typeof vi.fn>>, {
      get(_, key) {
        if (key === 'then') return undefined; // not a thenable
        if (!calls.has(key)) calls.set(key, vi.fn());
        return calls.get(key);
      },
    });
  }

  function fakeCanvas(): HTMLCanvasElement {
    const rect = { width: 800, height: 600 };
    return { parentElement: { getBoundingClientRect: () => rect } } as unknown as HTMLCanvasElement;
  }

  const handlers: Record<string, () => void> = {};

  beforeEach(() => {
    for (const k of Object.keys(handlers)) delete handlers[k];
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: (t: string, f: () => void) => void (handlers[t] = f),
      removeEventListener: (t: string) => void delete handlers[t],
    });
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 1),
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
      },
    );
  });

  it('attaches an async renderer once it resolves', async () => {
    const fake = fakeRenderer();
    await runtime!.attach(fakeCanvas(), () => Promise.resolve(fake));
    expect(fake.setQuality).toHaveBeenCalledTimes(1);
    expect(runtime!.rendererApi).toBe(fake);
  });

  it('tells a superseded factory not to build a second renderer on the canvas', async () => {
    const canvas = fakeCanvas();
    const fake = fakeRenderer();
    const build = vi.fn(() => fake);
    const factory = async (_: HTMLCanvasElement, current: () => boolean) => {
      await Promise.resolve();
      return current() ? build() : null;
    };
    const first = runtime!.attach(canvas, factory);
    const second = runtime!.attach(canvas, factory);
    await Promise.all([first, second]);
    expect(build).toHaveBeenCalledTimes(1);
    expect(runtime!.rendererApi).toBe(fake);
  });

  it('asks a paused simulation for a new slice only when the cross-section moved', async () => {
    const fake = fakeRenderer();
    const slice = { x: 0, y: 0, dirX: 1, dirY: 0, length: 100, depth: 20 };
    const probe = (section: typeof slice) => ({ x: 0, y: 0, section });
    vi.mocked(fake.cameraProbePoint).mockReturnValue(probe(slice));
    await runtime!.attach(fakeCanvas(), () => fake);
    const r = runtime as unknown as {
      client: { probe: ReturnType<typeof vi.fn> };
      probeWhilePaused(p: unknown): void;
    };
    r.client.probe = vi.fn(() => true);
    r.probeWhilePaused(probe(slice));
    r.probeWhilePaused(probe({ ...slice }));
    expect(r.client.probe).toHaveBeenCalledTimes(1);
    r.probeWhilePaused(probe({ ...slice, length: 125 }));
    r.probeWhilePaused(probe({ ...slice, length: 125, dirX: 0, dirY: 1 }));
    expect(r.client.probe).toHaveBeenCalledTimes(3);
  });

  it('hands the coast window to the renderer, also to one that attaches later', async () => {
    const window = {
      originX: -1024,
      originY: -1024,
      cells: 2,
      factors: new Float32Array(16),
      aux: new Float32Array(8),
    };
    loadReply();
    worker.dispatch({ type: 'coast', window });
    const fake = fakeRenderer();
    await runtime!.attach(fakeCanvas(), () => fake);
    expect(fake.setCoast).toHaveBeenLastCalledWith(window);
    worker.dispatch({ type: 'coast', window: null });
    expect(fake.setCoast).toHaveBeenLastCalledWith(null);
  });

  it('drops the last experiment’s coast window on a reload that brings its own', async () => {
    const window = {
      originX: -1024,
      originY: -1024,
      cells: 2,
      factors: new Float32Array(16),
      aux: new Float32Array(8),
    };
    loadReply();
    worker.dispatch({ type: 'coast', window });
    const fake = fakeRenderer();
    await runtime!.attach(fakeCanvas(), () => fake);
    expect(fake.setCoast).toHaveBeenLastCalledWith(window);
    // An open-sea experiment loads: its sea never draws with the old coast's field.
    const order: string[] = [];
    vi.mocked(fake.setOcean).mockImplementation(() => void order.push('ocean'));
    vi.mocked(fake.setCoast).mockImplementation(
      (w) => void order.push(w ? 'old coast' : 'no coast'),
    );
    worker.dispatch({ ...LOADED, coast: null } as FromWorker);
    expect(order.slice(0, 2)).toEqual(['ocean', 'no coast']);
  });

  it('asks again for the coast at a still camera after a reload while paused', async () => {
    loadReply();
    const probe = { x: 3000, y: 0, coast: { x: 3000, y: 0 } };
    const fake = fakeRenderer();
    vi.mocked(fake.cameraProbePoint).mockReturnValue(probe);
    await runtime!.attach(fakeCanvas(), () => fake);
    lab().setPlaying(false);
    const tick = () => {
      now += 50;
      vi.mocked(requestAnimationFrame).mock.lastCall![0](now);
    };
    const asked = () => worker.sent.filter((m) => m.type === 'advance' && m.cameraProbe).length;
    tick();
    worker.dispatch(frame(0));
    tick();
    expect(asked()).toBe(1);
    // The new load sends the window round the start again; the camera has not moved.
    runtime!.restart();
    loadReply();
    tick();
    expect(asked()).toBe(2);
  });

  it('keeps a second version of the scene on the same clock, camera and scene', async () => {
    const view = (yaw: number) => ({ yaw, polar: 1, radius: 90, userMoved: true, explore: null });
    const renderer = () => {
      let state = view(0);
      const r = fakeRenderer();
      vi.mocked(r.viewState).mockImplementation(() => state);
      vi.mocked(r.setViewState).mockImplementation((v) => void (state = v as typeof state));
      vi.mocked(r.cameraProbePoint).mockReturnValue(null);
      return { r, turn: (yaw: number) => void (state = view(yaw)), yaw: () => state.yaw };
    };
    const loops: ((t: number) => void)[] = [];
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((f: (t: number) => void) => loops.push(f)),
    );
    const tick = (ms = 100) => {
      now += ms;
      for (const f of loops.splice(0)) f(now);
    };
    loadReply(0);
    lab().setPlaying(true);
    const [left, right] = [renderer(), renderer()];
    await runtime!.attach(fakeCanvas(), () => left.r);
    const output = {
      telemetry: new TelemetryHistory(),
      loaded: vi.fn(),
      oceanHs: vi.fn(),
      frame: vi.fn(),
      error: vi.fn(),
      unsupported: vi.fn(),
      renderScale: vi.fn(),
      ready: () => true,
      lastFrame: () => null,
    };
    const second = new LabRuntime({
      lead: runtime!,
      variant: (e) => ({ ...e, title: 'other' }),
      order: (cmd) => ({ ...cmd, speedKn: 3 }),
      output,
    });
    const other = FakeWorker.instances.at(-1)!;
    await second.attach(fakeCanvas(), () => right.r);
    // Both start again; the second runs its own version.
    expect(worker.sent.at(-1)!.type).toBe('load');
    expect(other.sent).toMatchObject([{ type: 'load', experiment: { title: 'other' } }]);
    loadReply(0);
    const advances = (w: FakeWorker) =>
      w.sent.flatMap((m) => (m.type === 'advance' && m.dt > 0 ? [m.dt] : []));
    const before = advances(worker).length;
    tick();
    expect(advances(worker)).toHaveLength(before); // waits for the other side to load
    other.dispatch(LOADED);
    other.dispatch(frame(0));
    tick();
    expect(advances(worker)).toHaveLength(before + 1);
    // The second goes exactly to where the first is, not by its own clock.
    worker.dispatch(frame(0.2));
    tick();
    expect(advances(other)).toEqual([0.2]);
    // A slow second side holds the first back.
    worker.dispatch(frame(0.6));
    const held = advances(worker).length;
    tick();
    tick();
    expect(advances(worker)).toHaveLength(held);
    // Turning either camera turns the other.
    left.turn(1);
    tick();
    expect(right.yaw()).toBe(1);
    right.turn(2);
    tick();
    expect(left.yaw()).toBe(2);
    // Orders go to both, as each takes them; the second's frames stay out of the lab's store.
    runtime!.command('v1', { speedKn: 9 });
    expect(worker.sent.at(-1)).toMatchObject({ type: 'command', command: { speedKn: 9 } });
    expect(other.sent.at(-1)).toMatchObject({ type: 'command', command: { speedKn: 3 } });
    other.dispatch({ type: 'error', message: 'broken' } as FromWorker);
    expect(output.error).toHaveBeenCalledWith('broken');
    expect(lab().status).toBe('ready');
    // Neither a broken nor a closed second side holds the first back.
    tick();
    expect(advances(worker).length).toBeGreaterThan(held);
    second.dispose();
    expect(other.terminated).toBe(true);
    const count = other.sent.length;
    runtime!.restart();
    expect(other.sent).toHaveLength(count);
  });

  it('disposes a renderer that resolves after detach', async () => {
    const fake = fakeRenderer();
    let resolve!: (r: LabRendererApi) => void;
    const pending = new Promise<LabRendererApi>((r) => (resolve = r));
    const attached = runtime!.attach(fakeCanvas(), () => pending);
    runtime!.detach();
    resolve(fake);
    await attached;
    expect(fake.dispose).toHaveBeenCalledTimes(1);
    expect(fake.setQuality).not.toHaveBeenCalled();
    expect(runtime!.rendererApi).toBeNull();
  });

  it('keeps a time of day chosen while the renderer was loading', async () => {
    const fake = fakeRenderer();
    let resolve!: (r: LabRendererApi) => void;
    const pending = new Promise<LabRendererApi>((r) => (resolve = r));
    const attached = runtime!.attach(fakeCanvas(), () => pending);
    const hours = (lab().timeOfDay + 5.5) % 24;
    lab().setTimeOfDay(hours);
    resolve(fake);
    await attached;
    expect(fake.setTimeOfDay).toHaveBeenLastCalledWith(hours);
  });

  it('resumes after a hidden tab without advancing the simulation by the whole gap', async () => {
    let loop: ((t: number) => void) | null = null;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: (t: number) => void) => {
        loop = cb;
        return 1;
      }),
    );
    loadReply();
    lab().setPlaying(true);
    await runtime!.attach(fakeCanvas(), () => fakeRenderer());
    expect(handlers.visibilitychange).toBeTypeOf('function');
    const advances = () => worker.sent.filter((m) => m.type === 'advance');
    // A minute in the background: rAF stopped, then the tab comes back.
    now = 61_000;
    handlers.visibilitychange!();
    loop!(61_016);
    const sent = advances().at(-1);
    expect(sent).toBeDefined();
    expect((sent as { dt: number }).dt).toBeLessThan(0.05 * lab().timeScale + 1e-9);
    runtime!.detach();
    expect(handlers.visibilitychange).toBeUndefined();
  });

  it('tells the worker the tier the renderer can actually draw', async () => {
    const fake = fakeRenderer();
    Object.defineProperty(fake, 'maxQuality', { value: 'low' });
    const wrapped = new Proxy(fake, {
      get: (t, k) => (k === 'maxQuality' ? 'low' : (t as never)[k]),
    });
    lab().setPerformance('ultra');
    await runtime!.attach(fakeCanvas(), () => wrapped as LabRendererApi);
    const quality = worker.sent.filter((m) => m.type === 'visual').at(-1);
    expect(quality).toMatchObject({ quality: 'low' });
  });

  it('counts governor step-downs from the capped tier, not the requested one', async () => {
    const fake = fakeRenderer();
    const wrapped = new Proxy(fake, {
      get: (t, k) => (k === 'maxQuality' ? 'low' : (t as never)[k]),
    });
    lab().setPerformance('ultra');
    await runtime!.attach(fakeCanvas(), () => wrapped as LabRendererApi);
    // Ultra asked, low drawn: there is no lower tier to step down to.
    const governor = (runtime as unknown as { governor: { maxTierSteps: number } }).governor;
    expect(governor.maxTierSteps).toBe(0);
  });

  it('follows a Save-Data change while attached, and stops listening on detach', async () => {
    const listeners = new Map<string, () => void>();
    const connection = {
      saveData: false,
      addEventListener: (t: string, f: () => void) => void listeners.set(t, f),
      removeEventListener: (t: string) => void listeners.delete(t),
    };
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, connection });
    await runtime!.attach(fakeCanvas(), () => fakeRenderer());
    expect(runtime!.governorState().capFps).toBe(0);
    connection.saveData = true;
    listeners.get('change')!();
    expect(runtime!.governorState().capFps).toBe(30);
    runtime!.detach();
    expect(listeners.size).toBe(0);
  });

  it('drops the last battery reading on detach', async () => {
    const battery = {
      level: 0.1,
      charging: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    vi.stubGlobal('navigator', {
      hardwareConcurrency: 8,
      getBattery: () => Promise.resolve(battery),
    });
    await runtime!.attach(fakeCanvas(), () => fakeRenderer());
    await Promise.resolve();
    expect(runtime!.governorState().capFps).toBe(30);
    runtime!.detach();
    // The next attach has no battery signal at all: the old low-battery cap must not stick.
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    await runtime!.attach(fakeCanvas(), () => fakeRenderer());
    expect(runtime!.governorState().capFps).toBe(0);
  });

  it('runs on when the 3D view of a comparison cannot start, also after a reload', async () => {
    const loops: ((t: number) => void)[] = [];
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((f: (t: number) => void) => loops.push(f)),
    );
    const tick = () => {
      now += 100;
      for (const f of loops.splice(0)) f(now);
    };
    const advances = () => worker.sent.filter((m) => m.type === 'advance' && m.dt > 0).length;
    const fake = fakeRenderer();
    vi.mocked(fake.cameraProbePoint).mockReturnValue(null);
    lab().setPlaying(true);
    await runtime!.attach(fakeCanvas(), () => fake);
    const unsupported = vi.fn();
    const second = new LabRuntime({
      lead: runtime!,
      variant: (e) => e,
      order: (cmd) => cmd,
      output: {
        telemetry: new TelemetryHistory(),
        loaded: vi.fn(),
        oceanHs: vi.fn(),
        frame: vi.fn(),
        error: vi.fn(),
        unsupported,
        renderScale: vi.fn(),
        ready: () => true,
        lastFrame: () => null,
      },
    });
    const other = FakeWorker.instances.at(-1)!;
    await second.attach(fakeCanvas(), () => Promise.reject(new Error('no second context')));
    expect(unsupported).toHaveBeenCalledWith('no second context');
    for (let run = 0; run < 2; run++) {
      loadReply(0);
      other.dispatch(LOADED);
      other.dispatch(frame(0));
      worker.dispatch(frame(0.6)); // further ahead than a working second side allows
      const before = advances();
      tick();
      expect(advances()).toBe(before + 1);
      runtime!.restart();
    }
    second.dispose();
  });

  it('cuts the sea again when a paused cross-section is closed and reopened', async () => {
    const loops: ((t: number) => void)[] = [];
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((f: (t: number) => void) => loops.push(f)),
    );
    const tick = () => {
      now += 100;
      for (const f of loops.splice(0)) f(now);
    };
    const fake = fakeRenderer();
    const cut = { x: 0, y: 0, section: { x: 0, y: 0, dirX: 1, dirY: 0, length: 100, depth: 20 } };
    const asked = () => worker.sent.filter((m) => m.type === 'advance' && m.cameraProbe?.section);
    loadReply(0);
    lab().setPlaying(false);
    vi.mocked(fake.cameraProbePoint).mockReturnValue(cut);
    await runtime!.attach(fakeCanvas(), () => fake);
    tick();
    worker.dispatch(frame(0));
    tick();
    expect(asked()).toHaveLength(1);
    // Closed, seen from high above a light sea: there is nothing to ask for.
    vi.mocked(fake.cameraProbePoint).mockReturnValue(null);
    tick();
    vi.mocked(fake.cameraProbePoint).mockReturnValue(cut);
    tick();
    expect(asked()).toHaveLength(2);
  });

  it('asks a paused simulation for a frame after a weather edit', async () => {
    const loops: ((t: number) => void)[] = [];
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((f: (t: number) => void) => loops.push(f)),
    );
    const tick = () => {
      now += 100;
      for (const f of loops.splice(0)) f(now);
    };
    const fake = fakeRenderer();
    vi.mocked(fake.cameraProbePoint).mockReturnValue(null);
    loadReply(0);
    lab().setPlaying(false);
    await runtime!.attach(fakeCanvas(), () => fake);
    tick();
    const advances = () => worker.sent.filter((m) => m.type === 'advance');
    expect(advances()).toHaveLength(0);
    lab().updateExperiment((d) => void (d.weather.cloudCover = 1), { reload: false });
    expect(worker.sent.at(-1)!.type).toBe('weather');
    tick();
    expect(advances()).toEqual([{ type: 'advance', dt: 0 }]);
    worker.dispatch(frame(0));
    tick();
    expect(advances()).toHaveLength(1);
  });

  it('reports a rejected renderer import as unsupported', async () => {
    await runtime!.attach(fakeCanvas(), () => Promise.reject(new Error('chunk')));
    expect(lab().status).toBe('unsupported');
    expect(lab().error).toBe('chunk');
    expect(runtime!.rendererApi).toBeNull();
  });
});
