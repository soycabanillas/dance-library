// A restore that worked still answers when the Mac refuses to change one file's time (BAK-4.15). In its own file: it
// stands in for `utimesSync`, which a file locked in Finder refuses.
import type * as Fs from 'node:fs';
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type { RestoreResult } from '../../src/shared/types.ts';
import { makeVideo } from '../helpers/fixtures.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

const locked = vi.hoisted(() => ({ file: null as string | null }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  const utimesSync: typeof fs.utimesSync = (path, atime, mtime) => {
    if (path === locked.file)
      throw Object.assign(new Error(`EPERM: operation not permitted, utime '${locked.file}'`), {
        code: 'EPERM',
      });
    fs.utimesSync(path, atime, mtime);
  };
  return { ...fs, default: { ...fs, utimesSync }, utimesSync };
});

const open: Harness[] = [];
async function harness(): Promise<Harness> {
  const h = await createHarness();
  open.push(h);
  return h;
}
afterEach(async () => {
  locked.file = null;
  for (const h of open.splice(0)) await h.close();
});

function local(h: Harness, title: string): string {
  const id = makeVideo(h, title, {
    kind: 'local',
    status: 'ready',
    has_file: 1,
    file_size: 9,
    duration_ms: 60_000,
    thumb_version: 1,
    preview_version: 1,
  });
  mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
  for (const f of ['video.mp4', 'thumb.jpg', 'preview.mp4'])
    writeFileSync(join(h.ctx.paths.videoDir(id), f), f);
  return id;
}

it('BAK-4.13, BAK-4.15: a restore that worked says which files could not be read, also when a file of the library is locked', async () => {
  const h = await harness();
  const mine = local(h, 'Mine');
  const lost = local(h, 'Lost');
  const path = join(h.base, 'volumes', 'Backup');
  mkdirSync(path, { recursive: true });
  await h.api('PUT', '/api/backup/target', { path });
  await h.api('POST', '/api/backup/run');
  const inBackup = (id: string) => join(path, BACKUP_DIR_NAME, 'videos', id, 'video.mp4');
  for (const id of [mine, lost]) chmodSync(inBackup(id), 0o000);
  // Only the library's database was lost: one of the two files is still in its folder, locked in Finder.
  const n = await harness();
  mkdirSync(n.ctx.paths.videoDir(mine), { recursive: true });
  cpSync(h.ctx.paths.videoFile(mine), n.ctx.paths.videoFile(mine));
  locked.file = n.ctx.paths.videoFile(mine);
  const warn = vi.spyOn(n.ctx.log, 'warn');
  const result = await n.api<RestoreResult>('POST', '/api/backup/restore', { from: path });
  expect(result).toEqual({
    count: 2,
    method: 'database',
    notCopied: [{ id: lost, title: 'Lost', file: 'video.mp4' }],
  });
  expect(readFileSync(n.ctx.paths.videoFile(mine), 'utf8')).toBe('video.mp4');
  // The next backup can't know that the drive's copy is a bad one: the log says so.
  expect(JSON.stringify(warn.mock.calls)).toContain('could not be marked');
});
