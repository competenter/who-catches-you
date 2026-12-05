import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { BoilClock, inkLine, seedFor, wobble, type Pt } from './sketch';

export const WIPE_KEY = 'Wipe';

/**
 * Page wipes between scenes: a fresh sheet of paper slides in from the right with a hand-drawn
 * ink edge (its coral layer printed a little out of register) and a halftone band behind the
 * edge, the next scene starts under it, and the sheet slides off to the left. It always runs, on
 * top of every other scene, has nothing to click, and runs on wall time.
 *
 * Solid palette colours only: this scene's camera has no riso pass, so it prints its own dots.
 */
export class WipeScene extends Phaser.Scene {
  private gfx!: Phaser.GameObjects.Graphics;
  private boil = new BoilClock();
  /** ms into the current wipe, or null when none is running. */
  private ms: number | null = null;
  private swap: (() => void) | null = null;

  constructor() {
    super({ key: WIPE_KEY, active: true });
  }

  create(): void {
    this.gfx = this.add.graphics();
  }

  /** True while a wipe is running (a second one is refused until it ends). */
  get busy(): boolean {
    return this.ms !== null;
  }

  /** Cover the screen, call swap() under the paper, then uncover. */
  run(swap: () => void): void {
    this.ms = 0;
    this.swap = swap;
    this.scene.bringToTop();
  }

  update(_time: number, deltaMs: number): void {
    if (this.ms === null) return;
    this.boil.tick(deltaMs / 1000);
    const half = Math.max(60, T.WIPE_MS / 2);
    // A hitch (a scene building its tower) shouldn't skip the cover.
    this.ms += Math.min(deltaMs, 34);
    if (this.swap && this.ms >= half) {
      const swap = this.swap;
      this.swap = null;
      this.ms = half;
      swap();
    }
    const g = this.gfx.clear();
    if (this.ms >= half * 2) {
      this.ms = null;
      return;
    }
    const W = GAME_SIZE.width;
    const ease = Phaser.Math.Easing.Cubic.InOut;
    if (this.ms < half) {
      // In from the right: paper right of the edge, the edge leads leftward.
      const edge = W * (1 - ease(this.ms / half)) - 30;
      this.drawSheet(g, edge, W + 60, -1);
    } else {
      // Off to the left: paper left of the edge, the edge leads leftward too.
      const edge = W * (1 - ease((this.ms - half) / half)) + 30;
      this.drawSheet(g, -60, edge, 1);
    }
  }

  /** Paper from x0 to x1; the leading edge is at x0 (lead -1) or x1 (lead 1). */
  private drawSheet(g: Phaser.GameObjects.Graphics, x0: number, x1: number, lead: -1 | 1): void {
    const H = GAME_SIZE.height;
    const frame = this.boil.frame;
    const edgeX = lead === -1 ? x0 : x1;
    // The edge, torn a little: a wobbling vertical line.
    const pts: Pt[] = [];
    for (let y = -20; y <= H + 20; y += 24) pts.push({ x: edgeX + Math.sin(y * 0.031 + frame) * 5, y });
    const edge = wobble(pts, seedFor(6601, frame), false, T.BOIL_AMOUNT * 2);
    // Paper body: the polygon between the far side and the edge.
    const far = lead === -1 ? x1 : x0;
    const body: Pt[] = [{ x: far, y: -20 }, ...edge, { x: far, y: H + 20 }];
    g.fillStyle(PALETTE.paper, 1).fillPoints(body, true);
    // Halftone band just inside the edge: ink dots shrinking away from it.
    const into = -lead; // from the edge into the paper
    for (let col = 0; col < 6; col++) {
      const r = 3.2 - col * 0.55;
      if (r <= 0.3) break;
      const dx = into * (14 + col * 9);
      for (let y = (col % 2) * 7; y < H; y += 14) g.fillStyle(PALETTE.ink, 1).fillCircle(edgeX + dx + Math.sin(y * 0.031 + frame) * 5, y, r);
    }
    // Coral layer out of register, then the ink edge.
    inkLine(g, edge.map((p) => ({ x: p.x + into * -3, y: p.y + 2 })), seedFor(6602, frame), 5, PALETTE.coral);
    inkLine(g, edge, seedFor(6603, frame), 5, PALETTE.ink);
  }
}

/** True while a page wipe is running: the scene underneath is on its way out (or just arriving). */
export function wipeBusy(scene: Phaser.Scene): boolean {
  const wipe = scene.game.scene.getScene(WIPE_KEY) as WipeScene | null;
  return wipe !== null && wipe.busy;
}

/**
 * Start a scene behind a page wipe (or at once when WIPE_ON is off). Any scene still running
 * when the paper covers the screen is stopped then, so a key pressed mid-wipe can't leave two
 * running. A wipe already under way wins; this call is dropped.
 */
export function wipeTo(from: Phaser.Scene, key: string, data?: object): void {
  const wipe = from.game.scene.getScene(WIPE_KEY) as WipeScene | null;
  if (!T.WIPE_ON || !wipe || !wipe.sys.isActive()) {
    from.scene.start(key, data);
    return;
  }
  if (wipe.busy) return;
  wipe.run(() => {
    const mgr = from.game.scene;
    for (const s of mgr.getScenes(true)) if (s.scene.key !== WIPE_KEY && s.scene.key !== key) mgr.stop(s.scene.key);
    // Started (or restarted) with its data, exactly as scene.start would.
    mgr.stop(key);
    mgr.start(key, data);
  });
}
