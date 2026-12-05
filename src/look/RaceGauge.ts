import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { ellipsePts, inkLine, inkShape, rectPts, seedFor, type Pt } from './sketch';
import { drawFlag } from './TowerView';

/**
 * The race at a glance: a thin tower on an ink strip at the right edge of the screen (over the
 * right wall), with the roof flag on top, a little player riding it and the crack climbing up it.
 * The crack's tip glows coral, and the glow grows and quickens as it closes in on the player.
 * Fixed to the screen. Drawn in solid colours only (no tints), so the dither doesn't crawl
 * when the camera moves.
 */

const BAR_W = 12;
const BACK_W = 30; // ink strip behind the column, so it reads as its own instrument over the wall

export class RaceGauge {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private alpha = 0;
  private t = 0;
  private readonly x = GAME_SIZE.width - 30;
  private readonly top = 150;
  private readonly bottom = GAME_SIZE.height * 0.76;

  constructor(scene: Phaser.Scene, private readonly floors: number) {
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(22).setAlpha(0);
  }

  private yAt(f01: number): number {
    return this.bottom - Phaser.Math.Clamp(f01, 0, 1) * (this.bottom - this.top);
  }

  /** How close the crack is to the player: 0 = far (GAUGE_WARN of the tower or more below), 1 = level. */
  static danger(player01: number, crack01: number): number {
    const gap = player01 - crack01;
    return Phaser.Math.Clamp(1 - gap / Math.max(0.01, T.GAUGE_WARN), 0, 1);
  }

  /**
   * player01 and crack01: heights from the ground (0) to the roof (1). Runs on wall time.
   * shown fades it in or out.
   */
  update(dtSec: number, shown: boolean, player01: number, crack01: number, frame: number): void {
    this.alpha += ((shown ? 1 : 0) - this.alpha) * (1 - Math.exp(-5 * dtSec));
    this.gfx.setAlpha(this.alpha).setVisible(this.alpha > 0.02);
    if (this.alpha <= 0.02) return;

    const g = this.gfx.clear();
    const s = (k: number) => seedFor(880 + k, frame);
    const danger = RaceGauge.danger(player01, crack01);
    // The pulse speeds up as the crack closes in.
    this.t += dtSec * (1.5 + 5 * danger);
    const x = this.x;
    const top = this.top;
    const bottom = this.bottom;

    // An ink strip with the goal flag on top, a paper column, a notch per floor.
    inkShape(g, rectPts(x - BACK_W / 2, top - 64, BACK_W, bottom - top + 80), s(5), { fill: PALETTE.ink, line: null });
    drawFlag(g, x - 7, top - 6, 0.5, frame, 890);
    inkShape(g, rectPts(x - BAR_W / 2, top, BAR_W, bottom - top), s(0), { fill: PALETTE.paper, line: null });
    for (let f = 1; f < this.floors; f++) {
      const y = this.yAt(f / this.floors);
      g.lineStyle(2, PALETTE.ink, 1).lineBetween(x - BAR_W / 2, y, x - BAR_W / 2 + 4, y);
    }

    // The crack: coral up to the tip inside the column, an ink zigzag, a glowing tip.
    const cy = this.yAt(crack01);
    if (crack01 > 0) {
      g.fillStyle(PALETTE.coral, 1).fillRect(x - BAR_W / 2 + 2, cy, BAR_W - 4, bottom - cy - 1);
      const zig: Pt[] = [];
      for (let y = bottom - 2, i = 0; y > cy; y -= 12, i++) zig.push({ x: x + (i % 2 ? 2.5 : -2.5), y });
      zig.push({ x, y: cy });
      if (zig.length >= 2) inkLine(g, zig, s(2), 2);
      if (danger > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(this.t * Math.PI * 2);
        const r = 8 + danger * (8 + 8 * pulse);
        g.lineStyle(2 + 4 * danger * pulse, PALETTE.coral, 1).strokePoints(ellipsePts(x, cy, r, r, 18), true);
      }
      inkShape(g, ellipsePts(x, cy, 7, 7, 10), s(3), { fill: PALETTE.coral, lineWidth: 2 });
    }

    // The player: a coral body with eyes riding on the column, feet at their height.
    const py = this.yAt(player01);
    inkShape(g, rectPts(x - 9, py - 22, 18, 22), s(4), { fill: PALETTE.coral, line: PALETTE.paper, lineWidth: 2 });
    for (const side of [-1, 1]) g.fillStyle(PALETTE.ink, 1).fillCircle(x + side * 4, py - 14, 2);
  }
}
