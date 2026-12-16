import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { build, defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { gitShortCommit, makeBuildInfo } from './scripts/lib/build-info.ts';
import { BUILD_INFO_FILE } from './src/shared/version.ts';
import pkg from './package.json' with { type: 'json' };

const OUT = resolve(import.meta.dirname, 'dist', 'client');

/** What this build is (MAC-3): the version and commit, compiled into the app and written to build-info.json. */
const BUILD = makeBuildInfo({
  version: pkg.version,
  commit: () => gitShortCommit(import.meta.dirname),
  now: () => new Date(),
});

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
        .filter((f) => f !== 'sw.js' && f !== BUILD_INFO_FILE && !f.endsWith('.map'))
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

/** Writes `build-info.json` next to the app's files, for the server's `/api/version` (MAC-3). */
function buildInfo(): Plugin {
  return {
    name: 'dance-library-build-info',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: BUILD_INFO_FILE,
        source: `${JSON.stringify(BUILD, null, 2)}\n`,
      });
    },
  };
}

// The browser app. In development Vite proxies API and media calls to the server.
export default defineConfig({
  root: 'src/client',
  plugins: [react(), buildInfo(), serviceWorker()],
  define: {
    __APP_VERSION__: JSON.stringify(BUILD.version),
    __APP_COMMIT__: JSON.stringify(BUILD.commit),
  },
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
