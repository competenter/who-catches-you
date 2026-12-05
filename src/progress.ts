import { LEVEL_COUNT } from './levels';
import { TUNING as T } from './tuning';

/**
 * Level progress, saved in localStorage: the best stars earned on each level.
 *
 * Stars: 1 for landing (rough or better), 2 for a soft landing, 3 for a soft landing where every
 * stranger you helped actually caught you. Landing on a level (1 star or more) unlocks the next.
 */

const STORAGE_KEY = 'who-catches-you.levels';

let cache: number[] | undefined;

function load(): number[] {
  if (cache) return cache;
  let stars: number[] = [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    const list = parsed && typeof parsed === 'object' && Array.isArray((parsed as { stars?: unknown }).stars) ? (parsed as { stars: unknown[] }).stars : [];
    stars = list.map((v) => (typeof v === 'number' ? Math.max(0, Math.min(3, Math.round(v))) : 0));
  } catch {
    stars = []; // storage blocked: progress only lasts for this page load
  }
  while (stars.length < LEVEL_COUNT) stars.push(0);
  cache = stars.slice(0, LEVEL_COUNT);
  return cache;
}

function save(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ stars: load() }));
  } catch {
    // Storage blocked: progress only lasts for this page load.
  }
}

/** Best stars on a level (1-based), 0 if never landed. */
export function bestStars(level: number): number {
  return load()[level - 1] ?? 0;
}

/** Level 1 is always open; every other level opens once the one before it has been landed. */
export function levelUnlocked(level: number): boolean {
  if (level <= 1) return true;
  if (level > LEVEL_COUNT) return false;
  return bestStars(level - 1) >= 1;
}

/** The furthest level that's open: where the level select starts. */
export function furthestUnlocked(): number {
  let n = 1;
  while (n < LEVEL_COUNT && levelUnlocked(n + 1)) n++;
  return n;
}

export function starsFor(result: 'soft' | 'rough' | 'fail', everyHelperCaught: boolean): number {
  if (result === 'fail') return 0;
  if (result === 'rough') return 1;
  return everyHelperCaught ? 3 : 2;
}

/** Keep the best stars for a level. Returns whether this run beat the old best and whether it opened the next level. */
export function recordStars(level: number, stars: number): { improved: boolean; unlocked: boolean } {
  const list = load();
  const before = list[level - 1] ?? 0;
  const wasOpen = levelUnlocked(level + 1);
  if (stars > before) {
    list[level - 1] = stars;
    save();
  }
  return { improved: stars > before, unlocked: !wasOpen && levelUnlocked(level + 1) };
}

export function resetProgress(): void {
  cache = new Array<number>(LEVEL_COUNT).fill(0);
  failCache = new Array<number>(LEVEL_COUNT).fill(0);
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem(ASSIST_KEY);
  } catch {
    // Storage blocked.
  }
}

// ---------------------------------------------------------------- quiet assist

/**
 * Failed runs in a row per level (crushed, or a failed landing), saved in localStorage. Every
 * ASSIST_FAILS of them in a row slow that level's crack by ASSIST_STEP, up to ASSIST_MAX. Landing
 * the level (rough or soft) clears it. Nothing on screen says so.
 */
const ASSIST_KEY = 'who-catches-you.assist';

let failCache: number[] | undefined;

function loadFails(): number[] {
  if (failCache) return failCache;
  let fails: number[] = [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(ASSIST_KEY) ?? '[]');
    if (Array.isArray(parsed)) fails = parsed.map((v) => (typeof v === 'number' && v > 0 ? Math.floor(v) : 0));
  } catch {
    fails = [];
  }
  while (fails.length < LEVEL_COUNT) fails.push(0);
  failCache = fails.slice(0, LEVEL_COUNT);
  return failCache;
}

function saveFails(): void {
  try {
    window.localStorage.setItem(ASSIST_KEY, JSON.stringify(loadFails()));
  } catch {
    // Storage blocked: the streak only lasts for this page load.
  }
}

/** Failed runs in a row on a level (1-based). */
export function failStreak(level: number): number {
  return loadFails()[level - 1] ?? 0;
}

/** How much slower the crack climbs on this level (0 = normal, 0.3 = 30% slower). */
export function assistSlowdown(level: number): number {
  const every = Math.max(1, Math.round(T.ASSIST_FAILS));
  return Math.min(Math.max(0, T.ASSIST_MAX), Math.floor(failStreak(level) / every) * Math.max(0, T.ASSIST_STEP));
}

/** A hand-played run on this level failed (crushed, or the landing failed). */
export function recordFail(level: number): void {
  const list = loadFails();
  if (level < 1 || level > list.length) return;
  list[level - 1] = (list[level - 1] ?? 0) + 1;
  saveFails();
}

/** The level was landed: the crack goes back to its normal speed. */
export function clearFails(level: number): void {
  const list = loadFails();
  if (level < 1 || level > list.length || list[level - 1] === 0) return;
  list[level - 1] = 0;
  saveFails();
}
