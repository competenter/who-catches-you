import type Phaser from 'phaser';
import { isLevelNumber, type LevelId } from '../levels';
import { finishTutorial, session, tutorialDone } from '../onboarding';
import { furthestUnlocked, levelUnlocked } from '../progress';
import { wipeTo } from '../look/Wipe';

/**
 * Moving between the home page, the climb and the fall, behind a page wipe (src/look/Wipe.ts). Every climb is started with its level
 * spelled out, because Phaser reuses a scene's last start data when it's started without any,
 * and a level climb must never turn into the tutorial (or the other way round).
 */

export interface ClimbStart {
  level?: LevelId;
  /** Dev autopilot only: the crack never reaches the roof, so a plan's full time can be measured. */
  noDeadline?: boolean;
  /** Dev autopilot only: ignore the quiet assist (a slowed crack after failed runs), so its tables don't depend on this browser's history. */
  noAssist?: boolean;
}

/**
 * Start a climb. The levels stay locked until the tutorial has been finished or skipped: asking
 * for one before then starts the tutorial. A locked level starts the furthest open one instead.
 * A tutorial started from the home page opens with the story (StoryScene, skippable); a retry
 * from inside the tutorial goes straight to its climb.
 */
export function startClimb(scene: Phaser.Scene, level: LevelId): void {
  let target: LevelId = level;
  if (isLevelNumber(level)) {
    if (!tutorialDone()) target = 'tutorial';
    else if (!levelUnlocked(level)) target = furthestUnlocked();
  }
  if (target === 'tutorial' && scene.scene.key === 'Home') {
    wipeTo(scene, 'Story');
    return;
  }
  const data: ClimbStart = { level: target };
  wipeTo(scene, 'Climb', data);
}

/** The tutorial's Skip button (or Tab): counts the tutorial as done and starts level 1. */
export function skipTutorial(scene: Phaser.Scene): void {
  finishTutorial();
  startClimb(scene, 1);
}

export function goHome(scene: Phaser.Scene): void {
  session.insideShownFor = null; // the next level picked shows who's inside again
  wipeTo(scene, 'Home');
}

/** True while the user is typing in a DOM field (the dev panel), so game keys don't fire. */
export function typingInDom(): boolean {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}
