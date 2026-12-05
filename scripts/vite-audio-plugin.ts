import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Exposes `virtual:audio`: for each music section (home, climb, fall), the URL of
 * public/audio/<section>.mp3 if that file exists, otherwise null. The game plays a file in
 * place of that section's generated music, and never requests a file that isn't there.
 *
 * In dev, adding, changing or deleting anything in public/audio reloads the page.
 */

const ID = 'virtual:audio';
const RESOLVED = '\0' + ID;
const SECTIONS = ['home', 'climb', 'fall'] as const;

export function audioPlugin(): Plugin {
  let audioDir = '';

  const build = (): string => {
    const urls: Record<string, string | null> = {};
    for (const key of SECTIONS) {
      const file = path.join(audioDir, `${key}.mp3`);
      // mtime query busts the browser cache when a file is replaced.
      urls[key] = fs.existsSync(file) ? `audio/${key}.mp3?v=${Math.round(fs.statSync(file).mtimeMs)}` : null;
    }
    return `export default ${JSON.stringify(urls, null, 2)};\n`;
  };

  return {
    name: 'audio-files',
    configResolved(config) {
      audioDir = path.join(config.publicDir, 'audio');
    },
    resolveId(id) {
      return id === ID ? RESOLVED : undefined;
    },
    load(id) {
      return id === RESOLVED ? build() : undefined;
    },
    configureServer(server) {
      server.watcher.add(audioDir);
      const onChange = (file: string) => {
        if (!path.resolve(file).startsWith(audioDir + path.sep)) return;
        const graph = server.environments.client.moduleGraph;
        const mod = graph.getModuleById(RESOLVED);
        if (mod) graph.invalidateModule(mod);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', onChange);
      server.watcher.on('change', onChange);
      server.watcher.on('unlink', onChange);
    },
  };
}
