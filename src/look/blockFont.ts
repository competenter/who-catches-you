import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { rectPts, seedFor, wobble } from './sketch';

/**
 * Chunky block letters cut from a 5-row grid, like a riso poster set in wood type. Each glyph is
 * drawn as a few filled rectangles whose edges wobble with the line boil, optionally over an
 * offset copy in a second ink. Used for the title, the buttons and the tutorial captions, so the
 * words look printed like everything else and need no web font. Upper case only.
 */

const ROWS = 5;

// '#' is ink. Most letters are 3 wide; M, N and W need more.
const GLYPHS: Record<string, string[]> = {
  A: ['###', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '###', '#.#', '##.'],
  C: ['###', '#..', '#..', '#..', '###'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  F: ['###', '#..', '##.', '#..', '#..'],
  G: ['###', '#..', '#.#', '#.#', '###'],
  H: ['#.#', '#.#', '###', '#.#', '#.#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '###'],
  K: ['#.#', '#.#', '##.', '#.#', '#.#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#'], // five wide so the diagonal reads (four wide looked like an H)
  O: ['###', '#.#', '#.#', '#.#', '###'],
  P: ['###', '#.#', '###', '#..', '#..'],
  Q: ['###', '#.#', '#.#', '###', '..#'],
  R: ['###', '#.#', '##.', '#.#', '#.#'],
  S: ['###', '#..', '###', '..#', '###'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  W: ['#...#', '#...#', '#.#.#', '#.#.#', '#####'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '###', '.#.', '.#.'],
  Z: ['###', '..#', '.#.', '#..', '###'],
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['##.', '.#.', '.#.', '.#.', '###'],
  '.': ['.', '.', '.', '.', '#'],
  ',': ['.', '.', '.', '#', '#'],
  '!': ['#', '#', '#', '.', '#'],
  '?': ['###', '..#', '.##', '...', '.#.'],
  "'": ['#', '#', '.', '.', '.'],
  '-': ['..', '..', '##', '..', '..'],
};

/** Grid rectangles [x, y, w, h] (in cells) that cover a glyph, merged so strokes have no seams. */
const rectCache = new Map<string, [number, number, number, number][]>();

function glyphRows(ch: string): string[] {
  return GLYPHS[ch] ?? GLYPHS['?']!;
}

function glyphRects(ch: string): [number, number, number, number][] {
  const cached = rectCache.get(ch);
  if (cached) return cached;
  const rows = glyphRows(ch);
  const w = rows[0]!.length;
  const filled = (x: number, y: number) => rows[y]?.[x] === '#';
  const used = new Set<number>();
  const out: [number, number, number, number][] = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < w; x++) {
      if (!filled(x, y) || used.has(y * 16 + x)) continue;
      let rw = 1;
      while (x + rw < w && filled(x + rw, y) && !used.has(y * 16 + x + rw)) rw++;
      let rh = 1;
      const rowFree = (yy: number) => {
        for (let xx = x; xx < x + rw; xx++) if (!filled(xx, yy) || used.has(yy * 16 + xx)) return false;
        return true;
      };
      while (y + rh < ROWS && rowFree(y + rh)) rh++;
      for (let yy = y; yy < y + rh; yy++) for (let xx = x; xx < x + rw; xx++) used.add(yy * 16 + xx);
      out.push([x, y, rw, rh]);
    }
  }
  rectCache.set(ch, out);
  return out;
}

function charCells(ch: string): number {
  return ch === ' ' ? 2 : glyphRows(ch)[0]!.length;
}

/** Width of one line in cells: glyphs plus a one-cell gap between them. */
function lineCells(line: string): number {
  let n = 0;
  for (let i = 0; i < line.length; i++) n += charCells(line[i]!) + (i > 0 ? 1 : 0);
  return n;
}

export interface BlockTextStyle {
  /** Size of one grid cell (px): the stroke width. Letters are 5 cells tall. */
  cell: number;
  color: number;
  /** Second ink printed underneath, offset down and right (like a misregistered riso layer). */
  shadow?: number;
  /** Offset of the second ink (px). Default: half a cell. */
  shadowOffset?: number;
  /** Space between lines, in cells. Default 2. */
  lineGap?: number;
  /** Wrap words to fit this width (px). Explicit '\n' always breaks. */
  maxWidth?: number;
}

/**
 * Upper-case the text and wrap it into lines that fit maxWidth. Lines are balanced: the narrowest
 * width that still needs no more lines is used, so a last word is never left alone.
 */
export function wrapBlockText(text: string, style: BlockTextStyle): string[] {
  if (!style.maxWidth) return greedyWrap(text, Infinity);
  const maxCells = Math.floor(style.maxWidth / style.cell);
  const count = greedyWrap(text, maxCells).length;
  let lo = 1;
  let hi = maxCells;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (greedyWrap(text, mid).length <= count) hi = mid;
    else lo = mid + 1;
  }
  return greedyWrap(text, hi);
}

function greedyWrap(text: string, maxCells: number): string[] {
  const lines: string[] = [];
  for (const para of text.toUpperCase().split('\n')) {
    let line = '';
    for (const word of para.split(' ').filter((w) => w.length > 0)) {
      const next = line ? `${line} ${word}` : word;
      if (line && lineCells(next) > maxCells) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function measureBlockText(text: string, style: BlockTextStyle): { w: number; h: number; lines: string[] } {
  const lines = wrapBlockText(text, style);
  const gap = style.lineGap ?? 2;
  const w = Math.max(0, ...lines.map(lineCells)) * style.cell;
  const h = (lines.length * ROWS + (lines.length - 1) * gap) * style.cell;
  return { w, h, lines };
}

/**
 * Draw text centred on x with its top at y, into g (which is not cleared). id seeds the wobble,
 * frame is the boil frame. Returns the size of the block of text.
 */
export function drawBlockText(
  g: Phaser.GameObjects.Graphics,
  text: string,
  x: number,
  y: number,
  style: BlockTextStyle,
  id: number,
  frame: number,
): { w: number; h: number } {
  const { w, h, lines } = measureBlockText(text, style);
  const c = style.cell;
  const gap = style.lineGap ?? 2;
  // Bigger letters wobble more, but small ones never so much that they stop reading.
  const amount = T.BOIL_AMOUNT * Phaser.Math.Clamp(c / 12, 0.25, 1.4);
  const pass = (color: number, dx: number, dy: number, salt: number) => {
    g.fillStyle(color, 1);
    let k = 0;
    lines.forEach((line, li) => {
      let cx = x - (lineCells(line) * c) / 2;
      const top = y + li * (ROWS + gap) * c;
      for (const ch of line) {
        for (const [rx, ry, rw, rh] of ch === ' ' ? [] : glyphRects(ch)) {
          // Grown a hair so touching rectangles never show a seam.
          const pts = rectPts(cx + rx * c - 0.4 + dx, top + ry * c - 0.4 + dy, rw * c + 0.8, rh * c + 0.8);
          g.fillPoints(wobble(pts, seedFor(id * 31 + salt + k++ * 0.71, frame), true, amount), true);
        }
        cx += (charCells(ch) + 1) * c;
      }
    });
  };
  if (style.shadow !== undefined) {
    const o = style.shadowOffset ?? c * 0.5;
    pass(style.shadow, o, o, 7);
  }
  pass(style.color, 0, 0, 0);
  return { w, h };
}
