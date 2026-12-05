// Make a deliberately bad "AI generation" to test the cut-out script against:
// off-palette colours, an uneven off-white background with a gradient, per-pixel noise
// and JPEG artefacts.
//
//   node scripts/make-test-art.ts <out.png> [seed]

import sharp from 'sharp';

const out = process.argv[2];
if (!out) {
  console.error('usage: node scripts/make-test-art.ts <out.png> [seed]');
  process.exit(1);
}
let seed = Number(process.argv[3] ?? 7);
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const W = 768;
const H = 1024;

// A little character: none of these colours are in the palette.
const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.3" y2="1">
      <stop offset="0" stop-color="#efe6d4"/>
      <stop offset="1" stop-color="#e3d8c2"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <g stroke="#2c3352" stroke-width="16" stroke-linejoin="round">
    <path d="M250 930 C 200 700, 210 420, 384 380 C 560 420, 570 700, 518 930 Z" fill="#d8573f"/>
    <circle cx="384" cy="300" r="150" fill="#e06a4e"/>
    <path d="M240 520 C 300 560, 470 560, 528 520 L 540 590 C 470 630, 300 630, 228 590 Z" fill="#2f9d97"/>
    <path d="M250 640 C 170 700, 150 780, 180 840" fill="none"/>
    <path d="M518 640 C 600 700, 620 780, 590 840" fill="none"/>
  </g>
  <circle cx="330" cy="290" r="34" fill="#fbf7ef" stroke="#2c3352" stroke-width="10"/>
  <circle cx="440" cy="290" r="34" fill="#fbf7ef" stroke="#2c3352" stroke-width="10"/>
  <circle cx="336" cy="300" r="14" fill="#1d2238"/>
  <circle cx="446" cy="300" r="14" fill="#1d2238"/>
  <ellipse cx="300" cy="360" rx="26" ry="14" fill="#eaa83e"/>
  <ellipse cx="468" cy="360" rx="26" ry="14" fill="#eaa83e"/>
  <rect x="330" y="700" width="110" height="90" rx="18" fill="#e9b14a" stroke="#2c3352" stroke-width="12"/>
</svg>`;

const { data, info } = await sharp(Buffer.from(svg)).raw().toBuffer({ resolveWithObject: true });
// Per-pixel noise plus blotchy low-frequency colour drift.
for (let y = 0; y < info.height; y++) {
  for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * info.channels;
    const drift = Math.sin(x * 0.013 + y * 0.007) * 6;
    for (let c = 0; c < 3; c++) {
      const n = (rand() + rand() + rand() - 1.5) * 34 + drift;
      data[i + c] = Math.max(0, Math.min(255, data[i + c]! + n));
    }
  }
}
const jpeg = await sharp(data, { raw: info }).jpeg({ quality: 45 }).toBuffer();
await sharp(jpeg).png().toFile(out);
console.log(`wrote ${out} (${W}x${H}, noisy, off-palette, JPEG-damaged)`);
