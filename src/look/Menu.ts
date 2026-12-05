import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { inkShape, seedFor } from './sketch';
import { roundRectPts } from './views';
import { drawBlockText, measureBlockText } from './blockFont';
import { sfx } from '../audio/audio';

export interface MenuItem {
  label: string;
  onPick: () => void;
  /** Keyboard shortcut (a KeyboardEvent.code such as 'KeyR'), shown as a small keycap on the button. */
  shortcut?: { code: string; cap: string };
  /** Drawn bigger. */
  primary?: boolean;
}

export interface MenuOptions {
  /** Centre of the whole menu, in screen coordinates (its left edge with alignLeft). */
  x: number;
  y: number;
  layout: 'column' | 'row';
  /** Letter cell size (px) for normal buttons; primary ones are a bit bigger. */
  cell?: number;
  /** Fixed button width (px). Default: fits the widest label. */
  width?: number;
  gap?: number;
  /** Keys and clicks are ignored until the menu has been up this long, so a held key can't pick by accident. */
  armMs?: number;
  /** Wait this long before popping in (ms). */
  delayMs?: number;
  /**
   * Arrow keys, WASD, Enter and Space move the selection and pick (default). Off: only shortcut
   * keys and the mouse work, for a button that sits over gameplay (the tutorial's Skip).
   */
  navKeys?: boolean;
  /** Smaller padding and keycap, for a corner button. */
  small?: boolean;
  /** x is the menu's left edge instead of its centre. */
  alignLeft?: boolean;
  /** Draw depth (default 34); the pause card's menu sits above everything else. */
  depth?: number;
  /** Put the buttons in this container (fixed to the screen) instead of the scene, so they move and scale with it. */
  container?: Phaser.GameObjects.Container;
}

const SIDE = 6; // the ink edge under each button; a press pushes the top down onto it

/** Button proportions: normal, and small (a corner button). */
interface Metrics {
  capH: number; // shortcut keycap height (px)
  capGap: number; // space between the keycap and the label (px)
  padX: number; // total space left and right of the label (px)
  padY: number;
  capCell: (cap: string) => number;
}
const NORMAL: Metrics = { capH: 34, capGap: 14, padX: 56, padY: 14, capCell: (cap) => (cap.length > 1 ? 3 : 4) };
const SMALL: Metrics = { capH: 24, capGap: 9, padX: 22, padY: 8, capCell: () => 2 };

/** Letter size and keycap width for a shortcut label: one letter is drawn bigger than ESC. */
function capSize(cap: string, m: Metrics): { cell: number; w: number } {
  const cell = m.capCell(cap);
  const text = measureBlockText(cap, { cell, color: PALETTE.ink });
  return { cell, w: Math.max(m.capH, text.w + (m === SMALL ? 10 : 16)) };
}
const POP_MS = 260;
const STAGGER_MS = 80;

interface Button {
  item: MenuItem;
  gfx: Phaser.GameObjects.Graphics;
  zone: Phaser.GameObjects.Zone;
  x: number;
  y: number;
  w: number;
  h: number;
  cell: number;
}

let nextId = 1;

/**
 * Riso buttons: paper cards with an ink edge, the label in block letters, the selected one printed
 * in mustard. Arrow keys or WASD move the selection, Enter or Space picks, a shortcut key picks its
 * button, and the mouse hovers and clicks. Fixed to the screen. Call update() every frame (wall time).
 */
export class Menu {
  private readonly buttons: Button[] = [];
  private readonly id = nextId++ * 100;
  private selected = 0;
  private elapsedMs = 0;
  private picked: Button | null = null;
  private pressMs = 0;
  private dead = false;
  /** Off while the pause card is over it: keys and clicks are ignored. */
  private enabled = true;
  private readonly onKey: (e: KeyboardEvent) => void;
  private readonly m: Metrics;

  constructor(
    private readonly scene: Phaser.Scene,
    items: MenuItem[],
    private readonly opts: MenuOptions,
  ) {
    const m = (this.m = opts.small ? SMALL : NORMAL);
    // Without keyboard navigation nothing is selected until the mouse is over it.
    if (opts.navKeys === false) this.selected = -1;
    const cell = opts.cell ?? 5;
    const gap = opts.gap ?? 18;
    const sized = items.map((item) => {
      const c = item.primary ? Math.round(cell * 1.4) : cell;
      const text = measureBlockText(item.label, { cell: c, color: PALETTE.ink });
      const capW = item.shortcut ? capSize(item.shortcut.cap, m).w + m.capGap : 0;
      return { item, c, w: opts.width ?? text.w + capW + m.padX, h: Math.max(text.h, item.shortcut ? m.capH : 0) + m.padY * 2 };
    });
    const total =
      opts.layout === 'column'
        ? sized.reduce((s, b) => s + b.h + SIDE, 0) + gap * (sized.length - 1)
        : sized.reduce((s, b) => s + b.w, 0) + gap * (sized.length - 1);
    const span = opts.layout === 'column' ? Math.max(...sized.map((b) => b.w)) : total;
    const cx = opts.alignLeft ? opts.x + span / 2 : opts.x;
    let along = -total / 2;
    for (const s of sized) {
      const x = opts.layout === 'column' ? cx : cx + along + s.w / 2;
      const y = opts.layout === 'column' ? opts.y + along + s.h / 2 : opts.y;
      along += (opts.layout === 'column' ? s.h + SIDE : s.w) + gap;
      const depth = opts.depth ?? 34;
      const gfx = scene.add.graphics().setScrollFactor(0).setDepth(depth).setPosition(x, y).setScale(0);
      const zone = scene.add.zone(x, y + SIDE / 2, s.w, s.h + SIDE).setScrollFactor(0).setDepth(depth);
      zone.setInteractive({ useHandCursor: true });
      const index = this.buttons.length;
      zone.on('pointerover', () => {
        if (this.armed()) this.select(index);
      });
      zone.on('pointerout', () => {
        if (opts.navKeys === false && this.selected === index && !this.picked) this.selected = -1;
      });
      zone.on('pointerdown', () => {
        if (!this.armed()) return;
        this.selected = index;
        this.pick(index);
      });
      opts.container?.add([gfx, zone]);
      this.buttons.push({ item: s.item, gfx, zone, x, y, w: s.w, h: s.h, cell: s.c });
    }

    this.onKey = (e: KeyboardEvent) => this.key(e);
    scene.input.keyboard?.on('keydown', this.onKey);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  private armed(): boolean {
    return this.enabled && this.elapsedMs >= (this.opts.delayMs ?? 0) + (this.opts.armMs ?? 350) && this.picked === null;
  }

  /** Ignore (or answer again) keys and clicks, e.g. while the pause card covers this menu. */
  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  private key(e: KeyboardEvent): void {
    if (e.repeat || !this.armed()) return;
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
    const n = this.buttons.length;
    const hit = this.buttons.findIndex((b) => b.item.shortcut?.code === e.code);
    if (hit >= 0) {
      this.selected = hit;
      this.pick(hit);
      return;
    }
    if (this.opts.navKeys === false) return;
    const prev = ['ArrowUp', 'KeyW', 'ArrowLeft', 'KeyA'];
    const next = ['ArrowDown', 'KeyS', 'ArrowRight', 'KeyD'];
    if (prev.includes(e.code)) this.select((this.selected + n - 1) % n);
    else if (next.includes(e.code)) this.select((this.selected + 1) % n);
    else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') this.pick(this.selected);
  }

  /** True from a pick until the button acts (its press is being shown). */
  get picking(): boolean {
    return this.picked !== null && !this.dead;
  }

  /** Which button is selected (-1: none). */
  get selectedIndex(): number {
    return this.selected;
  }

  /** Select a button from outside (another widget moving focus here), or -1 for none. */
  setSelected(index: number): void {
    if (this.dead) return;
    this.select(index);
  }

  /** Pick the selected button, as Enter would. */
  pickSelected(): void {
    if (this.armed() && this.selected >= 0) this.pick(this.selected);
  }

  /** Move the selection, with a tick when it actually moves. */
  private select(index: number): void {
    if (index === this.selected) return;
    this.selected = index;
    if (index >= 0) sfx('select');
  }

  /** Press the button down, then act on it a moment later so the press is seen. */
  private pick(index: number): void {
    const b = this.buttons[index];
    if (!b || this.picked) return;
    this.picked = b;
    this.pressMs = 0;
    sfx('click');
  }

  update(dtSec: number, frame: number): void {
    if (this.dead) return;
    this.elapsedMs += dtSec * 1000;
    if (this.picked) {
      this.pressMs += dtSec * 1000;
      if (this.pressMs >= 110) {
        const item = this.picked.item;
        this.destroy();
        item.onPick();
        return;
      }
    }
    const delay = this.opts.delayMs ?? 0;
    this.buttons.forEach((b, i) => {
      const k = Phaser.Math.Clamp((this.elapsedMs - delay - i * STAGGER_MS) / POP_MS, 0, 1);
      b.gfx.setScale(Phaser.Math.Easing.Back.Out(k)).setVisible(k > 0);
      if (k > 0) this.draw(b, i === this.selected, b === this.picked, frame, i);
    });
  }

  private draw(b: Button, selected: boolean, pressed: boolean, frame: number, i: number): void {
    const g = b.gfx.clear();
    const seed = (n: number) => seedFor(this.id + i * 10 + n, frame);
    const { w, h } = b;
    // Selected (hovered, or picked with the keys) lifts a little off the ink edge; pressed sits on it.
    const down = pressed ? SIDE : selected ? -2 : 0;
    inkShape(g, roundRectPts(-w / 2, -h / 2 + SIDE, w, h, 12, 12), seed(1), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(-w / 2, -h / 2 + down, w, h, 12, 12), seed(2), {
      fill: selected ? PALETTE.mustard : PALETTE.paper,
      lineWidth: T.INK_LINE_WIDTH,
    });
    const style = { cell: b.cell, color: PALETTE.ink };
    const text = measureBlockText(b.item.label, style);
    const cap = b.item.shortcut;
    const m = this.m;
    const size = cap ? capSize(cap.cap, m) : { cell: 0, w: 0 };
    const capW = cap ? size.w + m.capGap : 0;
    // Keycap and label together are centred on the button.
    const textX = capW / 2;
    if (cap) {
      // A keycap with the shortcut, left of the label.
      const kx = textX - text.w / 2 - m.capGap - size.w / 2;
      const ky = down - 2;
      const kw = size.w;
      const kh = m.capH;
      inkShape(g, roundRectPts(kx - kw / 2, ky - kh / 2 + 4, kw, kh, 6, 6), seed(3), { fill: PALETTE.ink, line: null });
      inkShape(g, roundRectPts(kx - kw / 2, ky - kh / 2, kw, kh, 6, 6), seed(4), { fill: PALETTE.paper, lineWidth: 2 });
      const capStyle = { cell: size.cell, color: PALETTE.ink };
      const capText = measureBlockText(cap.cap, capStyle);
      drawBlockText(g, cap.cap, kx, ky - capText.h / 2, capStyle, this.id + i * 10 + 5, frame);
    }
    drawBlockText(g, b.item.label, textX, -text.h / 2 + down, style, this.id + i * 10 + 6, frame);
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.scene.input.keyboard?.off('keydown', this.onKey);
    for (const b of this.buttons) {
      b.gfx.destroy();
      b.zone.destroy();
    }
    this.buttons.length = 0;
  }
}
