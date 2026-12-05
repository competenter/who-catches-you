import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Exposes `virtual:art`: for every key in public/art/manifest.json, the URL of its file
 * if that file exists, otherwise null. The game draws a sprite for keys with a URL and
 * falls back to its riso shape for the rest, so no request is ever made for missing art.
 *
 * In dev, adding, changing or deleting anything in public/art reloads the page, so a
 * fresh `npm run cutout` shows up in the running game straight away.
 */

const ID = 'virtual:art';
const RESOLVED = '\0' + ID;

interface ManifestEntry {
  file: string;
}

export function artPlugin(): Plugin {
  let artDir = '';

  const build = (): string => {
    const manifestPath = path.join(artDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, ManifestEntry>;
    const urls: Record<string, string | null> = {};
    for (const [key, entry] of Object.entries(manifest)) {
      const file = path.join(artDir, entry.file);
      // mtime query busts the browser cache when the cut-out script rewrites a file.
      urls[key] = fs.existsSync(file) ? `art/${entry.file}?v=${Math.round(fs.statSync(file).mtimeMs)}` : null;
    }
    return `export default ${JSON.stringify(urls, null, 2)};\n`;
  };

  return {
    name: 'art-manifest',
    configResolved(config) {
      artDir = path.join(config.publicDir, 'art');
    },
    resolveId(id) {
      return id === ID ? RESOLVED : undefined;
    },
    load(id) {
      return id === RESOLVED ? build() : undefined;
    },
    configureServer(server) {
      server.watcher.add(artDir);
      const onChange = (file: string) => {
        if (!path.resolve(file).startsWith(artDir + path.sep)) return;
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
