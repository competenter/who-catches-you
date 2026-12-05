import Phaser from 'phaser';
import { TUNING as T } from '../tuning';
import { PALETTE, type PaletteName } from '../palette';

/**
 * Risograph post-processing for the main camera, in one fragment pass:
 *
 *  1. Misregistration: the coral layer is pulled out and printed again shifted by
 *     (MISREG_X, MISREG_Y), multiplied over whatever is underneath like real ink.
 *  2. Ink speckle: flat ink is thinned a little, unevenly, so paper shows through.
 *  3. Palette snap: each pixel finds the pair of palette colours whose blend explains it
 *     best, then an ordered (Bayer) dither picks one of the two. Tints and alpha fades come
 *     out as dot patterns in exactly the five palette colours.
 *  4. Paper grain on top.
 *
 * Grain and speckle re-seed at the line-boil rate so the whole frame "re-prints" in step
 * with the wobbling outlines. The dither grid follows the camera scroll so tints on the
 * tower don't crawl while falling.
 *
 * WebGL only. FallScene skips it under Canvas.
 */

const FRAG = /* glsl */ `
#define SHADER_NAME RISO_FS
precision mediump float;

uniform sampler2D uMainSampler;
uniform vec2 uRes;
uniform vec2 uScroll;
uniform float uSeed;
uniform vec2 uMisreg;
uniform float uSpeckle;
uniform float uSnap;
uniform float uDither;
uniform float uDitherScale;
uniform float uGrain;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uCoral;
uniform vec3 uTeal;
uniform vec3 uMustard;

varying vec2 outTexCoord;

float hash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Bayer 8x8 threshold in [0, 1) without integer ops (GLSL ES 1.0).
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }

vec3 sampleAt(vec2 uv) {
  vec4 c = texture2D(uMainSampler, uv);
  return mix(uPaper, c.rgb, c.a);
}

// How much coral ink a colour holds, measured along the paper -> coral line.
float coralCover(vec3 c) {
  vec3 pc = uCoral - uPaper;
  float t = clamp(dot(c - uPaper, pc) / dot(pc, pc), 0.0, 1.0);
  float off = distance(c, uPaper + pc * t);
  return t * (1.0 - smoothstep(0.04, 0.12, off));
}

void tryPair(vec3 c, vec3 a, vec3 b, inout float best, inout vec3 ra, inout vec3 rb, inout float rt) {
  vec3 ab = b - a;
  float t = clamp(dot(c - a, ab) / dot(ab, ab), 0.0, 1.0);
  float d = distance(c, a + ab * t);
  if (d < best) { best = d; ra = a; rb = b; rt = t; }
}

void main() {
  vec2 px = outTexCoord * uRes;
  vec3 col = sampleAt(outTexCoord);

  // 1. Misregistration of the coral layer.
  if (uMisreg.x != 0.0 || uMisreg.y != 0.0) {
    // Texture v runs bottom-up in the render target, so +y on screen is -v.
    vec2 shifted = outTexCoord - vec2(uMisreg.x, -uMisreg.y) / uRes;
    float here = coralCover(col);
    float there = coralCover(sampleAt(shifted));
    vec3 under = col + (uPaper - uCoral) * here;       // lift the coral off, paper underneath
    col = under * mix(vec3(1.0), uCoral / uPaper, there); // print it again, shifted, as multiply
  }

  // World-locked pixel position for the dither grid (screen-space for grain).
  vec2 wpx = floor(px / uDitherScale) + floor(uScroll / uDitherScale) * vec2(1.0, -1.0);

  // 2. Ink speckle: thin out flat ink unevenly toward paper.
  if (uSpeckle > 0.0) {
    float ink = clamp(distance(col, uPaper) / 0.25, 0.0, 1.0);
    float blotch = valueNoise(px / 23.0 + uSeed * 7.13);
    float fine = hash(px + uSeed * 31.7);
    col = mix(col, uPaper, ink * uSpeckle * (0.35 + 0.65 * blotch) * fine);
  }

  // 3. Snap to the palette, dithering between the two colours that best explain the pixel.
  if (uSnap > 0.5) {
    float best = 1e9;
    vec3 ra = uPaper;
    vec3 rb = uPaper;
    float rt = 0.0;
    tryPair(col, uPaper, uInk, best, ra, rb, rt);
    tryPair(col, uPaper, uCoral, best, ra, rb, rt);
    tryPair(col, uPaper, uTeal, best, ra, rb, rt);
    tryPair(col, uPaper, uMustard, best, ra, rb, rt);
    tryPair(col, uInk, uCoral, best, ra, rb, rt);
    tryPair(col, uInk, uTeal, best, ra, rb, rt);
    tryPair(col, uInk, uMustard, best, ra, rb, rt);
    tryPair(col, uCoral, uTeal, best, ra, rb, rt);
    tryPair(col, uCoral, uMustard, best, ra, rb, rt);
    tryPair(col, uTeal, uMustard, best, ra, rb, rt);
    float threshold = mix(0.5, bayer8(wpx) * 0.96 + 0.02, uDither);
    col = rt > threshold ? rb : ra;
  }

  // 4. Paper grain: fine fibre noise plus a soft mottling.
  if (uGrain > 0.0) {
    float fibre = hash(px * 1.03 + uSeed * 13.1) - 0.5;
    float mottle = valueNoise(px / 9.0 + uSeed * 3.7) - 0.5;
    col *= 1.0 + uGrain * (fibre * 0.7 + mottle * 0.6);
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

const vec3Of = (name: PaletteName): [number, number, number] => {
  const v = PALETTE[name];
  return [((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255];
};

export const RISO_PIPELINE_KEY = 'RisoPostFX';

export class RisoPipeline extends Phaser.Renderer.WebGL.Pipelines.PostFXPipeline {
  /** Set by the scene each frame: camera scroll (px) and the current line-boil frame. */
  scrollX = 0;
  scrollY = 0;
  boilFrame = 0;

  constructor(game: Phaser.Game) {
    super({ game, name: RISO_PIPELINE_KEY, fragShader: FRAG });
  }

  override onPreRender(): void {
    const on = (v: number) => v !== 0;
    this.set1f('uSeed', (this.boilFrame % 97) + 1);
    this.set2f('uScroll', Math.round(this.scrollX), Math.round(this.scrollY));
    this.set2f('uMisreg', on(T.MISREG_ON) ? T.MISREG_X : 0, on(T.MISREG_ON) ? T.MISREG_Y : 0);
    this.set1f('uSpeckle', on(T.INK_SPECKLE_ON) ? Phaser.Math.Clamp(T.INK_SPECKLE, 0, 1) : 0);
    this.set1f('uSnap', on(T.SNAP_ON) ? 1 : 0);
    this.set1f('uDither', on(T.DITHER_ON) ? 1 : 0);
    this.set1f('uDitherScale', Math.max(1, Math.round(T.DITHER_SCALE)));
    this.set1f('uGrain', on(T.GRAIN_ON) ? Math.max(0, T.GRAIN_AMOUNT) : 0);
    this.set3f('uPaper', ...vec3Of('paper'));
    this.set3f('uInk', ...vec3Of('ink'));
    this.set3f('uCoral', ...vec3Of('coral'));
    this.set3f('uTeal', ...vec3Of('teal'));
    this.set3f('uMustard', ...vec3Of('mustard'));
  }

  override onDraw(target: Phaser.Renderer.WebGL.RenderTarget): void {
    this.set2f('uRes', target.width, target.height);
    this.bindAndDraw(target);
  }
}

/**
 * For scenes other than the fall: register the pipeline (once per game, WebGL only), attach or
 * detach it to follow POSTFX_ON, and feed it the camera scroll and boil frame. Returns the
 * pipeline now attached, to pass back in next frame.
 */
export function syncRisoPass(
  scene: Phaser.Scene,
  current: RisoPipeline | undefined,
  frame: number,
): RisoPipeline | undefined {
  const renderer = scene.renderer;
  if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return undefined;
  const cam = scene.cameras.main;
  if (!renderer.pipelines.postPipelineClasses.has(RISO_PIPELINE_KEY)) {
    renderer.pipelines.addPostPipeline(RISO_PIPELINE_KEY, RisoPipeline);
  }
  let riso = current;
  const want = T.POSTFX_ON !== 0;
  if (want && !riso) {
    cam.setPostPipeline(RISO_PIPELINE_KEY);
    const p = cam.getPostPipeline(RISO_PIPELINE_KEY);
    riso = (Array.isArray(p) ? p[0] : p) as RisoPipeline | undefined;
  } else if (!want && riso) {
    cam.removePostPipeline(RISO_PIPELINE_KEY);
    riso = undefined;
  }
  if (riso) {
    riso.scrollX = cam.scrollX;
    riso.scrollY = cam.scrollY;
    riso.boilFrame = frame;
  }
  return riso;
}
