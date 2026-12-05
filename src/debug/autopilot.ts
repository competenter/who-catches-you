import type Phaser from 'phaser';
import { TUNING } from '../tuning';
import { CATCHERS, type CatcherDef } from '../catchers';
import { strangerCatcher } from '../strangers';
import { LEVELS, LEVEL_COUNT, getLevel, type Level, type LevelId } from '../levels';
import { ladderX, towerGeometry } from '../layout';
import { turnDelta, type BreadState, type HelpKind } from '../help';
import { CATCH_MODE_LABELS, CatchMode, currentMode, type CatchModeId } from '../catchModes';
import type { FallScene, FallStart, RunLog } from '../scenes/FallScene';
import type { ClimbInput, ClimbLog, ClimbScene } from '../scenes/ClimbScene';
import type { ClimbStart } from '../scenes/nav';
import { goToScene } from './sceneSwitch';

/**
 * Dev-only autopilot. Runs whole climbs and falls synchronously (fixed 60 fps frames, no
 * waiting): the climb walks to each chosen stranger and helps them the way their type needs
 * (fetching the bread, mashing, pressing in the timing zone), then heads for the ladder; the
 * fall steers toward the next catcher below. Then it reports how the landing was judged.
 *
 * Helping is played at a skill level (SKILLS): how fast it mashes, how far off its timing
 * presses land, and how long it takes to react when the bread starts rolling or is picked up.
 * Walking is played at the skill level too: an average player overshoots where they meant to stop
 * and comes back, and stands still for a moment on each new floor. "average" is the slower, real
 * player the levels are tuned for, "best" a near-perfect one.
 *
 * From the browser console:
 *   __autopilot.levelTable()                every level: straight up, most helps that fit, landings
 *   __autopilot.helpTable()                 help times per type and skill, over every level
 *   __autopilot.costs(2, 'average')         what each stranger on level 2 costs on top of climbing straight up
 *   __autopilot.climb(3, [0, 2, 5])         level 3, help these strangers (indexes), mode B, average skill
 *   __autopilot.climb(3, 'all', 'best', 1)  everyone, best skill, mode A
 *   __autopilot.table()                     fall only: every mode × the test-catcher scenarios
 *   __autopilot.run(1, 'lowest only')       one fall-only run in mode A
 */

export const SCENARIOS = ['no catches', 'lowest only', 'all six', 'all but lowest', 'all six, lowest springy'] as const;
export type Scenario = (typeof SCENARIOS)[number];

export type SkillName = 'best' | 'skilled' | 'average';
export interface SkillProfile {
  /** E/Space presses per second when mashing. */
  mashRate: number;
  /** Spread of timing presses around the zone's centre (ms, one standard deviation). */
  timingSigmaMs: number;
  /** Pause before moving when the bread starts rolling, and again after picking it up (ms). */
  reactionMs: number;
  /** Runs after the bread while it's still rolling; otherwise waits to see where it stops. */
  chase: boolean;
  /** Walking isn't perfectly direct: it overshoots each place it walks to by this much, then comes back (px). */
  overshootPx: number;
  /** Stands and looks around for this long on arriving at each floor (ms). */
  floorPauseMs: number;
}
export const SKILLS: Record<SkillName, SkillProfile> = {
  best: { mashRate: 12, timingSigmaMs: 0, reactionMs: 0, chase: true, overshootPx: 0, floorPauseMs: 0 },
  skilled: { mashRate: 8, timingSigmaMs: 60, reactionMs: 300, chase: true, overshootPx: 14, floorPauseMs: 150 },
  average: { mashRate: 4, timingSigmaMs: 150, reactionMs: 800, chase: false, overshootPx: 36, floorPauseMs: 350 },
};

export interface AutopilotRow {
  mode: string;
  scenario: Scenario;
  catches: string;
  landingSpeed: number;
  fallEnergy: number;
  judgedOn: number;
  result: string;
}

const FRAME_MS = 1000 / 60;
let clock = performance.now();

/** Step the whole game by hand (so this works even when the tab isn't animating) until `ready` returns a scene. */
function stepUntil<T>(game: Phaser.Game, ready: () => T | undefined, what: string): T {
  for (let i = 0; i < 20; i++) {
    clock += FRAME_MS;
    game.step(clock, FRAME_MS);
    const r = ready();
    if (r) return r;
  }
  throw new Error(`autopilot: ${what} did not start`);
}

function freshFall(game: Phaser.Game, data: FallStart): FallScene {
  // A climb that reached the roof may leave a fall queued; let it run first.
  clock += FRAME_MS;
  game.step(clock, FRAME_MS);
  const before = game.scene.getScene('Fall') as FallScene;
  const oldLog = before.runLog;
  goToScene(game, 'Fall', data);
  return stepUntil(
    game,
    () => {
      const s = game.scene.getScene('Fall') as FallScene;
      return s.scene.isActive() && s.runLog !== oldLog && s.autopilotView().state === 'ready' ? s : undefined;
    },
    'fall',
  );
}

/**
 * Seconds until the player falls to y, from speed vy, with gravity up to terminal velocity.
 * Used to tell which catchers can still be reached in time.
 */
export function timeToFall(dy: number, vy: number): number {
  const g = TUNING.GRAVITY * TUNING.PLAYER_GRAVITY_SCALE;
  const tv = TUNING.TERMINAL_VELOCITY;
  if (dy <= 0) return 0;
  const tAccel = Math.max(0, (tv - vy) / g);
  const dAccel = vy * tAccel + 0.5 * g * tAccel * tAccel;
  if (dy <= dAccel) return (-vy + Math.sqrt(vy * vy + 2 * g * dy)) / g;
  return tAccel + (dy - dAccel) / tv;
}

/** Run a fall to the ground, steering toward the highest catcher below that can still be reached. */
function flyFall(s: FallScene): RunLog {
  s.startCollapse(); // no-op if a climb hand-off already started it
  let t = 0;
  for (let frame = 0; frame < 60 * 90; frame++) {
    const view = s.autopilotView();
    if (view.state === 'landed') break;
    const below = view.targets.filter((c) => c.topY > view.py).sort((a, b) => a.topY - b.topY);
    const reach = (c: (typeof below)[number]) =>
      Math.abs(c.centerX - view.px) - c.halfWidth <= TUNING.AIR_MAX_SPEED * Math.max(0, timeToFall(c.topY - view.py, view.vy) - 0.12);
    const next = below.find(reach) ?? below[0];
    const dx = next ? next.centerX - view.px : 0;
    s.steerOverride = Math.abs(dx) > 8 ? Math.sign(dx) : 0;
    s.update(t, FRAME_MS);
    t += FRAME_MS;
  }
  s.steerOverride = null;
  return s.runLog;
}

export function runAutopilot(game: Phaser.Game, mode: CatchModeId, scenario: Scenario): AutopilotRow {
  TUNING.CATCH_MODE = mode;
  const s = freshFall(game, { origin: 'test' });

  const floors = CATCHERS.map((c) => c.floor);
  const lowest = Math.min(...floors);
  if (scenario === 'no catches') floors.forEach((f) => s.skipCatcher(f));
  if (scenario === 'lowest only') floors.filter((f) => f !== lowest).forEach((f) => s.skipCatcher(f));
  if (scenario === 'all but lowest') s.skipCatcher(lowest);
  if (scenario === 'all six, lowest springy') s.overrideProfile(lowest, 'springy');

  const log = flyFall(s);
  const landing = log.landing;
  return {
    mode: CATCH_MODE_LABELS[mode],
    scenario,
    catches: log.catches.map((c) => `f${c.floor}`).join(' ') || '-',
    landingSpeed: landing?.speed ?? NaN,
    fallEnergy: landing?.energy ?? NaN,
    judgedOn: landing?.metric ?? NaN,
    result: landing?.result ?? 'did not land',
  };
}

// ---------------------------------------------------------------- climbing

/** A small seeded random generator, so runs with timing errors repeat exactly. */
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

const NONE: ClimbInput = { dir: 0, up: false, down: false, help: false };

/** Plays one climb: picks the input for each frame from the scene's autopilot view. */
export class ClimbBot {
  private waitMs = 0;
  private pressMs = 0;
  private aimMs: number | null = null;
  /** The place being walked to, and whether its overshoot has happened yet. */
  private walkKey = '';
  private overshot = false;
  private overshootDir = 0;
  private wasOnLadder = false;
  private readonly lastBread = new Map<number, BreadState>();
  private readonly random: () => number;

  constructor(
    private readonly plan: Set<number>,
    private readonly skill: SkillProfile,
    seed = 1,
  ) {
    this.random = rng(seed);
  }

  private gauss(): number {
    const u = Math.max(1e-9, this.random());
    const v = this.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  input(s: ClimbScene): ClimbInput {
    const v = s.autopilotView();
    if (this.waitMs > 0) {
      this.waitMs -= FRAME_MS;
      return NONE;
    }
    if (v.onLadder) {
      this.wasOnLadder = true;
      return { ...NONE, up: true };
    }
    if (this.wasOnLadder) {
      // A new floor: look around for a moment first.
      this.wasOnLadder = false;
      this.waitMs = this.skill.floorPauseMs;
      if (this.waitMs > 0) return NONE;
    }
    /**
     * Walk until within slack of x. Not perfectly direct: the first time it gets there it carries
     * on past by overshootPx, then turns back.
     */
    const walkTo = (x: number, slack: number, key: string): ClimbInput | null => {
      if (key !== this.walkKey) {
        this.walkKey = key;
        this.overshot = this.skill.overshootPx <= 0;
        this.overshootDir = 0;
      }
      const dx = x - v.px;
      if (!this.overshot) {
        if (this.overshootDir === 0 && Math.abs(dx) > slack) this.overshootDir = Math.sign(dx);
        if (this.overshootDir !== 0) {
          if (Math.sign(dx) !== -this.overshootDir || Math.abs(dx) < this.skill.overshootPx) return { ...NONE, dir: this.overshootDir };
          this.overshot = true;
        } else {
          this.overshot = true; // started inside the slack: nothing to overshoot
        }
      }
      return Math.abs(dx) > slack ? { ...NONE, dir: Math.sign(dx) } : null;
    };
    const t = v.strangers.find((st) => st.floor === v.floor && !st.helped && this.plan.has(st.index));
    if (!t) {
      // Up is only held once past any overshoot, or it would grab the ladder on the way past.
      const walk = walkTo(v.ladderX, TUNING.LADDER_GRAB * 0.5, `ladder${v.floor}`);
      return { ...(walk ?? NONE), up: this.overshot };
    }
    const near = TUNING.HELP_RANGE * 0.6;

    if (t.kind === 'fetch' && t.bread) {
      // A moment to react when the bread starts rolling, and again on picking it up.
      const prev = this.lastBread.get(t.index);
      this.lastBread.set(t.index, t.bread.state);
      if (prev !== undefined && prev !== t.bread.state && (t.bread.state === 'rolling' || t.bread.state === 'carried')) {
        this.waitMs = this.skill.reactionMs;
        if (this.waitMs > 0) return NONE;
      }
      if (t.bread.state === 'held') return walkTo(t.x, near, `s${t.index}`) ?? { ...NONE, help: true };
      if (t.bread.state === 'carried') return walkTo(t.x, TUNING.BREAD_HANDOVER_RANGE * 0.6, `back${t.index}`) ?? NONE;
      if (t.bread.state === 'rolling' && !this.skill.chase) return NONE;
      return walkTo(t.bread.x, 4, `bread${t.index}`) ?? NONE;
    }

    const walk = walkTo(t.x, near, `s${t.index}`);
    if (walk) return walk;

    if (t.kind === 'mash') {
      this.pressMs -= FRAME_MS;
      if (this.pressMs > 0) return NONE;
      this.pressMs += 1000 / this.skill.mashRate;
      return { ...NONE, help: true };
    }

    // Timing: press when the needle has passed the zone's centre by this attempt's error.
    const r = t.ring;
    if (!r || !r.running || r.holding) return NONE;
    if (this.aimMs === null) this.aimMs = this.gauss() * this.skill.timingSigmaMs;
    const phase = turnDelta(r.needle, r.zone);
    const target = this.aimMs / 1000 / r.period;
    if (phase >= target && phase < target + 0.25) {
      this.aimMs = null;
      return { ...NONE, help: true };
    }
    return NONE;
  }
}

/** Climb a level with a help plan until the roof or the crack. Leaves the fall (if any) queued to start. */
function playClimb(game: Phaser.Game, level: LevelId, plan: Set<number>, skill: SkillName, noDeadline: boolean, seed = 1): ClimbLog {
  clock += FRAME_MS;
  game.step(clock, FRAME_MS);
  const before = game.scene.getScene('Climb') as ClimbScene;
  const oldLog = before.log;
  const data: ClimbStart = { level, noDeadline, noAssist: true };
  goToScene(game, 'Climb', data);
  const climb = stepUntil(
    game,
    () => {
      const s = game.scene.getScene('Climb') as ClimbScene;
      return s.scene.isActive() && s.log !== oldLog ? s : undefined;
    },
    'climb',
  );
  const bot = new ClimbBot(plan, SKILLS[skill], 7 + plan.size + 1000 * (seed - 1));
  let t = 0;
  for (let frame = 0; frame < 60 * 400 && climb.state === 'climbing'; frame++) {
    climb.inputOverride = bot.input(climb);
    climb.update(t, FRAME_MS);
    t += FRAME_MS;
  }
  climb.inputOverride = null;
  return { ...climb.log, helped: [...climb.log.helped], helpSecs: { ...climb.log.helpSecs }, floorTimes: [...climb.log.floorTimes] };
}

/** Seconds spent on each floor (index = floor). */
function floorDurations(log: ClimbLog, floors: number): number[] {
  const d: number[] = [];
  for (let f = 1; f <= floors; f++) d[f] = (log.floorTimes[f + 1] ?? log.timeUsed) - (log.floorTimes[f] ?? 0);
  return d;
}

/** Fall-only landing for a set of helped strangers, in the given mode. */
function landingFor(game: Phaser.Game, level: Level, helped: number[], mode: CatchModeId): RunLog {
  const original = TUNING.CATCH_MODE;
  TUNING.CATCH_MODE = mode;
  const catchers: CatcherDef[] = helped.map((i) => strangerCatcher(level.strangers[i]!, level.catcherReach));
  const g = towerGeometry(level.floors, level.ladders);
  const fall = freshFall(game, { origin: 'test', level: level.id, catchers, strangers: helped, startX: ladderX(g, level.floors) });
  const log = flyFall(fall);
  TUNING.CATCH_MODE = original;
  return log;
}

/**
 * Timing presses are random for anyone but the best player, and a slow player's kid can take
 * anywhere from 2 to 9 seconds, so costs are averaged over several seeded climbs and a plan
 * "fits" when at least half of them reach the roof (the median player).
 */
function seedsFor(skill: SkillName): number[] {
  return SKILLS[skill].timingSigmaMs > 0 ? [1, 2, 3, 4, 5] : [1];
}

/** Seconds per floor, averaged over the skill's seeds. */
function meanDurations(game: Phaser.Game, level: Level, plan: Set<number>, skill: SkillName): { dur: number[]; timeUsed: number } {
  const seeds = seedsFor(skill);
  const sum: number[] = [];
  let timeUsed = 0;
  for (const seed of seeds) {
    const log = playClimb(game, level.id, plan, skill, true, seed);
    timeUsed += log.timeUsed / seeds.length;
    floorDurations(log, level.floors).forEach((d, f) => (sum[f] = (sum[f] ?? 0) + d / seeds.length));
  }
  return { dur: sum, timeUsed };
}

interface Item {
  index: number;
  cost: number;
  /** The stranger on the same floor who has to be helped first for this cost to hold. */
  after?: number;
}

/**
 * What each stranger costs on top of climbing straight up, from three climbs: nobody helped, the
 * first stranger on each floor helped, and everyone helped. Floors don't affect each other (you
 * always arrive at one ladder and leave by the next), so the difference per floor is the cost.
 */
function strangerCosts(game: Phaser.Game, level: Level, skill: SkillName, none: number[]): { items: Item[]; allSecs: number } {
  const byFloor = new Map<number, number[]>();
  level.strangers.forEach((s, i) => byFloor.set(s.floor, [...(byFloor.get(s.floor) ?? []), i]));
  const firsts = [...byFloor.values()].map((list) => list[0]!);
  const firstDur = meanDurations(game, level, new Set(firsts), skill).dur;
  const all = meanDurations(game, level, new Set(level.strangers.map((_, i) => i)), skill);
  const allDur = all.dur;
  const items: Item[] = [];
  for (const [floor, list] of byFloor) {
    const first = list[0]!;
    items.push({ index: first, cost: firstDur[floor]! - none[floor]! });
    if (list.length > 1) items.push({ index: list[1]!, cost: allDur[floor]! - firstDur[floor]!, after: first });
  }
  return { items, allSecs: all.timeUsed };
}

/** Cheapest helps first until the time runs out, then checked by actually climbing it (dropping one if the crack wins). */
function mostThatFit(game: Phaser.Game, level: Level, skill: SkillName, items: Item[], straight: number): number[] {
  const limit = level.timeLimit * TUNING.CRACK_TIME_SCALE;
  const chosen: Item[] = [];
  let total = straight;
  for (;;) {
    const picked = new Set(chosen.map((c) => c.index));
    const next = items
      .filter((it) => !picked.has(it.index) && (it.after === undefined || picked.has(it.after)))
      .sort((a, b) => a.cost - b.cost)[0];
    if (!next || total + next.cost > limit - 0.3) break;
    chosen.push(next);
    total += next.cost;
  }
  const seeds = seedsFor(skill);
  while (chosen.length > 0) {
    const plan = new Set(chosen.map((c) => c.index));
    const made = seeds.filter((seed) => playClimb(game, level.id, plan, skill, false, seed).result === 'roof').length;
    if (made * 2 >= seeds.length) break;
    chosen.sort((a, b) => a.cost - b.cost).pop();
  }
  return chosen.map((c) => c.index).sort((a, b) => a - b);
}

export interface LevelRow {
  level: number;
  floors: number;
  limit: number;
  strangers: number;
  /** Seconds to walk straight up, helping nobody. */
  straightUp: number;
  /** Most helps that reach the roof in time, average skill (and which, by floor and type). */
  fitAverage: number;
  fitAverageWho: string;
  /** Most helps that fit with best skill. */
  fitBest: number;
  /** Seconds the best player needs to help everyone; more than the limit means "helping everyone is impossible". */
  allBest: number;
  everyoneImpossible: boolean;
  /** Mode B landing (fall energy and result) helping nobody, and one stranger on each of the 1, 2, 3 and 4 lowest floors. */
  b0: string;
  b1: string;
  b2: string;
  b3: string;
  b4: string;
  /** Mode B landing helping the set in fitAverage. */
  bFitAverage: string;
}

function describe(level: Level, helped: number[]): string {
  const short = { soft: 'baker', springy: 'smith', sideways: 'kid' } as const;
  return helped.map((i) => `f${level.strangers[i]!.floor} ${short[level.strangers[i]!.type]}`).join(', ') || '-';
}

export function levelRow(game: Phaser.Game, id: number): LevelRow {
  const level = getLevel(id);
  // Walking differs by skill, so each skill's costs are measured against its own straight climb.
  const noneLog = playClimb(game, id, new Set(), 'average', true);
  const straight = noneLog.timeUsed;
  const bestNoneLog = playClimb(game, id, new Set(), 'best', true);
  const avg = strangerCosts(game, level, 'average', floorDurations(noneLog, level.floors));
  const best = strangerCosts(game, level, 'best', floorDurations(bestNoneLog, level.floors));
  const fitAvg = mostThatFit(game, level, 'average', avg.items, straight);
  const fitBest = mostThatFit(game, level, 'best', best.items, bestNoneLog.timeUsed);
  const limit = level.timeLimit * TUNING.CRACK_TIME_SCALE;
  const land = (helped: number[]) => {
    const l = landingFor(game, level, helped, CatchMode.Momentum).landing;
    return l ? `${l.metric.toFixed(2)} ${l.result}` : 'did not land';
  };
  // Two strangers on one floor stand at the same height in opposite walls, so only one of them can
  // catch you: the k lowest floors' first strangers.
  const oneEach: number[] = [];
  level.strangers.forEach((s, i) => {
    if (!oneEach.some((j) => level.strangers[j]!.floor === s.floor)) oneEach.push(i);
  });
  const landing = (k: number) => land(oneEach.slice(0, k));
  return {
    level: id,
    floors: level.floors,
    limit: +limit.toFixed(1),
    strangers: level.strangers.length,
    straightUp: +straight.toFixed(1),
    fitAverage: fitAvg.length,
    fitAverageWho: describe(level, fitAvg),
    fitBest: fitBest.length,
    allBest: +best.allSecs.toFixed(1),
    everyoneImpossible: best.allSecs > limit,
    b0: landing(0),
    b1: landing(1),
    b2: landing(2),
    b3: landing(3),
    b4: landing(4),
    bFitAverage: land(fitAvg),
  };
}

/** Mode B landing for each stranger of a level helped alone (fall only, from the top ladder). */
export function singleLandings(game: Phaser.Game, id: number): string[] {
  const level = getLevel(id);
  return level.strangers.map((_, i) => {
    const l = landingFor(game, level, [i], CatchMode.Momentum).landing;
    return `${describe(level, [i])} ${l ? `${l.metric.toFixed(2)} ${l.result}` : 'did not land'}`;
  });
}

export interface HelpRow {
  skill: SkillName;
  help: string;
  helps: number;
  averageSecs: number;
  fastestSecs: number;
}

/** Help times per type at each skill level, measured over every stranger in every level. */
export function helpRows(game: Phaser.Game): HelpRow[] {
  const label: Record<HelpKind, string> = { fetch: 'baker (fetch)', mash: 'blacksmith (mash)', timing: 'kid (timing)' };
  const kindOf = { soft: 'fetch', springy: 'mash', sideways: 'timing' } as const;
  const rows: HelpRow[] = [];
  for (const skill of ['best', 'skilled', 'average'] as SkillName[]) {
    const secs: Record<HelpKind, number[]> = { fetch: [], mash: [], timing: [] };
    for (let id = 1; id <= LEVEL_COUNT; id++) {
      const level = getLevel(id);
      const log = playClimb(game, id, new Set(level.strangers.map((_, i) => i)), skill, true);
      for (const [i, sec] of Object.entries(log.helpSecs)) secs[kindOf[level.strangers[+i]!.type]].push(sec);
    }
    for (const kind of ['fetch', 'mash', 'timing'] as HelpKind[]) {
      const list = secs[kind];
      rows.push({
        skill,
        help: label[kind],
        helps: list.length,
        averageSecs: +(list.reduce((a, b) => a + b, 0) / Math.max(1, list.length)).toFixed(2),
        fastestSecs: +Math.min(...list).toFixed(2),
      });
    }
  }
  return rows;
}

export function installAutopilot(game: Phaser.Game): void {
  const api = {
    /** The live tuning and level data, to try values from the console before writing them down. */
    tuning: TUNING,
    levels: LEVELS,
    run: (mode: number, scenario: Scenario) => runAutopilot(game, currentMode(mode), scenario),
    table: () => {
      const original = TUNING.CATCH_MODE;
      const rows: AutopilotRow[] = [];
      for (const mode of Object.keys(CATCH_MODE_LABELS).map(Number)) {
        for (const scenario of SCENARIOS) rows.push(runAutopilot(game, currentMode(mode), scenario));
      }
      TUNING.CATCH_MODE = original;
      freshFall(game, { origin: 'test' });
      console.table(rows);
      return rows;
    },
    /** One climb (and its fall) of a level: help these strangers, or 'all'. */
    climb: (level: number, plan: number[] | 'all', skill: SkillName = 'average', mode = 2) => {
      const original = TUNING.CATCH_MODE;
      TUNING.CATCH_MODE = currentMode(mode);
      const lv = getLevel(level);
      const indexes = plan === 'all' ? lv.strangers.map((_, i) => i) : plan;
      const log = playClimb(game, level, new Set(indexes), skill, false);
      let fall: RunLog | undefined;
      if (log.result === 'roof') {
        const oldFallLog = (game.scene.getScene('Fall') as FallScene).runLog;
        const s = stepUntil(
          game,
          () => {
            const f = game.scene.getScene('Fall') as FallScene;
            return f.scene.isActive() && f.runLog !== oldFallLog ? f : undefined;
          },
          'fall after the climb',
        );
        fall = flyFall(s);
      }
      TUNING.CATCH_MODE = original;
      return {
        helped: describe(lv, log.helped),
        helpSecs: Object.fromEntries(Object.entries(log.helpSecs).map(([i, v]) => [describe(lv, [+i]), +v.toFixed(2)])),
        timeUsed: +log.timeUsed.toFixed(1),
        limit: log.limit,
        result: log.result === 'crushed' ? 'crushed' : (fall?.landing?.result ?? 'did not land'),
        judgedOn: fall?.landing?.metric,
        catches: fall?.catches.map((c) => `f${c.floor}`).join(' '),
      };
    },
    /** What each stranger on a level costs on top of climbing straight up (s), at a skill level. */
    costs: (level: number, skill: SkillName = 'average') => {
      const lv = getLevel(level);
      const none = floorDurations(playClimb(game, level, new Set(), skill, true), lv.floors);
      const rows = strangerCosts(game, lv, skill, none).items.map((it) => ({ who: describe(lv, [it.index]), cost: +it.cost.toFixed(2) }));
      console.table(rows);
      return rows;
    },
    /** Mode B landing for each stranger of a level helped alone. */
    singles: (level: number) => {
      const rows = singleLandings(game, level);
      goToScene(game, 'Home');
      console.log(rows.join('\n'));
      return rows;
    },
    levelTable: (only?: number) => {
      const rows: LevelRow[] = [];
      for (let id = 1; id <= LEVEL_COUNT; id++) if (only === undefined || only === id) rows.push(levelRow(game, id));
      goToScene(game, 'Home');
      console.table(rows);
      return rows;
    },
    helpTable: () => {
      const rows = helpRows(game);
      goToScene(game, 'Home');
      console.table(rows);
      return rows;
    },
  };
  (window as unknown as { __autopilot: typeof api }).__autopilot = api;
}
