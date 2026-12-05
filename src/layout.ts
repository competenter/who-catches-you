import { GAME_SIZE } from './config';
import { TUNING as T } from './tuning';

/** Tower geometry shared by the climb, the fall and the tower drawing. Read from tuning on scene create. */
export interface TowerGeometry {
  shaftLeft: number;
  shaftRight: number;
  roofY: number;
  groundY: number;
  /** Floors in this tower (from the level). */
  floors: number;
  /** Ladder position on each floor (index floor - 1), as a fraction of the shaft width from the left wall. */
  ladders: number[];
}

/** Thickness of a floor slab (px); people walk on its top. */
export const SLAB_THICKNESS = 6;

/**
 * Ladder layouts are written one letter per floor, bottom to top: L = near the left wall, R = near
 * the right wall (both LADDER_INSET in from it), M = the middle.
 */
export function parseLadders(code: string, floors: number): number[] {
  const out: number[] = [];
  for (let f = 1; f <= floors; f++) {
    const c = code[f - 1] ?? (f % 2 === 1 ? 'R' : 'L');
    out.push(c === 'M' ? 0.5 : c === 'L' ? T.LADDER_INSET : 1 - T.LADDER_INSET);
  }
  return out;
}

/** The old layout: odd floors on the right, even on the left, so the climb crosses every floor. */
export function alternatingLadders(floors: number): string {
  let s = '';
  for (let f = 1; f <= floors; f++) s += f % 2 === 1 ? 'R' : 'L';
  return s;
}

export function towerGeometry(floors: number = T.FLOOR_COUNT, ladders?: string): TowerGeometry {
  const towerWidth = Math.min(T.TOWER_WIDTH, GAME_SIZE.width);
  const shaftLeft = (GAME_SIZE.width - towerWidth) / 2;
  const roofY = T.SKY_ABOVE_ROOF;
  return {
    shaftLeft,
    shaftRight: shaftLeft + towerWidth,
    roofY,
    groundY: roofY + floors * T.FLOOR_HEIGHT,
    floors,
    ladders: parseLadders(ladders ?? alternatingLadders(floors), floors),
  };
}

/** Where feet rest on a floor (top of its slab). Floor 1 is the ground floor; floors + 1 is the roof. */
export function floorWalkY(g: TowerGeometry, floor: number): number {
  if (floor > g.floors) return g.roofY;
  return g.groundY - (floor - 1) * T.FLOOR_HEIGHT - SLAB_THICKNESS;
}

/** The ladder on floor f leads up to floor f + 1 (on the top floor, up to the roof). */
export function ladderX(g: TowerGeometry, floor: number): number {
  const frac = g.ladders[floor - 1] ?? 0.5;
  return g.shaftLeft + frac * (g.shaftRight - g.shaftLeft);
}

/** Which half of the shaft the floor's ladder is in: -1 left, 1 right. */
export function ladderSide(g: TowerGeometry, floor: number): -1 | 1 {
  return (g.ladders[floor - 1] ?? 0.5) >= 0.5 ? 1 : -1;
}
