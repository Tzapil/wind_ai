import { gameTimeOf } from '@poputnogo-vetra/core';

const NIGHT_ALPHA = 0.45;

/** Fades in from 20:00 to 21:00 and out from 05:00 to 06:00. */
export function nightOpacity(tick: number): number {
  const { hour, minute } = gameTimeOf(tick);
  const time = hour + minute / 60;
  if (time >= 21 || time < 5) return NIGHT_ALPHA;
  if (time >= 20) return NIGHT_ALPHA * (time - 20);
  if (time < 6) return NIGHT_ALPHA * (6 - time);
  return 0;
}
