import type { Environment } from '../schema/experiment';

/** World-frame velocity of the uniform surface current (bearing is the direction it flows to). */
export function currentVelocity(env: Environment): { x: number; y: number } {
  const u = env.currentSpeed ?? 0;
  if (!(u > 0)) return { x: 0, y: 0 };
  const az = ((env.currentDirectionDeg ?? 0) * Math.PI) / 180;
  return { x: u * Math.sin(az), y: u * Math.cos(az) };
}
