/**
 * Soak test: plays the game in headless Chromium for many randomized runs (src/debug/soak.ts
 * drives it with synthetic key presses), with Playwright's fake clock fast-forwarding time so a
 * minute of play takes a few seconds. Reports console errors, page errors, stuck scenes and
 * playtest-log mistakes.
 *
 *   node scripts/soak.ts                      240 runs over 4 pages
 *   node scripts/soak.ts --runs 40 --pages 2 --seed 7
 *   node scripts/soak.ts --out report.json    also write the full report (with traces)
 */
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';

interface Issue {
  kind: string;
  run: number;
  detail: string;
  trace: string[];
}
interface Status {
  runs: number;
  done: boolean;
  issues: Issue[];
  tally: Record<string, number>;
  logEntries: number;
}

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
}
const outIdx = process.argv.indexOf('--out');
const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : undefined;
const totalRuns = arg('runs', 240);
const pages = arg('pages', 4);
const seed = arg('seed', 1);
/** Virtual minutes a page may take before it counts as hung. */
const maxVirtualMin = arg('minutes', 600);

const server = await createServer({ server: { port: 5199, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5199/';
console.log(`dev server at ${url}`);

// The new headless mode renders on the GPU (Metal on a Mac), about ten times faster than the old SwiftShader shell.
const browser = await chromium.launch({ channel: 'chromium', args: ['--autoplay-policy=no-user-gesture-required'] });

async function soakPage(index: number, runs: number): Promise<{ status: Status; errors: string[]; ms: number }> {
  const context = await browser.newContext({ viewport: { width: 540, height: 960 } });
  const page: Page = await context.newPage();
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // Tone creates its AudioContext on import; Chrome logs this once.
    if (text.includes('AudioContext was not allowed to start')) return;
    errors.push(`console: ${text}${m.location().url ? ` (${m.location().url})` : ""}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${e.stack ?? ''}`));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`);
  });
  await page.clock.install();
  await page.goto(url);
  await page.clock.runFor(3000);
  await page.waitForFunction('window.__soak !== undefined', undefined, { timeout: 30000 });
  await page.evaluate(`localStorage.clear()`);
  await page.evaluate(`window.__soak.begin({ seed: ${seed * 100 + index}, runs: ${runs} })`);
  const started = Date.now();
  let status = (await page.evaluate('window.__soak.status()')) as Status;
  let lastRuns = -1;
  for (let virtualMs = 0; !status.done && virtualMs < maxVirtualMin * 60000; virtualMs += 5000) {
    await page.clock.runFor(5000);
    status = (await page.evaluate('window.__soak.status()')) as Status;
    if (status.runs !== lastRuns && status.runs % 10 === 0) {
      lastRuns = status.runs;
      console.log(`page ${index}: ${status.runs}/${runs} runs, ${status.issues.length} issues, ${errors.length} errors, ${((Date.now() - started) / 1000).toFixed(0)} s`);
    }
  }
  if (!status.done) errors.push(`page ${index} did not finish within ${maxVirtualMin} virtual minutes`);
  await context.close();
  return { status, errors, ms: Date.now() - started };
}

const per = Math.ceil(totalRuns / pages);
const results = await Promise.all(Array.from({ length: pages }, (_, i) => soakPage(i, per)));
await browser.close();
await server.close();

const tally: Record<string, number> = {};
let runs = 0;
const issues: Issue[] = [];
const errors: string[] = [];
for (const r of results) {
  runs += r.status.runs;
  issues.push(...r.status.issues);
  errors.push(...r.errors);
  for (const [k, v] of Object.entries(r.status.tally)) tally[k] = (tally[k] ?? 0) + v;
}
const logged = results.reduce((n, r) => n + r.status.logEntries, 0);
const finished = Object.entries(tally)
  .filter(([k]) => /^L\d:(crushed|soft|rough|fail)$/.test(k))
  .reduce((n, [, v]) => n + v, 0);
console.log(`\n${runs} runs, ${issues.length} issues, ${errors.length} errors`);
console.log(`playtest log: ${logged} entries for ${finished} finished level runs`);
if (logged !== finished) errors.push(`playtest log has ${logged} entries but ${finished} level runs finished`);
console.log('outcomes:', Object.fromEntries(Object.entries(tally).filter(([k]) => !k.includes(':')).sort()));
console.log('by level:', Object.fromEntries(Object.entries(tally).filter(([k]) => k.includes(':')).sort()));
const seen = new Set<string>();
for (const i of issues) {
  const key = `${i.kind}: ${i.detail.replace(/\d+(\.\d+)?/g, '#')}`;
  if (seen.has(key)) continue;
  seen.add(key);
  console.log(`\nISSUE ${i.kind} (run ${i.run}): ${i.detail}\n  ${i.trace.slice(-12).join('\n  ')}`);
}
for (const e of [...new Set(errors)].slice(0, 20)) console.log(`\nERROR ${e}`);
if (outPath) writeFileSync(outPath, JSON.stringify({ runs, tally, issues, errors }, null, 2));
process.exit(issues.length + errors.length > 0 ? 1 : 0);
