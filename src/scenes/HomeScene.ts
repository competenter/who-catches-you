import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T, PROFILES, type ProfileName } from '../tuning';
import { PALETTE } from '../palette';
import { ladderX, towerGeometry, type TowerGeometry } from '../layout';
import { preloadArt } from '../look/art';
import { syncRisoPass, type RisoPipeline } from '../look/RisoPipeline';
import { BoilClock } from '../look/sketch';
import { TowerView } from '../look/TowerView';
import { CatcherView, PlayerView, strangerColor } from '../look/views';
import { WindowGlow } from '../look/WindowGlow';
import { drawBlockText, measureBlockText, type BlockTextStyle } from '../look/blockFont';
import { Menu } from '../look/Menu';
import { AudioControls } from '../look/AudioControls';
import { ComfortControls } from '../look/ComfortControls';
import { FullscreenButton } from '../look/IconButton';
import { FocusGate } from '../look/FocusGate';
import * as audio from '../audio/audio';
import { LevelSelect } from '../look/LevelSelect';
import { startClimb } from './nav';

/** Where the roof sits on screen: the title fills the sky above it, the loop plays in the floors below. */
const ROOF_SCREEN_Y = 360;
/** The looping figure is a little smaller than the real player. */
const FIGURE_SCALE = 0.8;
const LOOP_WAIT_MS = 900;

interface TitleLine {
  text: string;
  style: BlockTextStyle;
  /** Centre of the line on screen. */
  y: number;
  angle: number;
  gfx?: Phaser.GameObjects.Graphics;
}

interface LoopCatcher {
  floor: number;
  side: -1 | 1;
  profile: ProfileName;
  view: CatcherView;
  left: number;
  right: number;
  topY: number;
  used: boolean;
}

/**
 * The home page: the title in block letters over the sky, the tower top with its roof flag
 * behind it, and a small figure on a loop, dropping down the shaft and being caught by two
 * strangers whose windows glow. Under it the level select and the Tutorial button, keyboard or mouse.
 */
export class HomeScene extends Phaser.Scene {
  private geom!: TowerGeometry;
  private tower!: TowerView;
  private glow!: WindowGlow;
  private boil = new BoilClock();
  private riso?: RisoPipeline;
  private menu!: Menu;
  private levels!: LevelSelect;
  private audioCard!: AudioControls;
  private comfortButtons!: ComfortControls;
  private fullscreen!: FullscreenButton;
  private gate!: FocusGate;
  private titles: TitleLine[] = [];

  // The looping fall. (px, py) is the centre of the figure's feet.
  private figure!: PlayerView;
  private catchers: LoopCatcher[] = [];
  private px = 0;
  private py = 0;
  private vx = 0;
  private vy = 0;
  private squash = { v: 0 };
  private falling = false;
  private waitMs = 0;
  private hitstopMs = 0;

  constructor() {
    super('Home');
  }

  preload(): void {
    preloadArt(this);
  }

  create(): void {
    this.boil = new BoilClock();
    this.riso = undefined;
    this.catchers = [];
    this.squash = { v: 0 };
    this.falling = false;
    this.waitMs = 400;
    this.hitstopMs = 0;

    const g = towerGeometry();
    this.geom = g;
    const sillY = (f: number) => g.groundY - (f - 1 + T.WINDOW_SILL_HEIGHT) * T.FLOOR_HEIGHT;
    this.tower = new TowerView(this, { ...g, sillY, ladderX: (f) => ladderX(g, f) });
    const cam = this.cameras.main;
    cam.setBackgroundColor(PALETTE.paper);
    cam.setScroll(0, g.roofY - ROOF_SCREEN_Y);
    this.glow = new WindowGlow(this, this.tower);

    // Two strangers on the top two floors: a kid whose sideways kick sends the figure across the
    // shaft, then a baker's soft pillow under it.
    this.addCatcher(T.FLOOR_COUNT, 1, 'sideways', sillY);
    this.addCatcher(T.FLOOR_COUNT - 1, -1, 'soft', sillY);
    this.figure = new PlayerView(this, T.PLAYER_WIDTH * FIGURE_SCALE, T.PLAYER_HEIGHT * FIGURE_SCALE);
    this.figure.root.setDepth(10).setVisible(false);

    this.createTitle();
    // The level select (a row of little towers) and, under it, the Tutorial button. Before the
    // tutorial has been finished or skipped, any level starts the tutorial (see startClimb).
    this.menu = new Menu(this, [{ label: 'Tutorial', onPick: () => startClimb(this, 'tutorial') }], {
      x: GAME_SIZE.width / 2,
      y: 916,
      layout: 'row',
      cell: 3,
      small: true,
      navKeys: false,
      armMs: 200,
      delayMs: 450,
    });
    this.levels = new LevelSelect(this, GAME_SIZE.width / 2, 878, (level) => startClimb(this, level), this.menu);
    this.input.keyboard?.addCapture([Phaser.Input.Keyboard.KeyCodes.SPACE, Phaser.Input.Keyboard.KeyCodes.UP, Phaser.Input.Keyboard.KeyCodes.DOWN]);
    this.audioCard = new AudioControls(this);
    // Under the sound card: reduce screen shake, reduce flashing. Top left: fullscreen.
    this.comfortButtons = new ComfortControls(this, GAME_SIZE.width - 34, 166);
    this.fullscreen = new FullscreenButton(this, 36, 36);
    // Inside an itch.io iframe that hasn't been clicked yet, keys don't reach the game: ask for a click.
    this.gate = new FocusGate(this);
    // Browsers keep sound off until the first click or key press here (see installAudio).
    audio.enterSection('home');
  }

  private addCatcher(floor: number, side: -1 | 1, profile: ProfileName, sillY: (f: number) => number): void {
    const g = this.geom;
    const reach = T.CATCHER_REACH * (g.shaftRight - g.shaftLeft);
    const left = side === -1 ? g.shaftLeft : g.shaftRight - reach;
    const right = side === -1 ? g.shaftLeft + reach : g.shaftRight;
    const view = new CatcherView(this, profile, side, reach, T.CATCHER_THICKNESS);
    const topY = sillY(floor);
    view.root.setPosition(side === -1 ? left : right, topY).setScale(0, 1);
    view.redraw(this.boil.frame);
    this.catchers.push({ floor, side, profile, view, left, right, topY, used: true });
  }

  private createTitle(): void {
    const big: BlockTextStyle = { cell: 18, color: PALETTE.ink, shadow: PALETTE.coral, shadowOffset: 7 };
    const mid: BlockTextStyle = { cell: 11, color: PALETTE.coral, shadow: PALETTE.ink, shadowOffset: 5 };
    this.titles = [
      { text: 'WHO', style: big, y: 76, angle: -4 },
      { text: 'CATCHES', style: mid, y: 166, angle: 2.5 },
      { text: 'YOU', style: big, y: 252, angle: -2 },
    ];
    for (const line of this.titles) {
      line.gfx = this.add.graphics().setScrollFactor(0).setDepth(30).setPosition(GAME_SIZE.width / 2, line.y).setAngle(line.angle);
    }
    this.drawTitle();
  }

  private drawTitle(): void {
    this.titles.forEach((line, i) => {
      const g = line.gfx!.clear();
      const { h } = measureBlockText(line.text, line.style);
      drawBlockText(g, line.text, 0, -h / 2, line.style, 700 + i * 40, this.boil.frame);
    });
  }

  // ---------------------------------------------------------------- the loop

  /** Catchers come out of their windows, which light up, and the figure drops in under the roof. */
  private startLoop(): void {
    const g = this.geom;
    this.px = (g.shaftLeft + g.shaftRight) / 2 - 20;
    this.py = g.roofY + 24 + T.PLAYER_HEIGHT * FIGURE_SCALE;
    this.vx = 0;
    this.vy = T.START_DROP_SPEED;
    this.falling = true;
    this.figure.root.setVisible(true);
    this.glow.clear();
    for (const c of this.catchers) {
      c.used = false;
      this.tweens.killTweensOf(c.view.root);
      c.view.root.setPosition(c.side === -1 ? c.left : c.right, c.topY);
      this.tweens.add({ targets: c.view.root, scaleX: 1, duration: 260, ease: 'Back.Out' });
      this.glow.add(c.floor, c.side, strangerColor(c.profile));
    }
  }

  private stepFigure(dt: number): void {
    // Steer toward the next catcher below, like the autopilot does in the real fall.
    const next = this.catchers.find((c) => !c.used && c.topY > this.py);
    const dx = next ? (next.left + next.right) / 2 - this.px : 0;
    const dir = Math.abs(dx) > 10 ? Math.sign(dx) : 0;
    const over = Math.abs(this.vx) > T.AIR_MAX_SPEED;
    if (dir !== 0 && !(over && Math.sign(this.vx) === dir)) {
      this.vx += dir * T.AIR_ACCEL * dt;
      if (!over) this.vx = Phaser.Math.Clamp(this.vx, -T.AIR_MAX_SPEED, T.AIR_MAX_SPEED);
    } else {
      this.vx = Math.sign(this.vx) * Math.max(0, Math.abs(this.vx) - T.AIR_DRAG * dt);
    }
    this.vy = Math.min(this.vy + T.GRAVITY * dt, T.TERMINAL_VELOCITY);
    const prevY = this.py;
    this.px += this.vx * dt;
    this.py += this.vy * dt;
    const half = (T.PLAYER_WIDTH * FIGURE_SCALE) / 2;
    const g = this.geom;
    this.px = Phaser.Math.Clamp(this.px, g.shaftLeft + half, g.shaftRight - half);
    if (this.vy <= 0) return;
    const hit = this.catchers.find((c) => !c.used && prevY <= c.topY && this.py >= c.topY && this.px + half > c.left && this.px - half < c.right);
    if (hit) this.catch(hit);
  }

  private catch(c: LoopCatcher): void {
    const p = PROFILES[c.profile];
    const impact = this.vy;
    c.used = true;
    this.py = c.topY;
    this.vy = -Math.min(impact * p.restitution, T.MAX_BOUNCE_SPEED);
    this.vx += -c.side * p.sideKick;
    this.hitstopMs = 70;
    this.glow.release(c.floor, c.side, this.time.now / 1000);
    this.tweens.killTweensOf(this.squash);
    this.squash.v = 0.8;
    this.tweens.add({ targets: this.squash, v: 0, duration: T.SQUASH_MS, ease: 'Back.Out' });
    this.tweens.chain({
      targets: c.view.root,
      tweens: [
        { y: c.topY + T.CATCHER_DIP * 0.7, duration: T.CATCHER_DIP_MS, ease: 'Quad.Out' },
        { y: c.topY, duration: T.CATCHER_DIP_MS * 2, ease: 'Back.Out' },
        { scaleX: 0, duration: T.CATCHER_RETRACT_MS, ease: 'Quad.In', delay: T.CATCHER_RETRACT_DELAY_MS },
      ],
    });
  }

  update(_time: number, deltaMs: number): void {
    const ms = Math.min(deltaMs, 100);
    const dt = ms / 1000;
    if (!this.falling) {
      this.waitMs -= ms;
      if (this.waitMs <= 0) this.startLoop();
    } else if (this.hitstopMs > 0) {
      this.hitstopMs -= ms;
    } else {
      // A fixed step keeps the loop identical at any frame rate.
      const step = 1 / 120;
      for (let t = 0; t < dt - 1e-6; t += step) this.stepFigure(Math.min(step, dt - t));
      if (this.py > this.cameras.main.worldView.bottom + 120) {
        this.falling = false;
        this.figure.root.setVisible(false);
        this.waitMs = LOOP_WAIT_MS;
      }
    }

    const speed01 = Phaser.Math.Clamp(Math.abs(this.vy) / T.TERMINAL_VELOCITY, 0, 1);
    const sy = Math.max(0.2, (1 + speed01 * speed01 * T.STRETCH_MAX) * (1 - this.squash.v * T.SQUASH_AMOUNT));
    this.figure.root.setPosition(this.px, this.py).setScale(1 / sy, sy);
    this.figure.setLook(this.vx, this.vy);
    this.figure.setPose(this.squash.v > 0.25 ? 'squash' : 'fall');

    const wallDt = deltaMs / 1000;
    const boiled = this.boil.tick(wallDt);
    const frame = this.boil.frame;
    const view = this.cameras.main.worldView;
    this.tower.update(view, frame, boiled);
    if (boiled) {
      this.figure.redraw(frame);
      for (const c of this.catchers) if (c.view.root.scaleX > 0) c.view.redraw(frame);
      this.drawTitle();
    }
    this.glow.draw(view, frame, this.time.now / 1000, 0);
    this.levels.update(wallDt, frame);
    this.menu.update(wallDt, frame);
    this.audioCard.update(boiled, frame);
    this.comfortButtons.update(wallDt, frame, boiled);
    this.fullscreen.update(wallDt, frame, boiled);
    this.gate.update(wallDt, frame);
    this.riso = syncRisoPass(this, this.riso, frame);
  }
}
