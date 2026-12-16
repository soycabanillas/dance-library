import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { build, defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const OUT = resolve(import.meta.dirname, 'dist', 'client');

function filesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split('\\').join('/'));
}

/**
 * After the app is built, builds the service worker (`/sw.js`, OFF-1, ADR 0012) with the list of the app's files
 * to store and a hash of them, so every new build installs as a new version.
 */
function serviceWorker(): Plugin {
  return {
    name: 'dance-library-service-worker',
    apply: 'build',
    async closeBundle() {
      const files = filesIn(OUT)
        .filter((f) => f !== 'sw.js' && !f.endsWith('.map'))
        .sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(OUT, f)));
      await build({
        configFile: false,
        root: import.meta.dirname,
        logLevel: 'warn',
        define: {
          __SHELL__: JSON.stringify(files.map((f) => `/${f}`)),
          __VERSION__: JSON.stringify(hash.digest('hex').slice(0, 12)),
        },
        build: {
          outDir: OUT,
          emptyOutDir: false,
          copyPublicDir: false,
          minify: true,
          lib: {
            entry: resolve(import.meta.dirname, 'src', 'client', 'sw', 'sw.ts'),
            formats: ['iife'],
            name: 'danceLibraryServiceWorker',
            fileName: () => 'sw.js',
          },
        },
      });
    },
  };
}

// The browser app. In development Vite proxies API and media calls to the server.
export default defineConfig({
  root: 'src/client',
  plugins: [react(), serviceWorker()],
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:4748',
      '/media': 'http://127.0.0.1:4748',
    },
  },
});
