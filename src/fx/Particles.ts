import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';

/**
 * Small visual-only particles for the climb (PARTICLES_ON): a dust puff at the player's feet on
 * stepping off a ladder, and paper scraps fluttering out of a window when a helped stranger
 * climbs into it. Palette colours only; fades are partial alpha, which the riso pass prints as
 * dots. Nothing here touches the game.
 */

interface Bit {
  kind: 'dust' | 'scrap';
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: number;
  angle: number;
  spin: number;
  /** Scraps sway as they fall; each starts at its own phase. */
  phase: number;
}

const GRAVITY_SCRAP = 520;
const MAX_BITS = 160;

export class Particles {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly bits: Bit[] = [];

  constructor(scene: Phaser.Scene, depth = 11) {
    this.gfx = scene.add.graphics().setDepth(depth);
  }

  /** A puff of dust at the feet, spreading sideways along the floor. */
  dust(x: number, y: number): void {
    if (!T.PARTICLES_ON) return;
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      this.push({
        kind: 'dust',
        x: x + side * Phaser.Math.FloatBetween(2, 10),
        y: y - Phaser.Math.FloatBetween(0, 4),
        vx: side * Phaser.Math.FloatBetween(40, 120),
        vy: -Phaser.Math.FloatBetween(8, 40),
        age: 0,
        life: Phaser.Math.FloatBetween(0.3, 0.5),
        size: Phaser.Math.FloatBetween(4, 7),
        color: PALETTE.ink,
        angle: 0,
        spin: 0,
        phase: 0,
      });
    }
  }

  /** Paper scraps bursting out of a window and fluttering down: paper, the helper's colour, mustard. */
  scraps(x: number, y: number, color: number, towardMiddle: number): void {
    if (!T.PARTICLES_ON) return;
    const colors = [PALETTE.paper, color, PALETTE.mustard, PALETTE.paper, color];
    for (let i = 0; i < 12; i++) {
      this.push({
        kind: 'scrap',
        x: x + Phaser.Math.FloatBetween(-8, 8),
        y: y + Phaser.Math.FloatBetween(-12, 4),
        vx: towardMiddle * Phaser.Math.FloatBetween(30, 170) + Phaser.Math.FloatBetween(-30, 30),
        vy: -Phaser.Math.FloatBetween(120, 260),
        age: 0,
        life: Phaser.Math.FloatBetween(0.9, 1.4),
        size: Phaser.Math.FloatBetween(7, 11),
        color: colors[i % colors.length]!,
        angle: Phaser.Math.FloatBetween(0, Math.PI),
        spin: Phaser.Math.FloatBetween(-9, 9),
        phase: Phaser.Math.FloatBetween(0, Math.PI * 2),
      });
    }
  }

  private push(b: Bit): void {
    if (this.bits.length >= MAX_BITS) this.bits.shift();
    this.bits.push(b);
  }

  update(dt: number): void {
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i]!;
      b.age += dt;
      if (b.age >= b.life) {
        this.bits.splice(i, 1);
        continue;
      }
      if (b.kind === 'dust') {
        b.vx *= Math.exp(-6 * dt);
        b.vy *= Math.exp(-4 * dt);
      } else {
        // Paper falls slowly once it has gone up: strong air drag, a side-to-side sway.
        b.vy = Math.min(b.vy + GRAVITY_SCRAP * dt, 90);
        b.vx *= Math.exp(-2.5 * dt);
        b.x += Math.sin(b.age * 7 + b.phase) * 40 * dt;
        b.angle += b.spin * dt;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
  }

  draw(): void {
    const g = this.gfx.clear();
    for (const b of this.bits) {
      const k = b.age / b.life;
      if (b.kind === 'dust') {
        g.fillStyle(b.color, 0.45 * (1 - k));
        g.fillCircle(b.x, b.y, b.size * (1 + k * 1.4));
        continue;
      }
      const fade = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      const c = Math.cos(b.angle);
      const s = Math.sin(b.angle);
      // A flat scrap seen turning: its height shrinks and grows as it spins.
      const hw = b.size * 0.5;
      const hh = b.size * 0.35 * Math.abs(Math.cos(b.age * 9 + b.phase)) + 0.6;
      const pts = [
        { x: -hw, y: -hh },
        { x: hw, y: -hh },
        { x: hw, y: hh },
        { x: -hw, y: hh },
      ].map((p) => ({ x: b.x + p.x * c - p.y * s, y: b.y + p.x * s + p.y * c }));
      g.fillStyle(b.color, fade).fillPoints(pts, true);
      g.lineStyle(1.2, PALETTE.ink, fade).strokePoints(pts, true);
    }
  }
}
