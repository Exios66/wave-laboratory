/**
 * Runtime glue between the store, the simulation worker and the renderer. One instance per page.
 *
 * Data flow:  store.experiment ──load──▶ worker ──loaded/frame──▶ store + renderer
 *             requestAnimationFrame ──advance(dt × timeScale)──▶ worker
 * The renderer always draws the ocean at the time of the latest physics frame, so the vessels
 * and the waves you see are the same state.
 */
import type { LabRendererApi } from '../render/api';
import { SimClient } from '../sim/SimClient';
import type { FromWorker, SimFrame } from '../sim/types';
import type { VesselCommand } from '../vessel/api';
import {
  detectDeviceProfile,
  effectiveQuality,
  resolvePostSettings,
  graphicsBudget,
  renderScaleFloor,
  ResolutionGovernor,
} from './deviceProfile';
import { FramePacer, governorTarget, resolveFrameCap, watchBattery } from './framePacer';
import { HealthNotifier } from './health';
import { useLab } from './store';
import { telemetry } from './telemetry';

export class LabRuntime {
  readonly client: SimClient;
  private renderer: LabRendererApi | null = null;
  private raf = 0;
  /** Bumped by every detach(); a renderer resolving under an older value is stale. */
  private attachGeneration = 0;
  private lastTime = 0;
  private loadedRevision = -1;
  private unsubscribers: (() => void)[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private lastLoaded: Extract<FromWorker, { type: 'loaded' }> | null = null;
  private readonly governor = new ResolutionGovernor();
  private readonly pacer = new FramePacer();
  /** Running on battery (Battery Status API; false where the browser does not say). */
  private onBattery = false;
  private stopBattery: () => void = () => {};
  /** Whether any of the 3D view is on screen; off-screen frames skip the GPU entirely. */
  private viewVisible = true;
  private visibilityObserver: IntersectionObserver | null = null;
  private readonly healthNotices = new HealthNotifier();
  private canvas: HTMLCanvasElement | null = null;
  private visualQuality: string | null = null;
  /** Render scale held at 1 for a cinematic underwater shot. */
  private scalePinned = false;
  /** Smoothed time the picture is drawn at. Physics frames arrive in bursts; this glides. */
  private displayT = 0;
  private simT = 0;
  private uiStamp = 0;
  /** Day:night clock [h]. Advances with simulated time, so pausing stops the sun too. */
  private clockHours = useLab.getState().timeOfDay;
  private clockStamp = 0;
  /** Where the sea surface was last asked for (to re-ask while paused when the camera moves). */
  private surfaceProbe: { x: number; y: number } | null = null;

  constructor() {
    this.client = new SimClient();
    this.client.on('loaded', (msg) => {
      const defs = Object.fromEntries(msg.vessels.map((v) => [v.id, v.definition]));
      useLab.getState().simLoaded(defs, msg.diagnostics);
      this.lastLoaded = msg;
      this.pushSceneToRenderer();
    });
    this.client.on('ocean', (ocean) => {
      if (this.lastLoaded) this.lastLoaded = { ...this.lastLoaded, ocean };
      this.renderer?.setOcean(ocean);
    });
    this.client.on('frame', (frame) => {
      if (frame.samples) telemetry.append(frame.samples);
      this.simT = frame.t;
      if (frame.t + 1e-4 < this.displayT) this.displayT = frame.t;
      this.renderer?.setFrame(frame);
      this.renderer?.setCameraSurface(frame.cameraSurface ?? null, frame.t);
      const now = performance.now();
      this.announceHealth(frame, now);
      const playing = useLab.getState().playing;
      if (!playing || now - this.uiStamp > 80) {
        this.uiStamp = now;
        useLab.getState().simFrame(frame);
      }
    });
    this.client.on('error', (message) => {
      console.error('[simulation]', message);
      useLab.getState().simError(message.split('\n')[0] ?? message);
    });

    this.unsubscribers.push(
      useLab.subscribe((s, prev) => {
        if (s.revision !== this.loadedRevision) this.load();
        else {
          if (s.performance !== prev.performance) this.applyPerformanceMode();
          else if (s.experiment.quality !== prev.experiment.quality) this.pushPost();
          // Visual-only weather edits do not reload; the worker still needs them for its readouts.
          if (s.experiment.weather !== prev.experiment.weather) {
            this.client.setWeather(s.experiment.weather);
          }
        }
        if (!this.renderer) return;
        if (s.overlay !== prev.overlay) this.renderer.setOverlay(s.overlay);
        if (s.duckMode !== prev.duckMode) this.renderer.setDuckMode(s.duckMode);
        if (s.camera !== prev.camera || s.cameraTarget !== prev.cameraTarget) {
          this.renderer.setCamera(s.camera, s.cameraTarget);
        }
        if (s.rideView !== prev.rideView) this.renderer.setRideView(s.rideView);
        if (s.selection !== prev.selection) {
          this.renderer.setSelection(selectionId(s.selection));
        }
        if (s.experiment.weather !== prev.experiment.weather) {
          this.renderer.setWeather(s.experiment.weather);
        }
        if (s.experiment.environment !== prev.experiment.environment) {
          this.renderer.setEnvironment(s.experiment.environment);
        }
        if (s.ambience !== prev.ambience) this.renderer.setAmbience(s.ambience);
        if (s.display !== prev.display) {
          this.pushPost();
          if (s.display.frameCap !== prev.display.frameCap) this.configureGovernor();
        }
        if (s.timeOfDay !== prev.timeOfDay && Math.abs(s.timeOfDay - this.clockHours) > 1e-6) {
          // Someone set the clock (settings or reset): jump to it.
          this.clockHours = s.timeOfDay;
          this.renderer.setTimeOfDay(this.clockHours);
        }
      }),
    );
    this.load();
  }

  /** Notices for collisions and disabled vessels (every frame, so none are missed). */
  private announceHealth(frame: SimFrame, now: number): void {
    const s = useLab.getState();
    const names = (id: string) => s.experiment.vessels.find((v) => v.id === id)?.name ?? id;
    for (const message of this.healthNotices.check(frame, names, now)) {
      s.notify('warning', message);
    }
  }

  /** Resolve the display preferences against this device and quality, and hand them over. */
  private pushPost(): void {
    this.renderer?.setPost(
      resolvePostSettings(useLab.getState().display, this.targetQuality(), detectDeviceProfile()),
    );
  }

  private targetQuality() {
    const s = useLab.getState();
    return effectiveQuality(s.experiment.quality, s.performance, detectDeviceProfile());
  }

  private load(): void {
    const s = useLab.getState();
    this.loadedRevision = s.revision;
    telemetry.clear();
    this.healthNotices.reset();
    const quality = this.targetQuality();
    this.visualQuality = quality;
    this.renderer?.setQuality(quality);
    this.pushPost();
    this.client.load(s.experiment, quality);
  }

  /** Re-derive graphics settings after the performance mode changed (no simulation restart). */
  private applyPerformanceMode(): void {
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

  private configureGovernor(): void {
    const budget = graphicsBudget(useLab.getState().performance, detectDeviceProfile());
    const g = this.governor;
    g.maxScale = 1;
    g.minScale = renderScaleFloor(budget.minScale, this.scalePinned);
    g.targetFps = governorTarget(budget.targetFps, this.frameCap());
    g.scale = Math.min(Math.max(g.scale, g.minScale), g.maxScale);
    useLab.getState().setRenderScale(g.scale);
  }

  /** Frame-rate limit in force [fps], 0 for none. */
  private frameCap(): number {
    return resolveFrameCap(useLab.getState().display.frameCap, this.onBattery);
  }

  /**
   * Attach the 3D view. `createRenderer` may throw or reject (no WebGL 2, or the renderer's code
   * chunk failed to load); either is reported as unsupported. It may also resolve later, e.g.
   * from a dynamic import: a renderer that arrives after `detach()` (or after a newer `attach`)
   * is disposed instead of wired up.
   */
  async attach(
    canvas: HTMLCanvasElement,
    createRenderer: (c: HTMLCanvasElement) => LabRendererApi | Promise<LabRendererApi>,
  ): Promise<void> {
    this.detach();
    const generation = this.attachGeneration;
    let renderer: LabRendererApi;
    try {
      renderer = await createRenderer(canvas);
    } catch (err) {
      if (generation !== this.attachGeneration) return;
      const message = err instanceof Error ? err.message : String(err);
      useLab.getState().simUnsupported(message);
      return;
    }
    if (generation !== this.attachGeneration) {
      renderer.dispose();
      return;
    }
    this.renderer = renderer;
    const s = useLab.getState();
    // Edits made while the renderer loaded skipped the store subscription; take them now.
    this.clockHours = s.timeOfDay;
    this.renderer.setQuality(this.targetQuality());
    this.renderer.setOverlay(s.overlay);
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
    this.viewVisible = true;
    if (typeof IntersectionObserver !== 'undefined') {
      this.visibilityObserver = new IntersectionObserver((entries) => {
        const last = entries[entries.length - 1];
        if (last) this.viewVisible = last.isIntersecting;
      });
      this.visibilityObserver.observe(canvas);
    }
    this.stopBattery = watchBattery((onBattery) => {
      if (onBattery === this.onBattery) return;
      this.onBattery = onBattery;
      this.configureGovernor();
    });
    this.lastTime = performance.now();
    this.pacer.reset();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      // Under a frame-rate limit skipped refreshes do nothing at all; the next drawn frame
      // advances the simulation by the whole gap, so simulated time keeps pace with the clock.
      if (!this.pacer.ready(now, this.frameCap())) return;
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
    this.visibilityObserver?.disconnect();
    this.visibilityObserver = null;
    this.stopBattery();
    this.stopBattery = () => {};
    this.renderer?.dispose();
    this.renderer = null;
    this.canvas = null;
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
    const exp = useLab.getState().experiment;
    r.setOcean(loaded.ocean);
    r.setWeather(exp.weather);
    r.setEnvironment(exp.environment);
    r.setVessels(loaded.vessels);
    r.setProbes(exp.probes);
    const frame = useLab.getState().frame;
    if (frame) r.setFrame(frame);
  }

  private tick(now: number): void {
    // Clamp long gaps (tab in background, debugger) so the simulation never jumps.
    const wall = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const s = useLab.getState();
    const probe = this.renderer?.cameraProbePoint() ?? undefined;
    if (s.playing && s.status === 'ready') this.client.advance(wall * s.timeScale, probe);
    else if (probe && s.status === 'ready') this.probeWhilePaused(probe);
    this.advanceDisplayClock(wall, s.playing && s.status === 'ready', s.timeScale);
    this.renderer?.setVisualTime(this.displayT);
    this.advanceClock(now, wall, s);
    // Hidden tab, or the 3D view scrolled or folded out of sight: the simulation keeps running,
    // but nothing is drawn (and the governor is not fed frames it never drew).
    if (document.hidden || !this.viewVisible) return;
    // A cinematic underwater shot holds full resolution; the pin lifts on surfacing.
    const pinned =
      !!this.renderer?.stats.underwater &&
      resolvePostSettings(s.display, this.targetQuality(), detectDeviceProfile()).cinematic;
    if (pinned !== this.scalePinned) {
      this.scalePinned = pinned;
      this.configureGovernor();
      if (this.canvas) this.resize(this.canvas);
    }
    if (this.renderer && this.governor.frame(wall) && this.canvas) {
      this.resize(this.canvas);
      s.setRenderScale(this.governor.scale);
    }
    this.renderer?.render();
  }

  /** Paused: the waves stand still but the camera can still move below them. */
  private probeWhilePaused(probe: { x: number; y: number }): void {
    const last = this.surfaceProbe;
    if (last && Math.hypot(probe.x - last.x, probe.y - last.y) < 0.5) return;
    if (this.client.probe(probe)) this.surfaceProbe = probe;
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
    this.client.command(vesselId, cmd);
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
    this.client.dispose();
  }
}

function selectionId(sel: ReturnType<typeof useLab.getState>['selection']): string | null {
  return sel && 'id' in sel ? sel.id : null;
}

let instance: LabRuntime | null = null;

export function getRuntime(): LabRuntime {
  instance ??= new LabRuntime();
  return instance;
}
