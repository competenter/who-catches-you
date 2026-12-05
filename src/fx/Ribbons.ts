import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';

/** Placeholder stranger colours, from the palette: each catcher who holds on adds the next one. */
const RIBBON_COLORS = [PALETTE.teal, PALETTE.mustard, PALETTE.coral, PALETTE.ink];

interface Ribbon {
  color: number;
  phase: number;
  dirX: number;
  dirY: number;
  /** 0 → 1 as the ribbon unfurls after being tied. */
  grow: number;
}

/**
 * Mode A visual: one ribbon per catch, tied to the player for the rest of the fall.
 * Ribbons trail opposite to the player's motion and flutter faster and wider with speed.
 */
export class Ribbons {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly list: Ribbon[] = [];
  private wave = 0; // accumulated flutter phase (radians)

  constructor(private readonly scene: Phaser.Scene) {
    this.gfx = scene.add.graphics().setDepth(9); // just behind the player
  }

  get count(): number {
    return this.list.length;
  }

  tie(vx: number, vy: number): void {
    const [dx, dy] = this.targetDir(vx, vy, this.list.length);
    const r: Ribbon = {
      color: RIBBON_COLORS[this.list.length % RIBBON_COLORS.length]!,
      phase: Math.random() * Math.PI * 2,
      dirX: dx,
      dirY: dy,
      grow: 0,
    };
    this.list.push(r);
    this.scene.tweens.add({ targets: r, grow: 1, duration: T.RIBBON_TIE_MS, ease: 'Back.Out' });
  }

  /** Direction a ribbon wants to point: behind the motion, or drooping when nearly still. */
  private targetDir(vx: number, vy: number, index: number): [number, number] {
    const speed = Math.hypot(vx, vy);
    if (speed > 40) return [-vx / speed, -vy / speed];
    const spread = (index % 2 === 0 ? 1 : -1) * (0.4 + 0.15 * index);
    const len = Math.hypot(spread, 1);
    return [spread / len, 1 / len];
  }

  update(dt: number, frozen: boolean, x: number, y: number, vx: number, vy: number): void {
    const g = this.gfx;
    g.clear();
    if (this.list.length === 0) return;

    const speed01 = Phaser.Math.Clamp(Math.hypot(vx, vy) / T.TERMINAL_VELOCITY, 0, 1);
    const amp = T.RIBBON_IDLE_AMP + (T.RIBBON_FLUTTER_AMP - T.RIBBON_IDLE_AMP) * speed01;
    const hz = T.RIBBON_FLUTTER_HZ_MIN + (T.RIBBON_FLUTTER_HZ_MAX - T.RIBBON_FLUTTER_HZ_MIN) * speed01;
    if (!frozen) this.wave += hz * Math.PI * 2 * dt;
    const swing = frozen ? 0 : 1 - Math.exp(-T.RIBBON_SWING * dt);
    const n = Math.max(2, Math.round(T.RIBBON_SEGMENTS));

    this.list.forEach((r, i) => {
      const [tx, ty] = this.targetDir(vx, vy, i);
      r.dirX += (tx - r.dirX) * swing;
      r.dirY += (ty - r.dirY) * swing;
      const dl = Math.hypot(r.dirX, r.dirY) || 1;
      r.dirX /= dl;
      r.dirY /= dl;
      const px = -r.dirY; // perpendicular, for the flutter
      const py = r.dirX;

      const ax = x + (i - (this.list.length - 1) / 2) * 3;
      const len = T.RIBBON_LENGTH * r.grow;
      let prevX = ax;
      let prevY = y;
      for (let s = 1; s <= n; s++) {
        const t = s / n;
        const off = Math.sin(this.wave - s * 0.8 + r.phase) * amp * t;
        const cx = ax + r.dirX * len * t + px * off;
        const cy = y + r.dirY * len * t + py * off;
        g.lineStyle(Math.max(1, T.RIBBON_WIDTH * (1 - 0.7 * t)), r.color, 0.95);
        g.lineBetween(prevX, prevY, cx, cy);
        prevX = cx;
        prevY = cy;
      }
    });
  }
}
