/**
 * Onboarding state. Two kinds:
 *
 * - Stored (localStorage): which help actions the player has done once (until then their keycap
 *   hints show), whether the player has finished one full run (a climb that reached the
 *   roof, then its fall landed). Until then the keycap hints come back every run; after that they
 *   stay off. And whether they have finished the tutorial: until then, Play on the home screen
 *   goes to the tutorial first. The dev panel (and the ?playtest panel) can reset both.
 * - Session (memory only, reset on page load): the opening pan, the slow first fall and the long
 *   first-catch freeze each play once per page load.
 */

import type { HelpKind } from './help';
import type { ProfileName } from './tuning';
import { resetProgress } from './progress';

const STORAGE_KEY = 'who-catches-you.onboarded';
const TUTORIAL_KEY = 'who-catches-you.tutorial-done';
const LEARNED_KEY = 'who-catches-you.learned';
const MET_KEY = 'who-catches-you.met';

let finishedCache: boolean | undefined;
let tutorialCache: boolean | undefined;

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false; // storage blocked: hints keep showing, Play keeps offering the tutorial
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    if (on) window.localStorage.setItem(key, '1');
    else window.localStorage.removeItem(key);
  } catch {
    // Storage blocked: the flag only lasts for this page load.
  }
}

/** Once-per-session moments. Set to true when they have played. */
export const session = {
  introPlayed: false,
  slowFallPlayed: false,
  firstCatchPlayed: false,
  /** The level whose "who's inside" card was shown last; it shows again for a different level or after going home. */
  insideShownFor: null as number | null,
};

/**
 * Characters whose card the player has seen (stored). The tutorial shows every card each run; a
 * level shows a character's card the first time they appear only if it hasn't been seen, so a
 * player who skipped the tutorial still meets everyone.
 */
let metCache: Set<ProfileName> | undefined;

function metSet(): Set<ProfileName> {
  if (!metCache) {
    metCache = new Set();
    try {
      for (const k of (window.localStorage.getItem(MET_KEY) ?? '').split(',')) {
        if (k === 'soft' || k === 'springy' || k === 'sideways') metCache.add(k);
      }
    } catch {
      // Storage blocked: cards keep showing.
    }
  }
  return metCache;
}

export function characterMet(type: ProfileName): boolean {
  return metSet().has(type);
}

export function meetCharacter(type: ProfileName): void {
  const set = metSet();
  if (set.has(type)) return;
  set.add(type);
  try {
    window.localStorage.setItem(MET_KEY, [...set].join(','));
  } catch {
    // Storage blocked: only for this page load.
  }
}

/** Keycap hints show until the player has finished one full run. */
export function hintsOn(): boolean {
  if (finishedCache === undefined) finishedCache = readFlag(STORAGE_KEY);
  return !finishedCache;
}

/** Play goes to the tutorial until it has been finished once (its fall landed). */
export function tutorialDone(): boolean {
  if (tutorialCache === undefined) tutorialCache = readFlag(TUTORIAL_KEY);
  return tutorialCache;
}

export function finishTutorial(): void {
  tutorialCache = true;
  writeFlag(TUTORIAL_KEY, true);
}

/**
 * Help actions the player has finished at least once (any level or the tutorial). Until then,
 * every stranger of that type gets the keycap hint for their action.
 */
let learnedCache: Set<HelpKind> | undefined;

function learnedSet(): Set<HelpKind> {
  if (!learnedCache) {
    learnedCache = new Set();
    try {
      const raw = window.localStorage.getItem(LEARNED_KEY) ?? '';
      for (const k of raw.split(',')) if (k === 'fetch' || k === 'mash' || k === 'timing') learnedCache.add(k);
    } catch {
      // Storage blocked: hints keep showing.
    }
  }
  return learnedCache;
}

export function helpLearned(kind: HelpKind): boolean {
  return learnedSet().has(kind);
}

export function learnHelp(kind: HelpKind): void {
  const set = learnedSet();
  if (set.has(kind)) return;
  set.add(kind);
  try {
    window.localStorage.setItem(LEARNED_KEY, [...set].join(','));
  } catch {
    // Storage blocked: only for this page load.
  }
}

/** A hand-played climb reached the roof and its fall landed (any outcome). */
export function finishFullRun(): void {
  finishedCache = true;
  writeFlag(STORAGE_KEY, true);
}

/**
 * Bring every hint, the first-visit tutorial, the once-per-session moments and the level progress
 * (stars, unlocks) back, as if the game had never been played.
 */
export function resetOnboarding(): void {
  finishedCache = false;
  learnedCache = new Set();
  metCache = new Set();
  try {
    window.localStorage.removeItem(LEARNED_KEY);
    window.localStorage.removeItem(MET_KEY);
  } catch {
    // Storage blocked.
  }
  resetProgress();
  tutorialCache = false;
  writeFlag(TUTORIAL_KEY, false);
  session.introPlayed = false;
  session.slowFallPlayed = false;
  session.firstCatchPlayed = false;
  session.insideShownFor = null;
  writeFlag(STORAGE_KEY, false);
}
