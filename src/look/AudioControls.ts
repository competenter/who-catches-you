import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { ellipsePts, inkLine, inkShape, seedFor, type Pt } from './sketch';
import { roundRectPts } from './views';
import { audioSettings, onAudioSettings, updateAudioSettings, type AudioSettings } from '../audio/settings';
import { sfx } from '../audio/audio';

// ---------------------------------------------------------------- icons (no words)

/** A speaker: waves when sound is on, a coral cross when muted. Centred on (x, y), about `s` px wide. */
function drawSpeaker(g: Phaser.GameObjects.Graphics, x: number, y: number, s: number, muted: boolean, id: number, frame: number): void {
  const p = (px: number, py: number): Pt => ({ x: x + px * s, y: y + py * s });
  inkShape(g, [p(-0.5, -0.16), p(-0.24, -0.16), p(0.02, -0.42), p(0.02, 0.42), p(-0.24, 0.16), p(-0.5, 0.16)], seedFor(id, frame), {
    fill: PALETTE.ink,
    lineWidth: 2,
  });
  if (muted) {
    inkLine(g, [p(0.16, -0.2), p(0.5, 0.2)], seedFor(id + 1, frame), 3.5, PALETTE.coral);
    inkLine(g, [p(0.16, 0.2), p(0.5, -0.2)], seedFor(id + 2, frame), 3.5, PALETTE.coral);
    return;
  }
  for (let i = 0; i < 2; i++) {
    const r = 0.2 + i * 0.18;
    const arc: Pt[] = [];
    for (let a = -0.9; a <= 0.9001; a += 0.3) arc.push(p(0.06 + Math.cos(a) * r, Math.sin(a) * r));
    inkLine(g, arc, seedFor(id + 3 + i, frame), 2.5);
  }
}

/** An eighth note: music. */
function drawNote(g: Phaser.GameObjects.Graphics, x: number, y: number, s: number, id: number, frame: number): void {
  const p = (px: number, py: number): Pt => ({ x: x + px * s, y: y + py * s });
  inkShape(g, ellipsePts(x - 0.1 * s, y + 0.3 * s, 0.2 * s, 0.15 * s, 10), seedFor(id, frame), { fill: PALETTE.ink, lineWidth: 1.5 });
  inkLine(g, [p(0.09, 0.28), p(0.09, -0.45)], seedFor(id + 1, frame), 2.5);
  inkLine(g, [p(0.09, -0.45), p(0.3, -0.25), p(0.32, -0.05)], seedFor(id + 2, frame), 2.5);
}

/** A burst: sound effects. */
function drawBurst(g: Phaser.GameObjects.Graphics, x: number, y: number, s: number, id: number, frame: number): void {
  const pts: Pt[] = [];
  for (let i = 0; i < 16; i++) {
    const r = (i % 2 === 0 ? 0.5 : 0.22) * s;
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
    pts.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r });
  }
  inkShape(g, pts, seedFor(id, frame), { fill: PALETTE.mustard, lineWidth: 2 });
}

/** A slider: paper track, the filled part in teal, a mustard knob. v is 0-1. */
function drawSlider(g: Phaser.GameObjects.Graphics, x0: number, x1: number, y: number, v: number, faded: boolean, id: number, frame: number, hot = false): void {
  const h = 10;
  const kx = x0 + (x1 - x0) * v;
  const alpha = faded ? 0.45 : 1;
  inkShape(g, roundRectPts(x0 - 4, y - h / 2, x1 - x0 + 8, h, 5, 5), seedFor(id, frame), { fill: PALETTE.paper, lineWidth: 2 });
  if (kx > x0 + 1) inkShape(g, roundRectPts(x0 - 2, y - h / 2 + 2, kx - x0 + 2, h - 4, 3, 3), seedFor(id + 1, frame), { fill: PALETTE.teal, fillAlpha: alpha, line: null });
  // The knob grows under the mouse and while dragged.
  const kr = hot ? 11.5 : 9;
  inkShape(g, ellipsePts(kx, y, kr, kr, 12), seedFor(id + 2, frame), { fill: PALETTE.mustard, fillAlpha: faded ? 0.6 : 1, lineWidth: hot ? 2.5 : 2 });
}

// ---------------------------------------------------------------- home page controls

type Slider = 'music' | 'sfx';

const CARD_W = 112;
const CARD_H = 112;
const SIDE = 6;
const TRACK_X0 = 40;
const TRACK_X1 = 98;
const ROW_Y = { mute: 26, music: 64, sfx: 94 };

/**
 * The home page's sound card, top right: a speaker that toggles mute, then a music slider (note)
 * and a sound-effects slider (burst). Mouse only; N also toggles mute. Saved in localStorage.
 */
export class AudioControls {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly x: number;
  private readonly y: number;
  private dragging: Slider | null = null;
  /** What the mouse is over: the speaker or a slider. */
  private hover: Slider | 'mute' | null = null;
  private pressingMute = false;
  private dirty = true;
  private readonly unsubscribe: () => void;

  constructor(scene: Phaser.Scene) {
    this.x = GAME_SIZE.width - CARD_W - 12;
    this.y = 12;
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(35).setPosition(this.x, this.y);

    const zone = (cx: number, cy: number, w: number, h: number) =>
      scene.add.zone(this.x + cx, this.y + cy, w, h).setScrollFactor(0).setDepth(35).setInteractive({ useHandCursor: true });
    const hoverOn = (z: Phaser.GameObjects.Zone, which: Slider | 'mute') => {
      z.on('pointerover', () => {
        this.hover = which;
        this.dirty = true;
      });
      z.on('pointerout', () => {
        if (this.hover === which) this.hover = null;
        if (which === 'mute') this.pressingMute = false;
        this.dirty = true;
      });
      return z;
    };
    const mute = hoverOn(zone(CARD_W / 2, ROW_Y.mute, 56, 34), 'mute');
    mute.on('pointerdown', () => {
      this.pressingMute = true;
      this.dirty = true;
      updateAudioSettings({ muted: !audioSettings().muted });
    });
    for (const which of ['music', 'sfx'] as const) {
      hoverOn(zone((TRACK_X0 + TRACK_X1) / 2, ROW_Y[which], TRACK_X1 - TRACK_X0 + 28, 28), which).on('pointerdown', (p: Phaser.Input.Pointer) => {
        this.dragging = which;
        this.setFrom(p);
      });
    }
    const onMove = (p: Phaser.Input.Pointer) => {
      if (this.dragging && p.isDown) this.setFrom(p);
    };
    const onUp = () => {
      // Let go of the effects slider: a click at the new level, so you can hear it.
      if (this.dragging === 'sfx') sfx('click');
      this.dragging = null;
      this.pressingMute = false;
      this.dirty = true;
    };
    scene.input.on('pointermove', onMove);
    scene.input.on('pointerup', onUp);
    scene.input.on('pointerupoutside', onUp);
    this.unsubscribe = onAudioSettings(() => (this.dirty = true));
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.unsubscribe();
      scene.input.off('pointermove', onMove);
      scene.input.off('pointerup', onUp);
      scene.input.off('pointerupoutside', onUp);
    });
  }

  private setFrom(p: Phaser.Input.Pointer): void {
    if (!this.dragging) return;
    const v = Phaser.Math.Clamp((p.x - this.x - TRACK_X0) / (TRACK_X1 - TRACK_X0), 0, 1);
    const change: Partial<AudioSettings> = { [this.dragging]: Math.round(v * 100) / 100 };
    // Turning a slider up while muted turns sound back on.
    if (audioSettings().muted && v > 0) change.muted = false;
    updateAudioSettings(change);
  }

  /** Redraw on the boil, or when the settings changed. */
  update(boiled: boolean, frame: number): void {
    if (!boiled && !this.dirty) return;
    this.dirty = false;
    const s = audioSettings();
    const g = this.gfx.clear();
    const id = 960;
    inkShape(g, roundRectPts(0, SIDE, CARD_W, CARD_H, 12, 12), seedFor(id, frame), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(0, 0, CARD_W, CARD_H, 12, 12), seedFor(id + 1, frame), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    // The speaker sits on a mustard patch under the mouse, and dips while pressed.
    const muteY = ROW_Y.mute + (this.pressingMute ? 2 : 0);
    if (this.hover === 'mute') inkShape(g, roundRectPts(CARD_W / 2 - 26, muteY - 15, 52, 30, 8, 8), seedFor(id + 50, frame), { fill: PALETTE.mustard, lineWidth: 2 });
    drawSpeaker(g, CARD_W / 2, muteY, 30, s.muted, id + 2, frame);
    drawNote(g, 20, ROW_Y.music, 24, id + 10, frame);
    drawSlider(g, TRACK_X0, TRACK_X1, ROW_Y.music, s.music, s.muted, id + 20, frame, this.hover === 'music' || this.dragging === 'music');
    drawBurst(g, 20, ROW_Y.sfx, 24, id + 30, frame);
    drawSlider(g, TRACK_X0, TRACK_X1, ROW_Y.sfx, s.sfx, s.muted, id + 40, frame, this.hover === 'sfx' || this.dragging === 'sfx');
  }
}

// ---------------------------------------------------------------- in-game mute badge

const BADGE_SHOW_MS = 1100;
const BADGE_POP_MS = 180;

/**
 * Pressing N in the climb or the fall flashes a small card in the bottom-left corner with the
 * speaker (crossed out when muted), so the toggle is seen as well as heard.
 */
export class MuteBadge {
  private readonly gfx: Phaser.GameObjects.Graphics;
  private ms = -1;
  private readonly unsubscribe: () => void;

  constructor(scene: Phaser.Scene) {
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(36).setPosition(44, GAME_SIZE.height - 48).setVisible(false);
    this.unsubscribe = onAudioSettings(() => (this.ms = 0));
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.unsubscribe());
  }

  /** Wall time. zoom: the camera's zoom, which the badge counters so it keeps its size and corner. */
  update(dtSec: number, frame: number, zoom = 1): void {
    if (this.ms < 0) return;
    this.ms += dtSec * 1000;
    if (this.ms > BADGE_SHOW_MS) {
      this.ms = -1;
      this.gfx.setVisible(false);
      return;
    }
    const k = Math.min(1, this.ms / BADGE_POP_MS, (BADGE_SHOW_MS - this.ms) / BADGE_POP_MS);
    const s = 1 / Math.max(0.05, zoom);
    const cx = GAME_SIZE.width / 2;
    const cy = GAME_SIZE.height / 2;
    this.gfx.setPosition(cx + (44 - cx) * s, cy + (GAME_SIZE.height - 48 - cy) * s);
    const g = this.gfx.clear().setVisible(true).setScale(Phaser.Math.Easing.Back.Out(Math.max(0, k)) * s);
    const id = 990;
    inkShape(g, roundRectPts(-28, -24 + 5, 56, 48, 10, 10), seedFor(id, frame), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(-28, -24, 56, 48, 10, 10), seedFor(id + 1, frame), { fill: PALETTE.paper, lineWidth: 2.5 });
    drawSpeaker(g, 0, 0, 30, audioSettings().muted, id + 2, frame);
  }
}
