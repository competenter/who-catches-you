import type Phaser from 'phaser';
import { TUNING } from '../tuning';
import { getLevel, LEVEL_COUNT, type LevelId } from '../levels';
import { CatchMode, currentMode, type CatchModeId } from '../catchModes';
import { finishTutorial, resetOnboarding, session } from '../onboarding';
import { InsideCard } from '../look/InsideCard';
import { CharacterCard } from '../look/CharacterCard';
import { wipeBusy } from '../look/Wipe';
import { recordStars } from '../progress';
import { loadRuns, type PlaytestRun } from '../playtest/log';
import type { ClimbScene, ClimbInput } from '../scenes/ClimbScene';
import type { FallScene } from '../scenes/FallScene';
import { ClimbBot, SKILLS, timeToFall, type SkillName } from './autopilot';
import { activeSceneKey, goToScene } from './sceneSwitch';

/**
 * Dev-only soak test. Plays the whole game the way a person would, through synthetic key presses
 * (so every run counts as hand-played: cards, the opening pan, menus, the playtest log, stars and
 * the quiet assist all take part), with random choices and random interruptions: Escape, R and
 * Tab at random moments in the climb, the fall, cards, the pan, the story and the result menus.
 *
 * It checks, as it goes: console errors (collected by the runner), a scene that stops changing
 * (stuck or softlocked), and the playtest log (exactly one entry per finished level run, none
 * for abandoned runs, tutorial runs or replays, with the right level, mode, outcome, helps and
 * catches).
 *
 * scripts/soak.ts runs it in headless Chromium with a fast-forwarded clock:
 *   node scripts/soak.ts --runs 240 --pages 4
 * From the console (real time): __soak.begin({ seed: 1, runs: 10 }); __soak.status()
 */

const KEYS: Record<string, [key: string, keyCode: number]> = {
  ArrowLeft: ['ArrowLeft', 37],
  ArrowUp: ['ArrowUp', 38],
  ArrowRight: ['ArrowRight', 39],
  ArrowDown: ['ArrowDown', 40],
  KeyE: ['e', 69],
  Space: [' ', 32],
  Escape: ['Escape', 27],
  KeyR: ['r', 82],
  Enter: ['Enter', 13],
  Tab: ['Tab', 9],
  KeyM: ['m', 77],
  KeyA: ['a', 65],
  KeyD: ['d', 68],
  KeyW: ['w', 87],
  KeyS: ['s', 83],
  KeyN: ['n', 78],
};

const FRAME_MS = 1000 / 60;

export interface SoakIssue {
  kind: 'stuck' | 'log' | 'error' | 'bot' | 'card';
  run: number;
  detail: string;
  /** Recent driver events, newest last. */
  trace: string[];
}

export interface SoakStatus {
  runs: number;
  done: boolean;
  issues: SoakIssue[];
  /** Run outcomes: crushed, soft, rough, fail, abandoned (escape/R/tab), and per level and mode. */
  tally: Record<string, number>;
  logEntries: number;
}

interface RunRecord {
  id: number;
  level: LevelId;
  tutorial: boolean;
  skill: SkillName;
  plan: Set<number>;
  /** Interruption planned for this run. */
  climbInterrupt: { key: 'Escape' | 'KeyR' | 'HoldR' | 'Tab' | 'KeyM' | null; atSec: number };
  /** slow: atSec counts from the start of the falling itself (wall time), to land inside the slow first fall. */
  fallInterrupt: { key: 'Escape' | 'KeyR' | 'KeyM' | 'blur' | 'Tab' | null; atSec: number; slow?: boolean };
  logBefore: number;
  /** Entries this run should have added once it ends. */
  expectLogged: number;
  outcome: string | null;
  bot: ClimbBot;
  climbSecs: number;
  fallSecs: number;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Private scene state the driver needs to look at (TypeScript privacy only). */
interface PausePeek {
  root: { scaleX: number };
  menu: { buttons: { x: number; y: number }[] };
}
interface MenuPeek {
  picking: boolean;
  dead: boolean;
}
interface CardPeek {
  closed: boolean;
  done: boolean;
  elapsedMs: number;
  type?: string;
}
interface ClimbPeek {
  pause?: PausePeek;
  card?: CardPeek;
  cardQueue: unknown[];
  skipMenu?: MenuPeek;
  strangers: { helped: boolean; hits: number; ring?: { progress: number }; bread?: { state: string } }[];
  px: number;
  py: number;
  vx: number;
  ladder: number | null;
  elapsed: number;
  cardUp(): boolean;
  introMs: number | null;
  menu?: unknown;
  tut: { step: string } | null;
  level: { id: LevelId; number: number };
  realLimit(): number;
}
interface FallPeek {
  pause?: PausePeek;
  skipMenu?: MenuPeek;
  menu?: unknown;
  start: { origin?: string; level?: LevelId; run?: unknown };
  level: { id: LevelId; number: number };
  tutorial: boolean;
  mode: CatchModeId;
  catchCount: number;
  fallWallMs: number;
}

/** How the driver puts a card away. */
type CardStyle = 'tap' | 'click' | 'held' | 'early' | 'escape' | 'blur' | 'tab' | 'mash';
/** Keys that put a card away (anything but backtick, N, Tab and Escape). */
const CLOSE_KEYS = ['Enter', 'KeyE', 'ArrowUp', 'Space', 'KeyD', 'KeyW', 'ArrowLeft'];

class SoakDriver {
  private random: () => number = Math.random;
  private targetRuns = 0;
  private runCount = 0;
  private issues: SoakIssue[] = [];
  private tally: Record<string, number> = {};
  private trace: string[] = [];
  private active = false;

  private held = new Set<string>();
  /** Keys pressed this frame, released on the next. */
  private tapped: string[] = [];

  private sceneKey: string | undefined;
  /** Identity of the running climb/fall (their log objects are replaced on every create). */
  private climbLog: unknown = null;
  private fallLog: unknown = null;
  private run: RunRecord | null = null;
  private lastClimbState = '';
  private lastFallState = '';

  /** Seconds (virtual) since the scene last showed visible change, for the stuck check. */
  private stillSecs = 0;
  private signature = '';
  /** Seconds in the current scene, and until the next menu/home action is tried. */
  private sceneSecs = 0;
  private actAt = 0;
  private releaseFrames = 0;
  /** Pause card: seconds it has been up, when to act next, and keys still to press. */
  private pauseSecs = 0;
  private pauseActAt = 0.5;
  private pauseQueue: string[] = [];
  /** Home page: towers still to walk left before picking one (null: decide on the next visit). */
  private homeSteps: number | null = null;

  /** A mouse button pressed this frame (released on the next), at these client coordinates. */
  private mouseDown: { clientX: number; clientY: number } | null = null;
  private tapCount = 0;
  /** Issues already raised this run, so a broken state isn't reported every frame. */
  private flagged = new Set<string>();

  // Cards over the climb: how the current one gets put away, and the checks around it.
  private cardRef: CardPeek | undefined;
  private cardStyle: CardStyle = 'tap';
  private cardSecs = 0;
  private cardActAt = 0;
  private earlyTapped = false;
  private closeSeen = false;
  /** Seconds to keep holding the keys after a 'held' close, before letting go. */
  private heldAfterClose = 0;
  private mashQueue: string[] = [];
  /** Card kinds shown in the current climb: one shown twice is a card reopening. */
  private cardKinds: string[] = [];
  /** An early press on a card that hadn't armed yet: the card must still be up a moment later. */
  private earlyCheck: { card: CardPeek; frames: number } | null = null;
  /**
   * After a card closes: the keys held then and what the climb looked like. While only those
   * keys stay down (and nothing new is pressed) the player must not move, climb or help.
   */
  private postClose: { held: Set<string>; sig: string; frames: number; taps: number } | null = null;
  private prevClimb: { log: unknown; frozen: boolean; px: number; py: number; elapsed: number; camY: number; state: string } | null = null;
  private framesSinceFrozen = 99;
  /** Frames since the opening pan ended (skipping it eases the camera down quickly, on purpose). */
  private framesSinceIntro = 99;
  /** A click on a pause card button: that card must be gone within a moment. */
  private pauseClick: { scene: Phaser.Scene; card: unknown; frames: number } | null = null;
  /** Frames left to see the tutorial's Skip button act after a Tab. */
  private skipCheck = 0;
  /** The Skip button acted: the next climb must be level 1. */
  private expectLevel1 = false;
  /** R held down (with key repeats): the climbs seen meanwhile. */
  private rHold: { frames: number; logs: Set<unknown> } | null = null;
  /** Click to start (home page, story): blurred, then clicked; the click must not reach the page. */
  private gateTest: { phase: 'up' | 'clicked'; frames: number; panel: number } | null = null;

  constructor(private readonly game: Phaser.Game) {
    game.events.on('prestep', () => this.frame());
  }

  begin(opts: { seed?: number; runs?: number } = {}): void {
    this.random = rng(opts.seed ?? 1);
    this.targetRuns = opts.runs ?? 50;
    this.runCount = 0;
    this.issues = [];
    this.tally = {};
    this.trace = [];
    this.run = null;
    this.active = true;
    this.newProfile();
  }

  status(): SoakStatus {
    return { runs: this.runCount, done: !this.active, issues: this.issues, tally: this.tally, logEntries: loadRuns().length };
  }

  // ---------------------------------------------------------------- keys

  private fire(type: 'keydown' | 'keyup', code: string, repeat = false): void {
    const [key, keyCode] = KEYS[code] ?? [code, 0];
    const e = new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true, repeat });
    Object.defineProperty(e, 'keyCode', { get: () => keyCode });
    Object.defineProperty(e, 'which', { get: () => keyCode });
    window.dispatchEvent(e);
  }

  /** Hold exactly these keys (presses and releases the difference). */
  private hold(codes: string[]): void {
    const want = new Set(codes);
    for (const c of this.held) if (!want.has(c)) this.fire('keyup', c);
    for (const c of want) if (!this.held.has(c)) this.fire('keydown', c);
    this.held = want;
  }

  /** Press a key now and release it on the next frame. */
  private tap(code: string): void {
    if (this.held.has(code)) {
      this.fire('keyup', code);
      this.held.delete(code);
    }
    this.fire('keydown', code);
    this.tapped.push(code);
    this.tapCount++;
    this.note(`tap ${code}`);
  }

  /** Click at a point in game coordinates (released on the next frame). */
  private click(x: number, y: number): void {
    const canvas = this.game.canvas;
    const r = canvas.getBoundingClientRect();
    const clientX = r.left + (x * r.width) / this.game.scale.width;
    const clientY = r.top + (y * r.height) / this.game.scale.height;
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX, clientY, button: 0, buttons: 1, bubbles: true, cancelable: true }));
    this.mouseDown = { clientX, clientY };
    this.tapCount++;
    this.note(`click ${Math.round(x)},${Math.round(y)}`);
  }

  private releaseMouse(): void {
    if (!this.mouseDown) return;
    this.game.canvas.dispatchEvent(new MouseEvent('mouseup', { ...this.mouseDown, button: 0, buttons: 0, bubbles: true, cancelable: true }));
    this.mouseDown = null;
  }

  /** Raise an issue once per run for each key. */
  private flag(key: string, detail: string): void {
    if (this.flagged.has(key)) return;
    this.flagged.add(key);
    this.issue('card', detail);
  }

  private count(k: string): void {
    this.tally[k] = (this.tally[k] ?? 0) + 1;
  }

  private note(s: string): void {
    this.trace.push(`[run ${this.runCount}] ${this.sceneKey ?? '-'} ${s}`);
    if (this.trace.length > 40) this.trace.shift();
  }

  private issue(kind: SoakIssue['kind'], detail: string): void {
    this.issues.push({ kind, run: this.runCount, detail, trace: [...this.trace] });
    this.note(`ISSUE ${kind}: ${detail}`);
  }

  private pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.random() * list.length)]!;
  }

  // ---------------------------------------------------------------- profiles

  /** A fresh player (everything reset), a returning one (all open), or carry on as is. */
  private newProfile(): void {
    const r = this.random();
    if (r < 0.25) {
      resetOnboarding();
      this.note('profile: fresh player');
    } else if (r < 0.4) {
      // Skipped the tutorial: met nobody, so the levels show character cards (two at once on some floors).
      resetOnboarding();
      finishTutorial();
      this.note('profile: skipped the tutorial');
    } else if (r < 0.7) {
      if (this.random() < 0.5) resetOnboarding(); // and has never seen a character card
      finishTutorial();
      for (let l = 1; l <= LEVEL_COUNT; l++) recordStars(l, 1);
      this.note('profile: returning player, all levels open');
    } else {
      this.note('profile: unchanged');
    }
    this.hold([]);
    goToScene(this.game, 'Home');
  }

  // ---------------------------------------------------------------- frame

  private frame(): void {
    for (const c of this.tapped) {
      this.fire('keyup', c);
      this.held.delete(c);
    }
    this.tapped = [];
    this.releaseMouse();
    if (!this.active) return;
    const dt = FRAME_MS / 1000;
    const key = activeSceneKey(this.game);
    if (key !== this.sceneKey) {
      this.note(`scene -> ${key}`);
      if (this.expectLevel1 && key !== undefined && key !== 'Climb') {
        this.issue('card', `the tutorial's Skip acted but the game went to ${key} instead of level 1`);
        this.expectLevel1 = false;
      }
      this.gateTest = null;
      this.sceneKey = key;
      this.sceneSecs = 0;
      this.actAt = 0.3 + this.random() * 1.5;
      if (key === 'Home') this.homeSteps = null;
    }
    this.sceneSecs += dt;
    try {
      this.everyFrame();
      if (key === 'Climb') this.climb(this.game.scene.getScene('Climb') as ClimbScene, dt);
      else this.leaveClimbCheck();
      if (key === 'Fall') this.fall(this.game.scene.getScene('Fall') as FallScene, dt);
      if (key === 'Home') this.home();
      if (key === 'Story') this.story();
    } catch (e) {
      this.issue('bot', `driver threw: ${String(e)}`);
    }
    this.stuckCheck(key, dt);
  }

  /** Checks and actions in every scene. */
  private everyFrame(): void {
    const key = this.sceneKey;
    // Keys and clicks while a page wipe runs: they must not leave a stuck scene, a lost skip or an error.
    if (wipeBusy(this.game.scene.getScene('Home')) && this.random() < 0.05) {
      this.count('input during wipe');
      if (this.random() < 0.25) this.click(40 + this.random() * 460, 100 + this.random() * 800);
      else this.tap(this.pick(['Escape', 'KeyR', 'KeyE', 'Space', 'Enter', 'Tab', 'ArrowUp', 'ArrowRight']));
    }
    const pc = this.pauseClick;
    if (pc && ++pc.frames > 40) {
      this.pauseClick = null;
      if (pc.scene.sys.isActive() && (pc.scene as unknown as { pause?: unknown }).pause === pc.card) this.issue('card', 'a click on a pause card button did nothing');
    }
    if (this.skipCheck > 0) {
      this.skipCheck--;
      const scene = key === 'Climb' || key === 'Fall' ? this.game.scene.getScene(key) : null;
      const skip = (scene as unknown as { skipMenu?: MenuPeek } | null)?.skipMenu;
      if (skip && (skip.picking || skip.dead)) {
        this.expectLevel1 = true;
        this.skipCheck = 0;
        this.note('skip is acting: level 1 must come next');
      }
    }
    const h = this.rHold;
    if (h) {
      h.frames++;
      if (key === 'Climb') h.logs.add((this.game.scene.getScene('Climb') as ClimbScene).log);
      if (h.frames < 24) {
        if (h.frames % 2 === 0) this.fire('keydown', 'KeyR', true);
      } else {
        this.fire('keyup', 'KeyR');
        this.rHold = null;
        if (h.logs.size > 2) this.issue('card', `holding R restarted the climb ${h.logs.size - 1} times`);
      }
    }
  }

  private stuckCheck(key: string | undefined, dt: number): void {
    let sig = key ?? 'none';
    const climb = this.game.scene.getScene('Climb') as ClimbScene;
    const fall = this.game.scene.getScene('Fall') as FallScene;
    if (key === 'Climb') {
      const v = climb.autopilotView();
      sig += `|${climb.state}|${v.floor}|${Math.round(v.px / 6)}|${v.strangers.filter((s) => s.helped).length}`;
    } else if (key === 'Fall') {
      const v = fall.autopilotView();
      sig += `|${v.state}|${Math.round(v.py / 10)}`;
    }
    sig += `|${this.sceneSecs < dt * 1.5 ? Math.random() : ''}`; // a new scene always counts as change
    if (sig !== this.signature) {
      this.signature = sig;
      this.stillSecs = 0;
      return;
    }
    this.stillSecs += dt;
    // Result menus and the home page wait for the driver, which acts within a few seconds.
    if (this.stillSecs > 45) {
      this.issue('stuck', `no change for 45 s in ${sig}`);
      this.stillSecs = 0;
      this.recover();
    }
  }

  /** After a stuck state: go home and carry on (the run is abandoned). */
  private recover(): void {
    this.finishRun('abandoned (recovered)');
    this.hold([]);
    goToScene(this.game, 'Home');
  }

  // ---------------------------------------------------------------- runs

  private startRun(climb: ClimbScene): void {
    this.finishRun('abandoned');
    if (this.runCount >= this.targetRuns) {
      this.active = false;
      this.hold([]);
      this.note('done');
      return;
    }
    this.runCount++;
    this.flagged = new Set();
    if (this.runCount % 30 === 0) {
      // Now and then a different kind of player.
      this.newProfile();
      return;
    }
    const peek = climb as unknown as ClimbPeek;
    const level = peek.level.id;
    const tutorial = level === 'tutorial';
    // Both catch modes the levels may ship with: A held and B momentum.
    TUNING.CATCH_MODE = this.random() < 0.5 ? CatchMode.Held : CatchMode.Momentum;
    const skill = this.pick<SkillName>(['best', 'skilled', 'average']);
    const lv = getLevel(level);
    const plan = new Set<number>();
    if (tutorial) lv.strangers.forEach((_, i) => plan.add(i));
    else {
      const want = Math.floor(this.random() * Math.min(9, lv.strangers.length + 1));
      const order = lv.strangers.map((_, i) => i).sort(() => this.random() - 0.5);
      order.slice(0, want).forEach((i) => plan.add(i));
    }
    const r = this.random();
    const limit = peek.realLimit();
    const ci: RunRecord['climbInterrupt'] =
      r < 0.12 ? { key: 'Escape', atSec: this.random() * limit * 0.8 }
      : r < 0.2 ? { key: 'KeyR', atSec: this.random() * limit * 0.8 }
      : r < 0.24 ? { key: 'HoldR', atSec: this.random() * limit * 0.8 }
      : r < 0.3 && tutorial ? { key: 'Tab', atSec: this.random() * 20 }
      : r < 0.34 ? { key: 'KeyM', atSec: this.random() * limit * 0.5 }
      : { key: null, atSec: 0 };
    const f = this.random();
    let fi: RunRecord['fallInterrupt'] =
      f < 0.1 ? { key: 'Escape', atSec: this.random() * 5 } : f < 0.2 ? { key: 'KeyR', atSec: this.random() * 5 } : f < 0.24 ? { key: 'KeyM', atSec: this.random() * 4 } : f < 0.27 ? { key: 'blur', atSec: this.random() * 4 } : { key: null, atSec: 0 };
    if (tutorial && this.random() < 0.08) fi = { key: 'Tab', atSec: this.random() * 3 };
    // Now and then this run's fall gets the slow first fall again (it plays once per page load),
    // usually with a pause in the middle of it, where the camera is zoomed out.
    if (!tutorial && this.random() < 0.25) {
      session.slowFallPlayed = false;
      const g = this.random();
      if (g < 0.6) fi = { key: g < 0.5 ? 'Escape' : 'blur', atSec: this.random() * 1.2, slow: true };
      this.count('slow fall');
    }
    this.run = {
      id: this.runCount,
      level,
      tutorial,
      skill,
      plan,
      climbInterrupt: ci,
      fallInterrupt: fi,
      logBefore: loadRuns().length,
      expectLogged: 0,
      outcome: null,
      bot: new ClimbBot(plan, SKILLS[skill], Math.floor(this.random() * 1e6)),
      climbSecs: 0,
      fallSecs: 0,
    };
    this.note(`run ${this.runCount}: level ${String(level)} mode ${TUNING.CATCH_MODE} skill ${skill} plan [${[...plan].join(',')}] climb-int ${ci.key ?? '-'}@${ci.atSec.toFixed(1)} fall-int ${fi.key ?? '-'}@${fi.atSec.toFixed(1)}`);
  }

  /** Close the current run: count its outcome and check the playtest log got exactly what it should. */
  private finishRun(fallback: string): void {
    const run = this.run;
    if (!run) return;
    this.run = null;
    const outcome = run.outcome ?? fallback;
    const label = run.tutorial ? 'tutorial' : `L${String(run.level)}`;
    for (const k of [outcome.split(' ')[0]!, `${label}:${outcome.split(' ')[0]!}`]) this.tally[k] = (this.tally[k] ?? 0) + 1;
    const added = loadRuns().length - run.logBefore;
    if (added !== run.expectLogged) this.issue('log', `run ${run.id} (${label}, ${outcome}) added ${added} playtest entries, expected ${run.expectLogged}`);
  }

  /** Check the newest playtest entry against what the game just did. */
  private checkEntry(run: RunRecord, expect: Partial<PlaytestRun> & { helped?: never }, helpedCount: number): void {
    const runs = loadRuns();
    const added = runs.length - run.logBefore;
    run.expectLogged = run.tutorial ? 0 : 1;
    if (run.tutorial) {
      if (added !== 0) this.issue('log', `tutorial run logged ${added} entries`);
      return;
    }
    if (added !== 1) {
      this.issue('log', `run ${run.id} ended (${String(expect.outcome)}) with ${added} new entries, expected 1`);
      return;
    }
    const e = runs[runs.length - 1]!;
    const wrong: string[] = [];
    if (e.level !== run.level) wrong.push(`level ${e.level} != ${String(run.level)}`);
    if (e.outcome !== expect.outcome) wrong.push(`outcome ${e.outcome} != ${String(expect.outcome)}`);
    if (expect.mode !== undefined && e.mode !== expect.mode) wrong.push(`mode ${e.mode} != ${expect.mode}`);
    if (e.helped.length !== helpedCount) wrong.push(`helped ${e.helped.length} != ${helpedCount}`);
    if (expect.caught !== undefined && e.caught !== expect.caught) wrong.push(`caught ${e.caught} != ${expect.caught}`);
    if (expect.limit !== undefined && Math.abs(e.limit - expect.limit) > 0.01) wrong.push(`limit ${e.limit} != ${expect.limit}`);
    if (!(e.timeUsed >= 0) || e.timeUsed > e.limit + 0.05) wrong.push(`timeUsed ${e.timeUsed} outside 0..limit ${e.limit}`);
    if (e.outcome === 'crushed' ? e.landing !== null : typeof e.landing !== 'number') wrong.push(`landing ${String(e.landing)}`);
    if (e.helped.some((h) => !(typeof h.secs === 'number' && h.secs >= 0))) wrong.push('a help time is missing');
    if (wrong.length) this.issue('log', `run ${run.id} entry wrong: ${wrong.join('; ')}`);
  }

  // ---------------------------------------------------------------- climb

  private leaveClimbCheck(): void {
    this.climbLog = this.sceneKey === 'Climb' ? this.climbLog : null;
  }

  private climb(s: ClimbScene, dt: number): void {
    const peek = s as unknown as ClimbPeek;
    if (s.log !== this.climbLog) {
      if (this.expectLevel1) {
        this.expectLevel1 = false;
        if (peek.level.id !== 1) this.issue('card', `the tutorial's Skip acted but level ${String(peek.level.id)} started instead of level 1`);
      }
      this.climbLog = s.log;
      this.lastClimbState = '';
      this.cardKinds = [];
      this.cardRef = undefined;
      this.postClose = null;
      this.prevClimb = null;
      this.heldAfterClose = 0;
      this.mashQueue = [];
      this.hold([]);
      this.startRun(s);
      if (!this.active || !s.sys.isActive()) return;
    }
    this.climbChecks(s, peek);
    const run = this.run;
    if (!run) return;
    if (peek.pause) {
      this.pauseMenu(run, s, peek.pause);
      return;
    }
    if (this.pauseSecs > 0) this.resetPauseTimer();
    if (s.state !== this.lastClimbState) {
      this.lastClimbState = s.state;
      this.note(`climb state ${s.state} (t ${s.autopilotView().elapsed.toFixed(1)}, helped ${s.log.helped.length})`);
      if (s.state === 'crushed') {
        run.outcome = 'crushed';
        this.checkEntry(run, { outcome: 'crushed', mode: currentMode(TUNING.CATCH_MODE), limit: peek.realLimit() }, s.log.helped.length);
        this.actAt = this.sceneSecs + 1.2 + this.random() * 2;
      }
    }
    if (s.state === 'crushed') {
      this.hold([]);
      this.resultMenu(['KeyR', 'Escape', 'Enter', 'Enter', 'ArrowDown']);
      return;
    }
    if (s.state !== 'climbing') {
      this.hold([]);
      return;
    }

    if (this.cards(peek, run, dt)) {
      this.releaseFrames = 2;
      return;
    }
    // The opening pan: sometimes watch it, sometimes skip it.
    if (peek.introMs !== null) {
      this.hold([]);
      if (this.random() < 0.01) this.tap(this.random() < 0.05 ? 'Escape' : this.pick(['ArrowRight', 'KeyE', 'Space']));
      else if (this.random() < 0.002) this.click(270, 480);
      this.releaseFrames = 2;
      return;
    }
    if (this.releaseFrames > 0) {
      this.releaseFrames--;
      this.hold([]);
      return;
    }

    run.climbSecs += dt;
    const ci = run.climbInterrupt;
    if (ci.key && run.climbSecs >= ci.atSec && !this.rHold) {
      const key = ci.key;
      ci.key = null;
      this.hold([]);
      if (key === 'KeyR' || key === 'HoldR') run.outcome = 'abandoned (restart)';
      if (key === 'Tab') {
        run.outcome = 'abandoned (skip tutorial)';
        this.skipCheck = 3;
      }
      if (key === 'HoldR') {
        // Held down with the browser's key repeats: it must restart once, not again and again.
        this.count('hold R');
        this.note('hold R');
        this.fire('keydown', 'KeyR');
        this.rHold = { frames: 0, logs: new Set([s.log]) };
        return;
      }
      // Escape opens the pause card; what happens next is picked there.
      this.tap(key);
      return;
    }
    // Now and then the tab or the itch.io iframe loses focus, which pauses the game.
    if (this.random() < 0.0004) {
      this.note('window blur');
      this.count('window blur');
      this.game.events.emit('blur');
      return;
    }
    const input: ClimbInput = run.bot.input(s);
    this.hold(this.botKeys(input, run));
  }

  private botKeys(input: ClimbInput, run: RunRecord): string[] {
    const keys: string[] = [];
    const alt = run.id % 2 === 0; // half the runs use WASD
    if (input.dir < 0) keys.push(alt ? 'KeyA' : 'ArrowLeft');
    if (input.dir > 0) keys.push(alt ? 'KeyD' : 'ArrowRight');
    if (input.up) keys.push(alt ? 'KeyW' : 'ArrowUp');
    if (input.down) keys.push(alt ? 'KeyS' : 'ArrowDown');
    if (input.help) keys.push(alt ? 'Space' : 'KeyE');
    return keys;
  }

  /**
   * Cards over the climb (who's inside, a character's card). Each new card gets a way of being put
   * away: a tap, a click, a key held from before it opened (then closed with another key and held
   * on after), a press before it has armed (must be ignored), Escape or a window blur (the pause
   * card over it), Tab (the tutorial's Skip) or a burst of taps. Returns true while the driver is
   * busy with a card, so the bot waits.
   */
  private cards(peek: ClimbPeek, run: RunRecord, dt: number): boolean {
    const card = peek.card;
    if (card && card !== this.cardRef && !card.closed) {
      this.cardRef = card;
      this.closeSeen = false;
      const obj = card as unknown;
      const kind = obj instanceof InsideCard ? 'inside' : obj instanceof CharacterCard ? `character ${card.type ?? '?'}` : 'card';
      if (this.cardKinds.includes(kind)) this.flag(`reopen ${kind}`, `the ${kind} card opened twice in one climb`);
      this.cardKinds.push(kind);
      const r = this.random();
      this.cardStyle =
        r < 0.24 ? 'tap'
        : r < 0.4 ? 'click'
        : r < 0.6 ? 'held'
        : r < 0.7 ? 'early'
        : r < 0.77 ? 'escape'
        : r < 0.81 ? 'blur'
        : r < 0.88 && peek.tut ? 'tab'
        : r < 0.95 ? 'mash'
        : 'tap';
      this.cardSecs = 0;
      this.cardActAt = 0.5 + this.random() * 0.9;
      this.earlyTapped = false;
      this.count(`card ${this.cardStyle}`);
      this.note(`card ${kind} up, will be put away by: ${this.cardStyle}`);
      // A card that opens while a key is held: if nothing is down yet, press one now (before it arms).
      if (this.cardStyle === 'held' && this.held.size === 0) this.hold([this.pick(['ArrowRight', 'ArrowUp', 'KeyE', 'KeyD', 'Space'])]);
    }
    if (this.mashQueue.length > 0) {
      this.tap(this.mashQueue.shift()!);
      return true;
    }
    if (!peek.cardUp()) {
      // After a 'held' close the keys stay down a little longer (they must do nothing), then let go.
      if (this.heldAfterClose > 0) {
        this.heldAfterClose -= dt;
        if (this.heldAfterClose <= 0) this.hold([]);
        return true;
      }
      return false;
    }
    if (this.cardStyle !== 'held') this.hold([]);
    // Between cards, or while one shrinks away: wait.
    if (!card || card.closed) return true;
    this.cardSecs += dt;
    if (this.cardStyle === 'early' && !this.earlyTapped && this.cardSecs > 0.05 + this.random() * 0.12) {
      this.earlyTapped = true;
      if (card.elapsedMs < 300) {
        this.earlyCheck = { card, frames: 0 };
        this.tap(this.pick(CLOSE_KEYS));
      }
      return true;
    }
    if (this.cardSecs < this.cardActAt) return true;
    this.cardActAt = this.cardSecs + 1.5; // try again later if it's still up
    const style = this.cardStyle;
    // A second try (the first opened the pause card, or the Skip didn't take) is a plain tap.
    this.cardStyle = style === 'held' ? 'held' : 'tap';
    switch (style) {
      case 'click':
        this.click(30 + this.random() * 480, 80 + this.random() * 820);
        break;
      case 'held': {
        // Close it with something that isn't held, and keep the held keys down afterwards.
        const free = CLOSE_KEYS.filter((k) => !this.held.has(k));
        if (this.random() < 0.3) this.click(270, 450);
        else this.tap(this.pick(free));
        this.heldAfterClose = 0.3 + this.random() * 0.7;
        break;
      }
      case 'escape':
        this.tap('Escape');
        break;
      case 'blur':
        this.note('window blur over a card');
        this.game.events.emit('blur');
        break;
      case 'tab':
        run.outcome ??= 'abandoned (skip tutorial)';
        this.skipCheck = 3;
        this.tap('Tab');
        break;
      case 'mash': {
        const k = this.pick(['KeyE', 'Space', 'ArrowUp']);
        this.tap(k);
        this.mashQueue = [k, k];
        break;
      }
      default:
        this.tap(this.pick(CLOSE_KEYS));
    }
    return true;
  }

  /** What the player has done so far: changes only when they move, climb or help. */
  private climbSig(peek: ClimbPeek): string {
    const st = peek.strangers;
    return [
      peek.px.toFixed(2),
      peek.py.toFixed(2),
      peek.ladder,
      st.reduce((n, x) => n + x.hits, 0),
      st.reduce((n, x) => n + (x.ring?.progress ?? 0), 0).toFixed(3),
      st.filter((x) => x.helped).length,
      st.filter((x) => x.bread?.state === 'held').length,
      st.filter((x) => x.bread?.state === 'carried').length,
    ].join('|');
  }

  /** Card and pause checks, every climb frame. */
  private climbChecks(s: ClimbScene, peek: ClimbPeek): void {
    const frozen = peek.cardUp() || peek.pause !== undefined;
    const camY = s.cameras.main.scrollY;
    const prev = this.prevClimb;
    const same = prev !== null && prev.log === s.log && prev.state === 'climbing' && s.state === 'climbing';
    if (same && prev.frozen && frozen) {
      if (peek.px !== prev.px || peek.py !== prev.py) this.flag('moved behind card', `the player moved behind a card (${prev.px.toFixed(1)},${prev.py.toFixed(1)} -> ${peek.px.toFixed(1)},${peek.py.toFixed(1)})`);
      if (peek.elapsed !== prev.elapsed) this.flag('clock behind card', `the climb's clock ran behind a card (${prev.elapsed.toFixed(3)} -> ${peek.elapsed.toFixed(3)})`);
    }
    this.framesSinceFrozen = frozen ? 0 : this.framesSinceFrozen + 1;
    this.framesSinceIntro = peek.introMs !== null ? 0 : this.framesSinceIntro + 1;
    if (same && this.framesSinceIntro > 90 && (prev.frozen || this.framesSinceFrozen < 15) && Math.abs(camY - prev.camY) > 40) {
      this.flag('camera jump', `the camera jumped ${Math.round(camY - prev.camY)} px around a card [intro ${peek.introMs}, frozen ${prev.frozen}->${frozen}, since frozen ${this.framesSinceFrozen}, since intro ${this.framesSinceIntro}, cam ${prev.camY.toFixed(1)}->${camY.toFixed(1)}, py ${peek.py.toFixed(1)}, cardUp ${peek.cardUp()}]`);
    }
    this.prevClimb = { log: s.log, frozen, px: peek.px, py: peek.py, elapsed: peek.elapsed, camY, state: s.state };

    // Cards never stack, and leave nothing behind.
    const fixed = s.children.list
      .map((o) => o as unknown as { type: string; depth: number; scrollFactorX: number })
      .filter((o) => o.scrollFactorX === 0);
    const cardsShown = fixed.filter((o) => o.type === 'Container' && o.depth === 35).length;
    if (cardsShown > 1) this.flag('stacked', `${cardsShown} cards on screen at once`);
    if (!peek.card && peek.cardQueue.length === 0 && (cardsShown > 0 || fixed.some((o) => o.type === 'Rectangle' && o.depth === 34))) {
      this.flag('card leftovers', 'a card left graphics behind');
    }
    if (!peek.pause && fixed.some((o) => o.type === 'Container' && o.depth === 44)) this.flag('pause leftovers', 'the pause card left graphics behind');

    // A press before the card armed must not have put it away.
    const ec = this.earlyCheck;
    if (ec && ++ec.frames >= 2) {
      this.earlyCheck = null;
      if (ec.card === peek.card && ec.card.closed && !peek.pause) this.flag('early close', 'a card was put away by a press before it had armed');
    }

    // The press that put a card away, and keys still held then, must not move, climb or help.
    const card = peek.card;
    if (card && card === this.cardRef && card.closed && !this.closeSeen) {
      this.closeSeen = true;
      if (Math.abs(peek.vx) < 1 && !peek.pause) this.postClose = { held: new Set(this.held), sig: this.climbSig(peek), frames: 0, taps: this.tapCount };
    }
    const pc = this.postClose;
    if (pc) {
      // A key let go of (and maybe pressed again) or a new one: the check is over.
      const changed = this.held.size !== pc.held.size || [...this.held].some((k) => !pc.held.has(k));
      if (changed || this.tapCount !== pc.taps || ++pc.frames > 90 || peek.pause || s.state !== 'climbing') this.postClose = null;
      else if (this.climbSig(peek) !== pc.sig) {
        this.flag('acted on close', `the player acted on the press that put a card away, or on a key held through it [${[...pc.held].join(',')}]: ${pc.sig} -> ${this.climbSig(peek)}`);
        this.postClose = null;
      }
    }
  }

  // ---------------------------------------------------------------- fall

  private fall(s: FallScene, dt: number): void {
    const peek = s as unknown as FallPeek;
    const v = s.autopilotView();
    if (s.runLog !== this.fallLog) {
      this.fallLog = s.runLog;
      this.lastFallState = '';
      this.hold([]);
      this.note(`fall created (origin ${String(peek.start.origin)}, level ${String(peek.level.id)}, mode ${peek.mode}, run ${peek.start.run ? 'pending' : 'none'})`);
    }
    const run = this.run;
    if (peek.pause) {
      if (run) this.pauseMenu(run, s, peek.pause);
      else if (this.sceneSecs >= this.actAt) {
        this.tap('Escape');
        this.actAt = this.sceneSecs + 1;
      }
      return;
    }
    if (this.pauseSecs > 0) this.resetPauseTimer();
    if (v.state !== this.lastFallState) {
      this.lastFallState = v.state;
      this.note(`fall state ${v.state}`);
      if (v.state === 'landed' && run) {
        const landing = s.runLog.landing;
        const replay = run.outcome !== null; // already landed once: M replays don't log again
        if (!replay) {
          run.outcome = landing?.result ?? 'no landing';
          const helped = (this.game.scene.getScene('Climb') as ClimbScene).log.helped.length;
          this.checkEntry(run, { outcome: landing?.result, mode: peek.mode, caught: s.runLog.catches.length }, helped);
        }
        this.actAt = this.sceneSecs + 1.0 + this.random() * 2;
      }
    }
    if (v.state === 'landed') {
      this.hold([]);
      this.resultMenu(['KeyR', 'Escape', 'Enter', 'Enter', 'ArrowDown', 'KeyM']);
      return;
    }
    if (v.state === 'ready') {
      // A tutorial fall holds on the roof; Space skips the wait.
      this.hold([]);
      if (this.random() < 0.01) this.tap('Space');
      return;
    }
    if (run) {
      run.fallSecs += dt;
      const fi = run.fallInterrupt;
      const due = fi.slow ? v.state === 'falling' && peek.fallWallMs >= fi.atSec * 1000 : run.fallSecs >= fi.atSec;
      if (fi.key && due) {
        const key = fi.key;
        fi.key = null;
        this.hold([]);
        if (key === 'KeyR') run.outcome = 'abandoned (restart in fall)';
        if (key === 'Tab') {
          run.outcome = 'abandoned (skip tutorial)';
          this.skipCheck = 3;
        }
        if (fi.slow) this.count(`${key} in slow fall`);
        if (key === 'blur') {
          this.note('window blur');
          this.game.events.emit('blur');
        } else this.tap(key);
        return;
      }
    }
    // Steer for the highest catcher below that can still be reached in time (like the autopilot).
    const below = v.targets.filter((c) => c.topY > v.py).sort((a, b) => a.topY - b.topY);
    const reach = (c: (typeof below)[number]) =>
      Math.abs(c.centerX - v.px) - c.halfWidth <= TUNING.AIR_MAX_SPEED * Math.max(0, timeToFall(c.topY - v.py, v.vy) - 0.12);
    const next = below.find(reach) ?? below[0];
    const dx = next ? next.centerX - v.px : 0;
    const dir = Math.abs(dx) > 8 ? Math.sign(dx) : 0;
    this.hold(dir < 0 ? ['ArrowLeft'] : dir > 0 ? ['ArrowRight'] : []);
  }

  // ---------------------------------------------------------------- menus

  /**
   * The pause card is up: after a moment Resume (Escape, or a second Escape), Restart (R) or Home
   * (down twice, then Enter).
   */
  private resetPauseTimer(): void {
    this.pauseSecs = 0;
    this.pauseActAt = 0.4 + this.random();
    this.pauseQueue = [];
  }

  private pauseMenu(run: RunRecord, scene: Phaser.Scene, pause: PausePeek): void {
    this.hold([]);
    this.releaseFrames = 2;
    // The card must look the same however the camera is zoomed (the slow first fall zooms out).
    const zoom = scene.cameras.main.zoom;
    if (Math.abs(pause.root.scaleX * zoom - 1) > 0.01) this.flag('pause zoom', `the pause card is scaled ${pause.root.scaleX.toFixed(2)} at camera zoom ${zoom.toFixed(2)}`);
    if (zoom < 0.99) this.count('pause while zoomed');
    this.pauseSecs += FRAME_MS / 1000;
    if (this.pauseSecs < this.pauseActAt) return;
    // Sometimes the buttons are clicked instead (Resume, Restart, Home): the click must land.
    if (this.pauseQueue.length === 0 && !this.pauseClick && this.random() < 0.35) {
      const i = Math.floor(this.random() * 3);
      const b = pause.menu.buttons[i];
      if (b) {
        this.pauseActAt = this.pauseSecs + 1.2;
        this.note(`pause: click ${['resume', 'restart', 'home'][i]}`);
        this.count(`pause click${zoom < 0.99 ? ' (zoomed)' : ''}`);
        if (i > 0) run.outcome ??= i === 1 ? 'abandoned (restart from pause)' : 'abandoned (home from pause)';
        this.click(b.x, b.y);
        this.pauseClick = { scene, card: pause, frames: 0 };
        return;
      }
    }
    if (this.pauseQueue.length > 0) {
      this.tap(this.pauseQueue.shift()!);
      this.pauseActAt = this.pauseSecs + 0.15;
      return;
    }
    this.pauseActAt = this.pauseSecs + 1.2;
    const r = this.random();
    if (r < 0.5) {
      this.note('pause: resume');
      this.count('pause resume');
      this.tap('Escape');
    } else if (r < 0.75) {
      this.note('pause: restart');
      this.count('pause restart');
      run.outcome ??= 'abandoned (restart from pause)';
      this.tap('KeyR');
    } else {
      this.note('pause: home');
      this.count('pause home');
      run.outcome ??= 'abandoned (home from pause)';
      this.pauseQueue = ['ArrowDown', 'Enter'];
      this.tap('ArrowDown');
      this.pauseActAt = this.pauseSecs + 0.15;
    }
  }

  /** On a result screen: after a moment press one of these (tries again if the menu wasn't ready). */
  private resultMenu(keys: string[]): void {
    if (this.sceneSecs < this.actAt) return;
    this.actAt = this.sceneSecs + 1.5;
    const key = this.pick(keys);
    if (key === 'ArrowDown') {
      this.tap('ArrowDown'); // then Enter on the next try picks whatever is selected
      this.actAt = this.sceneSecs + 0.3;
      return;
    }
    this.tap(key);
  }

  /**
   * Click to start, on the home page or in the story: the window loses focus (the card comes up),
   * then a click anywhere puts it away without reaching what's under it (no level starts, no
   * page turns). Returns true while the test runs.
   */
  private gate(scene: Phaser.Scene, panel: number): boolean {
    const gate = (scene as unknown as { gate?: { up: boolean } }).gate;
    const t = this.gateTest;
    if (!t) {
      if (!gate || this.random() > 0.004 || wipeBusy(scene)) return false;
      if ((scene as unknown as { panelMs?: number }).panelMs !== undefined && (scene as unknown as { panelMs: number }).panelMs > 2500) return false;
      this.gateTest = { phase: 'up', frames: 0, panel };
      this.count('click to start');
      this.note('window blur (click-to-start card)');
      window.dispatchEvent(new Event('blur'));
      return true;
    }
    t.frames++;
    if (t.phase === 'up' && t.frames >= 20) {
      if (!gate?.up) this.issue('card', 'the click-to-start card did not come up when the window lost focus');
      t.phase = 'clicked';
      t.frames = 0;
      // Over a level tower, the Tutorial button, the Skip button or anywhere.
      const spots: [number, number][] = [[270, 840], [270, 905], [60, 34], [40 + this.random() * 460, 100 + this.random() * 800]];
      const [x, y] = this.pick(spots);
      this.click(x, y);
    } else if (t.phase === 'clicked' && t.frames >= 30) {
      this.gateTest = null;
      if (gate?.up) this.issue('card', 'a click did not put the click-to-start card away');
      if (!scene.sys.isActive() || wipeBusy(scene)) this.issue('card', `the click on the click-to-start card reached the ${scene.scene.key} page underneath (it left)`);
      else if (panel >= 0 && panel !== (scene as unknown as { panel?: number }).panel) this.issue('card', 'the click on the click-to-start card turned the story page');
      window.dispatchEvent(new Event('focus'));
    }
    return true;
  }

  private home(): void {
    if (this.gate(this.game.scene.getScene('Home'), -1)) return;
    if (this.sceneSecs < this.actAt) return;
    this.actAt = this.sceneSecs + 1.5;
    const r = this.random();
    // The row starts on the furthest open level; walk left a random number of towers first, so
    // every level gets played.
    if (this.homeSteps === null) this.homeSteps = Math.floor(this.random() * LEVEL_COUNT);
    if (r < 0.6 && this.homeSteps > 0) {
      this.homeSteps--;
      this.tap(this.random() < 0.5 ? 'ArrowLeft' : 'KeyA');
    } else if (r < 0.45) {
      this.homeSteps = null;
      this.tap('Enter');
    }
    else if (r < 0.7) this.tap(this.pick(['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD', 'Enter']));
    else if (r < 0.8) this.tap('ArrowDown');
    else if (r < 0.85) this.tap('ArrowUp');
    else if (r < 0.9) this.tap('Space');
    else if (r < 0.95) this.tap('KeyN');
    else {
      // The dev panel's New climb: any level, locked or not.
      const level = 1 + Math.floor(this.random() * LEVEL_COUNT);
      this.note(`dev new climb level ${level}`);
      goToScene(this.game, 'Climb', { level });
    }
    this.actAt = this.sceneSecs + 0.2 + this.random() * 0.8;
  }

  private story(): void {
    const story = this.game.scene.getScene('Story');
    if (this.gate(story, (story as unknown as { panel: number }).panel)) return;
    if (this.sceneSecs < this.actAt) return;
    const r = this.random();
    if (r < 0.15) this.tap('Tab');
    else if (r < 0.2) this.tap('Escape');
    else if (r < 0.6) this.tap(this.pick(['Space', 'Enter', 'ArrowRight', 'KeyE']));
    else if (r < 0.7) this.click(40 + this.random() * 460, 120 + this.random() * 780);
    // otherwise let the panel turn by itself
    this.actAt = this.sceneSecs + 0.5 + this.random() * 3;
  }
}

export function installSoak(game: Phaser.Game): void {
  const driver = new SoakDriver(game);
  (window as unknown as { __soak: unknown }).__soak = {
    begin: (opts?: { seed?: number; runs?: number }) => driver.begin(opts),
    status: () => driver.status(),
  };
}
