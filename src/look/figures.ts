import type Phaser from 'phaser';
import { TUNING as T, type ProfileName } from '../tuning';
import { PALETTE } from '../palette';
import { ellipsePts, hash01, wobble, type Pt } from './sketch';

/**
 * The people, drawn in code as riso shapes: the courier (the player) in every pose, the three
 * strangers standing in the climb (Odile the baker, Brann the blacksmith, Pip the kid), and the
 * same three leaning out of their windows as catchers in the fall.
 *
 * Every figure is built in design units: feet at 0,0, y up is negative, x forward is positive
 * (mirrored by the facing). Ink outlines boil with the seed; faces are paper with ink dot eyes and
 * one expression line. Colours stay the stranger's own (coral, teal, mustard), so the catch
 * profiles read the same as before. None of this touches a hitbox.
 */

type G = Phaser.GameObjects.Graphics;
type XY = [number, number];

/** Strangers' bodies are a halftone of their colour, so even the coral baker reads apart from the solid coral player. */
export const BODY_TINT = 0.6;

const COLOR: Record<ProfileName, number> = {
  soft: PALETTE.coral,
  springy: PALETTE.teal,
  sideways: PALETTE.mustard,
};

/** A figure's placement: origin (the feet), scale and facing (1 = faces right). */
interface Frame {
  ox: number;
  oy: number;
  s: number;
  f: number;
}

const at = (fr: Frame, x: number, y: number): Pt => ({ x: fr.ox + x * fr.f * fr.s, y: fr.oy + y * fr.s });
const path = (fr: Frame, list: readonly XY[]): Pt[] => list.map(([x, y]) => at(fr, x, y));
const ell = (fr: Frame, cx: number, cy: number, rx: number, ry: number, n = 14): Pt[] =>
  ellipsePts(0, 0, rx, ry, n).map((p) => at(fr, cx + p.x, cy + p.y));

/** Small parts boil less, so faces and hands don't swim. */
const SMALL = 0.55;
/** Line widths shrink with small figures (cards, the result row) so details don't drown in ink. */
let lineScale = 1;
const setLineScale = (scale: number) => {
  lineScale = Math.max(0.45, Math.min(1, scale));
};

function fill(g: G, pts: readonly Pt[], seed: number, color: number, alpha = 1, lw: number | null = T.INK_LINE_WIDTH, amount = T.BOIL_AMOUNT): void {
  const w = wobble(pts, seed, true, amount);
  g.fillStyle(color, alpha).fillPoints(w, true);
  if (lw !== null) g.lineStyle(lw * lineScale, PALETTE.ink, 1).strokePoints(w, true);
}

function line(g: G, pts: readonly Pt[], seed: number, lw: number, color: number = PALETTE.ink, alpha = 1, amount = T.BOIL_AMOUNT * SMALL): void {
  g.lineStyle(lw * lineScale, color, alpha).strokePoints(wobble(pts, seed, false, amount), false);
}

/** Outline of a thick stroke with round ends along a polyline (arms, legs, handles). */
function thickPath(p: readonly Pt[], r: number): Pt[] {
  const n = p.length;
  const nrm: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = p[Math.max(0, i - 1)]!;
    const b = p[Math.min(n - 1, i + 1)]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    nrm.push({ x: -dy / len, y: dx / len });
  }
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) out.push({ x: p[i]!.x + nrm[i]!.x * r, y: p[i]!.y + nrm[i]!.y * r });
  const cap = (c: Pt, nv: Pt, start: number) => {
    const base = Math.atan2(nv.y, nv.x) + start;
    for (let k = 1; k < 6; k++) {
      const a = base - (Math.PI * k) / 6;
      out.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r });
    }
  };
  cap(p[n - 1]!, nrm[n - 1]!, 0);
  for (let i = n - 1; i >= 0; i--) out.push({ x: p[i]!.x - nrm[i]!.x * r, y: p[i]!.y - nrm[i]!.y * r });
  cap(p[0]!, nrm[0]!, Math.PI);
  return out;
}

/** An arm or a leg: a round-ended stroke in a colour, outlined in ink. */
function limb(g: G, fr: Frame, list: readonly XY[], r: number, color: number, seed: number, alpha = 1, lw = T.INK_LINE_WIDTH * 0.85): void {
  fill(g, thickPath(path(fr, list), r * fr.s), seed, color, alpha, lw, T.BOIL_AMOUNT * SMALL);
}

function dot(g: G, fr: Frame, x: number, y: number, rx: number, ry: number, seed: number, color: number = PALETTE.ink): void {
  fill(g, ell(fr, x, y, rx, ry, 8), seed, color, 1, null, T.BOIL_AMOUNT * 0.3);
}

/** A paper hand or face part with an ink edge. */
function paperBlob(g: G, fr: Frame, x: number, y: number, rx: number, ry: number, seed: number, lw = T.INK_LINE_WIDTH * 0.8): void {
  fill(g, ell(fr, x, y, rx, ry, 10), seed, PALETTE.paper, 1, lw, T.BOIL_AMOUNT * SMALL);
}

/** Two dot eyes (or, blinking, two short lines) centred on cx, cy. */
function eyes(g: G, fr: Frame, cx: number, cy: number, gap: number, r: number, blink: boolean, seed: number): void {
  for (const side of [-1, 1]) {
    const x = cx + side * gap;
    if (blink) line(g, path(fr, [[x - r * 1.1, cy], [x + r * 1.1, cy]]), seed + side, Math.max(1.3, r * 0.9 * fr.s));
    else dot(g, fr, x, cy, r, r * 1.25, seed + side * 3.1);
  }
}

/** Points along circular arcs (centre x, y, radius, from and to angle in degrees), joined. */
function arcs(list: readonly [number, number, number, number, number][]): XY[] {
  const out: XY[] = [];
  for (const [cx, cy, r, a0, a1] of list) {
    const n = Math.max(3, Math.round(Math.abs(a1 - a0) / 25));
    for (let i = 0; i <= n; i++) {
      const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  }
  return out;
}

/** A blink lasts 130 ms and comes every 2.8 to 5 s, out of step for each figure. */
export function blinking(id: number, timeSec: number): boolean {
  const period = 2.8 + hash01(id * 1.7) * 2.2;
  return (timeSec + hash01(id * 3.3) * period) % period < 0.13;
}

// ---------------------------------------------------------------- the courier

export type PlayerPose = 'stand' | 'walk' | 'climb' | 'carry' | 'fall' | 'squash' | 'hold';

export interface CourierLook {
  pose: PlayerPose;
  /** 1 faces right, -1 left, 0 straight out of the screen. */
  facing: -1 | 0 | 1;
  /** Walking and climbing frame. */
  step: 0 | 1;
  /** Legs stride (walking, or walking while carrying). */
  walking: boolean;
  lookX: number;
  lookY: number;
  blink: boolean;
  /** A failed landing or a crush: X eyes. */
  hurt: boolean;
  /** -1..1, a slow rise and fall of the shoulders. */
  breath: number;
}

const COAT_SIDE: XY[] = [[-8, -32], [8, -32], [11, -24], [14, -10], [10, -8], [0, -7.5], [-10, -8], [-15, -10], [-12, -24]];
const COAT_FRONT: XY[] = [[-9, -32], [9, -32], [12, -24], [15, -9], [6, -7.5], [0, -7], [-6, -7.5], [-15, -9], [-12, -24]];
const COAT_FLARE: XY[] = [[-9, -32], [9, -32], [12, -24], [18, -11], [8, -9], [0, -8], [-8, -9], [-18, -11], [-12, -24]];

/**
 * The courier: a small figure in a coral raincoat with a hood, an oversized ink satchel and dot
 * eyes, w × h px with the feet at x, y (34 × 46 is the hitbox). Side view standing, walking,
 * carrying and holding; back view climbing; front view falling, squashed and holding.
 */
export function drawCourier(g: G, x: number, y: number, h: number, seed: number, o: CourierLook): void {
  const view = o.pose === 'climb' ? 'back' : o.pose === 'fall' || o.pose === 'squash' || (o.pose === 'hold' && o.facing === 0) ? 'front' : 'side';
  const fr: Frame = { ox: x, oy: y, s: h / 46, f: view === 'side' ? (o.facing === 0 ? 1 : o.facing) : 1 };
  setLineScale(fr.s);
  const lw = T.INK_LINE_WIDTH;
  const coral = PALETTE.coral;
  const ink = PALETTE.ink;
  // The walking bob: on the passing frame everything above the legs rides a pixel higher.
  const bob = o.walking && o.step === 1 ? -1.2 : 0;
  const up: Frame = { ...fr, oy: fr.oy + bob * fr.s };
  const br = o.breath * 0.5;

  if (view === 'side') {
    // Back arm, behind the coat.
    const backArm: XY[] =
      o.pose === 'carry' ? [[-2, -25], [-1, -51]]
      : o.pose === 'hold' ? [[-1, -23], [6, -19], [10, -20]]
      : o.walking ? (o.step === 0 ? [[-2, -23], [-9, -14]] : [[-2, -23], [-3, -12]])
      : [[-2, -23], [-5, -12]];
    limb(g, up, backArm, 2.7, coral, seed + 1);
    dot(g, up, backArm[backArm.length - 1]![0], backArm[backArm.length - 1]![1], 2.6, 2.6, seed + 2);
    // Legs and boots.
    const legs: [XY, XY][] = !o.walking
      ? [[[-4, -9], [-4, -3]], [[4, -9], [4, -3]]]
      : o.step === 0
        ? [[[-3, -9], [-8, -3]], [[3, -9], [8, -3]]]
        : [[[0, -9], [-1, -3]], [[1, -9], [3, -5]]];
    legs.forEach(([a, b], i) => {
      limb(g, fr, [a, b], 2.6, ink, seed + 3 + i);
      fill(g, ell(fr, b[0] + 1.2, b[1] + 1.4, 4, 2.3, 9), seed + 5 + i, ink, 1, null, T.BOIL_AMOUNT * 0.4);
    });
    fill(g, path(up, COAT_SIDE.map(([px, py]) => [px, py < -20 ? py + br : py])), seed + 7, coral, 1, lw);
    // Hood: a dome that hangs back a little, and the face looking out of it.
    fill(g, ell(up, -1, -35.5 + br, 12.5, 10.8, 16), seed + 9, coral, 1, lw);
    line(g, path(up, [[-9, -40 + br], [-11.5, -33 + br], [-9, -27.5 + br]]), seed + 8, 1.2, PALETTE.ink, 0.7);
    fill(g, ell(up, 4.4, -34.6 + br, 6.5, 6, 12), seed + 10, PALETTE.paper, 1, lw * 0.75, T.BOIL_AMOUNT * SMALL);
    const lx = Math.max(-1, Math.min(1, o.lookX * fr.f)) * 1.2;
    const ly = o.pose === 'carry' ? -1.4 : o.lookY * 1.4;
    eyes(g, up, 5.2 + lx, -35.6 + ly + br, 2.2, 1.45, o.blink, seed + 11);
    if (o.pose !== 'carry') line(g, path(up, [[4 + lx, -31.8 + br], [5.4 + lx, -30.9 + br], [7 + lx, -32 + br]]), seed + 13, 1.4);
    else dot(g, up, 5.4, -31.6 + br, 1.3, 1.5, seed + 13);
    // The satchel, big, on the back hip, its strap across the chest.
    line(g, path(up, [[-9, -22], [7, -31 + br]]), seed + 14, 2.4 * fr.s, ink, 1, T.BOIL_AMOUNT * SMALL);
    fill(g, path(up, [[-21, -24], [-6, -24], [-5.5, -11], [-8, -9.5], [-19, -9.5], [-21.5, -11]]), seed + 15, ink, 1, lw * 0.8, T.BOIL_AMOUNT * SMALL);
    line(g, path(up, [[-21, -19], [-13.5, -17.5], [-6, -19]]), seed + 16, 1.5 * fr.s, PALETTE.paper, 0.75);
    fill(g, path(up, [[-15, -19], [-12, -19], [-12, -15.5], [-15, -15.5]]), seed + 17, PALETTE.mustard, 1, null, 0.3);
    // Front arm.
    const frontArm: XY[] =
      o.pose === 'carry' ? [[4, -25], [6, -52]]
      : o.pose === 'hold' ? [[4, -23], [10, -20], [13, -19]]
      : o.walking ? (o.step === 0 ? [[3, -23], [11, -14]] : [[3, -23], [5, -12]])
      : [[3, -23], [7, -12]];
    limb(g, up, frontArm, 2.8, coral, seed + 18);
    dot(g, up, frontArm[frontArm.length - 1]![0], frontArm[frontArm.length - 1]![1], 2.7, 2.7, seed + 19);
    return;
  }

  if (view === 'back') {
    // Climbing, seen from behind: arms reach rung over rung, one knee up.
    const a = o.step === 0 ? 1 : -1;
    const legL: XY[] = a === 1 ? [[-4, -11], [-4, -6]] : [[-4, -9], [-4, -2]];
    const legR: XY[] = a === 1 ? [[4, -9], [4, -2]] : [[4, -11], [4, -6]];
    [legL, legR].forEach((l, i) => {
      limb(g, fr, l, 2.6, ink, seed + 3 + i);
      fill(g, ell(fr, l[1]![0], l[1]![1] + 1.2, 3.4, 2.4, 9), seed + 5 + i, ink, 1, null, T.BOIL_AMOUNT * 0.4);
    });
    fill(g, path(fr, COAT_FRONT), seed + 7, coral, 1, lw);
    const armL: XY[] = a === 1 ? [[-8, -28], [-10, -50]] : [[-8, -28], [-10, -39]];
    const armR: XY[] = a === 1 ? [[8, -28], [10, -39]] : [[8, -28], [10, -50]];
    for (const [i, arm] of [armL, armR].entries()) {
      limb(g, fr, arm, 2.8, coral, seed + 18 + i);
      dot(g, fr, arm[1]![0], arm[1]![1], 2.7, 2.7, seed + 20 + i);
    }
    fill(g, path(fr, [[-4, -44], [0, -48], [4, -44]]), seed + 8, coral, 1, lw * 0.85, T.BOIL_AMOUNT * SMALL);
    fill(g, ell(fr, 0, -34, 12.5, 11.5, 16), seed + 9, coral, 1, lw);
    line(g, path(fr, [[0, -45], [0, -27]]), seed + 10, 1.3);
    // The satchel on the back, straps over the shoulders.
    line(g, path(fr, [[-7, -31], [-8, -22]]), seed + 12, 2.2);
    line(g, path(fr, [[7, -31], [8, -22]]), seed + 13, 2.2);
    fill(g, path(fr, [[-11, -25], [11, -25], [11.5, -11], [9, -9], [-9, -9], [-11.5, -11]]), seed + 15, ink, 1, lw * 0.8, T.BOIL_AMOUNT * SMALL);
    line(g, path(fr, [[-11, -19], [0, -17], [11, -19]]), seed + 16, 1.5, PALETTE.paper, 0.75);
    fill(g, path(fr, [[-1.8, -18.5], [1.8, -18.5], [1.8, -14.5], [-1.8, -14.5]]), seed + 17, PALETTE.mustard, 1, null, 0.3);
    return;
  }

  // Front view: falling (arms up), squashed, or holding the parcel out.
  const pose = o.pose;
  const legs: [XY, XY][] =
    pose === 'fall' ? [[[-4, -9], [-9, -2]], [[4, -9], [9, -2]]]
    : pose === 'squash' ? [[[-5, -8], [-8, -3]], [[5, -8], [8, -3]]]
    : [[[-4, -9], [-4, -3]], [[4, -9], [4, -3]]];
  legs.forEach(([a, b], i) => {
    limb(g, fr, [a, b], 2.6, ink, seed + 3 + i);
    fill(g, ell(fr, b[0] + (i === 0 ? -1 : 1), b[1] + 1.4, 3.8, 2.3, 9), seed + 5 + i, ink, 1, null, T.BOIL_AMOUNT * 0.4);
  });
  const arms: XY[][] =
    pose === 'fall' ? [[[-8, -28], [-12, -38], [-15, -47]], [[8, -28], [12, -38], [15, -47]]]
    : pose === 'squash' ? [[[-9, -25], [-19, -21]], [[9, -25], [19, -21]]]
    : [[[-8, -27], [-6, -19]], [[8, -27], [6, -19]]];
  // In a fall the satchel flies up beside the body; otherwise it hangs at the hip.
  const bag: XY[] =
    pose === 'fall' ? [[11, -33], [23, -33], [23.5, -21], [11.5, -21]]
    : [[9, -23], [21, -23], [21.5, -10], [19, -9], [11, -9], [9, -10]];
  if (pose === 'fall') {
    limb(g, fr, arms[1]!, 2.8, coral, seed + 19);
    dot(g, fr, 15, -47, 2.8, 2.8, seed + 21);
  }
  fill(g, path(fr, pose === 'fall' ? COAT_FLARE : COAT_FRONT), seed + 7, coral, 1, lw);
  line(g, path(fr, [[-8, -31], [pose === 'fall' ? 14 : 12, pose === 'fall' ? -31 : -22]]), seed + 14, 2.4, ink, 1);
  fill(g, path(fr, bag), seed + 15, ink, 1, lw * 0.8, T.BOIL_AMOUNT * SMALL);
  const bx = pose === 'fall' ? 17.2 : 15.2;
  const by = pose === 'fall' ? -28 : -17.5;
  fill(g, path(fr, [[bx - 1.6, by], [bx + 1.6, by], [bx + 1.6, by + 3.4], [bx - 1.6, by + 3.4]]), seed + 17, PALETTE.mustard, 1, null, 0.3);
  fill(g, path(fr, [[-4, -44], [0, -48], [4, -44]]), seed + 8, coral, 1, lw * 0.85, T.BOIL_AMOUNT * SMALL);
  fill(g, ell(fr, 0, -34, 12.5, 11.5, 16), seed + 9, coral, 1, lw);
  fill(g, ell(fr, 0, -33, 7.4, 6.8, 12), seed + 10, PALETTE.paper, 1, lw * 0.75, T.BOIL_AMOUNT * SMALL);
  const lx = Math.max(-1, Math.min(1, o.lookX)) * 1.4;
  const ly = (pose === 'fall' ? Math.max(0.4, o.lookY) : o.lookY) * 1.4;
  if (o.hurt) {
    for (const side of [-1, 1]) {
      const ex = side * 2.9;
      line(g, path(fr, [[ex - 1.5, -35.5], [ex + 1.5, -32.5]]), seed + 11 + side, 1.5);
      line(g, path(fr, [[ex - 1.5, -32.5], [ex + 1.5, -35.5]]), seed + 12 + side, 1.5);
    }
    line(g, path(fr, [[-2.6, -29.6], [-1.3, -30.4], [0, -29.6], [1.3, -30.4], [2.6, -29.6]]), seed + 13, 1.3);
  } else if (pose === 'squash') {
    // Eyes squeezed shut by the impact.
    line(g, path(fr, [[-4.4, -35.4], [-2.2, -34], [-4.4, -32.6]]), seed + 11, 1.5);
    line(g, path(fr, [[4.4, -35.4], [2.2, -34], [4.4, -32.6]]), seed + 12, 1.5);
    line(g, path(fr, [[-2.2, -30], [2.2, -30]]), seed + 13, 1.4);
  } else {
    eyes(g, fr, lx, -34 + ly, 2.9, 1.5, o.blink, seed + 11);
    if (pose === 'fall') dot(g, fr, lx * 0.6, -30, 1.4, 1.7, seed + 13);
    else line(g, path(fr, [[-1.8 + lx * 0.5, -30.2], [lx * 0.5, -29.3], [1.8 + lx * 0.5, -30.2]]), seed + 13, 1.4);
  }
  const armsFront = pose === 'fall' ? [arms[0]!] : arms;
  armsFront.forEach((arm, i) => {
    limb(g, fr, arm, 2.8, coral, seed + 18 + i);
    const end = arm[arm.length - 1]!;
    dot(g, fr, end[0], end[1], 2.7, 2.7, seed + 22 + i);
  });
}

// ---------------------------------------------------------------- the strangers, standing

/** Visual width and the top of each stranger (px above the feet). Not a hitbox: strangers have none. */
export const STRANGER_DIMS: Record<ProfileName, { w: number; top: number }> = {
  soft: { w: 34, top: 60 },
  springy: { w: 36, top: 52 },
  sideways: { w: 20, top: 40 },
};

export interface StrangerLook {
  /** Which way they face: 1 right, -1 left. */
  facing: -1 | 1;
  /** -1..1, where the eyes look. */
  lookX: number;
  blink: boolean;
  breath: number;
  /** Odile: holding her loaf out on this side (screen direction), or null. */
  holding: -1 | 1 | null;
  /** Waving from their window: the arm's swing, -1..1, or null. */
  wave: number | null;
  /** Full colour instead of the halftone body (cards, the result row). */
  solid?: boolean;
}

/**
 * A stranger standing, feet at x, y, `scale` 1 = the climb's size.
 * Odile: round, a mustard apron, a flour-dusted baker's hat. Brann: broad and square, a teal
 * leather apron, a hammer, thick arms, a square beard. Pip: small and wiry, a striped shirt, a cap
 * worn backwards.
 */
export function drawStranger(g: G, type: ProfileName, x: number, y: number, scale: number, seed: number, o: StrangerLook): void {
  const fr: Frame = { ox: x, oy: y, s: scale, f: o.facing };
  setLineScale(scale);
  const tint = o.solid ? 1 : BODY_TINT;
  if (type === 'soft') drawOdile(g, fr, seed, o, tint);
  else if (type === 'springy') drawBrann(g, fr, seed, o, tint);
  else drawPip(g, fr, seed, o, tint);
}

function drawOdile(g: G, fr: Frame, seed: number, o: StrangerLook, tint: number): void {
  const lw = T.INK_LINE_WIDTH;
  const coral = PALETTE.coral;
  const br = o.breath * 0.6;
  // Arms are placed in screen terms when she holds the loaf out, so they reach it on either side.
  const armFr: Frame = o.holding !== null ? { ...fr, f: o.holding } : fr;
  const handsOnBread: XY[][] = [[[-5, -26], [6, -22], [12, -14]], [[6, -26], [12, -20], [14, -20]]];
  const handsOnBelly: XY[][] = [[[-10, -25], [-12, -19], [-6, -15]], [[10, -25], [12, -19], [6, -15]]];
  const arms = o.holding !== null ? handsOnBread : handsOnBelly;
  if (o.holding !== null) {
    limb(g, armFr, arms[0]!, 3, coral, seed + 1);
    paperBlob(g, armFr, 12, -14, 2.8, 2.8, seed + 2);
  }
  for (const side of [-1, 1]) fill(g, ell(fr, side * 6.5, -1.8, 4.8, 2.4, 9), seed + 3 + side, PALETTE.ink, 1, null, T.BOIL_AMOUNT * 0.4);
  // The round body, flat where it stands.
  const body = ellipsePts(0, -17.5, 17 + br * 0.4, 17.5 + br, 22).map((p) => at(fr, p.x, Math.min(p.y, -1.2)));
  fill(g, body, seed + 5, coral, tint, lw);
  fill(g, path(fr, [[-4.5, -28 + br], [5.5, -28 + br], [6.5, -22], [11.5, -20.5], [13, -10], [10.5, -3.5], [1, -2.8], [-9, -3.5], [-12, -10], [-10.5, -20.5], [-5.5, -22]]), seed + 6, PALETTE.mustard, 1, lw * 0.8);
  line(g, path(fr, [[0, -12], [3, -10.8], [6, -12]]), seed + 7, 1.4);
  // Head, rosy cheeks, a smile.
  fill(g, ell(fr, 1, -37 + br, 9.5, 9.5, 16), seed + 8, PALETTE.paper, 1, lw);
  const fx = 1.6 + Math.max(-1, Math.min(1, o.lookX * fr.f)) * 1.6;
  for (const side of [-1, 1]) fill(g, ell(fr, fx + side * 5.6, -34.2 + br, 2.2, 1.5, 8), seed + 9 + side, coral, 0.6, null, 0.3);
  eyes(g, fr, fx, -38 + br, 3.2, 1.5, o.blink, seed + 11);
  line(g, path(fr, [[fx - 2.6, -33.6 + br], [fx, -32.2 + br], [fx + 2.6, -33.6 + br]]), seed + 13, 1.5);
  // The baker's hat: a band and three puffs, with flour on it.
  const hat = arcs([[-6, -51.5, 5, 150, 280], [0, -54, 6, 205, 335], [6, -51.5, 5, 260, 390]]);
  fill(g, path(fr, ([[-8.5, -45], ...hat, [8.5, -45]] as XY[]).map(([px, py]) => [px, py + br] as XY)), seed + 14, PALETTE.paper, 1, lw * 0.9);
  line(g, path(fr, [[-8.3, -48 + br], [8.3, -48 + br]]), seed + 15, 1.4);
  for (let i = 0; i < 5; i++) {
    const px = -6 + hash01(i * 3.7 + 1) * 12;
    const py = -50 - hash01(i * 5.1 + 2) * 6;
    dot(g, fr, px, py + br, 0.7, 0.7, seed + 16 + i, PALETTE.ink);
  }
  g.lineStyle(1, PALETTE.ink, 0.55);
  for (const [px, py, r] of [[-11.5, -46, 1.6], [11, -55, 1.2], [13, -48, 0.9]] as const) {
    g.fillStyle(PALETTE.paper, 1).fillPoints(ell(fr, px, py + br, r, r, 6), true);
    g.strokePoints(ell(fr, px, py + br, r, r, 6), true);
  }
  // Arms in front: on the belly, holding the loaf, or one waving.
  if (o.holding !== null) {
    limb(g, armFr, arms[1]!, 3, coral, seed + 22);
    paperBlob(g, armFr, 14, -20, 2.8, 2.8, seed + 23);
  } else if (o.wave !== null) {
    limb(g, fr, handsOnBelly[0]!, 3, coral, seed + 22);
    paperBlob(g, fr, -6, -15, 2.8, 2.8, seed + 23);
    const wx = 15 + o.wave * 4;
    limb(g, fr, [[10, -25], [15, -33], [wx, -45]], 3, coral, seed + 24);
    paperBlob(g, fr, wx, -46, 3.2, 3.2, seed + 25);
  } else {
    for (const [i, arm] of handsOnBelly.entries()) {
      limb(g, fr, arm, 3, coral, seed + 22 + i * 2);
      const end = arm[arm.length - 1]!;
      paperBlob(g, fr, end[0], end[1], 2.8, 2.8, seed + 23 + i * 2);
    }
  }
}

function drawBrann(g: G, fr: Frame, seed: number, o: StrangerLook, tint: number): void {
  const lw = T.INK_LINE_WIDTH;
  const teal = PALETTE.teal;
  const ink = PALETTE.ink;
  const br = o.breath * 0.6;
  for (const side of [-1, 1]) {
    limb(g, fr, [[side * 6, -11], [side * 6, -4]], 3.4, ink, seed + 1 + side);
    fill(g, ell(fr, side * 7.5, -2.2, 5.6, 2.7, 9), seed + 3 + side, ink, 1, null, T.BOIL_AMOUNT * 0.4);
  }
  // Back arm (the one without the hammer), behind the body.
  const waveArm: XY[] = [[-15, -33 + br], [-22, -40], [-19 + (o.wave ?? 0) * 4, -50]];
  const restArm: XY[] = [[-15, -33 + br], [-19, -24], [-18, -15]];
  const backArm = o.wave !== null ? waveArm : restArm;
  limb(g, fr, backArm, 4.2, teal, seed + 5, tint);
  // Square body, then the leather apron with its rivets and pocket.
  fill(g, path(fr, [[-17, -36 + br], [17, -36 + br], [16, -12], [13, -9], [-13, -9], [-16, -12]]), seed + 6, teal, tint, lw);
  fill(g, path(fr, [[-7, -35 + br], [7, -35 + br], [7, -29], [12, -28], [12.5, -6], [-12.5, -6], [-12, -28], [-7, -29]]), seed + 7, teal, 1, lw * 0.8);
  for (const side of [-1, 1]) dot(g, fr, side * 4.6, -32 + br, 1.1, 1.1, seed + 8 + side);
  line(g, path(fr, [[-4, -21], [-4, -14], [5, -14], [5, -21]]), seed + 10, 1.3, PALETTE.paper, 0.8);
  const end = backArm[backArm.length - 1]!;
  paperBlob(g, fr, end[0], end[1], 3.8, 3.8, seed + 11);
  // Square head: crew cut, a square beard, one heavy brow.
  fill(g, path(fr, [[-8.5, -52 + br], [8.5, -52 + br], [9, -37], [-9, -37]]), seed + 12, PALETTE.paper, 1, lw);
  fill(g, path(fr, [[-8.8, -52.5 + br], [8.8, -52.5 + br], [8.8, -50.3 + br], [-8.8, -50.3 + br]]), seed + 13, ink, 1, null, T.BOIL_AMOUNT * SMALL);
  fill(g, path(fr, [[-9, -40.5 + br], [-3, -40 + br], [-1.5, -41 + br], [1.5, -41 + br], [3, -40 + br], [9, -40.5 + br], [8.5, -37], [4.5, -33.5], [-4.5, -33.5], [-8.5, -37]]), seed + 14, ink, 1, null, T.BOIL_AMOUNT * SMALL);
  const fx = 1 + Math.max(-1, Math.min(1, o.lookX * fr.f)) * 1.5;
  eyes(g, fr, fx, -44.4 + br, 3.2, 1.4, o.blink, seed + 15);
  line(g, path(fr, [[fx - 6.5, -47.8 + br], [fx, -46.6 + br], [fx + 6.5, -47.8 + br]]), seed + 17, 2.4);
  // The hammer, raised in the front hand beside his head.
  limb(g, fr, [[23, -17], [23, -39]], 1.7, ink, seed + 18);
  fill(g, path(fr, [[16.5, -45], [29.5, -45], [29.5, -38], [16.5, -38]]), seed + 19, ink, 1, lw * 0.6, T.BOIL_AMOUNT * SMALL);
  line(g, path(fr, [[18, -43], [28, -43]]), seed + 20, 1.2, PALETTE.paper, 0.7);
  limb(g, fr, [[14, -32 + br], [22, -28], [23, -23]], 4.2, teal, seed + 21, tint);
  paperBlob(g, fr, 23, -23, 3.9, 3.9, seed + 22);
}

function drawPip(g: G, fr: Frame, seed: number, o: StrangerLook, tint: number): void {
  const lw = T.INK_LINE_WIDTH;
  const mustard = PALETTE.mustard;
  const ink = PALETTE.ink;
  const br = o.breath * 0.5;
  for (const side of [-1, 1]) {
    limb(g, fr, [[side * 3, -12], [side * 4, -2.5]], 1.4, ink, seed + 1 + side);
    fill(g, ell(fr, side * 4.5 + 1, -1.5, 3.8, 2, 9), seed + 3 + side, ink, 1, null, T.BOIL_AMOUNT * 0.4);
  }
  fill(g, path(fr, [[-6.5, -14.5], [6.5, -14.5], [7, -9], [1.2, -9], [0, -11], [-1.2, -9], [-7, -9]]), seed + 5, ink, 0.55, lw * 0.7, T.BOIL_AMOUNT * SMALL);
  const backArm: XY[] = [[-6, -24 + br], [-9, -15]];
  limb(g, fr, backArm, 1.9, mustard, seed + 6);
  paperBlob(g, fr, -9.4, -14.4, 2.1, 2.1, seed + 7, lw * 0.7);
  // The striped shirt.
  fill(g, path(fr, [[-5.5, -26.5 + br], [5.5, -26.5 + br], [7.5, -24], [7.5, -13.5], [-7.5, -13.5], [-7.5, -24]]), seed + 8, mustard, tint, lw);
  for (const sy of [-22, -17.5]) line(g, path(fr, [[-7, sy], [7, sy]]), seed + 9 + sy, 2, ink, 1);
  // Big head, the cap on backwards, a lopsided grin.
  fill(g, ell(fr, 1, -32 + br, 7.6, 7.6, 14), seed + 12, PALETTE.paper, 1, lw);
  fill(g, path(fr, [[-5, -35.2 + br], [-13.5, -35 + br], [-13.5, -32.6 + br], [-5, -33 + br]]), seed + 13, mustard, 1, lw * 0.7, T.BOIL_AMOUNT * SMALL);
  const cap = ellipsePts(0, 0, 8.2, 5.8, 14)
    .filter((p) => p.y <= 0.01)
    .map((p) => [1 + p.x, -34.6 + p.y + br] as XY);
  fill(g, path(fr, cap), seed + 14, mustard, 1, lw * 0.85, T.BOIL_AMOUNT * SMALL);
  dot(g, fr, 1, -40.6 + br, 1.2, 1, seed + 15);
  const fx = 2 + Math.max(-1, Math.min(1, o.lookX * fr.f)) * 1.4;
  eyes(g, fr, fx, -31.6 + br, 2.6, 1.3, o.blink, seed + 16);
  line(g, path(fr, [[fx - 2.4, -28 + br], [fx + 0.4, -27.3 + br], [fx + 2.8, -28.9 + br]]), seed + 18, 1.4);
  const frontArm: XY[] = o.wave !== null ? [[6, -24 + br], [11, -31], [10 + o.wave * 3, -39]] : [[6, -24 + br], [9.5, -15]];
  limb(g, fr, frontArm, 1.9, mustard, seed + 19);
  const end = frontArm[frontArm.length - 1]!;
  paperBlob(g, fr, end[0], end[1], 2.3, 2.3, seed + 20, lw * 0.7);
}

/** The outline of a stranger, one shape, for the faint and outlined figures in the result row. */
export function strangerSilhouette(type: ProfileName, cx: number, footY: number, scale: number): Pt[] {
  const fr: Frame = { ox: cx, oy: footY, s: scale, f: 1 };
  if (type === 'soft') {
    return path(fr, [[-14, 0], [14, 0], [17, -12], [15, -24], [9, -30], [9.5, -38], [8.5, -45], [11, -50], [9, -56], [4, -59.5], [-4, -59.5], [-9, -56], [-11, -50], [-8.5, -45], [-9.5, -38], [-9, -30], [-15, -24], [-17, -12]]);
  }
  if (type === 'springy') {
    return path(fr, [[-12, 0], [12, 0], [14, -9], [16, -12], [19, -18], [21, -18], [21, -38], [16.5, -38], [16.5, -45], [29.5, -45], [29.5, -38], [25, -38], [27, -24], [22, -31], [17, -36], [8.5, -37], [8.5, -52], [-8.5, -52], [-8.5, -37], [-17, -36], [-21, -24], [-20, -14], [-14, -9]]);
  }
  return path(fr, [[-7.5, 0], [8.5, 0], [7.5, -9], [9.5, -14.5], [7.5, -26], [8.5, -30], [9, -36], [4, -40.5], [-3, -40.5], [-6, -37], [-13.5, -35], [-13.5, -32.5], [-7.5, -30], [-7.5, -26], [-9.5, -14.5], [-7.5, -9]]);
}

/** Where the eyes sit on a stranger (design units), for faces drawn over a silhouette. */
export function strangerEyes(type: ProfileName): { x: number; y: number; gap: number } {
  return type === 'soft' ? { x: 1.6, y: -38, gap: 3.2 } : type === 'springy' ? { x: 1, y: -44.6, gap: 3.2 } : { x: 2, y: -31.6, gap: 2.6 };
}

// ---------------------------------------------------------------- the strangers as catchers

export interface CatcherLook {
  blink: boolean;
  breath: number;
}

/**
 * A stranger leaning out of their window to catch you. Local coordinates: u runs from the wall
 * (0) out across the shaft to the reach L, multiplied by d (+1 for a left-wall catcher, -1 for a
 * right-wall one); v runs down from the landing surface (0) through the catcher's thickness H.
 * The window behind them spans u -42..0 and v -34..H. The top edge across 0..L stays flush with
 * the hitbox top: that's what the player lands on.
 *
 * Odile: arms wide over a big pillowy belly. Brann: arms braced straight out like a springboard,
 * on a spring. Pip: leaning out sideways with one arm swung out, in his striped shirt.
 */
export function drawCatcherFigure(g: G, type: ProfileName, d: 1 | -1, L: number, H: number, seed: number, o: CatcherLook): void {
  const fr: Frame = { ox: 0, oy: 0, s: 1, f: d };
  setLineScale(1);
  // at() maps y up as negative, which is what v already is.
  const lw = T.INK_LINE_WIDTH;
  const ink = PALETTE.ink;
  const color = COLOR[type];
  const br = o.breath * 0.5;
  const k = H / 18;

  if (type === 'soft') {
    // Shoulders in the window.
    fill(g, ell(fr, -21, 6, 15, 12, 16), seed + 1, color, BODY_TINT, lw);
    // The far arm, reaching out over the top.
    limb(g, fr, [[-12, -2], [L * 0.5, -0.5], [L - 10, 0.5]], 3, color, seed + 2);
    paperBlob(g, fr, L - 8, -0.5, 3.6, 3.4, seed + 3);
    // The pillowy belly: a soft scalloped top flush with the surface, sagging round underneath.
    const top0 = -10;
    const top1 = L - 9;
    const bumps = Math.max(2, Math.round(L / 34));
    const pts: XY[] = [];
    for (let b = 0; b < bumps; b++) {
      for (let i = 0; i < 6; i++) {
        const t = i / 6;
        pts.push([top0 + ((top1 - top0) * (b + t)) / bumps, 2.4 * k * (1 - Math.sqrt(Math.sin(Math.PI * t)))]);
      }
    }
    const rEnd = H * 0.55;
    for (let i = 0; i <= 6; i++) {
      const a = -Math.PI / 2 + (Math.PI * i) / 6;
      pts.push([top1 + Math.cos(a) * rEnd * 0.9, rEnd + Math.sin(a) * rEnd]);
    }
    const sag = (u: number) => H + 1 + 6 * k * Math.sin(Math.PI * Math.max(0, Math.min(1, (u - top0) / (top1 - top0))));
    for (let i = 1; i < 10; i++) {
      const u = top1 + ((top0 - top1) * i) / 10;
      pts.push([u, sag(u) + br]);
    }
    fill(g, path(fr, pts), seed + 4, color, 1, lw);
    // The apron along the underside, and two soft creases.
    const apron: XY[] = [];
    const a0 = top0 + (top1 - top0) * 0.18;
    const a1 = top0 + (top1 - top0) * 0.82;
    for (let i = 0; i <= 8; i++) {
      const u = a0 + ((a1 - a0) * i) / 8;
      apron.push([u, sag(u) - 1 + br]);
    }
    for (let i = 8; i >= 0; i--) {
      const u = a0 + ((a1 - a0) * i) / 8;
      apron.push([u, sag(u) - 7 * k]);
    }
    fill(g, path(fr, apron), seed + 5, PALETTE.mustard, 1, lw * 0.75, T.BOIL_AMOUNT * SMALL);
    for (const f of [0.35, 0.62]) {
      const u = top0 + (top1 - top0) * f;
      line(g, path(fr, [[u - 5, 6 * k], [u, 8 * k], [u + 5, 6 * k]]), seed + 6 + f, 1.4, ink, 0.7);
    }
    // The near arm, round the front of the belly to the tip, hands open.
    limb(g, fr, [[-8, 4], [L * 0.45, 7 * k], [L - 3, 5 * k]], 3, color, seed + 8);
    paperBlob(g, fr, L - 1, 4.5 * k, 3.8, 3.6, seed + 9);
    // Her head and hat in the window, looking up at you, beaming.
    fill(g, ell(fr, -21, -12 + br, 8.6, 8.6, 14), seed + 10, PALETTE.paper, 1, lw);
    for (const side of [-1, 1]) fill(g, ell(fr, -19 + side * 5, -9.5 + br, 2, 1.4, 8), seed + 11 + side, PALETTE.coral, 0.6, null, 0.3);
    eyes(g, fr, -18.6, -14 + br, 3, 1.4, o.blink, seed + 13);
    fill(g, path(fr, [[-21, -9 + br], [-16.5, -9 + br], [-17.5, -6.5 + br], [-20, -6.5 + br]]), seed + 15, ink, 1, null, 0.3);
    const hat = arcs([[-26, -25.5, 4.5, 150, 280], [-21, -28, 5, 205, 335], [-16, -25.5, 4.5, 260, 390]]);
    fill(g, path(fr, ([[-28, -19.5], ...hat, [-14, -19.5]] as XY[]).map(([u, v]) => [u, v + br] as XY)), seed + 16, PALETTE.paper, 1, lw * 0.85);
    line(g, path(fr, [[-27.8, -22 + br], [-14.2, -22 + br]]), seed + 17, 1.3);
    return;
  }

  if (type === 'springy') {
    // Body and apron in the window.
    fill(g, path(fr, [[-40, -6 + br], [-6, -6 + br], [-4, H + 2], [-40, H + 2]]), seed + 1, color, BODY_TINT, lw);
    fill(g, path(fr, [[-34, -1 + br], [-12, -1 + br], [-11, H + 2], [-35, H + 2]]), seed + 2, color, 1, lw * 0.75);
    // A spring under the braced arms.
    const plateH = Math.min(8, H * 0.44);
    const vc = (plateH + H) / 2;
    const rv = (H - plateH) / 2;
    const u0 = 4;
    const u1 = L * 0.72;
    const loops = Math.max(3, Math.round((u1 - u0) / 12));
    const pitch = (u1 - u0) / loops;
    const coil: Pt[] = [];
    const steps = loops * 12;
    for (let i = 0; i <= steps; i++) {
      const s = (i / steps) * loops * Math.PI * 2;
      coil.push(at(fr, u0 + (s / (Math.PI * 2)) * pitch + Math.sin(s) * pitch * 0.5, vc - Math.cos(s) * rv));
    }
    const wc = wobble(coil, seed + 3, false, T.BOIL_AMOUNT * 0.5);
    g.lineStyle(lw + 2, ink, 1).strokePoints(wc, false);
    g.lineStyle(Math.max(1, lw - 0.5), color, 1).strokePoints(wc, false);
    // Both arms braced straight out, one on the other, as flat as a board.
    fill(g, path(fr, [[-10, 0], [L - 11, 0], [L - 11, plateH], [-10, plateH]]), seed + 4, color, 1, lw);
    line(g, path(fr, [[-6, plateH / 2], [L - 13, plateH / 2]]), seed + 5, 1.2, ink, 0.8);
    line(g, path(fr, [[L - 21, 0.5], [L - 21, plateH - 0.5]]), seed + 6, 1.4);
    // Two fists at the end, knuckles up.
    fill(g, path(fr, [[L - 13, -1.5], [L - 1, -1.5], [L, plateH + 1.5], [L - 13, plateH + 1.5]]), seed + 7, PALETTE.paper, 1, lw * 0.85, T.BOIL_AMOUNT * SMALL);
    for (const u of [L - 9, L - 5]) line(g, path(fr, [[u, -0.5], [u, 2.5]]), seed + 8 + u, 1.2);
    // His head in the window: crew cut, beard, one heavy brow.
    fill(g, path(fr, [[-30, -25 + br], [-13, -25 + br], [-12.5, -9 + br], [-30.5, -9 + br]]), seed + 10, PALETTE.paper, 1, lw);
    fill(g, path(fr, [[-30.3, -25.5 + br], [-12.7, -25.5 + br], [-12.7, -23.3 + br], [-30.3, -23.3 + br]]), seed + 11, ink, 1, null, 0.4);
    fill(g, path(fr, [[-30.5, -13.6 + br], [-12.5, -13.6 + br], [-13, -9 + br], [-16.5, -6 + br], [-27, -6 + br], [-30.5, -9 + br]]), seed + 12, ink, 1, null, 0.4);
    eyes(g, fr, -19.6, -17.6 + br, 3, 1.3, o.blink, seed + 13);
    line(g, path(fr, [[-26, -20.6 + br], [-19.8, -19.6 + br], [-13.8, -20.8 + br]]), seed + 15, 2.3);
    return;
  }

  // Pip: legs kicking inside the window, the striped body leaning out, one arm swung out.
  for (const [i, leg] of ([[[-6, 10], [-22, 4]], [[-6, 14], [-25, 13]]] as XY[][]).entries()) {
    limb(g, fr, leg, 1.5, ink, seed + 1 + i);
    fill(g, ell(fr, leg[1]![0] - 2, leg[1]![1], 3.5, 2, 8), seed + 3 + i, ink, 1, null, 0.4);
  }
  const reachBody = Math.max(30, L * 0.56);
  const slant = H * 0.9;
  fill(g, path(fr, [[-12, 0], [reachBody, 0], [reachBody - slant, H], [-12, H]]), seed + 5, color, 1, lw);
  g.lineStyle(Math.max(1, lw * 0.75), ink, 1);
  for (let u = -4; u + slant < reachBody - 4; u += 11) {
    g.strokePoints(wobble(path(fr, [[u + slant * 0.85, 3], [u + slant * 0.15, H - 3]]), seed + 6 + u, false, T.BOIL_AMOUNT * 0.5), false);
  }
  limb(g, fr, [[reachBody - 8, 3], [L * 0.8, 2.6], [L - 7, 3.4]], 2.5, color, seed + 7);
  line(g, path(fr, [[reachBody - 2, 0.4], [reachBody - 2, 5.6]]), seed + 8, 1.4);
  paperBlob(g, fr, L - 3.5, 3.4, 3.4, 3.2, seed + 9);
  // His head in the window, cap on backwards (the bill points into the room), grinning.
  fill(g, ell(fr, -20, -10 + br, 7.4, 7.4, 14), seed + 10, PALETTE.paper, 1, lw);
  fill(g, path(fr, [[-24, -13 + br], [-33, -12.5 + br], [-33, -10.2 + br], [-24, -10.8 + br]]), seed + 11, color, 1, lw * 0.7, 0.4);
  const cap = ellipsePts(0, 0, 8, 5.6, 14)
    .filter((p) => p.y <= 0.01)
    .map((p) => [-20 + p.x, -12.5 + p.y + br] as XY);
  fill(g, path(fr, cap), seed + 12, color, 1, lw * 0.85, 0.4);
  eyes(g, fr, -17.6, -10 + br, 2.5, 1.25, o.blink, seed + 13);
  line(g, path(fr, [[-20, -6.6 + br], [-17.6, -5.8 + br], [-15.2, -7.4 + br]]), seed + 15, 1.4);
}
