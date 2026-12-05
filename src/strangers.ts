import { TUNING as T, type ProfileName } from './tuning';
import type { CatcherDef } from './catchers';

/**
 * One stranger in the climb.
 *
 * - floor: 1 = ground floor. Where you meet them, and where their window (and catcher) is.
 * - side:  which wall their window is in. They wait on that side of the floor.
 * - type:  soft = a baker, springy = a blacksmith, sideways = a kid. Also their catcher profile,
 *          and how you help them (src/help.ts).
 *
 * Plain data; each level (src/levels.ts) has its own list.
 */
export interface StrangerDef {
  floor: number;
  side: 'left' | 'right';
  type: ProfileName;
}

/**
 * The catcher a helped stranger becomes in the fall: same floor and wall, profile from their type.
 * reach: fraction of the shaft it covers (the tutorial passes a longer one).
 */
export function strangerCatcher(s: StrangerDef, reachFraction: number = T.CATCHER_REACH): CatcherDef {
  const reach = Math.min(reachFraction, 0.49);
  return { floor: s.floor, x: s.side === 'left' ? reach : 1 - reach, profile: s.type };
}
