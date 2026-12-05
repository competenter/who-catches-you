import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';

const MAX_POINTS = 240;

/**
 * Mode B visual: a trail behind the player along its recent path.
 * Its length and brightness show the current fall energy.
 */
export class EnergyTrail {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly pts: { x: number; y: number }[] = [];

  constructor(scene: Phaser.Scene) {
    this.gfx = scene.add.graphics().setDepth(8);
  }

  record(x: number, y: number): void {
    const last = this.pts[this.pts.length - 1];
    if (last && Math.hypot(x - last.x, y - last.y) < 2) return;
    this.pts.push({ x, y });
    if (this.pts.length > MAX_POINTS) this.pts.shift();
  }

  draw(energy: number, x: number, y: number): void {
    const g = this.gfx;
    g.clear();
    const length = Math.min(energy * T.MOMENTUM_TRAIL_PX_PER_ENERGY, T.MOMENTUM_TRAIL_MAX_PX);
    if (length < 1 || this.pts.length === 0) return;

    const danger = Phaser.Math.Clamp(energy / T.MOMENTUM_ROUGH_LANDING_MAX, 0, 1);
    const alpha = T.MOMENTUM_TRAIL_ALPHA_MIN + (T.MOMENTUM_TRAIL_ALPHA_MAX - T.MOMENTUM_TRAIL_ALPHA_MIN) * danger;
    // Warmth in palette steps, matching the landing colours: teal while a landing would still
    // be soft, mustard once it would be rough, coral at the fail threshold.
    const color =
      energy < T.MOMENTUM_SOFT_LANDING_MAX ? PALETTE.teal : energy < T.MOMENTUM_ROUGH_LANDING_MAX ? PALETTE.mustard : PALETTE.coral;

    // Walk back from the player along the recorded path until the trail length is used up.
    let travelled = 0;
    let ax = x;
    let ay = y;
    for (let i = this.pts.length - 1; i >= 0 && travelled < length; i--) {
      const p = this.pts[i]!;
      let bx = p.x;
      let by = p.y;
      let seg = Math.hypot(bx - ax, by - ay);
      if (seg < 0.01) continue;
      if (travelled + seg > length) {
        const k = (length - travelled) / seg;
        bx = ax + (bx - ax) * k;
        by = ay + (by - ay) * k;
        seg = length - travelled;
      }
      const f = travelled / length;
      g.lineStyle(Math.max(1, T.MOMENTUM_TRAIL_WIDTH * (1 - f)), color, alpha * (1 - f));
      g.lineBetween(ax, ay, bx, by);
      travelled += seg;
      ax = bx;
      ay = by;
    }
  }
}
