import * as Tone from 'tone';
import { TUNING as T } from '../tuning';
import { SOUNDS, type SfxName } from './sounds';
import { zzfxSamples } from './zzfx';
import { MusicDirector, type Landing, type Section } from './music';
import { audioSettings, onAudioSettings, toggleMute, type AudioSettings } from './settings';
import { typingInDom } from '../scenes/nav';

/**
 * The audio engine. Browsers block sound until the page gets a click or key press, so nothing
 * is built until then (installAudio listens for it); calls made before that are remembered
 * (music section, loop levels) or dropped (one-shot sounds).
 *
 * Graph: SFX → sfx bus ─┐
 *        music → reverb → music bus ─┴→ limiter → destination (muted by the mute setting)
 * Volume sliders set the bus gains (squared, so the slider feels even); mute mutes the destination.
 */

export type { Landing, Section } from './music';

/** Make-up gain on each bus so full sliders sit at a normal game loudness (the limiter catches peaks). */
const SFX_GAIN = 2.5;
const MUSIC_GAIN = 2.8;

interface LoopChain {
  source: Tone.ToneBufferSource;
  filter: Tone.Filter;
  gain: Tone.Gain;
  /** Last values sent, so unchanged frames don't schedule new ramps. */
  level: number;
  freq: number;
}

/** The graph is built (possibly while the context is still suspended). */
let built = false;
/** The context is running: sounds and music can play. */
let ready = false;
let sfxBus!: Tone.Gain;
let musicBus!: Tone.Gain;
let director!: MusicDirector;
let wind: LoopChain | undefined;
let rumble: LoopChain | undefined;
const takes = new Map<string, Tone.ToneAudioBuffer[]>();

// Wanted state, kept before unlock and applied once audio starts.
let wantSection: Section | null = null;
let windSpeed = 0;
let rumbleLevel = 0;
/** The pause card is up: the music is ducked and its transport stopped. */
let paused = false;
/** Music bus level while paused (fraction of normal). */
const PAUSE_DUCK = 0.3;

/**
 * Build the audio graph now (a suspended context accepts it fine) and unlock the context on the
 * first gesture that browsers accept. Music asked for before the context runs is remembered in
 * `wantSection` and starts the moment the context's state becomes "running", whichever gesture
 * (or other event) got it there. Call once at startup.
 */
export function installAudio(): void {
  build();
  const raw = Tone.getContext().rawContext as unknown as EventTarget & { state: string };
  raw.addEventListener('statechange', checkRunning);
  // Chrome only counts some events as activation (not a mouse pointerdown), so listen to all of
  // them and keep listening: any gesture while the context isn't running tries to resume it.
  for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'click', 'keydown', 'keyup', 'touchstart', 'touchend']) {
    window.addEventListener(ev, tryResume, true);
  }
  // Also try right away (works when the browser already allows autoplay for this site).
  tryResume();
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyN' && !e.repeat && !typingInDom()) toggleMute();
  });
}

function tryResume(): void {
  if (Tone.getContext().rawContext.state === 'running') {
    checkRunning();
    return;
  }
  void Tone.start().then(checkRunning, () => {});
}

/** Called on every context state change and after each resume attempt. */
function checkRunning(): void {
  if (Tone.getContext().rawContext.state !== 'running') {
    ready = false;
    return;
  }
  if (ready) return;
  ready = true;
  Tone.getTransport().start();
  director.setSection(wantSection);
  setWind(windSpeed);
  setRumble(rumbleLevel);
}

function build(): void {
  if (built) return;
  built = true;
  const limiter = new Tone.Limiter(-1.5).toDestination();
  sfxBus = new Tone.Gain(1).connect(limiter);
  musicBus = new Tone.Gain(1).connect(limiter);
  const reverb = new Tone.Reverb({ decay: 2.6, preDelay: 0.02, wet: 0.28 }).connect(musicBus);
  director = new MusicDirector(reverb);

  const sr = Tone.getContext().sampleRate;
  for (const [name, def] of Object.entries(SOUNDS)) {
    const n = 'variants' in def ? (def.variants ?? 1) : 1;
    takes.set(
      name,
      Array.from({ length: n }, () => Tone.ToneAudioBuffer.fromArray(zzfxSamples(def.zzfx, sr))),
    );
  }
  const bed = takes.get('noiseBed')![0]!;
  wind = makeLoop(bed, 'lowpass', 1.2);
  rumble = makeLoop(bed, 'lowpass', 2.5);

  applySettings(audioSettings());
  onAudioSettings(applySettings);

  const meter = new Tone.Meter();
  limiter.connect(meter);
  // Read-only probe for tests (and the console): context state, wanted section, output level.
  (window as unknown as { __audioProbe: object }).__audioProbe = {
    state: () => Tone.getContext().rawContext.state,
    ready: () => ready,
    muted: () => Tone.getDestination().mute,
    want: () => wantSection,
    playing: () => director.playing(),
    level: () => meter.getValue(),
    transport: () => Tone.getTransport().state,
  };
  if (import.meta.env.DEV) {
    // Poke at it from the console: __audio.meter.getValue() is the output level in dB.
    (window as unknown as { __audio: object }).__audio = { Tone, meter, director, sfx, enterSection, climbMusic, fallCatchNote, fallLandMusic, setWind, setRumble };
  }
}

function makeLoop(buffer: Tone.ToneAudioBuffer, type: BiquadFilterType, q: number): LoopChain {
  const gain = new Tone.Gain(0).connect(sfxBus);
  const filter = new Tone.Filter({ type, frequency: 200, Q: q }).connect(gain);
  const source = new Tone.ToneBufferSource({ url: buffer, loop: true }).connect(filter);
  source.start();
  return { source, filter, gain, level: 0, freq: 200 };
}

function setLoop(chain: LoopChain | undefined, level: number, freq: number): void {
  if (!chain) return;
  if (Math.abs(level - chain.level) > 0.004 || (level === 0 && chain.level !== 0)) {
    chain.gain.gain.rampTo(level, 0.08);
    chain.level = level;
  }
  if (Math.abs(freq - chain.freq) > chain.freq * 0.02) {
    chain.filter.frequency.rampTo(freq, 0.08);
    chain.freq = freq;
  }
}

function applySettings(s: AudioSettings): void {
  if (!built) return;
  sfxBus.gain.rampTo(SFX_GAIN * s.sfx * s.sfx, 0.05);
  musicBus.gain.rampTo(MUSIC_GAIN * s.music * s.music * (paused ? PAUSE_DUCK : 1), 0.05);
  Tone.getDestination().mute = s.muted;
}

// ---------------------------------------------------------------- sound effects

export interface SfxOptions {
  /** Gain multiplier (1 = as designed). */
  volume?: number;
  /** Playback rate: 2 is an octave up and twice as short. */
  rate?: number;
  /** Seconds from now. */
  delay?: number;
}

/** Play a one-shot sound. Dropped silently before audio is unlocked. */
export function sfx(name: SfxName, opts: SfxOptions = {}): void {
  if (!ready) return;
  const list = takes.get(name);
  const buffer = list?.[Math.floor(Math.random() * list.length)];
  if (!buffer) return;
  const volume = opts.volume ?? 1;
  if (volume <= 0) return;
  const source = new Tone.ToneBufferSource({ url: buffer, playbackRate: opts.rate ?? 1 });
  const gain = volume === 1 ? undefined : new Tone.Gain(volume).connect(sfxBus);
  source.connect(gain ?? sfxBus);
  source.onended = () => {
    source.dispose();
    gain?.dispose();
  };
  source.start(Tone.now() + (opts.delay ?? 0));
}

/** Wind during the fall: louder and brighter with speed (0 = still, 1 = terminal velocity). */
export function setWind(speed01: number): void {
  windSpeed = Math.min(1, Math.max(0, speed01));
  const s = windSpeed;
  setLoop(wind, s <= 0 ? 0 : T.WIND_VOLUME * (0.12 + 0.88 * s * s), 220 * 2 ** (s * 4.2));
}

/** The crack's low rumble (0 = silent, 1 = the crack is at the roof). */
export function setRumble(level01: number): void {
  rumbleLevel = Math.min(1, Math.max(0, level01));
  const k = rumbleLevel;
  setLoop(rumble, T.RUMBLE_VOLUME * k * k, 140 + 360 * k);
}

// ---------------------------------------------------------------- music

/**
 * The pause card went up (or away): the music ducks and its loops stop where they are, the wind
 * and rumble go quiet (the scene sets them again each frame once it runs).
 */
export function setPaused(on: boolean): void {
  if (paused === on) return;
  paused = on;
  setWind(0);
  setRumble(0);
  if (!built) return;
  applySettings(audioSettings());
  if (!ready) return;
  const transport = Tone.getTransport();
  if (on) transport.pause();
  else transport.start();
}

/** A scene starts: play its music and silence the continuous sounds (the scene sets them again each frame). */
export function enterSection(section: Section | null): void {
  wantSection = section;
  setWind(0);
  setRumble(0);
  if (ready) director.setSection(section);
}

/** Climb: how far the crack is up (0-1). Drives the drums and the final push. */
export function climbMusic(progress01: number): void {
  if (ready) director.progress(progress01);
}

/** Fall: someone caught you; the next note of the tune. */
export function fallCatchNote(): void {
  if (ready) director.catchNote();
}

/** Fall: the landing resolves the tune (soft), leaves it hanging (rough) or cuts it (fail). */
export function fallLandMusic(result: Landing): void {
  if (ready) director.land(result);
}

/** Stop the music dead (crushed). */
export function cutMusic(): void {
  wantSection = null;
  if (ready) director.cut();
}
