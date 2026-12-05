import { defineConfig } from 'vite';
import { artPlugin } from './scripts/vite-art-plugin.ts';
import { audioPlugin } from './scripts/vite-audio-plugin.ts';

export default defineConfig({
  // Relative asset paths so the build works from any folder (itch.io serves zips from a sub-path).
  base: './',
  plugins: [artPlugin(), audioPlugin()],
  build: {
    outDir: 'dist',
    // Phaser alone is ~1.2 MB minified; don't warn about it.
    chunkSizeWarningLimit: 2000,
  },
});
