import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { BackupStatus, Settings, Volume } from '../../src/shared/types.ts';
import { importIntoInbox, unique } from './helpers.ts';

// One port per app: a stopped one may keep its port for a while, until the browser lets its connections go.
let nextPort = 4798;
const apps: ChildProcess[] = [];
const drives: string[] = [];

/** A folder in the temp dir that a test uses as a drive, deleted when that test ends. */
function tempDrive(): string {
  const drive = mkdtempSync(join(tmpdir(), 'dl-e2e-drive-'));
  drives.push(drive);
  return drive;
}

// The app backs up by itself to the drive it was restored from, seconds later: often just as the test ends. So its
// process has to be gone before the drive is deleted. Not in a `finally` of the test, where an error would hide the
// test's own.
test.afterEach(async ({ context }) => {
  await context.close(); // the app waits for the browser's open connections before it stops
  await Promise.all(
    apps.splice(0).map(async (app) => {
      if (app.exitCode !== null || app.signalCode !== null) return;
      const gone = once(app, 'exit');
      app.kill('SIGTERM');
      // Still waiting for a connection: stopped by force, which leaves its temp library behind.
      const force = setTimeout(() => app.kill('SIGKILL'), 5000);
      await gone;
      clearTimeout(force);
    }),
  );
  for (const drive of drives.splice(0)) rmSync(drive, { recursive: true, force: true });
});

/** A second app on an empty temp library, to restore into ("the new Mac"). */
async function startEmptyApp(): Promise<string> {
  const port = nextPort;
  nextPort += 2; // 4799 is the Chrome project's server
  apps.push(
    spawn(
      process.execPath,
      ['tests/e2e/server.ts', '--port', String(port), '--run', String(process.pid)],
      { stdio: 'ignore' },
    ),
  );
  const url = `http://127.0.0.1:${port}`;
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`${url}/api/health`)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 30_000 },
    )
    .toBe(200);
  return url;
}

test('BAK-1.1, BAK-1.4, BAK-4.1, BAK-4.3, BAK-5.1, BAK-5.2: choose a drive, back up now, and restore it into an empty library', async ({
  page,
  request,
}) => {
  const name = unique('bak');
  await importIntoInbox(request, name);
  await page.goto('/#/settings');
  await expect(page.getByTestId('backup-warning')).toBeVisible();
  await expect(page.getByTestId('backup-pill')).toBeVisible();
  await expect(page.getByTestId('last-backup')).toHaveText('No backup yet');

  const [drive] = (await (await request.get('/api/backup/volumes')).json()) as Volume[];
  await page.getByTestId('choose-drive').click();
  await expect(page.getByTestId('backup-path')).toHaveText(drive!.path);
  await expect(page.getByTestId('backup-panel')).toContainText('Drive connected');
  await page.getByTestId('backup-now').click();
  await expect(page.getByTestId('toast')).toContainText(/Copied \d+/);
  // When it ran, in this browser's time.
  const { lastSuccessAt } = (await (await request.get('/api/backup')).json()) as BackupStatus;
  const when = await page.evaluate((iso) => new Date(iso).toLocaleString('en'), lastSuccessAt!);
  await expect(page.getByTestId('last-backup')).toHaveText(`Last backup: ${when}`);
  await expect(page.getByTestId('backup-warning')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('backup-pill')).toHaveCount(0);

  // The app refuses to restore over a library that has videos.
  const from = join(drive!.path, 'Dance Library Backup');
  await page.getByTestId('restore-from').fill(from);
  await page.getByTestId('restore-run').click();
  await expect(page.getByTestId('toast')).toContainText('empty library');

  const other = await startEmptyApp();
  await page.goto(`${other}/#/settings`);
  await page.getByTestId('restore-from').fill(from);
  await page.getByTestId('restore-run').click();
  await expect(page.getByTestId('toast')).toContainText(/Library restored: \d+ videos/);
  await page.goto(`${other}/#/`);
  await page.getByTestId('search').fill(name);
  const card = page.getByTestId('video-card');
  await expect(card).toHaveCount(1);
  await card.click();
  await expect(page.getByTestId('player')).toBeVisible();
  await expect
    .poll(() => page.getByTestId('player-video').evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2);
});

test('BAK-1.1, BAK-4.5, BAK-4.6, BAK-4.7, BAK-6.9, BAK-6.10: a drive with a backup is never overwritten: restore it first, or choose another', async ({
  page,
  request,
}) => {
  await importIntoInbox(request, unique('own'));
  await request.patch('/api/settings', { data: { offlinePracticeTopN: 7 } });
  // A copy of this library's backup, on a "drive" of its own.
  const [vol] = (await (await request.get('/api/backup/volumes')).json()) as Volume[];
  await request.put('/api/backup/target', { data: { path: vol!.path } });
  expect((await request.post('/api/backup/run')).ok()).toBe(true);
  const drive = tempDrive();
  const folder = join(drive, 'Dance Library Backup');
  cpSync(join(vol!.path, 'Dance Library Backup'), folder, { recursive: true });

  const other = await startEmptyApp();
  const refused = page.getByTestId('backup-refused');
  const chooseFolder = async (path: string) => {
    await page.getByPlaceholder('Or a folder path').fill(path);
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByTestId('backup-path')).toHaveText(path);
  };
  try {
    // An empty library: no backup, and the offer to restore.
    await page.goto(`${other}/#/settings`);
    await chooseFolder(drive);
    await expect(refused).toContainText(/This drive already has a backup: \d+ videos, from .*\d/);
    await expect(refused).toContainText('nothing was backed up and that backup stays as it is');
    await expect(page.getByTestId('backup-now')).toBeDisabled();

    // A backup that can't be restored: no button.
    const broken = join(drive, 'broken');
    cpSync(folder, join(broken, 'Dance Library Backup'), { recursive: true });
    writeFileSync(join(broken, 'Dance Library Backup', 'backup-manifest.json'), '{');
    await chooseFolder(broken);
    await expect(refused).toContainText("this app can't restore it");
    await expect(refused).toContainText('Choose another drive, or another folder on this one.');
    await expect(refused.getByRole('button')).toHaveCount(0);

    // One without a readable date: only the number of videos.
    writeFileSync(
      join(broken, 'Dance Library Backup', 'backup-manifest.json'),
      JSON.stringify({ format: 'dance-library/backup', formatVersion: 1, videoCount: 7 }),
    );
    await page.reload();
    await expect(refused).toContainText('This drive already has a backup: 7 videos.');

    await chooseFolder(drive);
    await page.getByTestId('restore-this').click();
    await expect(page.getByTestId('toast')).toContainText(/Library restored: \d+ videos/);
    await expect(refused).toHaveCount(0);
    await expect(page.getByTestId('backup-path')).toHaveText(drive);
    // The fields show the restored settings, so leaving one doesn't save an old value over them (BAK-4.1).
    const topN = page.getByTestId('offline-top-n');
    await expect(topN).toHaveValue('7');
    await topN.focus();
    await topN.blur();
    const settings = (await (await request.get(`${other}/api/settings`)).json()) as Settings;
    expect(settings.offlinePracticeTopN).toBe(7);
    // Back up now, or wait for the one that starts by itself after the restore: the drive is the new library's.
    await expect
      .poll(async () => {
        await request.post(`${other}/api/backup/run`);
        const s = (await (await request.get(`${other}/api/backup`)).json()) as BackupStatus;
        return s.lastRun?.status;
      })
      .toBe('ok');

    // The library the backup came from is refused there now, and told why.
    await page.goto('/#/settings');
    await chooseFolder(drive);
    await expect(refused).toContainText(
      /This drive has another library's backup: \d+ videos, from/,
    );
    await expect(refused).toContainText('that Mac may be using this backup now');
    await expect(refused).toContainText('Choose another drive, or another folder on this one.');
    await expect(page.getByTestId('backup-now')).toBeDisabled();
  } finally {
    await request.patch('/api/settings', { data: { offlinePracticeTopN: 10 } }); // the default
    await request.put('/api/backup/target', { data: { path: vol!.path } });
  }
});

test('BAK-4.12, BAK-6.13, BAK-6.10: Settings says which videos a restore left out, and keeps a newer backup safe', async ({
  page,
  request,
}) => {
  await importIntoInbox(request, unique('kept'));
  await importIntoInbox(request, unique('lost'));
  const [vol] = (await (await request.get('/api/backup/volumes')).json()) as Volume[];
  await request.put('/api/backup/target', { data: { path: vol!.path } });
  expect((await request.post('/api/backup/run')).ok()).toBe(true);
  // Copies of this library's backup on two "drives": an old one with a damaged file, and a newer one.
  const both = tempDrive();
  const copy = (name: string, createdAt: string) => {
    const folder = join(both, name, 'Dance Library Backup');
    cpSync(join(vol!.path, 'Dance Library Backup'), folder, { recursive: true });
    const manifest = join(folder, 'backup-manifest.json');
    const m = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>;
    writeFileSync(manifest, JSON.stringify({ ...m, createdAt }));
    return folder;
  };
  const old = copy('old', '2026-01-03T12:00:00.000Z');
  copy('newer', '2026-01-20T12:00:00.000Z');
  rmSync(join(old, 'library.sqlite'));
  const lost = readdirSync(join(old, 'videos'))[0]!;
  writeFileSync(join(old, 'videos', lost, 'video.json'), '{');

  const other = await startEmptyApp();
  const chooseFolder = async (path: string) => {
    await page.getByPlaceholder('Or a folder path').fill(path);
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByTestId('backup-path')).toHaveText(path);
  };
  await page.goto(`${other}/#/settings`);
  await chooseFolder(join(both, 'old'));
  await page.getByTestId('restore-this').click();
  const leftOut = page.getByTestId('restore-left-out');
  await expect(leftOut).toContainText("Videos that couldn't be restored: 1.");
  await expect(leftOut.getByRole('listitem')).toHaveText([`videos/${lost}`]);
  await expect(leftOut).toContainText('put their video.mp4 files in the Inbox');
  await expect(page.getByTestId('backup-refused')).toHaveCount(0);

  // The message stays until the page is left, whatever is done on it.
  await chooseFolder(join(both, 'newer'));
  await expect(leftOut).toBeVisible();
  const refused = page.getByTestId('backup-refused');
  await expect(refused).toContainText(
    /This drive has a newer backup of this library: \d+ videos, from 1\/20\/2026/,
  );
  await expect(refused).toContainText('restored from an older one, from 1/3/2026');
  await expect(refused).toContainText('so the newer backup stays as it is');
  await expect(refused).toContainText('Choose another drive, or another folder on this one.');
  await expect(refused).toContainText('restore it into an empty library');
  await expect(refused.getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('backup-now')).toBeDisabled();
  await page.goto(`${other}/#/`);
  await page.goto(`${other}/#/settings`);
  await expect(refused).toBeVisible();
  await expect(leftOut).toHaveCount(0);
});

test('BAK-4.15, BAK-4.16, BAK-4.12: Settings names the files that the drive could not read, and such a video can be downloaded again', async ({
  page,
  request,
}) => {
  const lostTitle = unique('unread');
  await importIntoInbox(request, unique('whole'));
  await importIntoInbox(request, unique('left-out'));
  await importIntoInbox(request, lostTitle);
  const clipTitle = unique('clip');
  await importIntoInbox(request, clipTitle);
  const [vol] = (await (await request.get('/api/backup/volumes')).json()) as Volume[];
  await request.put('/api/backup/target', { data: { path: vol!.path } });
  expect((await request.post('/api/backup/run')).ok()).toBe(true);
  // A copy of this library's backup without its database: one video.json is damaged, one video.mp4 can't be read.
  const drive = tempDrive();
  const videos = join(drive, 'Dance Library Backup', 'videos');
  cpSync(join(vol!.path, 'Dance Library Backup'), join(drive, 'Dance Library Backup'), {
    recursive: true,
  });
  rmSync(join(drive, 'Dance Library Backup', 'library.sqlite'));
  type Details = {
    title: string;
    parentId: string | null;
    source: { url: string | null; site: string | null };
  };
  const details = (id: string) =>
    JSON.parse(readFileSync(join(videos, id, 'video.json'), 'utf8')) as Details;
  const ids = readdirSync(videos);
  const lost = ids.find((id) => details(id).title === lostTitle)!;
  const damaged = ids.find((id) => details(id).title.startsWith('left-out'))!;
  const clip = ids.find((id) => details(id).title === clipTitle)!;
  for (const id of [lost, clip]) {
    const d = details(id);
    d.source = {
      ...d.source,
      url: 'https://www.youtube.com/watch?v=unreadable1',
      site: 'youtube',
    };
    if (id === clip) d.parentId = lost;
    writeFileSync(join(videos, id, 'video.json'), JSON.stringify(d));
    chmodSync(join(videos, id, 'video.mp4'), 0o000);
  }
  writeFileSync(join(videos, damaged, 'video.json'), '{');

  const other = await startEmptyApp();
  await page.goto(`${other}/#/settings`);
  await page.getByPlaceholder('Or a folder path').fill(drive);
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByTestId('restore-this').click();
  const notCopied = page.getByTestId('restore-not-copied');
  await expect(notCopied).toContainText(
    "Files that the backup drive couldn't read: 2. Everything else was restored.",
  );
  const items = notCopied.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.filter({ hasText: lostTitle })).toHaveText(
    `${lostTitle}: videos/${lost}/video.mp4`,
  );
  await expect(notCopied).toContainText("They're still in the backup");
  await expect(notCopied).toContainText('open its page and download it again');
  await expect(page.getByTestId('restore-left-out')).toBeVisible();
  await expect(page.getByTestId('backup-refused')).toHaveCount(0);

  // The library shows it as an error; its page says why and downloads it again.
  await page.goto(`${other}/#/`);
  const card = page.locator(`[data-testid="video-card"][data-id="${lost}"]`);
  await expect(card).toContainText('Error');
  await page.goto(`${other}/#/settings`);
  await expect(page.getByTestId('last-backup')).toBeVisible();
  await expect(notCopied).toHaveCount(0);
  // A clip's link is the whole original, so it isn't offered.
  await page.goto(`${other}/#/video/${clip}`);
  await expect(page.getByTestId('not-restored')).toBeVisible();
  await expect(page.getByTestId('download')).toHaveCount(0);
  await page.goto(`${other}/#/video/${lost}`);
  await expect(page.getByTestId('video-title')).toHaveText(lostTitle);
  await expect(page.getByTestId('not-restored')).toContainText('The file is still in the backup');
  await page.getByTestId('download').click();
  await expect(page.getByTestId('video-page')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('not-restored')).toHaveCount(0);
  await expect(page.locator('video').first()).toBeVisible();
});

test('BAK-4.21: Settings says which older files a restore could not read, also when I come back to it', async ({
  page,
}) => {
  // The restore itself, and that the notice ends with choosing a drive: tests/integration/overwrites.test.ts.
  await page.route('**/api/backup', async (r) => {
    const status = (await (await r.fetch()).json()) as BackupStatus;
    const olderNotCopied = [{ id: 'newer1', title: 'Downloaded again', file: 'video.mp4' }];
    await r.fulfill({ json: { ...status, backupPath: null, olderNotCopied } });
  });
  const older = page.getByTestId('restore-older-not-copied');
  for (let visit = 0; visit < 2; visit++) {
    await page.goto('/#/settings');
    await expect(older).toContainText("The drive couldn't read an older file of these videos.");
    await expect(older.getByRole('listitem')).toHaveText(
      'Downloaded again: videos/newer1/video.mp4',
    );
    await expect(older).toContainText('replaces it on the drive at the next backup');
    await expect(older).toContainText('no backup drive is chosen now');
    await expect(older).toContainText('copy it from the drive first');
    await expect(page.getByTestId('restore-not-copied')).toHaveCount(0);
    await page.goto('/#/');
    await expect(older).toHaveCount(0);
  }
});
