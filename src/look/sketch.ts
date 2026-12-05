import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';

/**
 * Hand-drawn shapes: every edge is cut into short segments whose points stray a little
 * from the true outline. The stray is seeded by (shape id, boil frame), so a shape holds
 * still between boil ticks and re-wobbles on each one ("line boil").
 */

export interface Pt {
  x: number;
  y: number;
}

/** Deterministic hash → [0, 1). */
export function hash01(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Seed for one shape on one boil frame. */
export function seedFor(id: number, boilFrame: number): number {
  return id * 0.6180339 + boilFrame * 17.31;
}

/** Subdivide the outline every BOIL_SEGMENT px and jitter each point by up to BOIL_AMOUNT. */
export function wobble(pts: readonly Pt[], seed: number, closed: boolean, amount = T.BOIL_AMOUNT): Pt[] {
  const seg = Math.max(4, T.BOIL_SEGMENT);
  const out: Pt[] = [];
  const n = pts.length;
  const edges = closed ? n : n - 1;
  let k = 0;
  const jitter = (x: number, y: number) => {
    k++;
    out.push({
      x: x + (hash01(seed + k * 1.37) * 2 - 1) * amount,
      y: y + (hash01(seed + k * 2.71 + 5.1) * 2 - 1) * amount,
    });
  };
  for (let i = 0; i < edges; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / seg));
    for (let s = 0; s < steps; s++) jitter(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
  }
  if (!closed && n > 0) jitter(pts[n - 1]!.x, pts[n - 1]!.y);
  return out;
}

export interface InkStyle {
  fill?: number;
  fillAlpha?: number;
  /** Outline colour; defaults to ink. Pass null for no outline. */
  line?: number | null;
  lineWidth?: number;
  /** How far the edge strays (px); defaults to BOIL_AMOUNT. Small details use less. */
  amount?: number;
}

/** Filled, ink-outlined wobbly polygon. */
export function inkShape(g: Phaser.GameObjects.Graphics, pts: readonly Pt[], seed: number, style: InkStyle = {}): void {
  const w = wobble(pts, seed, true, style.amount ?? T.BOIL_AMOUNT);
  if (style.fill !== undefined) {
    g.fillStyle(style.fill, style.fillAlpha ?? 1);
    g.fillPoints(w, true);
  }
  if (style.line !== null) {
    g.lineStyle(style.lineWidth ?? T.INK_LINE_WIDTH, style.line ?? PALETTE.ink, 1);
    g.strokePoints(w, true);
  }
}

/** Open wobbly ink line through the given points. */
export function inkLine(g: Phaser.GameObjects.Graphics, pts: readonly Pt[], seed: number, width = T.INK_LINE_WIDTH, color: number = PALETTE.ink, alpha = 1): void {
  const w = wobble(pts, seed, false);
  g.lineStyle(width, color, alpha);
  g.strokePoints(w, false);
}

export function rectPts(x: number, y: number, w: number, h: number): Pt[] {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

/**
 * An arched window: straight sides with a round top (radius half the width), bottom flat.
 * Used by the tower's windows and the glow around them.
 */
export function archPts(x: number, y: number, w: number, h: number): Pt[] {
  const r = Math.min(w / 2, h);
  const out: Pt[] = [
    { x, y: y + h },
    { x, y: y + r },
  ];
  const n = Math.max(6, Math.round(r / 3));
  for (let i = 1; i < n; i++) {
    const a = Math.PI + (Math.PI * i) / n;
    out.push({ x: x + w / 2 + Math.cos(a) * (w / 2), y: y + r + Math.sin(a) * r });
  }
  out.push({ x: x + w, y: y + r }, { x: x + w, y: y + h });
  return out;
}

/** Points around an ellipse (enough that wobble doesn't need to subdivide). */
export function ellipsePts(cx: number, cy: number, rx: number, ry: number, count = 0): Pt[] {
  const n = count || Math.max(10, Math.round((Math.PI * (rx + ry)) / 6));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return out;
}

/** Tracks the line-boil frame from wall time; `tick()` is true when it advanced. */
export class BoilClock {
  frame = 0;
  private t = 0;

  tick(dtSec: number): boolean {
    this.t += dtSec;
    const fps = T.BOIL_FPS;
    if (fps <= 0) return false;
    const f = Math.floor(this.t * fps);
    if (f === this.frame) return false;
    this.frame = f;
    return true;
  }
}
