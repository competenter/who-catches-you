import Phaser from 'phaser';
import { GAME_SIZE } from '../config';
import { TUNING as T, type ProfileName } from '../tuning';
import { PALETTE } from '../palette';
import { BoilClock } from '../look/sketch';
import { syncRisoPass, type RisoPipeline } from '../look/RisoPipeline';
import { CatcherView, HelperRow, PlayerView, StrangerView, drawSmallStranger, type PlayerPose, type PoseOptions } from '../look/views';
import { goToScene } from './sceneSwitch';

/**
 * Dev only: every drawn figure and pose on one page, through the riso pass, for checking the
 * code-drawn art. From the console: __gallery() (any key goes home). scripts/art-shots.ts
 * screenshots it as 00-gallery.png.
 */
class GalleryScene extends Phaser.Scene {
  private boil = new BoilClock();
  private riso?: RisoPipeline;
  private players: PlayerView[] = [];
  private strangers: StrangerView[] = [];
  private catchers: CatcherView[] = [];
  private small!: Phaser.GameObjects.Graphics;
  private row!: HelperRow;

  constructor() {
    super('Gallery');
  }

  create(): void {
    this.boil = new BoilClock();
    this.riso = undefined;
    this.players = [];
    this.strangers = [];
    this.catchers = [];
    this.cameras.main.setBackgroundColor(PALETTE.paper);
    const poses: [PlayerPose, PoseOptions][] = [
      ['stand', {}],
      ['walk', { step: 0, walking: true }],
      ['walk', { step: 1, walking: true }],
      ['climb', { step: 0 }],
      ['carry', {}],
      ['fall', {}],
      ['squash', {}],
      ['squash', { hurt: true }],
      ['hold', { facing: 0 }],
    ];
    poses.forEach(([pose, opts], i) => {
      const p = new PlayerView(this, T.PLAYER_WIDTH, T.PLAYER_HEIGHT);
      p.root.setPosition(36 + (i % 5) * 104, 120 + Math.floor(i / 5) * 130).setScale(1.9);
      p.setPose(pose, opts);
      this.players.push(p);
    });
    const types: ProfileName[] = ['soft', 'springy', 'sideways'];
    types.forEach((type, i) => {
      const v = new StrangerView(this, type, 'left');
      v.root.setPosition(70 + i * 120, 470).setScale(2);
      v.hideNeed();
      if (type === 'soft') v.setHolding(1);
      this.strangers.push(v);
      const w = new StrangerView(this, type, 'right');
      w.root.setPosition(480, 330 + i * 80).setScale(1);
      w.hideNeed();
      w.setWaving(true);
      this.strangers.push(w);
      const reach = T.CATCHER_REACH * T.TOWER_WIDTH;
      const c = new CatcherView(this, type, -1, reach, T.CATCHER_THICKNESS);
      c.root.setPosition(60, 560 + i * 70);
      this.catchers.push(c);
      const r = new CatcherView(this, type, 1, reach, T.CATCHER_THICKNESS);
      r.root.setPosition(480, 560 + i * 70);
      this.catchers.push(r);
    });
    this.small = this.add.graphics();
    this.row = new HelperRow(
      this,
      [
        { type: 'soft', status: 'caught' },
        { type: 'springy', status: 'caught' },
        { type: 'sideways', status: 'missed' },
        { type: 'soft', status: 'unhelped' },
        { type: 'springy', status: 'missed' },
        { type: 'sideways', status: 'caught' },
      ],
      GAME_SIZE.width / 2,
      900,
    );
    this.input.keyboard?.once('keydown', () => goToScene(this.game, 'Home'));
  }

  update(_t: number, deltaMs: number): void {
    const dt = deltaMs / 1000;
    const boiled = this.boil.tick(dt);
    const frame = this.boil.frame;
    if (boiled || this.time.now < 200) {
      for (const p of this.players) p.redraw(frame);
      for (const s of this.strangers) s.redraw(frame);
      for (const c of this.catchers) c.redraw(frame);
      const g = this.small.clear();
      // Wall stubs with the catcher windows' edge, so the catchers read as leaning out.
      g.fillStyle(PALETTE.ink, 0.55).fillRect(0, 520, 60, 220).fillRect(480, 520, 60, 220);
      (['soft', 'springy', 'sideways'] as ProfileName[]).forEach((type, i) => drawSmallStranger(g, type, 330 + i * 34, 800, 0.6, frame + i));
    }
    for (const s of this.strangers) s.tick(this.time.now / 1000);
    this.row.update(deltaMs, frame);
    this.riso = syncRisoPass(this, this.riso, frame);
  }
}

export function installGallery(game: Phaser.Game): void {
  if (!game.scene.getScene('Gallery')) game.scene.add('Gallery', GalleryScene, false);
  (window as unknown as { __gallery: () => void }).__gallery = () => goToScene(game, 'Gallery');
}
