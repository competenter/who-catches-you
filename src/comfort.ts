/**
 * Comfort settings, saved in localStorage and set from the home page (two icon toggles under the
 * sound card): reduce screen shake, and reduce flashing. They change only how things look, never
 * the game: with reduced shake the camera never shakes or trembles; with reduced flashing the
 * full-screen colour flashes are skipped and the helpers' windows glow without pulsing.
 */

export interface ComfortSettings {
  calmShake: boolean;
  calmFlash: boolean;
}

const STORAGE_KEY = 'who-catches-you.comfort';

let current: ComfortSettings | undefined;
const listeners = new Set<(s: ComfortSettings) => void>();

function load(): ComfortSettings {
  try {
    const v = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<ComfortSettings>;
    return { calmShake: v.calmShake === true, calmFlash: v.calmFlash === true };
  } catch {
    return { calmShake: false, calmFlash: false }; // storage blocked or corrupt
  }
}

export function comfort(): Readonly<ComfortSettings> {
  current ??= load();
  return current;
}

export function updateComfort(change: Partial<ComfortSettings>): void {
  current = { ...comfort(), ...change };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage blocked: the setting lasts for this page load.
  }
  for (const l of listeners) l(current);
}

/** Call the listener on every change. Returns the unsubscribe function. */
export function onComfort(listener: (s: ComfortSettings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Multiplies every camera shake and tremble: 0 with reduced shake. */
export function shakeScale(): number {
  return comfort().calmShake ? 0 : 1;
}

/** False with reduced flashing: full-screen flashes are skipped. */
export function flashesOn(): boolean {
  return !comfort().calmFlash;
}
