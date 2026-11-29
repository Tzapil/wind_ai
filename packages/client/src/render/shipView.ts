import type { ShipState } from '@poputnogo-vetra/core';

export type ShipPose = Pick<ShipState, 'x' | 'y' | 'heading'>;

const SNAPSHOT_MS = 100;

/** Converts presentation time into a bounded fraction of one simulation tick. */
export function shipInterpolationAlpha(
  elapsedMs: number,
  timeScale: 1 | 2 | 4 | 16 | 64,
): number {
  return Math.max(0, Math.min(1, elapsedMs / (SNAPSHOT_MS / timeScale)));
}

/** Interpolates position and compass heading along the shortest turn. */
export function interpolateShip(
  previous: ShipPose,
  current: ShipPose,
  alpha: number,
): ShipPose {
  const t = Math.max(0, Math.min(1, alpha));
  const turn = ((current.heading - previous.heading + 540) % 360) - 180;
  return {
    x: previous.x + (current.x - previous.x) * t,
    y: previous.y + (current.y - previous.y) * t,
    heading: (((previous.heading + turn * t) % 360) + 360) % 360,
  };
}

/** Keeps the most recent distinct snapshot positions for the wake. */
export function appendWake(
  points: readonly Pick<ShipPose, 'x' | 'y'>[],
  position: Pick<ShipPose, 'x' | 'y'>,
  limit = 60,
): Pick<ShipPose, 'x' | 'y'>[] {
  const last = points.at(-1);
  if (last?.x === position.x && last.y === position.y) return [...points];
  return [...points, { x: position.x, y: position.y }].slice(-limit);
}
