/**
 * Dev only: a screenshot of the gallery scene (src/debug/gallery.ts), every drawn figure and pose.
 *
 *   node scripts/gallery-shot.ts out.png
 */
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(process.argv[2] ?? 'gallery.png');
const server = await createServer({ root, server: { port: 5260, strictPort: false }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chromium' });
const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('console error', m.text()));
await page.goto(server.resolvedUrls?.local[0] ?? 'http://localhost:5260/');
await page.waitForFunction('window.__gallery');
await page.evaluate('window.__gallery()');
await page.waitForTimeout(900);
await page.locator('canvas').screenshot({ path: out });
console.log('wrote', out);
await browser.close();
await server.close();
