import type { ZzfxParams } from './zzfx';

/**
 * Every sound effect, as a ZzFX parameter list (see zzfx.ts for the order). Paste a list into
 * https://killedbyapixel.github.io/ZzFX/ to hear and reshape it, then paste it back.
 *
 * `variants`: how many takes are rendered (ZzFX's randomness makes each one slightly different)
 * so sounds that repeat a lot, like footsteps, don't sound like a loop.
 */
export interface SoundDef {
  zzfx: ZzfxParams;
  variants?: number;
}

const S = <T extends Record<string, SoundDef>>(defs: T): T => defs;

export const SOUNDS = S({
  // Climb
  step: { zzfx: [0.9, 0.25, 140, 0, 0.005, 0.05, 4, 1, -2, , , , , 0.5, , , , 0.6, 0.01, , -650], variants: 4 }, // a soft scuff on the floor
  rung: { zzfx: [0.8, 0.15, 620, 0, 0.004, 0.07, 1, 1, -8, , , , , 0.2, , , , 0.7, 0.01, , -3000], variants: 3 }, // a hollow tap on a ladder rung
  helpDone: { zzfx: [1.2, 0, 523, 0.004, 0.06, 0.7, 0, 1.6, , , , , , , , , 0.14, 0.55, 0.06] }, // one bell of the warm chime (played as a rising triad)
  breadRoll: { zzfx: [0.7, 0.05, 260, 0.01, 0.08, 0.25, 4, 1, -1, , , , , 0.4, , , , 0.6, 0.03, , -900] }, // the loaf tumbles out and rolls away
  pickup: { zzfx: [0.7, 0, 700, 0.005, 0.03, 0.08, 1, 1.5, 6, , , , , , , , , 0.7] }, // you scoop up the bread
  hammer: { zzfx: [0.8, 0.08, 1300, 0, 0.01, 0.12, 3, 2, , , , , , 0.3, , , , 0.6, 0.01, , 1800], variants: 3 }, // a hammer blow on the anvil
  ringHit: { zzfx: [0.8, 0, 990, 0.002, 0.04, 0.16, 1, 1.4, , , 300, 0.04, , , , , , 0.8] }, // the needle in the zone: a bright ding
  ringMiss: { zzfx: [0.6, 0.05, 140, 0.004, 0.06, 0.14, 2, 1, -6, , , , , 0.3, , , , 0.7] }, // a dull buzz, the needle springs back
  crushed: { zzfx: [1.6, 0.1, 220, 0.02, 0.5, 1.1, 4, 1, -0.2, , , , 0.09, 0.8, , , , 0.7, 0.1, 0.6, -1200] }, // the tower comes down on you
  crushedBoom: { zzfx: [1.2, 0, 120, 0, 0.12, 0.7, 2, 1, -3, , , , , 0.4, , , , 0.6, 0.04, , -700] }, // the low drop under it

  // Fall
  collapse: { zzfx: [1.3, 0.1, 200, 0.15, 0.55, 0.4, 4, 1, -0.1, , , , 0.07, 0.6, , , , 0.8, 0.1, 0.5, -900] }, // the roof groans and crumbles
  roofBreak: { zzfx: [1.5, 0.1, 300, 0, 0.1, 0.8, 4, 1, -2, , , , , 0.8, , , , 0.6, 0.05, , -1800] }, // the roof gives way
  thump: { zzfx: [1, 0.1, 240, 0, 0.01, 0.09, 4, 1, -3, , , , , 0.3, , , , 0.7, 0.01, , -1000], variants: 3 }, // under every catch, louder when faster
  catchSoft: { zzfx: [1.6, 0.1, 180, 0.012, 0.03, 0.22, 4, 1, -0.4, , , , , 0.3, , , , 0.6, 0.04, , -560], variants: 2 }, // a pillowy puff
  catchSpringy: { zzfx: [0.7, 0.03, 150, 0.004, 0.16, 0.32, 0, 1, 4, , , , 0.065, , , , , 0.85, 0.02, 0.4], variants: 2 }, // boing-oing-oing
  catchSideways: { zzfx: [0.8, 0.05, 420, 0.06, 0.06, 0.26, 4, 1, 3, , , , , 0.5, , , , 0.8, , , 1100], variants: 2 }, // a whoosh across the shaft
  landSoft: { zzfx: [1, 0.05, 260, 0.01, 0.04, 0.3, 4, 1, -0.5, , , , , 0.2, , , , 0.6, 0.03, , -800] }, // a cushioned touchdown
  landRough: { zzfx: [1.3, 0.05, 200, 0, 0.06, 0.32, 4, 1, -1, , , , , 0.4, , , , 0.7, 0.02, , -1200] }, // a hard bump
  landFail: { zzfx: [1.6, 0.05, 220, 0, 0.14, 0.75, 4, 1, -0.5, , , , , 0.9, , , , 0.6, 0.05, , -1600] }, // a crash
  landFailBoom: { zzfx: [1, 0, 200, 0, 0.1, 0.55, 2, 1, -6, , , , , 0.3, , , , 0.6, 0.03, , -1000] }, // the falling "bwomp" under the crash

  // Menus
  click: { zzfx: [0.7, 0, 880, 0, 0.004, 0.045, 1, 1, , , 440, 0.02, , , , , , 0.8] }, // a button is picked
  select: { zzfx: [0.35, 0, 660, 0, 0.002, 0.03, 0, 1, , , , , , , , , , 0.8] }, // the selection moves

  // Loops (one noise bed; the engine filters it into wind and the crack's rumble)
  noiseBed: { zzfx: [1.4, 0, 400, 0, 2, 0, 4, 1, , , , , , 1] },
});

export type SfxName = Exclude<keyof typeof SOUNDS, 'noiseBed'>;
