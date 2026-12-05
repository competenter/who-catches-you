import Phaser from 'phaser';
import { TUNING as T, type ProfileName } from '../tuning';
import { PALETTE } from '../palette';
import { CHARACTER_ORDER } from '../characters';
import type { Level } from '../levels';
import { Card } from './Card';
import { drawFlag } from './TowerView';
import { ellipsePts, inkLine, inkShape, seedFor } from './sketch';
import { drawNeedIcon, drawSmallStranger, roundRectPts, strangerColor } from './views';

const W = 440;
const H = 540;
const TOWER_X = -128;
const TOWER_W = 84;
const BASE_Y = 214;
const COL_X = -24;
const POP_STAGGER_MS = 70;

/**
 * "Who's inside", before every level: the tower drawn small (one notch per floor, the flag on the
 * roof, a dot in each stranger's colour at their floor and wall, the courier at the door), and
 * beside it one row per kind of stranger who lives there: their need icon and one little figure
 * for each of them. No numbers: the row of figures is the count.
 */
export class InsideCard extends Card {
  private readonly counts: { type: ProfileName; n: number }[];

  constructor(scene: Phaser.Scene, private readonly level: Level, onClose: () => void) {
    super(scene, W, H, onClose);
    this.counts = CHARACTER_ORDER.map((type) => ({ type, n: level.strangers.filter((s) => s.type === type).length })).filter((c) => c.n > 0);
  }

  protected draw(_dtSec: number, frame: number): void {
    const g = this.gfx.clear();
    const seed = (n: number) => seedFor(this.id + 10 + n, frame);
    const floors = this.level.floors;
    const fp = Math.min(26, 380 / floors);
    const top = BASE_Y - floors * fp;
    const left = TOWER_X - TOWER_W / 2;

    // The tower: paper walls, a notch per floor, the roof and its flag.
    inkShape(g, roundRectPts(left, top, TOWER_W, floors * fp, 3, 0), seed(1), { fill: PALETTE.paper, lineWidth: T.INK_LINE_WIDTH });
    for (let f = 1; f < floors; f++) {
      const y = BASE_Y - f * fp;
      inkLine(g, [{ x: left + 4, y }, { x: left + TOWER_W - 4, y }], seed(2 + f), 1.5, PALETTE.ink, 0.35);
    }
    inkLine(g, [{ x: left - 10, y: BASE_Y }, { x: left + TOWER_W + 10, y: BASE_Y }], seed(40), T.INK_LINE_WIDTH + 1);
    drawFlag(g, TOWER_X, top, 0.5, frame, this.id + 41);
    // The courier waiting at the door.
    inkShape(g, roundRectPts(left - 30, BASE_Y - 20, 14, 20, 6, 2), seed(42), { fill: PALETTE.coral, lineWidth: 1.6 });

    // A dot for everyone inside, popping in from the ground up.
    this.level.strangers.forEach((s, i) => {
      const k = Phaser.Math.Clamp((this.elapsedMs - 200 - i * 35) / 160, 0, 1);
      if (k <= 0) return;
      const x = s.side === 'left' ? left + 16 : left + TOWER_W - 16;
      const y = BASE_Y - (s.floor - 0.5) * fp;
      const r = Math.min(7, fp * 0.3) * Phaser.Math.Easing.Back.Out(k);
      inkShape(g, ellipsePts(x, y, r, r, 10), seed(60 + i), { fill: strangerColor(s.type), lineWidth: 1.5 });
    });

    // One row per kind: need icon, then one figure each.
    const rowGap = 128;
    const firstY = -((this.counts.length - 1) * rowGap) / 2 - 10;
    this.counts.forEach((c, row) => {
      const y = firstY + row * rowGap;
      drawNeedIcon(g, c.type, COL_X + 16, y - 16, 1.3, seed(100 + row));
      const room = W / 2 - 34 - (COL_X + 56);
      const spacing = Math.min(26, room / Math.max(1, c.n - 1));
      const scale = Math.min(0.7, spacing / 34);
      for (let i = 0; i < c.n; i++) {
        const k = Phaser.Math.Clamp((this.elapsedMs - 250 - row * 160 - i * POP_STAGGER_MS) / 200, 0, 1);
        if (k <= 0) continue;
        const pop = Phaser.Math.Easing.Back.Out(k);
        drawSmallStranger(g, c.type, COL_X + 60 + i * spacing, y + 4, scale * pop, seed(120 + row * 20 + i));
      }
      inkLine(g, [{ x: COL_X + 46, y: y + 6 }, { x: W / 2 - 26, y: y + 6 }], seed(180 + row), 1.5, PALETTE.ink, 0.5);
    });
  }
}
