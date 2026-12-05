import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T, PROFILES, type ProfileName } from '../tuning';
import { CATCHERS, type CatcherDef } from '../catchers';
import { debugState } from '../debug/debugState';
import { CatchMode, CATCH_MODE_LABELS, currentMode, type CatchModeId } from '../catchModes';
import { Ribbons } from '../fx/Ribbons';
import { EnergyTrail } from '../fx/EnergyTrail';
import { PALETTE, css } from '../palette';
import { preloadArt } from '../look/art';
import { RisoPipeline, RISO_PIPELINE_KEY } from '../look/RisoPipeline';
import { BoilClock, inkShape, rectPts, seedFor } from '../look/sketch';
import { TowerView } from '../look/TowerView';
import { Crack } from '../look/Crack';
import { ladderX, towerGeometry } from '../layout';
import { CatcherView, HelperRow, PlayerView, StarRow, drawResult, resultColor, strangerColor, strokeHitbox, type HelperStatus } from '../look/views';
import { KeyHint } from '../look/KeyHint';
import { WindowGlow } from '../look/WindowGlow';
import { recordRun, type PendingRun } from '../playtest/log';
import { CAPTIONS, LEVEL_COUNT, getLevel, type Level, type LevelId } from '../levels';
import { clearFails, levelUnlocked, recordFail, recordStars, starsFor } from '../progress';
import { finishFullRun, finishTutorial, hintsOn, session } from '../onboarding';
import { Caption } from '../look/Caption';
import { Menu, type MenuItem } from '../look/Menu';
import { MuteBadge } from '../look/AudioControls';
import { PauseCard } from '../look/PauseCard';
import { wipeBusy } from '../look/Wipe';
import { flashesOn, shakeScale } from '../comfort';
import * as audio from '../audio/audio';
import type { SfxName } from '../audio/sounds';
import { goHome, skipTutorial, startClimb, typingInDom } from './nav';

const CATCH_SOUND: Record<ProfileName, SfxName> = { soft: 'catchSoft', springy: 'catchSpringy', sideways: 'catchSideways' };
const LAND_SOUND: Record<LandingResult, SfxName> = { soft: 'landSoft', rough: 'landRough', fail: 'landFail' };

export type State = 'ready' | 'collapsing' | 'falling' | 'landed';

/**
 * How a fall starts (the scene's start data). A climb that reached the roof hands over the
 * catchers made from the strangers it helped and the collapse starts at once. Without data
 * (or origin 'test', the dev C key) it's the six test catchers and Space starts the collapse.
 */
export interface FallStart {
  origin?: 'climb' | 'test';
  /** Which tower (default: the dev test tower). The tutorial holds on the roof, falls slowly and can't be failed. */
  level?: LevelId;
  catchers?: CatcherDef[];
  /** Index into the level's strangers of each catcher (same order as catchers), for the helper row on the result screen. */
  strangers?: number[];
  /** Player's x on the roof (default: middle of the shaft). */
  startX?: number;
  /** Camera centre y to start from, so the cut from the climb is seamless. */
  camY?: number;
  /** How far up the deadline crack got (0-1). It races to the roof during the collapse. */
  crackProgress?: number;
  /** A hand-played climb: saved to the playtest log with this fall's landing, then cleared so replays don't log again. */
  run?: PendingRun;
}
export type LandingResult = 'soft' | 'rough' | 'fail';

/** What happened this run; read by the debug overlay and the dev autopilot. */
export interface RunLog {
  mode: CatchModeId;
  catches: { floor: number; profile: ProfileName; inSpeed: number; outSpeed: number; energy: number; terminal: number }[];
  landing?: { speed: number; energy: number; metric: number; result: LandingResult };
}

/** The value a landing is judged on, and the thresholds for the active mode. */
interface LandingMetric {
  value: number;
  soft: number;
  rough: number;
  unit: string;
}

interface Catcher {
  def: CatcherDef;
  /** Its root container is exactly the hitbox at scale 1; tweens move and scale it. */
  view: CatcherView;
  /** -1 = sticks out of the left wall, +1 = right wall. */
  side: -1 | 1;
  left: number;
  right: number;
  topY: number;
  used: boolean;
  /** True once it actually caught the player (skipCatcher also sets `used`, this stays false). */
  caught: boolean;
  /** Index into the level's strangers of the stranger this catcher is, when the fall came from a climb. */
  stranger?: number;
}

interface Debris {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  vx: number;
  vy: number;
  spin: number;
}

interface SpeedLine {
  x: number;
  y: number;
  len: number;
}


const clamp = Phaser.Math.Clamp;

export class FallScene extends Phaser.Scene {
  private state: State = 'ready';
  private mode: CatchModeId = CatchMode.Memoryless;
  private catchCount = 0;
  /** Mode B: builds per floor dropped, drained by catches. Tracked in every mode for the overlay. */
  private fallEnergy = 0;
  private ribbons?: Ribbons;
  private trail?: EnergyTrail;
  runLog: RunLog = { mode: CatchMode.Memoryless, catches: [] };
  /** Dev autopilot: when set, replaces keyboard steering (-1, 0, 1). */
  steerOverride: number | null = null;
  /** Set once the autopilot has steered this fall; such runs are kept out of the playtest log. */
  private autopiloted = false;

  // Layout (computed from tuning on create; layout changes need a restart).
  private shaftLeft = 0;
  private shaftRight = 0;
  private roofY = 0;
  private groundY = 0;

  // Player simulation. (px, py) is the centre of the player's feet.
  private px = 0;
  private py = 0;
  private vx = 0;
  private vy = 0;
  private accumulator = 0;
  private hitstopMs = 0;
  private player!: PlayerView;
  private squash = { v: 0 };
  private flatten = 1; // stays below 1 after a rough or failed landing

  // Camera
  private camY = 0;
  private look = 0;

  private catchers: Catcher[] = [];
  private debris: Debris[] = [];
  private debrisGfx!: Phaser.GameObjects.Graphics;
  private nextDebrisId = 0;
  private tower!: TowerView;
  private collapseElapsed = 0;

  // Look: line boil, riso post-processing, the landing result shape.
  private boil = new BoilClock();
  private riso?: RisoPipeline;
  private resultGfx?: Phaser.GameObjects.Graphics;
  private hitboxGfx!: Phaser.GameObjects.Graphics;
  private resultKind?: LandingResult;
  private debrisCarry = 0;

  private speedLines: SpeedLine[] = [];
  private speedGfx!: Phaser.GameObjects.Graphics;

  private keys!: {
    left: Phaser.Input.Keyboard.Key[];
    right: Phaser.Input.Keyboard.Key[];
  };

  private overlayText?: Phaser.GameObjects.Text;
  private overlayGfx?: Phaser.GameObjects.Graphics;

  private start: FallStart = {};
  private level: Level = getLevel(undefined);
  /** Stars this landing earned (levels from a climb only). */
  private starRow?: StarRow;
  private tutorial = false;
  private caption?: Caption;
  private menu?: Menu;
  /** Tutorial: ms left on the roof before the collapse starts. */
  private roofHoldMs = 0;
  private crack?: Crack;
  private crackProgress = 0;

  // Onboarding (no words).
  private glow!: WindowGlow;
  private hint?: KeyHint;
  /** Wall ms since the roof gave way (drives the fall hint and the slow motion). */
  private fallWallMs = 0;
  /** This fall plays its first moments slowly and pulls the camera back to show every helper's window. */
  private slowFall = false;
  private helperRow?: HelperRow;
  /** Tutorial: the Skip button in the top-left corner (Tab), until the landing. */
  private skipMenu?: Menu;
  private muteBadge!: MuteBadge;
  /** The pause card (Escape, or the tab or iframe losing focus). While it's up the fall stands still. */
  private pause?: PauseCard;

  constructor() {
    super('Fall');
  }

  /** Scene.restart() without data reuses the last start data, so M and the panel replay the same fall. */
  init(data: FallStart | undefined): void {
    this.start = data ?? {};
    this.level = getLevel(this.start.level);
    this.tutorial = this.level.id === 'tutorial' && this.start.origin === 'climb';
  }

  preload(): void {
    preloadArt(this);
  }

  create(): void {
    this.resetFields();
    this.computeLayout();
    const geom = towerGeometry(this.level.floors, this.level.ladders);
    this.tower = new TowerView(this, {
      shaftLeft: this.shaftLeft,
      shaftRight: this.shaftRight,
      roofY: this.roofY,
      groundY: this.groundY,
      floors: this.level.floors,
      sillY: (f) => this.sillY(f),
      ladderX: (f) => ladderX(geom, f),
    });
    if (this.start.crackProgress !== undefined) {
      this.crack = new Crack(this, geom);
      this.crackProgress = this.start.crackProgress;
    }
    this.debrisGfx = this.add.graphics().setDepth(5);
    this.createCatchers();
    this.createPlayer();
    if (this.mode === CatchMode.Held) this.ribbons = new Ribbons(this);
    if (this.mode === CatchMode.Momentum) this.trail = new EnergyTrail(this);
    this.createSpeedLines();
    this.setupCamera();
    this.setupInput();
    this.hitboxGfx = this.add.graphics().setDepth(39);
    this.createOnboarding();
    this.muteBadge = new MuteBadge(this);
    audio.enterSection('fall');
    if (import.meta.env.DEV) this.createOverlay();
    // A tutorial fall holds on the roof with its caption first.
    if (this.start.origin === 'climb' && !this.tutorial) this.startCollapse();
  }

  // ---------------------------------------------------------------- setup

  /** Scene.restart reuses this instance, so every field is reset here. */
  private resetFields(): void {
    this.state = 'ready';
    this.mode = currentMode(T.CATCH_MODE);
    this.catchCount = 0;
    this.fallEnergy = 0;
    this.ribbons = undefined;
    this.trail = undefined;
    this.runLog = { mode: this.mode, catches: [] };
    this.steerOverride = null;
    this.autopiloted = false;
    this.vx = 0;
    this.vy = 0;
    this.accumulator = 0;
    this.hitstopMs = 0;
    this.squash = { v: 0 };
    this.flatten = 1;
    this.look = 0;
    this.catchers = [];
    this.debris = [];
    this.collapseElapsed = 0;
    this.debrisCarry = 0;
    this.speedLines = [];
    this.nextDebrisId = 0;
    this.boil = new BoilClock();
    this.riso = undefined;
    this.resultGfx = undefined;
    this.resultKind = undefined;
    this.overlayText = undefined;
    this.overlayGfx = undefined;
    this.crack = undefined;
    this.crackProgress = 0;
    this.hint = undefined;
    this.fallWallMs = 0;
    this.slowFall = false;
    this.helperRow = undefined;
    this.caption = undefined;
    this.menu = undefined;
    this.skipMenu = undefined;
    this.starRow = undefined;
    this.pause = undefined;
    this.roofHoldMs = this.tutorial ? T.TUTORIAL_ROOF_HOLD_MS : 0;
  }

  private computeLayout(): void {
    const towerWidth = Math.min(T.TOWER_WIDTH, GAME_SIZE.width);
    this.shaftLeft = (GAME_SIZE.width - towerWidth) / 2;
    this.shaftRight = this.shaftLeft + towerWidth;
    this.roofY = T.SKY_ABOVE_ROOF;
    this.groundY = this.roofY + this.level.floors * T.FLOOR_HEIGHT;
  }

  private sillY(floor: number): number {
    return this.groundY - (floor - 1 + T.WINDOW_SILL_HEIGHT) * T.FLOOR_HEIGHT;
  }

  private createCatchers(): void {
    const width = this.shaftRight - this.shaftLeft;
    const minReach = T.PLAYER_WIDTH; // never thinner than the player
    const defs = this.start.catchers ?? CATCHERS;
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i]!;
      if (def.floor < 1 || def.floor > this.level.floors) continue;
      const side: -1 | 1 = def.x < 0.5 ? -1 : 1;
      const tipX = this.shaftLeft + clamp(def.x, 0, 1) * width;
      let left: number;
      let right: number;
      if (side === -1) {
        left = this.shaftLeft;
        right = Math.max(tipX, left + minReach);
      } else {
        right = this.shaftRight;
        left = Math.min(tipX, right - minReach);
      }
      const topY = this.sillY(def.floor);
      const view = new CatcherView(this, def.profile, side, right - left, T.CATCHER_THICKNESS);
      view.root.setPosition(side === -1 ? left : right, topY); // anchored at the wall, so scaleX 0 retracts into it
      view.redraw(this.boil.frame);
      this.catchers.push({ def, view, side, left, right, topY, used: false, caught: false, stranger: this.start.strangers?.[i] });
    }
  }

  /** Helpers' windows keep glowing from the climb; a first-run fall shows the left/right keys. */
  private createOnboarding(): void {
    this.glow = new WindowGlow(this, this.tower);
    for (const c of this.catchers) this.glow.add(c.def.floor, c.side, strangerColor(c.def.profile));
    if (this.start.origin !== 'climb') return;
    if (this.tutorial || hintsOn()) this.hint = new KeyHint(this, [['left', 'right'], ['A', 'D']], 'alternate');
    if (this.tutorial) {
      this.caption = new Caption(this);
      this.input.keyboard?.addCapture(Phaser.Input.Keyboard.KeyCodes.TAB);
      this.skipMenu = new Menu(
        this,
        [{ label: 'Skip', shortcut: { code: 'Tab', cap: 'TAB' }, onPick: () => skipTutorial(this) }],
        { x: 12, y: 34, alignLeft: true, layout: 'row', cell: 3, small: true, navKeys: false },
      );
    }
  }

  /** 1 at normal speed; below 1 during the slow first fall of a session. */
  private timeScale(): number {
    // The tutorial falls slowly all the way down.
    if (this.tutorial && this.state === 'falling') return T.TUTORIAL_FALL_SCALE;
    if (!this.slowFall) return 1;
    const k = this.fallWallMs / Math.max(1, T.SLOWMO_MS);
    if (k >= 1) return 1;
    // Hold the slow speed, then ease back to normal over the last third.
    const ramp = Phaser.Math.Clamp((k - 0.67) / 0.33, 0, 1);
    return T.SLOWMO_SCALE + (1 - T.SLOWMO_SCALE) * Phaser.Math.Easing.Sine.InOut(ramp);
  }

  /** 0-1: how far the camera is pulled back (and how hard the windows pulse) during the slow first fall. */
  private slowPull(): number {
    if (!this.slowFall) return 0;
    const k = this.fallWallMs / Math.max(1, T.SLOWMO_MS);
    if (k >= 1) return 0;
    const ease = Phaser.Math.Easing.Sine.InOut;
    return k < 0.35 ? ease(k / 0.35) : k < 0.65 ? 1 : ease(1 - (k - 0.65) / 0.35);
  }

  private createPlayer(): void {
    this.px = this.start.startX ?? (this.shaftLeft + this.shaftRight) / 2;
    this.py = this.roofY;
    this.player = new PlayerView(this, T.PLAYER_WIDTH, T.PLAYER_HEIGHT);
    this.player.root.setPosition(this.px, this.py).setDepth(10);
    this.player.redraw(this.boil.frame);
  }

  private createSpeedLines(): void {
    this.speedGfx = this.add.graphics().setScrollFactor(0).setDepth(20);
    for (let i = 0; i < T.SPEEDLINE_COUNT; i++) {
      this.speedLines.push(this.newSpeedLine(Math.random() * GAME_SIZE.height));
    }
  }

  private newSpeedLine(y: number): SpeedLine {
    return {
      x: Phaser.Math.Between(Math.round(this.shaftLeft + 8), Math.round(this.shaftRight - 8)),
      y,
      len: Phaser.Math.Between(60, 160),
    };
  }

  private setupCamera(): void {
    const cam = this.cameras.main;
    cam.setBackgroundColor(PALETTE.paper);
    // Riso post-processing needs WebGL; under Canvas the game keeps the palette and skips the effects.
    if (this.renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer) {
      this.renderer.pipelines.addPostPipeline(RISO_PIPELINE_KEY, RisoPipeline);
    }
    cam.setBounds(0, 0, GAME_SIZE.width, this.groundY + 160);
    // Opening shot: player low on screen, sky above, top floors below.
    this.camY = this.start.camY ?? this.roofY + GAME_SIZE.height * 0.18;
    cam.centerOn(GAME_SIZE.width / 2, this.camY);
  }

  private setupInput(): void {
    const kb = this.input.keyboard;
    if (!kb) throw new Error('Keyboard input unavailable');
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = {
      left: [kb.addKey(K.LEFT), kb.addKey(K.A)],
      right: [kb.addKey(K.RIGHT), kb.addKey(K.D)],
    };
    kb.addCapture([K.SPACE, K.UP, K.DOWN]);
    kb.on('keydown-SPACE', () => {
      if (!typingInDom() && this.state === 'ready' && !this.pause) this.startCollapse();
    });
    // Holding R retries once (Phaser passes on the browser's key repeats for keys it doesn't track).
    kb.on('keydown-R', (e: KeyboardEvent) => {
      if (!typingInDom() && !e.repeat && !this.leaving()) this.retry();
    });
    // Escape pauses. While the pause card is up its own menu answers Escape (Resume); after the
    // landing the result menu does (Home).
    kb.on('keydown-ESC', () => {
      if (!typingInDom() && !this.pause) this.openPause();
    });
    // Clicking away from the itch.io iframe, or switching tabs, pauses too.
    const onBlur = () => this.openPause();
    this.game.events.on(Phaser.Core.Events.BLUR, onBlur);
    this.game.events.on(Phaser.Core.Events.HIDDEN, onBlur);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(Phaser.Core.Events.BLUR, onBlur);
      this.game.events.off(Phaser.Core.Events.HIDDEN, onBlur);
    });
  }

  // ---------------------------------------------------------------- pause

  /** A page wipe is running or the Skip button is showing its press: the pause card and R wait. */
  private leaving(): boolean {
    return wipeBusy(this) || this.skipMenu?.picking === true;
  }

  /** Pause, unless the fall is over (the result screen has its own menu). */
  private openPause(): void {
    if (this.pause || this.state === 'landed' || this.steerOverride !== null || this.leaving()) return;
    this.pause = new PauseCard(this, {
      resume: () => this.closePause(),
      restart: () => this.retry(),
      home: () => goHome(this),
    });
    this.tweens.pauseAll();
    this.skipMenu?.setEnabled(false);
    audio.setWind(0);
  }

  private closePause(): void {
    if (!this.pause) return;
    this.pause.destroy();
    this.pause = undefined;
    this.tweens.resumeAll();
    this.skipMenu?.setEnabled(true);
  }

  /** A real run starts again from the bottom of its climb; a test fall replays itself. */
  private retry(): void {
    if (this.start.origin === 'climb' && this.level.id !== 0) startClimb(this, this.level.id);
    else this.scene.restart();
  }

  // ---------------------------------------------------------------- loop

  update(_time: number, deltaMs: number): void {
    if (this.pause) {
      // Everything stands still under the card (physics, hitstop, slow motion); only the card and the print keep going.
      this.boil.tick(deltaMs / 1000);
      // The slow first fall zooms the camera out, which would shrink the card too: it counters the zoom.
      this.pause.update(deltaMs / 1000, this.boil.frame, this.cameras.main.zoom);
      this.syncRiso(this.cameras.main, this.boil.frame);
      return;
    }
    if (this.steerOverride !== null) this.autopiloted = true;
    if (this.state === 'falling' || this.state === 'landed') this.fallWallMs += Math.min(deltaMs, 100);
    // The slow first fall scales game time only; the fixed physics step is unchanged.
    const dt = (Math.min(deltaMs, 100) / 1000) * this.timeScale();
    if (this.roofHoldMs > 0 && this.state === 'ready') {
      this.roofHoldMs -= Math.min(deltaMs, 100);
      if (this.roofHoldMs <= 0) this.startCollapse();
    }

    if (this.hitstopMs > 0) {
      this.hitstopMs -= deltaMs;
    } else {
      if (this.state === 'collapsing') this.updateCollapse(dt);
      if (this.state === 'falling') this.runFixedSteps(dt);
      this.updateDebris(dt);
    }

    this.updatePlayerVisual();
    this.updateModeVisuals(dt);
    this.updateCamera(dt);
    this.updateSpeedLines(dt);
    this.updateLook(deltaMs / 1000);
    // Wind: louder and brighter the faster you fall.
    audio.setWind(this.state === 'falling' ? Math.abs(this.vy) / T.TERMINAL_VELOCITY : 0);
    this.updateOverlay();
  }

  private runFixedSteps(dt: number): void {
    const step = 1 / Math.max(30, T.FIXED_STEP_HZ);
    this.accumulator += dt;
    while (this.accumulator >= step && this.state === 'falling') {
      this.accumulator -= step;
      this.stepPlayer(step);
      if (this.hitstopMs > 0) {
        this.accumulator = 0; // a catch froze time: drop leftover time so the freeze is clean
        break;
      }
    }
  }

  private stepPlayer(dt: number): void {
    // Horizontal: accelerate toward input, never past top speed by steering; drag otherwise.
    const dir = this.inputDir();
    const overSpeed = Math.abs(this.vx) > T.AIR_MAX_SPEED;
    if (dir !== 0 && !(overSpeed && Math.sign(this.vx) === dir)) {
      this.vx += dir * T.AIR_ACCEL * dt;
      if (!overSpeed) this.vx = clamp(this.vx, -T.AIR_MAX_SPEED, T.AIR_MAX_SPEED);
    } else {
      const floorSpeed = overSpeed && dir !== 0 ? T.AIR_MAX_SPEED : 0;
      const mag = Math.max(floorSpeed, Math.abs(this.vx) - T.AIR_DRAG * dt);
      this.vx = Math.sign(this.vx) * mag;
    }

    // Vertical: gravity (always through the weight hook) up to terminal velocity.
    this.vy = Math.min(this.vy + T.GRAVITY * T.PLAYER_GRAVITY_SCALE * dt, this.terminalVelocity());

    const prevY = this.py;
    this.px += this.vx * dt;
    this.py += this.vy * dt;

    // Shaft walls.
    const half = T.PLAYER_WIDTH / 2;
    if (this.px < this.shaftLeft + half) {
      this.px = this.shaftLeft + half;
      if (this.vx < 0) this.vx = 0;
    } else if (this.px > this.shaftRight - half) {
      this.px = this.shaftRight - half;
      if (this.vx > 0) this.vx = 0;
    }

    // Catchers: one-way from above, swept so fast falls can't tunnel through.
    let caught: Catcher | undefined;
    if (this.vy > 0) {
      caught = this.catchers.find(
        (c) =>
          !c.used &&
          prevY <= c.topY &&
          this.py >= c.topY &&
          this.px + half > c.left &&
          this.px - half < c.right,
      );
    }
    if (caught) this.py = caught.topY;
    else if (this.py >= this.groundY) this.py = this.groundY;

    // Fall energy counts every pixel of downward travel, including re-drops after a bounce. A level
    // sets its own energy per floor, so a drop from any level's roof is worth that level's fallEnergy.
    if (this.py > prevY) this.fallEnergy += ((this.py - prevY) / T.FLOOR_HEIGHT) * this.level.energyPerFloor;

    if (caught) this.catchOn(caught);
    else if (this.py >= this.groundY) this.land();
  }

  /** Mode A lowers terminal velocity with each catch; other modes use the base value. */
  terminalVelocity(): number {
    if (this.mode !== CatchMode.Held) return T.TERMINAL_VELOCITY;
    const frac = Math.max(T.HELD_TV_MIN_FRACTION, 1 - this.catchCount * T.HELD_TV_DROP_PER_CATCH);
    return T.TERMINAL_VELOCITY * frac;
  }

  private landingMetric(): LandingMetric {
    switch (this.mode) {
      case CatchMode.Held:
        return { value: this.vy, soft: T.HELD_SOFT_LANDING_MAX, rough: T.HELD_ROUGH_LANDING_MAX, unit: 'px/s' };
      case CatchMode.Momentum:
        return { value: this.fallEnergy, soft: T.MOMENTUM_SOFT_LANDING_MAX, rough: T.MOMENTUM_ROUGH_LANDING_MAX, unit: 'energy' };
      default:
        return { value: this.vy, soft: T.SOFT_LANDING_MAX, rough: T.ROUGH_LANDING_MAX, unit: 'px/s' };
    }
  }

  // ---------------------------------------------------------------- dev autopilot hooks

  /** Player feet x, and the catchers still able to catch (for steering). */
  autopilotView(): { state: State; px: number; py: number; vy: number; targets: { floor: number; centerX: number; halfWidth: number; topY: number }[] } {
    return {
      state: this.state,
      px: this.px,
      py: this.py,
      vy: this.vy,
      targets: this.catchers
        .filter((c) => !c.used)
        .map((c) => ({ floor: c.def.floor, centerX: (c.left + c.right) / 2, halfWidth: (c.right - c.left) / 2, topY: c.topY })),
    };
  }

  /** Remove a catcher from this run (it stays visible but faded, and never catches). */
  skipCatcher(floor: number): void {
    for (const c of this.catchers) {
      if (c.def.floor !== floor) continue;
      c.used = true;
      c.view.root.setAlpha(0.25);
    }
  }

  /** Swap a catcher's profile for this run only (the CATCHERS data is untouched). */
  overrideProfile(floor: number, profile: ProfileName): void {
    for (const c of this.catchers) {
      if (c.def.floor !== floor) continue;
      c.def = { ...c.def, profile };
      c.view.setProfile(profile, this.boil.frame);
    }
  }

  private inputDir(): number {
    if (this.steerOverride !== null) return Math.sign(this.steerOverride);
    if (typingInDom()) return 0;
    const l = this.keys.left.some((k) => k.isDown) ? 1 : 0;
    const r = this.keys.right.some((k) => k.isDown) ? 1 : 0;
    return r - l;
  }

  // ---------------------------------------------------------------- collapse

  startCollapse(): void {
    if (this.state !== 'ready') return;
    this.state = 'collapsing';
    this.collapseElapsed = 0;
    audio.sfx('collapse');
    if (shakeScale() > 0) this.cameras.main.shake(T.COLLAPSE_DURATION_MS, T.COLLAPSE_SHAKE * shakeScale(), true);
  }

  private updateCollapse(dt: number): void {
    this.collapseElapsed += dt * 1000;
    this.debrisCarry += T.DEBRIS_PER_SECOND * dt;
    while (this.debrisCarry >= 1) {
      this.debrisCarry -= 1;
      this.spawnCollapseDebris();
    }
    // The roof trembles more as the collapse builds.
    const k = this.collapseElapsed / T.COLLAPSE_DURATION_MS;
    // The deadline crack races the rest of the way up the walls as the roof gives way.
    const p0 = this.start.crackProgress ?? 0;
    this.crackProgress = p0 + (1 - p0) * Math.min(1, k * k);
    this.tower.roof.y = this.roofY + Math.sin(this.collapseElapsed * 0.08) * 2 * k;
    if (this.collapseElapsed >= T.COLLAPSE_DURATION_MS) this.breakRoof();
  }

  private spawnCollapseDebris(): void {
    const size = Phaser.Math.Between(T.DEBRIS_MIN_SIZE, T.DEBRIS_MAX_SIZE);
    const fromWall = Math.random() < 0.5;
    const cam = this.cameras.main;
    // Chunks crumble off the wall tops and drop in from just above the view.
    const x = fromWall
      ? Math.random() < 0.5
        ? Phaser.Math.FloatBetween(0, this.shaftLeft)
        : Phaser.Math.FloatBetween(this.shaftRight, GAME_SIZE.width)
      : Phaser.Math.FloatBetween(0, GAME_SIZE.width);
    const y = fromWall ? this.roofY - 20 : cam.worldView.top - size;
    this.addDebris(x, y, size, size * Phaser.Math.FloatBetween(0.5, 1.2), Phaser.Math.FloatBetween(-120, 120), Phaser.Math.FloatBetween(-180, 60));
  }

  private breakRoof(): void {
    const pieces = 4;
    const w = (this.shaftRight - this.shaftLeft) / pieces;
    for (let i = 0; i < pieces; i++) {
      const x = this.shaftLeft + w * (i + 0.5);
      const outward = (i - (pieces - 1) / 2) * 60;
      this.addDebris(x, this.roofY + 11, w - 4, 22, outward, Phaser.Math.FloatBetween(-40, 40));
    }
    this.tower.breakRoof();
    audio.sfx('roofBreak');
    this.state = 'falling';
    this.vy = T.START_DROP_SPEED;
    this.accumulator = 0;
    this.fallWallMs = 0;
    // The first fall of a session (played by hand, after a climb) starts slowly so the helpers' windows can be seen.
    if (this.start.origin === 'climb' && !this.tutorial && !this.autopiloted && !session.slowFallPlayed) {
      session.slowFallPlayed = true;
      this.slowFall = true;
    }
  }

  private addDebris(x: number, y: number, w: number, h: number, vx: number, vy: number): void {
    this.debris.push({ id: this.nextDebrisId++, x, y, w, h, rotation: Math.random() * Math.PI, vx, vy, spin: Phaser.Math.FloatBetween(-6, 6) });
  }

  private updateDebris(dt: number): void {
    // Debris uses world gravity; PLAYER_GRAVITY_SCALE only affects the player.
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]!;
      d.vy = Math.min(d.vy + T.GRAVITY * dt, T.TERMINAL_VELOCITY * 1.3);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.rotation += d.spin * dt;
      if (d.y > this.groundY + 40) this.debris.splice(i, 1);
    }
  }

  // ---------------------------------------------------------------- catching & landing

  private catchOn(c: Catcher): void {
    const profile = PROFILES[c.def.profile];
    const impact = this.vy;
    const firstCatch = this.catchCount === 0;

    c.used = true;
    c.caught = true;
    this.glow.release(c.def.floor, c.side, this.time.now / 1000);
    this.py = c.topY;
    this.vy = -Math.min(impact * profile.restitution, T.MAX_BOUNCE_SPEED);
    this.vx += -c.side * profile.sideKick; // push away from the catcher's wall

    this.catchCount++;
    this.fallEnergy = Math.max(0, this.fallEnergy - T.MOMENTUM_CATCH_DRAIN);
    this.ribbons?.tie(this.vx, this.vy);
    this.runLog.catches.push({
      floor: c.def.floor,
      profile: c.def.profile,
      inSpeed: Math.round(impact),
      outSpeed: Math.round(-this.vy),
      energy: +this.fallEnergy.toFixed(2),
      terminal: Math.round(this.terminalVelocity()),
    });

    const speed01 = clamp(impact / T.TERMINAL_VELOCITY, 0, 1);
    audio.sfx('thump', { volume: 0.35 + 0.65 * speed01 });
    audio.sfx(CATCH_SOUND[c.def.profile]);
    audio.fallCatchNote();
    this.hitstopMs = Math.min(T.HITSTOP_BASE_MS + impact * T.HITSTOP_PER_SPEED_MS, T.HITSTOP_MAX_MS);
    // The first catch of a session (played by hand, after a climb) holds much longer, so it lands.
    let extraHoldMs = 0;
    // The tutorial's first catch always holds long, and doesn't use up the main game's.
    const tutorialHold = this.tutorial && firstCatch;
    const sessionHold = this.start.origin === 'climb' && !this.tutorial && !this.autopiloted && !session.firstCatchPlayed;
    if (tutorialHold || sessionHold) {
      if (sessionHold) session.firstCatchPlayed = true;
      extraHoldMs = Math.max(0, T.FIRST_CATCH_FREEZE_MS - this.hitstopMs);
      this.hitstopMs += extraHoldMs;
    }
    this.shake(T.CATCH_SHAKE_MS, impact * T.CATCH_SHAKE_PER_SPEED);
    this.squashPlayer(T.CATCHER_SQUASH_MIN + (1 - T.CATCHER_SQUASH_MIN) * speed01);

    // Catcher dips under the impact, springs back, then pulls back into its window.
    const baseY = c.topY;
    this.tweens.chain({
      targets: c.view.root,
      tweens: [
        { y: baseY + T.CATCHER_DIP * (0.5 + 0.5 * speed01), duration: T.CATCHER_DIP_MS, ease: 'Quad.Out' },
        { y: baseY, duration: T.CATCHER_DIP_MS * 2, ease: 'Back.Out' },
        { scaleX: 0, duration: T.CATCHER_RETRACT_MS, ease: 'Quad.In', delay: T.CATCHER_RETRACT_DELAY_MS + extraHoldMs },
      ],
    });
  }

  private land(): void {
    const impact = this.vy;
    const metric = this.landingMetric();
    this.py = this.groundY;
    this.vx = 0;
    this.vy = 0;
    this.state = 'landed';

    let result: LandingResult =
      metric.value < metric.soft ? 'soft' : metric.value < metric.rough ? 'rough' : 'fail';
    // The tutorial can't be failed: the worst it shows is a rough landing.
    if (this.tutorial && result === 'fail') result = 'rough';
    this.runLog.landing = {
      speed: Math.round(impact),
      energy: +this.fallEnergy.toFixed(2),
      metric: +metric.value.toFixed(2),
      result,
    };
    this.logPlaytest(result, metric.value);
    const stars = this.saveStars(result);
    // One full run finished by hand: the keycap hints stay off from now on.
    if (this.start.origin === 'climb' && !this.tutorial && !this.autopiloted) finishFullRun();
    // The tutorial is done: Play goes straight to the main game from now on.
    if (this.tutorial) finishTutorial();

    audio.sfx(LAND_SOUND[result]);
    if (result === 'fail') audio.sfx('landFailBoom', { delay: 0.05 });
    audio.fallLandMusic(result);
    // Landed: the tutorial's ending has its own Play button.
    this.skipMenu?.destroy();
    this.skipMenu = undefined;
    this.shake(T.LAND_SHAKE_MS, impact * T.CATCH_SHAKE_PER_SPEED * T.LAND_SHAKE_MULT);
    this.squashPlayer(1);
    this.flatten = result === 'soft' ? 1 : result === 'rough' ? 0.8 : 0.45;
    this.showResult(result, stars);
  }

  /** A level landed from a hand-played climb: keep the best stars (which may open the next level). */
  private saveStars(result: LandingResult): number | null {
    if (this.start.origin !== 'climb' || this.level.number < 1) return null;
    const helpers = this.catchers.filter((c) => c.stranger !== undefined);
    const stars = starsFor(result, helpers.every((c) => c.caught));
    if (!this.autopiloted) recordStars(this.level.number, stars);
    return stars;
  }

  /** Save a hand-played climb plus this fall to the playtest log, once. */
  private logPlaytest(result: LandingResult, metric: number): void {
    const run = this.start.run;
    if (this.start.origin !== 'climb' || !run || this.autopiloted || this.tutorial) return;
    this.start.run = undefined; // M and the panel's restart replay this fall; only the first landing counts
    // Quiet assist: a failed landing adds to the level's streak of failed runs, a landing clears it.
    if (result === 'fail') recordFail(run.level);
    else clearFails(run.level);
    recordRun({
      level: run.level,
      mode: this.mode,
      helped: run.helped,
      timeUsed: run.timeUsed,
      limit: run.limit,
      outcome: result,
      landing: +metric.toFixed(2),
      caught: this.runLog.catches.length,
    });
  }

  private showResult(result: LandingResult, stars: number | null): void {
    const color = resultColor(result);
    const { width: W, height: H } = GAME_SIZE;

    // Full-screen flash; the riso pass dithers its fade into a halftone dissolve.
    if (flashesOn()) {
      const flash = this.add.rectangle(0, 0, W, H, color, 1).setOrigin(0).setScrollFactor(0).setDepth(30);
      flash.alpha = T.RESULT_FLASH_ALPHA;
      this.tweens.add({ targets: flash, alpha: 0, duration: T.RESULT_FLASH_MS, ease: 'Quad.Out', onComplete: () => flash.destroy() });
    }

    // Soft = teal circle, rough = mustard triangle, fail = coral cross. Keeps boiling while it sits there.
    const g = this.add.graphics().setScrollFactor(0).setDepth(31).setPosition(W / 2, H * 0.36);
    this.resultGfx = g;
    this.resultKind = result;
    drawResult(g, result, 70, this.boil.frame);
    g.setScale(0);
    this.tweens.add({ targets: g, scale: 1, duration: 260, ease: 'Back.Out' });
    if (this.start.origin === 'climb') this.showHelperRow();
    // A level: the stars this landing earned, above the shape.
    if (stars !== null) this.starRow = new StarRow(this, stars, W / 2, H * 0.36 - 118, 200);
    this.showMenu();
  }

  /**
   * Retry and Home after every landing. The tutorial's ends with Play (level 1); a level landed
   * well enough to open the next one adds Next.
   */
  private showMenu(): void {
    const { width: W, height: H } = GAME_SIZE;
    const items: MenuItem[] = [
      { label: 'Retry', shortcut: { code: 'KeyR', cap: 'R' }, onPick: () => this.retry() },
      { label: 'Home', shortcut: { code: 'Escape', cap: 'ESC' }, onPick: () => goHome(this) },
    ];
    const next = this.level.number + 1;
    const hasNext = this.start.origin === 'climb' && this.level.number >= 1 && next <= LEVEL_COUNT && levelUnlocked(next);
    if (this.tutorial) items.unshift({ label: 'Play', primary: true, onPick: () => startClimb(this, 1) });
    else if (hasNext) items.unshift({ label: 'Next', primary: true, onPick: () => startClimb(this, next) });
    const y = H * 0.36 + (this.tutorial || hasNext ? 300 : 270);
    this.menu = new Menu(this, items, { x: W / 2, y, layout: 'column', width: 250, gap: 14, delayMs: 700 });
  }

  /** One figure per stranger under the result shape: caught you, helped but missed, or never helped. */
  private showHelperRow(): void {
    const strangers = this.level.strangers;
    const status = strangers.map((): HelperStatus => 'unhelped');
    for (const c of this.catchers) {
      if (c.stranger !== undefined && c.stranger < status.length) status[c.stranger] = c.caught ? 'caught' : 'missed';
    }
    const { width: W, height: H } = GAME_SIZE;
    this.helperRow = new HelperRow(this, strangers.map((d, i) => ({ type: d.type, status: status[i]! })), W / 2, H * 0.36 + 150, 300);
  }

  // ---------------------------------------------------------------- feel

  private shake(durationMs: number, intensity: number): void {
    if (shakeScale() > 0) this.cameras.main.shake(durationMs, Math.min(intensity, T.SHAKE_MAX) * shakeScale(), true);
  }

  private squashPlayer(strength: number): void {
    this.tweens.killTweensOf(this.squash);
    this.squash.v = clamp(strength, 0, 1);
    this.tweens.add({ targets: this.squash, v: 0, duration: T.SQUASH_MS, ease: 'Back.Out' });
  }

  private updatePlayerVisual(): void {
    const speed01 = clamp(Math.abs(this.vy) / T.TERMINAL_VELOCITY, 0, 1);
    const stretch = this.state === 'falling' ? 1 + speed01 * speed01 * T.STRETCH_MAX : 1;
    const squashAmt = clamp(T.SQUASH_AMOUNT, 0, 0.8);
    const sy = Math.max(0.15, stretch * (1 - this.squash.v * squashAmt) * this.flatten);
    this.player.root.setPosition(this.px, this.py);
    this.player.root.setScale(1 / sy, sy); // keep area roughly constant
    this.player.setLook(this.vx, this.vy);
    // The pose: arms up while falling, squashed by a catch or the landing, standing on the roof.
    const hurt = this.state === 'landed' && this.resultKind === 'fail';
    if (this.state === 'falling' || this.state === 'collapsing') this.player.setPose(this.squash.v > 0.25 ? 'squash' : 'fall');
    else if (this.state === 'landed') this.player.setPose(this.squash.v > 0.15 || this.flatten < 1 ? 'squash' : 'stand', { hurt });
    else this.player.setPose('stand');
  }

  /** Ribbons (mode A) and the energy trail (mode B) hang off the middle of the player's body. */
  private updateModeVisuals(dt: number): void {
    const bodyY = this.py - (T.PLAYER_HEIGHT * this.player.root.scaleY) / 2;
    const frozen = this.hitstopMs > 0;
    this.ribbons?.update(dt, frozen, this.px, bodyY, this.vx, this.vy);
    if (this.trail) {
      if (this.state === 'falling' && !frozen) this.trail.record(this.px, bodyY);
      this.trail.draw(this.fallEnergy, this.px, bodyY);
    }
  }

  private updateCamera(dt: number): void {
    const cam = this.cameras.main;
    const pull = this.slowPull();
    let targetY: number;
    if (this.state === 'ready' || this.state === 'collapsing') {
      targetY = this.roofY + GAME_SIZE.height * 0.18;
    } else {
      // Look ahead below the player in proportion to fall speed.
      const wantLook = clamp(this.vy * T.CAMERA_LOOKAHEAD_TIME, 0, T.CAMERA_LOOKAHEAD_MAX);
      const k = 1 - Math.exp(-T.CAMERA_LERP * dt);
      this.look += (wantLook - this.look) * k;
      targetY = this.py - T.PLAYER_HEIGHT / 2 + this.look;
    }
    this.camY += (targetY - this.camY) * (1 - Math.exp(-T.CAMERA_LERP * dt));
    // Slow first fall: pull back toward the middle of the tower so every glowing window is in view.
    const zoom = 1 + (Math.min(1, T.SLOWMO_ZOOM) - 1) * pull;
    cam.setZoom(zoom);
    // Zoomed out, the view is wider than the bounds, which would pin the tower to the left edge.
    cam.useBounds = pull <= 0;
    const midY = (this.roofY + this.groundY) / 2;
    cam.centerOn(GAME_SIZE.width / 2, this.camY + (midY - this.camY) * pull);
  }

  private updateSpeedLines(dt: number): void {
    const g = this.speedGfx;
    g.clear();
    const start = T.SPEEDLINE_START * T.TERMINAL_VELOCITY;
    const strength = this.state === 'falling' ? clamp((this.vy - start) / (T.TERMINAL_VELOCITY - start), 0, 1) : 0;
    if (strength <= 0) return;

    const frozen = this.hitstopMs > 0;
    const visible = Math.round(this.speedLines.length * strength);
    g.lineStyle(2, PALETTE.ink, T.SPEEDLINE_ALPHA * strength);
    for (let i = 0; i < this.speedLines.length; i++) {
      const line = this.speedLines[i]!;
      if (!frozen) {
        line.y -= this.vy * T.SPEEDLINE_RUSH * dt;
        if (line.y + line.len < 0) this.speedLines[i] = this.newSpeedLine(GAME_SIZE.height + Math.random() * 200);
      }
      if (i < visible) g.lineBetween(line.x, line.y, line.x, line.y + line.len);
    }
  }

  // ---------------------------------------------------------------- look

  /** Line boil, debris drawing, tower culling and the riso pass. Runs on wall time, through hitstop too. */
  private updateLook(wallDt: number): void {
    const boiled = this.boil.tick(wallDt);
    const frame = this.boil.frame;
    const cam = this.cameras.main;
    this.tower.update(cam.worldView, frame, boiled);
    if (boiled) {
      this.player.redraw(frame);
      for (const c of this.catchers) if (c.view.root.scaleX > 0) c.view.redraw(frame);
      if (this.resultGfx && this.resultKind) drawResult(this.resultGfx, this.resultKind, 70, frame);
    }
    this.drawDebris(frame);
    this.crack?.draw(this.crackProgress, cam.worldView, frame);
    this.glow.draw(cam.worldView, frame, this.time.now / 1000, this.slowPull(), 1 / cam.zoom);
    if (this.hint) {
      const showUntil = Math.max(T.FALL_HINT_MS, this.slowFall ? T.SLOWMO_MS : 0);
      // In the tutorial the keys stay up until the first catch.
      const shown =
        this.state === 'collapsing' ||
        (this.state === 'falling' && (this.tutorial ? this.catchCount === 0 : this.fallWallMs < showUntil));
      this.hint.root.setPosition(this.px, this.py - T.PLAYER_HEIGHT * this.player.root.scaleY - 56);
      this.hint.update(wallDt, shown, frame);
    }
    this.helperRow?.update(wallDt * 1000, frame);
    this.starRow?.update(wallDt * 1000, frame);
    if (this.caption) {
      this.caption.show(this.state === 'landed' ? CAPTIONS.end : this.state === 'falling' ? CAPTIONS.steer : CAPTIONS.roof);
      this.caption.update(wallDt, frame);
    }
    this.menu?.update(wallDt, frame);
    this.skipMenu?.update(wallDt, frame);
    this.muteBadge.update(wallDt, frame, cam.zoom);
    this.drawHitboxes(cam.worldView);
    this.syncRiso(cam, frame);
  }

  /** HITBOX_OUTLINE_ON: the player's box, the catchers still out and every window box, over the art. */
  private drawHitboxes(view: Phaser.Geom.Rectangle): void {
    const g = this.hitboxGfx.clear();
    if (!T.HITBOX_OUTLINE_ON) return;
    for (const [x, y, w, h] of this.tower.windowBoxesNear(view)) strokeHitbox(g, x, y, w, h);
    for (const c of this.catchers) {
      if (!c.used) strokeHitbox(g, c.left, c.topY, c.right - c.left, T.CATCHER_THICKNESS);
    }
    strokeHitbox(g, this.px - T.PLAYER_WIDTH / 2, this.py - T.PLAYER_HEIGHT, T.PLAYER_WIDTH, T.PLAYER_HEIGHT);
  }

  private drawDebris(frame: number): void {
    const g = this.debrisGfx.clear();
    for (const d of this.debris) {
      const c = Math.cos(d.rotation);
      const s = Math.sin(d.rotation);
      const pts = rectPts(-d.w / 2, -d.h / 2, d.w, d.h).map((p) => ({ x: d.x + p.x * c - p.y * s, y: d.y + p.x * s + p.y * c }));
      inkShape(g, pts, seedFor(500 + d.id, frame), { fill: PALETTE.ink, lineWidth: 1.5 });
    }
  }

  /** Attach or detach the riso pass to follow POSTFX_ON, and feed it the camera scroll and boil frame. */
  private syncRiso(cam: Phaser.Cameras.Scene2D.Camera, frame: number): void {
    if (!(this.renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return;
    const want = T.POSTFX_ON !== 0;
    if (want && !this.riso) {
      cam.setPostPipeline(RISO_PIPELINE_KEY);
      const p = cam.getPostPipeline(RISO_PIPELINE_KEY);
      this.riso = (Array.isArray(p) ? p[0] : p) as RisoPipeline | undefined;
    } else if (!want && this.riso) {
      cam.removePostPipeline(RISO_PIPELINE_KEY);
      this.riso = undefined;
    }
    if (this.riso) {
      this.riso.scrollX = cam.scrollX;
      this.riso.scrollY = cam.scrollY;
      this.riso.boilFrame = frame;
    }
  }

  // ---------------------------------------------------------------- debug overlay (dev only)

  private createOverlay(): void {
    this.overlayGfx = this.add.graphics().setScrollFactor(0).setDepth(40);
    this.overlayText = this.add
      .text(12, 12, '', {
        fontFamily: 'ui-monospace, Menlo, monospace',
        fontSize: '16px',
        color: css('paper'),
        backgroundColor: css('ink'),
        padding: { x: 8, y: 6 },
      })
      .setScrollFactor(0)
      .setDepth(41);
  }

  private updateOverlay(): void {
    if (!this.overlayText || !this.overlayGfx) return;
    const on = debugState.visible;
    this.overlayText.setVisible(on);
    this.overlayGfx.setVisible(on);
    if (!on) return;

    const m = this.landingMetric();
    const fmt = (v: number) => (m.unit === 'energy' ? v.toFixed(2) : v.toFixed(0));
    // After landing, show the value the landing was judged on rather than the zeroed speed.
    const judged = this.runLog.landing ? this.runLog.landing.metric : m.value;
    const lines = [
      `mode  ${CATCH_MODE_LABELS[this.mode]}  (M)`,
      `vy    ${this.vy.toFixed(0).padStart(6)} px/s`,
      `vx    ${this.vx.toFixed(0).padStart(6)} px/s`,
    ];
    if (this.mode === CatchMode.Held) lines.push(`tv    ${this.terminalVelocity().toFixed(0).padStart(6)} px/s`);
    lines.push(`energy${this.fallEnergy.toFixed(2).padStart(7)}${this.mode === CatchMode.Momentum ? '' : ' (unused)'}`);
    lines.push(`catches ${this.catchCount}`);
    lines.push(`judged on ${m.unit === 'energy' ? 'fall energy' : 'vertical speed'}`);
    lines.push(`soft  < ${fmt(m.soft)}`, `rough < ${fmt(m.rough)}`);
    if (this.runLog.landing) lines.push(`landed ${fmt(judged)} ${this.runLog.landing.result}`);
    lines.push(`state ${this.state}`);
    this.overlayText.setText(lines.join('\n'));

    // Meter for the active landing measure, with both thresholds marked.
    const g = this.overlayGfx;
    const x = 20;
    const top = this.overlayText.y + this.overlayText.height + 16;
    const h = 300;
    const max = Math.max(m.unit === 'energy' ? 0 : T.TERMINAL_VELOCITY, m.rough) * 1.15;
    const yFor = (v: number) => top + h - clamp(v / max, 0, 1) * h;
    g.clear();
    g.fillStyle(PALETTE.ink, 1).fillRect(x - 4, top - 4, 22, h + 8);
    g.fillStyle(resultColor('soft'), 1).fillRect(x, yFor(m.soft), 14, top + h - yFor(m.soft));
    g.fillStyle(resultColor('rough'), 1).fillRect(x, yFor(m.rough), 14, yFor(m.soft) - yFor(m.rough));
    g.fillStyle(resultColor('fail'), 1).fillRect(x, top, 14, yFor(m.rough) - top);
    g.fillStyle(PALETTE.paper, 1).fillRect(x - 6, yFor(Math.max(0, judged)) - 2, 26, 4);
  }
}
