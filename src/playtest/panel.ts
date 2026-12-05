import GUI from 'lil-gui';
import { clearRuns, loadRuns, runsToMarkdown } from './log';
import { resetOnboarding } from '../onboarding';

/**
 * Playtest log buttons. In dev builds they are a folder in the tuning panel. In a production
 * build opened with ?playtest they are their own small panel, hidden until the backtick key,
 * so playtesters never see text in the game.
 */

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard blocked (e.g. no focus): fall back to a hidden textarea.
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** Add "Copy playtest log" and "Clear log" to `parent` (a lil-gui panel or folder). */
export function addPlaytestButtons(parent: GUI): void {
  const copyLabel = () => `Copy playtest log (${loadRuns().length} runs)`;
  const actions = {
    copy: async () => {
      const text = runsToMarkdown(loadRuns());
      const ok = await copyText(text);
      console.log(ok ? '[playtest] copied the log to the clipboard' : '[playtest] copy failed, here it is:\n' + text);
      copyBtn.name(ok ? 'Copied! Paste it anywhere' : 'Copy failed (see console)');
      setTimeout(() => copyBtn.name(copyLabel()), 2000);
    },
    clear: () => {
      const n = loadRuns().length;
      if (n === 0 || window.confirm(`Delete all ${n} logged runs? This can't be undone.`)) {
        clearRuns();
        copyBtn.name(copyLabel());
      }
    },
  };
  const copyBtn = parent.add(actions, 'copy').name(copyLabel());
  parent.add(actions, 'clear').name('Clear log');
  // Keep the run count fresh whenever the panel is opened or hovered.
  parent.domElement.addEventListener('pointerenter', () => copyBtn.name(copyLabel()));
}

/**
 * "Reset onboarding": brings back the keycap hints (stored until a full run is finished, and the
 * help hints until each action has been done once), the first-visit tutorial (levels go to it
 * again), the level progress (stars and unlocks) and the once-per-session moments (opening pan,
 * slow first fall, long first catch). Then `restart` runs.
 */
export function addOnboardingButton(parent: GUI, restart: () => void): void {
  parent
    .add({ reset: () => (resetOnboarding(), restart()) }, 'reset')
    .name('Reset onboarding (tutorial, hints, stars, unlocks)');
}

/** Production builds with ?playtest: a panel with only the log buttons, toggled with backtick. */
export function installPlaytestPanel(): void {
  const gui = new GUI({ title: 'Playtest log (` to hide)', width: 280 });
  addPlaytestButtons(gui);
  addOnboardingButton(gui, () => window.location.reload());
  let visible = false;
  gui.show(visible);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Backquote') {
      e.preventDefault();
      visible = !visible;
      gui.show(visible);
    }
  });
}
