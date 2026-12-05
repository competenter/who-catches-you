// The only colours in the game. Two-ink risograph look: ink + coral carry most of the
// picture, teal and mustard are accents (catcher cues, landing results).
//
// This file is also read by scripts/cutout.ts (Node strips the types), which snaps
// generated art to these same colours. Keep it free of imports.

export const PALETTE = {
  paper: 0xf4ebdd, // background
  ink: 0x232b45, // outlines, walls, dark shapes
  coral: 0xee6352, // the player, soft catchers, a failed landing; printed as a separate, slightly offset pass
  teal: 0x1b8a8f, // springy catchers, a soft landing
  mustard: 0xf2b544, // sideways catchers, a rough landing
} as const;

export type PaletteName = keyof typeof PALETTE;

export const PALETTE_NAMES = Object.keys(PALETTE) as PaletteName[];

/** '#rrggbb' for CSS and Phaser text styles. */
export function css(name: PaletteName): string {
  return '#' + PALETTE[name].toString(16).padStart(6, '0');
}

/** [r, g, b] in 0-255. */
export function rgb255(name: PaletteName): [number, number, number] {
  const v = PALETTE[name];
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}
