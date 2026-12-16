/**
 * One step of the renderer's wall clock between frames drawn at `lastAt` and `now` [ms,
 * performance.now()]. `dt` [s] is capped at 0.1 s so a stall (a hidden tab, a slow frame) does
 * not throw the scenery forward; `gap` [s] is the real time passed, for fades that must end on
 * time however slowly frames come. The first frame (`lastAt` 0), a clock running backwards or
 * a time that is not a number measures nothing.
 */
export function wallStep(lastAt: number, now: number): { dt: number; gap: number } {
  const gap = lastAt > 0 && Number.isFinite(now) && now > lastAt ? (now - lastAt) / 1000 : 0;
  return { dt: Math.min(0.1, gap), gap };
}
