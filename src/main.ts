import Phaser from 'phaser';
import { GAME_SIZE } from './config';
import { HomeScene } from './scenes/HomeScene';
import { ClimbScene } from './scenes/ClimbScene';
import { FallScene } from './scenes/FallScene';
import { StoryScene } from './scenes/StoryScene';
import { WipeScene } from './look/Wipe';
import { css } from './palette';
import { playtestEnabled } from './playtest/log';
import { installAudio } from './audio/audio';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: GAME_SIZE.width,
  height: GAME_SIZE.height,
  backgroundColor: css('paper'),
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    // The fullscreen buttons take the whole page container fullscreen, so the canvas stays centred.
    fullscreenTarget: 'game',
  },
  // All sound goes through Tone.js (src/audio/), so Phaser's own sound manager and its audio context stay off.
  audio: { noAudio: true },
  // The first one starts: home, then (before the tutorial) the story, then a climb, which hands over
  // to the fall. The page wipe starts itself and stays on top of them all.
  scene: [HomeScene, StoryScene, ClimbScene, FallScene, WipeScene],
});

// Sound starts on the first click or key press (browsers block it before that); N toggles mute.
installAudio();

// Dev-only tuning panel and debug overlay toggle. Vite strips this branch from production builds.
if (import.meta.env.DEV) {
  (window as unknown as { __game: Phaser.Game }).__game = game; // poke at it from the console
  void import('./debug/devTools').then((m) => m.installDevTools(game));
} else if (playtestEnabled()) {
  // Production build opened with ?playtest: runs are logged, and backtick shows the log buttons.
  void import('./playtest/panel').then((m) => m.installPlaytestPanel());
}
