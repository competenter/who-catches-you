/**
 * Autoplay check: serves dist/ and loads it in Chromium with its REAL autoplay policy (no
 * "allow autoplay" flag), then checks that music plays after the first click without touching the
 * sound toggle: a fresh load on the home page, a fresh load in an itch.io-style iframe (click-to-
 * start card), a fresh load with mute saved as on, and a scene change after unlocking.
 *
 *   npm run build && node scripts/audio-check.ts
 */
import { chromium, type Frame, type Page } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(fileURLToPath(new URL('..', import.meta.url)), 'dist');
if (!existsSync(join(dist, 'index.html'))) throw new Error('dist/ is missing: run npm run build first');

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
  if (path === '/embed.html') {
    res.writeHead(200, { 'content-type': 'text/html' }).end(
      `<!doctype html><link rel="icon" href="data:,"><body style="margin:0"><input id="outside" autofocus><br>` +
        `<iframe id="game" src="/index.html" width="540" height="900" allow="autoplay; fullscreen" style="border:0"></iframe></body>`,
    );
    return;
  }
  let file = join(dist, path === '/' ? 'index.html' : path);
  try {
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise<void>((r) => server.listen(5231, r));

const browser = await chromium.launch({ channel: 'chromium', args: ['--autoplay-policy=document-user-activation-required'] });
let failures = 0;
const ok = (cond: boolean, what: string) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`);
  if (!cond) failures++;
};

// A string so this Node script needs no DOM types.
const probe = (f: Frame | Page, expr: string) => f.evaluate(`(() => { const p = window.__audioProbe; return p ? ${expr} : null; })()`) as Promise<unknown>;
async function until(f: Frame | Page, expr: string, ms = 8000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe(f, expr)) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}
const LOUD = 'p.level() > -70';

async function scenario(name: string, opts: { muted?: boolean; iframe?: boolean }): Promise<void> {
  console.log(`\n${name}`);
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 } });
  if (opts.muted) await ctx.addInitScript(`localStorage.setItem('who-catches-you.audio', JSON.stringify({ music: 0.7, sfx: 0.8, muted: true }))`);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(opts.iframe ? 'http://localhost:5231/embed.html' : 'http://localhost:5231/index.html');
  const game = opts.iframe ? page.frameLocator('#game').locator('canvas') : page.locator('canvas');
  await game.waitFor({ timeout: 15000 });
  const f: Frame | Page = opts.iframe ? page.frames().find((x) => x !== page.mainFrame())! : page;
  await page.waitForTimeout(1500);
  ok((await probe(f, 'p.state()')) === 'suspended', 'context is suspended before any gesture (autoplay policy is real)');
  ok((await probe(f, 'p.want()')) === 'home', 'home music is queued');
  ok((await probe(f, 'p.ready()')) === false, 'nothing plays yet');

  // First click anywhere on the game (the click-to-start card, in the iframe case).
  const box = await page.locator(opts.iframe ? '#game' : 'canvas').boundingBox();
  await page.mouse.click(box!.x + 270, box!.y + 480);
  ok(await until(f, "p.state() === 'running' && p.ready()"), 'context runs after the first click');
  ok((await probe(f, 'p.playing()')) === 'home', 'home music track is playing');
  ok((await probe(f, 'p.muted()')) === !!opts.muted, `mute setting respected (muted = ${!!opts.muted})`);
  if (!opts.muted) {
    await page.waitForTimeout(1500);
    ok(await until(f, LOUD, 4000), `output level is audible (${Math.round(Number(await probe(f, 'p.level()')))} dB)`);
    // Change scene: the right music must follow without any sound-toggle.
    // Tutorial button (story, then Skip: Tab) leads to the tutorial's climb, which wants climb music.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(3500);
    const want = await probe(f, 'p.want()');
    ok((await probe(f, 'p.playing()')) === want && want !== null, `after a scene change the wanted section (${String(want)}) is playing`);
    ok(await until(f, LOUD, 4000), 'still audible after the scene change');
  }
  ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors[0] : ''}`);
  await ctx.close();
}

await scenario('Fresh load, home page', {});
await scenario('Fresh load in an itch.io-style iframe (click-to-start card)', { iframe: true });
await scenario('Fresh load with mute saved as on', { muted: true });
await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall audio checks passed');
process.exit(failures ? 1 : 0);
