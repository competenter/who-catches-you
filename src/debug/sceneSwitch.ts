import type Phaser from 'phaser';
import { WIPE_KEY } from '../look/Wipe';

/** Key of the scene that's running (climb or fall), if any. */
export function activeSceneKey(game: Phaser.Game): string | undefined {
  return game.scene.getScenes(true).find((s) => s.scene.key !== WIPE_KEY)?.scene.key;
}

/** Stop whatever is running and start `key` with `data`. Takes effect immediately outside a game step. */
export function goToScene(game: Phaser.Game, key: string, data?: object): void {
  for (const s of game.scene.getScenes(true)) {
    if (s.scene.key !== key && s.scene.key !== WIPE_KEY) game.scene.stop(s.scene.key); // the page wipe always runs
  }
  game.scene.start(key, data);
}
