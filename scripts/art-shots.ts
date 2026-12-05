/**
 * Screenshots of every place the art shows up, for comparing the look before and after a change:
 * the home page, the four story panels, the who's-inside card, the three character cards, a climb
 * (start, carrying bread, a helper waving), the fall (a catch), the result row and a crush.
 *
 *   node scripts/art-shots.ts docs/art-after
 *
 * Captured from the dev build in headless Chromium at 540×960 with a paused fake clock, like
 * scripts/promo.ts. The climbs are played by the autopilot's bot, so they save nothing.
 */
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(process.argv[2] ?? join(root, 'docs/art-shots'));
mkdirSync(out, { recursive: true });
const FPS = 30;

const server = await createServer({ root, server: { port: 5250, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5250/';
const browser = await chromium.launch({ channel: 'chromium' });
const page: Page = await browser.newPage({ viewport: { width: 540, height: 960 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
page.on('console', (m) => {
  if (m.type() === 'error') console.log('console error', m.text());
});
await page.clock.install();
await page.goto(url);
await page.evaluate(`(() => {
  localStorage.clear();
  localStorage.setItem('who-catches-you.tutorial-done', '1');
  localStorage.setItem('who-catches-you.onboarded', '1');
  localStorage.setItem('who-catches-you.learned', 'fetch,mash,timing');
  localStorage.setItem('who-catches-you.met', 'soft,springy,sideways');
  localStorage.setItem('who-catches-you.levels', JSON.stringify({ stars: [3, 2, 1, 0, 0] }));
  localStorage.setItem('who-catches-you.audio', JSON.stringify({ music: 0, sfx: 0, muted: true }));
})()`);
await page.reload();
await page.clock.runFor(2500);
await page.waitForFunction('window.__game && window.__autopilot');
await page.clock.pauseAt(((await page.evaluate('Date.now()')) as number) + 50);

const canvas = page.locator('canvas');
const run = (ms: number) => page.clock.runFor(ms);
const frames = async (n: number) => {
  for (let i = 0; i < n; i++) await run(1000 / FPS);
};
const shot = async (name: string) => {
  await canvas.screenshot({ path: join(out, name) });
  console.log(`wrote ${name}`);
};
const js = <T>(code: string) => page.evaluate(code) as Promise<T>;

await js(`(async () => {
  const ap = await import('/src/debug/autopilot.ts');
  const { TUNING } = await import('/src/tuning.ts');
  const game = window.__game;
  const d = (window.__shots = { bot: null, mode: 'idle' });
  d.go = (key, data) => {
    for (const s of game.scene.getScenes(true)) if (s.scene.key !== 'Wipe') game.scene.stop(s.scene.key);
    game.scene.start(key, data);
  };
  d.climb = (level, plan, skill) => {
    d.bot = new ap.ClimbBot(new Set(plan), ap.SKILLS[skill], 11);
    d.mode = 'climb';
    d.go('Climb', { level });
  };
  game.events.on('prestep', () => {
    const active = game.scene.getScenes(true).map((s) => s.scene.key);
    if (d.mode === 'climb' && active.includes('Climb')) {
      const c = game.scene.getScene('Climb');
      c.inputOverride = c.state === 'climbing' ? d.bot.input(c) : null;
    }
    if (active.includes('Fall') && d.mode === 'climb') {
      const f = game.scene.getScene('Fall');
      const v = f.autopilotView();
      if (v.state !== 'falling') { f.steerOverride = null; return; }
      const below = v.targets.filter((t) => t.topY > v.py).sort((a, b) => a.topY - b.topY);
      const reach = (t) => Math.abs(t.centerX - v.px) - t.halfWidth <= TUNING.AIR_MAX_SPEED * Math.max(0, ap.timeToFall(t.topY - v.py, v.vy) - 0.12);
      const next = below.find(reach) ?? below[0];
      const dx = next ? next.centerX - v.px : 0;
      f.steerOverride = Math.abs(dx) > 8 ? Math.sign(dx) : 0;
    }
  });
})()`);

const state = () =>
  js<{ scene: string; climb?: string; helped?: number; floor?: number; fall?: string; catches?: number; carrying?: boolean }>(`(() => {
    const g = window.__game;
    const scene = g.scene.getScenes(true).find((s) => s.scene.key !== 'Wipe')?.scene.key;
    const r = { scene };
    if (scene === 'Climb') { const c = g.scene.getScene('Climb'); r.climb = c.state; r.helped = c.log.helped.length; r.floor = c.autopilotView().floor; r.carrying = c.carrying(); }
    if (scene === 'Fall') { const f = g.scene.getScene('Fall'); r.fall = f.autopilotView().state; r.catches = f.runLog.catches.length; }
    return r;
  })()`);

// ---------------------------------------------------------------- home

await frames(60);
for (let i = 0; i < 80; i++) {
  const y = await js<number>(`(() => { const h = window.__game.scene.getScene('Home'); return h.py - h.cameras.main.scrollY; })()`);
  if (y > 300 && y < 380) break;
  await frames(1);
}
await shot('01-home.png');

// ---------------------------------------------------------------- the story

await js(`window.__shots.go('Story')`);
for (let p = 1; p <= 4; p++) {
  await run(p === 1 ? 2600 : 4300);
  await shot(`02-story-${p}.png`);
}

// ---------------------------------------------------------------- cards

await js(`(async () => {
  localStorage.setItem('who-catches-you.met', '');
  window.__shots.mode = 'idle';
  window.__shots.go('Climb', { level: 2 });
})()`);
await frames(30);
await shot('03-inside-card.png');
const types = ['soft', 'springy', 'sideways'];
for (const type of types) {
  await js(`(async () => {
    const { CharacterCard } = await import('/src/look/CharacterCard.ts');
    const c = window.__game.scene.getScene('Climb');
    if (c.card && !c.card.done) c.card.destroyNow();
    c.card = undefined;
    c.cardQueue = [() => new CharacterCard(c, '${type}', () => c.cardClosed())];
  })()`);
  await frames(Math.round(FPS * 1.1));
  await shot(`04-card-${type}.png`);
}
await js(`localStorage.setItem('who-catches-you.met', 'soft,springy,sideways')`);

// ---------------------------------------------------------------- a climb

// Level 3 by the bot: helps a baker on floor 1, a blacksmith on 2, a kid, ...
await js(`window.__shots.climb(3, [0, 1, 4, 9, 14, 19], 'skilled')`);
await frames(12);
await shot('05-climb-start.png');
let carried = false;
let helpedAt = -1;
let crushed = false;
for (let t = 0; t < FPS * 120; t++) {
  await frames(1);
  const s = await state();
  if (!carried && s.carrying) {
    await frames(6);
    await shot('06-climb-bread.png');
    carried = true;
  }
  if (helpedAt < 0 && (s.helped ?? 0) >= 2) helpedAt = t;
  if (helpedAt >= 0 && t - helpedAt === Math.round(FPS * 1.5)) await shot('07-climb-helped.png');
  if (s.scene === 'Fall') break;
}

// ---------------------------------------------------------------- the fall

let lastCatches = 0;
for (let f = 0; f < FPS * 60; f++) {
  await frames(1);
  const s = await state();
  if ((s.catches ?? 0) > lastCatches) {
    lastCatches = s.catches ?? 0;
    if (lastCatches === 1) {
      await frames(2);
      await shot('08-fall-catch.png');
    }
  }
  if (s.fall === 'falling' && f === 40) await shot('09-fall-falling.png');
  if (s.fall === 'landed') {
    await frames(Math.round(FPS * 2.5));
    await shot('10-result.png');
    break;
  }
}

// ---------------------------------------------------------------- a crush

await js(`window.__shots.climb(1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 'average')`);
for (let t = 0; t < FPS * 120; t++) {
  await frames(1);
  const s = await state();
  if (s.climb === 'crushed') {
    crushed = true;
    await frames(Math.round(FPS * 2.5));
    await shot('11-crushed.png');
    break;
  }
  if (s.scene === 'Fall') break;
}
if (!crushed) console.log('(no crush this time)');

await browser.close();
await server.close();
