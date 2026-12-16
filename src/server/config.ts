import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

export type AppEnv = 'production' | 'development' | 'test';

export interface AppConfig {
  env: AppEnv;
  libraryRoot: string;
  host: string;
  port: number;
  /** Built client (Vite output). Served at / when present. */
  clientDir: string;
  /** Inbox scan interval. */
  inboxScanMs: number;
  /** Backup drive check interval. */
  driveCheckMs: number;
  /** Trash purge check interval. */
  purgeCheckMs: number;
  /** Run the weekly tool updater (production only by default). */
  autoUpdateTools: boolean;
  /** Chunk size the Mac asks phones to upload in (PHN-2). Tests make it small. */
  uploadChunkBytes: number;
}

export const DEFAULT_PORT = 4747;
/** 8 MiB: small enough to resend cheaply after a drop, big enough to keep the request count low. */
export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
export const APP_SUPPORT_DIR = join(homedir(), 'Library', 'Application Support', 'Dance Library');
export const PROJECT_ROOT = resolve(import.meta.dirname, '..', '..');

interface FileConfig {
  libraryRoot?: string;
  port?: number;
}

function readFileConfig(path: string): FileConfig {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as FileConfig;
  } catch {
    return {};
  }
}

function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
}

/**
 * Library root resolution: DL_LIBRARY_ROOT > config file > per-environment default.
 * - production: ~/Movies/Dance Library
 * - development: <repo>/dev-library (gitignored)
 * - test: must be given explicitly and must be inside the OS temp dir.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const appEnv: AppEnv =
    env.DL_TEST === '1' || env.NODE_ENV === 'test'
      ? 'test'
      : env.NODE_ENV === 'production'
        ? 'production'
        : 'development';
  const fileConfig =
    appEnv === 'production' ? readFileConfig(join(APP_SUPPORT_DIR, 'config.json')) : {};
  const fallbackRoot =
    appEnv === 'production'
      ? join(homedir(), 'Movies', 'Dance Library')
      : appEnv === 'development'
        ? join(PROJECT_ROOT, 'dev-library')
        : undefined;
  const rawRoot = env.DL_LIBRARY_ROOT ?? fileConfig.libraryRoot ?? fallbackRoot;
  if (!rawRoot) throw new Error('DL_LIBRARY_ROOT must be set in tests');
  const libraryRoot = resolve(expandHome(rawRoot));
  assertSafeLibraryRoot(libraryRoot, env);
  const port = Number(
    env.DL_PORT ?? fileConfig.port ?? (appEnv === 'development' ? 4748 : DEFAULT_PORT),
  );
  if (!Number.isInteger(port) || port <= 0 || port > 65535)
    throw new Error(`Invalid port: ${port}`);
  return {
    env: appEnv,
    libraryRoot,
    host: '127.0.0.1',
    port,
    clientDir: join(PROJECT_ROOT, 'dist', 'client'),
    inboxScanMs: Number(env.DL_INBOX_SCAN_MS ?? 5000),
    driveCheckMs: Number(env.DL_DRIVE_CHECK_MS ?? 30_000),
    purgeCheckMs: 60 * 60 * 1000,
    autoUpdateTools: appEnv === 'production' && env.DL_AUTO_UPDATE_TOOLS !== '0',
    uploadChunkBytes: UPLOAD_CHUNK_BYTES,
  };
}

function realTmp(): string {
  try {
    return realpathSync(tmpdir());
  } catch {
    return tmpdir();
  }
}

/** True when `p` is inside the OS temp dir (handles the /var → /private/var symlink on macOS). */
export function isInsideTempDir(p: string): boolean {
  const roots = [tmpdir(), realTmp(), '/private/tmp', '/tmp'].map((r) =>
    r.endsWith(sep) ? r : r + sep,
  );
  let real = p;
  try {
    real = realpathSync(p);
  } catch {
    // path may not exist yet
  }
  return roots.some((r) => p.startsWith(r) || real.startsWith(r));
}

/**
 * Safety guard: under tests (DL_TEST=1) any library root, inbox or backup folder must live in the OS temp dir.
 * This makes it impossible for a test to touch ~/Movies, ~/Downloads or an external drive.
 */
export function assertSafeLibraryRoot(p: string, env: NodeJS.ProcessEnv = process.env): void {
  if (env.DL_TEST !== '1') return;
  if (!isAbsolute(p) || !isInsideTempDir(p)) {
    throw new Error(
      `Refusing to use "${p}" while DL_TEST=1: test folders must be inside the OS temp dir`,
    );
  }
}
