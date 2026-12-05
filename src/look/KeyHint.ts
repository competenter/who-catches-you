import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { ellipsePts, inkLine, inkShape, seedFor, wobble, type Pt } from './sketch';

/**
 * Keycap hints, drawn like the rest of the print: paper keys with an ink outline and an ink side,
 * the key's symbol in ink, and the pressed key printed in mustard. No words: only the keycap
 * symbols themselves. Each hint animates the action it teaches (tap, alternate, or hold while a
 * ring fills) and fades in and out.
 */

export type KeyGlyph = 'left' | 'right' | 'up' | 'A' | 'D' | 'W' | 'E' | 'space';

/**
 * How the keys animate: left/right columns take turns, every key taps, every key is held while a
 * ring fills, every key is mashed while the ring fills in steps, or every key taps as a needle
 * passes through the zone of a little timing dial.
 */
export type HintAction = 'alternate' | 'tap' | 'hold' | 'mash' | 'timing';

interface Key {
  glyph: KeyGlyph;
  cx: number;
  cy: number;
  w: number;
  col: number;
}

const GAP = 6;
const SIDE = 4; // depth of the key's ink side (px); pressing pushes the top down by this much
const SPACE_WIDE = 2.2;
const RING_R = 13;
/** The timing hint's little dial: one turn per DIAL_PERIOD seconds, zone centred at DIAL_ZONE turns. */
const DIAL_PERIOD = 1.4;
const DIAL_ZONE = 0.6;

let nextId = 1;

function keyPts(x: number, y: number, w: number, h: number): Pt[] {
  const r = Math.min(6, h * 0.22);
  const pts: Pt[] = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 3; i++) {
      const a = a0 + (Math.PI / 2) * (i / 3);
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
  };
  corner(x + w - r, y + r, -Math.PI / 2);
  corner(x + w - r, y + h - r, 0);
  corner(x + r, y + h - r, Math.PI / 2);
  corner(x + r, y + r, Math.PI);
  return pts;
}

export class KeyHint {
  readonly root: Phaser.GameObjects.Container;
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly keys: Key[] = [];
  private readonly id = nextId++;
  private readonly ringX: number;
  private alpha = 0;
  private t = 0;

  /**
   * rows: keycaps per row, top to bottom; keys in the same column press together in 'alternate'.
   * ringColor: for 'hold', the colour of the help ring that fills beside the keys.
   */
  constructor(
    scene: Phaser.Scene,
    rows: KeyGlyph[][],
    private readonly action: HintAction,
    private readonly ringColor: number = PALETTE.coral,
  ) {
    this.gfx = scene.add.graphics();
    this.root = scene.add.container(0, 0, [this.gfx]).setDepth(12).setAlpha(0).setVisible(false);
    const S = T.HINT_KEY_SIZE;
    const rowH = S + SIDE;
    const widths = rows.map((r) => r.reduce((sum, g) => sum + (g === 'space' ? S * SPACE_WIDE : S), 0) + GAP * (r.length - 1));
    const ringW = action === 'hold' || action === 'mash' || action === 'timing' ? RING_R * 2 + GAP * 2 : 0;
    const blockW = Math.max(...widths) + ringW;
    const blockH = rows.length * rowH + (rows.length - 1) * GAP;
    rows.forEach((row, ri) => {
      let x = -blockW / 2 + (blockW - ringW - widths[ri]!) / 2;
      const cy = -blockH / 2 + ri * (rowH + GAP) + S / 2;
      row.forEach((glyph, col) => {
        const w = glyph === 'space' ? S * SPACE_WIDE : S;
        this.keys.push({ glyph, cx: x + w / 2, cy, w, col });
        x += w + GAP;
      });
    });
    this.ringX = blockW / 2 - RING_R - 2;
  }

  /**
   * Fade toward shown/hidden and redraw. Runs on wall time. The wobble only changes on boil
   * frames, so redrawing every frame doesn't make the lines crawl.
   */
  update(dtSec: number, shown: boolean, frame: number): void {
    const target = shown ? 1 : 0;
    const rate = shown ? 5 : 7;
    this.alpha += (target - this.alpha) * (1 - Math.exp(-rate * dtSec));
    if (!shown && this.alpha < 0.02) this.alpha = 0;
    this.root.setAlpha(this.alpha).setVisible(this.alpha > 0);
    if (this.alpha <= 0) return;
    this.t += dtSec;
    this.draw(frame);
  }

  private pressed(col: number): { down: boolean; fill: number } {
    if (this.action === 'alternate') {
      const p = (this.t / 1.1) % 1;
      return { down: col === 0 ? p < 0.4 : p >= 0.5 && p < 0.9, fill: 0 };
    }
    if (this.action === 'tap') {
      const p = (this.t / 0.9) % 1;
      return { down: p < 0.3, fill: 0 };
    }
    if (this.action === 'mash') {
      // Quick taps for most of the cycle; the ring fills a step per tap.
      const p = (this.t / 2.4) % 1;
      const tap = Math.floor((p * 2.4) / 0.16);
      const down = p < 0.8 && (p * 2.4) % 0.16 < 0.08;
      return { down, fill: p < 0.8 ? Math.min(1, (tap + 1) / 12) : 1 };
    }
    if (this.action === 'timing') {
      const needle = (this.t / DIAL_PERIOD) % 1;
      return { down: Math.abs(needle - DIAL_ZONE) < 0.06, fill: needle };
    }
    const p = (this.t / 2.2) % 1;
    return { down: p < 0.75, fill: Math.min(1, p / 0.75) };
  }

  private draw(frame: number): void {
    const g = this.gfx.clear();
    const S = T.HINT_KEY_SIZE;
    for (const k of this.keys) {
      const { down } = this.pressed(k.col);
      const seed = seedFor(this.id * 40 + this.keys.indexOf(k), frame);
      const x = k.cx - k.w / 2;
      const y = k.cy - S / 2;
      const push = down ? SIDE : 0;
      inkShape(g, keyPts(x, y + SIDE, k.w, S), seed + 0.5, { fill: PALETTE.ink, lineWidth: T.INK_LINE_WIDTH * 0.8 });
      inkShape(g, keyPts(x, y + push, k.w, S), seed, { fill: down ? PALETTE.mustard : PALETTE.paper, lineWidth: T.INK_LINE_WIDTH * 0.8 });
      this.drawGlyph(g, k, k.cy + push, seed + 3);
    }
    if (this.action === 'hold' || this.action === 'mash') this.drawRing(g, frame);
    if (this.action === 'timing') this.drawDial(g, frame);
  }

  /** The timing hint: a small ring with the zone in the hint's colour and a sweeping needle. */
  private drawDial(g: Phaser.GameObjects.Graphics, frame: number): void {
    const seed = seedFor(this.id * 40 + 31, frame);
    const cy = this.keys[0]?.cy ?? 0;
    const at = (turn: number, r: number): Pt => {
      const a = -Math.PI / 2 + Math.PI * 2 * turn;
      return { x: this.ringX + Math.cos(a) * r, y: cy + Math.sin(a) * r };
    };
    g.lineStyle(4, PALETTE.ink, 0.3).strokePoints(ellipsePts(this.ringX, cy, RING_R, RING_R, 20), true);
    const arc: Pt[] = [];
    for (let i = 0; i <= 6; i++) arc.push(at(DIAL_ZONE - 0.07 + (0.14 * i) / 6, RING_R));
    const w = wobble(arc, seed, false, T.BOIL_AMOUNT * 0.4);
    g.lineStyle(8, PALETTE.ink, 1).strokePoints(w, false);
    g.lineStyle(5, this.ringColor, 1).strokePoints(w, false);
    const { fill: needle } = this.pressed(0);
    inkLine(g, [{ x: this.ringX, y: cy }, at(needle, RING_R + 3)], seed + 1, 3, PALETTE.ink);
  }

  private drawGlyph(g: Phaser.GameObjects.Graphics, k: Key, cy: number, seed: number): void {
    const s = T.HINT_KEY_SIZE * 0.5; // glyph box
    const cx = k.cx;
    const P = (u: number, v: number): Pt => ({ x: cx + u * s, y: cy + v * s });
    const stroke = (pts: Pt[], salt: number) => inkLine(g, pts, seed + salt, Math.max(2, T.INK_LINE_WIDTH), PALETTE.ink);
    switch (k.glyph) {
      case 'left':
      case 'right':
      case 'up': {
        // A fat arrow pointing left, turned for the other directions.
        const arrow: [number, number][] = [[-0.5, 0], [0, -0.48], [0, -0.17], [0.48, -0.17], [0.48, 0.17], [0, 0.17], [0, 0.48]];
        const turn = k.glyph === 'left' ? 0 : k.glyph === 'right' ? Math.PI : Math.PI / 2;
        const c = Math.cos(turn);
        const sn = Math.sin(turn);
        const pts = arrow.map(([u, v]) => P(u * c - v * sn, u * sn + v * c));
        inkShape(g, pts, seed, { fill: PALETTE.ink, line: null });
        break;
      }
      case 'E':
        stroke([P(0.32, -0.45), P(-0.3, -0.45), P(-0.3, 0.45), P(0.32, 0.45)], 0);
        stroke([P(-0.3, 0), P(0.2, 0)], 1);
        break;
      case 'A':
        stroke([P(-0.38, 0.47), P(0, -0.47), P(0.38, 0.47)], 0);
        stroke([P(-0.22, 0.12), P(0.22, 0.12)], 1);
        break;
      case 'D': {
        const bowl: Pt[] = [P(-0.3, -0.45)];
        for (let i = 0; i <= 8; i++) {
          const a = -Math.PI / 2 + (Math.PI * i) / 8;
          bowl.push(P(-0.05 + Math.cos(a) * 0.4, Math.sin(a) * 0.45));
        }
        bowl.push(P(-0.3, 0.45), P(-0.3, -0.45));
        stroke(bowl, 0);
        break;
      }
      case 'W':
        stroke([P(-0.5, -0.42), P(-0.25, 0.45), P(0, -0.1), P(0.25, 0.45), P(0.5, -0.42)], 0);
        break;
      case 'space': {
        // The space bar's own symbol: a wide open bracket.
        const half = (k.w / s) * 0.3;
        stroke([P(-half, -0.15), P(-half, 0.22), P(half, 0.22), P(half, -0.15)], 0);
        break;
      }
    }
  }

  /** The help ring filling while the keys are held, the same ring the strangers show. */
  private drawRing(g: Phaser.GameObjects.Graphics, frame: number): void {
    const { fill } = this.pressed(0);
    const seed = seedFor(this.id * 40 + 30, frame);
    const cy = this.keys[0]?.cy ?? 0;
    g.lineStyle(4, PALETTE.ink, 0.3).strokePoints(ellipsePts(this.ringX, cy, RING_R, RING_R, 20), true);
    if (fill <= 0) return;
    const n = Math.max(2, Math.round(24 * fill));
    const arc: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI / 2 + Math.PI * 2 * fill * (i / n);
      arc.push({ x: this.ringX + Math.cos(a) * RING_R, y: cy + Math.sin(a) * RING_R });
    }
    const w = wobble(arc, seed, false, T.BOIL_AMOUNT * 0.5);
    g.lineStyle(7, PALETTE.ink, 1).strokePoints(w, false);
    g.lineStyle(4, this.ringColor, 1).strokePoints(w, false);
  }
}
