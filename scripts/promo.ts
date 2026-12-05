/**
 * itch.io page assets, captured from the dev build in headless Chromium at the game's native
 * 540×960, with Playwright's fake clock so every frame lands exactly 1/30 s apart:
 *
 *   promo/clip.mp4, promo/clip.gif   the climb's last moment, the tower collapsing, the slow first
 *                                    fall past the glowing windows and the first catch landing
 *   promo/cover.png                  630×500
 *   promo/shot-1-home.png ... shot-5-soft-landing.png
 *
 *   node scripts/promo.ts
 *
 * The climb is played by the dev autopilot's bot (cards and hints are off, as for a returning
 * player); the fall is steered with synthetic key presses, so it counts as hand-played and gets
 * the slow first fall and the long first catch. MP4 and GIF are encoded by
 * scripts/promo-encode.swift (AVFoundation and ImageIO, nothing to install on a Mac).
 */
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'promo');
mkdirSync(out, { recursive: true });
const frames = mkdtempSync(join(tmpdir(), 'wcy-frames-'));
const FPS = 30;
/** The clip: this long before the roof, then the collapse and the fall until the first catch, then this long after it. */
const LEAD_SECONDS = 2.4;
const AFTER_CATCH_SECONDS = 1.8;
const MAX_CLIP_SECONDS = 8;

const server = await createServer({ root, server: { port: 5240, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5240/';
const browser = await chromium.launch({ channel: 'chromium' });
const page: Page = await browser.newPage({ viewport: { width: 540, height: 960 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.clock.install();
await page.goto(url);
await page.evaluate(`(() => {
  localStorage.clear();
  localStorage.setItem('who-catches-you.tutorial-done', '1');
  localStorage.setItem('who-catches-you.onboarded', '1');
  localStorage.setItem('who-catches-you.learned', 'fetch,mash,timing');
  localStorage.setItem('who-catches-you.met', 'soft,springy,sideways');
  localStorage.setItem('who-catches-you.levels', JSON.stringify({ stars: [3, 2, 2, 1, 0] }));
  localStorage.setItem('who-catches-you.audio', JSON.stringify({ music: 0.7, sfx: 0.8, muted: false }));
})()`);
await page.reload();
await page.clock.runFor(2500);
await page.waitForFunction('window.__game && window.__autopilot');
// Stop the fake clock flowing on its own: from here only runFor moves time, so a slow screenshot
// doesn't skip game time and every frame is exactly 1/30 s after the last.
await page.clock.pauseAt(((await page.evaluate('Date.now()')) as number) + 50);

const canvas = page.locator('canvas');
const run = (ms: number) => page.clock.runFor(ms);
const shot = async (name: string) => {
  await canvas.screenshot({ path: join(out, name) });
  console.log(`wrote promo/${name}`);
};
const js = <T>(code: string) => page.evaluate(code) as Promise<T>;

// The in-page director: drives the climb with the autopilot's bot, or steers the fall with keys.
await js(`(async () => {
  const ap = await import('/src/debug/autopilot.ts');
  const { TUNING } = await import('/src/tuning.ts');
  const game = window.__game;
  const KEYS = { ArrowLeft: 37, ArrowRight: 39 };
  const held = new Set();
  const fire = (type, code) => {
    const e = new KeyboardEvent(type, { code, key: code, bubbles: true });
    Object.defineProperty(e, 'keyCode', { get: () => KEYS[code] });
    Object.defineProperty(e, 'which', { get: () => KEYS[code] });
    window.dispatchEvent(e);
  };
  const hold = (codes) => {
    for (const c of [...held]) if (!codes.includes(c)) { fire('keyup', c); held.delete(c); }
    for (const c of codes) if (!held.has(c)) { fire('keydown', c); held.add(c); }
  };
  const d = (window.__promo = { mode: 'idle', bot: null, catches: 0 });
  d.climb = (level, plan, skill) => {
    d.bot = new ap.ClimbBot(new Set(plan), ap.SKILLS[skill], 11);
    d.mode = 'climb';
    for (const s of game.scene.getScenes(true)) if (s.scene.key !== 'Wipe') game.scene.stop(s.scene.key);
    game.scene.start('Climb', { level });
  };
  game.events.on('prestep', () => {
    const active = game.scene.getScenes(true).map((s) => s.scene.key);
    if (d.mode === 'climb' && active.includes('Climb')) {
      const c = game.scene.getScene('Climb');
      if (c.state === 'climbing') c.inputOverride = d.bot.input(c);
      else c.inputOverride = null;
    }
    if (active.includes('Fall')) {
      const f = game.scene.getScene('Fall');
      const v = f.autopilotView();
      if (v.state !== 'falling') { hold([]); return; }
      const below = v.targets.filter((t) => t.topY > v.py).sort((a, b) => a.topY - b.topY);
      // The highest catcher below that can still be reached in time, like the autopilot.
      const reach = (t) => Math.abs(t.centerX - v.px) - t.halfWidth <= TUNING.AIR_MAX_SPEED * Math.max(0, ap.timeToFall(t.topY - v.py, v.vy) - 0.12);
      const next = below.find(reach) ?? below[0];
      const dx = next ? next.centerX - v.px : 0;
      hold(Math.abs(dx) > 8 ? [dx < 0 ? 'ArrowLeft' : 'ArrowRight'] : []);
    }
  });
})()`);

const state = () =>
  js<{ scene: string; climb?: string; progress?: number; helped?: number; floor?: number; fall?: string; catches?: number; landing?: string }>(`(() => {
    const g = window.__game;
    const scene = g.scene.getScenes(true).find((s) => s.scene.key !== 'Wipe')?.scene.key;
    const r = { scene };
    if (scene === 'Climb') { const c = g.scene.getScene('Climb'); r.climb = c.state; r.progress = c.progress(); r.helped = c.log.helped.length; r.floor = c.autopilotView().floor; }
    if (scene === 'Fall') { const f = g.scene.getScene('Fall'); r.fall = f.autopilotView().state; r.catches = f.runLog.catches.length; r.landing = f.runLog.landing?.result; }
    return r;
  })()`);

// ---------------------------------------------------------------- home and cover

// The loop on the home page: wait for the figure to be on its way down past the top floor.
await run(1500);
for (let i = 0; i < 40; i++) {
  const y = await js<number>(`window.__game.scene.getScene('Home').py - window.__game.scene.getScene('Home').cameras.main.scrollY`);
  if (y > 470 && y < 560) break;
  await run(1000 / FPS);
}
await shot('shot-1-home.png');
// The cover: the title, the roof flag and the falling figure, without the corner buttons.
await js(`(() => {
  const h = window.__game.scene.getScene('Home');
  h.audioCard.gfx.setVisible(false);
  h.fullscreen.gfx.setVisible(false);
  for (const b of h.comfortButtons.buttons) b.gfx.setVisible(false);
})()`);
await run(1000 / FPS); // the clock is paused: render a frame so the hidden buttons are gone
const coverSrc = `${frames}-cover.png`; // outside the frames folder, which the encoder reads whole
await canvas.screenshot({ path: coverSrc });
await sharp(coverSrc).extract({ left: 0, top: 4, width: 540, height: 429 }).resize(630, 500).png().toFile(join(out, 'cover.png'));
console.log('wrote promo/cover.png');

// ---------------------------------------------------------------- the race gauge near the end

// Level 5 helping a lot, so the crack gets close: shoot when it's 90% of the way up.
await js(`window.__promo.climb(5, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'average')`);
for (let i = 0; i < 60 * 80; i++) {
  await run(1000 / FPS);
  const s = await state();
  if (s.scene === 'Climb' && (s.progress ?? 0) >= 0.9) break;
}
await shot('shot-3-race-gauge.png');

// ---------------------------------------------------------------- the climb, the clip, the fall

// Level 3: a baker on floor 1, a baker on 3, a kid on 6, a baker on 9 and a kid on 12 (the first catch).
await js(`window.__promo.climb(3, [0, 4, 9, 14, 19], 'skilled')`);
let helpedAt = -1;
let t = 0;
let tookHelped = false;
/** The last LEAD_SECONDS of the climb, kept once the player is near the top. */
const lead: Buffer[] = [];
for (;;) {
  await run(1000 / FPS);
  t++;
  const s = await state();
  if (s.scene === 'Climb' && (s.floor ?? 0) >= 11) {
    lead.push(await canvas.screenshot());
    if (lead.length > LEAD_SECONDS * FPS) lead.shift();
  }
  if (s.scene === 'Climb' && (s.helped ?? 0) >= 2 && helpedAt < 0) helpedAt = t;
  // A second helper waving from their glowing window, the player on the way.
  if (!tookHelped && helpedAt >= 0 && t - helpedAt === Math.round(FPS * 1.4)) {
    await shot('shot-2-climb-helped.png');
    tookHelped = true;
  }
  if (s.scene === 'Fall') break;
  if (t > FPS * 120) throw new Error(`the climb did not reach the roof: ${JSON.stringify(s)}`);
}
// Rolling: the collapse, the slow first fall, the first catch.
const clip: Buffer[] = [...lead];
let catchShot = false;
let landedAt = -1;
let lastCatches = 0;
let firstCatchAt = -1;
let catchShotAt = -1;
for (let f = 0; ; f++) {
  const recording = clip.length < MAX_CLIP_SECONDS * FPS && (firstCatchAt < 0 || f - firstCatchAt < AFTER_CATCH_SECONDS * FPS);
  if (recording) clip.push(await canvas.screenshot());
  const s = await state();
  if ((s.catches ?? 0) > lastCatches) {
    lastCatches = s.catches ?? 0;
    if (firstCatchAt < 0) firstCatchAt = f;
    // Mid-fall catch: the second catch, a moment after the hit, once the camera has come down to it.
    if (lastCatches === 2 && !catchShot) catchShot = true;
  }
  if (catchShot && catchShotAt < 0) catchShotAt = f;
  if (catchShotAt >= 0 && f - catchShotAt === 8) {
    await shot('shot-4-catch.png');
  }
  if (s.fall === 'landed' && landedAt < 0) {
    landedAt = f;
    console.log(`landed ${s.landing} with ${s.catches} catches`);
  }
  // The result screen once its menu is up.
  if (landedAt >= 0 && f - landedAt >= FPS * 2.2 && !recording) break;
  if (f > FPS * 60) throw new Error('the fall did not land');
  await run(1000 / FPS);
}
clip.forEach((png, i) => writeFileSync(join(frames, `f${String(i).padStart(4, '0')}.png`), png));
console.log(`clip: ${clip.length} frames (${(clip.length / FPS).toFixed(1)} s)`);
await shot('shot-5-soft-landing.png');

await browser.close();
await server.close();

const encoder = join(root, 'scripts/promo-encode.swift');
execFileSync('swift', [encoder, frames, String(FPS), join(out, 'clip.mp4'), join(out, 'clip.gif'), '2'], { stdio: 'inherit' });
// The native GIF is big (the paper grain changes every frame), so a half-size one too.
const small = join(frames, 'small');
mkdirSync(small);
for (const f of readdirSync(frames).filter((n) => /^f\d+\.png$/.test(n))) {
  await sharp(join(frames, f)).resize(270, 480, { kernel: 'nearest' }).png().toFile(join(small, f));
}
execFileSync('swift', [encoder, small, String(FPS), join(frames, 'small.mp4'), join(out, 'clip-small.gif'), '2'], { stdio: 'inherit' });
if (process.argv.includes('--keep-frames')) console.log(`frames kept in ${frames}`);
else rmSync(frames, { recursive: true, force: true });
