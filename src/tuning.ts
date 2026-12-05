// Every tunable number for the climb and the fall. Units: px, px/s, px/s², ms, s.
// Edit live in dev builds (backtick opens the panel), then use "Copy as TypeScript"
// and paste the result over this whole file.
// Keep one `KEY: value, // comment` per line: the dev panel reads this file's layout.

export const TUNING = {
  // --- Catch mode ---
  CATCH_MODE: 2, // how catches add up: 0 = memoryless (last catch decides), 1 = A held, 2 = B momentum

  // --- Tower ---
  FLOOR_COUNT: 12, // floors in the tower; floor 1 is at the ground, the roof sits on top of the last one
  FLOOR_HEIGHT: 240, // height of one floor (px); four floors fit on screen
  TOWER_WIDTH: 420, // inner width of the shaft between the two walls (px); walls fill the rest of the canvas
  SKY_ABOVE_ROOF: 420, // empty sky above the roof so the opening shot isn't cramped (px)
  WINDOW_SILL_HEIGHT: 0.35, // where a catcher sits inside its floor: 0 = floor level, 1 = ceiling

  // --- Player ---
  PLAYER_WIDTH: 34, // player box width (px)
  PLAYER_HEIGHT: 46, // player box height (px)
  GRAVITY: 800, // downward acceleration (px/s²), always multiplied by PLAYER_GRAVITY_SCALE for the player
  PLAYER_GRAVITY_SCALE: 1.0, // weight hook: the one multiplier on all gravity the player feels
  TERMINAL_VELOCITY: 1000, // fastest the player can fall (px/s)
  START_DROP_SPEED: 80, // downward speed the instant the roof gives way (px/s)
  AIR_ACCEL: 2400, // sideways acceleration while holding left/right (px/s²)
  AIR_MAX_SPEED: 420, // top sideways speed you can steer to (px/s); kicks can exceed it briefly
  AIR_DRAG: 1500, // sideways slowdown with no input, or while above top speed (px/s²)
  FIXED_STEP_HZ: 120, // physics steps per second (fixed step keeps the feel the same at any frame rate)

  // --- Collapse ---
  COLLAPSE_DURATION_MS: 1000, // shaking and debris before the roof gives way (ms)
  COLLAPSE_SHAKE: 0.006, // camera shake strength during the collapse (fraction of screen size)
  DEBRIS_PER_SECOND: 30, // gray chunks spawned per second during the collapse
  DEBRIS_MIN_SIZE: 6, // smallest debris chunk (px)
  DEBRIS_MAX_SIZE: 24, // largest debris chunk (px)

  // --- Catchers ---
  CATCHER_THICKNESS: 18, // height of a catcher box (px)
  MAX_BOUNCE_SPEED: 850, // cap on upward speed after any catch (px/s)
  CATCHER_DIP: 16, // how far a catcher sinks when hit (px)
  CATCHER_DIP_MS: 90, // time to sink; it springs back over twice that (ms)
  CATCHER_RETRACT_DELAY_MS: 220, // pause after a catch before the catcher pulls back into its window (ms)
  CATCHER_RETRACT_MS: 280, // time to pull back out of the shaft (ms)

  // --- Landing ---
  SOFT_LANDING_MAX: 780, // mode 0: landing below this vertical speed is soft (green circle) (px/s)
  ROUGH_LANDING_MAX: 920, // mode 0: below this is rough (amber triangle); at or above it you fail (red cross) (px/s)
  RESULT_FLASH_ALPHA: 0.55, // strength of the full-screen colour flash on landing (0-1)
  RESULT_FLASH_MS: 450, // how long the landing flash takes to fade (ms)

  // --- Mode A: held ---
  HELD_TV_DROP_PER_CATCH: 0.08, // each catch lowers terminal velocity by this fraction of TERMINAL_VELOCITY, for the rest of the fall
  HELD_TV_MIN_FRACTION: 0.4, // terminal velocity never drops below this fraction of TERMINAL_VELOCITY
  HELD_SOFT_LANDING_MAX: 640, // mode A: landing below this vertical speed is soft (px/s)
  HELD_ROUGH_LANDING_MAX: 900, // mode A: below this is rough, at or above it you fail (px/s)
  RIBBON_LENGTH: 110, // length of each catcher's ribbon (px)
  RIBBON_SEGMENTS: 10, // points along a ribbon; more is smoother
  RIBBON_WIDTH: 7, // ribbon thickness where it's tied to the player (px); it tapers toward the tail
  RIBBON_FLUTTER_AMP: 12, // sideways flutter at TERMINAL_VELOCITY (px); scales with speed
  RIBBON_IDLE_AMP: 2, // flutter that remains when barely moving (px)
  RIBBON_FLUTTER_HZ_MIN: 1.5, // flutter rate when barely moving (waves per second)
  RIBBON_FLUTTER_HZ_MAX: 7, // flutter rate at TERMINAL_VELOCITY (waves per second)
  RIBBON_SWING: 6, // how quickly ribbons swing to trail behind a new direction (1/s)
  RIBBON_TIE_MS: 220, // time for a new ribbon to unfurl to full length (ms)

  // --- Mode B: momentum ---
  MOMENTUM_ENERGY_PER_FLOOR: 1, // fall energy gained per floor dropped (any downward travel, re-drops after a bounce included)
  MOMENTUM_CATCH_DRAIN: 2.5, // fall energy each catch takes away (never below 0)
  MOMENTUM_SOFT_LANDING_MAX: 3.5, // mode B: landing with fall energy below this is soft
  MOMENTUM_ROUGH_LANDING_MAX: 11, // mode B: below this is rough, at or above it you fail
  MOMENTUM_TRAIL_PX_PER_ENERGY: 55, // trail length per unit of fall energy (px)
  MOMENTUM_TRAIL_MAX_PX: 700, // longest the trail can get (px)
  MOMENTUM_TRAIL_WIDTH: 16, // trail thickness at the player (px); tapers to nothing
  MOMENTUM_TRAIL_ALPHA_MIN: 0.12, // trail opacity at zero fall energy
  MOMENTUM_TRAIL_ALPHA_MAX: 0.85, // trail opacity once fall energy reaches the fail threshold

  // --- Feel ---
  HITSTOP_BASE_MS: 60, // freeze on every catch (ms)
  HITSTOP_PER_SPEED_MS: 0.04, // extra freeze per px/s of impact speed (1000 px/s adds 40 ms)
  HITSTOP_MAX_MS: 120, // longest freeze (ms)
  CATCH_SHAKE_PER_SPEED: 0.000012, // catch shake strength per px/s of impact (1000 px/s gives 0.012)
  CATCH_SHAKE_MS: 150, // catch shake length (ms)
  LAND_SHAKE_MULT: 1.8, // landing shake is this many times a catch shake at the same speed
  LAND_SHAKE_MS: 280, // landing shake length (ms)
  SHAKE_MAX: 0.025, // strongest shake allowed (fraction of screen size)
  STRETCH_MAX: 0.35, // extra height (and matching thinness) at terminal velocity
  SQUASH_AMOUNT: 0.45, // how flat a full-strength squash makes the player (0-0.8)
  SQUASH_MS: 180, // time to recover from a squash (ms)
  CATCHER_SQUASH_MIN: 0.4, // squash strength at zero impact speed; reaches 1 at terminal velocity
  CAMERA_LERP: 7, // how quickly the camera catches up (higher is tighter, 1/s)
  CAMERA_LOOKAHEAD_TIME: 0.3, // camera aims this many seconds of fall below the player
  CAMERA_LOOKAHEAD_MAX: 300, // furthest the camera looks ahead (px)
  SPEEDLINE_START: 0.75, // speed lines appear above this fraction of terminal velocity
  SPEEDLINE_COUNT: 16, // number of speed lines on screen at full strength
  SPEEDLINE_ALPHA: 0.45, // opacity of the speed lines at terminal velocity
  SPEEDLINE_RUSH: 1.6, // how fast speed lines scroll up, relative to fall speed

  // --- Look ---
  POSTFX_ON: 1, // riso post-processing over the whole frame (WebGL only; Canvas skips it and keeps the palette)
  SNAP_ON: 1, // snap every pixel to the five palette colours, so tints and blends print as dots
  DITHER_ON: 1, // ordered dither while snapping (off = hard posterise)
  DITHER_SCALE: 1, // size of one dither dot (px)
  INK_SPECKLE_ON: 1, // paper specks showing through flat ink, like uneven ink coverage
  INK_SPECKLE: 0.14, // how much paper shows through flat ink (0-1)
  MISREG_ON: 1, // print the coral layer slightly out of register with the ink layer
  MISREG_X: 1.5, // coral layer offset to the right (px)
  MISREG_Y: 1, // coral layer offset down (px)
  GRAIN_ON: 1, // paper grain over the whole frame
  GRAIN_AMOUNT: 0.08, // strength of the paper grain (0-1)
  BOIL_FPS: 8, // line boil: how many times a second hand-drawn edges re-wobble (0 = hold still)
  BOIL_AMOUNT: 1.4, // how far a hand-drawn edge strays from the true shape (px); 0 = ruler-straight
  BOIL_SEGMENT: 14, // spacing of wobble points along an edge (px); smaller is shakier
  INK_LINE_WIDTH: 2.5, // ink outline thickness (px)
  WIPE_ON: 1, // a riso page wipe between the home page, the story, the climb and the fall (not the roof hand-off, which is one shot)
  WIPE_MS: 480, // how long a page wipe takes, in and out (ms)
  PARTICLES_ON: 1, // dust puffs stepping off a ladder, paper scraps when a helped stranger reaches their window

  // --- Art ---
  ART_PLAYER_HEIGHT: 46, // drawn height of the player art (px), feet at the bottom of the hitbox; width keeps the image's proportions
  ART_CATCHER_SOFT_HEIGHT: 18, // drawn height of catcher_soft art (px), top edge and wall end pinned to the hitbox's
  ART_CATCHER_SPRINGY_HEIGHT: 18, // drawn height of catcher_springy art (px), pinned like catcher_soft
  ART_CATCHER_SIDEWAYS_HEIGHT: 18, // drawn height of catcher_sideways art (px), pinned like catcher_soft
  ART_STRANGER_SCALE: 1, // a stranger with catcher art stands in the climb at this times that catcher's drawn height
  ART_WINDOW_HEIGHT: 91, // drawn height of the window art in the back-wall windows (px), centred; side-wall windows scale with their smaller box
  HITBOX_OUTLINE_ON: 0, // outline the real hitboxes (player, catchers, windows) in teal over the art, to line art up

  // --- Climb ---
  CRACK_TIME_SCALE: 1, // every level's time limit (levels.ts) is multiplied by this; above 1 is easier
  WALK_SPEED: 340, // top walking speed (px/s)
  WALK_ACCEL: 3200, // walking acceleration and braking (px/s²)
  CLIMB_SPEED: 460, // ladder speed, up or down (px/s)
  LADDER_INSET: 0.14, // ladder distance from its wall, as a fraction of the shaft width
  LADDER_GRAB: 26, // how close (px) the player's centre has to be to a ladder to grab it
  START_X: 0.06, // where the player starts on floor 1, as a fraction of the shaft width from the left wall
  STRANGER_STAND_X: 0.3, // where a stranger waits, as a fraction of the shaft width from their window's wall
  HELP_RANGE: 46, // how close (px) the player has to stand to a stranger to help them
  CATCHER_REACH: 0.3, // how far a helped stranger's catcher reaches across the shaft (fraction of shaft width, below 0.5)
  STRANGER_WALK_SPEED: 140, // how fast a helped stranger walks to their window (px/s)
  RING_RADIUS: 34, // radius of the help ring around a stranger (px)
  RING_WIDTH: 6, // thickness of the help ring (px)
  CLIMB_CAMERA_LEAD: 60, // the climb camera sits this far above the player, to show more of the way up (px)
  CRACK_WIDTH: 3, // ink width of the deadline crack (px)
  CRACK_GLOW: 10, // width of the coral line under the crack (px)
  RUMBLE_START: 0.5, // the tower starts trembling once the crack is this far up (0-1)
  RUMBLE_MAX: 0.007, // tremble just before the crack reaches the roof (fraction of screen size)
  DUST_PER_SECOND: 30, // falling dust specks per second at full tremble
  CRUSH_MS: 1300, // when the crack wins: how long the tower falls in on you before the fail shape (ms)
  CRUSH_DEBRIS_PER_SECOND: 70, // chunks raining down while the tower falls in on you
  ASSIST_FAILS: 3, // quiet assist: every this many failed runs in a row on a level (crushed or a failed landing) slow its crack
  ASSIST_STEP: 0.1, // quiet assist: each step makes the crack this much slower (0.1 = 10%); landing the level resets it
  ASSIST_MAX: 0.3, // quiet assist: the crack is never slowed by more than this

  // --- Helping ---
  BREAD_ROLL_SPEED: 420, // baker: how fast their bread rolls away when you start helping (px/s)
  BREAD_HOP_MS: 320, // baker: the bread hops out of their arms for this long before it rolls, and can't be picked up mid-hop (ms)
  BREAD_FRICTION: 30, // baker: how quickly the rolling bread slows down (px/s²); low = a long slow roll back that only waiting costs
  BREAD_BOUNCE: 0.25, // baker: speed the bread keeps when it bounces off a wall (0-1)
  BREAD_PICKUP_RANGE: 26, // baker: walk this close (px) to the bread to pick it up
  BREAD_HANDOVER_RANGE: 20, // baker: walk this close (px) to them with the bread to hand it over
  BREAD_CARRY_SPEED: 0.7, // baker: walking speed while carrying the bread, as a fraction of WALK_SPEED
  MASH_HITS: 15, // blacksmith: presses of E/Space to finish the job (an average player mashes about 4 a second)
  RING_HITS: 3, // kid: presses with the needle in the zone to finish
  RING_PERIOD: 1.5, // kid: seconds for the needle to go once round the ring
  RING_ZONE: 0.17, // kid: size of the zone, as a fraction of the ring
  RING_MISS_MS: 800, // kid: after a miss the needle waits at the top this long before it sweeps again (ms)

  // --- Onboarding ---
  INTRO_HOLD_MS: 600, // opening shot: how long the camera rests on the roof flag before panning down (ms)
  INTRO_PAN_MS: 2600, // opening shot: time to pan from the roof down to the player (ms); any key skips it
  HINT_KEY_SIZE: 30, // keycap hint size (px)
  FALL_HINT_MS: 1000, // the left/right hint stays this long after the roof gives way (ms)
  GAUGE_WARN: 0.2, // race gauge: the crack's tip starts to glow when it's this close below the player (fraction of the tower)
  WINDOW_GLOW_WIDTH: 4, // glowing outline around a helped stranger's window (px)
  WINDOW_GLOW_PULSE_HZ: 0.8, // how fast the window glow pulses (per second)
  SLOWMO_MS: 1800, // first fall of a session: how long the slow motion lasts, wall time (ms)
  SLOWMO_SCALE: 0.25, // first fall of a session: game speed during the slow motion (1 = normal)
  SLOWMO_ZOOM: 0.3, // first fall of a session: camera zoom at the widest point of the slow motion, to show every glowing window (1 = no zoom)
  FIRST_CATCH_FREEZE_MS: 520, // first catch of a session: freeze length instead of the usual hitstop (ms)

  // --- Tutorial ---
  TUTORIAL_CRACK_TIME: 10, // seconds the tutorial crack would take to climb the whole tower; it starts after the second help (s)
  TUTORIAL_CRACK_GAP: 0.14, // the tutorial crack always stops at least this far below the player (fraction of the tower), so it can't win
  TUTORIAL_BREAD_ROLL_SPEED: 330, // tutorial baker: the bread only rolls a little way (px/s)
  TUTORIAL_BREAD_FRICTION: 420, // tutorial baker: and stops quickly (px/s²)
  TUTORIAL_MASH_HITS: 10, // tutorial blacksmith: presses to finish
  TUTORIAL_RING_HITS: 2, // tutorial kid: presses in the zone to finish
  TUTORIAL_RING_PERIOD: 1.9, // tutorial kid: seconds for the needle to go once round
  TUTORIAL_RING_ZONE: 0.26, // tutorial kid: size of the zone, as a fraction of the ring
  TUTORIAL_CATCHER_REACH: 0.42, // tutorial catchers reach this far across the shaft (fraction of shaft width, below 0.5), so they're easy to hit
  TUTORIAL_FALL_SCALE: 0.45, // game speed for the whole tutorial fall (1 = normal)
  TUTORIAL_ROOF_HOLD_MS: 1700, // on the tutorial roof, the caption shows this long before the collapse starts (ms)
  TUTORIAL_REMEMBER_MS: 1300, // the first helper waves from their window this long before the next caption (ms)
  CAPTION_CELL: 5, // stroke width of the caption letters (px); letters are 5 strokes tall

  // --- Audio ---
  MUSIC_HOME_BPM: 76, // tempo of the home page loop (beats per minute)
  MUSIC_CLIMB_BPM: 104, // tempo of the climb loop at the start (beats per minute)
  MUSIC_PEAK_BPM: 126, // tempo of the climb loop once the crack passes MUSIC_PEAK_AT (beats per minute)
  MUSIC_DRUMS_AT: 0.6, // climb: drums come in once the crack is this far up the tower (0-1)
  MUSIC_PEAK_AT: 0.85, // climb: the tempo rises and a higher layer comes in once the crack is this far up (0-1)
  MUSIC_FILE_PEAK_RATE: 1.06, // climb: a drop-in climb.mp3 plays this much faster past MUSIC_PEAK_AT (1 = normal)
  MUSIC_FADE_MS: 600, // crossfade between the home and climb music, and out of the fall (ms)
  RUMBLE_SOUND_START: 0.2, // the crack's rumble starts once the crack is this far up (0-1) and grows to full at the roof
  RUMBLE_VOLUME: 0.9, // loudness of the crack's rumble at the roof (before the SFX slider)
  WIND_VOLUME: 0.55, // loudness of the wind at terminal velocity (before the SFX slider)
  STEP_VOLUME: 0.6, // loudness of footsteps and ladder rungs (1 = as designed in sounds.ts)
};

// Catcher behaviours. new upward speed = min(incoming × restitution, MAX_BOUNCE_SPEED);
// sideKick is added away from the catcher's wall.
export const PROFILES = {
  soft: {
    restitution: 0.15, // keeps 15% of the fall speed: a cushion that soaks up the fall
    sideKick: 0, // no sideways push (px/s)
  },
  springy: {
    restitution: 0.95, // keeps almost all speed, so it usually hits MAX_BOUNCE_SPEED
    sideKick: 60, // a nudge toward the middle so you don't drop straight back onto the wall (px/s)
  },
  sideways: {
    restitution: 0.5, // keeps half the fall speed
    sideKick: 520, // big push across the shaft (px/s), faster than you can steer
  },
};

export type Tuning = typeof TUNING;
export type ProfileName = keyof typeof PROFILES;
