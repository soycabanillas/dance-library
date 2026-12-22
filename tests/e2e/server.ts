// Server for Playwright: real app, temp library, fake yt-dlp / Trash / drives, real ffmpeg.
// Never touches ~/Movies, ~/Downloads, the Mac Trash or real drives.
// The screenshot tests (playwright.visual.config.ts) pass --base, a fixed folder in the temp dir, so the paths the
// pages show stay the same, and --clock, a time the server's clock stays at. The browser tests pass --run, the ID of
// the process that starts the server, which stops when that process is gone.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

process.env.DL_TEST = '1';

const { createContext } = await import('../../src/server/context.ts');
const { buildApp } = await import('../../src/server/app.ts');
const { loadConfig } = await import('../../src/server/config.ts');
const { FfmpegMediaTool } = await import('../../src/server/adapters/ffmpeg.ts');
const fakes = await import('../../src/server/adapters/fakes/index.ts');
const { systemClock } = await import('../../src/server/adapters/types.ts');

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '4799' },
    base: { type: 'string' },
    clock: { type: 'string' },
    run: { type: 'string' },
  },
});
/** Whether a process with this ID is running (EPERM: it is, as another user). */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * A fixed folder, a direct child of the temp dir, for one server at a time: a server still using it is left alone
 * (this one stops), and anything left from a run that was killed is removed.
 */
function fixedBase(name: string): string {
  if (!/^[\w-]+$/.test(name))
    throw new Error(`--base is a folder name in the temp dir, not ${name}`);
  const dir = join(tmpdir(), name);
  const pidFile = join(dir, 'server.pid');
  const owner = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0;
  if (owner > 0 && running(owner))
    throw new Error(`Another test server (process ${owner}) is using ${dir}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  writeFileSync(pidFile, String(process.pid));
  return dir;
}
const base = values.base ? fixedBase(values.base) : mkdtempSync(join(tmpdir(), 'dl-e2e-'));
const libraryRoot = join(base, 'library');
const drive = join(base, 'volumes', 'BackupDrive');
mkdirSync(drive, { recursive: true });

const config = {
  ...loadConfig({
    ...process.env,
    DL_TEST: '1',
    DL_LIBRARY_ROOT: libraryRoot,
    DL_PORT: values.port,
  }),
  inboxScanMs: 300,
  driveCheckMs: 60 * 60 * 1000,
  // Small upload chunks, so a test video spans several and a dropped connection can hit the middle (PHN-2).
  uploadChunkBytes: 64 * 1024,
};
const system = new fakes.FakeSystemInfo();
// Tailscale is "installed" and `tailscale serve` forwards to this server (PHN-1).
const tailscale = new fakes.FakeTailscale();
tailscale.servePort = Number(values.port);
system.vols = [{ name: 'BackupDrive', path: drive }];
const ctx = createContext({
  config,
  adapters: {
    downloader: new fakes.FakeDownloader(),
    media: new FfmpegMediaTool(),
    trash: new fakes.FakeTrash(join(base, 'mac-trash')),
    system,
    updater: new fakes.FakeToolUpdater(),
    clock: values.clock ? new fakes.FakeClock(values.clock) : systemClock,
    signIn: new fakes.FakeSignInReader(),
    lister: new fakes.FakeCollectionLister(),
    images: new fakes.FakeImageFetcher(),
    tailscale,
  },
});
ctx.services.settings.set('downloadSpacingSeconds', 0);
ctx.services.settings.set('instagram.spacingSeconds', 0);
const app = await buildApp(ctx);
ctx.startBackground();
await app.listen({ host: '127.0.0.1', port: Number(values.port) });
writeFileSync(join(base, 'ready'), libraryRoot);
console.log(`e2e server ready on ${values.port}, library ${libraryRoot}`);

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void app
    .close()
    .then(() => ctx.close())
    .finally(() => {
      rmSync(base, { recursive: true, force: true }); // temp library only
      process.exit(0);
    });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// A killed run (`kill -9`, a crash) can't stop its servers: this one stops when the run is gone, so it doesn't keep the
// port from the next session's run. The run gives its own ID: by now, this process's parent may be another one.
const run = Number(values.run ?? 0);
if (run > 0)
  setInterval(() => {
    if (!running(run)) stop();
  }, 500).unref();
