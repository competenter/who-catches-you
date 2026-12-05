import type { ProfileName } from './tuning';

/**
 * One stranger who waits at a window to catch the player.
 *
 * - floor:   1 = ground floor, TUNING.FLOOR_COUNT = top floor. Floors outside that range are skipped.
 * - x:       how far the catcher reaches across the shaft, 0 = left wall, 1 = right wall.
 *            Below 0.5 it sticks out of the left wall and its tip is at x; 0.5 or above it
 *            sticks out of the right wall.
 * - profile: which entry of PROFILES in tuning.ts sets its bounce.
 *
 * The climb will build this array later, so keep it plain data.
 */
export interface CatcherDef {
  floor: number;
  x: number;
  profile: ProfileName;
}

/** Hard-coded placeholder set: alternating walls so you have to steer between them. */
export const CATCHERS: CatcherDef[] = [
  { floor: 11, x: 0.32, profile: 'springy' },
  { floor: 9, x: 0.7, profile: 'sideways' },
  { floor: 7, x: 0.3, profile: 'soft' },
  { floor: 6, x: 0.66, profile: 'springy' },
  { floor: 4, x: 0.3, profile: 'sideways' },
  { floor: 2, x: 0.7, profile: 'soft' },
];
