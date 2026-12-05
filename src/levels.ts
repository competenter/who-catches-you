import { TUNING as T } from './tuning';
import type { StrangerDef } from './strangers';
import { alternatingLadders } from './layout';

/**
 * Every tower the climb and the fall can be played in: the five levels, the short tutorial, and
 * the dev test tower (the C key's test fall). Plain data.
 *
 * Levels are numbered from 1. 0 is the test tower, 'tutorial' the tutorial.
 */
export type LevelId = number | 'tutorial';

export interface LevelDef {
  floors: number;
  /** Seconds from the first key press until the crack reaches the roof (times CRACK_TIME_SCALE). */
  timeLimit: number;
  /** Ladder side per floor, bottom to top: L, R or M (middle). See parseLadders in layout.ts. */
  ladders: string;
  /** Bottom to top. More than anyone can help in time. */
  strangers: StrangerDef[];
  /**
   * Mode B: the fall energy of a straight drop from this tower's roof (energy per floor = this
   * divided by floors). Lets a tall tower take as many catches to land softly as a short one.
   * Left out: MOMENTUM_ENERGY_PER_FLOOR per floor.
   */
  fallEnergy?: number;
}

export interface Level extends LevelDef {
  id: LevelId;
  /** 1-5 for the levels, 0 for the tutorial and the test tower. */
  number: number;
  /** How far a helped stranger's catcher reaches across the shaft (fraction of its width). */
  catcherReach: number;
  /** Mode B fall energy gained per floor dropped. */
  energyPerFloor: number;
}

type Side = 'L' | 'R';
const side = (s: Side): 'left' | 'right' => (s === 'L' ? 'left' : 'right');
const baker = (floor: number, s: Side): StrangerDef => ({ floor, side: side(s), type: 'soft' });
const smith = (floor: number, s: Side): StrangerDef => ({ floor, side: side(s), type: 'springy' });
const kid = (floor: number, s: Side): StrangerDef => ({ floor, side: side(s), type: 'sideways' });

/**
 * The five towers. Each gets taller and has more strangers than the best possible climb can help
 * (most floors have one at each wall). Time limits are set so the slower "average" player of the
 * dev autopilot fits 6 or 7 helps. fallEnergy sets how many catches a soft landing takes: level 1
 * lands rough with nobody helped and soft with one; level 2 rough with one and soft with two; the
 * others fail with nobody, land rough with one and soft with three or four. A stranger
 * standing between where you come off one ladder and where the next one starts costs little
 * walking; one on the far side of an M ladder, or on a floor where two ladders stack (RR, LL),
 * costs a detour. Balance figures: __autopilot.levelTable() in the dev console.
 */
export const LEVELS: LevelDef[] = [
  {
    // 1: short and forgiving. Nobody helped still lands rough; one help lands soft (unless it's a
    // blacksmith, whose bounce leaves it rough). A long limit, so a first try reaches the roof.
    floors: 9,
    timeLimit: 50,
    ladders: 'RLRLMRLRL',
    fallEnergy: 4.6,
    strangers: [
      baker(1, 'L'),
      kid(1, 'R'),
      kid(2, 'L'),
      smith(2, 'R'),
      smith(3, 'L'),
      baker(3, 'R'),
      kid(4, 'L'),
      kid(4, 'R'),
      baker(5, 'L'),
      smith(5, 'R'),
      baker(6, 'L'),
      kid(6, 'R'),
      kid(7, 'L'),
      smith(7, 'R'),
      baker(8, 'L'),
      kid(8, 'R'),
      kid(9, 'L'),
      baker(9, 'R'),
    ],
  },
  {
    // 2: one help lands rough, two land soft (nobody helped lands rough too). Stacked ladders on 6-7.
    floors: 11,
    timeLimit: 58,
    ladders: 'RLMRLRRLMLR',
    fallEnergy: 7,
    strangers: [
      baker(1, 'L'),
      kid(1, 'R'),
      kid(2, 'L'),
      smith(2, 'R'),
      kid(3, 'L'),
      kid(3, 'R'),
      kid(4, 'L'),
      baker(4, 'R'),
      smith(5, 'L'),
      kid(5, 'R'),
      baker(6, 'L'),
      kid(6, 'R'),
      smith(7, 'L'),
      baker(7, 'R'),
      baker(8, 'L'),
      kid(8, 'R'),
      baker(9, 'L'),
      smith(9, 'R'),
      baker(10, 'L'),
      smith(10, 'R'),
      kid(11, 'L'),
      baker(11, 'R'),
    ],
  },
  {
    // 3: the old main tower's height.
    floors: 12,
    timeLimit: 54,
    ladders: 'RLRMRLLRLMLR',
    fallEnergy: 11.2,
    strangers: [
      baker(1, 'L'),
      kid(1, 'R'),
      kid(2, 'L'),
      smith(2, 'R'),
      baker(3, 'L'),
      smith(3, 'R'),
      kid(4, 'L'),
      baker(4, 'R'),
      kid(5, 'L'),
      kid(6, 'L'),
      smith(6, 'R'),
      baker(7, 'R'),
      kid(8, 'L'),
      smith(8, 'R'),
      baker(9, 'R'),
      kid(10, 'L'),
      baker(10, 'R'),
      kid(11, 'L'),
      smith(11, 'R'),
      kid(12, 'R'),
    ],
  },
  {
    // 4
    floors: 14,
    timeLimit: 56,
    ladders: 'RLRLMRLRRLMLRL',
    fallEnergy: 11.2,
    strangers: [
      baker(1, 'L'),
      kid(1, 'R'),
      smith(2, 'L'),
      kid(3, 'L'),
      kid(4, 'L'),
      baker(4, 'R'),
      smith(5, 'L'),
      kid(6, 'L'),
      baker(6, 'R'),
      kid(7, 'L'),
      baker(7, 'R'),
      smith(8, 'L'),
      kid(9, 'L'),
      kid(10, 'L'),
      baker(10, 'R'),
      kid(11, 'R'),
      smith(12, 'L'),
      baker(12, 'R'),
      baker(13, 'R'),
      kid(14, 'R'),
    ],
  },
  {
    // 5: the tallest and fastest.
    floors: 16,
    timeLimit: 58,
    ladders: 'RLMLRLRRLMRLRLMR',
    fallEnergy: 11.2,
    strangers: [
      baker(1, 'L'),
      kid(1, 'R'),
      kid(2, 'R'),
      smith(3, 'L'),
      baker(4, 'R'),
      kid(5, 'L'),
      baker(6, 'L'),
      kid(6, 'R'),
      baker(7, 'L'),
      kid(8, 'L'),
      kid(9, 'L'),
      smith(9, 'R'),
      baker(10, 'L'),
      kid(11, 'L'),
      smith(12, 'R'),
      kid(13, 'L'),
      baker(13, 'R'),
      kid(14, 'R'),
      smith(15, 'L'),
      baker(16, 'R'),
    ],
  },
];

export const LEVEL_COUNT = LEVELS.length;

/**
 * The tutorial tower. The player learns walking and the ladder on floor 1, so Odile the baker
 * waits on floor 2 (on floor 1 they'd be behind the player by the time helping is taught), Brann
 * the blacksmith on floor 3, Pip the kid on floor 4, and floor 5 is the dash to the roof once the
 * crack appears. Ladders alternate, so all three stand on the way. Their windows alternate walls,
 * so the fall needs a little steering, and Pip's sideways kick sends you toward Brann.
 */
export const TUTORIAL_FLOORS = 5;
export const TUTORIAL_STRANGERS: StrangerDef[] = [baker(2, 'L'), smith(3, 'R'), kid(4, 'L')];

export function isLevelNumber(id: LevelId | undefined): id is number {
  return typeof id === 'number' && id >= 1 && id <= LEVEL_COUNT;
}

/** A level by id; anything else (undefined, 0) is the dev test tower: FLOOR_COUNT floors, nobody in it. */
export function getLevel(id: LevelId | undefined): Level {
  if (id === 'tutorial') {
    return {
      id,
      number: 0,
      floors: TUTORIAL_FLOORS,
      timeLimit: T.TUTORIAL_CRACK_TIME,
      ladders: alternatingLadders(TUTORIAL_FLOORS),
      strangers: TUTORIAL_STRANGERS,
      catcherReach: T.TUTORIAL_CATCHER_REACH,
      energyPerFloor: T.MOMENTUM_ENERGY_PER_FLOOR,
    };
  }
  if (isLevelNumber(id)) {
    const def = LEVELS[id - 1]!;
    const energyPerFloor = def.fallEnergy !== undefined ? def.fallEnergy / def.floors : T.MOMENTUM_ENERGY_PER_FLOOR;
    return { ...def, id, number: id, catcherReach: T.CATCHER_REACH, energyPerFloor };
  }
  return {
    id: 0,
    number: 0,
    floors: T.FLOOR_COUNT,
    timeLimit: 60,
    ladders: alternatingLadders(T.FLOOR_COUNT),
    strangers: [],
    catcherReach: T.CATCHER_REACH,
    energyPerFloor: T.MOMENTUM_ENERGY_PER_FLOOR,
  };
}

/** Tutorial captions, in order. Six words or fewer each; drawn in the block font, which is upper case. */
export const CAPTIONS = {
  climb: 'Climb to the roof.',
  help: 'Help people on your way up.',
  remember: "They'll remember you.",
  more: 'Help one more.',
  last: 'And one more.',
  hurry: 'The crack is coming. Hurry!',
  roof: 'The tower falls. Who catches you?',
  steer: 'Steer to the glowing windows.',
  end: 'Help more people. Land softer.',
} as const;

/**
 * The opening story's captions, one per panel, before the tutorial. Eight words or fewer each;
 * drawn in the block font. Plain on purpose: the game makes the point.
 */
export const STORY_CAPTIONS = [
  'Someone always falls.',
  'Earlier. A parcel for the roof.',
  'Cracks were climbing. Everyone inside needed something.',
  "Help them. Maybe they'll catch you.",
] as const;
