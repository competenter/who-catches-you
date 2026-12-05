import type { ProfileName } from '../tuning';
import { CATCH_MODE_LABELS, type CatchModeId } from '../catchModes';

/**
 * Playtest log: every run played by hand (a climb that ends crushed, or a climb plus its fall
 * that lands) is saved to localStorage. Autopilot runs and dev test falls are never saved.
 *
 * On in dev builds, and in production builds opened with ?playtest in the URL, so family
 * playtests of the itch.io build can be logged and copied out later.
 */

export type PlaytestOutcome = 'crushed' | 'soft' | 'rough' | 'fail';

/** One helped stranger: where, what type, and how long helping took (s). Runs saved before levels have no secs. */
export interface HelpedEntry {
  floor: number;
  type: ProfileName;
  secs?: number;
}

export interface PlaytestRun {
  /** ISO date and time the run ended. */
  at: string;
  /** Level 1-5. Runs saved before there were levels have none (the old 12-floor tower). */
  level?: number;
  mode: CatchModeId;
  helped: HelpedEntry[];
  /** Seconds on the deadline clock when the climb ended. */
  timeUsed: number;
  limit: number;
  outcome: PlaytestOutcome;
  /** The value the landing was judged on (speed in 0 and A, fall energy in B); null when crushed. */
  landing: number | null;
  /** Catchers that actually caught the player in the fall. */
  caught: number;
}

/** What the climb hands the fall so the fall can save the whole run when it lands. */
export interface PendingRun {
  level: number;
  helped: HelpedEntry[];
  timeUsed: number;
  limit: number;
}

const STORAGE_KEY = 'who-catches-you.playtest-log';

let enabledCache: boolean | undefined;

export function playtestEnabled(): boolean {
  if (enabledCache === undefined) {
    let param = false;
    try {
      param = new URLSearchParams(window.location.search).has('playtest');
    } catch {
      param = false;
    }
    enabledCache = import.meta.env.DEV || param;
  }
  return enabledCache;
}

export function loadRuns(): PlaytestRun[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const runs: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(runs) ? (runs as PlaytestRun[]) : [];
  } catch {
    return [];
  }
}

export function recordRun(run: Omit<PlaytestRun, 'at'>): void {
  if (!playtestEnabled()) return;
  const runs = loadRuns();
  runs.push({ at: new Date().toISOString(), ...run });
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(runs));
  } catch (e) {
    console.warn('[playtest] could not save the run', e);
  }
}

export function clearRuns(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: nothing was saved anyway.
  }
}

// ---------------------------------------------------------------- markdown export

const OUTCOMES: PlaytestOutcome[] = ['crushed', 'soft', 'rough', 'fail'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Local date and time, e.g. 2026-11-20 14:03. */
function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function modeLabel(mode: CatchModeId): string {
  return CATCH_MODE_LABELS[mode] ?? String(mode);
}

function row(cells: (string | number)[]): string {
  return `| ${cells.join(' | ')} |`;
}

function pct(n: number, total: number): string {
  return total > 0 ? `${n} (${Math.round((n / total) * 100)}%)` : '0';
}

function summaryRow(label: string, runs: PlaytestRun[]): string {
  const avg = runs.length ? runs.reduce((sum, r) => sum + r.helped.length, 0) / runs.length : 0;
  return row([label, runs.length, avg.toFixed(1), ...OUTCOMES.map((o) => pct(runs.filter((r) => r.outcome === o).length, runs.length))]);
}

const TYPES: ProfileName[] = ['soft', 'springy', 'sideways'];
const TYPE_LABEL: Record<ProfileName, string> = { soft: 'baker (fetch)', springy: 'blacksmith (mash)', sideways: 'kid (timing)' };

function levelLabel(r: PlaytestRun): string {
  return r.level === undefined ? 'old' : String(r.level);
}

/** Every run as a markdown table, then a summary split by catch mode. */
export function runsToMarkdown(runs: PlaytestRun[]): string {
  const lines: string[] = [
    '## Playtest runs',
    '',
    row(['#', 'date', 'level', 'mode', 'helped (help time)', 'time used', 'limit', 'outcome', 'landing', 'caught']),
    row(['--:', '---', '--:', '---', '---', '--:', '--:', '---', '--:', '--:']),
  ];
  runs.forEach((r, i) => {
    lines.push(
      row([
        i + 1,
        formatDate(r.at),
        levelLabel(r),
        modeLabel(r.mode),
        r.helped.map((h) => `f${h.floor} ${h.type}${h.secs !== undefined ? ` (${h.secs.toFixed(1)} s)` : ''}`).join(', ') || '-',
        `${r.timeUsed.toFixed(1)} s`,
        `${r.limit} s`,
        r.outcome,
        r.landing === null ? '-' : r.landing,
        r.outcome === 'crushed' ? '-' : r.caught,
      ]),
    );
  });

  lines.push('', '## Summary', '', `Runs: ${runs.length}`, '');
  lines.push(row(['mode', 'runs', 'avg helps', ...OUTCOMES]));
  lines.push(row(['---', '--:', '--:', ...OUTCOMES.map(() => '--:')]));
  const modes = [...new Set(runs.map((r) => r.mode))].sort((a, b) => a - b);
  for (const m of modes) lines.push(summaryRow(modeLabel(m), runs.filter((r) => r.mode === m)));
  lines.push(summaryRow('**all**', runs));

  lines.push('', row(['level', 'runs', 'avg helps', ...OUTCOMES]));
  lines.push(row(['---', '--:', '--:', ...OUTCOMES.map(() => '--:')]));
  const levels = [...new Set(runs.map(levelLabel))].sort();
  for (const l of levels) lines.push(summaryRow(l, runs.filter((r) => levelLabel(r) === l)));

  // How long each help action really takes people.
  lines.push('', row(['help', 'times measured', 'average', 'fastest']));
  lines.push(row(['---', '--:', '--:', '--:']));
  for (const t of TYPES) {
    const secs = runs.flatMap((r) => r.helped.filter((h) => h.type === t && h.secs !== undefined).map((h) => h.secs!));
    const avg = secs.length ? `${(secs.reduce((a, b) => a + b, 0) / secs.length).toFixed(1)} s` : '-';
    const best = secs.length ? `${Math.min(...secs).toFixed(1)} s` : '-';
    lines.push(row([TYPE_LABEL[t], secs.length, avg, best]));
  }
  return lines.join('\n') + '\n';
}
