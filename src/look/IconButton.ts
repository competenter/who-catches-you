import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { inkLine, inkShape, seedFor, type Pt } from './sketch';
import { roundRectPts } from './views';
import { sfx } from '../audio/audio';

const SIDE = 5;

let nextId = 1;

/**
 * A small square riso button with an icon and no words, fixed to the screen. Mouse only: it lifts
 * and turns mustard while hovered, and is pushed down onto its ink edge while pressed. The click
 * acts on pointerup, inside the browser's gesture, so it can start fullscreen.
 */
export class IconButton {
  protected readonly gfx: Phaser.GameObjects.Graphics;
  private readonly zone: Phaser.GameObjects.Zone;
  protected readonly id = 9100 + nextId++ * 20;
  private hover = false;
  private down = false;
  private dirty = true;
  private dead = false;

  constructor(
    protected readonly scene: Phaser.Scene,
    readonly x: number,
    readonly y: number,
    protected readonly size: number,
    private readonly drawIcon: (g: Phaser.GameObjects.Graphics, s: number, id: number, frame: number) => void,
    private readonly onClick: () => void,
    depth = 35,
  ) {
    this.gfx = scene.add.graphics().setScrollFactor(0).setDepth(depth).setPosition(x, y);
    this.zone = scene.add.zone(x, y + SIDE / 2, size + 8, size + SIDE + 8).setScrollFactor(0).setDepth(depth).setInteractive({ useHandCursor: true });
    this.zone.on('pointerover', () => this.set(true, this.down));
    this.zone.on('pointerout', () => this.set(false, false));
    this.zone.on('pointerdown', () => this.set(this.hover, true));
    this.zone.on('pointerup', () => {
      if (!this.down) return;
      this.set(this.hover, false);
      sfx('click');
      this.onClick();
    });
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  /** Move the button into a container (fixed to the screen), so it moves and scales with it. */
  addTo(container: Phaser.GameObjects.Container): this {
    container.add([this.gfx, this.zone]);
    return this;
  }

  private set(hover: boolean, down: boolean): void {
    if (hover && !this.hover) sfx('select');
    this.hover = hover;
    this.down = down;
    this.dirty = true;
  }

  /** Redraw on the next update (the icon's state changed). */
  invalidate(): void {
    this.dirty = true;
  }

  update(_dtSec: number, frame: number, boiled = true): void {
    if (this.dead || (!boiled && !this.dirty)) return;
    this.dirty = false;
    const s = this.size;
    const lift = this.down ? SIDE : this.hover ? -2 : 0;
    const g = this.gfx.clear();
    inkShape(g, roundRectPts(-s / 2, -s / 2 + SIDE, s, s, 8, 8), seedFor(this.id, frame), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(-s / 2, -s / 2 + lift, s, s, 8, 8), seedFor(this.id + 1, frame), {
      fill: this.hover ? PALETTE.mustard : PALETTE.paper,
      lineWidth: T.INK_LINE_WIDTH * 0.8,
    });
    // The icon moves with the button's face: iconPt() adds the lift.
    offsetY = lift;
    this.drawIcon(g, this.size, this.id + 2, frame);
    offsetY = 0;
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.gfx.destroy();
    this.zone.destroy();
  }
}

/** Vertical offset applied by p() while an icon is drawn (the button's lift or press). */
let offsetY = 0;
/** A point in icon space: (x, y) times the button size, around the button's centre. */
export function iconPt(s: number, x: number, y: number): Pt {
  return { x: x * s, y: y * s + offsetY };
}

/** Four corner brackets: pointing out (go fullscreen) or in (leave it). */
export function drawFullscreenIcon(g: Phaser.GameObjects.Graphics, s: number, id: number, frame: number, inward: boolean): void {
  const a = 0.3;
  const b = inward ? 0.1 : 0.16;
  for (const [i, [sx, sy]] of ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).entries()) {
    const corner = inward ? iconPt(s, sx * b, sy * b) : iconPt(s, sx * a, sy * a);
    const alongX = inward ? iconPt(s, sx * a, sy * b) : iconPt(s, sx * (a - 0.16), sy * a);
    const alongY = inward ? iconPt(s, sx * b, sy * a) : iconPt(s, sx * a, sy * (a - 0.16));
    inkLine(g, [alongX, corner, alongY], seedFor(id + i, frame), 3.5);
  }
}

/** The fullscreen button: toggles the browser's fullscreen (inside the itch.io iframe too). */
export class FullscreenButton extends IconButton {
  private wasFull: boolean;

  constructor(scene: Phaser.Scene, x: number, y: number, depth = 35) {
    super(
      scene,
      x,
      y,
      40,
      (g, s, id, frame) => drawFullscreenIcon(g, s, id, frame, scene.scale.isFullscreen),
      () => {
        if (scene.scale.isFullscreen) scene.scale.stopFullscreen();
        else scene.scale.startFullscreen();
      },
      depth,
    );
    this.wasFull = scene.scale.isFullscreen;
  }

  override update(dtSec: number, frame: number, boiled = true): void {
    const full = this.scene.scale.isFullscreen;
    if (full !== this.wasFull) {
      this.wasFull = full;
      this.invalidate();
    }
    super.update(dtSec, frame, boiled);
  }
}
