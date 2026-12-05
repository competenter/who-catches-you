import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { artHeight, artTexture, hasArt, placeArt } from './art';
import { archPts, ellipsePts, hash01, inkLine, inkShape, rectPts, seedFor, wobble, type Pt } from './sketch';

export interface TowerLayout {
  shaftLeft: number;
  shaftRight: number;
  roofY: number;
  groundY: number;
  /** Floors in this tower. */
  floors: number;
  sillY: (floor: number) => number;
  /** Ladder x on each floor (it leads up to the next floor, or the roof). Omit for no ladders. */
  ladderX?: (floor: number) => number;
}

/** Halftone strengths: drawn as ink at this alpha, the riso pass turns them into dot screens. */
const WALL_TINT = 0.55;
const SLAB_TINT = 0.35;
/** Warm light in the windows: the dusk outside. */
const GLASS_TINT = 0.5;
const RECESS_TINT = 0.26;
const WOOD_TINT = 0.55;

const BACK_WIN_W = 54;
const RECESS_H = 34; // window height above the catcher's top edge
const WALL_CAP = 24; // side walls stick up this far above the roof
const LADDER_HALF_W = 12; // half the distance between the rails
const LADDER_RUNG_GAP = 24;
const LADDER_POKE = 18; // rails stick up this far through the floor above (or the roof)
const SLAB = 6;
/** Stone courses in the side walls (px), counted from the ground so floors join up. */
const COURSE = 20;
const STONE_W = 30;

/** The sky: how far the dusk reaches above the roof, the far town's height, and the clouds. */
const SKY_DEPTH = 900;
const CLOUDS: { x: number; y: number; w: number; speed: number }[] = [
  { x: 40, y: 330, w: 120, speed: 7 },
  { x: 330, y: 250, w: 150, speed: 4.5 },
  { x: 210, y: 150, w: 96, speed: 10 },
  { x: 460, y: 395, w: 84, speed: 6 },
];

type Clutter = 'plant' | 'chair' | 'crate' | 'lamp' | 'frame' | 'clock' | 'shelf';
const FLOOR_THINGS: Clutter[] = ['plant', 'chair', 'crate', 'lamp'];
const WALL_THINGS: Clutter[] = ['frame', 'clock', 'shelf', 'frame'];

/**
 * The tower drawn as a riso print: halftone stone walls with ink-drawn blocks and cracks, arched
 * windows full of warm dusk light, wooden ladders, a few things on every floor (a plant, a chair,
 * a picture), a solid ink ground and roof, and above it all a dusk sky with a far-off town and
 * slow clouds. One Graphics per floor so only floors near the camera are drawn and re-boiled.
 * wall_tile, window and background art replace their shapes.
 */
export class TowerView {
  readonly roof: Phaser.GameObjects.Graphics;
  private readonly floors: Phaser.GameObjects.Graphics[] = [];
  private readonly sky: Phaser.GameObjects.Graphics;
  private readonly clouds: Phaser.GameObjects.Graphics[] = [];
  private readonly ground: Phaser.GameObjects.Graphics;
  private readonly wallArt: boolean;
  private readonly windowArt: boolean;
  private readonly backgroundArt: boolean;
  private roofAlive = true;
  private boilFrame = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly L: TowerLayout,
  ) {
    const W = GAME_SIZE.width;
    this.wallArt = hasArt(scene, 'wall_tile');
    this.windowArt = hasArt(scene, 'window');
    this.backgroundArt = hasArt(scene, 'background');

    if (this.backgroundArt) {
      const ts = scene.add.tileSprite(0, 0, W, L.groundY + GAME_SIZE.height, artTexture('background')).setOrigin(0).setDepth(-20);
      const k = W / scene.textures.getFrame(artTexture('background')).width;
      ts.setTileScale(k, k);
    }
    if (this.wallArt) {
      const top = L.roofY - WALL_CAP;
      const h = L.groundY - top;
      const tex = artTexture('wall_tile');
      const frameW = scene.textures.getFrame(tex).width;
      for (const [x, w] of [
        [0, L.shaftLeft],
        [L.shaftRight, W - L.shaftRight],
      ] as const) {
        const ts = scene.add.tileSprite(x, top, w, h, tex).setOrigin(0).setDepth(-15);
        ts.setTileScale(w / frameW, w / frameW);
      }
    }

    this.sky = scene.add.graphics().setDepth(-12);
    if (!this.backgroundArt) {
      for (let i = 0; i < CLOUDS.length; i++) this.clouds.push(scene.add.graphics().setDepth(-11.5));
    }
    for (let f = 1; f <= L.floors; f++) this.floors.push(scene.add.graphics().setDepth(-10));
    this.ground = scene.add.graphics().setDepth(-10);
    this.roof = scene.add.graphics().setDepth(-8).setPosition(0, L.roofY);

    if (this.windowArt) this.placeWindowArt();
    this.placeClouds();
    this.redraw(0, true);
  }

  private floorSpan(f: number): [number, number] {
    const bottom = this.L.groundY - (f - 1) * T.FLOOR_HEIGHT;
    return [bottom - T.FLOOR_HEIGHT, bottom];
  }

  /** Back-wall window boxes (x, y, w, h) on floor f. */
  backWindows(f: number): [number, number, number, number][] {
    const [, floorY] = this.floorSpan(f);
    const winH = T.FLOOR_HEIGHT * 0.38;
    const winY = floorY - T.FLOOR_HEIGHT * 0.72;
    const mid = (this.L.shaftLeft + this.L.shaftRight) / 2;
    return [
      [mid - BACK_WIN_W * 1.9, winY, BACK_WIN_W, winH],
      [mid + BACK_WIN_W * 0.9, winY, BACK_WIN_W, winH],
    ];
  }

  /** Side-wall window boxes (x, y, w, h) on floor f, where catchers come out. */
  recesses(f: number): [number, number, number, number][] {
    const recessW = Math.max(0, this.L.shaftLeft - 18);
    const y = this.L.sillY(f) - RECESS_H;
    const h = RECESS_H + T.CATCHER_THICKNESS;
    return [
      [this.L.shaftLeft - recessW, y, recessW, h],
      [this.L.shaftRight, y, recessW, h],
    ];
  }

  private placeWindowArt(): void {
    for (let f = 1; f <= this.L.floors; f++) {
      const backH = this.backWindows(f)[0]![3];
      for (const [x, y, w, h] of [...this.backWindows(f), ...this.recesses(f)]) {
        // ART_WINDOW_HEIGHT is for the back-wall windows; the smaller side-wall ones scale with their box.
        placeArt(this.scene, 'window', x, y, w, h, 'center', (artHeight('window') * h) / backH).setDepth(-9);
      }
    }
  }

  /** Every window box (back wall and side walls) on floors near the view, for the hitbox outline. */
  windowBoxesNear(view: Phaser.Geom.Rectangle): [number, number, number, number][] {
    const out: [number, number, number, number][] = [];
    for (let f = 1; f <= this.L.floors; f++) {
      const [top, bottom] = this.floorSpan(f);
      if (bottom > view.top && top < view.bottom) out.push(...this.backWindows(f), ...this.recesses(f));
    }
    return out;
  }

  /** Hide floors far from the camera (Graphics aren't culled) and re-boil the rest on a new boil frame. */
  update(view: Phaser.Geom.Rectangle, boilFrame: number, boiled: boolean): void {
    const margin = 120;
    for (let f = 1; f <= this.floors.length; f++) {
      const g = this.floors[f - 1]!;
      const [top, bottom] = this.floorSpan(f);
      g.visible = bottom > view.top - margin && top < view.bottom + margin;
    }
    this.sky.visible = view.top < this.L.roofY + margin;
    this.ground.visible = view.bottom > this.L.groundY - margin;
    this.placeClouds();
    if (boiled) this.redraw(boilFrame, false);
  }

  breakRoof(): void {
    this.roof.destroy();
    this.roofAlive = false;
  }

  private redraw(frame: number, all: boolean): void {
    this.boilFrame = frame;
    if (all || this.sky.visible) {
      this.drawSky(frame);
      this.clouds.forEach((g, i) => this.drawCloud(g, i, frame));
    }
    for (let f = 1; f <= this.floors.length; f++) {
      const g = this.floors[f - 1]!;
      if (all || g.visible) this.drawFloor(g, f, frame);
    }
    if (all || this.ground.visible) this.drawGround(frame);
    if (this.roofAlive) this.drawRoof(frame);
  }

  // ---------------------------------------------------------------- the sky

  /** Clouds drift slowly on wall time, wrapping round; moved every frame, redrawn on boil frames. */
  private placeClouds(): void {
    const t = this.scene.game.loop.time / 1000;
    const W = GAME_SIZE.width;
    this.clouds.forEach((g, i) => {
      const c = CLOUDS[i]!;
      const span = W + c.w * 2;
      g.setPosition((((c.x + t * c.speed) % span) + span) % span - c.w, this.L.roofY - c.y);
      g.visible = this.sky.visible;
    });
  }

  private drawCloud(g: Phaser.GameObjects.Graphics, i: number, frame: number): void {
    g.clear();
    const c = CLOUDS[i]!;
    const w = c.w;
    const h = w * 0.3;
    // A flat-bottomed heap of puffs, paper with a coral underside in halftone.
    const pts: Pt[] = [{ x: 0, y: 0 }];
    const puffs = 4;
    for (let p = 0; p < puffs; p++) {
      const cx = (w * (p + 0.5)) / puffs;
      const r = (w / puffs) * (0.62 + 0.3 * hash01(i * 7 + p));
      const lift = h * (0.3 + 0.7 * Math.sin((Math.PI * (p + 0.5)) / puffs));
      for (let k = 0; k <= 5; k++) {
        const a = Math.PI + (Math.PI * k) / 5;
        pts.push({ x: cx + Math.cos(a) * r * 0.6, y: -lift * 0.4 + Math.sin(a) * Math.min(r, lift) });
      }
    }
    pts.push({ x: w, y: 0 });
    const seed = seedFor(20 + i, frame);
    const outline = wobble(pts, seed, true, T.BOIL_AMOUNT * 0.7);
    g.fillStyle(PALETTE.paper, 1).fillPoints(outline, true);
    inkShape(g, [{ x: w * 0.08, y: -h * 0.22 }, { x: w * 0.92, y: -h * 0.22 }, { x: w, y: 0 }, { x: 0, y: 0 }], seed + 1, { fill: PALETTE.coral, fillAlpha: 0.45, line: null });
    g.lineStyle(1.6, PALETTE.ink, 0.5).strokePoints(outline, true);
  }

  private drawSky(frame: number): void {
    const g = this.sky.clear();
    const { shaftLeft: sl, shaftRight: sr, roofY } = this.L;
    const W = GAME_SIZE.width;
    const top = roofY - WALL_CAP;
    if (!this.backgroundArt) {
      // Dusk in bands: a cool ink haze high up, coral lower down, mustard along the horizon. The
      // riso pass turns each band's alpha into a dot screen.
      const bands = 60;
      for (let i = 0; i < bands; i++) {
        const y0 = roofY - SKY_DEPTH + (SKY_DEPTH * i) / bands;
        const k = i / (bands - 1); // 0 at the top, 1 at the horizon
        const inkA = 0.16 * Math.max(0, 1 - k * 1.8);
        const coralA = 0.24 * Math.sin(Math.PI * Math.min(1, k * 1.15));
        const mustardA = 0.42 * Math.max(0, (k - 0.55) / 0.45) ** 1.5;
        const h = SKY_DEPTH / bands + 1;
        if (inkA > 0.01) g.fillStyle(PALETTE.ink, inkA).fillRect(0, y0, W, h);
        if (coralA > 0.01) g.fillStyle(PALETTE.coral, coralA).fillRect(0, y0, W, h);
        if (mustardA > 0.01) g.fillStyle(PALETTE.mustard, mustardA).fillRect(0, y0, W, h);
      }
      // The setting sun, half behind the far town.
      inkShape(g, ellipsePts(W * 0.72, roofY - 62, 58, 58), seedFor(2, frame), { fill: PALETTE.mustard, fillAlpha: 0.9, line: null });
      this.drawTown(g, frame);
    }
    // Wall caps above the roof line.
    if (!this.wallArt) {
      g.fillStyle(PALETTE.ink, WALL_TINT);
      g.fillRect(0, top, sl, WALL_CAP);
      g.fillRect(sr, top, W - sr, WALL_CAP);
      for (const [x0, x1] of [[0, sl], [sr, W]] as const) {
        inkLine(g, [{ x: x0, y: top + COURSE * 0.6 }, { x: x1, y: top + COURSE * 0.6 }], seedFor(10 + x0, frame), 1.3, PALETTE.ink, 0.8);
      }
    }
    inkLine(g, [{ x: -4, y: top }, { x: sl, y: top }, { x: sl, y: roofY + 2 }], seedFor(3, frame), T.INK_LINE_WIDTH + 0.5);
    inkLine(g, [{ x: W + 4, y: top }, { x: sr, y: top }, { x: sr, y: roofY + 2 }], seedFor(4, frame), T.INK_LINE_WIDTH + 0.5);
  }

  /** A far-off town along the horizon: two rows of rooftops, the near one with lit windows. */
  private drawTown(g: Phaser.GameObjects.Graphics, frame: number): void {
    const W = GAME_SIZE.width;
    const base = this.L.roofY + 2;
    for (const row of [0, 1]) {
      const pts: Pt[] = [{ x: -10, y: base }];
      const lit: Pt[] = [];
      let x = -10;
      let n = row * 31;
      while (x < W + 10) {
        n++;
        const bw = (row === 0 ? 34 : 26) + hash01(n * 1.3) * 30;
        const bh = (row === 0 ? 46 : 22) + hash01(n * 2.9) * (row === 0 ? 44 : 30);
        const roofKind = Math.floor(hash01(n * 4.1) * 4);
        const y = base - bh;
        pts.push({ x, y });
        if (roofKind === 0) pts.push({ x: x + bw / 2, y: y - bw * 0.45 }); // pitched
        else if (roofKind === 1) {
          // A dome.
          for (let k = 1; k < 6; k++) {
            const a = Math.PI + (Math.PI * k) / 6;
            pts.push({ x: x + bw / 2 + Math.cos(a) * bw * 0.32, y: y + Math.sin(a) * bw * 0.32 });
          }
        } else if (roofKind === 2) {
          // A chimney.
          pts.push({ x: x + bw * 0.62, y }, { x: x + bw * 0.62, y: y - 12 }, { x: x + bw * 0.78, y: y - 12 }, { x: x + bw * 0.78, y });
        }
        pts.push({ x: x + bw, y });
        if (row === 1) {
          for (let k = 0; k < 3; k++) {
            if (hash01(n * 7.7 + k) < 0.45) lit.push({ x: x + 5 + k * ((bw - 10) / 3), y: y + 6 + hash01(n + k) * Math.max(0, bh - 16) });
          }
        }
        x += bw + (row === 0 ? 0 : 2 + hash01(n * 5.3) * 8);
        pts.push({ x: x - (row === 0 ? 0 : 2), y: base });
        if (row === 1) pts.push({ x, y: base });
      }
      pts.push({ x: W + 10, y: base });
      inkShape(g, pts, seedFor(30 + row, frame), { fill: PALETTE.ink, fillAlpha: row === 0 ? 0.2 : 0.45, line: null, amount: T.BOIL_AMOUNT * 0.5 });
      for (const p of lit) g.fillStyle(PALETTE.mustard, 1).fillRect(p.x, p.y, 3, 4);
    }
  }

  // ---------------------------------------------------------------- a floor

  private drawFloor(g: Phaser.GameObjects.Graphics, f: number, frame: number): void {
    g.clear();
    const { shaftLeft: sl, shaftRight: sr } = this.L;
    const W = GAME_SIZE.width;
    const [top, floorY] = this.floorSpan(f);
    const id = 100 + f * 20;
    const s = (k: number) => seedFor(id + k, frame);

    // Side walls: flat halftone fills (no wobble, so floors join seamlessly) laid in ink-drawn stone courses.
    if (!this.wallArt) {
      g.fillStyle(PALETTE.ink, WALL_TINT);
      g.fillRect(0, top, sl, T.FLOOR_HEIGHT);
      g.fillRect(sr, top, W - sr, T.FLOOR_HEIGHT);
      this.drawStones(g, 0, sl, top, floorY, id, frame);
      this.drawStones(g, sr, W, top, floorY, id + 9, frame);
    }

    // The back wall: a skirting line, patches of bare brick and a hairline crack, then the things on this floor.
    inkLine(g, [{ x: sl, y: floorY - SLAB - 16 }, { x: sr, y: floorY - SLAB - 16 }], s(15), 1.4, PALETTE.ink, 0.35);
    this.drawBrickPatches(g, f, top, floorY, id, frame);
    this.drawClutter(g, f, floorY, id, frame);

    // Floor slab across the shaft, continuing as a course line through both walls. With ladders,
    // it has a hole where the ladder from the floor below comes up.
    const hole = this.L.ladderX && f > 1 ? this.L.ladderX(f - 1) : null;
    const slabRuns: [number, number][] =
      hole === null ? [[sl, sr]] : [[sl, hole - LADDER_HALF_W - 8], [hole + LADDER_HALF_W + 8, sr]];
    slabRuns.forEach(([a, b], i) => {
      g.fillStyle(PALETTE.ink, SLAB_TINT).fillRect(a, floorY - SLAB, b - a, SLAB);
      inkLine(g, [{ x: a, y: floorY - SLAB }, { x: b, y: floorY - SLAB }], s(1) + i * 7.7);
      if (hole !== null) inkLine(g, [{ x: i === 0 ? b : a, y: floorY - SLAB }, { x: i === 0 ? b : a, y: floorY }], s(14) + i, T.INK_LINE_WIDTH * 0.7);
    });
    if (this.L.ladderX) this.drawLadder(g, this.L.ladderX(f), floorY - SLAB, top - SLAB - LADDER_POKE, id);
    inkLine(g, [{ x: -4, y: floorY - 3 }, { x: sl, y: floorY - 3 }], s(2), T.INK_LINE_WIDTH * 0.7);
    inkLine(g, [{ x: sr, y: floorY - 3 }, { x: W + 4, y: floorY - 3 }], s(3), T.INK_LINE_WIDTH * 0.7);

    // Back-wall windows: arched, full of warm dusk light, with glazing bars and a sill.
    if (!this.windowArt) {
      this.backWindows(f).forEach(([x, y, w, h], i) => {
        inkShape(g, archPts(x, y, w, h), s(4 + i), { fill: PALETTE.mustard, fillAlpha: GLASS_TINT });
        g.fillStyle(PALETTE.coral, 0.28).fillRect(x + 3, y + h * 0.68, w - 6, h * 0.3);
        inkLine(g, [{ x: x + w / 2, y: y + 2 }, { x: x + w / 2, y: y + h }], s(6 + i), T.INK_LINE_WIDTH * 0.6);
        inkLine(g, [{ x, y: y + h * 0.5 }, { x: x + w, y: y + h * 0.5 }], s(8 + i), T.INK_LINE_WIDTH * 0.6);
        inkShape(g, rectPts(x - 5, y + h, w + 10, 5), s(16 + i), { fill: PALETTE.ink, fillAlpha: 0.8, lineWidth: T.INK_LINE_WIDTH * 0.6 });
      });
    }

    // Catcher windows cut into the side walls: arched, lit warm, outlined on the sides away from the shaft.
    this.recesses(f).forEach(([x, y, w, h], i) => {
      const arch = archPts(x, y, w, h);
      g.fillStyle(PALETTE.paper, 1).fillPoints(arch, true);
      if (this.windowArt) return;
      g.fillStyle(PALETTE.mustard, RECESS_TINT).fillPoints(arch, true);
      // archPts runs bottom-left, up, over, down to bottom-right; leave the shaft side open.
      const outline = i === 0 ? [arch[arch.length - 1]!, ...arch.slice(0, -1)] : [...arch.slice(1), arch[0]!];
      inkLine(g, outline, s(10 + i));
    });

    // Shaft edges, overlapping the next floor slightly so the joins don't gap.
    inkLine(g, [{ x: sl, y: top - 2 }, { x: sl, y: floorY + 2 }], s(12), T.INK_LINE_WIDTH + 0.5);
    inkLine(g, [{ x: sr, y: top - 2 }, { x: sr, y: floorY + 2 }], s(13), T.INK_LINE_WIDTH + 0.5);
  }

  /** Stone blocks in a side wall between x0 and x1: courses, staggered joints, a darker stone here and there, a crack. */
  private drawStones(g: Phaser.GameObjects.Graphics, x0: number, x1: number, top: number, bottom: number, id: number, frame: number): void {
    const ground = this.L.groundY;
    const first = Math.ceil((ground - bottom) / COURSE);
    const last = Math.floor((ground - top) / COURSE);
    for (let c = first; c <= last; c++) {
      const y = ground - c * COURSE;
      if (y > top && y < bottom) inkLine(g, [{ x: x0, y }, { x: x1, y }], seedFor(id + c * 0.37, frame), 1.3, PALETTE.ink, 0.85);
      const yTop = Math.max(top, y - COURSE);
      const off = (c % 2) * (STONE_W / 2);
      for (let x = x0 + off + STONE_W * 0.6; x < x1 - 4; x += STONE_W) {
        if (yTop < y - 4) inkLine(g, [{ x, y: yTop }, { x, y: Math.min(y, bottom) }], seedFor(id + c + x * 0.01, frame), 1.2, PALETTE.ink, 0.8);
        if (hash01(c * 3.1 + x * 0.7 + id) < 0.12) g.fillStyle(PALETTE.ink, 0.22).fillRect(x - STONE_W + 2, yTop + 2, STONE_W - 4, y - yTop - 4);
      }
    }
    // One small crack per wall per floor, starting from a joint.
    const cx = x0 + 8 + hash01(id * 1.9) * (x1 - x0 - 24);
    const cy = top + 30 + hash01(id * 2.3) * (bottom - top - 80);
    const pts: Pt[] = [{ x: cx, y: cy }];
    for (let k = 1; k <= 3; k++) pts.push({ x: cx + (hash01(id + k * 4.4) - 0.5) * 12, y: cy + k * 7 });
    inkLine(g, pts, seedFor(id + 0.9, frame), 1.4, PALETTE.ink, 1);
  }

  /** Bare brick showing through the back wall's plaster in a patch or two, and a hairline crack. */
  private drawBrickPatches(g: Phaser.GameObjects.Graphics, f: number, top: number, floorY: number, id: number, frame: number): void {
    const { shaftLeft: sl, shaftRight: sr } = this.L;
    const windows = this.backWindows(f);
    const patches = 1 + (hash01(f * 2.7) < 0.5 ? 1 : 0);
    for (let p = 0; p < patches; p++) {
      const px = sl + 24 + hash01(f * 5.3 + p * 1.1) * (sr - sl - 90);
      const py = top + 28 + hash01(f * 6.1 + p * 2.3) * 50;
      // Skip a patch that would sit on a window.
      if (windows.some(([x, y, w, h]) => px + 50 > x && px < x + w && py + 30 > y && py < y + h)) continue;
      const bw = 16;
      const bh = 8;
      for (let r = 0; r < 3; r++) {
        const n = 3 - Math.abs(r - 1);
        for (let k = 0; k < n; k++) {
          const bx = px + (r === 1 ? 0 : bw / 2) + k * bw;
          inkShape(g, rectPts(bx, py + r * bh, bw - 2, bh - 2), seedFor(id + 40 + p * 10 + r * 3 + k, frame), { line: PALETTE.ink, lineWidth: 1.1, amount: T.BOIL_AMOUNT * 0.5 });
        }
      }
    }
    // A hairline crack running off the lower corner of one window.
    const [wx, wy, ww, wh] = windows[f % 2]!;
    const sx = f % 2 === 0 ? wx : wx + ww;
    const dir = f % 2 === 0 ? -1 : 1;
    const pts: Pt[] = [{ x: sx, y: wy + wh }];
    for (let k = 1; k <= 4; k++) pts.push({ x: sx + dir * (k * 6 + hash01(f + k) * 5), y: wy + wh + k * 8 + (hash01(f * 3 + k) - 0.5) * 6 });
    if (pts[pts.length - 1]!.y < floorY - 24) inkLine(g, pts, seedFor(id + 60, frame), 1.2, PALETTE.ink, 0.9);
  }

  // ---------------------------------------------------------------- things on each floor

  /** A plant, a chair, a crate or a lamp on the floor, and a picture, a clock or a shelf on the wall, clear of the ladders and where people stand. */
  private drawClutter(g: Phaser.GameObjects.Graphics, f: number, floorY: number, id: number, frame: number): void {
    const { shaftLeft: sl, shaftRight: sr } = this.L;
    const width = sr - sl;
    const ladder = this.L.ladderX?.(f);
    const below = f > 1 ? this.L.ladderX?.(f - 1) : undefined;
    const stands = [sl + T.STRANGER_STAND_X * width, sr - T.STRANGER_STAND_X * width];
    const clear = (x: number, half: number, avoid: number[]) => avoid.every((a) => Math.abs(x - a) > half + 22);
    const floorAvoid = [...(ladder !== undefined ? [ladder] : []), ...(below !== undefined ? [below] : []), ...stands];
    const slots: number[] = [];
    for (let x = sl + 28; x <= sr - 28; x += 12) if (clear(x, 16, floorAvoid)) slots.push(x);
    const placed: number[] = [];
    const count = 1 + (hash01(f * 9.1) < 0.55 ? 1 : 0);
    for (let i = 0; i < count && slots.length; i++) {
      const pick = slots[Math.floor(hash01(f * 4.7 + i * 13.3) * slots.length)]!;
      if (placed.some((p) => Math.abs(p - pick) < 70)) continue;
      placed.push(pick);
      const kind = FLOOR_THINGS[Math.floor(hash01(f * 3.3 + i * 7.9) * FLOOR_THINGS.length)]!;
      this.drawThing(g, kind, pick, floorY - SLAB, id + 70 + i * 10, frame);
    }
    // One thing on the wall, in a gap between the windows and the ladder.
    const windows = this.backWindows(f);
    const wallY = windows[0]![1] + windows[0]![3] * 0.38;
    const wallAvoid = ladder !== undefined ? [ladder] : [];
    const wallSlots: number[] = [];
    for (let x = sl + 30; x <= sr - 30; x += 10) {
      const onWindow = windows.some(([wx, , ww]) => x + 22 > wx && x - 22 < wx + ww);
      if (!onWindow && clear(x, 18, wallAvoid)) wallSlots.push(x);
    }
    if (wallSlots.length) {
      const x = wallSlots[Math.floor(hash01(f * 8.3 + 1) * wallSlots.length)]!;
      const kind = WALL_THINGS[Math.floor(hash01(f * 2.1 + 5) * WALL_THINGS.length)]!;
      this.drawThing(g, kind, x, wallY, id + 90, frame);
    }
  }

  /** One thing, centred on x; floor things stand on y, wall things hang centred on y. Thin lines so they sit back. */
  private drawThing(g: Phaser.GameObjects.Graphics, kind: Clutter, x: number, y: number, id: number, frame: number): void {
    const s = (k: number) => seedFor(id + k, frame);
    const lw = T.INK_LINE_WIDTH * 0.65;
    const small = T.BOIL_AMOUNT * 0.6;
    switch (kind) {
      case 'plant': {
        // Leaves fanning out of a pot.
        for (let k = 0; k < 5; k++) {
          const a = -Math.PI / 2 + (k - 2) * 0.42;
          const len = 22 + (k % 2) * 7;
          const tip = { x: x + Math.cos(a) * len, y: y - 20 + Math.sin(a) * len };
          const mid = { x: x + Math.cos(a) * len * 0.5, y: y - 20 + Math.sin(a) * len * 0.5 };
          const nx = -Math.sin(a) * 4;
          const ny = Math.cos(a) * 4;
          inkShape(g, [{ x, y: y - 20 }, { x: mid.x + nx, y: mid.y + ny }, tip, { x: mid.x - nx, y: mid.y - ny }], s(k), { fill: PALETTE.teal, fillAlpha: 0.45, lineWidth: lw, amount: small });
        }
        inkShape(g, [{ x: x - 10, y: y - 20 }, { x: x + 10, y: y - 20 }, { x: x + 7, y }, { x: x - 7, y }], s(6), { fill: PALETTE.coral, fillAlpha: 0.5, lineWidth: lw, amount: small });
        break;
      }
      case 'chair': {
        // A wooden chair seen side on.
        inkLine(g, [{ x: x - 10, y: y - 46 }, { x: x - 10, y }], s(1), lw * 1.3);
        inkLine(g, [{ x: x + 10, y: y - 20 }, { x: x + 10, y }], s(2), lw * 1.3);
        inkShape(g, rectPts(x - 12, y - 23, 25, 5), s(3), { fill: PALETTE.mustard, fillAlpha: WOOD_TINT, lineWidth: lw, amount: small });
        inkLine(g, [{ x: x - 10, y: y - 40 }, { x: x - 3, y: y - 40 }], s(4), lw);
        inkLine(g, [{ x: x - 10, y: y - 33 }, { x: x - 3, y: y - 33 }], s(5), lw);
        break;
      }
      case 'crate': {
        inkShape(g, rectPts(x - 15, y - 26, 30, 26), s(1), { fill: PALETTE.mustard, fillAlpha: WOOD_TINT * 0.8, lineWidth: lw, amount: small });
        inkLine(g, [{ x: x - 15, y: y - 26 }, { x: x + 15, y }], s(2), lw);
        inkLine(g, [{ x: x - 15, y: y - 13 }, { x: x + 15, y: y - 13 }], s(3), lw * 0.8, PALETTE.ink, 0.6);
        inkShape(g, rectPts(x - 8, y - 40, 18, 14), s(4), { fill: PALETTE.paper, lineWidth: lw, amount: small });
        break;
      }
      case 'lamp': {
        // A standing lamp, its shade glowing.
        inkLine(g, [{ x, y: y - 52 }, { x, y }], s(1), lw * 1.2);
        inkLine(g, [{ x: x - 8, y }, { x: x + 8, y }], s(2), lw * 1.3);
        inkShape(g, [{ x: x - 6, y: y - 66 }, { x: x + 6, y: y - 66 }, { x: x + 12, y: y - 50 }, { x: x - 12, y: y - 50 }], s(3), { fill: PALETTE.mustard, fillAlpha: 0.85, lineWidth: lw, amount: small });
        break;
      }
      case 'frame': {
        // A little framed picture: hills and a sun.
        inkShape(g, rectPts(x - 16, y - 12, 32, 24), s(1), { fill: PALETTE.paper, lineWidth: lw * 1.2, amount: small });
        inkShape(g, [{ x: x - 13, y: y + 9 }, { x: x - 4, y: y }, { x: x + 3, y: y + 5 }, { x: x + 9, y: y - 1 }, { x: x + 13, y: y + 9 }], s(2), { fill: PALETTE.teal, fillAlpha: 0.45, line: null, amount: small });
        inkShape(g, ellipsePts(x + 6, y - 5, 3, 3, 8), s(3), { fill: PALETTE.coral, fillAlpha: 0.8, line: null, amount: 0.4 });
        inkLine(g, [{ x: x - 6, y: y - 12 }, { x, y: y - 20 }, { x: x + 6, y: y - 12 }], s(4), lw * 0.7, PALETTE.ink, 0.7);
        break;
      }
      case 'clock': {
        inkShape(g, ellipsePts(x, y, 11, 11, 14), s(1), { fill: PALETTE.paper, lineWidth: lw * 1.2, amount: small });
        inkLine(g, [{ x, y }, { x, y: y - 7 }], s(2), lw);
        inkLine(g, [{ x, y }, { x: x + 5, y: y + 2 }], s(3), lw);
        break;
      }
      case 'shelf': {
        // A shelf with jars.
        inkShape(g, rectPts(x - 24, y + 6, 48, 4), s(1), { fill: PALETTE.mustard, fillAlpha: WOOD_TINT, lineWidth: lw, amount: small });
        const jars: [number, number, number][] = [[-15, 10, PALETTE.coral], [-2, 14, PALETTE.teal], [12, 9, PALETTE.mustard]];
        jars.forEach(([dx, h, color], k) => {
          inkShape(g, rectPts(x + dx - 4, y + 6 - h, 9, h), s(2 + k), { fill: color, fillAlpha: 0.5, lineWidth: lw * 0.8, amount: 0.4 });
        });
        break;
      }
    }
  }

  /** Two wooden rails and rungs from the floor up through the slab above. Re-boiled with the floor. */
  private drawLadder(g: Phaser.GameObjects.Graphics, x: number, bottomY: number, topY: number, id: number): void {
    const frameSeed = (k: number) => seedFor(id + 50 + k, this.boilFrame);
    const lw = T.INK_LINE_WIDTH * 0.6;
    const small = T.BOIL_AMOUNT * 0.5;
    let k = 2;
    for (let y = bottomY - LADDER_RUNG_GAP * 0.6; y > topY + 4; y -= LADDER_RUNG_GAP) {
      inkShape(g, rectPts(x - LADDER_HALF_W, y - 2, LADDER_HALF_W * 2, 4), frameSeed(k++), { fill: PALETTE.mustard, fillAlpha: WOOD_TINT, lineWidth: lw, amount: small });
    }
    for (const side of [-1, 1]) {
      const rx = x + side * LADDER_HALF_W;
      inkShape(g, rectPts(rx - 2.5, topY, 5, bottomY - topY), frameSeed(side), { fill: PALETTE.mustard, fillAlpha: WOOD_TINT, lineWidth: lw, amount: small });
      // Wood grain: a few short strokes along each rail.
      for (let y = topY + 20 + (side + 1) * 9; y < bottomY - 10; y += 46) {
        inkLine(g, [{ x: rx, y }, { x: rx, y: y + 9 }], frameSeed(k++), 1, PALETTE.ink, 0.55);
      }
    }
  }

  private drawGround(frame: number): void {
    const g = this.ground.clear();
    const W = GAME_SIZE.width;
    const y = this.L.groundY;
    inkShape(g, rectPts(-10, y, W + 20, GAME_SIZE.height + 200), seedFor(5, frame), { fill: PALETTE.ink });
    // Cobbles in the street, picked out in paper.
    for (let r = 0; r < 3; r++) {
      for (let x = -10 + (r % 2) * 14; x < W; x += 28) {
        const pts = wobble(rectPts(x + 2, y + 10 + r * 14, 22, 9), seedFor(500 + r * 40 + x, frame), true, T.BOIL_AMOUNT * 0.5);
        g.lineStyle(1.2, PALETTE.paper, 0.22).strokePoints(pts, true);
      }
    }
  }

  private drawRoof(frame: number): void {
    const g = this.roof.clear();
    const { shaftLeft: sl, shaftRight: sr } = this.L;
    inkShape(g, rectPts(sl, 0, sr - sl, 22), seedFor(6, frame), { fill: PALETTE.ink });
    // Roof tiles picked out in paper.
    for (let x = sl + 14; x < sr - 8; x += 22) g.lineStyle(1.2, PALETTE.paper, 0.3).lineBetween(x, 6, x, 18);
    // The goal: a mustard flag on the roof, away from the ladder that comes up on the left.
    drawFlag(g, sr - 70, 0, 1, frame, 7);
  }
}

/**
 * The goal flag: an ink pole standing on baseY with a mustard pennant that flaps on boil frames.
 * Drawn on the roof (so it falls with it) and, small, on top of the race gauge.
 */
export function drawFlag(g: Phaser.GameObjects.Graphics, x: number, baseY: number, scale: number, frame: number, id: number): void {
  const poleH = 84 * scale;
  const top = baseY - poleH;
  const flagW = 46 * scale;
  const flagH = 30 * scale;
  const flap = (frame % 2 === 0 ? 1 : -1) * 4 * scale;
  inkShape(
    g,
    [
      { x, y: top },
      { x: x + flagW * 0.5, y: top + flagH * 0.2 + flap },
      { x: x + flagW, y: top + flagH * 0.5 },
      { x: x + flagW * 0.5, y: top + flagH * 0.8 - flap },
      { x, y: top + flagH },
    ],
    seedFor(id, frame),
    { fill: PALETTE.mustard, lineWidth: Math.max(1.5, T.INK_LINE_WIDTH * scale) },
  );
  inkLine(g, [{ x, y: baseY }, { x, y: top - 4 * scale }], seedFor(id + 0.5, frame), Math.max(2, (T.INK_LINE_WIDTH + 1) * scale));
}
