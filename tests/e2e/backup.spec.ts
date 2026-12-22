import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Volume } from '../../src/shared/types.ts';
import { importIntoInbox, unique } from './helpers.ts';

const SECOND_PORT = 4798;
let second: ChildProcess | null = null;
test.afterAll(() => {
  second?.kill('SIGTERM');
});

/** A second app on an empty temp library, to restore into ("the new Mac"). */
async function startEmptyApp(): Promise<string> {
  second = spawn(
    process.execPath,
    ['tests/e2e/server.ts', '--port', String(SECOND_PORT), '--run', String(process.pid)],
    {
      stdio: 'ignore',
    },
  );
  const url = `http://127.0.0.1:${SECOND_PORT}`;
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
  await expect(page.getByTestId('last-backup')).toContainText('Last backup');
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
