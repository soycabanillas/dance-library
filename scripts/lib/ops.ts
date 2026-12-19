// I/O helpers for scripts/deploy.ts and scripts/rollback.ts (docs/process.md § 8), and scripts/health-report.ts. The
// rules they apply are in scripts/lib/release.ts and scripts/lib/health.ts, which have the unit tests.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig } from '../../src/server/config.ts';
import type { ServiceLogTail } from './health.ts';
import { logErrorsSince } from './release.ts';

export const ROOT = resolve(import.meta.dirname, '..', '..');
export const SERVICE_LABEL = 'com.dancelibrary.app';

export class Stop extends Error {}

/** Runs a command with its output shown; throws Stop when it fails. */
export function run(cmd: string, args: string[], opts: { cwd?: string } = {}): void {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, stdio: 'inherit' });
  if (r.status !== 0)
    throw new Stop(`${cmd} ${args.join(' ')} failed (exit ${r.status ?? r.signal}).`);
}

/** Runs a command and returns its output; null when it fails. */
export function out(cmd: string, args: string[], opts: { cwd?: string } = {}): string | null {
  try {
    return execFileSync(cmd, args, {
      cwd: opts.cwd ?? ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 1 << 28,
    }).trim();
  } catch {
    return null;
  }
}

export const git = (...args: string[]) => out('git', args);
export const gh = (...args: string[]) => out('sh', [join(ROOT, 'scripts', 'gh.sh'), ...args]);

export function step(title: string): void {
  console.log(`\n▸ ${title}`);
}

/** The production library and port, as the login item uses them (NODE_ENV=production). */
export function production(): { libraryRoot: string; port: number; db: string; appLog: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' };
  delete env.DL_TEST;
  const config = loadConfig(env);
  return {
    libraryRoot: config.libraryRoot,
    port: config.port,
    db: join(config.libraryRoot, 'library.sqlite'),
    appLog: join(config.libraryRoot, 'logs', 'app.log'),
  };
}

/** Refuses to run anywhere but the main checkout (a worktree would install itself as the running app). */
export function assertMainCheckout(): void {
  const gitDir = git('rev-parse', '--absolute-git-dir');
  const common = git('rev-parse', '--git-common-dir');
  if (!gitDir || !common || realpathSync(gitDir) !== realpathSync(resolve(ROOT, common)))
    throw new Stop(
      'Run this in the main checkout (~/Developer/DanceVideos), not in a worktree: the login item serves the ' +
        'folder the install script runs in.',
    );
}

export function packageVersion(): string {
  return (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string })
    .version;
}

export async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function status(url: string): Promise<number> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(5000) })).status;
  } catch {
    return 0;
  }
}

export interface RunningVersion {
  version: string;
  commit: string | null;
}

/** What the running app says it is; null for releases older than 1.1.0 (no /api/version) or when it is down. */
export function runningVersion(port: number): Promise<RunningVersion | null> {
  return getJson<RunningVersion>(`http://127.0.0.1:${port}/api/version`);
}

/** The health checks of docs/process.md § 8, step 5. Returns the problems found (empty when healthy). */
export async function healthProblems(opts: {
  port: number;
  appLog: string;
  since: Date;
  expect?: { version: string; commit: string | null };
}): Promise<string[]> {
  const base = `http://127.0.0.1:${opts.port}`;
  const problems: string[] = [];
  const health = await getJson<{ ok?: boolean }>(`${base}/api/health`);
  if (health?.ok !== true) problems.push('/api/health does not answer { ok: true }.');
  if (opts.expect) {
    const v = await runningVersion(opts.port);
    if (!v) problems.push('/api/version does not answer.');
    else {
      if (v.version !== opts.expect.version)
        problems.push(`/api/version says ${v.version}, expected ${opts.expect.version}.`);
      if (opts.expect.commit && v.commit !== opts.expect.commit)
        problems.push(
          `/api/version says commit ${v.commit ?? 'unknown'}, expected ${opts.expect.commit}.`,
        );
    }
  }
  for (const path of ['/sw.js', '/manifest.webmanifest'])
    if ((await status(base + path)) !== 200) problems.push(`${path} does not load.`);
  if (existsSync(opts.appLog)) {
    const errors = logErrorsSince(readFileSync(opts.appLog, 'utf8'), opts.since);
    if (errors.length)
      problems.push(
        `The app log has ${errors.length} error(s) since the restart: ${errors.slice(0, 3).join(' | ')}`,
      );
  }
  return problems;
}

/** Copies the database with SQLite's online backup, so the running app can keep writing. Checks the copy. */
export function copyDatabase(db: string, dest: string): void {
  if (!existsSync(db)) throw new Stop(`No database at ${db}.`);
  run('sqlite3', [db, `.backup '${dest.replace(/'/g, "''")}'`]);
  const check = out('sqlite3', [dest, 'PRAGMA quick_check;']);
  if (check !== 'ok')
    throw new Stop(`The copy ${dest} failed its integrity check: ${check ?? 'no answer'}.`);
}

/** The login item's name for launchctl: gui/<uid>/com.dancelibrary.app. */
export function launchdService(): string {
  return `gui/${process.getuid?.() ?? 501}/${SERVICE_LABEL}`;
}

/** What `launchctl print` says about the login item (read only); null when launchd doesn't know it. */
export function printService(): string | null {
  return out('launchctl', ['print', launchdService()]);
}

/**
 * The last `maxBytes` of a file (the login item's error log), from the start of a line. Null when there is no file;
 * the error code when it can't be read.
 */
export function readTail(path: string, maxBytes = 32 * 1024): ServiceLogTail | string | null {
  if (!existsSync(path)) return null;
  try {
    const { size, mtime } = statSync(path);
    const length = Math.min(size, maxBytes);
    const buf = Buffer.alloc(length);
    const fd = openSync(path, 'r');
    try {
      readSync(fd, buf, 0, length, size - length);
    } finally {
      closeSync(fd);
    }
    let tail = buf.toString('utf8');
    if (length < size) {
      // Drop the cut first line; with no line break, at least the character the cut split.
      const nl = tail.indexOf('\n');
      tail = nl >= 0 ? tail.slice(nl + 1) : tail.replace(/^\uFFFD+/, '');
    }
    return { bytes: size, modifiedAt: mtime.toISOString(), tail };
  } catch (e) {
    return (e as NodeJS.ErrnoException).code ?? String(e);
  }
}

/** Stops the login item and waits until launchd no longer knows it (up to 30 s). */
export function stopService(): void {
  const service = launchdService();
  if (out('launchctl', ['print', service]) === null) return;
  out('launchctl', ['bootout', service]);
  for (let i = 0; i < 60; i++) {
    if (out('launchctl', ['print', service]) === null) return;
    spawnSync('sleep', ['0.5']);
  }
  throw new Stop(`The service is still loaded. See: launchctl print ${service}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
