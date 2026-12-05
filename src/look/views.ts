import Phaser from 'phaser';
import { TUNING as T, type ProfileName } from '../tuning';
import { PALETTE } from '../palette';
import { artHeight, hasArt, placeArt, type ArtKey } from './art';
import { ellipsePts, inkLine, inkShape, seedFor, wobble, type Pt } from './sketch';
import {
  STRANGER_DIMS,
  blinking,
  drawCatcherFigure,
  drawCourier,
  drawStranger,
  strangerSilhouette,
  type PlayerPose,
} from './figures';

export type { PlayerPose } from './figures';

/**
 * Sprite-or-shape views for the player, catchers, strangers and landing results.
 *
 * Each view is a Container whose scale 1 means "exactly the hitbox". Tweens and the
 * squash/stretch code move and scale the container, so they work the same whether the
 * child is an art sprite or a riso shape. Art is drawn at its own height from the Art section
 * of tuning.ts and pinned to the hitbox (placeArt), so it never stretches and never changes a
 * hitbox, though it may spill outside it.
 */

let nextId = 1;

/** Rounded rectangle outline with separate top and bottom corner radii. */
export function roundRectPts(x: number, y: number, w: number, h: number, rTop: number, rBottom: number): Pt[] {
  const pts: Pt[] = [];
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
    const n = Math.max(2, Math.round(r / 2.5));
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
  };
  arc(x + w - rTop, y + rTop, rTop, -Math.PI / 2, 0);
  arc(x + w - rBottom, y + h - rBottom, rBottom, 0, Math.PI / 2);
  arc(x + rBottom, y + h - rBottom, rBottom, Math.PI / 2, Math.PI);
  arc(x + rTop, y + rTop, rTop, Math.PI, (Math.PI * 3) / 2);
  return pts;
}

// ---------------------------------------------------------------- idle motion

/** Wall-clock seconds, the same clock the line boil runs on. */
function wallSec(scene: Phaser.Scene): number {
  return scene.game.loop.time / 1000;
}

/**
 * Call fn after every update of the scene until `owner` is destroyed or the scene shuts down.
 * The views use it to redraw between boil frames when something small moves (a blink, a step, a
 * wave), keeping the boil seed of the last boil frame so outlines hold still.
 */
function everyFrame(scene: Phaser.Scene, owner: Phaser.GameObjects.GameObject, fn: () => void): void {
  scene.events.on('postupdate', fn);
  const off = () => scene.events.off('postupdate', fn);
  owner.once('destroy', off);
  scene.events.once('shutdown', off);
}

// ---------------------------------------------------------------- player

export interface PoseOptions {
  /** Walking or climbing frame. */
  step?: 0 | 1;
  /** Legs stride (walking, or walking while carrying). */
  walking?: boolean;
  /** X eyes: a failed landing or a crush. */
  hurt?: boolean;
  /** Override the facing (0 = straight out of the screen). */
  facing?: -1 | 0 | 1;
}

/**
 * The courier. Without player art it's drawn in code (src/look/figures.ts) in one of its poses:
 * standing, walking (two frames), climbing, carrying the loaf overhead, falling with arms up,
 * squashed, or holding something out. Scenes set the pose every frame; it redraws on boil frames
 * and whenever the pose, the step or a blink changes.
 */
export class PlayerView {
  readonly root: Phaser.GameObjects.Container;
  private readonly gfx?: Phaser.GameObjects.Graphics;
  private readonly id = nextId++;
  private lookX = 0;
  private lookY = 0;
  private facing: -1 | 1 = 1;
  private pose: PlayerPose = 'stand';
  private opts: PoseOptions = {};
  private frame = 0;
  private drawnKey = '';

  constructor(private readonly scene: Phaser.Scene, w: number, private readonly h: number) {
    this.root = scene.add.container(0, 0);
    if (hasArt(scene, 'player')) {
      this.root.add(placeArt(scene, 'player', -w / 2, -h, w, h, 'feet'));
    } else {
      this.gfx = scene.add.graphics();
      this.root.add(this.gfx);
      everyFrame(scene, this.root, () => this.tick());
    }
  }

  /** Where the eyes look, from the player's velocity. Walking sideways also turns them. */
  setLook(vx: number, vy: number): void {
    const s = Math.hypot(vx, vy);
    this.lookX = s > 40 ? vx / s : 0;
    this.lookY = s > 40 ? vy / s : 0;
    if (Math.abs(vx) > 40 && Math.abs(vx) > Math.abs(vy) * 0.5) this.facing = vx > 0 ? 1 : -1;
  }

  setPose(pose: PlayerPose, opts: PoseOptions = {}): void {
    this.pose = pose;
    this.opts = opts;
  }

  redraw(frame: number): void {
    this.frame = frame;
    this.draw();
  }

  private key(blink: boolean): string {
    const o = this.opts;
    return [this.pose, o.step ?? 0, o.walking ? 1 : 0, o.hurt ? 1 : 0, o.facing ?? this.facing, blink ? 1 : 0, Math.round(this.lookX * 2), Math.round(this.lookY * 2)].join();
  }

  private tick(): void {
    if (!this.gfx || !this.root.visible) return;
    if (this.key(blinking(this.id, wallSec(this.scene))) !== this.drawnKey) this.draw();
  }

  private draw(): void {
    const g = this.gfx;
    if (!g) return;
    g.clear();
    const t = wallSec(this.scene);
    const blink = blinking(this.id, t);
    this.drawnKey = this.key(blink);
    const o = this.opts;
    drawCourier(g, 0, 0, this.h, seedFor(this.id, this.frame), {
      pose: this.pose,
      facing: o.facing ?? this.facing,
      step: o.step ?? 0,
      walking: o.walking ?? false,
      lookX: this.lookX,
      lookY: this.lookY,
      blink,
      hurt: o.hurt ?? false,
      breath: Math.sin(t * 2.4 + this.id),
    });
  }
}

// ---------------------------------------------------------------- catchers

const CATCHER_ART: Record<ProfileName, ArtKey> = {
  soft: 'catcher_soft',
  springy: 'catcher_springy',
  sideways: 'catcher_sideways',
};

export class CatcherView {
  readonly root: Phaser.GameObjects.Container;
  private gfx?: Phaser.GameObjects.Graphics;
  private readonly id = nextId++;
  /** +1 = reaches to the right (left-wall catcher), -1 = reaches left. */
  private readonly dir: 1 | -1;
  private frame = 0;
  private blink = false;

  constructor(
    private readonly scene: Phaser.Scene,
    private profile: ProfileName,
    side: -1 | 1,
    private readonly reach: number,
    private readonly thick: number,
  ) {
    this.dir = side === -1 ? 1 : -1;
    this.root = scene.add.container(0, 0);
    this.build();
    everyFrame(scene, this.root, () => this.tick());
  }

  setProfile(profile: ProfileName, frame: number): void {
    this.profile = profile;
    this.root.removeAll(true);
    this.gfx = undefined;
    this.build();
    this.redraw(frame);
  }

  private build(): void {
    const key = CATCHER_ART[this.profile];
    if (hasArt(this.scene, key)) {
      // Art is drawn with its wall end on the left; it is mirrored for the right wall.
      const img =
        this.dir === 1
          ? placeArt(this.scene, key, 0, 0, this.reach, this.thick, 'wall-left')
          : placeArt(this.scene, key, -this.reach, 0, this.reach, this.thick, 'wall-right');
      this.root.add(img);
    } else {
      this.gfx = this.scene.add.graphics();
      this.root.add(this.gfx);
    }
  }

  /** A blink between boil frames. */
  private tick(): void {
    if (!this.gfx || !this.root.visible || this.root.scaleX <= 0) return;
    if (blinking(this.id, wallSec(this.scene)) !== this.blink) this.draw();
  }

  redraw(frame: number): void {
    this.frame = frame;
    this.draw();
  }

  /**
   * The stranger leaning out of their window (src/look/figures.ts): Odile's arms wide over her
   * pillowy belly, Brann's arms braced out on a spring, Pip leaning out with an arm swung wide.
   */
  private draw(): void {
    const g = this.gfx;
    if (!g) return;
    g.clear();
    const t = wallSec(this.scene);
    this.blink = blinking(this.id, t);
    drawCatcherFigure(g, this.profile, this.dir, this.reach, this.thick, seedFor(this.id, this.frame), {
      blink: this.blink,
      breath: Math.sin(t * 2.4 + this.id),
    });
  }
}

// ---------------------------------------------------------------- strangers

const STRANGER_COLOR: Record<ProfileName, number> = {
  soft: PALETTE.coral,
  springy: PALETTE.teal,
  sideways: PALETTE.mustard,
};

export function strangerColor(type: ProfileName): number {
  return STRANGER_COLOR[type];
}

/**
 * A stranger's need icon: a paper bubble holding a small shape in their colour (teardrop for the
 * baker, bolt for the blacksmith, chevron for the kid). Centred on x, y; 1 = the climb's size.
 */
export function drawNeedIcon(g: Phaser.GameObjects.Graphics, type: ProfileName, x: number, y: number, scale: number, seed: number): void {
  inkShape(g, ellipsePts(x, y, 15 * scale, 14 * scale), seed, { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH * 0.8 });
  let pts: Pt[];
  if (type === 'soft') {
    // Teardrop.
    pts = [{ x: 0, y: -10 }];
    for (let i = 0; i <= 10; i++) {
      const a = -Math.PI / 6 + ((Math.PI * 4) / 3) * (i / 10);
      pts.push({ x: Math.cos(a) * 6, y: 2 + Math.sin(a) * 6 });
    }
  } else if (type === 'springy') {
    // Lightning bolt.
    pts = [{ x: 2, y: -10 }, { x: -6, y: 1 }, { x: -1, y: 1 }, { x: -3, y: 10 }, { x: 6, y: -2 }, { x: 1, y: -2 }];
  } else {
    // Sideways chevron.
    pts = [{ x: -7, y: -7 }, { x: 0, y: -7 }, { x: 8, y: 0 }, { x: 0, y: 7 }, { x: -7, y: 7 }, { x: 0, y: 0 }];
  }
  inkShape(g, pts.map((p) => ({ x: x + p.x * scale, y: y + p.y * scale })), seed + 1, { fill: STRANGER_COLOR[type], lineWidth: T.INK_LINE_WIDTH * 0.7 });
}

/**
 * A small stranger figure (the drawn character, standing, facing right), feet at cx, footY.
 * For rows of people on cards. solid: full colour instead of the halftone body.
 */
export function drawSmallStranger(g: Phaser.GameObjects.Graphics, type: ProfileName, cx: number, footY: number, scale: number, seed: number, solid = false): void {
  drawStranger(g, type, cx, footY, scale, seed, { facing: 1, lookX: 0, blink: false, breath: 0, holding: null, wave: null, solid });
}

/**
 * A stranger in the climb, drawn in code (src/look/figures.ts): Odile, Brann or Pip, breathing,
 * blinking, turning to look at the player, holding the loaf out (Odile) and waving from their
 * window once helped. When their catcher key has an art file they are drawn as that image instead,
 * standing, mirrored for a right-wall window just like their catcher, so the player recognises the
 * same person in the fall. Feet at the root's 0,0. Above them floats a need icon; around them, the
 * help ring.
 */
export class StrangerView {
  readonly root: Phaser.GameObjects.Container;
  /** The body (or the art). Rotates about the feet to wave, bobs while walking. */
  readonly figure: Phaser.GameObjects.Container;
  readonly w: number;
  readonly h: number;
  private readonly gfx?: Phaser.GameObjects.Graphics;
  private readonly icon: Phaser.GameObjects.Graphics;
  private readonly ring: Phaser.GameObjects.Graphics;
  private readonly id = nextId++;
  private readonly top: number;
  private lookX = 0;
  /** Which way they face; they start facing into the shaft. */
  private facing: -1 | 1;
  private holding: -1 | 1 | null = null;
  private waving = false;
  private frame = 0;
  private drawnKey = '';
  /** Wall-clock seconds of the last hammer blow (sparks), and of the last timing press (flash). */
  private strikeAt = -10;
  private pressAt = -10;
  private pressHit = false;

  constructor(private readonly scene: Phaser.Scene, readonly type: ProfileName, side: 'left' | 'right') {
    this.root = scene.add.container(0, 0);
    // The ring lives outside the container, drawn over the player who stands next to it.
    this.ring = scene.add.graphics().setDepth(11);
    this.figure = scene.add.container(0, 0);
    this.facing = side === 'left' ? 1 : -1;
    const key = CATCHER_ART[type];
    if (hasArt(scene, key)) {
      const img = placeArt(scene, key, 0, 0, 0, 0, 'feet', artHeight(key) * T.ART_STRANGER_SCALE);
      img.setFlipX(side === 'right');
      this.w = img.displayWidth;
      this.h = img.displayHeight;
      this.top = -this.h;
      this.figure.add(img);
    } else {
      const dims = STRANGER_DIMS[type];
      this.w = dims.w;
      this.h = dims.top;
      this.top = -dims.top;
      this.gfx = scene.add.graphics();
      this.figure.add(this.gfx);
      everyFrame(scene, this.root, () => this.tick());
    }
    this.icon = scene.add.graphics();
    this.root.add([this.figure, this.icon]);
  }

  destroy(): void {
    this.ring.destroy();
    this.root.destroy();
  }

  /** Local y of the top of the stranger (their hat, or the art). */
  get topY(): number {
    return this.top;
  }

  /** -1 looks left, 1 right, 0 straight out. Looking to a side turns them that way. */
  setLook(dir: number): void {
    this.lookX = Phaser.Math.Clamp(dir, -1, 1);
    if (this.lookX !== 0) this.facing = this.lookX > 0 ? 1 : -1;
  }

  /** Odile holds her loaf out on this side (screen direction), or has given it away (null). */
  setHolding(side: -1 | 1 | null): void {
    this.holding = side;
  }

  /** Helped and home: waving from the window. */
  setWaving(on: boolean): void {
    this.waving = on;
  }

  hideNeed(): void {
    this.icon.setVisible(false);
  }

  /** Show or hide the need bubble for now (the kid's dial needs the space above their head). */
  showNeed(on: boolean): void {
    this.icon.setVisible(on);
  }

  /** Need icon bobbing above the head, on wall time. */
  tick(timeSec?: number): void {
    if (timeSec !== undefined) this.icon.y = this.topY - 32 + Math.sin(timeSec * 3 + this.id) * 3;
    if (!this.gfx || !this.root.visible) return;
    if (this.key(wallSec(this.scene)) !== this.drawnKey) this.drawFigure();
  }

  private key(t: number): string {
    const wave = this.waving ? Math.floor(t * 12) : -1;
    return [blinking(this.id, t) ? 1 : 0, this.facing, Math.round(this.lookX * 2), this.holding ?? 0, wave].join();
  }

  redraw(frame: number): void {
    this.frame = frame;
    if (this.icon.visible) this.drawIcon(frame);
    this.drawFigure();
  }

  private drawFigure(): void {
    const g = this.gfx;
    if (!g) return;
    g.clear();
    const t = wallSec(this.scene);
    this.drawnKey = this.key(t);
    drawStranger(g, this.type, 0, 0, 1, seedFor(this.id, this.frame), {
      facing: this.facing,
      lookX: this.lookX,
      blink: blinking(this.id, t),
      breath: Math.sin(t * 2.2 + this.id),
      holding: this.holding,
      wave: this.waving ? Math.sin(t * 9) : null,
    });
  }

  /** A paper bubble holding a small shape in the stranger's colour: what they need, no words. */
  private drawIcon(frame: number): void {
    drawNeedIcon(this.icon.clear(), this.type, 0, 0, 1, seedFor(this.id + 0.5, frame));
  }

  /** A hammer blow (blacksmith): the figure squashes and sparks fly off their head. */
  strike(nowSec: number): void {
    this.strikeAt = nowSec;
    this.scene.tweens.killTweensOf(this.figure);
    this.figure.setScale(1.12, 0.84);
    this.scene.tweens.add({ targets: this.figure, scaleX: 1, scaleY: 1, duration: 120, ease: 'Quad.Out' });
  }

  /** A timing press (kid): a hit bursts out of the zone, a miss flashes the ring coral. */
  timingPress(nowSec: number, hit: boolean): void {
    this.pressAt = nowSec;
    this.pressHit = hit;
    if (hit) {
      this.scene.tweens.killTweensOf(this.figure);
      this.figure.y = 0;
      this.scene.tweens.add({ targets: this.figure, y: -10, duration: 110, ease: 'Quad.Out', yoyo: true });
    }
  }

  /** Sparks for a moment after each hammer blow. Drawn into the ring layer, after drawRing. */
  private drawSparks(g: Phaser.GameObjects.Graphics, nowSec: number, frame: number): void {
    const age = nowSec - this.strikeAt;
    if (age < 0 || age > 0.2) return;
    const k = age / 0.2;
    const cy = this.topY + 4;
    const seed = seedFor(this.id + 0.75, Math.floor(this.strikeAt * 100));
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i - 2.5) * 0.45 + Math.sin(seed * 9 + i) * 0.2;
      const r0 = 8 + 26 * k;
      const r1 = r0 + 10 * (1 - k);
      const p0 = { x: Math.cos(a) * r0, y: cy + Math.sin(a) * r0 };
      const p1 = { x: Math.cos(a) * r1, y: cy + Math.sin(a) * r1 };
      inkLine(g, [p0, p1], seedFor(this.id * 3 + i, frame), 4, PALETTE.ink, 1 - k);
      inkLine(g, [p0, p1], seedFor(this.id * 3 + i, frame), 2, i % 2 ? PALETTE.mustard : PALETTE.coral, 1 - k);
    }
  }

  /**
   * The kid's timing ring: the track, the zone in their colour, the sweeping needle, and one pip
   * per hit needed above it. Redrawn every frame it's visible.
   */
  drawTiming(
    t: { needle: number; zone: number; zoneSize: number; hits: number; total: number; holding: boolean },
    inRange: boolean,
    nowSec: number,
    frame: number,
  ): void {
    const g = this.ring.clear().setPosition(this.root.x, this.root.y);
    if (!this.root.visible || (!inRange && t.hits === 0)) return;
    const r = T.RING_RADIUS + 4;
    // Lifted so the bottom of the dial rests at their feet instead of dipping into the floor.
    const cy = -r - 2;
    const seed = seedFor(this.id + 0.25, frame);
    const at = (turn: number, rad: number): Pt => {
      const a = -Math.PI / 2 + Math.PI * 2 * turn;
      return { x: Math.cos(a) * rad, y: cy + Math.sin(a) * rad };
    };
    const missAge = !this.pressHit ? nowSec - this.pressAt : 9;
    const missFlash = missAge >= 0 && missAge < 0.25;
    g.lineStyle(T.RING_WIDTH, missFlash ? PALETTE.coral : PALETTE.ink, missFlash ? 1 : inRange ? 0.35 : 0.18).strokePoints(ellipsePts(0, cy, r, r, 36), true);
    // Pips: one per hit needed, filled as they're scored.
    for (let i = 0; i < t.total; i++) {
      const px = (i - (t.total - 1) / 2) * 14;
      inkShape(g, ellipsePts(px, cy - r - 14, 5, 5, 10), seed + i, {
        fill: i < t.hits ? STRANGER_COLOR[this.type] : PALETTE.paper,
        lineWidth: T.INK_LINE_WIDTH * 0.7,
      });
    }
    if (!inRange) return;
    // The zone.
    const n = 12;
    const arc: Pt[] = [];
    for (let i = 0; i <= n; i++) arc.push(at(t.zone - t.zoneSize / 2 + (t.zoneSize * i) / n, r));
    const wob = wobble(arc, seed + 3, false, T.BOIL_AMOUNT * 0.5);
    g.lineStyle(T.RING_WIDTH + 8, PALETTE.ink, 1).strokePoints(wob, false);
    g.lineStyle(T.RING_WIDTH + 4, STRANGER_COLOR[this.type], 1).strokePoints(wob, false);
    // A hit bursts out of where the needle was.
    const hitAge = this.pressHit ? nowSec - this.pressAt : 9;
    if (hitAge >= 0 && hitAge < 0.25) {
      const k = hitAge / 0.25;
      for (let i = -2; i <= 2; i++) {
        const turn = t.needle + i * 0.03;
        inkLine(g, [at(turn, r + 6 + 14 * k), at(turn, r + 12 + 22 * k)], seed + 10 + i, 3, PALETTE.ink, 1 - k);
      }
    }
    // The needle, from the middle out past the track.
    const tip = at(t.needle, r + 7);
    inkLine(g, [{ x: 0, y: cy }, tip], seed + 5, 4, PALETTE.ink);
    inkShape(g, ellipsePts(tip.x, tip.y, 4.5, 4.5, 10), seed + 6, { fill: t.holding ? PALETTE.coral : PALETTE.ink, line: null });
    inkShape(g, ellipsePts(0, cy, 4, 4, 10), seed + 7, { fill: PALETTE.ink, line: null });
  }

  /**
   * Help ring around the stranger. progress01 > 0 shows the filled arc; inRange shows the
   * empty track a little stronger, as an invitation to help. Redrawn every frame it's visible.
   * nowSec: wall time, for the blacksmith's sparks.
   */
  drawRing(progress01: number, inRange: boolean, frame: number, nowSec = 0): void {
    const g = this.ring.clear().setPosition(this.root.x, this.root.y);
    if (this.root.visible) this.drawSparks(g, nowSec, frame);
    if ((progress01 <= 0 && !inRange) || !this.root.visible) return;
    const r = T.RING_RADIUS;
    const cy = this.topY / 2;
    const seed = seedFor(this.id + 0.25, frame);
    const track = ellipsePts(0, cy, r, r, 36);
    g.lineStyle(T.RING_WIDTH, PALETTE.ink, inRange ? 0.35 : 0.18).strokePoints(track, true);
    const p = Phaser.Math.Clamp(progress01, 0, 1);
    if (p <= 0) return;
    const n = Math.max(2, Math.round(40 * p));
    const arc: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI / 2 + Math.PI * 2 * p * (i / n);
      arc.push({ x: Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
    const wob = wobble(arc, seed, false, T.BOIL_AMOUNT * 0.6);
    g.lineStyle(T.RING_WIDTH + 3, PALETTE.ink, 1).strokePoints(wob, false);
    g.lineStyle(T.RING_WIDTH, STRANGER_COLOR[this.type], 1).strokePoints(wob, false);
  }
}

// ---------------------------------------------------------------- the baker's bread

/** Half the loaf's width (px); the bread rolls on a circle this size. */
export const BREAD_RADIUS = 13;

/**
 * The baker's loaf: a mustard bread with ink scores. It rolls along the floor (spinning), rests,
 * or rides above the player's head. Its root sits at the loaf's centre.
 */
export class BreadView {
  readonly root: Phaser.GameObjects.Container;
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly id = nextId++;

  constructor(scene: Phaser.Scene) {
    this.gfx = scene.add.graphics();
    this.root = scene.add.container(0, 0, [this.gfx]).setDepth(9);
  }

  redraw(frame: number): void {
    const g = this.gfx.clear();
    const seed = seedFor(this.id, frame);
    const w = BREAD_RADIUS * 2;
    const h = BREAD_RADIUS * 1.25;
    inkShape(g, ellipsePts(0, 0, w / 2, h / 2, 18), seed, { fill: PALETTE.mustard });
    for (let i = -1; i <= 1; i++) {
      inkLine(g, [{ x: i * 7 - 3, y: -h * 0.28 }, { x: i * 7 + 3, y: h * 0.12 }], seed + i + 2, Math.max(1.5, T.INK_LINE_WIDTH * 0.7));
    }
  }
}

// ---------------------------------------------------------------- stars (level results and the level select)

/** A five-point star centred on x, y: mustard when earned, paper with a thinner outline when not. */
export function drawStar(g: Phaser.GameObjects.Graphics, x: number, y: number, r: number, earned: boolean, seed: number, lineWidth = T.INK_LINE_WIDTH): void {
  const pts: Pt[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    pts.push({ x: x + Math.cos(a) * rr, y: y + Math.sin(a) * rr });
  }
  if (earned) inkShape(g, pts, seed, { fill: PALETTE.mustard, lineWidth });
  else inkShape(g, pts, seed, { fill: PALETTE.paper, lineWidth: lineWidth * 0.7 });
}

/**
 * Three star slots in a row, centred on 0,0: the stars a run earned. They pop in one after another
 * (earned ones bigger). Fixed to the screen; call update() every frame with wall time.
 */
export class StarRow {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly id = nextId++;
  private elapsedMs = 0;

  constructor(scene: Phaser.Scene, private readonly stars: number, x: number, y: number, private readonly delayMs = 0, private readonly size = 24) {
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(31).setPosition(x, y);
  }

  update(dtMs: number, frame: number): void {
    this.elapsedMs += dtMs;
    const g = this.gfx.clear();
    for (let i = 0; i < 3; i++) {
      const k = Phaser.Math.Clamp((this.elapsedMs - this.delayMs - i * 160) / 260, 0, 1);
      if (k <= 0) continue;
      const earned = i < this.stars;
      const r = this.size * Phaser.Math.Easing.Back.Out(k) * (earned ? 1 : 0.8);
      drawStar(g, (i - 1) * this.size * 2.4, i === 1 ? -6 : 0, r, earned, seedFor(this.id * 10 + i, frame));
    }
  }
}

// ---------------------------------------------------------------- landing result

export type ResultKind = 'soft' | 'rough' | 'fail';

const RESULT_COLOR: Record<ResultKind, number> = {
  soft: PALETTE.teal,
  rough: PALETTE.mustard,
  fail: PALETTE.coral,
};

export function resultColor(kind: ResultKind): number {
  return RESULT_COLOR[kind];
}

/** Soft = teal circle, rough = mustard triangle, fail = coral cross; ink-outlined, centred on 0,0. */
export function drawResult(g: Phaser.GameObjects.Graphics, kind: ResultKind, r: number, frame: number): void {
  g.clear();
  const seed = seedFor(9001, frame);
  const style = { fill: RESULT_COLOR[kind], lineWidth: T.INK_LINE_WIDTH * 1.8 };
  if (kind === 'soft') {
    inkShape(g, ellipsePts(0, 0, r, r), seed, style);
  } else if (kind === 'rough') {
    inkShape(g, [{ x: 0, y: -r }, { x: r * 0.95, y: r * 0.7 }, { x: -r * 0.95, y: r * 0.7 }], seed, style);
  } else {
    const h = r * 1.15;
    const t = 13;
    const plus: [number, number][] = [
      [t, -h], [t, -t], [h, -t], [h, t], [t, t], [t, h],
      [-t, h], [-t, t], [-h, t], [-h, -t], [-t, -t], [-t, -h],
    ];
    const c = Math.SQRT1_2;
    inkShape(g, plus.map(([x, y]) => ({ x: (x - y) * c, y: (x + y) * c })), seed, style);
  }
}

// ---------------------------------------------------------------- helper row (under the result shape)

/** What became of one stranger this run: caught you, helped but missed in the fall, or never helped. */
export type HelperStatus = 'caught' | 'missed' | 'unhelped';

const ROW_SPACING = 50;
const ROW_SCALE = 0.95;
const ROW_STAGGER_MS = 90;
const ROW_POP_MS = 260;

/**
 * One small figure per stranger, in tower order (lowest floor on the left), under the result
 * shape. Caught you: solid in their colour. Helped but missed in the fall: an outline in their
 * colour. Never helped: a faint dotted ghost. Each one sits on a short ink dash, so an empty place
 * still reads as a place. They stand on a paper card and pop in one by one after the result shape.
 */
export class HelperRow {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly id = nextId++;
  private elapsedMs = 0;

  constructor(
    scene: Phaser.Scene,
    private readonly figures: { type: ProfileName; status: HelperStatus }[],
    x: number,
    y: number,
    private readonly delayMs = 0,
  ) {
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(31).setPosition(x, y);
  }

  /** Runs on wall time; y = 0 is where the figures stand. */
  update(dtMs: number, frame: number): void {
    this.elapsedMs += dtMs;
    const g = this.gfx.clear();
    const n = this.figures.length;
    // Many strangers: squeeze the row so it still fits the screen.
    const spacing = Math.min(ROW_SPACING, 480 / Math.max(1, n));
    const scale = ROW_SCALE * Math.min(1, spacing / 40);
    // A paper card behind the row, so it reads over whatever part of the tower is behind it.
    const card = Phaser.Math.Clamp((this.elapsedMs - this.delayMs) / 160, 0, 1);
    if (card <= 0) return;
    const cw = (n * spacing + 16) * Phaser.Math.Easing.Quadratic.Out(card);
    inkShape(g, roundRectPts(-cw / 2, -68, cw, 86, 14, 14), seedFor(this.id * 20 + 19, frame), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    this.figures.forEach((f, i) => {
      const k = Phaser.Math.Clamp((this.elapsedMs - this.delayMs - i * ROW_STAGGER_MS) / ROW_POP_MS, 0, 1);
      if (k <= 0) return;
      const pop = Phaser.Math.Easing.Back.Out(k);
      const cx = (i - (n - 1) / 2) * spacing;
      const seed = seedFor(this.id * 20 + i, frame);
      const dash = Math.min(16, spacing * 0.36);
      inkLine(g, [{ x: cx - dash, y: 4 }, { x: cx + dash, y: 4 }], seed + 7, T.INK_LINE_WIDTH);
      const ks = scale * pop;
      const color = STRANGER_COLOR[f.type];
      if (f.status === 'caught') {
        drawStranger(g, f.type, cx, 0, ks, seed, { facing: 1, lookX: 0, blink: false, breath: 0, holding: null, wave: null, solid: true });
        return;
      }
      const body = strangerSilhouette(f.type, cx, 0, ks);
      if (f.status === 'unhelped') {
        inkShape(g, body, seed, { fill: color, fillAlpha: 0.22, line: null });
        return;
      }
      // Helped but missed: the figure washed out under paper, ringed in their colour.
      drawStranger(g, f.type, cx, 0, ks, seed, { facing: 1, lookX: 0, blink: false, breath: 0, holding: null, wave: null });
      const wob = wobble(body, seed, true);
      g.fillStyle(PALETTE.paper, 0.62).fillPoints(wob, true);
      const lk = Math.min(1, ks);
      g.lineStyle(Math.max(2.5, (T.INK_LINE_WIDTH + 3) * lk), PALETTE.ink, 1).strokePoints(wob, true);
      g.lineStyle(Math.max(1.2, (T.INK_LINE_WIDTH + 0.5) * lk), color, 1).strokePoints(wob, true);
    });
  }
}

// ---------------------------------------------------------------- hitbox outline (HITBOX_OUTLINE_ON)

/** Thin teal rectangle, ruler-straight, for lining art up with a hitbox. World coordinates. */
export function strokeHitbox(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number): void {
  g.lineStyle(2, PALETTE.teal, 1).strokeRect(x, y, w, h);
}
