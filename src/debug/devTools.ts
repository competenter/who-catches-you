import GUI, { type Controller } from 'lil-gui';
import type Phaser from 'phaser';
import { TUNING, PROFILES } from '../tuning';
import tuningSource from '../tuning.ts?raw';
import { debugState } from './debugState';
import { CATCH_MODE_COUNT, CATCH_MODE_LABELS, currentMode } from '../catchModes';
import { installAutopilot } from './autopilot';
import { installSoak } from './soak';
import { activeSceneKey, goToScene } from './sceneSwitch';
import { addOnboardingButton, addPlaytestButtons, copyText } from '../playtest/panel';
import { LEVEL_COUNT } from '../levels';
import { installGallery } from './gallery';

/**
 * Dev-only tuning panel. It reads src/tuning.ts as text so it can:
 *  - group values into folders by the `// --- Section ---` comments,
 *  - show each value's comment as a hover tooltip,
 *  - copy the whole file back with the current values swapped in (comments kept).
 */

type NumberBag = Record<string, number | Record<string, number>>;
const ROOTS: Record<string, NumberBag> = { TUNING, PROFILES };

/** Values that change the tower or object pools: editing them restarts the run. */
const RESTART_KEYS = new Set([
  'FLOOR_COUNT',
  'FLOOR_HEIGHT',
  'TOWER_WIDTH',
  'SKY_ABOVE_ROOF',
  'WINDOW_SILL_HEIGHT',
  'PLAYER_WIDTH',
  'PLAYER_HEIGHT',
  'CATCHER_THICKNESS',
  'SPEEDLINE_COUNT',
  'LADDER_INSET',
  'START_X',
  'STRANGER_STAND_X',
  'ART_PLAYER_HEIGHT',
  'ART_CATCHER_SOFT_HEIGHT',
  'ART_CATCHER_SPRINGY_HEIGHT',
  'ART_CATCHER_SIDEWAYS_HEIGHT',
  'ART_STRANGER_SCALE',
  'ART_WINDOW_HEIGHT',
]);

/** Hand-picked slider ranges; anything not listed gets a range from its starting value. */
const RANGES: Record<string, [number, number, number]> = {
  FLOOR_COUNT: [2, 30, 1],
  WINDOW_SILL_HEIGHT: [0, 1, 0.01],
  PLAYER_GRAVITY_SCALE: [0.1, 3, 0.01],
  SQUASH_AMOUNT: [0, 0.8, 0.01],
  CATCHER_SQUASH_MIN: [0, 1, 0.01],
  SPEEDLINE_START: [0, 1, 0.01],
  SPEEDLINE_ALPHA: [0, 1, 0.01],
  RESULT_FLASH_ALPHA: [0, 1, 0.01],
  LADDER_INSET: [0, 0.45, 0.01],
  START_X: [0, 0.9, 0.01],
  STRANGER_STAND_X: [0, 0.5, 0.01],
  CRACK_TIME_SCALE: [0.5, 2, 0.01],
  BREAD_BOUNCE: [0, 1, 0.01],
  BREAD_CARRY_SPEED: [0.2, 1, 0.01],
  RING_ZONE: [0.02, 0.6, 0.01],
  TUTORIAL_RING_ZONE: [0.02, 0.6, 0.01],
  MASH_HITS: [1, 60, 1],
  RING_HITS: [1, 10, 1],
  CATCHER_REACH: [0.1, 0.49, 0.01],
  RUMBLE_START: [0, 1, 0.01],
  restitution: [0, 1.5, 0.01],
  sideKick: [0, 1500, 1],
  DITHER_SCALE: [1, 4, 1],
  INK_SPECKLE: [0, 1, 0.01],
  MISREG_X: [-4, 4, 0.5],
  MISREG_Y: [-4, 4, 0.5],
  GRAIN_AMOUNT: [0, 0.4, 0.01],
  BOIL_FPS: [0, 24, 1],
  BOIL_AMOUNT: [0, 6, 0.1],
  BOIL_SEGMENT: [4, 40, 1],
  ART_PLAYER_HEIGHT: [8, 240, 1],
  ART_CATCHER_SOFT_HEIGHT: [4, 240, 1],
  ART_CATCHER_SPRINGY_HEIGHT: [4, 240, 1],
  ART_CATCHER_SIDEWAYS_HEIGHT: [4, 240, 1],
  ART_STRANGER_SCALE: [0.2, 3, 0.05],
  ART_WINDOW_HEIGHT: [10, 240, 1],
  INK_LINE_WIDTH: [0.5, 6, 0.1],
  GAUGE_WARN: [0.02, 0.6, 0.01],
  SLOWMO_SCALE: [0.05, 1, 0.01],
  SLOWMO_ZOOM: [0.2, 1, 0.01],
  MUSIC_DRUMS_AT: [0, 1, 0.01],
  MUSIC_PEAK_AT: [0, 1, 0.01],
  MUSIC_FILE_PEAK_RATE: [1, 1.3, 0.01],
  RUMBLE_SOUND_START: [0, 1, 0.01],
  RUMBLE_VOLUME: [0, 2, 0.01],
  WIND_VOLUME: [0, 2, 0.01],
  STEP_VOLUME: [0, 2, 0.01],
};

function autoRange(v: number): [number, number, number] {
  if (v === 0) return [0, 1, 0.01];
  const step = Number.isInteger(v) && Math.abs(v) >= 10 ? 1 : Math.pow(10, Math.floor(Math.log10(Math.abs(v))) - 2);
  return [0, Math.abs(v) * 3, step];
}

interface Entry {
  path: string[]; // e.g. ['TUNING', 'GRAVITY'] or ['PROFILES', 'soft', 'restitution']
  comment: string;
  section: string;
}

const VALUE_LINE = /^(\s*)(\w+): (-?[\d.]+(?:e-?\d+)?),(\s*\/\/\s*(.*))?$/;
const OPEN_LINE = /^\s*(?:export const )?(\w+)(?: =|:) \{\s*$/;
const CLOSE_LINE = /^\s*\}[;,]?\s*$/;
const SECTION_LINE = /^\s*\/\/ --- (.+) ---\s*$/;

/** Walk tuning.ts line by line, tracking which object each `key: number,` line belongs to. */
function scanSource(onValue: (lineIndex: number, entry: Entry) => void): string[] {
  const lines = tuningSource.split('\n');
  const stack: string[] = [];
  let section = '';
  lines.forEach((line, i) => {
    const sec = SECTION_LINE.exec(line);
    if (sec) {
      section = sec[1]!;
      return;
    }
    const open = OPEN_LINE.exec(line);
    if (open) {
      stack.push(open[1]!);
      if (stack.length === 1) section = '';
      return;
    }
    if (CLOSE_LINE.test(line)) {
      stack.pop();
      return;
    }
    const val = VALUE_LINE.exec(line);
    if (val && stack.length > 0) {
      onValue(i, { path: [...stack, val[2]!], comment: val[5] ?? '', section });
    }
  });
  return lines;
}

function getAt(path: string[]): { obj: Record<string, number>; key: string } | null {
  let cur: unknown = ROOTS;
  for (const p of path.slice(0, -1)) {
    if (typeof cur !== 'object' || cur === null) return null;
    cur = (cur as Record<string, unknown>)[p];
  }
  const key = path[path.length - 1]!;
  if (typeof cur !== 'object' || cur === null || typeof (cur as Record<string, unknown>)[key] !== 'number') return null;
  return { obj: cur as Record<string, number>, key };
}

function formatNumber(v: number): string {
  return String(Number(v.toPrecision(6)));
}

/** The full tuning.ts text with every number replaced by its live value. */
function buildSource(): string {
  const lines = scanSource(() => {});
  scanSource((i, entry) => {
    const at = getAt(entry.path);
    if (!at) return;
    lines[i] = lines[i]!.replace(VALUE_LINE, (_m, indent: string, key: string, old: string, tail?: string) => {
      const live = at.obj[at.key]!;
      const text = Number(old) === live ? old : formatNumber(live); // keep "1.0" style when unchanged
      return `${indent}${key}: ${text},${tail ?? ''}`;
    });
  });
  return lines.join('\n');
}

/** Copy numbers from `src` into `dst` in place, so lil-gui keeps pointing at the same objects. */
function deepAssign(dst: Record<string, unknown>, src: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(src)) {
    const cur = dst[k];
    if (typeof v === 'object' && v !== null && typeof cur === 'object' && cur !== null) {
      deepAssign(cur as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      dst[k] = v;
    }
  }
}

export function installDevTools(game: Phaser.Game): void {
  installGallery(game);
  // Restart whichever scene is running. A fall replays with the same catchers (Phaser keeps its start data).
  const restart = () => {
    const key = activeSceneKey(game);
    if (key) game.scene.getScene(key)?.scene.restart();
  };
  const defaults = JSON.parse(JSON.stringify(ROOTS)) as Record<string, NumberBag>;

  const gui = new GUI({ title: 'Tuning (` to hide)', width: 330 });
  gui.domElement.style.maxHeight = '100vh';
  gui.domElement.style.overflowY = 'auto';

  const actions = {
    copy: async () => {
      const text = buildSource();
      const ok = await copyText(text);
      console.log(ok ? '[tuning] copied tuning.ts to clipboard' : '[tuning] copy failed, here it is:\n' + text);
      copyBtn.name(ok ? 'Copied! Paste over src/tuning.ts' : 'Copy failed (see console)');
      setTimeout(() => copyBtn.name('Copy as TypeScript'), 2000);
    },
    restart,
    reset: () => {
      deepAssign(ROOTS, defaults);
      gui.controllersRecursive().forEach((c) => c.updateDisplay());
      restart();
    },
  };
  const copyBtn = gui.add(actions, 'copy').name('Copy as TypeScript');
  gui.add(actions, 'restart').name('Restart scene (R)');
  gui.add({ fall: () => goToScene(game, 'Fall', { origin: 'test' }) }, 'fall').name('Test fall, skip the climb (C)');
  // Straight into any level, locked or not (the home page's level select goes through the locks).
  const levelPick = { level: 1, climb: () => goToScene(game, 'Climb', { level: levelPick.level }) };
  gui.add(levelPick, 'level', Object.fromEntries(Array.from({ length: LEVEL_COUNT }, (_, i) => [`Level ${i + 1}`, i + 1]))).name('Level');
  gui.add(levelPick, 'climb').name('New climb (that level)');
  gui.add({ tutorial: () => goToScene(game, 'Climb', { level: 'tutorial' }) }, 'tutorial').name('Tutorial');
  gui.add({ story: () => goToScene(game, 'Story') }, 'story').name('Story');
  gui.add({ home: () => goToScene(game, 'Home') }, 'home').name('Home page');
  gui.add(actions, 'reset').name('Reset to file values');

  addPlaytestButtons(gui.addFolder('Playtest log').close());

  const folders = new Map<string, GUI>();
  const folderFor = (name: string): GUI => {
    let f = folders.get(name);
    if (!f) {
      f = gui.addFolder(name);
      folders.set(name, f);
    }
    return f;
  };
  // The Onboarding folder also holds that section's tuning values (added below).
  addOnboardingButton(folderFor('Onboarding'), () => goToScene(game, 'Home'));

  let modeCtrl: Controller | undefined;
  scanSource((_i, entry) => {
    const at = getAt(entry.path);
    if (!at) return;
    const folderName = entry.path[0] === 'TUNING' ? entry.section || 'Tuning' : entry.path.slice(0, -1).join(' / ');
    let c: Controller;
    if (at.key === 'CATCH_MODE') {
      // Dropdown instead of a slider; switching restarts the run.
      const options = Object.fromEntries(Object.entries(CATCH_MODE_LABELS).map(([id, label]) => [label, Number(id)]));
      c = folderFor(folderName).add(at.obj, at.key, options).onChange(restart);
      modeCtrl = c;
    } else if (at.key.endsWith('_ON')) {
      // 0/1 switches in the file, checkboxes in the panel.
      const { obj, key } = at;
      const toggle = {
        get on() {
          return obj[key] !== 0;
        },
        set on(v: boolean) {
          obj[key] = v ? 1 : 0;
        },
      };
      c = folderFor(folderName).add(toggle, 'on').name(key);
    } else {
      const [min, max, step] = RANGES[at.key] ?? autoRange(at.obj[at.key]!);
      c = folderFor(folderName).add(at.obj, at.key, min, max, step);
    }
    c.domElement.title = entry.comment;
    if (RESTART_KEYS.has(at.key)) c.onFinishChange(restart).name(`${at.key} ↻`);
  });

  const setVisible = (v: boolean) => {
    debugState.visible = v;
    gui.show(v);
  };
  setVisible(false);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Backquote') {
      e.preventDefault();
      setVisible(!debugState.visible);
    } else if (e.code === 'KeyM' && !(document.activeElement instanceof HTMLInputElement)) {
      // Cycle catch modes. A fall restarts with the same catchers; during the climb the new mode
      // just applies to the coming fall.
      TUNING.CATCH_MODE = (currentMode(TUNING.CATCH_MODE) + 1) % CATCH_MODE_COUNT;
      modeCtrl?.updateDisplay();
      if (activeSceneKey(game) === 'Fall') restart();
    } else if (e.code === 'KeyC' && !(document.activeElement instanceof HTMLInputElement)) {
      // Skip the climb: a fall with the six test catchers, Space to collapse, R to replay it.
      goToScene(game, 'Fall', { origin: 'test' });
    }
  });

  installAutopilot(game);
  installSoak(game);
}
