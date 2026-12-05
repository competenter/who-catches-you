import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { inkShape, seedFor } from './sketch';
import { roundRectPts } from './views';
import { drawBlockText, measureBlockText, type BlockTextStyle } from './blockFont';

const TOP = 66; // below the tutorial's Skip button in the top-left corner
const PAD_X = 22;
const PAD_Y = 16;
const SIDE = 6; // ink edge under the card, like a keycap's side
const MAX_TEXT_W = 360;
const OUT_MS = 140;
const IN_MS = 280;

let nextId = 1;

/**
 * One short tutorial caption at a time, on a paper card at the top of the screen. Changing the
 * text tucks the old card away and pops the new one in. Fixed to the screen; runs on wall time.
 */
export class Caption {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly id = nextId++ * 50;
  private text: string | null = null;
  private wanted: string | null = null;
  /** 0 = tucked away, 1 = fully shown. */
  private k = 0;

  constructor(scene: Phaser.Scene) {
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(33);
  }

  private style(): BlockTextStyle {
    return { cell: Math.max(2, T.CAPTION_CELL), color: PALETTE.ink, maxWidth: MAX_TEXT_W, lineGap: 2 };
  }

  show(text: string | null): void {
    this.wanted = text;
  }

  update(dtSec: number, frame: number): void {
    const dtMs = dtSec * 1000;
    if (this.wanted !== this.text) {
      // Tuck the old card away first, then swap.
      this.k = Math.max(0, this.k - dtMs / OUT_MS);
      if (this.k <= 0) this.text = this.wanted;
    } else if (this.text !== null) {
      this.k = Math.min(1, this.k + dtMs / IN_MS);
    }
    const g = this.gfx.clear();
    if (this.text === null || this.k <= 0) return;

    const style = this.style();
    const { w, h } = measureBlockText(this.text, style);
    const cw = w + PAD_X * 2;
    const ch = h + PAD_Y * 2;
    const cx = GAME_SIZE.width / 2;
    const cy = TOP + ch / 2;
    g.setPosition(cx, cy);
    const growing = this.wanted === this.text;
    g.setScale(growing ? Phaser.Math.Easing.Back.Out(this.k) : Phaser.Math.Easing.Quadratic.In(this.k));
    const seed = (n: number) => seedFor(this.id + n, frame);
    inkShape(g, roundRectPts(-cw / 2, -ch / 2 + SIDE, cw, ch, 12, 12), seed(1), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(-cw / 2, -ch / 2, cw, ch, 12, 12), seed(2), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    drawBlockText(g, this.text, 0, -h / 2, style, this.id + 3, frame);
  }
}
