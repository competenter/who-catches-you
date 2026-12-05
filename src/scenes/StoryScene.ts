import Phaser from 'phaser';
import { TUNING as T, type ProfileName } from '../tuning';
import { PALETTE } from '../palette';
import { STORY_CAPTIONS } from '../levels';
import { preloadArt } from '../look/art';
import { syncRisoPass, type RisoPipeline } from '../look/RisoPipeline';
import { BoilClock, archPts, ellipsePts, hash01, inkLine, inkShape, rectPts, seedFor, wobble, type Pt } from '../look/sketch';
import { drawFlag } from '../look/TowerView';
import { PlayerView, StrangerView, roundRectPts, strangerColor } from '../look/views';
import { drawBlockText, measureBlockText } from '../look/blockFont';
import { Menu } from '../look/Menu';
import { FocusGate } from '../look/FocusGate';
import { wipeBusy, wipeTo } from '../look/Wipe';
import { MuteBadge } from '../look/AudioControls';
import { sfx } from '../audio/audio';
import { goHome, typingInDom, type ClimbStart } from './nav';

/** The comic panel's frame on screen. */
const PX = 40;
const PY = 112;
const PW = 460;
const PH = 570;
const CX = PX + PW / 2;
const CAPTION_Y = 712;
/** Each panel moves on by itself after this long (ms), or on any key or a click. */
const PANEL_MS = 4300;
/** Keys and clicks are ignored this long after a panel appears, so one press can't skip two. */
const ARM_MS = 450;
const FADE_MS = 220;

const ID = 9100;

/**
 * The opening story, before the tutorial: four riso panels, one short caption each, no other
 * words. (a) someone falling past lit windows; (b) earlier: the courier at the foot of an old
 * tower with a parcel for the roof; (c) cracks climbing the walls, and people inside who each need
 * something; (d) the courier looking up. Any key or a click turns the page; Tab or the Skip button
 * goes straight to the tutorial, Escape home.
 */
export class StoryScene extends Phaser.Scene {
  private panel = 0;
  private panelMs = 0;
  private fadeMs = 0;
  private leaving = false;
  private boil = new BoilClock();
  private riso?: RisoPipeline;
  private art!: Phaser.GameObjects.Graphics;
  /** Drawn over the courier: the parcel in their hands. */
  private front!: Phaser.GameObjects.Graphics;
  private ui!: Phaser.GameObjects.Graphics;
  private player!: PlayerView;
  private strangers: StrangerView[] = [];
  private skip?: Menu;
  private muteBadge!: MuteBadge;
  private gate!: FocusGate;

  constructor() {
    super('Story');
  }

  preload(): void {
    preloadArt(this);
  }

  create(): void {
    this.panel = 0;
    this.panelMs = 0;
    this.fadeMs = 0;
    this.leaving = false;
    this.boil = new BoilClock();
    this.riso = undefined;
    this.strangers = [];
    this.cameras.main.setBackgroundColor(PALETTE.paper);

    this.art = this.add.graphics().setDepth(1);
    const mask = this.make.graphics({}, false).fillStyle(0xffffff, 1).fillRect(PX, PY, PW, PH);
    this.art.setMask(mask.createGeometryMask());
    this.player = new PlayerView(this, T.PLAYER_WIDTH, T.PLAYER_HEIGHT);
    this.player.root.setDepth(3).setMask(mask.createGeometryMask());
    this.front = this.add.graphics().setDepth(4);
    this.front.setMask(mask.createGeometryMask());
    const people: [ProfileName, number, number, 'left' | 'right'][] = [
      ['soft', PX + 130, PY + 530, 'left'],
      ['springy', PX + PW - 120, PY + 355, 'right'],
      ['sideways', PX + 140, PY + 180, 'left'],
    ];
    for (const [type, x, y, side] of people) {
      const v = new StrangerView(this, type, side);
      v.root.setPosition(x, y).setScale(1.35).setDepth(3);
      this.strangers.push(v);
    }
    this.ui = this.add.graphics().setDepth(5);

    const kb = this.input.keyboard;
    kb?.addCapture([Phaser.Input.Keyboard.KeyCodes.TAB, Phaser.Input.Keyboard.KeyCodes.SPACE]);
    kb?.on('keydown', (e: KeyboardEvent) => {
      if (typingInDom() || e.repeat) return;
      if (e.code === 'Escape') this.toHome();
      else if (!['Tab', 'Backquote', 'KeyN'].includes(e.code)) this.next();
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
      // The Skip button's own corner doesn't turn the page, nor does the click that focuses the game.
      if (!(p.x < 160 && p.y < 80) && over.length === 0) this.next();
    });
    this.skip = new Menu(this, [{ label: 'Skip', shortcut: { code: 'Tab', cap: 'TAB' }, onPick: () => this.toTutorial() }], {
      x: 12,
      y: 34,
      alignLeft: true,
      layout: 'row',
      cell: 3,
      small: true,
      navKeys: false,
      delayMs: 300,
    });
    this.muteBadge = new MuteBadge(this);
    // Not focused (an itch.io iframe clicked away from): ask for a click, and hold the page meanwhile.
    this.gate = new FocusGate(this);
    this.showPanel(0);
  }

  private next(): void {
    if (this.leaving || this.panelMs < ARM_MS) return;
    sfx('select');
    if (this.panel >= STORY_CAPTIONS.length - 1) this.toTutorial();
    else this.showPanel(this.panel + 1);
  }

  private showPanel(i: number): void {
    this.panel = i;
    this.panelMs = 0;
    this.fadeMs = 0;
    const strangersOn = i === 2;
    this.strangers.forEach((v) => v.root.setVisible(strangersOn));
  }

  /** Escape: home, unless the story is already leaving (Skip was picked, or the last page turned). */
  private toHome(): void {
    // A wipe still bringing the story in would drop the request, so it isn't marked as leaving.
    if (this.leaving || this.skip?.picking || wipeBusy(this)) return;
    this.leaving = true;
    goHome(this);
  }

  private toTutorial(): void {
    if (this.leaving || wipeBusy(this)) return;
    this.leaving = true;
    const data: ClimbStart = { level: 'tutorial' };
    wipeTo(this, 'Climb', data);
  }

  update(_time: number, deltaMs: number): void {
    const dt = Math.min(deltaMs, 100) / 1000;
    this.gate.update(dt, this.boil.frame);
    if (!this.gate.up) this.panelMs += dt * 1000;
    this.fadeMs += dt * 1000;
    if (this.panelMs >= PANEL_MS && !this.leaving) {
      if (this.panel >= STORY_CAPTIONS.length - 1) this.toTutorial();
      else this.showPanel(this.panel + 1);
      if (this.leaving) return;
    }
    const boiled = this.boil.tick(dt);
    const frame = this.boil.frame;
    const t = this.panelMs / 1000;
    const fade = Math.min(1, this.fadeMs / FADE_MS);

    const g = this.art.clear();
    this.front.clear().setAlpha(fade);
    g.fillStyle(PALETTE.paper, 1).fillRect(PX, PY, PW, PH);
    this.player.root.setVisible(true).setAngle(0);
    if (this.panel === 0) this.drawFalling(g, t, frame);
    else if (this.panel === 1) this.drawEarlier(g, t, frame);
    else if (this.panel === 2) this.drawCracks(g, t, frame);
    else this.drawLookUp(g, t, frame);
    this.art.setAlpha(fade);
    this.player.root.setAlpha(fade);
    if (boiled || this.panelMs < 40) this.player.redraw(frame);
    for (const v of this.strangers) {
      v.root.setAlpha(fade);
      v.tick(this.time.now / 1000);
      if (boiled || this.panelMs < 40) v.redraw(frame);
    }

    this.drawFrameAndCaption(frame, fade);
    this.skip?.update(dt, frame);
    this.muteBadge.update(dt, frame);
    this.riso = syncRisoPass(this, this.riso, frame);
  }

  // ---------------------------------------------------------------- panels

  /** Stone courses over a halftone wall between x0 and x1, scrolled by `scroll` px, like the tower's. */
  private stones(g: Phaser.GameObjects.Graphics, x0: number, x1: number, y0: number, y1: number, scroll: number, frame: number, id: number): void {
    const course = 22;
    const stone = 32;
    const first = Math.floor((y0 + scroll) / course);
    for (let c = first; c * course - scroll < y1; c++) {
      const y = c * course - scroll;
      if (y > y0) inkLine(g, [{ x: x0, y }, { x: x1, y }], seedFor(ID + id + c * 0.37, frame), 1.3, PALETTE.ink, 0.8);
      const off = (((c % 2) + 2) % 2) * (stone / 2);
      for (let x = x0 + off + stone * 0.6; x < x1 - 4; x += stone) {
        const top = Math.max(y0, y - course);
        if (top < y - 4) inkLine(g, [{ x, y: top }, { x, y: Math.min(y, y1) }], seedFor(ID + id + c + x * 0.01, frame), 1.2, PALETTE.ink, 0.75);
      }
    }
  }

  /** Shaft walls with a column of arched windows each, scrolled by `scroll` px. lit(i): window i's fill. */
  private walls(g: Phaser.GameObjects.Graphics, scroll: number, frame: number, lit: (i: number) => number | null, wallW = 70): void {
    const spacing = 170;
    for (const side of [0, 1]) {
      const x = side === 0 ? PX : PX + PW - wallW;
      inkShape(g, rectPts(x, PY - 10, wallW, PH + 20), seedFor(ID + side, frame), { fill: PALETTE.ink, fillAlpha: 0.4, line: null });
      this.stones(g, x, x + wallW, PY - 10, PY + PH + 10, scroll, frame, 20 + side * 7);
      inkLine(g, [{ x: side === 0 ? x + wallW : x, y: PY - 10 }, { x: side === 0 ? x + wallW : x, y: PY + PH + 10 }], seedFor(ID + 2 + side, frame), T.INK_LINE_WIDTH);
      const first = Math.floor(scroll / spacing) - 1;
      for (let i = first; i < first + PH / spacing + 3; i++) {
        const y = PY + i * spacing - scroll;
        const fill = lit(i * 2 + side);
        const wx = x + 14;
        const pts = archPts(wx, y, wallW - 28, 70);
        g.fillStyle(PALETTE.paper, 1).fillPoints(pts, true);
        inkShape(g, pts, seedFor(ID + 10 + i * 2 + side, frame), fill === null ? { fill: PALETTE.ink, fillAlpha: 0.55 } : { fill, fillAlpha: 0.85 });
        inkLine(g, [{ x: wx + (wallW - 28) / 2, y: y + 4 }, { x: wx + (wallW - 28) / 2, y: y + 70 }], seedFor(ID + 40 + i * 2 + side, frame), 1.4, PALETTE.ink, 0.8);
        inkShape(g, rectPts(wx - 4, y + 70, wallW - 20, 5), seedFor(ID + 50 + i * 2 + side, frame), { fill: PALETTE.ink, line: null });
      }
    }
  }

  /** Dusk inside a panel: bands from an ink haze down through coral to mustard at y1, like the game's sky. */
  private dusk(g: Phaser.GameObjects.Graphics, y0: number, y1: number): void {
    const bands = 40;
    for (let i = 0; i < bands; i++) {
      const k = i / (bands - 1);
      const y = y0 + ((y1 - y0) * i) / bands;
      const h = (y1 - y0) / bands + 1;
      const inkA = 0.16 * Math.max(0, 1 - k * 1.8);
      const coralA = 0.24 * Math.sin(Math.PI * Math.min(1, k * 1.15));
      const mustardA = 0.42 * Math.max(0, (k - 0.55) / 0.45) ** 1.5;
      if (inkA > 0.01) g.fillStyle(PALETTE.ink, inkA).fillRect(PX, y, PW, h);
      if (coralA > 0.01) g.fillStyle(PALETTE.coral, coralA).fillRect(PX, y, PW, h);
      if (mustardA > 0.01) g.fillStyle(PALETTE.mustard, mustardA).fillRect(PX, y, PW, h);
    }
  }

  /** A far-off row of rooftops standing on baseY, some windows lit. */
  private town(g: Phaser.GameObjects.Graphics, baseY: number, frame: number): void {
    const pts: Pt[] = [{ x: PX, y: baseY }];
    let x = PX;
    let n = 0;
    while (x < PX + PW) {
      n++;
      const bw = 26 + hash01(n * 1.3) * 26;
      const bh = 26 + hash01(n * 2.9) * 40;
      pts.push({ x, y: baseY - bh });
      if (hash01(n * 4.1) < 0.4) pts.push({ x: x + bw / 2, y: baseY - bh - bw * 0.4 });
      pts.push({ x: x + bw, y: baseY - bh });
      x += bw;
      pts.push({ x, y: baseY });
      if (hash01(n * 7.7) < 0.6) g.fillStyle(PALETTE.mustard, 1).fillRect(x - bw / 2 - 2, baseY - bh + 10, 3, 4);
    }
    pts.push({ x: PX + PW, y: baseY });
    inkShape(g, pts, seedFor(ID + 90, frame), { fill: PALETTE.ink, fillAlpha: 0.4, line: null, amount: 0.7 });
  }

  /** (a) Someone always falls: the shaft rushes up past lit windows. */
  private drawFalling(g: Phaser.GameObjects.Graphics, t: number, frame: number): void {
    const scroll = t * 950;
    this.walls(g, scroll, frame, (i) => (hash01(i * 7.3) < 0.55 ? PALETTE.mustard : null));
    // Speed lines rushing up the shaft.
    for (let i = 0; i < 9; i++) {
      const x = PX + 100 + hash01(i * 3.1) * (PW - 200);
      const len = 60 + hash01(i * 5.7) * 90;
      const y = PY + PH - ((scroll * 1.6 + hash01(i * 9.1) * PH) % (PH + len));
      inkLine(g, [{ x, y }, { x, y: y + len }], seedFor(ID + 60 + i, frame), 2, PALETTE.ink, 0.45);
    }
    const x = CX + Math.sin(t * 2.3) * 26;
    this.player.root.setPosition(x, PY + 300 + Math.sin(t * 5) * 6).setScale(0.8, 1.25);
    this.player.root.setAngle(Math.sin(t * 2.3) * 8);
    this.player.setLook(0, 100);
    this.player.setPose('fall');
  }

  /** (b) Earlier: the courier at the foot of an old tower, with a parcel addressed to the roof. */
  private drawEarlier(g: Phaser.GameObjects.Graphics, t: number, frame: number): void {
    const ground = PY + PH - 50;
    const left = PX + 210;
    const right = PX + PW - 40;
    const roof = PY + 150;
    const s = (n: number) => seedFor(ID + 100 + n, frame);
    // Dusk, the setting sun, a far-off town, and the old tower: stone, lit arched windows, a door.
    this.dusk(g, PY, ground);
    inkShape(g, ellipsePts(PX + 96, ground - 70, 46, 46), s(1), { fill: PALETTE.mustard, fillAlpha: 0.9, line: null });
    this.town(g, ground, frame);
    inkShape(g, rectPts(left, roof, right - left, ground - roof), s(2), { fill: PALETTE.paper });
    g.fillStyle(PALETTE.ink, 0.28).fillRect(left, roof, right - left, ground - roof);
    this.stones(g, left, right, roof, ground, 0, frame, 120);
    inkShape(g, rectPts(left, roof, right - left, ground - roof), s(5), { line: PALETTE.ink });
    inkShape(g, rectPts(left - 10, roof - 14, right - left + 20, 16), s(3), { fill: PALETTE.ink });
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 2; col++) {
        const wx = left + 34 + col * 92;
        const wy = roof + 30 + row * 62;
        const pts = archPts(wx, wy, 44, 42);
        g.fillStyle(PALETTE.paper, 1).fillPoints(pts, true);
        const lit = hash01(row * 2.3 + col * 5.1) < 0.6;
        inkShape(g, pts, s(10 + row * 2 + col), lit ? { fill: PALETTE.mustard, fillAlpha: 0.8 } : { fill: PALETTE.ink, fillAlpha: 0.55 });
        inkShape(g, rectPts(wx - 3, wy + 42, 50, 4), s(80 + row * 2 + col), { fill: PALETTE.ink, line: null });
      }
    }
    const door = archPts((left + right) / 2 - 26, ground - 70, 52, 70);
    g.fillStyle(PALETTE.paper, 1).fillPoints(door, true);
    inkShape(g, door, s(30), { fill: PALETTE.ink });
    inkLine(g, [{ x: (left + right) / 2, y: ground - 62 }, { x: (left + right) / 2, y: ground }], s(31), 1.4, PALETTE.paper, 0.5);
    drawFlag(g, (left + right) / 2, roof - 14, 0.75, frame, ID + 150);
    inkShape(g, rectPts(PX - 4, ground, PW + 8, PY + PH - ground + 4), s(50), { fill: PALETTE.ink });

    // The courier and the parcel, which carries a little flag like the one on the roof.
    const cx = PX + 110;
    this.player.root.setPosition(cx, ground).setScale(1.5);
    this.player.setLook(100, -30);
    this.player.setPose('hold', { facing: 1 });
    const bx = cx + 6;
    const by = ground - 50;
    inkShape(g, rectPts(bx, by, 50, 38), s(60), { fill: PALETTE.paper });
    inkLine(g, [{ x: bx + 25, y: by }, { x: bx + 25, y: by + 38 }], s(61), 2);
    inkLine(g, [{ x: bx, y: by + 19 }, { x: bx + 50, y: by + 19 }], s(62), 2);
    drawFlag(g, bx + 34, by + 16, 0.16, frame, ID + 163);
    // A dotted line draws itself from the parcel's flag up to the roof's.
    const from: Pt = { x: bx + 40, y: by + 4 };
    const to: Pt = { x: (left + right) / 2 - 8, y: roof - 50 };
    const k = Phaser.Math.Clamp((t - 0.5) / 1.6, 0, 1);
    for (let i = 0; i < 24 * k; i++) {
      const u = i / 24;
      const p = { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u - Math.sin(u * Math.PI) * 70 };
      inkShape(g, ellipsePts(p.x, p.y, 2.6, 2.6, 6), s(70 + i), { fill: PALETTE.ink, line: null });
    }
  }

  /** (c) Cracks climb the walls; on every floor someone needs something. */
  private drawCracks(g: Phaser.GameObjects.Graphics, t: number, frame: number): void {
    const s = (n: number) => seedFor(ID + 200 + n, frame);
    // Lit arched windows on the back wall of each floor, then the side walls and the floors.
    for (const [i, y] of [PY + 180, PY + 355, PY + 530].entries()) {
      const wx = i === 1 ? PX + 150 : PX + PW - 190;
      const pts = archPts(wx, y - 132, 40, 66);
      inkShape(g, pts, s(400 + i), { fill: PALETTE.mustard, fillAlpha: 0.5 });
      inkLine(g, [{ x: wx + 20, y: y - 128 }, { x: wx + 20, y: y - 66 }], s(410 + i), 1.4, PALETTE.ink, 0.8);
      inkLine(g, [{ x: PX + 54, y: y - 14 }, { x: PX + PW - 54, y: y - 14 }], s(420 + i), 1.3, PALETTE.ink, 0.35);
    }
    this.walls(g, 40, frame, (i) => (i % 3 === 0 ? PALETTE.mustard : null), 54);
    for (const y of [PY + 180, PY + 355, PY + 530]) {
      inkShape(g, rectPts(PX + 54, y, PW - 108, 12), s(y), { fill: PALETTE.ink, fillAlpha: 0.6 });
    }
    // The crack, ink over coral, growing up both walls.
    const k = Phaser.Math.Clamp(t / 3.2, 0, 1) * 0.95;
    for (const side of [0, 1]) {
      const x0 = side === 0 ? PX + 54 : PX + PW - 54;
      const pts: Pt[] = [];
      const top = PY + PH - PH * k;
      for (let y = PY + PH; y >= top; y -= 26) pts.push({ x: x0 + (side === 0 ? 1 : -1) * (6 + hash01(y * 0.37 + side) * 16), y });
      if (pts.length < 2) continue;
      const w = wobble(pts, s(300 + side), false, 2);
      g.lineStyle(T.CRACK_GLOW, PALETTE.coral, 1).strokePoints(w, false);
      g.lineStyle(T.CRACK_WIDTH + 1, PALETTE.ink, 1).strokePoints(w, false);
    }
    // Dust drifting down.
    for (let i = 0; i < 14; i++) {
      const x = PX + 70 + hash01(i * 2.7) * (PW - 140);
      const y = PY + ((t * (60 + hash01(i) * 80) + hash01(i * 6.1) * PH) % PH);
      g.fillStyle(PALETTE.ink, 0.6).fillRect(x, y, 3, 3);
    }
    this.player.root.setVisible(false);
    this.strangers.forEach((v, i) => v.setLook(Math.sin(t * 1.5 + i * 2) > 0.3 ? (i === 1 ? -1 : 1) : 0));
  }

  /** (d) The courier looks up the tower. Three windows glow, one in each stranger's colour. */
  private drawLookUp(g: Phaser.GameObjects.Graphics, t: number, frame: number): void {
    const s = (n: number) => seedFor(ID + 400 + n, frame);
    const left = PX + 70;
    const right = PX + PW - 70;
    const ground = PY + PH - 30;
    this.dusk(g, PY, ground);
    inkShape(g, rectPts(left, PY - 10, right - left, ground - PY + 10), s(1), { fill: PALETTE.paper, line: null });
    g.fillStyle(PALETTE.ink, 0.28).fillRect(left, PY - 10, right - left, ground - PY + 10);
    this.stones(g, left, right, PY - 10, ground, 0, frame, 440);
    inkLine(g, [{ x: left, y: PY - 10 }, { x: left, y: ground }], s(2), T.INK_LINE_WIDTH);
    inkLine(g, [{ x: right, y: PY - 10 }, { x: right, y: ground }], s(3), T.INK_LINE_WIDTH);
    const glowing: Record<number, ProfileName> = { 1: 'sideways', 2: 'soft', 5: 'springy' };
    for (let i = 0; i < 9; i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const wx = left + 40 + col * 170;
      const wy = PY + 40 + row * 100 + col * 40;
      if (wy > ground - 250) continue;
      const type = glowing[i];
      const win = archPts(wx, wy, 60, 58);
      g.fillStyle(PALETTE.paper, 1).fillPoints(win, true);
      inkShape(g, win, s(10 + i), type ? { fill: PALETTE.mustard, fillAlpha: 0.75 } : { fill: PALETTE.ink, fillAlpha: 0.55 });
      inkShape(g, rectPts(wx - 4, wy + 58, 68, 5), s(70 + i), { fill: PALETTE.ink, line: null });
      if (type) {
        const pulse = 0.55 + 0.45 * Math.sin(t * 4 + i);
        const pts = wobble(archPts(wx - 7, wy - 7, 74, 72), s(30 + i), true);
        g.lineStyle(T.WINDOW_GLOW_WIDTH + 4, strangerColor(type), pulse).strokePoints(pts, true);
      }
    }
    inkShape(g, rectPts(PX - 4, ground, PW + 8, PY + PH - ground + 4), s(50), { fill: PALETTE.ink });
    const breathe = 1 + Math.sin(t * 2) * 0.015;
    this.player.root.setPosition(CX, ground).setScale(2.6 / breathe, 2.6 * breathe);
    this.player.setLook(0, -100);
    this.player.setPose('hold', { facing: 0 });
    // The parcel held in front, with its little flag.
    const f = this.front;
    const bx = CX - 34;
    const by = ground - 50;
    inkShape(f, rectPts(bx, by, 68, 46), s(60), { fill: PALETTE.paper });
    inkLine(f, [{ x: bx + 34, y: by }, { x: bx + 34, y: by + 46 }], s(61), 2.5);
    inkLine(f, [{ x: bx, y: by + 23 }, { x: bx + 68, y: by + 23 }], s(62), 2.5);
    drawFlag(f, bx + 46, by + 19, 0.2, frame, ID + 463);
  }

  // ---------------------------------------------------------------- frame, caption, page dots

  private drawFrameAndCaption(frame: number, fade: number): void {
    const g = this.ui.clear();
    const s = (n: number) => seedFor(ID + 600 + n, frame);
    // The panel's border, like a comic frame.
    const border = wobble(rectPts(PX, PY, PW, PH), s(1), true);
    g.lineStyle(T.INK_LINE_WIDTH + 3, PALETTE.ink, 1).strokePoints(border, true);

    const text = STORY_CAPTIONS[this.panel]!;
    const style = { cell: 6, color: PALETTE.ink, maxWidth: 420, lineGap: 2 };
    const { w, h } = measureBlockText(text, style);
    const cw = w + 44;
    const ch = h + 32;
    const k = Phaser.Math.Easing.Back.Out(fade);
    const cy = CAPTION_Y + ch / 2;
    const card = roundRectPts(-cw / 2, -ch / 2, cw, ch, 12, 12).map((p) => ({ x: CX + p.x * k, y: cy + p.y * k }));
    inkShape(g, card.map((p) => ({ x: p.x, y: p.y + 6 })), s(2), { fill: PALETTE.ink, line: null });
    inkShape(g, card, s(3), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    if (fade > 0.6) drawBlockText(g, text, CX, cy - h / 2, style, ID + 700 + this.panel * 10, frame);

    // One dot per panel, the current one filled.
    const n = STORY_CAPTIONS.length;
    for (let i = 0; i < n; i++) {
      const x = CX + (i - (n - 1) / 2) * 26;
      inkShape(g, ellipsePts(x, 920, 7, 7, 10), s(10 + i), { fill: i <= this.panel ? PALETTE.ink : PALETTE.paper, lineWidth: 2 });
    }
  }
}
