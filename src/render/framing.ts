/**
 * Orbit distance [m] that frames a fleet whose longest ship is `maxLength` metres, in air with
 * the given visibility [m]. In clear air 2.4 ship lengths; in rain or fog no farther than half
 * the visibility, where the ship still stands out, but never inside the ship itself.
 */
export function framingRadius(maxLength: number, visibility: number): number {
  const clear = Math.min(Math.max(maxLength * 2.4, 28), 700);
  return Math.min(clear, Math.max(0.5 * visibility, 0.7 * maxLength, 28));
}
