import type Phaser from 'phaser';
import { PALETTE } from '../palette';
import { inkLine, inkShape, seedFor, type Pt } from './sketch';
import { roundRectPts } from './views';
import { IconButton, iconPt } from './IconButton';
import { comfort, onComfort, updateComfort } from '../comfort';

/** A coral slash across an icon: that effect is turned down. */
function drawSlash(g: Phaser.GameObjects.Graphics, s: number, id: number, frame: number): void {
  inkLine(g, [iconPt(s, -0.34, 0.34), iconPt(s, 0.34, -0.34)], seedFor(id, frame), 4.5, PALETTE.paper);
  inkLine(g, [iconPt(s, -0.32, 0.32), iconPt(s, 0.32, -0.32)], seedFor(id + 1, frame), 3.5, PALETTE.coral);
}

/** Screen shake: a little screen with motion lines either side. */
function drawShakeIcon(g: Phaser.GameObjects.Graphics, s: number, id: number, frame: number, calm: boolean): void {
  const p = (x: number, y: number): Pt => iconPt(s, x, y);
  const tl = p(-0.17, -0.2);
  inkShape(g, roundRectPts(tl.x, tl.y, 0.34 * s, 0.4 * s, 3, 3), seedFor(id, frame), { fill: PALETTE.teal, lineWidth: 2.5 });
  for (const [i, side] of [-1, 1].entries()) {
    inkLine(g, [p(side * 0.26, -0.14), p(side * 0.34, -0.06), p(side * 0.26, 0.02), p(side * 0.34, 0.1)], seedFor(id + 1 + i, frame), 2.5);
  }
  if (calm) drawSlash(g, s, id + 5, frame);
}

/** Flashing: a burst. */
function drawFlashIcon(g: Phaser.GameObjects.Graphics, s: number, id: number, frame: number, calm: boolean): void {
  const pts: Pt[] = [];
  for (let i = 0; i < 16; i++) {
    const r = i % 2 === 0 ? 0.32 : 0.14;
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    pts.push(iconPt(s, Math.cos(a) * r, Math.sin(a) * r));
  }
  inkShape(g, pts, seedFor(id, frame), { fill: PALETTE.mustard, lineWidth: 2.5 });
  if (calm) drawSlash(g, s, id + 5, frame);
}

/**
 * The home page's comfort toggles, a column of two icon buttons under the sound card: screen
 * shake and flashing. A coral slash over the icon means that effect is turned down. Mouse only.
 */
export class ComfortControls {
  private readonly buttons: IconButton[];

  constructor(scene: Phaser.Scene, x: number, y: number) {
    const shake = new IconButton(
      scene,
      x,
      y,
      40,
      (g, s, id, frame) => drawShakeIcon(g, s, id, frame, comfort().calmShake),
      () => updateComfort({ calmShake: !comfort().calmShake }),
    );
    const flash = new IconButton(
      scene,
      x,
      y + 54,
      40,
      (g, s, id, frame) => drawFlashIcon(g, s, id, frame, comfort().calmFlash),
      () => updateComfort({ calmFlash: !comfort().calmFlash }),
    );
    this.buttons = [shake, flash];
    const off = onComfort(() => this.buttons.forEach((b) => b.invalidate()));
    scene.events.once('shutdown', off);
  }

  update(dtSec: number, frame: number, boiled: boolean): void {
    for (const b of this.buttons) b.update(dtSec, frame, boiled);
  }
}
