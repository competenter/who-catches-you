/**
 * Prints the dev autopilot's tables as markdown: the level table (__autopilot.levelTable()), the
 * help table (__autopilot.helpTable()) and the test-fall table (__autopilot.table()), from the dev
 * build in headless Chromium. About a minute.
 *
 *   node scripts/tables.ts            all three
 *   node scripts/tables.ts level      just one: level, help or fall
 */
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const want = process.argv[2];
const server = await createServer({ root, server: { port: 5280, strictPort: false }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5280/';
const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
page.on('pageerror', (e) => console.error('pageerror', e.message));
await page.goto(url);
await page.evaluate(`localStorage.clear(); localStorage.setItem('who-catches-you.audio', JSON.stringify({ music: 0, sfx: 0, muted: true }))`);
await page.reload();
await page.waitForFunction('window.__autopilot');

function markdown(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '(no rows)';
  const cols = Object.keys(rows[0]!);
  return [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${cols.map((c) => String(r[c])).join(' | ')} |`)].join('\n');
}

for (const [name, call] of [
  ['level', 'levelTable()'],
  ['help', 'helpTable()'],
  ['fall', 'table()'],
] as const) {
  if (want && want !== name) continue;
  const t0 = Date.now();
  const rows = (await page.evaluate(`window.__autopilot.${call}`)) as Record<string, unknown>[];
  console.log(`\n### ${name} table (${((Date.now() - t0) / 1000).toFixed(0)} s)\n\n${markdown(rows)}`);
}
await browser.close();
await server.close();
