import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T } from '../tuning';
import { PALETTE } from '../palette';
import { inkShape, seedFor } from './sketch';
import { roundRectPts } from './views';
import { Menu } from './Menu';
import { FullscreenButton } from './IconButton';
import { setPaused, sfx } from '../audio/audio';

const SIDE = 7;
const W = 320;
const H = 330;
const POP_MS = 220;

/**
 * The pause card over the climb or the fall: the screen dimmed, a paper card with two pause bars,
 * Resume (ESC), Restart (R) and Home, and a small fullscreen button in its corner. The scene
 * stands still while it's up and the music ducks. Escape or Resume puts it away. Runs on wall time.
 */
export class PauseCard {
  /**
   * Everything on the card, in one container fixed to the screen. A zoomed camera (the slow first
   * fall pulls back to 0.3) scales screen-fixed objects about the screen centre too, so the
   * container is scaled by 1/zoom about that centre and the card always fills the screen as usual.
   */
  private readonly root: Phaser.GameObjects.Container;
  private readonly backdrop: Phaser.GameObjects.Rectangle;
  private readonly gfx: Phaser.GameObjects.Graphics;
  private readonly menu: Menu;
  private readonly full: FullscreenButton;
  private elapsedMs = 0;
  private dead = false;

  constructor(
    scene: Phaser.Scene,
    actions: { resume: () => void; restart: () => void; home: () => void },
  ) {
    const cx = GAME_SIZE.width / 2;
    const cy = GAME_SIZE.height * 0.45;
    this.root = scene.add.container(0, 0).setScrollFactor(0).setDepth(44);
    this.backdrop = scene.add.rectangle(0, 0, GAME_SIZE.width, GAME_SIZE.height, PALETTE.ink, 1).setOrigin(0).setScrollFactor(0).setAlpha(0);
    // Clicks on the dimmed screen don't reach the game underneath.
    this.backdrop.setInteractive();
    this.gfx = scene.add.graphics().setScrollFactor(0).setPosition(cx, cy).setScale(0);
    this.root.add([this.backdrop, this.gfx]);
    this.menu = new Menu(
      scene,
      [
        { label: 'Resume', shortcut: { code: 'Escape', cap: 'ESC' }, onPick: actions.resume },
        { label: 'Restart', shortcut: { code: 'KeyR', cap: 'R' }, onPick: actions.restart },
        { label: 'Home', onPick: actions.home },
      ],
      { x: cx, y: cy + 40, layout: 'column', width: 240, gap: 12, armMs: 120, depth: 46, container: this.root },
    );
    this.full = new FullscreenButton(scene, cx + W / 2 - 34, cy - H / 2 + 34, 46).addTo(this.root);
    sfx('select');
    setPaused(true);
    // Leaving the scene from the card (Restart, Home) takes the card and the audio pause with it.
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.destroy());
  }

  /** zoom: the camera's zoom, which the card counters (1 when the camera isn't zoomed). */
  update(dtSec: number, frame: number, zoom = 1): void {
    if (this.dead) return;
    const s = 1 / Math.max(0.05, zoom);
    this.root.setScale(s).setPosition((GAME_SIZE.width / 2) * (1 - s), (GAME_SIZE.height / 2) * (1 - s));
    this.elapsedMs += dtSec * 1000;
    const k = Math.min(1, this.elapsedMs / POP_MS);
    this.backdrop.setAlpha(0.4 * k);
    const g = this.gfx.clear().setScale(Phaser.Math.Easing.Back.Out(k));
    inkShape(g, roundRectPts(-W / 2, -H / 2 + SIDE, W, H, 18, 18), seedFor(8801, frame), { fill: PALETTE.ink, line: null });
    inkShape(g, roundRectPts(-W / 2, -H / 2, W, H, 18, 18), seedFor(8802, frame), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    // Two pause bars at the top of the card.
    for (const [i, x] of [-16, 16].entries()) {
      inkShape(g, roundRectPts(x - 9, -H / 2 + 26, 18, 52, 4, 4), seedFor(8803 + i, frame), { fill: PALETTE.coral, lineWidth: 2.5 });
    }
    this.menu.update(dtSec, frame);
    this.full.update(dtSec, frame);
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    setPaused(false);
    this.menu.destroy();
    this.full.destroy();
    this.root.destroy();
  }
}
