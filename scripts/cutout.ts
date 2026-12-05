// Cut a generated image out of its flat background and drop it into the game.
//
//   npm run cutout -- <input.png> <key> [--no-snap] [--tolerance 48] [--max 512] [--median 3]
//
// 1. Light median filter (removes generation noise and JPEG speckle before anything else).
// 2. Background colour = the colour most of the four corners agree on.
// 3. Flood-fill from the image border, removing pixels within --tolerance of that colour.
//    Only background connected to the border goes, so a white eye inside a white-background
//    character survives.
// 4. Trim the empty edges, shrink so the longest side is at most --max px.
// 5. Snap every pixel to the palette in src/palette.ts (on by default, --no-snap turns it off),
//    clean up stray edge pixels
//    and harden the alpha edge. This is what makes images from separate generations look
//    like one printed set.
// 6. Save as a transparent PNG at public/art/<key>.png. The running dev server reloads and
//    the game draws it in place of that key's riso shape.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PALETTE_NAMES, rgb255, type PaletteName } from '../src/palette.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ART_DIR = path.join(ROOT, 'public', 'art');

interface Options {
  input: string;
  key: string;
  snap: boolean;
  tolerance: number;
  max: number;
  median: number;
}

function usage(msg?: string): never {
  if (msg) console.error(`cutout: ${msg}\n`);
  console.error('usage: npm run cutout -- <input.png> <key> [--no-snap] [--tolerance 48] [--max 512] [--median 3]');
  console.error(`keys: ${Object.keys(readManifest()).join(', ')}`);
  process.exit(1);
}

function readManifest(): Record<string, { file: string }> {
  return JSON.parse(fs.readFileSync(path.join(ART_DIR, 'manifest.json'), 'utf8')) as Record<string, { file: string }>;
}

function parseArgs(argv: string[]): Options {
  const positional: string[] = [];
  const opts = { snap: true, tolerance: 48, max: 512, median: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const num = (): number => {
      const v = Number(argv[++i]);
      if (!Number.isFinite(v) || v < 0) usage(`${a} needs a non-negative number`);
      return v;
    };
    if (a === '--no-snap') opts.snap = false;
    else if (a === '--snap') opts.snap = true;
    else if (a === '--tolerance') opts.tolerance = num();
    else if (a === '--max') opts.max = num();
    else if (a === '--median') opts.median = num();
    else if (a === '-h' || a === '--help') usage();
    else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else positional.push(a);
  }
  if (positional.length !== 2) usage();
  return { input: positional[0]!, key: positional[1]!, ...opts };
}

type RGB = [number, number, number];

const dist = (a: RGB, b: RGB): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const hex = (c: RGB): string => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------- colour science for the snap

function srgbToLab([r, g, b]: RGB): RGB {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const PAL: { name: PaletteName; rgb: RGB; lab: RGB }[] = PALETTE_NAMES.map((name) => {
  const rgb = rgb255(name);
  return { name, rgb, lab: srgbToLab(rgb) };
});

function nearestPalette(c: RGB, cache: Map<number, number>): number {
  const k = (c[0] << 16) | (c[1] << 8) | c[2];
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  const lab = srgbToLab(c);
  let best = 0;
  let bestD = Infinity;
  PAL.forEach((p, i) => {
    const d = dist(lab, p.lab);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  cache.set(k, best);
  return best;
}

// ---------------------------------------------------------------- steps

/** Per-channel median of a square patch. */
function patchColour(data: Buffer, w: number, x0: number, y0: number, size: number): RGB {
  const ch: number[][] = [[], [], []];
  for (let y = y0; y < y0 + size; y++) {
    for (let x = x0; x < x0 + size; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) ch[c]!.push(data[i + c]!);
    }
  }
  return ch.map((v) => v.sort((a, b) => a - b)[v.length >> 1]!) as RGB;
}

function backgroundColour(data: Buffer, w: number, h: number, tol: number): { colour: RGB; agree: number } {
  const size = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  const corners: RGB[] = [
    patchColour(data, w, 0, 0, size),
    patchColour(data, w, w - size, 0, size),
    patchColour(data, w, 0, h - size, size),
    patchColour(data, w, w - size, h - size, size),
  ];
  // Pick the corner that the most other corners agree with, then average that group.
  let best: RGB[] = [];
  for (const c of corners) {
    const group = corners.filter((o) => dist(c, o) <= tol);
    if (group.length > best.length) best = group;
  }
  const colour = [0, 1, 2].map((ch) => best.reduce((s, c) => s + c[ch]!, 0) / best.length) as RGB;
  return { colour, agree: best.length };
}

/** Flood-fill background from every border pixel; returns 1 for background. */
function floodBackground(data: Buffer, w: number, h: number, bg: RGB, tol: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  const isBg = (p: number) => {
    const i = p * 4;
    if (data[i + 3]! < 16) return true; // already transparent counts as background
    return dist([data[i]!, data[i + 1]!, data[i + 2]!], bg) <= tol;
  };
  const push = (p: number) => {
    if (mask[p] || !isBg(p)) return;
    mask[p] = 1;
    stack[top++] = p;
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (top > 0) {
    const p = stack[--top]!;
    const x = p % w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < w * (h - 1)) push(p + w);
  }
  return mask;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = readManifest();
  const entry = manifest[opts.key];
  if (!entry) usage(`unknown key "${opts.key}"`);
  if (!fs.existsSync(opts.input)) usage(`no such file ${opts.input}`);

  let pipeline = sharp(opts.input).ensureAlpha();
  if (opts.median >= 2) pipeline = pipeline.median(Math.round(opts.median));
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;

  // Background removal.
  const bg = backgroundColour(data, w, h, opts.tolerance);
  if (bg.agree < 3) console.warn(`cutout: only ${bg.agree} of 4 corners agree on the background; check the result`);
  const mask = floodBackground(data, w, h, bg.colour, opts.tolerance);
  let removed = 0;
  for (let p = 0; p < w * h; p++) {
    if (mask[p]) {
      data[p * 4 + 3] = 0;
      removed++;
      continue;
    }
    // Soften the edge band just outside the tolerance (hardened again by the snap).
    const i = p * 4;
    const d = dist([data[i]!, data[i + 1]!, data[i + 2]!], bg.colour);
    if (d < opts.tolerance * 1.5) {
      const x = p % w;
      const nearBg = (x > 0 && mask[p - 1]) || (x < w - 1 && mask[p + 1]) || (p >= w && mask[p - w]) || (p < w * (h - 1) && mask[p + w]);
      if (nearBg) data[i + 3] = Math.round((data[i + 3]! * (d - opts.tolerance)) / (opts.tolerance * 0.5));
    }
  }

  // Trim.
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3]! > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) throw new Error('nothing left after removing the background; try a lower --tolerance');
  const tw = x1 - x0 + 1;
  const th = y1 - y0 + 1;

  let img = sharp(data, { raw: { width: w, height: h, channels: 4 } }).extract({ left: x0, top: y0, width: tw, height: th });
  if (opts.max > 0 && Math.max(tw, th) > opts.max) img = img.resize({ width: tw >= th ? opts.max : undefined, height: th > tw ? opts.max : undefined, kernel: 'lanczos3' });
  const out = await img.raw().toBuffer({ resolveWithObject: true });
  const px = out.data;
  const counts = new Array<number>(PAL.length).fill(0);

  // Snap to the palette: each pixel gets a palette index (-1 = transparent).
  if (opts.snap) {
    const ow = out.info.width;
    const oh = out.info.height;
    const cache = new Map<number, number>();
    let idx = new Int8Array(ow * oh);
    for (let p = 0; p < ow * oh; p++) {
      const i = p * 4;
      idx[p] = px[i + 3]! < 128 ? -1 : nearestPalette([px[i]!, px[i + 1]!, px[i + 2]!], cache);
    }
    // Despeckle: anti-aliased edges between two colours can snap to an unrelated third one
    // (ink + coral blends land near teal). A pixel that matches at most one of its eight
    // neighbours takes their most common colour. One-pixel lines still match two, so they stay.
    const next = new Int8Array(idx);
    const tally = new Int32Array(PAL.length + 1);
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        const p = y * ow + x;
        tally.fill(0);
        let same = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((dx || dy) && x + dx >= 0 && x + dx < ow && y + dy >= 0 && y + dy < oh) {
              const q = idx[p + dy * ow + dx]!;
              tally[q + 1]!++;
              if (q === idx[p]) same++;
            }
          }
        }
        if (same <= 1) {
          let best = 0;
          for (let k = 1; k < tally.length; k++) if (tally[k]! > tally[best]!) best = k;
          next[p] = best - 1;
        }
      }
    }
    idx = next;
    for (let p = 0; p < ow * oh; p++) {
      const i = p * 4;
      const k = idx[p]!;
      if (k < 0) {
        px[i] = px[i + 1] = px[i + 2] = px[i + 3] = 0;
        continue;
      }
      const [r, g, b] = PAL[k]!.rgb;
      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
      px[i + 3] = 255;
      counts[k]!++;
    }
  }

  const dest = path.join(ART_DIR, entry.file);
  await sharp(px, { raw: { width: out.info.width, height: out.info.height, channels: 4 } }).png({ compressionLevel: 9 }).toFile(dest);

  console.log(`cutout: ${path.basename(opts.input)} (${w}x${h}) -> ${path.relative(ROOT, dest)} (${out.info.width}x${out.info.height})`);
  console.log(`  background ${hex(bg.colour)} (${bg.agree}/4 corners), tolerance ${opts.tolerance}, removed ${((removed / (w * h)) * 100).toFixed(1)}%`);
  console.log(`  trimmed to ${tw}x${th} at ${x0},${y0}`);
  if (opts.snap) {
    const total = counts.reduce((a, b) => a + b, 0) || 1;
    console.log('  snapped to palette: ' + PAL.map((p, i) => `${p.name} ${((counts[i]! / total) * 100).toFixed(0)}%`).join(', '));
  } else {
    console.log('  palette snap off (--no-snap)');
  }
}

main().catch((e: unknown) => {
  console.error('cutout:', e instanceof Error ? e.message : e);
  process.exit(1);
});
