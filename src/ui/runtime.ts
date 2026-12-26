/**
 * Runtime glue between the store, the simulation worker and the renderer. One instance per page.
 *
 * Data flow:  store.experiment ──load──▶ worker ──loaded/frame──▶ store + renderer
 *             requestAnimationFrame ──advance(dt × timeScale)──▶ worker
 * The renderer always draws the ocean at the time of the latest physics frame, so the vessels
 * and the waves you see are the same state.
 */
import type { CoastWindow } from '../ocean/coast/coastField';
import type { BoundSnapshot } from '../ocean/oceanField';
import { gfxForcedFull } from '../core/gfxOverride';
import type { LabRendererApi, ViewState } from '../render/api';
import type { Experiment } from '../schema/experiment';
import { SimClient } from '../sim/SimClient';
import type { CameraProbe, FromWorker, SimFrame } from '../sim/types';
import type { VesselCommand } from '../vessel/api';
import {
  detectDeviceProfile,
  effectiveQuality,
  resolvePostSettings,
  graphicsBudget,
  lowerQuality,
  minQuality,
  renderScaleFloor,
  scalePinnedFor,
  ResolutionGovernor,
} from './deviceProfile';
import {
  capForPreference,
  FramePacer,
  governorTarget,
  NO_SIGNALS,
  shouldRun,
  type PowerSignals,
} from './framePacing';
import { HealthNotifier } from './health';
import { useLab, type LabState } from './store';
import { telemetry, type TelemetryHistory } from './telemetry';

type LoadedMessage = Extract<FromWorker, { type: 'loaded' }>;

const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];

/** Where a runtime reports to: the lab's store, or a comparison's own (ui/compare.ts). */
export interface RuntimeOutput {
  readonly telemetry: TelemetryHistory;
  loaded(msg: LoadedMessage): void;
  oceanHs(hs: number): void;
  frame(frame: SimFrame): void;
  error(message: string): void;
  unsupported(message: string): void;
  renderScale(scale: number): void;
  ready(): boolean;
  lastFrame(): SimFrame | null;
}

/** A runtime beside the lab's own: the same clock and camera, another version of the scene. */
export interface FollowerOptions {
  lead: LabRuntime;
  /** The scene to run, from the one that is open. */
  variant: (open: Experiment) => Experiment;
  /** An order given to a ship of the open scene, as this version takes it; null: not at all. */
  order: (cmd: VesselCommand) => VesselCommand | null;
  output: RuntimeOutput;
}

const LAB_OUTPUT: RuntimeOutput = {
  telemetry,
  loaded(msg) {
    const defs = Object.fromEntries(msg.vessels.map((v) => [v.id, v.definition]));
    useLab.getState().simLoaded(defs, msg.diagnostics);
  },
  oceanHs: (hs) => useLab.getState().setOceanHs(hs),
  frame: (frame) => useLab.getState().simFrame(frame),
  error: (message) => useLab.getState().simError(message),
  unsupported: (message) => useLab.getState().simUnsupported(message),
  renderScale: (scale) => useLab.getState().setRenderScale(scale),
  ready: () => useLab.getState().status === 'ready',
  lastFrame: () => useLab.getState().frame,
};

/** How far the lab may run ahead of a comparison before it waits [simulated s]. */
const MAX_LEAD = 0.25;

export class LabRuntime {
  readonly client: SimClient;
  private readonly out: RuntimeOutput;
  private readonly lead: LabRuntime | null;
  private follower: LabRuntime | null = null;
  private readonly variant: ((open: Experiment) => Experiment) | null;
  private readonly order: FollowerOptions['order'];
  private readonly variants = new WeakMap<Experiment, Experiment>();
  /** The camera as it was last made the same in both views. */
  private sharedView: ViewState | null = null;
  /** The scene is loaded and its clock is the new run's. */
  private synced = false;
  /** The simulation stopped with an error; nothing waits for it. */
  private failed = false;
  /** Its 3D view could not start, so its clock does not run either; nothing waits for it. */
  private blind = false;
  private renderer: LabRendererApi | null = null;
  private raf = 0;
  /** Bumped by every detach(); a renderer resolving under an older value is stale. */
  private attachGeneration = 0;
  private lastTime = 0;
  private loadedRevision = -1;
  private unsubscribers: (() => void)[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private lastLoaded: LoadedMessage | null = null;
  private readonly governor = new ResolutionGovernor();
  private readonly healthNotices = new HealthNotifier();
  private canvas: HTMLCanvasElement | null = null;
  /** Frame cap on battery saver / save-data / software rendering; 0 = display rate. */
  private readonly pacer = new FramePacer(0);
  private power: PowerSignals = NO_SIGNALS;
  private onScreen = true;
  private intersection: IntersectionObserver | null = null;
  private powerCleanup: (() => void) | null = null;
  /** Render scale held at 1 for a cinematic underwater shot. */
  private scalePinned = false;
  private visualQuality: string | null = null;
  /** Smoothed time the picture is drawn at. Physics frames arrive in bursts; this glides. */
  private displayT = 0;
  private simT = 0;
  private uiStamp = 0;
  /** Day:night clock [h]. Advances with simulated time, so pausing stops the sun too. */
  private clockHours = useLab.getState().timeOfDay;
  private clockStamp = 0;
  /** Where the sea surface was last asked for (to re-ask while paused when the camera moves). */
  private surfaceProbe: CameraProbe | null = null;
  /** The last frame shows weather from before an edit (a paused view asks for a new one). */
  private staleWeather = false;
  /** The latest coast window from the worker (null: the open sea). */
  private coast: CoastWindow | null = null;
  /** The latest second-order bound waves, for a renderer that attaches while paused. */
  private bound: readonly BoundSnapshot[] = [];

  constructor(options?: FollowerOptions) {
    this.out = options?.output ?? LAB_OUTPUT;
    this.lead = options?.lead ?? null;
    this.variant = options?.variant ?? null;
    this.order = options?.order ?? ((cmd) => cmd);
    this.client = new SimClient();
    this.client.on('loaded', (msg) => {
      this.out.loaded(msg);
      this.out.oceanHs(msg.ocean.hs);
      this.simT = 0;
      this.synced = true;
      this.lastLoaded = msg;
      this.coast = msg.coast;
      this.bound = [];
      this.pushSceneToRenderer();
    });
    this.client.on('ocean', (ocean) => {
      if (this.lastLoaded) this.lastLoaded = { ...this.lastLoaded, ocean };
      this.out.oceanHs(ocean.hs);
      this.renderer?.setOcean(ocean);
    });
    this.client.on('coast', (window) => {
      this.coast = window;
      this.renderer?.setCoast(window);
    });
    this.client.on('frame', (frame) => {
      if (frame.samples) this.out.telemetry.append(frame.samples);
      this.simT = frame.t;
      if (frame.t + 1e-4 < this.displayT) this.displayT = frame.t;
      if (frame.bound) {
        this.bound = frame.bound;
        this.renderer?.setBoundWaves(frame.bound);
      }
      if (!this.lead) for (const e of frame.events ?? []) this.announceEvent(e.id);
      this.renderer?.setFrame(frame);
      this.renderer?.setCameraSurface(frame.cameraSurface ?? null, frame.t);
      const now = performance.now();
      if (!this.lead) this.announceHealth(frame, now);
      const playing = useLab.getState().playing;
      if (!playing || now - this.uiStamp > 80) {
        this.uiStamp = now;
        this.out.frame(frame);
      }
    });
    this.client.on('error', (message) => {
      console.error('[simulation]', message);
      this.failed = true;
      this.out.error(message.split('\n')[0] ?? message);
    });

    this.unsubscribers.push(
      useLab.subscribe((s, prev) => {
        this.syncWorker(s, prev);
        if (!this.renderer) return;
        this.syncView(this.renderer, s, prev);
        this.syncScene(this.renderer, s, prev);
      }),
    );
    if (this.lead) this.lead.follow(this);
    else this.load();
  }

  /** Take a comparison along: both start again together, so that they stay on one clock. */
  private follow(follower: LabRuntime): void {
    this.follower = follower;
    this.load();
  }

  /** The scene this runtime runs: the open one, or a comparison's version of it. */
  private experiment(s: LabState = useLab.getState()): Experiment {
    if (!this.variant) return s.experiment;
    let v = this.variants.get(s.experiment);
    if (!v) this.variants.set(s.experiment, (v = this.variant(s.experiment)));
    return v;
  }

  /** Reload the worker for a new revision, or pass on the edits that need no reload. */
  private syncWorker(s: LabState, prev: LabState): void {
    if (s.revision !== this.loadedRevision) {
      // A comparison is loaded by the runtime it follows.
      if (!this.lead) this.load();
      return;
    }
    if (s.performance !== prev.performance) this.applyPerformanceMode();
    else if (s.experiment.quality !== prev.experiment.quality) this.pushPost();
    // Visual-only weather edits do not reload; the worker still needs them for its readouts.
    const { weather } = this.experiment(s);
    if (weather === this.experiment(prev).weather) return;
    this.client.setWeather(weather);
    // Under scheduled weather the view takes its sky from the frames.
    this.staleWeather = true;
  }

  /** Overlay, camera and selection: how the scene is looked at. */
  private syncView(renderer: LabRendererApi, s: LabState, prev: LabState): void {
    if (s.overlay !== prev.overlay) renderer.setOverlay(s.overlay);
    if (s.overlayArrows !== prev.overlayArrows) renderer.setOverlayArrows(s.overlayArrows);
    if (s.overlayDepth !== prev.overlayDepth) renderer.setOverlayDepth(s.overlayDepth);
    if (s.section !== prev.section) renderer.setSection(s.section);
    if (s.duckMode !== prev.duckMode) renderer.setDuckMode(s.duckMode);
    if (s.camera !== prev.camera || s.cameraTarget !== prev.cameraTarget) {
      renderer.setCamera(s.camera, s.cameraTarget);
    }
    if (s.rideView !== prev.rideView) renderer.setRideView(s.rideView);
    if (s.selection !== prev.selection) renderer.setSelection(selectionId(s.selection));
  }

  /** Weather, environment, ambience, display and clock: what the scene looks like. */
  private syncScene(renderer: LabRendererApi, s: LabState, prev: LabState): void {
    const [exp, before] = [this.experiment(s), this.experiment(prev)];
    if (exp.weather !== before.weather) renderer.setWeather(exp.weather);
    if (exp.environment !== before.environment) renderer.setEnvironment(exp.environment);
    if (s.ambience !== prev.ambience) renderer.setAmbience(s.ambience);
    if (s.display !== prev.display) {
      this.pushPost();
      if (s.display.frameCap !== prev.display.frameCap) this.configureGovernor();
    }
    if (s.timeOfDay !== prev.timeOfDay && Math.abs(s.timeOfDay - this.clockHours) > 1e-6) {
      // Someone set the clock (settings or reset): jump to it.
      this.clockHours = s.timeOfDay;
      renderer.setTimeOfDay(this.clockHours);
    }
  }

  /** Notices for collisions and disabled vessels (every frame, so none are missed). */
  private announceHealth(frame: SimFrame, now: number): void {
    const s = useLab.getState();
    const names = (id: string) => s.experiment.vessels.find((v) => v.id === id)?.name ?? id;
    for (const message of this.healthNotices.check(frame, names, now)) {
      s.notify('warning', message);
    }
  }

  /** Say which scheduled event has begun. */
  private announceEvent(id: string): void {
    const s = useLab.getState();
    const event = s.experiment.events.find((e) => e.id === id);
    // What holds from the start is the scene, not news.
    if (event && event.time > 0) s.notify('info', event.name);
  }

  /** Resolve the display preferences against this device and quality, and hand them over. */
  private pushPost(): void {
    this.renderer?.setPost(
      resolvePostSettings(useLab.getState().display, this.targetQuality(), detectDeviceProfile()),
    );
  }

  /**
   * The tier the settings ask for, capped at what the GPU can hold, before any adaptive
   * step-down. Capping first keeps every governor step a real step below the drawn tier.
   */
  private baseQuality() {
    const s = useLab.getState();
    const wanted = effectiveQuality(s.experiment.quality, s.performance, detectDeviceProfile());
    // What the GPU can hold: the worker must not build FFT data the renderer would not draw.
    const cap = this.renderer?.maxQuality;
    return typeof cap === 'string' ? minQuality(wanted, cap) : wanted;
  }

  /** The tier to draw at: only the "auto" setting may be stepped down by the governor. */
  private targetQuality() {
    return lowerQuality(
      this.baseQuality(),
      this.governor.tierEnabled ? this.governor.tierSteps : 0,
    );
  }

  /** The governor changed the tier: apply it like a graphics-setting change (no sim restart). */
  private applyTier(): void {
    const quality = this.targetQuality();
    if (quality === this.visualQuality) return;
    this.visualQuality = quality;
    this.client.setVisualQuality(quality);
    this.renderer?.setQuality(quality);
    this.pushPost();
  }

  private load(): void {
    const s = useLab.getState();
    this.loadedRevision = s.revision;
    // The load brings the coast round the start: a paused view asks again for its own.
    this.surfaceProbe = null;
    this.staleWeather = false;
    this.synced = false;
    this.failed = false;
    this.out.telemetry.clear();
    this.healthNotices.reset();
    this.governor.resetTier();
    this.configureTierGovernor();
    const quality = this.targetQuality();
    this.visualQuality = quality;
    this.renderer?.setQuality(quality);
    this.pushPost();
    this.client.load(this.experiment(s), quality);
    this.follower?.load();
  }

  /** Re-derive graphics settings after the performance mode changed (no simulation restart). */
  private applyPerformanceMode(): void {
    this.governor.resetTier();
    this.configureTierGovernor();
    const quality = this.targetQuality();
    if (quality !== this.visualQuality) {
      this.visualQuality = quality;
      this.client.setVisualQuality(quality);
    }
    this.renderer?.setQuality(quality);
    this.pushPost();
    this.configureGovernor();
    if (this.canvas) this.resize(this.canvas);
  }

  /**
   * Tier steps are only for "auto" (an explicit choice keeps its tier), and not under `?gfx=full`
   * (the e2e suite and diagnostics pin the quality; software rendering would otherwise step down).
   */
  private configureTierGovernor(): void {
    const g = this.governor;
    g.tierEnabled = useLab.getState().performance === 'auto' && !gfxForcedFull();
    g.maxTierSteps = Math.max(0, QUALITY_ORDER.indexOf(this.baseQuality()));
    g.tierSteps = Math.min(g.tierSteps, g.maxTierSteps);
  }

  private configureGovernor(): void {
    const budget = graphicsBudget(useLab.getState().performance, detectDeviceProfile());
    const g = this.governor;
    g.maxScale = 1;
    g.minScale = renderScaleFloor(budget.minScale, this.scalePinned);
    this.power = { ...this.power, software: detectDeviceProfile().software };
    this.pacer.capFps = capForPreference(useLab.getState().display.frameCap, this.power);
    g.targetFps = governorTarget(budget.targetFps, this.pacer.capFps);
    g.scale = Math.min(Math.max(g.scale, g.minScale), g.maxScale);
    this.out.renderScale(g.scale);
  }

  /**
   * Attach the 3D view. `createRenderer` may throw or reject (no WebGL 2, or the renderer's code
   * chunk failed to load); either is reported as unsupported. It may also resolve later, e.g.
   * from a dynamic import: a renderer that arrives after `detach()` (or after a newer `attach`)
   * is disposed instead of wired up. `current()` says whether this attach still stands; a factory
   * that waits for its code returns null when it does not, because a second WebGL renderer built
   * on the same canvas resets GL state (the depth test) under the one that is kept.
   */
  async attach(
    canvas: HTMLCanvasElement,
    createRenderer: (
      c: HTMLCanvasElement,
      current: () => boolean,
    ) => LabRendererApi | null | Promise<LabRendererApi | null>,
  ): Promise<void> {
    this.detach();
    const generation = this.attachGeneration;
    const current = () => generation === this.attachGeneration;
    let renderer: LabRendererApi | null;
    try {
      renderer = await createRenderer(canvas, current);
    } catch (err) {
      if (!current()) return;
      const message = err instanceof Error ? err.message : String(err);
      this.blind = true;
      this.out.unsupported(message);
      return;
    }
    if (!renderer) return;
    if (!current()) {
      renderer.dispose();
      return;
    }
    this.renderer = renderer;
    this.blind = false;
    const s = useLab.getState();
    // Edits made while the renderer loaded skipped the store subscription; take them now.
    this.clockHours = s.timeOfDay;
    // The renderer may cap the tier (small texture limit): tell the worker the real one.
    // The renderer's ceiling is known only now: re-derive the governor's room to step down.
    this.configureTierGovernor();
    const attachedQuality = this.targetQuality();
    this.renderer.setQuality(attachedQuality);
    if (attachedQuality !== this.visualQuality) {
      this.visualQuality = attachedQuality;
      this.client.setVisualQuality(attachedQuality);
    }
    this.renderer.setOverlay(s.overlay);
    this.renderer.setOverlayArrows(s.overlayArrows);
    this.renderer.setOverlayDepth(s.overlayDepth);
    this.renderer.setSection(s.section);
    this.renderer.setDuckMode(s.duckMode);
    this.renderer.setCamera(s.camera, s.cameraTarget);
    this.renderer.setRideView(s.rideView);
    this.renderer.setSelection(selectionId(s.selection));
    this.renderer.setAmbience(s.ambience);
    this.pushPost();
    this.renderer.setTimeOfDay(this.clockHours);
    this.pushSceneToRenderer();
    this.canvas = canvas;
    this.configureGovernor();
    const parent = canvas.parentElement ?? canvas;
    this.resizeObserver = new ResizeObserver(() => this.resize(canvas));
    this.resizeObserver.observe(parent);
    this.resize(canvas);
    this.watchPowerAndVisibility(canvas);
    this.lastTime = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.tick(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  detach(): void {
    this.attachGeneration++;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.intersection?.disconnect();
    this.intersection = null;
    this.powerCleanup?.();
    this.powerCleanup = null;
    // The next attach reads the battery afresh; a stale low-battery cap must not outlive it.
    this.power = { ...this.power, batteryLevel: null, charging: true };
    this.onScreen = true;
    this.renderer?.dispose();
    this.renderer = null;
    this.canvas = null;
  }

  /** Stop drawing off-screen, and cap the frame rate when power is short. */
  private watchPowerAndVisibility(canvas: HTMLCanvasElement): void {
    if (typeof IntersectionObserver !== 'undefined') {
      this.intersection = new IntersectionObserver((entries) => {
        const e = entries[entries.length - 1];
        if (e) this.onScreen = e.isIntersecting;
      });
      this.intersection.observe(canvas);
    }
    const update = (patch: Partial<PowerSignals>) => {
      this.power = { ...this.power, ...patch };
      this.configureGovernor();
    };
    const conn = (
      navigator as Navigator & {
        connection?: {
          saveData?: boolean;
          addEventListener?: (t: string, f: () => void) => void;
          removeEventListener?: (t: string, f: () => void) => void;
        };
      }
    ).connection;
    const readSaveData = () => update({ saveData: conn?.saveData === true });
    readSaveData();
    conn?.addEventListener?.('change', readSaveData);
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (t: string, f: () => void) => void;
        removeEventListener: (t: string, f: () => void) => void;
      }>;
    };
    let dead = false;
    let detachBattery = () => {};
    try {
      nav.getBattery?.().then(
        (b) => {
          if (dead) return;
          const read = () => update({ batteryLevel: b.level, charging: b.charging });
          read();
          b.addEventListener('levelchange', read);
          b.addEventListener('chargingchange', read);
          detachBattery = () => {
            b.removeEventListener('levelchange', read);
            b.removeEventListener('chargingchange', read);
          };
        },
        () => {},
      );
    } catch {
      // A browser that throws synchronously (permissions policy) just has no battery signal.
    }
    // rAF does not fire in a hidden tab, so the first frame after returning would otherwise
    // advance the simulation by the whole clamped gap: start the clock afresh instead.
    const onVisibility = () => {
      this.lastTime = performance.now();
      this.pacer.reset();
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.powerCleanup = () => {
      dead = true;
      detachBattery();
      conn?.removeEventListener?.('change', readSaveData);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }

  /** Current adaptive-resolution state, for diagnostics. */
  governorState(): { scale: number; tierSteps: number; capFps: number; tier: string | null } {
    return {
      scale: this.governor.scale,
      tierSteps: this.governor.tierEnabled ? this.governor.tierSteps : 0,
      capFps: this.pacer.capFps,
      tier: this.visualQuality,
    };
  }

  get rendererApi(): LabRendererApi | null {
    return this.renderer;
  }

  private resize(canvas: HTMLCanvasElement): void {
    const parent = canvas.parentElement ?? canvas;
    const rect = parent.getBoundingClientRect();
    const s = useLab.getState();
    const cap = graphicsBudget(s.performance, detectDeviceProfile()).maxPixelRatio;
    const ratio = Math.min(window.devicePixelRatio || 1, cap) * this.governor.scale;
    this.renderer?.resize(
      Math.max(1, Math.floor(rect.width)),
      Math.max(1, Math.floor(rect.height)),
      Math.max(0.35, ratio),
    );
  }

  private pushSceneToRenderer(): void {
    const r = this.renderer;
    const loaded = this.lastLoaded;
    if (!r || !loaded) return;
    const exp = this.experiment();
    r.setOcean(loaded.ocean);
    r.setCoast(this.coast);
    r.setBoundWaves(this.bound);
    r.setBasin(loaded.basin);
    r.setWeather(exp.weather);
    r.setEnvironment(exp.environment);
    r.setVessels(loaded.vessels);
    r.setProbes(exp.probes);
    const frame = this.out.lastFrame();
    if (frame) r.setFrame(frame);
  }

  private tick(now: number): void {
    if (!shouldRun(document.hidden, this.onScreen)) {
      // Nothing to see: stop the simulation and the draw, and resume without a time jump.
      this.lastTime = now;
      this.pacer.reset();
      return;
    }
    // Capped: skip this frame; the wall time since the last one accumulates into the next.
    if (!this.pacer.accept(now)) return;
    // Clamp long gaps (tab in background, debugger) so the simulation never jumps.
    const gap = Math.max(0, (now - this.lastTime) / 1000);
    const wall = Math.min(0.1, gap);
    this.lastTime = now;
    const s = useLab.getState();
    const probe = this.renderer?.cameraProbePoint() ?? undefined;
    if (this.lead) {
      this.followLead(this.lead, probe);
    } else {
      const ready = this.out.ready();
      if (s.playing && ready) {
        if (!this.waitsForFollower()) this.client.advance(wall * s.timeScale, probe);
      } else if (ready) this.probeWhilePaused(probe);
      this.advanceDisplayClock(wall, s.playing && ready, s.timeScale);
      this.advanceClock(now, wall, s);
    }
    this.renderer?.setVisualTime(this.displayT);
    // A cinematic underwater shot holds full resolution; the pin lifts on surfacing.
    const pinned = scalePinnedFor(
      resolvePostSettings(s.display, this.targetQuality(), detectDeviceProfile()).cinematic,
      !!this.renderer?.stats.underwater,
    );
    if (pinned !== this.scalePinned) {
      this.scalePinned = pinned;
      this.configureGovernor();
      if (this.canvas) this.resize(this.canvas);
    }
    // The governor needs the real frame time: the clamp above would make a 1 s frame look like 10 fps.
    this.adapt(gap);
    this.renderer?.render();
  }

  private waitsForFollower(): boolean {
    const f = this.follower;
    return !!f && !f.failed && !f.blind && (!f.synced || this.simT - f.simT > MAX_LEAD);
  }

  /** Bring a comparison to the time, the clock and the camera of the lab. */
  private followLead(lead: LabRuntime, probe: CameraProbe | undefined): void {
    if (this.synced && lead.synced && !this.client.busy) {
      const behind = lead.simT - this.simT;
      if (behind > 1e-6) this.client.advance(behind, probe);
      else if (!useLab.getState().playing) this.probeWhilePaused(probe);
    }
    this.displayT = lead.displayT;
    if (this.clockHours !== lead.clockHours) {
      this.clockHours = lead.clockHours;
      this.renderer?.setTimeOfDay(this.clockHours);
    }
    this.shareView(lead);
  }

  /** One camera for both views: whichever was moved last moves the other. */
  private shareView(lead: LabRuntime): void {
    if (!this.renderer || !lead.renderer) return;
    const [mine, leads] = [this.renderer.viewState(), lead.renderer.viewState()];
    const moved = this.sharedView !== null && !sameView(mine, this.sharedView);
    if (moved) lead.renderer.setViewState(mine);
    else if (!sameView(mine, leads)) this.renderer.setViewState(leads);
    this.sharedView = moved ? mine : leads;
  }

  /** Feed the frame to the governor; apply a new render scale or quality tier. */
  private adapt(wall: number): void {
    if (!this.renderer || !this.governor.frame(wall) || !this.canvas) return;
    if (this.governor.tierChanged) this.applyTier();
    this.resize(this.canvas);
    this.out.renderScale(this.governor.scale);
  }

  /** Paused: the waves stand still but the camera can still move below them. */
  private probeWhilePaused(probe: CameraProbe | undefined): void {
    if (!probe && !this.staleWeather) {
      // Nothing to ask for: the view drops what it had (a cross-section), so forget it here too.
      this.surfaceProbe = null;
      return;
    }
    const last = this.surfaceProbe;
    const near = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot(a.x - b.x, a.y - b.y) < 0.5;
    if (
      !this.staleWeather &&
      probe &&
      last &&
      near(probe, last) &&
      near(probe.coast ?? probe, last.coast ?? last) &&
      sameSection(probe.section, last.section)
    )
      return;
    const sent = this.client.probe(probe);
    this.surfaceProbe = (sent && probe) || null;
    if (sent) this.staleWeather = false;
  }

  private advanceClock(now: number, wall: number, s: ReturnType<typeof useLab.getState>): void {
    const { dayNight, dayLengthMin } = s.ambience;
    if (!dayNight || !s.playing || s.status !== 'ready') return;
    this.clockHours = (this.clockHours + (wall * s.timeScale * 24) / (dayLengthMin * 60)) % 24;
    this.renderer?.setTimeOfDay(this.clockHours);
    if (now - this.clockStamp > 250) {
      this.clockStamp = now;
      s.setTimeOfDay(this.clockHours);
    }
  }

  private advanceDisplayClock(wall: number, playing: boolean, timeScale: number): void {
    const target = this.simT;
    const lag = target - this.displayT;
    if (!playing || lag < -1e-3 || lag > 0.45) {
      this.displayT = target;
      return;
    }
    this.displayT += Math.min(lag, wall * timeScale);
  }

  stepOnce(): void {
    const s = useLab.getState();
    this.client.step(
      Math.max(1, Math.round(0.1 / s.experiment.timestep)),
      this.renderer?.cameraProbePoint() ?? undefined,
    );
  }

  command(vesselId: string, cmd: VesselCommand): void {
    const taken = this.order(cmd);
    if (taken) this.client.command(vesselId, taken);
    this.follower?.command(vesselId, cmd);
  }

  /**
   * Start again from t = 0 with the experiment as it is now, including edits applied live
   * (heading, speed, autopilot, weather) that did not reload the simulation.
   */
  restart(): void {
    this.load();
  }

  dispose(): void {
    this.detach();
    for (const u of this.unsubscribers) u();
    if (this.lead?.follower === this) this.lead.follower = null;
    this.client.dispose();
  }
}

/** Whether two slices would look the same, so a paused view need not ask again. */
function sameSection(a: CameraProbe['section'], b: CameraProbe['section']): boolean {
  if (!a || !b) return a === b;
  return (
    a.length === b.length &&
    a.depth === b.depth &&
    Math.hypot(a.x - b.x, a.y - b.y) < 0.5 &&
    a.dirX * b.dirX + a.dirY * b.dirY > 0.99999
  );
}

function sameView(a: ViewState, b: ViewState): boolean {
  return (
    a.yaw === b.yaw &&
    a.polar === b.polar &&
    a.radius === b.radius &&
    a.userMoved === b.userMoved &&
    a.explore?.x === b.explore?.x &&
    a.explore?.y === b.explore?.y
  );
}

function selectionId(sel: ReturnType<typeof useLab.getState>['selection']): string | null {
  return sel && 'id' in sel ? sel.id : null;
}

let instance: LabRuntime | null = null;

export function getRuntime(): LabRuntime {
  instance ??= new LabRuntime();
  return instance;
}
