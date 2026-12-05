/**
 * Music volume, SFX volume and mute, saved in localStorage so they survive reloads. The home
 * page's controls and the N key change them; the audio engine listens and applies them.
 */

export interface AudioSettings {
  /** 0-1, the music slider. */
  music: number;
  /** 0-1, the SFX slider. */
  sfx: number;
  muted: boolean;
}

const STORAGE_KEY = 'who-catches-you.audio';
const DEFAULTS: AudioSettings = { music: 0.7, sfx: 0.8, muted: false };

const clamp01 = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;

function load(): AudioSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const v = JSON.parse(raw) as Partial<AudioSettings>;
    return { music: clamp01(v.music, DEFAULTS.music), sfx: clamp01(v.sfx, DEFAULTS.sfx), muted: v.muted === true };
  } catch {
    return { ...DEFAULTS }; // storage blocked or corrupt: defaults for this page load
  }
}

function save(s: AudioSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Storage blocked: the settings only last for this page load.
  }
}

let current: AudioSettings | undefined;
const listeners = new Set<(s: AudioSettings) => void>();

export function audioSettings(): Readonly<AudioSettings> {
  current ??= load();
  return current;
}

export function updateAudioSettings(change: Partial<AudioSettings>): void {
  const next = { ...audioSettings(), ...change };
  next.music = clamp01(next.music, DEFAULTS.music);
  next.sfx = clamp01(next.sfx, DEFAULTS.sfx);
  current = next;
  save(next);
  for (const l of listeners) l(next);
}

export function toggleMute(): void {
  updateAudioSettings({ muted: !audioSettings().muted });
}

/** Call the listener on every change. Returns the unsubscribe function. */
export function onAudioSettings(listener: (s: AudioSettings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
