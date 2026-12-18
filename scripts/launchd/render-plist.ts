// Renders the login item plist (MAC-1). Used by install-login-item.sh and tested by tests/unit/launchd.test.ts.
//   node scripts/launchd/render-plist.ts   → prints the plist for this Mac and project
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LABEL = 'com.dancelibrary.app';
const HERE = dirname(fileURLToPath(import.meta.url));

export interface PlistValues {
  node: string;
  projectDir: string;
  logDir: string;
  path: string;
}

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderPlist(v: PlistValues): string {
  const template = readFileSync(join(HERE, `${LABEL}.plist.template`), 'utf8');
  return template
    .replaceAll('{{NODE}}', xml(v.node))
    .replaceAll('{{PROJECT_DIR}}', xml(v.projectDir))
    .replaceAll('{{LOG_DIR}}', xml(v.logDir))
    .replaceAll('{{PATH}}', xml(v.path));
}

/** PATH for the service: Homebrew first (yt-dlp, ffmpeg), then the system. */
export function servicePath(nodeBinDir: string): string {
  const dirs = [
    nodeBinDir,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ];
  return [...new Set(dirs)].join(':');
}

/**
 * Where launchd writes the service's own output (stdout, stderr): the Mac's usual log folder, not the library. launchd
 * opens these files itself, and files it creates in ~/Movies get a macOS access label (com.apple.macl) that stops it
 * from opening them again after a restart: the service then fails with exit code 78 (MAC-1). The app's own log stays
 * in the library.
 */
export function serviceLogDir(home = homedir()): string {
  return join(home, 'Library', 'Logs', 'Dance Library');
}

/** A node path that survives `brew upgrade` (the Homebrew symlink), else the running one. */
export function stableNode(candidates = ['/opt/homebrew/bin/node', '/usr/local/bin/node']): string {
  return candidates.find((c) => existsSync(c)) ?? process.execPath;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Not for the paths: a bad library root or port fails here, before the install script stops the running service.
  const { loadConfig } = await import('../../src/server/config.ts');
  loadConfig({ ...process.env, NODE_ENV: 'production' });
  const node = stableNode();
  process.stdout.write(
    renderPlist({
      node,
      projectDir: resolve(HERE, '../..'),
      logDir: serviceLogDir(),
      path: servicePath(dirname(node)),
    }),
  );
}
