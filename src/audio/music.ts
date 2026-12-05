import * as Tone from 'tone';
import files from 'virtual:audio';
import { TUNING as T } from '../tuning';

/**
 * Adaptive music, generated in code with Tone.js. One section plays at a time:
 *
 * - home: a calm loop in D major.
 * - climb: a driving loop in D minor that builds with the race. Drums come in once the crack
 *   passes MUSIC_DRUMS_AT; past MUSIC_PEAK_AT the tempo rises and a higher layer comes in.
 * - fall: one held note. Each catch plays the next note of a short rising melody, so the more
 *   people catch you, the more of the tune you hear. A soft landing resolves it on a full chord,
 *   a rough one stops on an unresolved chord, a fail cuts to silence.
 *
 * If public/audio/<section>.mp3 exists (see virtual:audio), that file loops instead of the
 * generated music for that section. A climb file speeds up a little past MUSIC_PEAK_AT; a fall
 * file plays no catch notes or landing chords (they'd clash with it) and fades or cuts on landing.
 */

export type Section = 'home' | 'climb' | 'fall';
export type Landing = 'soft' | 'rough' | 'fail';

type Notes = readonly string[];

/**
 * Start a loop on the transport's current tick. Loop.start() with no time converts the clock's
 * seconds at the current tempo, which lands far in the future after a tempo change.
 */
function startNow(loop: Tone.Loop): Tone.Loop {
  return loop.start(`${Tone.getTransport().ticks + 1}i`);
}

/**
 * True for a loop step whose time has already passed. After the page stalls (a slow scene start,
 * a busy main thread) Tone catches up on the missed steps all at once, and their start times get
 * clamped to "now", which makes a mono synth throw ("Start time must be strictly greater than
 * previous start time"). Late notes are dropped instead; the step count still advances, so the
 * bars stay in place.
 */
function late(time: number): boolean {
  return time < Tone.immediate();
}

// ---------------------------------------------------------------- base track

abstract class Track {
  /** This track's own fader, so tracks can crossfade. */
  readonly out: Tone.Gain;
  private readonly owned: { dispose(): unknown }[] = [];
  private disposed = false;

  constructor(
    readonly section: Section,
    dest: Tone.InputNode,
  ) {
    this.out = new Tone.Gain(0).connect(dest);
  }

  /** Keep a node so dispose() can free it. */
  protected own<N extends { dispose(): unknown }>(node: N): N {
    this.owned.push(node);
    return node;
  }

  start(): void {
    this.out.gain.rampTo(1, 0.25);
    this.begin();
  }

  protected abstract begin(): void;
  /** Stop scheduling new notes (tails keep ringing until the fade ends). */
  protected abstract halt(): void;

  /** The same section was asked for again (a climb restart): go back to the start of the build. */
  reset(): void {}
  /** Climb: how far the crack is up the tower (0-1). */
  progress(_p: number): void {}
  /** Fall: someone caught you. */
  catchNote(): void {}
  /** Fall: the landing. */
  land(_result: Landing): void {}

  /** Fade out over `seconds`, then free everything. */
  stop(seconds: number): void {
    if (this.disposed) return;
    this.halt();
    this.out.gain.cancelScheduledValues(Tone.now());
    this.out.gain.rampTo(0, Math.max(0.02, seconds));
    window.setTimeout(() => this.dispose(), seconds * 1000 + 400);
  }

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const n of this.owned) n.dispose();
    this.out.dispose();
  }
}

// ---------------------------------------------------------------- instruments

function pluck(dest: Tone.InputNode, volume: number, type: 'sine' | 'triangle' = 'sine'): Tone.PolySynth {
  const s = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type },
    envelope: { attack: 0.005, decay: 0.35, sustain: 0.08, release: 0.9 },
  });
  s.volume.value = volume;
  return s.connect(dest);
}

function pad(dest: Tone.InputNode, volume: number, attack = 0.6, release = 2.2): Tone.PolySynth {
  const s = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'triangle' },
    envelope: { attack, decay: 0.4, sustain: 0.7, release },
  });
  s.volume.value = volume;
  return s.connect(dest);
}

function bass(dest: Tone.InputNode, volume: number): Tone.MonoSynth {
  const s = new Tone.MonoSynth({
    oscillator: { type: 'sawtooth' },
    filter: { Q: 1, type: 'lowpass', rolloff: -24 },
    envelope: { attack: 0.005, decay: 0.2, sustain: 0.5, release: 0.2 },
    filterEnvelope: { attack: 0.005, decay: 0.15, sustain: 0.2, release: 0.2, baseFrequency: 180, octaves: 2.5 },
  });
  s.volume.value = volume;
  return s.connect(dest);
}

// ---------------------------------------------------------------- home

const HOME_CHORDS: Notes[] = [
  ['D3', 'F#3', 'A3', 'C#4'], // Dmaj7
  ['B2', 'D3', 'F#3', 'A3'], // Bm7
  ['G2', 'B2', 'D3', 'F#3'], // Gmaj7
  ['A2', 'C#3', 'E3', 'B3'], // A add9
];
const HOME_BASS: Notes = ['D2', 'B1', 'G1', 'A1'];
/** Which chord tone (an octave up) each 8th note of a bar plays. */
const HOME_ARP = [0, 1, 2, 3, 1, 2, 3, 2];

class HomeTrack extends Track {
  private loop?: Tone.Loop;
  private step = 0;

  protected begin(): void {
    const transport = Tone.getTransport();
    transport.bpm.cancelScheduledValues(Tone.now());
    transport.bpm.value = T.MUSIC_HOME_BPM;
    const padSynth = this.own(pad(this.out, -24, 1.2, 3));
    const arp = this.own(pluck(this.out, -17));
    const low = this.own(pluck(this.out, -14, 'triangle'));
    this.loop = this.own(
      new Tone.Loop((time) => {
        const step = this.step++;
        if (late(time)) return;
        const bar = Math.floor(step / 16) % HOME_CHORDS.length;
        const chord = HOME_CHORDS[bar]!;
        const s = step % 16;
        if (s === 0) {
          padSynth.triggerAttackRelease(chord as string[], '1m', time, 0.6);
          low.triggerAttackRelease(HOME_BASS[bar]!, '2n', time, 0.8);
        }
        if (s === 8) low.triggerAttackRelease(HOME_BASS[bar]!, '4n', time, 0.5);
        if (s % 2 === 0) {
          const note = Tone.Frequency(chord[HOME_ARP[s / 2]!]!).transpose(12);
          // A little swing in the velocity so it breathes.
          arp.triggerAttackRelease(note.toNote(), '8n', time, s % 4 === 0 ? 0.55 : 0.35);
        }
      }, '16n'),
    );
    startNow(this.loop);
  }

  protected halt(): void {
    this.loop?.stop();
  }
}

// ---------------------------------------------------------------- climb

const CLIMB_CHORDS: Notes[] = [
  ['D3', 'F3', 'A3'], // Dm
  ['A#2', 'D3', 'F3'], // Bb
  ['F2', 'A2', 'C3'], // F
  ['C3', 'E3', 'G3'], // C
];
const CLIMB_BASS: Notes = ['D2', 'A#1', 'F2', 'C2'];
const CLIMB_ARP = [0, 1, 2, 1, 0, 1, 2, 1];
/** The high layer past the peak: 16ths over the chord, two octaves up. */
const CLIMB_LEAD = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 2, 1];

class ClimbTrack extends Track {
  private loop?: Tone.Loop;
  private step = 0;
  private wantDrums = false;
  private wantPeak = false;
  /** Layers only come in (or drop out) on a bar line, so they land on the beat. */
  private drums = false;
  private peak = false;

  protected begin(): void {
    const transport = Tone.getTransport();
    transport.bpm.cancelScheduledValues(Tone.now());
    transport.bpm.value = T.MUSIC_CLIMB_BPM;
    const low = this.own(bass(this.out, -13));
    const arp = this.own(pluck(this.out, -17, 'triangle'));
    const chords = this.own(pad(this.out, -27, 0.3, 1.2));
    const leadFilter = this.own(new Tone.Filter(2600, 'lowpass').connect(this.out));
    const lead = this.own(pluck(leadFilter, -22, 'triangle'));
    lead.set({ oscillator: { type: 'square' }, envelope: { attack: 0.003, decay: 0.12, sustain: 0.05, release: 0.15 } });
    const kick = this.own(
      new Tone.MembraneSynth({ pitchDecay: 0.04, octaves: 4, envelope: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.1 } }).connect(this.out),
    );
    kick.volume.value = -9;
    const snareFilter = this.own(new Tone.Filter(1900, 'bandpass').connect(this.out));
    const snare = this.own(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.16, sustain: 0 } }).connect(snareFilter));
    snare.volume.value = -9;
    const hatFilter = this.own(new Tone.Filter(7500, 'highpass').connect(this.out));
    const hat = this.own(new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.04, sustain: 0 } }).connect(hatFilter));
    hat.volume.value = -20;

    this.loop = this.own(
      new Tone.Loop((time) => {
        const step = this.step++;
        const s = step % 16;
        if (s === 0) {
          this.drums = this.wantDrums;
          this.peak = this.wantPeak;
        }
        if (late(time)) return;
        const bar = Math.floor(step / 16) % CLIMB_CHORDS.length;
        const chord = CLIMB_CHORDS[bar]!;
        if (s === 0) chords.triggerAttackRelease(chord as string[], '1m', time, 0.5);
        if (s % 2 === 0) {
          low.triggerAttackRelease(CLIMB_BASS[bar]!, '16n', time, s % 4 === 0 ? 0.9 : 0.6);
          const note = Tone.Frequency(chord[CLIMB_ARP[s / 2]!]!).transpose(12);
          arp.triggerAttackRelease(note.toNote(), '16n', time, s % 8 === 0 ? 0.6 : 0.4);
        }
        if (this.drums) {
          if (s % 8 === 0 || (this.peak && s % 4 === 0)) kick.triggerAttackRelease('C2', '8n', time, 0.9);
          if (s === 4 || s === 12) snare.triggerAttackRelease('16n', time, 0.7);
          if (s % 4 === 2 || (this.peak && s % 2 === 1)) hat.triggerAttackRelease('32n', time, s % 4 === 2 ? 0.8 : 0.4);
        }
        if (this.peak) {
          const tone = CLIMB_LEAD[s]!;
          const root = chord[tone % 3]!;
          const note = Tone.Frequency(root).transpose(tone === 3 ? 36 : 24);
          lead.triggerAttackRelease(note.toNote(), '32n', time, 0.45);
        }
      }, '16n'),
    );
    startNow(this.loop);
  }

  override progress(p: number): void {
    this.wantDrums = p >= T.MUSIC_DRUMS_AT;
    const peak = p >= T.MUSIC_PEAK_AT;
    if (peak !== this.wantPeak) {
      Tone.getTransport().bpm.rampTo(peak ? T.MUSIC_PEAK_BPM : T.MUSIC_CLIMB_BPM, peak ? 1.5 : 0.4);
    }
    this.wantPeak = peak;
  }

  override reset(): void {
    this.progress(0);
  }

  protected halt(): void {
    this.loop?.stop();
  }
}

// ---------------------------------------------------------------- fall

/** The held note under the fall. */
const FALL_DRONE = 'D3';
/** One note per catch, rising. Past the end it starts again an octave up. */
const FALL_MELODY: Notes = ['A4', 'D5', 'F#5', 'E5', 'A5', 'F#5', 'B5', 'D6'];
/** Soft landing: the tune comes home to a full D major chord. */
const CHORD_RESOLVED: Notes = ['D2', 'D3', 'A3', 'D4', 'F#4', 'A4', 'D5'];
/** Rough landing: stuck on the dominant, suspended, never resolving. */
const CHORD_UNRESOLVED: Notes = ['A2', 'E3', 'D4', 'G4', 'B4'];

class FallTrack extends Track {
  private drone?: Tone.Synth;
  private bell?: Tone.PolySynth<Tone.FMSynth>;
  private chord?: Tone.PolySynth;
  private catches = 0;
  private landed = false;

  protected begin(): void {
    const droneFilter = this.own(new Tone.Filter(900, 'lowpass').connect(this.out));
    this.drone = this.own(
      new Tone.Synth({ oscillator: { type: 'triangle' }, envelope: { attack: 0.9, decay: 0.2, sustain: 1, release: 1.4 } }).connect(droneFilter),
    );
    this.drone.volume.value = -20;
    this.drone.triggerAttack(FALL_DRONE, Tone.now() + 0.02, 0.7);
    this.bell = this.own(
      new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 3.01,
        modulationIndex: 7,
        envelope: { attack: 0.002, decay: 1.6, sustain: 0, release: 1.6 },
        modulationEnvelope: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.5 },
      }).connect(this.out),
    );
    this.bell.volume.value = -6;
    this.chord = this.own(pad(this.out, -15, 0.04, 3.2));
  }

  override catchNote(): void {
    if (this.landed || !this.bell) return;
    const i = this.catches++;
    const note = Tone.Frequency(FALL_MELODY[i % FALL_MELODY.length]!).transpose(12 * Math.floor(i / FALL_MELODY.length));
    this.bell.triggerAttackRelease(note.toNote(), '2n', Tone.now(), 0.9);
  }

  override land(result: Landing): void {
    if (this.landed) return;
    this.landed = true;
    const now = Tone.now();
    if (result === 'fail') {
      // Cut to silence.
      this.out.gain.cancelScheduledValues(now);
      this.out.gain.rampTo(0, 0.03);
      return;
    }
    this.drone?.triggerRelease(now);
    const notes = result === 'soft' ? CHORD_RESOLVED : CHORD_UNRESOLVED;
    // A quick strum, low to high.
    notes.forEach((n, i) => {
      this.chord?.triggerAttackRelease(n, result === 'soft' ? 2.4 : 1.6, now + 0.08 + i * 0.035, 0.7);
    });
    if (result === 'soft') this.bell?.triggerAttackRelease('D6', '1n', now + 0.08 + notes.length * 0.035, 0.6);
  }

  protected halt(): void {
    this.drone?.triggerRelease(Tone.now());
  }
}

// ---------------------------------------------------------------- drop-in files

/** Drop-in files play this much quieter (dB), since a mastered track is far louder than the generated loops. */
const FILE_VOLUME_DB = -10;

const fileBuffers = new Map<Section, Promise<Tone.ToneAudioBuffer>>();

function loadFile(section: Section, url: string): Promise<Tone.ToneAudioBuffer> {
  let p = fileBuffers.get(section);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const buf = new Tone.ToneAudioBuffer(url, () => resolve(buf), (e) => reject(e));
    });
    fileBuffers.set(section, p);
  }
  return p;
}

class FileTrack extends Track {
  private player?: Tone.Player;
  private stopped = false;
  private rate = 1;

  constructor(
    section: Section,
    dest: Tone.InputNode,
    private readonly url: string,
    private readonly onFail: () => void,
  ) {
    super(section, dest);
  }

  protected begin(): void {
    loadFile(this.section, this.url).then(
      (buf) => {
        if (this.stopped) return;
        this.player = this.own(new Tone.Player({ url: buf, loop: true, fadeIn: 0.4, fadeOut: 0.3 }).connect(this.out));
        // Finished tracks are mastered much louder than the generated music; bring them level with it.
        this.player.volume.value = FILE_VOLUME_DB;
        this.player.playbackRate = this.rate;
        this.player.start();
      },
      (e: unknown) => {
        console.warn(`public/audio/${this.section}.mp3 didn't load; playing the generated music instead.`, e);
        if (!this.stopped) this.onFail();
      },
    );
  }

  override progress(p: number): void {
    // No drums to add to a file: it just speeds up a little for the last stretch.
    this.rate = this.section === 'climb' && p >= T.MUSIC_PEAK_AT ? T.MUSIC_FILE_PEAK_RATE : 1;
    if (this.player && this.player.playbackRate !== this.rate) this.player.playbackRate = this.rate;
  }

  override reset(): void {
    this.progress(0);
  }

  override land(result: Landing): void {
    const now = Tone.now();
    this.out.gain.cancelScheduledValues(now);
    this.out.gain.rampTo(0, result === 'fail' ? 0.03 : 1.5);
  }

  protected halt(): void {
    this.stopped = true;
  }
}

// ---------------------------------------------------------------- director

/** Picks and crossfades the section tracks. Created once audio is unlocked. */
export class MusicDirector {
  private track: Track | null = null;
  /** Between the music and its reverb: closed to cut the reverb's tail too when the music stops dead. */
  private readonly duck: Tone.Gain;

  constructor(dest: Tone.InputNode) {
    this.duck = new Tone.Gain(1).connect(dest);
  }

  /** Silence everything at once, reverb tail included. The next section opens it again. */
  private silence(): void {
    this.duck.gain.cancelScheduledValues(Tone.now());
    this.duck.gain.rampTo(0, 0.04);
  }

  private make(section: Section, generatedOnly = false): Track {
    const url = files[section];
    if (url && !generatedOnly) {
      const t: Track = new FileTrack(section, this.duck, url, () => {
        // The file failed: swap in the generated track if this one is still playing.
        if (this.track !== t) return;
        t.stop(0.05);
        this.track = this.make(section, true);
        this.track.start();
      });
      return t;
    }
    if (section === 'home') return new HomeTrack(section, this.duck);
    if (section === 'climb') return new ClimbTrack(section, this.duck);
    return new FallTrack(section, this.duck);
  }

  /** Play a section (null: silence). Asking for the section that's already playing restarts its build instead. */
  setSection(section: Section | null): void {
    const cur = this.track;
    if (cur && section && cur.section === section && section !== 'fall') {
      cur.reset();
      return;
    }
    // Into the fall the music drops away fast; other changes crossfade.
    cur?.stop(section === 'fall' ? 0.25 : T.MUSIC_FADE_MS / 1000);
    this.duck.gain.cancelScheduledValues(Tone.now());
    this.duck.gain.rampTo(1, 0.05);
    this.track = section ? this.make(section) : null;
    this.track?.start();
  }

  /** True while a section's track is loaded and not stopped (for tests). */
  playing(): Section | null {
    return this.track?.section ?? null;
  }

  progress(p: number): void {
    this.track?.progress(p);
  }

  catchNote(): void {
    this.track?.catchNote();
  }

  land(result: Landing): void {
    this.track?.land(result);
    if (result === 'fail') this.silence();
  }

  /** Stop dead (the tower fell on you). The next setSection starts fresh. */
  cut(): void {
    this.silence();
    this.track?.stop(0.06);
    this.track = null;
  }
}
