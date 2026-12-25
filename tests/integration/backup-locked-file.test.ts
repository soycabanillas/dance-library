// A restore that worked still answers when the Mac refuses to change one file's time (BAK-4.15). In its own file: it
// stands in for `utimesSync`, which a file locked in Finder refuses.
import type * as Fs from 'node:fs';
import { chmodSync, cpSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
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
  expect(JSON.stringify(warn.mock.calls)).toContain('could not be given a new time');
});

const backup = async (h: Harness, path: string) => {
  await h.api('PUT', '/api/backup/target', { path });
  return (await h.api<{ result: { copied: number } }>('POST', '/api/backup/run')).result;
};

it('BAK-4.13: the next backup writes the drive’s bad copy again, also when the library’s file is locked and keeps its time', async () => {
  const h = await harness();
  const mine = local(h, 'Mine');
  local(h, 'Fine');
  const path = join(h.base, 'volumes', 'Backup');
  const other = join(h.base, 'volumes', 'Other');
  for (const p of [path, other]) mkdirSync(p, { recursive: true });
  await backup(h, other);
  await backup(h, path);
  const bad = join(path, BACKUP_DIR_NAME, 'videos', mine, 'video.mp4');
  // Only the library's database was lost: the file is still in its folder, locked in Finder.
  const n = await harness();
  mkdirSync(n.ctx.paths.videoDir(mine), { recursive: true });
  cpSync(h.ctx.paths.videoFile(mine), n.ctx.paths.videoFile(mine));
  // The drive's copy looks the same as the library's file, by size and time, but the drive can't read it.
  for (const f of [bad, n.ctx.paths.videoFile(mine)]) utimesSync(f, 1_750_000_000, 1_750_000_000);
  chmodSync(bad, 0o000);
  locked.file = n.ctx.paths.videoFile(mine);
  expect(await n.api('POST', '/api/backup/restore', { from: path })).toEqual({
    count: 2,
    method: 'database',
  });
  // A backup to another drive of this library, whose copy is good, doesn't use that up.
  await backup(n, other);
  await backup(n, path);
  expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
  // Once, not at every backup (BAK-2.3).
  expect((await backup(n, path)).copied).toBe(0);
});

it('BAK-4.13: the same when the locked file went back to the trash and I put it back', async () => {
  const h = await harness();
  const id = local(h, 'Kept');
  h.ctx.services.videos.patch(id, { source_url: 'https://www.youtube.com/watch?v=abcdefghijk' });
  local(h, 'Fine');
  const path = join(h.base, 'volumes', 'Backup');
  mkdirSync(path, { recursive: true });
  await backup(h, path);
  const item = h.ctx.services.trash.trashFile(id);
  await backup(h, path);
  const bad = join(path, BACKUP_DIR_NAME, 'videos', id, 'video.mp4');
  // Put back from the trash after that backup. Then only the library's database was lost.
  const n = await harness();
  mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
  cpSync(join(h.ctx.paths.trashItemDir(item), 'video.mp4'), n.ctx.paths.videoFile(id));
  for (const f of [bad, n.ctx.paths.videoFile(id)]) utimesSync(f, 1_750_000_000, 1_750_000_000);
  chmodSync(bad, 0o000);
  locked.file = n.ctx.paths.videoFile(id);
  expect(await n.api('POST', '/api/backup/restore', { from: path })).toEqual({
    count: 2,
    method: 'database',
  });
  // While it's in the trash there is nothing to write.
  await backup(n, path);
  n.ctx.services.trash.restore(item);
  await backup(n, path);
  expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
  expect((await backup(n, path)).copied).toBe(0);
});
