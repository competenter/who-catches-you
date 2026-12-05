import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { strangerCatcher, type StrangerDef } from '../strangers';
import { CAPTIONS, getLevel, type Level } from '../levels';
import { floorWalkY, ladderSide, ladderX, towerGeometry, type TowerGeometry } from '../layout';
import { Bread, HELP_KIND, TimingRing, helpSettings, type BreadState, type HelpKind, type HelpSettings } from '../help';
import { debugState } from '../debug/debugState';
import { CATCH_MODE_LABELS, currentMode } from '../catchModes';
import { PALETTE, css } from '../palette';
import { preloadArt } from '../look/art';
import { syncRisoPass, type RisoPipeline } from '../look/RisoPipeline';
import { BoilClock } from '../look/sketch';
import { TowerView } from '../look/TowerView';
import { Crack } from '../look/Crack';
import { BREAD_RADIUS, BreadView, HelperRow, PlayerView, StarRow, StrangerView, drawResult, resultColor, strangerColor, strokeHitbox } from '../look/views';
import { KeyHint } from '../look/KeyHint';
import { RaceGauge } from '../look/RaceGauge';
import { WindowGlow } from '../look/WindowGlow';
import { characterMet, helpLearned, hintsOn, learnHelp, meetCharacter, session } from '../onboarding';
import type { Card } from '../look/Card';
import { CharacterCard } from '../look/CharacterCard';
import { InsideCard } from '../look/InsideCard';
import type { ProfileName } from '../tuning';
import { recordRun, type PendingRun } from '../playtest/log';
import { assistSlowdown, recordFail } from '../progress';
import { Debris } from '../fx/Debris';
import { Particles } from '../fx/Particles';
import { Caption } from '../look/Caption';
import { Menu } from '../look/Menu';
import { MuteBadge } from '../look/AudioControls';
import { PauseCard } from '../look/PauseCard';
import { wipeBusy } from '../look/Wipe';
import { flashesOn, shakeScale } from '../comfort';
import * as audio from '../audio/audio';
import type { FallStart } from './FallScene';
import { goHome, skipTutorial, typingInDom, type ClimbStart } from './nav';

export type ClimbState = 'climbing' | 'won' | 'crushed';

/** One frame of climb input. The dev autopilot can supply it instead of the keyboard. */
export interface ClimbInput {
  dir: number; // -1 left, 0, 1 right
  up: boolean;
  down: boolean;
  help: boolean;
}

/** What happened this climb; read by the debug overlay and the dev autopilot. */
export interface ClimbLog {
  /** Indexes into the level's strangers, in the order they were helped. */
  helped: number[];
  /** Seconds on the deadline clock when the climb ended. */
  timeUsed: number;
  limit: number;
  result: 'roof' | 'crushed' | null;
  /** Seconds each helped stranger took to help (by index into the level's strangers). */
  helpSecs: Record<number, number>;
  /** Clock time when the player first stood on each floor (index = floor; floors + 1 is the roof). */
  floorTimes: number[];
}

type StrangerPhase = 'waiting' | 'walking' | 'waving';

/**
 * Tutorial steps, each with its caption. climb: walk and take the first ladder. help: help the
 * baker. remember: watch them reach their glowing window. more: help the blacksmith. last: help
 * the kid. hurry: the crack appears and races you to the roof (it can't win).
 */
type TutorialStep = 'climb' | 'help' | 'remember' | 'more' | 'last' | 'hurry';

interface TutorialState {
  step: TutorialStep;
  /** ms the first helper has been waving from their window. */
  rememberMs: number;
  /** Seconds since the crack appeared. */
  crackTime: number;
  /** How far up the crack is (0-1). Never goes down, never reaches the player. */
  crack: number;
}

interface Stranger {
  index: number;
  def: StrangerDef;
  view: StrangerView;
  x: number;
  helped: boolean;
  phase: StrangerPhase;
  kind: HelpKind;
  /** Fetch and mash: the first press has happened, so the help clock runs. */
  engaged: boolean;
  /** Seconds spent helping: from the first press (fetch, mash), or while the needle sweeps (timing). */
  secs: number;
  /** Mash: hammer blows so far (kept when you walk away). */
  hits: number;
  ring?: TimingRing;
  bread?: Bread;
  breadView?: BreadView;
}

const NO_INPUT: ClimbInput = { dir: 0, up: false, down: false, help: false };
/** Pause between one card shrinking away and the next queued one popping in (wall ms). */
const CARD_GAP_MS = 180;

const clamp = Phaser.Math.Clamp;

/**
 * The climb: walk each floor, take the ladder up, and choose which strangers to stop and help
 * before the crack reaches the roof. Reaching the roof first hands the helped strangers to the
 * fall as catchers. If the crack gets there first the tower falls in on you and the run is lost.
 *
 * Started with { level: 'tutorial' } it's the short tutorial tower instead: one caption at a
 * time, ladders that wait until the step on that floor is done, and a crack that only appears
 * after the second help and never catches up.
 */
export class ClimbScene extends Phaser.Scene {
  state: ClimbState = 'climbing';
  log: ClimbLog = { helped: [], timeUsed: 0, limit: 0, result: null, helpSecs: {}, floorTimes: [] };
  /** Dev autopilot: when set, replaces the keyboard. */
  inputOverride: ClimbInput | null = null;
  /** Set once the autopilot has driven this climb; such runs are kept out of the playtest log. */
  private autopiloted = false;

  private level: Level = getLevel(1);
  private noDeadline = false;
  private noAssist = false;
  /** Quiet assist: how much slower this level's crack climbs after failed runs in a row (0-ASSIST_MAX). */
  private assist = 0;
  private settings: HelpSettings = helpSettings(false);
  /** Last frame's help key, so presses (not holds) can be counted. */
  private prevHelp = false;
  private tut: TutorialState | null = null;
  private caption?: Caption;
  private menu?: Menu;
  private geom!: TowerGeometry;
  private tower!: TowerView;
  private crack!: Crack;
  private debris!: Debris;
  private particles!: Particles;
  private strangers: Stranger[] = [];

  /** The deadline clock starts on the first key press. */
  private started = false;
  private elapsed = 0;

  // Player. (px, py) is the centre of the feet.
  private player!: PlayerView;
  private px = 0;
  private py = 0;
  private vx = 0;
  private floor = 1;
  /** Floor whose ladder the player is on, or null when walking. */
  private ladder: number | null = null;
  private helping: Stranger | null = null;
  private walkPhase = 0;
  private flatten = 1;

  private camY = 0;
  private dustCarry = 0;
  private crushElapsed = 0;
  private crushTint?: Phaser.GameObjects.Rectangle;

  private boil = new BoilClock();
  private riso?: RisoPipeline;
  private resultGfx?: Phaser.GameObjects.Graphics;
  private hitboxGfx!: Phaser.GameObjects.Graphics;

  private keys!: Record<'left' | 'right' | 'up' | 'down' | 'help', Phaser.Input.Keyboard.Key[]>;
  private overlayText?: Phaser.GameObjects.Text;

  // Onboarding (no words): the opening pan, keycap hints, the race gauge, glowing windows.
  /** Wall ms into the opening pan, or null when it isn't playing. */
  private introMs: number | null = null;
  /**
   * Keys that were down when the pan ended, a card was put away or the pause card was resumed:
   * each is ignored until it's let go, so the press that skipped or closed something never moves,
   * climbs or helps (and doesn't start the clock). Other keys work at once.
   */
  private latched = new Set<Phaser.Input.Keyboard.Key>();
  /** Wall ms until the next queued card may pop, so two never overlap. */
  private cardGapMs = 0;
  private hints = false;
  private walked = false;
  private hintWalk?: KeyHint;
  private hintUp?: KeyHint;
  /**
   * Help hints, each beside a stranger, acting out that stranger's action: every stranger in the
   * tutorial, and in the levels every stranger whose action the player hasn't done yet.
   */
  private hintHelps: { hint: KeyHint; stranger: Stranger }[] = [];
  /** Fetch: a single arrow key over the player, pointing to the bread (then back to the baker). */
  private hintLeft?: KeyHint;
  private hintRight?: KeyHint;
  private starRow?: StarRow;
  private gauge!: RaceGauge;
  private glow!: WindowGlow;
  private helperRow?: HelperRow;
  /** Tutorial: the Skip button in the top-left corner (Tab). */
  private skipMenu?: Menu;
  /**
   * Cards over the game: "who's inside" before a level, and a character's card the first time
   * they appear. While one is up the climb (and its deadline) stands still.
   */
  private card?: Card;
  private cardQueue: (() => Card)[] = [];
  /** Characters whose card has been shown this run. */
  private carded = new Set<ProfileName>();

  /** The pause card (Escape, or the tab or iframe losing focus). While it's up the climb stands still. */
  private pause?: PauseCard;

  // Sound: which half-stride the footsteps (or ladder rungs) are on.
  private stepIndex = 0;
  private muteBadge!: MuteBadge;

  constructor() {
    super('Climb');
  }

  /** scene.restart() without data keeps the last data, so R replays the same level. */
  init(data: ClimbStart | undefined): void {
    this.level = getLevel(data?.level ?? 1);
    this.noDeadline = data?.noDeadline === true;
    this.noAssist = data?.noAssist === true;
  }

  preload(): void {
    preloadArt(this);
  }

  create(): void {
    this.resetFields();
    this.geom = towerGeometry(this.level.floors, this.level.ladders);
    const g = this.geom;
    this.tower = new TowerView(this, {
      ...g,
      sillY: (f) => g.groundY - (f - 1 + T.WINDOW_SILL_HEIGHT) * T.FLOOR_HEIGHT,
      ladderX: (f) => ladderX(g, f),
    });
    this.crack = new Crack(this, g);
    this.debris = new Debris(this, g.groundY);
    this.particles = new Particles(this);
    this.createStrangers();
    this.createPlayer();
    this.setupCamera();
    this.setupInput();
    this.glow = new WindowGlow(this, this.tower);
    this.gauge = new RaceGauge(this, this.level.floors);
    if (this.tut) this.caption = new Caption(this);
    this.createHints();
    this.queueInsideCard();
    this.startIntro();
    this.hitboxGfx = this.add.graphics().setDepth(39);
    if (this.tut) this.createSkip();
    this.muteBadge = new MuteBadge(this);
    audio.enterSection('climb');
    if (import.meta.env.DEV) this.createOverlay();
  }

  // ---------------------------------------------------------------- setup

  /** Scene.restart reuses this instance, so every field is reset here. */
  private resetFields(): void {
    this.state = 'climbing';
    this.assist = this.noAssist || this.level.number < 1 ? 0 : assistSlowdown(this.level.number);
    this.log = { helped: [], timeUsed: 0, limit: this.realLimit(), result: null, helpSecs: {}, floorTimes: [0, 0] };
    this.tut = this.level.id === 'tutorial' ? { step: 'climb', rememberMs: 0, crackTime: 0, crack: 0 } : null;
    this.settings = helpSettings(this.tut !== null);
    this.prevHelp = false;
    this.caption = undefined;
    this.menu = undefined;
    this.inputOverride = null;
    this.autopiloted = false;
    this.strangers = [];
    this.started = false;
    this.elapsed = 0;
    this.vx = 0;
    this.floor = 1;
    this.ladder = null;
    this.helping = null;
    this.walkPhase = 0;
    this.flatten = 1;
    this.dustCarry = 0;
    this.crushElapsed = 0;
    this.crushTint = undefined;
    this.boil = new BoilClock();
    this.riso = undefined;
    this.resultGfx = undefined;
    this.overlayText = undefined;
    this.introMs = null;
    this.latched = new Set();
    this.cardGapMs = 0;
    this.hints = false;
    this.walked = false;
    this.hintWalk = undefined;
    this.hintUp = undefined;
    this.hintHelps = [];
    this.hintLeft = undefined;
    this.hintRight = undefined;
    this.starRow = undefined;
    this.helperRow = undefined;
    this.skipMenu = undefined;
    this.stepIndex = 0;
    this.card = undefined;
    this.cardQueue = [];
    this.carded = new Set();
    this.pause = undefined;
  }

  private createStrangers(): void {
    const g = this.geom;
    const w = g.shaftRight - g.shaftLeft;
    this.level.strangers.forEach((def, index) => {
      if (def.floor < 1 || def.floor > this.level.floors) return;
      const x = def.side === 'left' ? g.shaftLeft + T.STRANGER_STAND_X * w : g.shaftRight - T.STRANGER_STAND_X * w;
      const view = new StrangerView(this, def.type, def.side);
      view.root.setPosition(x, floorWalkY(g, def.floor)).setDepth(7);
      view.redraw(this.boil.frame);
      const kind = HELP_KIND[def.type];
      const s: Stranger = { index, def, view, x, helped: false, phase: 'waiting', kind, engaged: false, secs: 0, hits: 0 };
      if (kind === 'timing') s.ring = new TimingRing(this.settings);
      if (kind === 'fetch') {
        s.bread = new Bread(x, BREAD_RADIUS);
        s.breadView = new BreadView(this);
        s.breadView.redraw(this.boil.frame);
      }
      this.strangers.push(s);
    });
  }

  private createPlayer(): void {
    const g = this.geom;
    this.px = g.shaftLeft + T.START_X * (g.shaftRight - g.shaftLeft) + T.PLAYER_WIDTH / 2;
    this.py = floorWalkY(g, 1);
    this.player = new PlayerView(this, T.PLAYER_WIDTH, T.PLAYER_HEIGHT);
    this.player.root.setPosition(this.px, this.py).setDepth(10);
    this.player.redraw(this.boil.frame);
  }

  private setupCamera(): void {
    const cam = this.cameras.main;
    cam.setBackgroundColor(PALETTE.paper);
    cam.setBounds(0, 0, GAME_SIZE.width, this.geom.groundY + 160);
    this.camY = this.cameraTarget();
    cam.centerOn(GAME_SIZE.width / 2, this.camY);
  }

  private setupInput(): void {
    const kb = this.input.keyboard;
    if (!kb) throw new Error('Keyboard input unavailable');
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = {
      left: [kb.addKey(K.LEFT), kb.addKey(K.A)],
      right: [kb.addKey(K.RIGHT), kb.addKey(K.D)],
      up: [kb.addKey(K.UP), kb.addKey(K.W)],
      down: [kb.addKey(K.DOWN), kb.addKey(K.S)],
      help: [kb.addKey(K.E), kb.addKey(K.SPACE)],
    };
    kb.addCapture([K.SPACE, K.UP, K.DOWN]);
    // Holding R restarts once (Phaser passes on the browser's key repeats for keys it doesn't track).
    kb.on('keydown-R', (e: KeyboardEvent) => {
      if (!typingInDom() && !e.repeat && !this.leaving()) this.scene.restart();
    });
    // Escape pauses. While the pause card is up its own menu answers Escape (Resume); on the crush
    // screen the result menu does (Home).
    kb.on('keydown-ESC', () => {
      if (!typingInDom() && !this.pause) this.openPause();
    });
    // Any key (or a click) skips the opening pan.
    kb.on('keydown', (e: KeyboardEvent) => {
      if (e.repeat || e.code === 'Backquote' || e.code === 'Escape' || e.code === 'KeyN' || e.code === 'Tab') return;
      if (!typingInDom() && !this.cardUp() && !this.pause) this.endIntro();
    });
    this.input.on('pointerdown', () => {
      if (!this.cardUp() && !this.pause) this.endIntro();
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

  /**
   * True while the scene is on its way out: a page wipe is running, or the Skip button has been
   * picked and is showing its press. The pause card and R wait, so they can't cancel or stall it.
   */
  private leaving(): boolean {
    return wipeBusy(this) || this.skipMenu?.picking === true;
  }

  /** Pause, unless the climb is already over (the crush screen has its own menu). */
  private openPause(): void {
    if (this.pause || this.state !== 'climbing' || this.inputOverride || this.leaving()) return;
    this.pause = new PauseCard(this, {
      resume: () => this.closePause(),
      restart: () => this.scene.restart(),
      home: () => goHome(this),
    });
    this.tweens.pauseAll();
    if (this.card) this.card.blocked = true;
    this.skipMenu?.setEnabled(false);
  }

  private closePause(): void {
    if (!this.pause) return;
    this.pause.destroy();
    this.pause = undefined;
    this.tweens.resumeAll();
    if (this.card) this.card.blocked = false;
    this.skipMenu?.setEnabled(true);
    // Keys held while the card was up don't count until they're let go.
    this.latchHeldKeys();
  }

  // ---------------------------------------------------------------- onboarding

  /** The first climb of a session opens on the roof flag and pans down past the strangers to the player. */
  private startIntro(): void {
    // The tutorial always opens on its roof flag; the main game does once per page load.
    if (!this.tut) {
      if (session.introPlayed) return;
      session.introPlayed = true;
    }
    this.introMs = 0;
    this.camY = this.introTopY();
    this.cameras.main.centerOn(GAME_SIZE.width / 2, this.camY);
  }

  private introTopY(): number {
    return this.geom.roofY + GAME_SIZE.height * 0.18;
  }

  /** End the pan (it finished, or a key skipped it). The camera eases the rest of the way down. */
  private endIntro(): void {
    if (this.introMs === null) return;
    this.introMs = null;
    this.latchHeldKeys();
  }

  private updateIntro(wallMs: number): void {
    if (this.introMs === null) return;
    this.introMs += wallMs;
    // A shorter tower pans for less time.
    const panMs = Math.max(1000, (T.INTRO_PAN_MS * this.level.floors) / T.FLOOR_COUNT);
    const k = Phaser.Math.Clamp((this.introMs - T.INTRO_HOLD_MS) / panMs, 0, 1);
    const top = this.introTopY();
    this.camY = top + (this.cameraTarget() - top) * Phaser.Math.Easing.Sine.InOut(k);
    if (k >= 1) this.endIntro();
  }

  /**
   * Keycap hints. Walking and the ladder: every tutorial run, and level runs until the player has
   * finished one full run. Help actions: every tutorial run, and in the levels until the player
   * has done that action once (stored).
   */
  private createHints(): void {
    const g = this.geom;
    this.hints = this.tut !== null || hintsOn();
    if (this.hints) {
      this.hintWalk = new KeyHint(this, [['left', 'right'], ['A', 'D']], 'alternate');
      this.hintWalk.root.setPosition(this.px, this.py - T.PLAYER_HEIGHT - 52);
      this.hintUp = new KeyHint(this, [['up'], ['W']], 'tap');
      this.hintUp.root.setPosition(ladderX(g, 1) + (ladderSide(g, 1) === 1 ? -48 : 48), floorWalkY(g, 1) - 96);
    }
    for (const s of this.strangers) {
      if (!this.helpHintWanted(s.kind)) continue;
      const action = s.kind === 'fetch' ? 'tap' : s.kind === 'mash' ? 'mash' : 'timing';
      const hint = new KeyHint(this, [['E', 'space']], action, strangerColor(s.def.type));
      const toMiddle = s.def.side === 'left' ? 1 : -1;
      // The timing dial is bigger than the ring and sits higher, so its hint does too.
      const y = s.kind === 'timing' ? -T.RING_RADIUS * 2 - 92 : s.view.topY - 92;
      hint.root.setPosition(s.x + toMiddle * 44, floorWalkY(g, s.def.floor) + y);
      this.hintHelps.push({ hint, stranger: s });
      if (s.kind === 'fetch' && !this.hintLeft) {
        this.hintLeft = new KeyHint(this, [['left']], 'tap');
        this.hintRight = new KeyHint(this, [['right']], 'tap');
      }
    }
  }

  private helpHintWanted(kind: HelpKind): boolean {
    return this.tut !== null || !helpLearned(kind);
  }

  private updateHints(wallDt: number, frame: number): void {
    const live = this.state === 'climbing' && this.introMs === null && !this.cardUp();
    this.hintWalk?.update(wallDt, live && !this.walked, frame);
    // The ladder hint waits until they've walked, so the hints come one at a time.
    this.hintUp?.update(wallDt, live && this.walked && this.floor === 1 && this.ladder === null, frame);
    const onFloor = (s: Stranger) => live && !s.helped && this.floor === s.def.floor && this.ladder === null;
    // With two strangers on a floor, only the nearer one's hint shows, so they never overlap.
    let nearest: Stranger | null = null;
    for (const s of this.strangers) {
      if (onFloor(s) && (!nearest || Math.abs(s.x - this.px) < Math.abs(nearest.x - this.px))) nearest = s;
    }
    for (const { hint, stranger: s } of this.hintHelps) {
      // The fetch hint only asks for the first press; the arrows take over once the bread rolls.
      const waiting = s.kind !== 'fetch' || s.bread?.state === 'held';
      hint.update(wallDt, s === nearest && waiting && this.helpHintWanted(s.kind), frame);
    }
    // Fetch: an arrow over the player toward the bread, then back toward the baker.
    let arrow = 0;
    const f = this.strangers.find((s) => s.bread && s.bread.state !== 'held' && onFloor(s));
    if (f?.bread && this.helpHintWanted('fetch')) {
      const tx = f.bread.state === 'carried' ? f.x : f.bread.x;
      if (Math.abs(tx - this.px) > 24) arrow = Math.sign(tx - this.px);
    }
    const hy = this.py - T.PLAYER_HEIGHT - (f?.bread?.state === 'carried' ? 84 : 52);
    this.hintLeft?.root.setPosition(this.px, hy);
    this.hintRight?.root.setPosition(this.px, hy);
    this.hintLeft?.update(wallDt, arrow < 0, frame);
    this.hintRight?.update(wallDt, arrow > 0, frame);
  }

  // ---------------------------------------------------------------- cards

  /** True while a card is up or waiting: the climb stands still. */
  private cardUp(): boolean {
    return (this.card !== undefined && !this.card.closed) || this.cardQueue.length > 0;
  }

  /** Before a level (not on a retry of the same one): who lives in this tower. */
  private queueInsideCard(): void {
    if (this.level.number < 1 || session.insideShownFor === this.level.number) return;
    session.insideShownFor = this.level.number;
    this.cardQueue.push(() => new InsideCard(this, this.level, () => this.cardClosed()));
  }

  /**
   * A character's card the first time they appear: in the tutorial every run, in a level only if
   * the player has never seen it (they skipped the tutorial). Checked when the player stands on a
   * floor with a stranger they haven't been introduced to.
   */
  private checkCharacterCards(): void {
    if (this.ladder !== null || this.state !== 'climbing' || this.inputOverride || this.introMs !== null) return;
    for (const s of this.strangers) {
      const type = s.def.type;
      if (s.def.floor !== this.floor || s.helped || this.carded.has(type)) continue;
      if (!this.tut && characterMet(type)) continue;
      this.carded.add(type);
      meetCharacter(type);
      this.cardQueue.push(() => new CharacterCard(this, type, () => this.cardClosed()));
    }
  }

  /** A card was put away: keys still held from dismissing it are ignored until released. */
  private cardClosed(): void {
    this.latchHeldKeys();
    this.cardGapMs = CARD_GAP_MS;
  }

  /** Every game key down right now is ignored until it's released. */
  private latchHeldKeys(): void {
    for (const list of Object.values(this.keys)) for (const k of list) if (k.isDown) this.latched.add(k);
  }

  private updateCards(wallDt: number, frame: number, boiled: boolean): void {
    if (this.inputOverride) {
      // The autopilot never waits for cards.
      this.cardQueue = [];
      if (this.card && !this.card.done) this.card.destroyNow();
      this.card = undefined;
      return;
    }
    // Cards come before the opening pan starts (who's inside) or after it has ended (characters).
    // The next one waits until the last has shrunk away and a short gap has passed, so two never overlap.
    this.card?.update(wallDt, frame, boiled);
    if (this.card?.done) this.card = undefined;
    if (!this.card) this.cardGapMs = Math.max(0, this.cardGapMs - wallDt * 1000);
    if (!this.card && this.cardGapMs <= 0 && this.cardQueue.length > 0 && (this.introMs === null || this.introMs <= 0)) {
      this.card = this.cardQueue.shift()!();
    }
  }

  // ---------------------------------------------------------------- tutorial

  /** Skip, top left (or Tab): counts the tutorial as done and starts the main game. */
  private createSkip(): void {
    this.input.keyboard?.addCapture(Phaser.Input.Keyboard.KeyCodes.TAB);
    this.skipMenu = new Menu(
      this,
      [{ label: 'Skip', shortcut: { code: 'Tab', cap: 'TAB' }, onPick: () => skipTutorial(this) }],
      { x: 12, y: 34, alignLeft: true, layout: 'row', cell: 3, small: true, navKeys: false, delayMs: 300 },
    );
  }

  /** Advance the tutorial when the player has done the current step, and show its caption. */
  private updateTutorial(dt: number): void {
    const t = this.tut;
    if (!t) return;
    const [first, second, third] = this.strangers;
    if (this.state === 'climbing') {
      if (t.step === 'climb' && this.floor >= 2 && this.ladder === null) t.step = 'help';
      else if (t.step === 'help' && first?.helped) t.step = 'remember';
      else if (t.step === 'remember' && first?.phase === 'waving') {
        t.rememberMs += dt * 1000;
        if (t.rememberMs >= T.TUTORIAL_REMEMBER_MS) t.step = 'more';
      } else if (t.step === 'more' && second?.helped) t.step = third ? 'last' : 'hurry';
      else if (t.step === 'last' && third?.helped) t.step = 'hurry';
    }
    if (t.step === 'hurry' && this.state === 'climbing') {
      // The crack climbs at a gentle pace and always stops short of the player.
      t.crackTime += dt;
      const g = this.geom;
      const player01 = (g.groundY - this.py) / (g.groundY - g.roofY);
      const byTime = t.crackTime / Math.max(1, T.TUTORIAL_CRACK_TIME);
      t.crack = Math.max(t.crack, clamp(Math.min(byTime, player01 - T.TUTORIAL_CRACK_GAP), 0, 1));
    }
    this.caption?.show(CAPTIONS[t.step]);
  }

  /**
   * Main game: ladders are always open. Tutorial: you can't leave a floor until its stranger is
   * helped, nor while the first helper is still on their way to their window.
   */
  private ladderOpen(floor: number): boolean {
    if (!this.tut) return true;
    if (this.tut.step === 'remember') return false;
    return !this.strangers.some((s) => s.def.floor === floor && !s.helped);
  }

  /** The level's time limit (scaled by CRACK_TIME_SCALE, and longer when the quiet assist slows the crack). */
  private realLimit(): number {
    if (this.level.id === 'tutorial') return T.TUTORIAL_CRACK_TIME;
    return (this.level.timeLimit * Math.max(0.05, T.CRACK_TIME_SCALE)) / Math.max(0.1, 1 - this.assist);
  }

  /** The limit the crack runs on: the autopilot can switch the deadline off to measure a plan. */
  private timeLimit(): number {
    return this.noDeadline ? 1e6 : this.realLimit();
  }

  /** How far along a stranger's help is (0-1), for their ring. */
  private helpProgress(s: Stranger): number {
    if (s.kind === 'mash') return s.hits / this.settings.mashHits;
    if (s.kind === 'timing') return s.ring?.progress ?? 0;
    return s.bread?.state === 'carried' ? 0.5 : 0;
  }

  private readInput(): ClimbInput {
    if (this.inputOverride) {
      this.autopiloted = true;
      return this.inputOverride;
    }
    if (typingInDom() || this.introMs !== null) return NO_INPUT;
    for (const k of this.latched) if (!k.isDown) this.latched.delete(k);
    const down = (k: Phaser.Input.Keyboard.Key[]) => k.some((key) => key.isDown && !this.latched.has(key));
    return {
      dir: (down(this.keys.right) ? 1 : 0) - (down(this.keys.left) ? 1 : 0),
      up: down(this.keys.up),
      down: down(this.keys.down),
      help: down(this.keys.help),
    };
  }

  /** Fraction of the deadline used: 0 at the start, 1 when the crack reaches the roof. */
  progress(): number {
    if (this.tut) return this.tut.crack;
    const limit = this.timeLimit();
    return limit > 0 ? this.elapsed / limit : 1;
  }

  // ---------------------------------------------------------------- loop

  update(time: number, deltaMs: number): void {
    if (this.pause) {
      // Everything stands still under the card; only the card and the print keep going.
      this.boil.tick(deltaMs / 1000);
      this.pause.update(deltaMs / 1000, this.boil.frame);
      this.riso = syncRisoPass(this, this.riso, this.boil.frame);
      return;
    }
    const dt = Math.min(deltaMs, 100) / 1000;
    if (this.inputOverride && this.introMs !== null) {
      // The autopilot never waits for the opening shot, and never sees it: the camera starts on the player.
      this.endIntro();
      this.camY = this.cameraTarget();
    }
    const carded = this.cardUp();
    if (!carded) this.updateIntro(Math.min(deltaMs, 100));
    if (this.state === 'climbing' && !carded) this.updateClimb(dt);
    else if (this.state === 'crushed') this.updateCrush(dt);
    this.updateTutorial(carded ? 0 : dt);
    this.debris.update(dt);
    this.particles.update(dt);
    this.updateStrangers(time / 1000);
    this.updatePlayerVisual();
    this.updateCamera(dt);
    this.updateLook(deltaMs / 1000);
    this.updateSound();
    this.updateOverlay();
  }

  /** The crack's rumble grows as it nears the roof, and the music builds with the race. */
  private updateSound(): void {
    let rumble = 0;
    if (this.state === 'climbing') {
      rumble = clamp((this.progress() - T.RUMBLE_SOUND_START) / Math.max(0.001, 1 - T.RUMBLE_SOUND_START), 0, 1);
      audio.climbMusic(this.progress());
    } else if (this.state === 'crushed') {
      rumble = this.crushElapsed < T.CRUSH_MS * 0.55 ? 1 : 0;
    }
    audio.setRumble(rumble);
  }

  private updateClimb(dt: number): void {
    const input = this.readInput();
    if (!this.started && (input.dir !== 0 || input.up || input.down || input.help)) this.started = true;
    if (this.started) this.elapsed += dt;
    if (!this.tut && this.progress() >= 1) {
      this.crush();
      return;
    }

    // Mashing and timing count presses, not holds.
    const pressed = input.help && !this.prevHelp;
    this.prevHelp = input.help;
    if (this.ladder !== null) this.stepLadder(input, dt);
    else this.stepFloor(input, pressed, dt);
    this.updateHelping(dt);
    this.updateRumble(dt);
    this.checkCharacterCards();
  }

  private stepLadder(input: ClimbInput, dt: number): void {
    const f = this.ladder!;
    const dirY = (input.up ? 1 : 0) - (input.down ? 1 : 0);
    this.py -= dirY * T.CLIMB_SPEED * dt;
    this.walkPhase += Math.abs(dirY) * dt * 14;
    if (dirY !== 0) this.stepSound('rung');
    const top = floorWalkY(this.geom, f + 1);
    const bottom = floorWalkY(this.geom, f);
    if (this.py <= top) {
      this.py = top;
      this.ladder = null;
      this.floor = f + 1;
      if (this.floor <= this.level.floors) this.particles.dust(this.px, this.py);
      if (this.log.floorTimes[this.floor] === undefined) this.log.floorTimes[this.floor] = this.elapsed;
      if (this.floor > this.level.floors) this.reachRoof();
    } else if (this.py >= bottom) {
      this.py = bottom;
      this.ladder = null;
      this.floor = f;
      this.particles.dust(this.px, this.py);
    }
  }

  private stepFloor(input: ClimbInput, pressed: boolean, dt: number): void {
    const g = this.geom;
    const near = this.helpableStranger();
    // The kid's needle sweeps while you stand next to them, and goes back to the top when you leave.
    for (const s of this.strangers) {
      if (!s.ring || s.helped) continue;
      if (s === near && this.state === 'climbing') {
        s.ring.start();
        s.ring.update(dt);
        s.secs += dt;
      } else {
        s.ring.stop();
      }
    }
    if (near && pressed) this.pressHelp(near);
    // You stand still while E/Space is down next to someone you're helping.
    this.helping = input.help && near ? near : null;
    if (this.helping) {
      this.brake(dt);
      return;
    }

    // Ladders: grab one by pressing up (or down, from the floor above) close enough to it.
    if (input.up && this.ladderOpen(this.floor) && Math.abs(this.px - ladderX(g, this.floor)) <= T.LADDER_GRAB) {
      this.ladder = this.floor;
      this.px = ladderX(g, this.floor);
      this.vx = 0;
      return;
    }
    if (input.down && this.floor > 1 && Math.abs(this.px - ladderX(g, this.floor - 1)) <= T.LADDER_GRAB) {
      this.ladder = this.floor - 1;
      this.px = ladderX(g, this.floor - 1);
      this.vx = 0;
      return;
    }

    if (input.dir !== 0) {
      const top = T.WALK_SPEED * (this.carrying() ? T.BREAD_CARRY_SPEED : 1);
      this.vx = clamp(this.vx + input.dir * T.WALK_ACCEL * dt, -top, top);
      // Turning round brakes at the same rate, so it never feels slippery.
      if (Math.sign(this.vx) !== input.dir) this.vx += input.dir * T.WALK_ACCEL * dt;
    } else {
      this.brake(dt);
    }
    if (input.dir !== 0) this.walked = true;
    this.px += this.vx * dt;
    const half = T.PLAYER_WIDTH / 2;
    if (this.px < g.shaftLeft + half) {
      this.px = g.shaftLeft + half;
      this.vx = 0;
    } else if (this.px > g.shaftRight - half) {
      this.px = g.shaftRight - half;
      this.vx = 0;
    }
    this.walkPhase += (Math.abs(this.vx) / T.WALK_SPEED) * dt * 16;
    if (Math.abs(this.vx) > T.WALK_SPEED * 0.2) this.stepSound('step');
  }

  /** A footstep (or a rung) each time the walk cycle passes a half-stride. */
  private stepSound(name: 'step' | 'rung'): void {
    const index = Math.floor(this.walkPhase / Math.PI);
    if (index === this.stepIndex) return;
    this.stepIndex = index;
    audio.sfx(name, { volume: T.STEP_VOLUME });
  }

  private brake(dt: number): void {
    this.vx = Math.sign(this.vx) * Math.max(0, Math.abs(this.vx) - T.WALK_ACCEL * dt);
  }

  /** True while the player has a baker's bread over their head. */
  private carrying(): boolean {
    return this.strangers.some((s) => !s.helped && s.bread?.state === 'carried');
  }

  /** One press of E/Space next to a stranger: what it does depends on how they're helped. */
  private pressHelp(s: Stranger): void {
    const now = this.time.now / 1000;
    if (s.kind === 'mash') {
      s.engaged = true;
      s.hits++;
      s.view.strike(now);
      audio.sfx('hammer', { rate: 0.85 + 0.4 * this.helpProgress(s) });
      if (s.hits >= this.settings.mashHits) this.onHelped(s);
    } else if (s.kind === 'timing' && s.ring) {
      const r = s.ring.press();
      if (r === 'hit') {
        s.view.timingPress(now, true);
        audio.sfx('ringHit', { rate: 1 + 0.25 * (s.ring.hits - 1) });
        if (s.ring.done) this.onHelped(s);
      } else if (r === 'miss') {
        s.view.timingPress(now, false);
        audio.sfx('ringMiss');
      }
    } else if (s.kind === 'fetch' && s.bread?.state === 'held') {
      // The bread tumbles out of their arms and rolls off toward the far wall.
      s.engaged = true;
      s.bread.roll(s.def.side === 'left' ? 1 : -1, this.settings.breadSpeed, this.settings.breadFriction);
      audio.sfx('breadRoll');
    }
  }

  /** Help clocks, the rolling bread, picking it up and handing it over. */
  private updateHelping(dt: number): void {
    if (this.state !== 'climbing') return;
    const g = this.geom;
    for (const s of this.strangers) {
      if (s.helped) continue;
      if (s.engaged) s.secs += dt;
      const b = s.bread;
      if (!b) continue;
      b.step(dt, g.shaftLeft, g.shaftRight);
      const onFloor = this.ladder === null && this.floor === s.def.floor;
      if (b.canPickUp && onFloor && Math.abs(b.x - this.px) <= T.BREAD_PICKUP_RANGE) {
        b.state = 'carried';
        b.vx = 0;
        audio.sfx('pickup');
      } else if (b.state === 'carried') {
        if (this.ladder !== null) {
          // Taking a ladder puts the bread down where you stood.
          b.state = 'resting';
          b.x = clamp(this.px, g.shaftLeft + BREAD_RADIUS, g.shaftRight - BREAD_RADIUS);
        } else if (Math.abs(s.x - this.px) <= T.BREAD_HANDOVER_RANGE) {
          this.onHelped(s);
        }
      }
    }
  }

  private helpableStranger(): Stranger | null {
    let best: Stranger | null = null;
    let bestD = T.HELP_RANGE;
    for (const s of this.strangers) {
      if (s.helped || s.def.floor !== this.floor) continue;
      const d = Math.abs(s.x - this.px);
      if (d <= bestD) {
        best = s;
        bestD = d;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- dev autopilot hooks

  /** Everything the autopilot needs to choose its input for the next frame. */
  autopilotView(): {
    state: ClimbState;
    floor: number;
    onLadder: boolean;
    px: number;
    ladderX: number;
    elapsed: number;
    strangers: {
      index: number;
      floor: number;
      x: number;
      helped: boolean;
      kind: HelpKind;
      bread?: { state: BreadState; x: number };
      ring?: { needle: number; zone: number; zoneSize: number; period: number; running: boolean; holding: boolean };
    }[];
  } {
    return {
      state: this.state,
      floor: this.floor,
      onLadder: this.ladder !== null,
      px: this.px,
      ladderX: ladderX(this.geom, Math.min(this.floor, this.level.floors)),
      elapsed: this.elapsed,
      strangers: this.strangers.map((s) => ({
        index: s.index,
        floor: s.def.floor,
        x: s.x,
        helped: s.helped,
        kind: s.kind,
        bread: s.bread ? { state: s.bread.state, x: s.bread.x } : undefined,
        ring: s.ring
          ? { needle: s.ring.needle, zone: s.ring.zone, zoneSize: s.ring.zoneSize, period: s.ring.period, running: s.ring.running, holding: s.ring.holdMs > 0 }
          : undefined,
      })),
    };
  }

  // ---------------------------------------------------------------- helping

  private onHelped(s: Stranger): void {
    s.helped = true;
    s.phase = 'walking';
    this.helping = null;
    s.ring?.stop();
    s.breadView?.root.setVisible(false);
    this.log.helped.push(s.index);
    this.log.helpSecs[s.index] = s.secs;
    if (!this.autopiloted) learnHelp(s.kind);
    // A warm chime: a rising major triad and its octave.
    [1, 1.26, 1.5, 2].forEach((rate, i) => audio.sfx('helpDone', { rate, delay: i * 0.075, volume: i === 3 ? 0.6 : 1 }));
    // Their window lights up in their colour and stays lit until they catch you in the fall.
    this.glow.add(s.def.floor, s.def.side === 'left' ? -1 : 1, strangerColor(s.def.type));
    s.view.hideNeed();
    s.view.drawRing(0, false, this.boil.frame);

    // A happy hop, then they walk to the wall, climb into their window and wave from it.
    const g = this.geom;
    const left = s.def.side === 'left';
    const recessW = Math.max(0, g.shaftLeft - 18);
    const windowX = left ? g.shaftLeft - recessW / 2 : g.shaftRight + recessW / 2;
    const wallX = left ? g.shaftLeft + s.view.w / 2 + 2 : g.shaftRight - s.view.w / 2 - 2;
    const windowY = g.groundY - (s.def.floor - 1 + T.WINDOW_SILL_HEIGHT) * T.FLOOR_HEIGHT + T.CATCHER_THICKNESS;
    const root = s.view.root;
    const startY = root.y;
    s.view.setLook(left ? -1 : 1);
    const hop = { t: 0 };
    this.tweens.chain({
      targets: s.view.figure,
      tweens: [
        { y: -14, duration: 140, ease: 'Quad.Out', yoyo: true },
        {
          targets: root,
          x: wallX,
          duration: (Math.abs(wallX - root.x) / Math.max(1, T.STRANGER_WALK_SPEED)) * 1000,
          ease: 'Linear',
        },
        {
          targets: hop,
          t: 1,
          duration: 360,
          ease: 'Sine.InOut',
          onUpdate: () => {
            root.x = wallX + (windowX - wallX) * hop.t;
            root.y = startY + (windowY - startY) * hop.t - Math.sin(Math.PI * hop.t) * 30;
          },
          onComplete: () => {
            s.phase = 'waving';
            // A burst of paper scraps out of their window.
            this.particles.scraps(root.x, root.y + s.view.topY * 0.5, strangerColor(s.def.type), left ? 1 : -1);
            s.view.setLook(left ? 1 : -1);
            s.view.setWaving(true);
            s.view.figure.y = 0;
            this.tweens.add({ targets: s.view.figure, angle: { from: -12, to: 12 }, duration: 280, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
          },
        },
      ],
    });
  }

  private updateStrangers(timeSec: number): void {
    const helping = this.helping;
    const frame = this.boil.frame;
    for (const s of this.strangers) {
      s.view.tick(timeSec);
      if (s.phase === 'walking') s.view.figure.y = -Math.abs(Math.sin(timeSec * 14)) * 3;
      if (s.helped) continue;
      const sameFloor = this.state === 'climbing' && this.ladder === null && s.def.floor === this.floor;
      const inRange = sameFloor && Math.abs(s.x - this.px) <= T.HELP_RANGE;
      if (s.ring) {
        // The need bubble steps aside while the dial (and its pips) are up.
        s.view.showNeed(!inRange);
        const r = s.ring;
        s.view.drawTiming(
          { needle: r.needle, zone: r.zone, zoneSize: r.zoneSize, hits: r.hits, total: this.settings.ringHits, holding: r.holdMs > 0 },
          inRange,
          timeSec,
          frame,
        );
      } else {
        s.view.drawRing(this.helpProgress(s), inRange || s === helping, frame, timeSec);
      }
      this.placeBread(s);
      if (s.def.floor === this.floor || s.def.floor === this.floor - 1) s.view.setLook(Math.sign(this.px - s.x));
    }
  }

  /** The loaf: in the baker's arms, rolling or resting on their floor, or over the player's head. */
  private placeBread(s: Stranger): void {
    const b = s.bread;
    const v = s.breadView;
    if (!b || !v) return;
    s.view.setHolding(b.state === 'held' ? (s.def.side === 'left' ? 1 : -1) : null);
    const floorY = floorWalkY(this.geom, s.def.floor);
    if (b.state === 'held') {
      const toMiddle = s.def.side === 'left' ? 1 : -1;
      v.root.setPosition(s.x + toMiddle * (s.view.w / 2 + 6), floorY - 16).setRotation(0);
    } else if (b.state === 'carried') {
      v.root.setPosition(this.px, this.py - T.PLAYER_HEIGHT * this.player.root.scaleY - 10).setRotation(0);
    } else {
      const hop = b.hop;
      const lift = hop === null ? 0 : Math.sin(Math.PI * hop) * 46 + (1 - hop) * 16;
      v.root.setPosition(b.x, floorY - BREAD_RADIUS * 0.62 - lift).setRotation(b.spin / BREAD_RADIUS);
    }
  }

  // ---------------------------------------------------------------- deadline

  /** The tower trembles harder and sheds dust as the crack nears the roof. */
  private updateRumble(dt: number): void {
    const k = this.rumble();
    this.dustCarry += T.DUST_PER_SECOND * k * dt;
    const view = this.cameras.main.worldView;
    while (this.dustCarry >= 1) {
      this.dustCarry -= 1;
      const size = Phaser.Math.FloatBetween(2, 4 + 6 * k);
      this.debris.add(Phaser.Math.FloatBetween(this.geom.shaftLeft, this.geom.shaftRight), view.top - 10, size, size);
    }
  }

  /** 0 until the crack passes RUMBLE_START, rising to 1 at the roof. */
  private rumble(): number {
    if (this.state === 'crushed') return 1;
    const k = clamp((this.progress() - T.RUMBLE_START) / Math.max(0.001, 1 - T.RUMBLE_START), 0, 1);
    return k * k;
  }

  private reachRoof(): void {
    this.state = 'won';
    this.py = this.geom.roofY;
    this.log.timeUsed = this.elapsed;
    this.log.result = 'roof';
    const helped = this.log.helped.map((i) => this.level.strangers[i]!);
    const data: FallStart = {
      origin: 'climb',
      level: this.level.id,
      catchers: helped.map((d) => strangerCatcher(d, this.level.catcherReach)),
      strangers: [...this.log.helped],
      startX: this.px,
      camY: this.camY,
      crackProgress: this.progress(),
      // The fall saves the whole run to the playtest log when it lands (hand-played level runs only).
      run: this.autopiloted || this.tut ? undefined : this.pendingRun(),
    };
    this.scene.start('Fall', data);
  }

  /** This run so far, for the playtest log: the level, who was helped and how long each took. */
  private pendingRun(): PendingRun {
    return {
      level: this.level.number,
      helped: this.log.helped.map((i) => {
        const d = this.level.strangers[i]!;
        return { floor: d.floor, type: d.type, secs: +(this.log.helpSecs[i] ?? 0).toFixed(1) };
      }),
      timeUsed: this.elapsed,
      limit: this.realLimit(),
    };
  }

  /** The crack reached the roof first: the tower comes down on you. There is no fall. */
  private crush(): void {
    this.state = 'crushed';
    this.elapsed = this.timeLimit();
    this.log.timeUsed = this.elapsed;
    this.log.result = 'crushed';
    if (!this.autopiloted && !this.tut) {
      recordRun({ mode: currentMode(T.CATCH_MODE), ...this.pendingRun(), outcome: 'crushed', landing: null, caught: 0 });
      recordFail(this.level.number);
    }
    this.helping = null;
    this.vx = 0;
    this.crushElapsed = 0;
    audio.cutMusic();
    audio.sfx('crushed');
    audio.sfx('crushedBoom', { delay: 0.12 });
    if (shakeScale() > 0) this.cameras.main.shake(T.CRUSH_MS, Math.min(0.02, T.SHAKE_MAX) * shakeScale(), true);
    const { width: W, height: H } = GAME_SIZE;
    this.crushTint = this.add.rectangle(0, 0, W, H, PALETTE.ink, 1).setOrigin(0).setScrollFactor(0).setDepth(25).setAlpha(0);
    this.tweens.add({ targets: this.crushTint, alpha: 0.45, duration: T.CRUSH_MS, ease: 'Quad.In' });
  }

  private updateCrush(dt: number): void {
    const before = this.crushElapsed;
    this.crushElapsed += dt * 1000;
    const view = this.cameras.main.worldView;
    if (this.crushElapsed < T.CRUSH_MS) this.dustCarry += T.CRUSH_DEBRIS_PER_SECOND * dt;
    while (this.dustCarry >= 1) {
      this.dustCarry -= 1;
      const size = Phaser.Math.FloatBetween(T.DEBRIS_MIN_SIZE, T.DEBRIS_MAX_SIZE * 1.5);
      const x = Phaser.Math.FloatBetween(0, GAME_SIZE.width);
      this.debris.add(x, view.top - size, size, size * Phaser.Math.FloatBetween(0.5, 1.2), Phaser.Math.FloatBetween(-60, 60), Phaser.Math.FloatBetween(0, 300));
    }
    // You get flattened under it.
    this.flatten = 1 - 0.6 * clamp(this.crushElapsed / (T.CRUSH_MS * 0.5), 0, 1);
    const showAt = T.CRUSH_MS * 0.55;
    if (before < showAt && this.crushElapsed >= showAt) this.showFail();
  }

  private showFail(): void {
    const { width: W, height: H } = GAME_SIZE;
    if (flashesOn()) {
      const flash = this.add.rectangle(0, 0, W, H, resultColor('fail'), 1).setOrigin(0).setScrollFactor(0).setDepth(30);
      flash.alpha = T.RESULT_FLASH_ALPHA;
      this.tweens.add({ targets: flash, alpha: 0, duration: T.RESULT_FLASH_MS, ease: 'Quad.Out', onComplete: () => flash.destroy() });
    }
    const g = this.add.graphics().setScrollFactor(0).setDepth(31).setPosition(W / 2, H * 0.36);
    this.resultGfx = g;
    drawResult(g, 'fail', 70, this.boil.frame);
    g.setScale(0);
    this.tweens.add({ targets: g, scale: 1, duration: 260, ease: 'Back.Out' });
    // No stars: three empty slots above the shape.
    if (!this.tut) this.starRow = new StarRow(this, 0, W / 2, H * 0.36 - 118, 200);
    // Everyone you helped never got to catch you: outlines. Everyone else: faint.
    const helped = new Set(this.log.helped);
    this.helperRow = new HelperRow(
      this,
      this.level.strangers.map((d, i) => ({ type: d.type, status: helped.has(i) ? 'missed' : 'unhelped' })),
      W / 2,
      H * 0.36 + 150,
      300,
    );
    this.menu = new Menu(
      this,
      [
        { label: 'Retry', shortcut: { code: 'KeyR', cap: 'R' }, onPick: () => this.scene.restart() },
        { label: 'Home', shortcut: { code: 'Escape', cap: 'ESC' }, onPick: () => goHome(this) },
      ],
      { x: W / 2, y: H * 0.36 + 270, layout: 'column', width: 250, gap: 14, delayMs: 500 },
    );
  }

  // ---------------------------------------------------------------- visuals

  private updatePlayerVisual(): void {
    const moving = this.ladder !== null ? 0.5 : Math.abs(this.vx) / T.WALK_SPEED;
    const bob = Math.sin(this.walkPhase) * 0.05 * moving;
    const sy = Math.max(0.15, (1 + bob) * this.flatten);
    this.player.root.setPosition(this.px + (this.ladder !== null ? Math.sin(this.walkPhase * 0.5) * 2 : 0), this.py);
    this.player.root.setScale(1 / sy, sy);
    if (this.helping) this.player.setLook(Math.sign(this.helping.x - this.px) * 100, 0);
    else if (this.ladder !== null) this.player.setLook(0, -100);
    else this.player.setLook(this.vx, 0);
    // The pose: climbing, carrying the loaf overhead, walking (two frames) or standing; flattened when crushed.
    const step = (Math.floor(this.walkPhase / Math.PI) % 2) as 0 | 1;
    const walking = this.ladder === null && Math.abs(this.vx) > 30;
    if (this.state === 'crushed') this.player.setPose('squash', { hurt: true });
    else if (this.ladder !== null) this.player.setPose('climb', { step });
    else if (this.carrying()) this.player.setPose('carry', { step, walking });
    else this.player.setPose(walking ? 'walk' : 'stand', { step, walking });
  }

  /** Where the camera wants to be: above the player, but never higher than the fall's opening shot. */
  private cameraTarget(): number {
    const opening = this.geom.roofY + GAME_SIZE.height * 0.18;
    return Math.max(opening, this.py - T.PLAYER_HEIGHT / 2 - T.CLIMB_CAMERA_LEAD);
  }

  private updateCamera(dt: number): void {
    const cam = this.cameras.main;
    if (this.state === 'climbing' && this.introMs === null) {
      this.camY += (this.cameraTarget() - this.camY) * (1 - Math.exp(-T.CAMERA_LERP * dt));
    }
    // Tremble: a small random offset that grows as the crack nears the roof.
    const k = this.state === 'climbing' ? this.rumble() * T.RUMBLE_MAX * shakeScale() : 0;
    const ox = (Math.random() * 2 - 1) * k * GAME_SIZE.width;
    const oy = (Math.random() * 2 - 1) * k * GAME_SIZE.height;
    cam.centerOn(GAME_SIZE.width / 2 + ox, this.camY + oy);
  }

  /** Line boil, culling, crack and debris drawing, and the riso pass. Runs on wall time. */
  private updateLook(wallDt: number): void {
    const boiled = this.boil.tick(wallDt);
    const frame = this.boil.frame;
    const view = this.cameras.main.worldView;
    this.tower.update(view, frame, boiled);
    if (boiled) {
      this.player.redraw(frame);
      for (const s of this.strangers) {
        const y = s.view.root.y;
        const visible = y > view.top - 80 && y < view.bottom + 120;
        s.view.root.setVisible(visible);
        if (visible) s.view.redraw(frame);
        if (s.breadView?.root.visible) s.breadView.redraw(frame);
      }
      if (this.resultGfx) drawResult(this.resultGfx, 'fail', 70, frame);
    }
    this.crack.draw(this.progress(), view, frame);
    this.debris.draw(frame, view);
    this.particles.draw();
    this.glow.draw(view, frame, this.time.now / 1000, 0);
    this.updateHints(wallDt, frame);
    const g = this.geom;
    // The tutorial shows the race only once the crack has appeared.
    const gaugeOn = this.introMs === null && (!this.tut || this.tut.step === 'hurry');
    this.gauge.update(wallDt, gaugeOn, (g.groundY - this.py) / (g.groundY - g.roofY), this.progress(), frame);
    this.helperRow?.update(wallDt * 1000, frame);
    this.starRow?.update(wallDt * 1000, frame);
    this.caption?.update(wallDt, frame);
    this.menu?.update(wallDt, frame);
    this.skipMenu?.update(wallDt, frame);
    this.updateCards(wallDt, frame, boiled);
    this.muteBadge.update(wallDt, frame);
    this.drawHitboxes(view);
    this.riso = syncRisoPass(this, this.riso, frame);
  }

  /** HITBOX_OUTLINE_ON: the player's box and every window box, over the art. */
  private drawHitboxes(view: Phaser.Geom.Rectangle): void {
    const g = this.hitboxGfx.clear();
    if (!T.HITBOX_OUTLINE_ON) return;
    for (const [x, y, w, h] of this.tower.windowBoxesNear(view)) strokeHitbox(g, x, y, w, h);
    strokeHitbox(g, this.px - T.PLAYER_WIDTH / 2, this.py - T.PLAYER_HEIGHT, T.PLAYER_WIDTH, T.PLAYER_HEIGHT);
  }

  // ---------------------------------------------------------------- debug overlay (dev only)

  private createOverlay(): void {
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
    if (!this.overlayText) return;
    this.overlayText.setVisible(debugState.visible);
    if (!debugState.visible) return;
    const lines = [
      this.tut ? `tutorial climb, step ${this.tut.step}` : `level ${this.level.number} climb  (C skips to a test fall)`,
      `time  ${this.elapsed.toFixed(1)} / ${this.realLimit().toFixed(1)}s  crack ${(this.progress() * 100).toFixed(0)}%${this.assist > 0 ? `  (assist ${Math.round(this.assist * 100)}% slower)` : ''}`,
      `helped ${this.log.helped.length} / ${this.strangers.length}`,
      `floor ${this.floor}${this.ladder !== null ? ' (ladder)' : ''}`,
      `fall mode ${CATCH_MODE_LABELS[currentMode(T.CATCH_MODE)]} (M)`,
      `state ${this.state}${this.started ? '' : ' (clock waits for a key)'}`,
    ];
    this.overlayText.setText(lines.join('\n'));
  }
}
