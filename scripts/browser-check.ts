/**
 * Production check: zips dist/ (as it would be uploaded to itch.io), unzips it into a temp
 * folder and serves it from a sub-path (/html/12345/, like itch.io's CDN), then plays the start
 * of the game in headless Chromium, Firefox and WebKit: the click-to-start card, the home page,
 * the story, the tutorial's climb, the pause card, and a level from the dev-free build. Reports
 * console and page errors, failed requests (anything outside the sub-path means an absolute
 * path slipped in), the renderer, and the build size.
 *
 *   npm run build && node scripts/browser-check.ts [--shots dir]
 */
import { chromium, firefox, webkit, type BrowserType, type Page } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html'))) throw new Error('dist/ is missing: run npm run build first');
const shotsIdx = process.argv.indexOf('--shots');
const shots = shotsIdx >= 0 ? process.argv[shotsIdx + 1] : undefined;
if (shots) mkdirSync(shots, { recursive: true });

// ---------------------------------------------------------------- size, zip, unzip

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
const files = walk(dist);
const total = files.reduce((n, f) => n + statSync(f).size, 0);
const tmp = mkdtempSync(join(tmpdir(), 'wcy-'));
const zip = join(tmp, 'who-catches-you.zip');
execFileSync('zip', ['-qr', zip, '.'], { cwd: dist });
const site = join(tmp, 'site');
execFileSync('unzip', ['-q', zip, '-d', site]);
console.log(`dist: ${files.length} files, ${(total / 1024).toFixed(0)} KB; zip ${(statSync(zip).size / 1024).toFixed(0)} KB`);
for (const f of files.sort((a, b) => statSync(b).size - statSync(a).size).slice(0, 5)) {
  console.log(`  ${(statSync(f).size / 1024).toFixed(0).padStart(6)} KB  ${f.slice(dist.length + 1)}`);
}

// ---------------------------------------------------------------- serve from a sub-path

const BASE = '/html/12345/';
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
};
const outside: string[] = [];
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
  if (path === '/embed.html') {
    // Like an itch.io game page: the game in an iframe, the page around it has the focus.
    res.writeHead(200, { 'content-type': 'text/html' }).end(
      `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;background:#ddd"><input id="outside" autofocus><br>` +
        `<iframe id="game" src="${BASE}index.html" width="540" height="900" allow="autoplay; fullscreen" allowfullscreen style="border:0"></iframe></body>`,
    );
    return;
  }
  if (!path.startsWith(BASE)) {
    outside.push(path);
    res.writeHead(404).end();
    return;
  }
  let file = join(site, path.slice(BASE.length));
  if (file.endsWith('/')) file = join(file, 'index.html');
  try {
    const body = readFileSync(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise<void>((r) => server.listen(5230, r));
const url = `http://localhost:5230${BASE}index.html`;

// ---------------------------------------------------------------- play

interface Result {
  browser: string;
  renderer: string;
  errors: string[];
  steps: string[];
}

async function shot(page: Page, name: string): Promise<void> {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
}

async function check(type: BrowserType, name: string): Promise<Result> {
  const browser = await type.launch(name === 'chromium' ? { channel: 'chromium' } : {});
  const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
  const errors: string[] = [];
  const steps: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('AudioContext was not allowed to start')) errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()}`));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`);
  });
  const step = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      steps.push(`ok   ${what}`);
    } catch (e) {
      steps.push(`FAIL ${what}: ${String(e).split('\n')[0]}`);
    }
  };
  let renderer = '?';
  await step('load', async () => {
    await page.goto(url);
    await page.waitForSelector('canvas', { timeout: 15000 });
    await page.waitForTimeout(1500);
    // A string, so this Node script needs no DOM types.
    renderer = (await page.evaluate(`(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'no WebGL: Phaser falls back to Canvas, the riso pass is skipped';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return 'WebGL: ' + (ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown renderer');
    })()`)) as string;
    const phaserType = (await page.evaluate(`document.querySelector('canvas') ? 'canvas ok' : 'no canvas'`)) as string;
    renderer += ` (${phaserType})`;
  });
  await shot(page, `${name}-1-home`);
  await step('click to focus (click-to-start card if shown)', async () => {
    await page.mouse.click(270, 300);
    await page.waitForTimeout(400);
  });
  await step('fullscreen button', async () => {
    await page.mouse.click(36, 36);
    await page.waitForTimeout(500);
    const full = (await page.evaluate('!!document.fullscreenElement')) as boolean;
    steps.push(`info fullscreen after the click: ${full}`);
    if (full) {
      await page.mouse.click(36, 36);
      await page.waitForTimeout(500);
    }
  });
  await step('Tutorial button: story starts', async () => {
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1200);
  });
  await shot(page, `${name}-2-story`);
  await step('Tab skips the story: tutorial climb', async () => {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(2500);
  });
  await step('walk and climb', async () => {
    await page.keyboard.press('ArrowRight'); // skips the opening pan
    await page.waitForTimeout(600);
    await page.keyboard.press('Enter'); // a character card, if one is up
    await page.waitForTimeout(400);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(1200);
    await page.keyboard.up('ArrowRight');
  });
  await shot(page, `${name}-3-climb`);
  await step('Escape pauses', async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
  });
  await shot(page, `${name}-4-pause`);
  await step('Escape resumes, then Tab skips the tutorial to level 1', async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(2500);
    await page.keyboard.press('Enter'); // who's inside
    await page.waitForTimeout(800);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(1500);
    await page.keyboard.up('ArrowRight');
  });
  await shot(page, `${name}-5-level1`);
  await step('pause card Home button returns to the home page', async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    // A gap between presses: keys pressed inside one frame are not all seen (nobody types that fast).
    for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(1500);
  });
  await shot(page, `${name}-6-home-again`);
  await step('blur pauses a climb', async () => {
    await page.keyboard.press('Enter'); // level 1 (the tutorial is done now)
    await page.waitForTimeout(2000);
    await page.evaluate(`window.dispatchEvent(new Event('blur'))`);
    await page.waitForTimeout(600);
  });
  await shot(page, `${name}-7-blur-pause`);
  await browser.close();
  return { browser: name, renderer, errors, steps };
}

/**
 * itch.io: the game in an iframe that doesn't have focus. The click-to-start card should be up;
 * a click in the iframe gives it focus, puts the card away and starts the audio context.
 */
async function checkIframe(type: BrowserType, name: string): Promise<Result> {
  const browser = await type.launch(name === 'chromium' ? { channel: 'chromium' } : {});
  const page = await browser.newPage({ viewport: { width: 600, height: 960 } });
  const errors: string[] = [];
  const steps: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  // Keep every AudioContext made in any frame, to read its state later.
  await page.addInitScript(`(() => {
    const Orig = window.AudioContext;
    if (!Orig) return;
    window.__ctxs = [];
    window.AudioContext = class extends Orig { constructor(...a) { super(...a); window.__ctxs.push(this); } };
  })()`);
  await page.goto('http://localhost:5230/embed.html');
  await page.waitForTimeout(2500);
  const frame = page.frames().find((f) => f.url().includes(BASE));
  if (!frame) throw new Error('iframe did not load');
  // Headless Chromium can report focus in a frame that never got it; clicking the page outside
  // the iframe settles it, as on itch.io where the player arrives on the page, not the game.
  await page.click('#outside');
  await page.waitForTimeout(400);
  const focused = (await frame.evaluate('document.hasFocus()')) as boolean;
  steps.push(`${focused ? 'FAIL' : 'ok  '} iframe starts without focus (hasFocus ${focused})`);
  await shot(page, `${name}-iframe-1-gate`);
  const before = (await frame.evaluate(`(window.__ctxs || []).map((c) => c.state).join(',')`)) as string;
  await page.mouse.click(300, 450);
  await page.waitForTimeout(800);
  const after = (await frame.evaluate(`(window.__ctxs || []).map((c) => c.state).join(',')`)) as string;
  const focusedAfter = (await frame.evaluate('document.hasFocus()')) as boolean;
  steps.push(`${focusedAfter ? 'ok  ' : 'FAIL'} a click focuses the game`);
  steps.push(`${after.includes('running') ? 'ok  ' : 'FAIL'} audio context starts on the click (before: ${before || 'none'}, after: ${after || 'none'})`);
  await shot(page, `${name}-iframe-2-after-click`);
  // Keys now reach the game: Enter on the home page starts the story (first visit).
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  await shot(page, `${name}-iframe-3-after-enter`);
  // Clicking the page outside the iframe takes the focus away again: the card comes back.
  await page.click('#outside');
  await page.waitForTimeout(600);
  await shot(page, `${name}-iframe-4-clicked-away`);
  await browser.close();
  return { browser: `${name} (iframe)`, renderer: '', errors, steps };
}

const results: Result[] = [];
for (const [type, name] of [
  [chromium, 'chromium'],
  [firefox, 'firefox'],
  [webkit, 'webkit'],
] as const) {
  try {
    results.push(await check(type, name));
    results.push(await checkIframe(type, name));
  } catch (e) {
    // The browser itself didn't start (seen with Playwright's Firefox on a macOS beta).
    results.push({ browser: name, renderer: '-', errors: [], steps: [`FAIL launch: ${String(e).split('\n')[0]}`] });
  }
}
server.close();

let bad = outside.length;
for (const r of results) {
  console.log(`\n${r.browser}: ${r.renderer}`);
  for (const s of r.steps) console.log(`  ${s}`);
  for (const e of [...new Set(r.errors)]) console.log(`  ERROR ${e}`);
  bad += r.errors.length + r.steps.filter((s) => s.startsWith('FAIL')).length;
}
if (outside.length) console.log(`\nRequests outside ${BASE} (absolute paths): ${[...new Set(outside)].join(', ')}`);
console.log(bad ? `\n${bad} problems` : '\nall clean');
process.exit(bad ? 1 : 0);
