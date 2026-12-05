import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { LEVELS } from '../levels';
import { bestStars, furthestUnlocked, levelUnlocked } from '../progress';
import { ellipsePts, inkLine, inkShape, seedFor, type Pt } from './sketch';
import { drawStar, roundRectPts } from './views';
import type { Menu } from './Menu';
import { sfx } from '../audio/audio';

/** Drawn height of one floor of a little tower (px). */
const FLOOR_PX = 4;
const TOWER_W = 38;
/** The card reaches this far below the towers' ground, so the Tutorial button sits on it too. */
const CARD_BELOW = 68;
const SPACING = 88;
const SIDE = 4; // ink side under each tower, like a button's
const ARM_MS = 450;
const POP_MS = 260;
const STAGGER_MS = 70;

interface Tower {
  level: number;
  x: number;
  h: number;
  zone: Phaser.GameObjects.Zone;
  /** The mouse is over it (a locked tower's padlock wobbles). */
  hover: boolean;
  /** ms left of a locked tower's shake after a click on it. */
  shakeMs: number;
}

/**
 * The level select: a row of little towers on a paper card, one per level, as tall as the level
 * is (in floors). No numbers: the heights tell them apart. An open level has its mustard flag on
 * the roof and its best stars above; a locked one is a faint outline with a padlock. The
 * selected tower is printed in mustard and lifted.
 *
 * Keys: ←/→ or A/D move between open towers, Enter or Space starts the selected one, ↓/S moves
 * down to the Tutorial button (a Menu without its own arrow keys), ↑/W back up. The mouse hovers
 * and clicks. Fixed to the screen; call update() every frame (wall time).
 */
export class LevelSelect {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly towers: Tower[] = [];
  private readonly id = 7700;
  private selected: number;
  private elapsedMs = 0;
  private picked: Tower | null = null;
  private pressMs = 0;
  private dead = false;
  private readonly onKey: (e: KeyboardEvent) => void;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly x: number,
    /** Screen y the towers stand on. */
    private readonly baseY: number,
    private readonly onPick: (level: number) => void,
    /** The button under the row (Tutorial), which ↓ moves to. */
    private readonly below: Menu,
  ) {
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(33); // under the Tutorial button (34), which sits on the card
    this.selected = furthestUnlocked() - 1;
    LEVELS.forEach((def, i) => {
      const level = i + 1;
      const tx = x + (i - (LEVELS.length - 1) / 2) * SPACING;
      const h = def.floors * FLOOR_PX;
      const zone = scene.add.zone(tx, baseY - h / 2 - 16, SPACING - 8, h + 60).setScrollFactor(0).setDepth(34);
      zone.setInteractive({ useHandCursor: true });
      zone.on('pointerover', () => {
        const t = this.towers[i];
        if (t) t.hover = true;
        if (!this.armed() || !levelUnlocked(level)) return;
        this.below.setSelected(-1);
        this.select(i);
      });
      zone.on('pointerout', () => {
        const t = this.towers[i];
        if (t) t.hover = false;
      });
      zone.on('pointerdown', () => {
        if (!this.armed()) return;
        if (!levelUnlocked(level)) {
          sfx('ringMiss');
          const t = this.towers[i];
          if (t) t.shakeMs = 320;
          return;
        }
        this.below.setSelected(-1);
        this.selected = i;
        this.pick();
      });
      this.towers.push({ level, x: tx, h, zone, hover: false, shakeMs: 0 });
    });
    this.onKey = (e) => this.key(e);
    scene.input.keyboard?.on('keydown', this.onKey);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  /** The row has focus unless the button below is selected. */
  private focused(): boolean {
    return this.below.selectedIndex < 0;
  }

  private armed(): boolean {
    return this.elapsedMs >= ARM_MS && this.picked === null && !this.dead;
  }

  private key(e: KeyboardEvent): void {
    if (e.repeat || !this.armed()) return;
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
    const c = e.code;
    if (!this.focused()) {
      if (c === 'ArrowUp' || c === 'KeyW') {
        this.below.setSelected(-1);
        sfx('select');
      } else if (c === 'Enter' || c === 'NumpadEnter' || c === 'Space') {
        this.below.pickSelected();
      }
      return;
    }
    if (c === 'ArrowLeft' || c === 'KeyA') this.step(-1);
    else if (c === 'ArrowRight' || c === 'KeyD') this.step(1);
    else if (c === 'ArrowDown' || c === 'KeyS') this.below.setSelected(0);
    else if (c === 'Enter' || c === 'NumpadEnter' || c === 'Space') this.pick();
  }

  /** Move to the next open tower that way (locked ones are skipped). */
  private step(dir: -1 | 1): void {
    for (let i = this.selected + dir; i >= 0 && i < this.towers.length; i += dir) {
      if (levelUnlocked(i + 1)) {
        this.select(i);
        return;
      }
    }
  }

  private select(i: number): void {
    if (i === this.selected) return;
    this.selected = i;
    sfx('select');
  }

  private pick(): void {
    const t = this.towers[this.selected];
    if (!t || this.picked || !levelUnlocked(t.level)) return;
    this.picked = t;
    this.pressMs = 0;
    sfx('click');
  }

  update(dtSec: number, frame: number): void {
    if (this.dead) return;
    this.elapsedMs += dtSec * 1000;
    for (const t of this.towers) t.shakeMs = Math.max(0, t.shakeMs - dtSec * 1000);
    if (this.picked) {
      this.pressMs += dtSec * 1000;
      if (this.pressMs >= 110) {
        const level = this.picked.level;
        this.destroy();
        this.onPick(level);
        return;
      }
    }
    this.draw(frame);
  }

  private draw(frame: number): void {
    const g = this.gfx.clear();
    const seed = (n: number) => seedFor(this.id + n, frame);
    const card = Phaser.Math.Clamp(this.elapsedMs / 200, 0, 1);
    if (card <= 0) return;
    const cardW = SPACING * this.towers.length + 10;
    const tallest = Math.max(...this.towers.map((t) => t.h));
    const top = this.baseY - tallest - 46;
    const cw = cardW * Phaser.Math.Easing.Quadratic.Out(card);
    inkShape(g, roundRectPts(this.x - cw / 2, top, cw, this.baseY - top + CARD_BELOW, 14, 14), seed(1), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    // The ground they stand on.
    inkLine(g, [{ x: this.x - cw / 2 + 14, y: this.baseY + 1 }, { x: this.x + cw / 2 - 14, y: this.baseY + 1 }], seed(2), T.INK_LINE_WIDTH);
    this.towers.forEach((t, i) => {
      const k = Phaser.Math.Clamp((this.elapsedMs - 120 - i * STAGGER_MS) / POP_MS, 0, 1);
      if (k > 0) this.drawTower(g, t, i === this.selected && this.focused(), Phaser.Math.Easing.Back.Out(k), frame);
    });
  }

  private drawTower(g: Phaser.GameObjects.Graphics, t: Tower, selected: boolean, pop: number, frame: number): void {
    const seed = (n: number) => seedFor(this.id + t.level * 20 + n, frame);
    const open = levelUnlocked(t.level);
    const pressed = this.picked === t;
    // Hover or keyboard selection lifts it off its ink side; a press pushes it down onto it.
    const lift = selected && !pressed ? 6 : 0;
    const down = pressed ? SIDE : 0;
    const w = TOWER_W * pop;
    const h = t.h * pop;
    const sideX = t.x - w / 2;
    const x0 = sideX + down;
    const y1 = this.baseY - lift + down;
    const y0 = y1 - h;
    if (!open) {
      // Locked: a faint outline and a padlock, which wobbles under the mouse and shakes when clicked.
      const shake = t.shakeMs > 0 ? Math.sin(t.shakeMs / 18) * 4 * (t.shakeMs / 320) : 0;
      const wob = t.hover ? Math.sin(this.elapsedMs / 90) * 1.5 : 0;
      const pts = roundRectPts(x0 + shake, y0, w, h, 3, 1);
      inkShape(g, pts, seed(1), { fill: PALETTE.ink, fillAlpha: t.hover ? 0.18 : 0.1, lineWidth: 1.5 });
      this.drawLock(g, t.x + shake + wob, y1 - h / 2, pop, seed(2));
      return;
    }
    // Ink side, then the body (mustard when selected), floor lines and windows.
    inkShape(g, roundRectPts(sideX + SIDE, this.baseY - h + SIDE, w, h, 3, 1), seed(1), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(x0, y0, w, h, 3, 1), seed(2), { fill: selected ? PALETTE.mustard : PALETTE.paper, lineWidth: T.INK_LINE_WIDTH * 0.8 });
    const floors = Math.round(t.h / FLOOR_PX);
    for (let f = 1; f < floors; f++) {
      const fy = y1 - f * FLOOR_PX * pop;
      g.fillStyle(PALETTE.ink, 0.55).fillRect(x0 + 5, fy - 1.5, 4, 2.5).fillRect(x0 + w - 9, fy - 1.5, 4, 2.5);
    }
    // The roof flag: the goal.
    const poleTop = y0 - 16 * pop;
    inkLine(g, [{ x: t.x, y: y0 }, { x: t.x, y: poleTop }], seed(3), 2);
    const flag: Pt[] = [
      { x: t.x, y: poleTop },
      { x: t.x + 13 * pop, y: poleTop + 4 * pop },
      { x: t.x, y: poleTop + 8 * pop },
    ];
    inkShape(g, flag, seed(4), { fill: PALETTE.mustard, lineWidth: 1.5 });
    // Best stars above.
    const best = bestStars(t.level);
    for (let s = 0; s < 3; s++) {
      drawStar(g, t.x + (s - 1) * 15, poleTop - 14 - (s === 1 ? 3 : 0), 6.5 * pop, s < best, seed(5 + s), 1.6);
    }
  }

  private drawLock(g: Phaser.GameObjects.Graphics, x: number, y: number, pop: number, seed: number): void {
    const s = pop;
    const arc: Pt[] = [];
    for (let i = 0; i <= 8; i++) {
      const a = Math.PI + (Math.PI * i) / 8;
      arc.push({ x: x + Math.cos(a) * 6 * s, y: y - 2 * s + Math.sin(a) * 7 * s });
    }
    inkLine(g, arc, seed, 2.5, PALETTE.ink, 0.6);
    inkShape(g, roundRectPts(x - 9 * s, y - 2 * s, 18 * s, 13 * s, 2, 2), seed + 1, { fill: PALETTE.ink, fillAlpha: 0.6, line: null });
    inkShape(g, ellipsePts(x, y + 4 * s, 2 * s, 2 * s, 8), seed + 2, { fill: PALETTE.paper, line: null });
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.scene.input.keyboard?.off('keydown', this.onKey);
    this.gfx.destroy();
    for (const t of this.towers) t.zone.destroy();
  }
}
