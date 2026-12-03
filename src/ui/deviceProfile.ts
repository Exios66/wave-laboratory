/**
 * Device capability detection used to choose sensible graphics defaults, so the lab runs well on
 * anything from a phone or a laptop with integrated graphics (or a software renderer) up to a
 * desktop GPU. Physics is unaffected: only visual resolution changes.
 */
import { gfxForcedFull } from '../core/gfxOverride';
import type { PostSettings } from '../render/api';
import type { OceanQuality } from '../schema/experiment';
import { FRAME_CAPS, type FrameCap } from './framePacer';

/** Graphics setting: automatic for this device, or an explicit level. */
export type PerformanceMode = 'auto' | OceanQuality;

export const PERFORMANCE_MODES: readonly PerformanceMode[] = [
  'auto',
  'low',
  'medium',
  'high',
  'ultra',
];

export const PERFORMANCE_LABELS: Record<PerformanceMode, string> = {
  auto: 'Auto (this device)',
  low: 'Low — fastest',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra — best looking',
};

/** Accept settings saved by earlier versions ('saver', 'quality'). */
export function parsePerformanceMode(v: string | null): PerformanceMode {
  if (v === 'saver') return 'low';
  if (v === 'quality') return 'ultra';
  return (PERFORMANCE_MODES as readonly string[]).includes(v ?? '')
    ? (v as PerformanceMode)
    : 'auto';
}

export interface DeviceProfile {
  /** Highest ocean FFT resolution this device should render by default. */
  maxQuality: OceanQuality;
  /** Upper bound for the canvas pixel ratio. */
  maxPixelRatio: number;
  /** Human-readable reason, shown in the UI. */
  description: string;
  gpu: string;
  /** Software renderer (SwiftShader, llvmpipe, …). */
  software: boolean;
  /** Phone-sized touch device. */
  mobile: boolean;
}

const ORDER: OceanQuality[] = ['low', 'medium', 'high', 'ultra'];

export function minQuality(a: OceanQuality, b: OceanQuality): OceanQuality {
  return ORDER[Math.min(ORDER.indexOf(a), ORDER.indexOf(b))]!;
}

function gpuName(): string {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return 'none';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return 'unknown';
  }
}

let cached: DeviceProfile | null = null;

export function detectDeviceProfile(): DeviceProfile {
  if (cached) return cached;
  const gpu = gpuName();
  const g = gpu.toLowerCase();
  const forced = gfxForcedFull();
  const software = !forced && /swiftshader|llvmpipe|softpipe|software|basic render/.test(g);
  const coarse = !forced && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
  const smallScreen = Math.min(window.screen?.width ?? 1920, window.screen?.height ?? 1080) < 820;
  const mobile = coarse && smallScreen;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const integrated = /intel|uhd|iris|mali|adreno|powervr|apple gpu/.test(g) && !/apple m\d/.test(g);

  let profile: DeviceProfile;
  if (gpu === 'none') {
    profile = {
      maxQuality: 'low',
      maxPixelRatio: 1,
      description: 'No WebGL 2',
      gpu,
      software: false,
      mobile,
    };
  } else if (software) {
    profile = {
      maxQuality: 'low',
      maxPixelRatio: 1,
      description: 'Software rendering detected — using the lightest settings',
      gpu,
      software: true,
      mobile,
    };
  } else if (!forced && (mobile || memory <= 4 || cores <= 4)) {
    profile = {
      maxQuality: 'medium',
      maxPixelRatio: 1.5,
      description: 'Mobile or low-power device — balanced settings',
      gpu,
      software: false,
      mobile,
    };
  } else if (!forced && integrated) {
    profile = {
      maxQuality: 'high',
      maxPixelRatio: 1.5,
      description: 'Integrated graphics — high detail, moderate resolution',
      gpu,
      software: false,
      mobile,
    };
  } else {
    profile = {
      maxQuality: 'ultra',
      maxPixelRatio: 2,
      description: 'Dedicated graphics',
      gpu,
      software: false,
      mobile,
    };
  }
  cached = profile;
  return profile;
}

/**
 * Effective visual quality: in auto mode the experiment's request capped by what the device
 * handles; an explicit level is used as chosen.
 */
export function effectiveQuality(
  requested: OceanQuality,
  mode: PerformanceMode,
  profile: DeviceProfile,
): OceanQuality {
  if (mode === 'auto') return minQuality(requested, profile.maxQuality);
  return mode;
}

export interface GraphicsBudget {
  /** Cap on the canvas pixel ratio. */
  maxPixelRatio: number;
  /** Dynamic-resolution floor and frame-rate target. */
  minScale: number;
  targetFps: number;
}

/** Resolution budget of a graphics mode. */
export function graphicsBudget(mode: PerformanceMode, profile: DeviceProfile): GraphicsBudget {
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  switch (mode) {
    case 'low':
      return { maxPixelRatio: 1, minScale: 0.5, targetFps: 30 };
    case 'medium':
      return { maxPixelRatio: 1.25, minScale: 0.5, targetFps: 55 };
    case 'high':
      return { maxPixelRatio: Math.min(dpr, 1.75), minScale: 0.65, targetFps: 55 };
    case 'ultra':
      return { maxPixelRatio: Math.min(dpr, 2.5), minScale: 0.85, targetFps: 50 };
    default:
      return { maxPixelRatio: profile.maxPixelRatio, minScale: 0.5, targetFps: 55 };
  }
}

/**
 * Dynamic resolution controller: lowers the render scale when frames take too long and raises it
 * again (slowly) when there is headroom. Hysteresis avoids oscillation.
 */
export class ResolutionGovernor {
  scale = 1;
  private frames = 0;
  private elapsed = 0;
  private goodWindows = 0;

  constructor(
    public minScale = 0.5,
    public maxScale = 1,
    public targetFps = 55,
  ) {}

  /** Feed a frame duration [s]; returns true when the scale changed. */
  frame(dt: number): boolean {
    if (!(dt > 0) || dt > 0.5) return false;
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < 1 - 1e-6) return false;
    const fps = this.frames / this.elapsed;
    this.frames = 0;
    this.elapsed = 0;
    const before = this.scale;
    if (fps < this.targetFps * 0.85) {
      this.goodWindows = 0;
      this.scale = Math.max(this.minScale, this.scale * 0.85);
    } else if (fps > this.targetFps * 0.98) {
      if (++this.goodWindows >= 3 && this.scale < this.maxScale) {
        this.goodWindows = 0;
        this.scale = Math.min(this.maxScale, this.scale * 1.1);
      }
    } else {
      this.goodWindows = 0;
    }
    return Math.abs(this.scale - before) > 1e-6;
  }
}

/** Display preferences for the post chain (viewer preference, not experiment data). */
export type BloomPreference = 'auto' | 'on' | 'off';

export interface DisplaySettings {
  /** `auto` blooms on medium+ quality, but not on phones, software GPUs or low quality. */
  bloom: BloomPreference;
  grain: boolean;
  vignette: boolean;
  /** Temporal antialiasing of distant water; `auto` follows the same rule as bloom. */
  taa: BloomPreference;
  /** Rain and spray drops on the camera lens in storms. */
  lensDroplets: boolean;
  /** Frame-rate limit; `auto` caps to 30 fps on battery. */
  frameCap: FrameCap;
  /**
   * Cinematic underwater rendering (depth of field, denser life, richer light): for screenshots,
   * slow. Applies only while graphics run at Ultra (`cinematicAvailable`).
   */
  cinematic: boolean;
}

export const DEFAULT_DISPLAY: DisplaySettings = {
  bloom: 'auto',
  grain: false,
  vignette: false,
  taa: 'auto',
  lensDroplets: true,
  frameCap: 'auto',
  cinematic: false,
};

function preference(v: unknown, fallback: BloomPreference): BloomPreference {
  return v === 'on' || v === 'off' || v === 'auto' ? v : fallback;
}

/** Fill in defaults for missing or invalid saved values. */
export function sanitizeDisplay(raw: unknown): DisplaySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DISPLAY;
  return {
    bloom: preference(r.bloom, d.bloom),
    grain: typeof r.grain === 'boolean' ? r.grain : d.grain,
    vignette: typeof r.vignette === 'boolean' ? r.vignette : d.vignette,
    // Settings saved before TAA existed have no key: they read as auto.
    taa: preference(r.taa, d.taa),
    // Settings saved before the wet lens existed have no key: they read as on.
    lensDroplets: typeof r.lensDroplets === 'boolean' ? r.lensDroplets : d.lensDroplets,
    // Settings saved before the frame limiter existed have no key: they read as auto.
    frameCap: (FRAME_CAPS as readonly unknown[]).includes(r.frameCap)
      ? (r.frameCap as FrameCap)
      : d.frameCap,
    // Settings saved before the cinematic mode existed have no key: they read as off.
    cinematic: r.cinematic === true,
  };
}

/** Whether the Cinematic setting can take effect at this resolved quality. */
export function cinematicAvailable(quality: OceanQuality): boolean {
  return quality === 'ultra';
}

/**
 * Lowest render scale the dynamic-resolution governor may choose: full resolution while a
 * cinematic underwater shot is framed (`pinned`), the budget's floor otherwise.
 */
export function renderScaleFloor(budgetMin: number, pinned: boolean): number {
  return pinned ? 1 : budgetMin;
}

/** What the renderer should draw: resolves bloom and TAA `auto` against the device and quality. */
export function resolvePostSettings(
  display: DisplaySettings,
  quality: OceanQuality,
  profile: Pick<DeviceProfile, 'software' | 'mobile'>,
): PostSettings {
  // Both cost a full-screen pass or two: worth it on a real desktop GPU at medium quality and up.
  const capable =
    (quality === 'medium' || quality === 'high' || quality === 'ultra') &&
    !profile.software &&
    !profile.mobile;
  const resolve = (p: BloomPreference) => (p === 'auto' ? capable : p === 'on');
  return {
    bloom: resolve(display.bloom),
    grain: display.grain,
    vignette: display.vignette,
    taa: resolve(display.taa),
    lens: display.lensDroplets,
    cinematic: display.cinematic && cinematicAvailable(quality),
  };
}
