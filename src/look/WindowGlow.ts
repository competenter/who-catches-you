import type Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { archPts, seedFor, wobble } from './sketch';
import type { TowerView } from './TowerView';
import { flashesOn } from '../comfort';

/**
 * A glowing outline, in the stranger's colour, around the side-wall window of everyone you
 * helped. It lights up the moment they're helped (in the climb), carries over into the fall, and
 * goes out with a burst when that stranger catches you. `boost` (0-1) makes every glow pulse
 * harder, for the slow first fall.
 */

interface Glow {
  floor: number;
  /** -1 = window in the left wall, 1 = right wall. */
  side: -1 | 1;
  color: number;
  /** Wall time (s) it was released by a catch; it bursts outward, then is removed. */
  releasedAt: number | null;
}

const PAD = 5;
const BURST_S = 0.45;
const BURST_GROW = 34;

export class WindowGlow {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly glows: Glow[] = [];

  constructor(scene: Phaser.Scene, private readonly tower: TowerView) {
    this.gfx = scene.add.graphics().setDepth(-6);
  }

  /** Put every glow out at once (the home screen's loop starts over). */
  clear(): void {
    this.glows.length = 0;
  }

  add(floor: number, side: -1 | 1, color: number): void {
    this.glows.push({ floor, side, color, releasedAt: null });
  }

  /** The stranger at this window just caught you: the glow bursts and goes out. */
  release(floor: number, side: -1 | 1, timeSec: number): void {
    const g = this.glows.find((x) => x.floor === floor && x.side === side && x.releasedAt === null);
    if (g) g.releasedAt = timeSec;
  }

  /**
   * timeSec: wall time. lineScale: multiplies line widths (pass 1 / camera zoom so the glow
   * still reads when the camera pulls back).
   */
  draw(view: Phaser.Geom.Rectangle, frame: number, timeSec: number, boost: number, lineScale = 1): void {
    const g = this.gfx.clear();
    for (let i = this.glows.length - 1; i >= 0; i--) {
      const glow = this.glows[i]!;
      const box = this.tower.recesses(glow.floor)[glow.side === -1 ? 0 : 1];
      if (!box) continue;
      const [bx, by, bw, bh] = box;
      let pad = PAD;
      let width = T.WINDOW_GLOW_WIDTH;
      if (glow.releasedAt !== null) {
        const k = (timeSec - glow.releasedAt) / BURST_S;
        if (k >= 1) {
          this.glows.splice(i, 1);
          continue;
        }
        pad += BURST_GROW * k;
        width *= 1 - k;
      } else {
        // Each window pulses a little out of step with the others; boost makes it bigger and faster.
        const hz = T.WINDOW_GLOW_PULSE_HZ * (1 + boost);
        // With reduced flashing the glow holds steady.
        const pulse = flashesOn() ? 0.5 + 0.5 * Math.sin((timeSec * hz + glow.floor * 0.13) * Math.PI * 2) : 0.5;
        width *= 1 + (0.25 + 0.9 * boost) * pulse;
        pad += boost * 8 * pulse;
      }
      if (by + bh + pad < view.top - 40 || by - pad > view.bottom + 40) continue;
      const pts = wobble(archPts(bx - pad, by - pad, bw + pad * 2, bh + pad * 2), seedFor(940 + glow.floor * 2 + glow.side, frame), true, T.BOIL_AMOUNT);
      const w = width * lineScale;
      // Halo (dots under the riso pass), then the ink edge, then the colour on top.
      g.lineStyle(w * 2.6, glow.color, 0.3).strokePoints(pts, true);
      g.lineStyle(w + 3 * lineScale, PALETTE.ink, 1).strokePoints(pts, true);
      g.lineStyle(w, glow.color, 1).strokePoints(pts, true);
    }
  }
}
