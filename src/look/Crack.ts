import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import type { TowerGeometry } from '../layout';
import { ellipsePts, hash01, inkShape, seedFor, wobble, type Pt } from './sketch';

const STEP = 26; // vertical spacing of the crack's zigzag points (px)
const BRANCH_EVERY = 4; // a short side branch every this many points

interface Branch {
  /** Index of the main-path point it grows from. */
  at: number;
  pts: Pt[];
}

interface WallCrack {
  path: Pt[];
  branches: Branch[];
}

/**
 * The deadline: a crack that climbs both outer walls from the ground to the roof. progress 0 is
 * nothing, 1 is the crack at the roof. Drawn as a coral line under an ink line (the riso pass
 * prints the coral slightly out of register), with a coral glow at the tip. Only the part near
 * the camera is drawn.
 */
export class Crack {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly walls: WallCrack[];

  constructor(scene: Phaser.Scene, private readonly g: TowerGeometry) {
    this.gfx = scene.add.graphics().setDepth(-7);
    this.walls = [this.build(0, g.shaftLeft, 1), this.build(g.shaftRight, GAME_SIZE.width, 2)];
  }

  /** World y of the crack's tip at this progress. */
  tipY(progress: number): number {
    return this.g.groundY - Phaser.Math.Clamp(progress, 0, 1) * (this.g.groundY - this.g.roofY);
  }

  private build(x0: number, x1: number, salt: number): WallCrack {
    const w = x1 - x0;
    const path: Pt[] = [];
    const branches: Branch[] = [];
    const count = Math.ceil((this.g.groundY - this.g.roofY) / STEP);
    for (let i = 0; i <= count; i++) {
      const y = Math.max(this.g.roofY, this.g.groundY - i * STEP);
      const x = x0 + w * (0.2 + 0.6 * hash01(salt * 101 + i * 3.17));
      path.push({ x, y });
      if (i > 0 && i % BRANCH_EVERY === 0) {
        const dir = hash01(salt * 31 + i) < 0.5 ? -1 : 1;
        const len = 14 + 16 * hash01(salt * 57 + i * 1.3);
        branches.push({
          at: i,
          pts: [
            { x, y },
            { x: Phaser.Math.Clamp(x + dir * len * 0.6, x0 + 3, x1 - 3), y: y - len * 0.5 },
            { x: Phaser.Math.Clamp(x + dir * len, x0 + 3, x1 - 3), y: y - len * 0.6 - 8 },
          ],
        });
      }
    }
    return { path, branches };
  }

  draw(progress: number, view: Phaser.Geom.Rectangle, frame: number): void {
    const gfx = this.gfx.clear();
    if (progress <= 0) return;
    const tip = this.tipY(progress);
    const top = Math.max(tip, view.top - 40);
    const bottom = view.bottom + 40;
    if (top > bottom) return;

    this.walls.forEach((wall, wi) => {
      // Visible part of the main path, cut exactly at the tip.
      const pts: Pt[] = [];
      for (let i = 0; i < wall.path.length; i++) {
        const p = wall.path[i]!;
        const next = wall.path[i + 1];
        if (p.y < tip) break;
        if (p.y <= bottom + STEP) pts.push(p);
        if (next && next.y < tip) {
          const t = (p.y - tip) / (p.y - next.y);
          pts.push({ x: p.x + (next.x - p.x) * t, y: tip });
        }
      }
      const visible = pts.filter((p) => p.y >= top - STEP);
      if (visible.length >= 2) this.stroke(visible, seedFor(700 + wi, frame));
      for (const b of wall.branches) {
        const root = wall.path[b.at]!;
        if (root.y < tip || root.y > bottom || root.y < top - 40) continue;
        this.stroke(b.pts, seedFor(720 + wi * 50 + b.at, frame), 0.6);
      }
      const end = pts[pts.length - 1];
      if (end && end.y >= top && end.y <= bottom) {
        inkShape(gfx, ellipsePts(end.x, end.y, 6, 6, 8), seedFor(760 + wi, frame), { fill: PALETTE.coral, line: null });
      }
    });
  }

  private stroke(pts: Pt[], seed: number, scale = 1): void {
    const w = wobble(pts, seed, false, T.BOIL_AMOUNT * 0.8);
    this.gfx.lineStyle(T.CRACK_GLOW * scale, PALETTE.coral, 1).strokePoints(w, false);
    this.gfx.lineStyle(Math.max(1, T.CRACK_WIDTH * scale), PALETTE.ink, 1).strokePoints(w, false);
  }
}
