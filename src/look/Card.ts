import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { inkShape, seedFor } from './sketch';
import { roundRectPts } from './views';
import { sfx } from '../audio/audio';

const SIDE = 7; // ink edge under the card, like a button's
const POP_MS = 300;
const CLOSE_MS = 150;
/**
 * Keys and clicks are ignored this long after the card starts popping in, so a press already on
 * its way can't dismiss it unseen. (Held keys never do: their repeats are ignored.)
 */
const ARM_MS = 350;

let nextId = 1;

/**
 * A paper card over the game, fixed to the screen, with the screen dimmed behind it. Any key
 * (except the backtick, N, Tab and Escape, which belong to the dev panel, mute, the tutorial's
 * Skip and the pause card) or a click puts it away once it has been up a moment. A small ink arrow in
 * its corner pulses to say so. Subclasses draw their content in draw() and may add children to
 * `content` (centred on the card). Runs on wall time: call update() every frame.
 */
export abstract class Card {
  /** Children here are centred on the card and pop with it. */
  readonly content: Phaser.GameObjects.Container;
  protected readonly gfx: Phaser.GameObjects.Graphics;
  protected readonly id = nextId++ * 1000 + 5000;
  protected elapsedMs = 0;
  private readonly backdrop: Phaser.GameObjects.Rectangle;
  private readonly frame: Phaser.GameObjects.Graphics;
  private closingMs: number | null = null;
  private readonly onKey: (e: KeyboardEvent) => void;
  private readonly onPointer: () => void;
  /** True once the card has been put away (it may still be shrinking). */
  closed = false;
  /** True once it has finished shrinking and destroyed itself. */
  done = false;
  /** While the pause card is over it, keys and clicks don't put it away. */
  blocked = false;

  constructor(
    protected readonly scene: Phaser.Scene,
    protected readonly w: number,
    protected readonly h: number,
    private readonly onClose: () => void,
    cy = GAME_SIZE.height * 0.47,
  ) {
    const { width: W, height: H } = GAME_SIZE;
    this.backdrop = scene.add.rectangle(0, 0, W, H, PALETTE.ink, 1).setOrigin(0).setScrollFactor(0).setDepth(34).setAlpha(0);
    this.frame = scene.add.graphics();
    this.gfx = scene.add.graphics();
    this.content = scene.add.container(W / 2, cy, [this.frame, this.gfx]).setScrollFactor(0).setDepth(35).setScale(0);
    this.onKey = (e: KeyboardEvent) => {
      if (this.blocked || e.repeat || ['Backquote', 'KeyN', 'Tab', 'Escape'].includes(e.code)) return;
      this.close();
    };
    this.onPointer = () => {
      if (!this.blocked) this.close();
    };
    scene.input.keyboard?.on('keydown', this.onKey);
    scene.input.on('pointerdown', this.onPointer);
    sfx('select');
  }

  /** Put the card away (ignored until it has been up ARM_MS). */
  close(): void {
    if (this.closed || this.elapsedMs < ARM_MS) return;
    this.closed = true;
    this.closingMs = 0;
    this.detach();
    sfx('click');
    this.onClose();
  }

  /** Remove it at once without a sound (the dev autopilot took over). */
  destroyNow(): void {
    this.closed = true;
    this.detach();
    this.destroy();
  }

  private detach(): void {
    this.scene.input.keyboard?.off('keydown', this.onKey);
    this.scene.input.off('pointerdown', this.onPointer);
  }

  private destroy(): void {
    if (this.done) return;
    this.done = true;
    this.onDestroy();
    this.backdrop.destroy();
    this.content.destroy();
  }

  update(dtSec: number, frame: number, boiled: boolean): void {
    if (this.done) return;
    const dtMs = dtSec * 1000;
    this.elapsedMs += dtMs;
    let k: number;
    if (this.closingMs !== null) {
      this.closingMs += dtMs;
      k = 1 - Math.min(1, this.closingMs / CLOSE_MS);
      this.content.setScale(Phaser.Math.Easing.Quadratic.In(k));
      if (k <= 0) {
        this.destroy();
        return;
      }
    } else {
      k = Math.min(1, this.elapsedMs / POP_MS);
      this.content.setScale(Phaser.Math.Easing.Back.Out(k));
    }
    this.backdrop.setAlpha(0.32 * k);

    const f = this.frame.clear();
    const { w, h } = this;
    inkShape(f, roundRectPts(-w / 2, -h / 2 + SIDE, w, h, 18, 18), seedFor(this.id + 1, frame), { fill: PALETTE.ink, line: null });
    inkShape(f, roundRectPts(-w / 2, -h / 2, w, h, 18, 18), seedFor(this.id + 2, frame), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    // The "go on" arrow in the bottom-right corner, nudging right once it can be dismissed.
    if (this.elapsedMs >= ARM_MS && this.closingMs === null) {
      const nudge = Math.max(0, Math.sin(this.elapsedMs / 160)) * 5;
      const ax = w / 2 - 34 + nudge;
      const ay = h / 2 - 28;
      // Under the mouse (the whole card is the button) the arrow prints in mustard on its ink edge.
      const p = this.scene.input.activePointer;
      const over = Math.abs(p.x - this.content.x) < w / 2 && Math.abs(p.y - this.content.y) < h / 2 && !this.blocked;
      const arrow = (dx: number, dy: number) => [{ x: ax - 8 + dx, y: ay - 10 + dy }, { x: ax + 9 + dx, y: ay + dy }, { x: ax - 8 + dx, y: ay + 10 + dy }];
      if (over) {
        inkShape(f, arrow(2, 3), seedFor(this.id + 4, frame), { fill: PALETTE.ink, line: null });
        inkShape(f, arrow(0, 0), seedFor(this.id + 3, frame), { fill: PALETTE.mustard, lineWidth: 2 });
      } else {
        inkShape(f, arrow(0, 0), seedFor(this.id + 3, frame), { fill: PALETTE.ink, line: null });
      }
    }
    this.draw(dtSec, frame, boiled);
  }

  /** Draw the content into gfx (cleared for you) and move any children. */
  protected abstract draw(dtSec: number, frame: number, boiled: boolean): void;

  /** Free anything the subclass made outside `content`. */
  protected onDestroy(): void {}
}
