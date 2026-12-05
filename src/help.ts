import { TUNING as T, type ProfileName } from './tuning';

/**
 * The three ways of helping a stranger, one per type, so skill saves time:
 *
 * - fetch (baker): press E/Space next to them and their bread rolls away along the floor. Walk
 *   into it to pick it up, walk back to them to hand it over. Quick feet and a good line win.
 * - mash (blacksmith): every press of E/Space is a hammer blow. Faster mashing finishes sooner.
 * - timing (kid): a needle sweeps round a ring while you stand next to them. Press when it's in the
 *   zone. A miss sends the needle back to the top (progress is kept).
 *
 * Plain logic, no Phaser: the climb draws it, the dev autopilot plays it.
 */
export type HelpKind = 'fetch' | 'mash' | 'timing';

export const HELP_KIND: Record<ProfileName, HelpKind> = { soft: 'fetch', springy: 'mash', sideways: 'timing' };

export interface HelpSettings {
  breadSpeed: number;
  breadFriction: number;
  mashHits: number;
  ringHits: number;
  ringPeriod: number;
  ringZone: number;
}

/** The main game's settings, or the tutorial's easiest ones. */
export function helpSettings(tutorial: boolean): HelpSettings {
  return tutorial
    ? {
        breadSpeed: T.TUTORIAL_BREAD_ROLL_SPEED,
        breadFriction: T.TUTORIAL_BREAD_FRICTION,
        mashHits: Math.max(1, Math.round(T.TUTORIAL_MASH_HITS)),
        ringHits: Math.max(1, Math.round(T.TUTORIAL_RING_HITS)),
        ringPeriod: Math.max(0.2, T.TUTORIAL_RING_PERIOD),
        ringZone: clamp(T.TUTORIAL_RING_ZONE, 0.02, 0.9),
      }
    : {
        breadSpeed: T.BREAD_ROLL_SPEED,
        breadFriction: T.BREAD_FRICTION,
        mashHits: Math.max(1, Math.round(T.MASH_HITS)),
        ringHits: Math.max(1, Math.round(T.RING_HITS)),
        ringPeriod: Math.max(0.2, T.RING_PERIOD),
        ringZone: clamp(T.RING_ZONE, 0.02, 0.9),
      };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Signed distance from b to a on a circle measured in turns, in (-0.5, 0.5]. */
export function turnDelta(a: number, b: number): number {
  let d = (a - b) % 1;
  if (d > 0.5) d -= 1;
  if (d <= -0.5) d += 1;
  return d;
}

/**
 * Where the zone sits for each hit, as how far ahead of the needle it appears (in turns). A fixed
 * pattern rather than random, so the ring can be learned and the autopilot tables don't wobble.
 */
const ZONE_AHEAD = [0.5, 0.72, 0.45, 0.66, 0.55, 0.8];

/** The kid's timing ring. Angles are in turns: 0 = top, increasing clockwise. */
export class TimingRing {
  needle = 0;
  zone: number;
  hits = 0;
  running = false;
  /** ms the needle still waits at the top after a miss. */
  holdMs = 0;

  constructor(private readonly s: HelpSettings) {
    this.zone = ZONE_AHEAD[0]!;
  }

  get progress(): number {
    return Math.min(1, this.hits / this.s.ringHits);
  }

  get done(): boolean {
    return this.hits >= this.s.ringHits;
  }

  get period(): number {
    return this.s.ringPeriod;
  }

  get zoneSize(): number {
    return this.s.ringZone;
  }

  /** Start sweeping from the top (the player stepped up to the kid). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.needle = 0;
    this.holdMs = 0;
  }

  /** The player walked away: the needle goes back to the top and waits. Hits are kept. */
  stop(): void {
    this.running = false;
    this.needle = 0;
    this.holdMs = 0;
  }

  update(dt: number): void {
    if (!this.running) return;
    if (this.holdMs > 0) {
      this.holdMs -= dt * 1000;
      return;
    }
    this.needle = (this.needle + dt / this.s.ringPeriod) % 1;
  }

  inZone(): boolean {
    return this.holdMs <= 0 && Math.abs(turnDelta(this.needle, this.zone)) <= this.s.ringZone / 2;
  }

  /** E/Space: a hit moves the zone on; a miss sends the needle back to the top for a moment. */
  press(): 'hit' | 'miss' | 'ignored' {
    if (!this.running || this.done || this.holdMs > 0) return 'ignored';
    if (this.inZone()) {
      this.hits++;
      this.zone = (this.needle + ZONE_AHEAD[this.hits % ZONE_AHEAD.length]!) % 1;
      return 'hit';
    }
    this.needle = 0;
    this.holdMs = T.RING_MISS_MS;
    return 'miss';
  }
}

export type BreadState = 'held' | 'rolling' | 'resting' | 'carried';

/** The baker's bread. x is its centre along the floor; it rolls with friction and bounces off the walls. */
export class Bread {
  state: BreadState = 'held';
  x: number;
  vx = 0;
  /** Total distance rolled, for spinning the loaf. */
  spin = 0;
  /** Seconds left of the hop out of the baker's arms; it can't be picked up until it lands. */
  air = 0;
  private friction: number = T.BREAD_FRICTION;

  constructor(x: number, private readonly radius: number) {
    this.x = x;
  }

  /** Roll away from the baker toward the far wall. */
  roll(dir: -1 | 1, speed: number, friction: number): void {
    this.state = 'rolling';
    this.vx = dir * speed;
    this.friction = friction;
    this.air = Math.max(0, T.BREAD_HOP_MS) / 1000;
  }

  /** 0-1 through the hop (for the arc), or null once it's on the floor. */
  get hop(): number | null {
    const total = T.BREAD_HOP_MS / 1000;
    return this.air > 0 && total > 0 ? 1 - this.air / total : null;
  }

  get canPickUp(): boolean {
    return (this.state === 'rolling' || this.state === 'resting') && this.air <= 0;
  }

  step(dt: number, minX: number, maxX: number): void {
    if (this.state !== 'rolling') return;
    this.air = Math.max(0, this.air - dt);
    const speed = Math.max(0, Math.abs(this.vx) - this.friction * dt);
    this.vx = Math.sign(this.vx) * speed;
    const dx = this.vx * dt;
    this.x += dx;
    this.spin += dx;
    const lo = minX + this.radius;
    const hi = maxX - this.radius;
    if (this.x < lo) {
      this.x = lo;
      this.vx = Math.abs(this.vx) * T.BREAD_BOUNCE;
    } else if (this.x > hi) {
      this.x = hi;
      this.vx = -Math.abs(this.vx) * T.BREAD_BOUNCE;
    }
    if (Math.abs(this.vx) < 8 && this.air <= 0) {
      this.vx = 0;
      this.state = 'resting';
    }
  }
}
