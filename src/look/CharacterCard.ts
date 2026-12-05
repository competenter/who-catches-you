import Phaser from 'phaser';
import { TUNING as T, type ProfileName } from '../tuning';
import { PALETTE } from '../palette';
import { CHARACTER_NAMES } from '../characters';
import { HELP_KIND } from '../help';
import { Card } from './Card';
import { KeyHint } from './KeyHint';
import { archPts, inkLine, inkShape, seedFor } from './sketch';
import { CatcherView, PlayerView, StrangerView, drawNeedIcon, strangerColor } from './views';
import { drawBlockText } from './blockFont';

const W = 380;
const H = 500;
/** One loop of the little catch animation (s). */
const LOOP = 2.1;
/** When in the loop the figure lands on the catcher (fraction of LOOP). */
const CONTACT = 0.3;
const WALL_X = -130;
const CATCHER_TOP = 160;
const CATCHER_REACH = 110;
const DROP_FROM = 64;
const FIGURE_SCALE = 0.7;

/**
 * A stranger's character card, shown the first time they appear: them, big (their art, or the
 * riso figure carrying their catcher), their name, their need icon beside the keycaps that help
 * them (acting the action out), and under a dashed line a tiny loop of how they catch you: a soft
 * cushion, a springy bounce, or a sideways throw.
 */
export class CharacterCard extends Card {
  private readonly stranger: StrangerView;
  private readonly hint: KeyHint;
  private readonly catcher: CatcherView;
  private readonly figure: PlayerView;
  private t = 0;

  constructor(scene: Phaser.Scene, private readonly type: ProfileName, onClose: () => void) {
    super(scene, W, H, onClose);
    this.stranger = new StrangerView(scene, type, 'left');
    this.stranger.hideNeed();
    this.stranger.root.setPosition(0, -128).setScale(2.3);
    const kind = HELP_KIND[type];
    this.hint = new KeyHint(scene, [['E', 'space']], kind === 'fetch' ? 'tap' : kind === 'mash' ? 'mash' : 'timing', strangerColor(type));
    this.hint.root.setPosition(48, -10);
    this.catcher = new CatcherView(scene, type, -1, CATCHER_REACH, T.CATCHER_THICKNESS);
    this.catcher.root.setPosition(WALL_X, CATCHER_TOP);
    this.figure = new PlayerView(scene, T.PLAYER_WIDTH * FIGURE_SCALE, T.PLAYER_HEIGHT * FIGURE_SCALE);
    this.content.add([this.stranger.root, this.hint.root, this.catcher.root, this.figure.root]);
  }

  protected draw(dtSec: number, frame: number, boiled: boolean): void {
    const g = this.gfx.clear();
    const seed = (n: number) => seedFor(this.id + 10 + n, frame);
    this.stranger.setLook(Math.sin(this.elapsedMs / 900) > 0.6 ? 1 : 0);
    if (boiled || this.elapsedMs < 40) {
      this.stranger.redraw(frame);
      this.catcher.redraw(frame);
      this.figure.redraw(frame);
    }
    const color = strangerColor(this.type);
    drawBlockText(g, CHARACTER_NAMES[this.type], 0, -96, { cell: 7, color, shadow: PALETTE.ink, shadowOffset: 3 }, this.id + 20, frame);
    drawNeedIcon(g, this.type, -112, -10, 1.5, seed(1));
    this.hint.update(dtSec, true, frame);

    // A dashed line, then the catch loop: a wall stub, their catcher, and a little figure dropping onto it.
    for (let x = -W / 2 + 30; x < W / 2 - 30; x += 22) inkLine(g, [{ x, y: 46 }, { x: x + 11, y: 46 }], seed(2 + x), 2, PALETTE.ink, 0.5);
    inkShape(g, [{ x: WALL_X - 40, y: 74 }, { x: WALL_X, y: 74 }, { x: WALL_X, y: 214 }, { x: WALL_X - 40, y: 214 }], seed(3), { fill: PALETTE.ink, fillAlpha: 0.45 });
    // Their window, arched and lit, where they lean out from.
    const win = archPts(WALL_X - 36, CATCHER_TOP - 34, 36, 34 + T.CATCHER_THICKNESS);
    g.fillStyle(PALETTE.paper, 1).fillPoints(win, true);
    g.fillStyle(PALETTE.mustard, 0.3).fillPoints(win, true);
    inkLine(g, [...win.slice(1), win[0]!], seed(4), T.INK_LINE_WIDTH * 0.9);
    this.animate(dtSec);
  }

  /** The catch loop, by profile. */
  private animate(dtSec: number): void {
    this.t = (this.t + dtSec / LOOP) % 1;
    const t = this.t;
    const startX = WALL_X + CATCHER_REACH * 0.5;
    let x = startX;
    let y: number;
    let alpha = 1;
    let squash = 1;
    let angle = 0;
    let dip = 0;
    if (t < CONTACT) {
      const k = t / CONTACT;
      y = DROP_FROM + (CATCHER_TOP - DROP_FROM) * k * k;
      squash = 1 + 0.15 * k;
    } else {
      const since = (t - CONTACT) * LOOP; // seconds since landing
      dip = 7 * Math.max(0, 1 - since / 0.18);
      squash = 1 - 0.35 * Math.max(0, 1 - since / 0.2);
      if (this.type === 'soft') {
        // Sinks into the cushion and stays there.
        y = CATCHER_TOP + dip - Math.max(0, Math.sin(Math.min(1, since / 0.35) * Math.PI)) * 6;
        alpha = 1 - Phaser.Math.Clamp((t - 0.82) / 0.12, 0, 1);
      } else if (this.type === 'springy') {
        // Flung straight back up.
        const k = Math.min(1, since / 0.45);
        y = CATCHER_TOP + dip - 120 * (1 - (1 - k) * (1 - k));
        x = startX + 10 * k;
        squash = since < 0.12 ? squash : 1.15;
        alpha = 1 - Phaser.Math.Clamp((t - 0.55) / 0.12, 0, 1);
      } else {
        // Thrown across, away from the wall.
        const k = Math.min(1, since / 0.5);
        x = startX + 230 * k;
        y = CATCHER_TOP + dip - Math.sin(k * Math.PI * 0.75) * 46 + 30 * k * k;
        angle = 40 * k;
        alpha = 1 - Phaser.Math.Clamp((t - 0.58) / 0.1, 0, 1);
      }
    }
    this.catcher.root.y = CATCHER_TOP + dip;
    this.figure.root.setPosition(x, y).setScale(1 / squash, squash).setAngle(angle).setAlpha(alpha);
    this.figure.setLook(0, t < CONTACT ? 100 : 0);
    this.figure.setPose(t >= CONTACT && squash < 0.9 ? 'squash' : 'fall');
  }

  protected onDestroy(): void {
    this.stranger.destroy();
  }
}
