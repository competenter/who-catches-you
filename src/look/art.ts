import type Phaser from 'phaser';
import artUrls from 'virtual:art';
import { TUNING as T } from '../tuning';

/**
 * Sprite pipeline. public/art/manifest.json maps these keys to files; the Vite plugin
 * reports which files exist. A key with a file is drawn as a sprite at its own display height
 * from the Art section of tuning.ts, pinned to its hitbox by an anchor (see placeArt);
 * otherwise the riso shape is drawn. Art never changes a hitbox.
 */
export const ART_KEYS = [
  'player',
  'catcher_soft',
  'catcher_springy',
  'catcher_sideways',
  'wall_tile',
  'window',
  'background',
] as const;

export type ArtKey = (typeof ART_KEYS)[number];

export function artTexture(key: ArtKey): string {
  return 'art:' + key;
}

let warned = false;

/** Queue every existing art file. Already-loaded textures are skipped, so restarts are instant. */
export function preloadArt(scene: Phaser.Scene): void {
  if (import.meta.env.DEV && !warned) {
    warned = true;
    const unknown = Object.keys(artUrls).filter((k) => !(ART_KEYS as readonly string[]).includes(k));
    const missing = ART_KEYS.filter((k) => !(k in artUrls));
    if (unknown.length) console.warn('[art] manifest keys the game does not use:', unknown);
    if (missing.length) console.warn('[art] keys missing from public/art/manifest.json:', missing);
  }
  for (const key of ART_KEYS) {
    const url = artUrls[key];
    if (url && !scene.textures.exists(artTexture(key))) scene.load.image(artTexture(key), url);
  }
  scene.load.on('loaderror', (file: Phaser.Loader.File) => {
    console.warn(`[art] could not load ${file.src}; drawing the riso shape instead`);
  });
}

export function hasArt(scene: Phaser.Scene, key: ArtKey): boolean {
  return scene.textures.exists(artTexture(key));
}

/**
 * Drawn height (px) of the art keys that sit on a hitbox. wall_tile and background have no
 * hitbox: they are scaled to the wall width and the canvas width instead.
 */
export function artHeight(key: ArtKey): number {
  switch (key) {
    case 'player':
      return T.ART_PLAYER_HEIGHT;
    case 'catcher_soft':
      return T.ART_CATCHER_SOFT_HEIGHT;
    case 'catcher_springy':
      return T.ART_CATCHER_SPRINGY_HEIGHT;
    case 'catcher_sideways':
      return T.ART_CATCHER_SIDEWAYS_HEIGHT;
    case 'window':
      return T.ART_WINDOW_HEIGHT;
    default:
      return 0;
  }
}

/**
 * Where an image is pinned to its box:
 * - feet: bottom centre (player, strangers)
 * - wall-left / wall-right: top corner against the wall on that side (catchers; the top edge
 *   is the landing surface). wall-right also mirrors the image, since catcher art is drawn
 *   with its wall end on the left.
 * - center: centred both ways (windows)
 */
export type ArtAnchor = 'feet' | 'wall-left' | 'wall-right' | 'center';

/**
 * Image drawn `height` px tall (width keeps its proportions), pinned to the local box
 * (x, y, w, h) by `anchor`. It may spill out of the box: the box is the hitbox, the art is
 * only how it looks.
 */
export function placeArt(
  scene: Phaser.Scene,
  key: ArtKey,
  x: number,
  y: number,
  w: number,
  h: number,
  anchor: ArtAnchor,
  height: number = artHeight(key),
): Phaser.GameObjects.Image {
  const img = scene.add.image(0, 0, artTexture(key));
  img.setScale(Math.max(1, height) / img.height);
  switch (anchor) {
    case 'feet':
      img.setOrigin(0.5, 1).setPosition(x + w / 2, y + h);
      break;
    case 'wall-left':
      img.setOrigin(0, 0).setPosition(x, y);
      break;
    case 'wall-right':
      img.setOrigin(1, 0).setPosition(x + w, y).setFlipX(true);
      break;
    case 'center':
      img.setOrigin(0.5, 0.5).setPosition(x + w / 2, y + h / 2);
      break;
  }
  return img;
}
