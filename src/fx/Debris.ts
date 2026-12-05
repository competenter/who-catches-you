import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { inkShape, rectPts, seedFor } from '../look/sketch';

interface Chunk {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  vx: number;
  vy: number;
  spin: number;
}

/** Falling ink chunks for the climb: dust while the tower trembles, rubble when it falls in. */
export class Debris {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly list: Chunk[] = [];
  private nextId = 0;

  constructor(scene: Phaser.Scene, private readonly floorY: number, depth = 12) {
    this.gfx = scene.add.graphics().setDepth(depth);
  }

  add(x: number, y: number, w: number, h: number, vx = 0, vy = 0): void {
    this.list.push({ id: this.nextId++, x, y, w, h, rotation: Math.random() * Math.PI, vx, vy, spin: Phaser.Math.FloatBetween(-6, 6) });
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i]!;
      d.vy = Math.min(d.vy + T.GRAVITY * dt, T.TERMINAL_VELOCITY * 1.3);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.rotation += d.spin * dt;
      if (d.y > this.floorY + 40) this.list.splice(i, 1);
    }
  }

  draw(frame: number, view: Phaser.Geom.Rectangle): void {
    const g = this.gfx.clear();
    for (const d of this.list) {
      if (d.y < view.top - 40 || d.y > view.bottom + 40) continue;
      const c = Math.cos(d.rotation);
      const s = Math.sin(d.rotation);
      const pts = rectPts(-d.w / 2, -d.h / 2, d.w, d.h).map((p) => ({ x: d.x + p.x * c - p.y * s, y: d.y + p.x * s + p.y * c }));
      if (d.w < 7) g.fillStyle(PALETTE.ink, 1).fillPoints(pts, true);
      else inkShape(g, pts, seedFor(900 + d.id, frame), { fill: PALETTE.ink, lineWidth: 1.5 });
    }
  }
}
