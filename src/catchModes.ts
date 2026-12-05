/**
 * How catches add up over the fall (TUNING.CATCH_MODE). This is an open design question:
 * the modes exist side by side so they can be compared in play.
 */
export const CatchMode = {
  /** Memoryless: only instant speed at landing counts, so the last catch decides. */
  Memoryless: 0,
  /** A: each catch permanently lowers terminal velocity; shown as ribbons tied to the player. */
  Held: 1,
  /** B: fall energy builds per floor dropped, catches drain it, landing judged on energy; shown as a trail. */
  Momentum: 2,
} as const;

export type CatchModeId = (typeof CatchMode)[keyof typeof CatchMode];

export const CATCH_MODE_LABELS: Record<CatchModeId, string> = {
  0: '0 memoryless',
  1: 'A held',
  2: 'B momentum',
};

export const CATCH_MODE_COUNT = 3;

export function currentMode(raw: number): CatchModeId {
  const m = Math.round(raw);
  return (m >= 0 && m < CATCH_MODE_COUNT ? m : 0) as CatchModeId;
}
