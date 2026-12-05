import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { ellipsePts, inkLine, inkShape, seedFor, type Pt } from './sketch';
import { roundRectPts } from './views';

const W = 220;
const H = 200;
const SIDE = 7;

/**
 * "Click to start", without words: when the page doesn't have keyboard focus (an itch.io iframe
 * that hasn't been clicked yet, or one that was clicked away from), the screen dims and a paper
 * card shows a mouse with its button pressing and rings rippling out. A click anywhere focuses
 * the game (and, being a gesture, lets the sound start) and the card goes away; the click itself
 * doesn't reach what's underneath. Used on the home page and the story; the climb and the fall
 * pause instead. Call update() every frame (wall time).
 */
export class FocusGate {
  private readonly backdrop: Phaser.GameObjects.Rectangle;
  private readonly gfx: Phaser.GameObjects.Graphics;
  private shown = false;
  private k = 0;
  private ms = 0;
  private readonly onBlur = () => this.show();
  private readonly onFocus = () => this.hide();

  constructor(scene: Phaser.Scene) {
    const { width: SW, height: SH } = GAME_SIZE;
    this.backdrop = scene.add.rectangle(0, 0, SW, SH, PALETTE.ink, 1).setOrigin(0).setScrollFactor(0).setDepth(60).setAlpha(0).setVisible(false);
    this.backdrop.setInteractive({ useHandCursor: true });
    this.backdrop.on('pointerdown', () => {
      window.focus();
      this.hide();
    });
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(61).setPosition(SW / 2, SH * 0.5).setVisible(false);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('focus', this.onFocus);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('blur', this.onBlur);
      window.removeEventListener('focus', this.onFocus);
    });
    if (!document.hasFocus()) this.show();
  }

  /** True while the card is up (keys don't reach the game anyway). */
  get up(): boolean {
    return this.shown;
  }

  private show(): void {
    this.shown = true;
    this.backdrop.setVisible(true);
    this.gfx.setVisible(true);
  }

  private hide(): void {
    this.shown = false;
  }

  update(dtSec: number, frame: number): void {
    const target = this.shown ? 1 : 0;
    if (this.k === target && !this.shown) return;
    this.k = Phaser.Math.Clamp(this.k + (this.shown ? 1 : -1) * dtSec * 5, 0, 1);
    this.ms += dtSec * 1000;
    this.backdrop.setAlpha(0.45 * this.k).setVisible(this.k > 0);
    // Only the visible gate swallows clicks.
    if (this.k <= 0 && this.backdrop.input) this.backdrop.input.enabled = false;
    else if (this.backdrop.input) this.backdrop.input.enabled = this.shown;
    const g = this.gfx.clear().setVisible(this.k > 0).setScale(Phaser.Math.Easing.Back.Out(this.k));
    if (this.k <= 0) return;
    inkShape(g, roundRectPts(-W / 2, -H / 2 + SIDE, W, H, 18, 18), seedFor(8901, frame), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(-W / 2, -H / 2, W, H, 18, 18), seedFor(8902, frame), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    // A mouse: body, the left button pressing in time with the rings.
    const cycle = (this.ms % 1200) / 1200;
    const pressed = cycle < 0.18;
    const mx = 0;
    const my = 14;
    inkShape(g, roundRectPts(mx - 30, my - 46, 60, 92, 28, 28), seedFor(8903, frame), { fill: PALETTE.paper, lineWidth: 3 });
    inkLine(g, [{ x: mx, y: my - 46 }, { x: mx, y: my - 8 }], seedFor(8904, frame), 2.5);
    inkLine(g, [{ x: mx - 30, y: my - 8 }, { x: mx + 30, y: my - 8 }], seedFor(8905, frame), 2.5);
    const btn: Pt[] = [
      { x: mx - 27, y: my - 10 },
      { x: mx - 27, y: my - 30 },
      { x: mx - 18, y: my - 42 },
      { x: mx - 3, y: my - 43 },
      { x: mx - 3, y: my - 10 },
    ];
    inkShape(g, btn, seedFor(8906, frame), { fill: pressed ? PALETTE.coral : PALETTE.mustard, line: null });
    // Rings rippling out from the button after each press.
    const ring = cycle;
    if (ring > 0.05) {
      const r = 10 + ring * 40;
      g.lineStyle(3, PALETTE.coral, 1 - ring);
      g.strokePoints(ellipsePts(mx - 16, my - 30, r, r, 24), true);
    }
  }
}
