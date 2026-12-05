/**
 * Plays every level once, end to end, with real key presses (Playwright's trusted keyboard, no
 * synthetic events and no inputOverride), and saves each result screen:
 *
 *   node scripts/playthrough.ts [outDir]      default docs/final
 *
 * Each level is picked on the home page (←, Enter), the who's-inside card and the opening pan are
 * put away with a key, the climb is walked with the arrow keys and E (the dev autopilot's bot only
 * decides which keys to hold; a "skilled" player helping the first stranger on the lowest floors),
 * and the fall is steered with ← and →, so every run counts as hand-played (cards, stars, the
 * playtest log). Runs on the dev build with a paused fake clock, one frame at a time.
 */
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(process.argv[2] ?? join(root, 'docs/final'));
mkdirSync(out, { recursive: true });
const FRAME = 1000 / 60;

const server = await createServer({ root, server: { port: 5290, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5290/';
const browser = await chromium.launch({ channel: 'chromium' });
const page: Page = await browser.newPage({ viewport: { width: 540, height: 960 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('AudioContext')) errors.push(m.text());
});
await page.clock.install();
await page.goto(url);
await page.evaluate(`(() => {
  localStorage.clear();
  localStorage.setItem('who-catches-you.tutorial-done', '1');
  localStorage.setItem('who-catches-you.learned', 'fetch,mash,timing');
  localStorage.setItem('who-catches-you.met', 'soft,springy,sideways');
  localStorage.setItem('who-catches-you.levels', JSON.stringify({ stars: [0, 0, 0, 0, 0] }));
  localStorage.setItem('who-catches-you.audio', JSON.stringify({ music: 0, sfx: 0, muted: true }));
})()`);
await page.reload();
await page.clock.runFor(2500);
await page.waitForFunction('window.__game && window.__autopilot');
await page.clock.pauseAt(((await page.evaluate('Date.now()')) as number) + 50);

await page.evaluate(`(async () => {
  const ap = await import('/src/debug/autopilot.ts');
  const { TUNING } = await import('/src/tuning.ts');
  const { recordStars } = await import('/src/progress.ts');
  // Every level open (as after landing each one), but no stars yet.
  for (let l = 1; l <= 4; l++) recordStars(l, 1);
  const g = window.__game;
  const P = (window.__play = { bot: null });
  P.active = () => g.scene.getScenes(true).map((s) => s.scene.key).filter((k) => k !== 'Wipe');
  P.newBot = (level) => {
    const lv = window.__autopilot.levels[level - 1];
    const plan = new Set();
    const floors = new Set();
    lv.strangers.forEach((s, i) => { if (!floors.has(s.floor) && s.floor <= (level === 1 ? 2 : 4)) { floors.add(s.floor); plan.add(i); } });
    P.bot = new ap.ClimbBot(plan, ap.SKILLS.skilled, 7);
    return [...plan];
  };
  // The keys a player would hold this frame.
  P.keys = () => {
    const act = P.active();
    if (act.includes('Climb')) {
      const c = g.scene.getScene('Climb');
      if (c.state !== 'climbing' || c.cardUp() || c.introMs !== null || c.pause) return { scene: 'Climb', state: c.state, card: c.cardUp(), intro: c.introMs !== null, keys: [] };
      const i = P.bot.input(c);
      const k = [];
      if (i.dir < 0) k.push('ArrowLeft');
      if (i.dir > 0) k.push('ArrowRight');
      if (i.up) k.push('ArrowUp');
      if (i.down) k.push('ArrowDown');
      if (i.help) k.push('e');
      return { scene: 'Climb', state: c.state, keys: k };
    }
    if (act.includes('Fall')) {
      const f = g.scene.getScene('Fall');
      const v = f.autopilotView();
      if (v.state !== 'falling') return { scene: 'Fall', state: v.state, keys: [] };
      const below = v.targets.filter((c) => c.topY > v.py).sort((a, b) => a.topY - b.topY);
      const reach = (c) => Math.abs(c.centerX - v.px) - c.halfWidth <= TUNING.AIR_MAX_SPEED * Math.max(0, ap.timeToFall(c.topY - v.py, v.vy) - 0.12);
      const next = below.find(reach) ?? below[0];
      const dx = next ? next.centerX - v.px : 0;
      return { scene: 'Fall', state: v.state, keys: Math.abs(dx) > 8 ? [dx < 0 ? 'ArrowLeft' : 'ArrowRight'] : [] };
    }
    return { scene: act.join(','), state: '', keys: [] };
  };
  P.result = () => {
    const f = g.scene.getScene('Fall');
    const c = g.scene.getScene('Climb');
    const runs = JSON.parse(localStorage.getItem('who-catches-you.playtest-log') ?? '[]');
    return { landing: f.runLog?.landing ?? null, catches: f.runLog?.catches.length ?? 0, helped: c.log.helped.length, timeUsed: +c.log.timeUsed.toFixed(1), limit: +c.log.limit.toFixed(1), crushed: c.state === 'crushed', stars: JSON.parse(localStorage.getItem('who-catches-you.levels') ?? '{}').stars, logged: runs.length };
  };
})()`);

const held = new Set<string>();
async function holdKeys(keys: string[]): Promise<void> {
  const want = new Set(keys);
  for (const k of [...held]) if (!want.has(k)) {
    await page.keyboard.up(k);
    held.delete(k);
  }
  for (const k of want) if (!held.has(k)) {
    await page.keyboard.down(k);
    held.add(k);
  }
}
const frames = async (n: number) => page.clock.runFor(FRAME * n);
const press = async (key: string) => {
  await page.keyboard.press(key);
  await frames(4);
};
const active = () => page.evaluate('window.__play.active().join(",")') as Promise<string>;

const summary: string[] = [];
for (let level = 1; level <= 5; level++) {
  // On the home page the level select starts on the furthest open level (5): walk left to this one.
  for (let i = 0; i < 120 && (await active()) !== 'Home'; i++) await frames(5);
  await frames(40);
  for (let i = 0; i < 5 - level; i++) await press('ArrowLeft');
  const plan = await page.evaluate(`window.__play.newBot(${level})`);
  await press('Enter');
  for (let i = 0; i < 120 && (await active()) !== 'Climb'; i++) await frames(5);
  await frames(50);
  let state = '';
  for (let f = 0; f < 60 * 120; f++) {
    const k = (await page.evaluate('window.__play.keys()')) as { scene: string; state: string; card?: boolean; intro?: boolean; keys: string[] };
    state = `${k.scene}:${k.state}`;
    if ((k.scene === 'Fall' && k.state === 'landed') || (k.scene === 'Climb' && k.state === 'crushed')) break;
    if (k.card || k.intro) {
      // A card (who's inside) or the opening pan: let go, then one key puts it away.
      await holdKeys([]);
      await frames(40);
      await press('Enter');
      continue;
    }
    await holdKeys(k.keys);
    await frames(1);
  }
  await holdKeys([]);
  await frames(60 * 3); // the result shape, stars and helper row pop in
  const res = await page.evaluate('window.__play.result()');
  const file = `level-${level}.png`;
  await page.locator('canvas').screenshot({ path: join(out, file) });
  const line = `level ${level}: plan [${String(plan)}], ended ${state}, ${JSON.stringify(res)} -> ${file}`;
  summary.push(line);
  console.log(line);
  await press('Escape'); // Home
}
writeFileSync(join(out, 'playthrough.txt'), summary.join('\n') + '\n' + (errors.length ? `errors:\n${errors.join('\n')}\n` : 'no console or page errors\n'));
console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no console or page errors');
await browser.close();
await server.close();
process.exit(errors.length ? 1 : 0);
