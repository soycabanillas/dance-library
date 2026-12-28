// A restore that worked still answers when the Mac refuses to change one file's time (BAK-4.15), and the next backup
// still writes the drive's bad copy of it again (BAK-4.13). In its own file: it stands in for `utimesSync`, `linkSync`,
// `renameSync`, `rmSync` and `accessSync`, which a file locked in Finder refuses. Another user's file refuses only the
// first.
import type * as Fs from 'node:fs';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type { RestoreResult } from '../../src/shared/types.ts';
import { makeVideo } from '../helpers/fixtures.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

const locked = vi.hoisted(() => ({ file: null as string | null, timeOnly: false }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  const utimesSync: typeof fs.utimesSync = (path, atime, mtime) => {
    if (path === locked.file)
      throw Object.assign(new Error(`EPERM: operation not permitted, utime '${locked.file}'`), {
        code: 'EPERM',
      });
    fs.utimesSync(path, atime, mtime);
  };
  const renameSync: typeof fs.renameSync = (from, to) => {
    if ((from === locked.file || to === locked.file) && !locked.timeOnly)
      throw Object.assign(new Error(`EPERM: operation not permitted, rename '${locked.file}'`), {
        code: 'EPERM',
      });
    fs.renameSync(from, to);
  };
  const linkSync: typeof fs.linkSync = (from, to) => {
    if (from === locked.file && !locked.timeOnly)
      throw Object.assign(new Error(`EPERM: operation not permitted, link '${locked.file}'`), {
        code: 'EPERM',
      });
    fs.linkSync(from, to);
  };
  const rmSync: typeof fs.rmSync = (path, opts) => {
    // A folder isn't deleted either while the locked file is in it.
    const inside = locked.file?.startsWith(`${String(path)}/`) && fs.existsSync(locked.file);
    if ((path === locked.file || inside) && !locked.timeOnly)
      throw Object.assign(new Error(`EPERM: operation not permitted, rm '${locked.file}'`), {
        code: 'EPERM',
      });
    fs.rmSync(path, opts);
  };
  const accessSync: typeof fs.accessSync = (path, mode) => {
    if (path === locked.file && !locked.timeOnly && mode === fs.constants.W_OK)
      throw Object.assign(new Error(`EPERM: operation not permitted, access '${locked.file}'`), {
        code: 'EPERM',
      });
    fs.accessSync(path, mode);
  };
  const mocked = { utimesSync, renameSync, linkSync, rmSync, accessSync };
  return { ...fs, default: { ...fs, ...mocked }, ...mocked };
});

const open: Harness[] = [];
async function harness(): Promise<Harness> {
  const h = await createHarness();
  open.push(h);
  return h;
}
afterEach(async () => {
  locked.file = null;
  locked.timeOnly = false;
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
  // A backup to another drive of this library, whose copy is good, doesn't use that up. Also when that drive has the
  // same name, so the same path.
  await backup(n, other);
  const away = join(h.base, 'volumes', 'Away');
  renameSync(path, away);
  renameSync(other, path);
  await backup(n, path);
  renameSync(path, other);
  // And the drive is known when it comes back under another name.
  const renamed = join(h.base, 'volumes', 'Renamed');
  renameSync(away, renamed);
  await backup(n, renamed);
  expect(readFileSync(join(renamed, BACKUP_DIR_NAME, 'videos', mine, 'video.mp4'), 'utf8')).toBe(
    'video.mp4',
  );
  // Once, not at every backup (BAK-2.3).
  expect((await backup(n, renamed)).copied).toBe(0);
});

for (const kind of ['locked in Finder', 'another user’s, which only keeps its time'] as const)
  it(`BAK-4.13: the same for the file of a video kept as a link only (${kind})`, async () => {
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
    locked.timeOnly = kind !== 'locked in Finder';
    expect(await n.api('POST', '/api/backup/restore', { from: path })).toEqual({
      count: 2,
      method: 'database',
    });
    if (kind === 'locked in Finder') {
      // It can't be moved either, so it stays in the video's folder, from where the next backup writes it.
      expect(existsSync(n.ctx.paths.videoFile(id))).toBe(true);
      await backup(n, path);
      expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
    } else {
      // It went back to the trash, where there is nothing to write: the backups until I put it back don't forget it.
      expect(existsSync(n.ctx.paths.videoFile(id))).toBe(false);
      await backup(n, path);
      await backup(n, path);
      n.ctx.services.trash.restore(item);
      await backup(n, path);
      expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
    }
    expect((await backup(n, path)).copied).toBe(0);
    if (kind === 'locked in Finder') n.ctx.services.trash.restore(item);
    expect(await n.api('GET', `/api/videos/${id}`)).toMatchObject({
      kind: 'local',
      status: 'ready',
    });
  });

it('BAK-4.13: the same for the locked thumbnail of a video whose file I deleted for good', async () => {
  const h = await harness();
  const id = local(h, 'Link');
  h.ctx.services.videos.patch(id, { source_url: 'https://www.youtube.com/watch?v=abcdefghijk' });
  local(h, 'Fine');
  const path = join(h.base, 'volumes', 'Backup');
  mkdirSync(path, { recursive: true });
  await backup(h, path);
  h.ctx.services.trash.trashFile(id);
  h.ctx.services.trash.emptyNow();
  await backup(h, path);
  const bad = join(path, BACKUP_DIR_NAME, 'videos', id, 'thumb.jpg');
  // Only the library's database was lost: the thumbnail is still in its folder, locked in Finder.
  const n = await harness();
  mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
  cpSync(h.ctx.paths.thumb(id), n.ctx.paths.thumb(id));
  for (const f of [bad, n.ctx.paths.thumb(id)]) utimesSync(f, 1_750_000_000, 1_750_000_000);
  chmodSync(bad, 0o000);
  locked.file = n.ctx.paths.thumb(id);
  expect(await n.api('POST', '/api/backup/restore', { from: path })).toEqual({
    count: 2,
    method: 'database',
  });
  await backup(n, path);
  expect(readFileSync(bad, 'utf8')).toBe('thumb.jpg');
  expect((await backup(n, path)).copied).toBe(0);
});

it('BAK-4.11: a restore that fails over a locked file leaves that file, and no copy of it', async () => {
  const h = await harness();
  const id = local(h, 'Mine');
  const path = join(h.base, 'volumes', 'Backup');
  mkdirSync(path, { recursive: true });
  await backup(h, path);
  const n = await harness();
  const mine = n.ctx.paths.videoFile(id);
  mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
  writeFileSync(mine, 'mine');
  locked.file = mine;
  const error = vi.spyOn(n.ctx.log, 'error');
  await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('EPERM');
  expect(readFileSync(mine, 'utf8')).toBe('mine');
  expect(readdirSync(n.ctx.paths.work)).toEqual([]);
  expect(JSON.stringify(error.mock.calls)).not.toContain('could not put back');
});

for (const name of ['video.mp4', 'preview.mp4'])
  it(`LNK-5.3, BAK-6.3: "Keep as link only" that fails over a locked ${name} leaves nothing in the trash, and works later`, async () => {
    const h = await harness();
    const id = local(h, 'Kept');
    h.ctx.services.videos.patch(id, { source_url: 'https://www.youtube.com/watch?v=abcdefghijk' });
    const path = join(h.base, 'volumes', 'Backup');
    mkdirSync(path, { recursive: true });
    await backup(h, path);
    locked.file = join(h.ctx.paths.videoDir(id), name);
    expect(() => h.ctx.services.trash.trashFile(id)).toThrow('EPERM');
    expect(h.ctx.services.trash.list()).toEqual([]);
    expect(readdirSync(h.ctx.paths.trash)).toEqual([]);
    expect(readFileSync(h.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
    expect(await h.api('GET', `/api/videos/${id}`)).toMatchObject({ kind: 'local' });
    locked.file = null;
    h.ctx.services.trash.trashFile(id);
    h.ctx.db.run("UPDATE trash_items SET trashed_at = '2000-01-01T00:00:00.000Z'");
    expect(h.ctx.services.trash.purgeExpired()).toBe(1);
    await backup(h, path);
    expect(existsSync(join(path, BACKUP_DIR_NAME, 'videos', id, 'video.mp4'))).toBe(false);
  });

for (const how of ['after 30 days', 'with "Empty now"'] as const)
  it(`CLP-4.3, CLP-4.4, CLP-4.10: a locked file stays in the trash and doesn’t keep the other items there (${how})`, async () => {
    const h = await harness();
    const source_url = 'https://www.youtube.com/watch?v=abcdefghijk';
    const [stuck, other] = ['Locked', 'Other'].map((title) => {
      const id = local(h, title);
      h.ctx.services.videos.patch(id, { source_url });
      h.ctx.services.trash.trashFile(id);
      return id;
    }) as [string, string];
    // As a restore that couldn't move it leaves it.
    const file = h.ctx.paths.videoFile(stuck);
    const item = h.ctx.services.trash.list().find((t) => t.videoId === stuck)!.id;
    renameSync(join(h.ctx.paths.trashItemDir(item), 'video.mp4'), file);
    h.ctx.db.run("UPDATE trash_items SET trashed_at = '2000-01-01T00:00:00.000Z'");
    locked.file = file;
    const { trash } = h.ctx.services;
    const empty = () => (how === 'after 30 days' ? trash.purgeExpired() : trash.emptyNow());
    expect(empty()).toBe(1);
    expect(trash.list().map((t) => t.videoId)).toEqual([stuck]);
    expect(existsSync(file)).toBe(true);
    expect(await h.api('GET', `/api/videos/${other}`)).toMatchObject({ hasTrashedFile: false });
    // Once it's unlocked, it goes too.
    locked.file = null;
    expect(empty()).toBe(1);
    expect(trash.list()).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

it('CLP-4.2, CLP-4.4, CLP-4.10: a deleted video whose file is locked stays in the trash whole, and Restore brings it back', async () => {
  const h = await harness();
  const [stuck, other] = [local(h, 'Locked'), local(h, 'Other')];
  const { trash } = h.ctx.services;
  const item = trash.trashVideo(stuck, 'deleted');
  trash.trashVideo(other, 'deleted');
  const file = h.ctx.paths.videoFile(stuck);
  locked.file = file;
  expect(trash.emptyNow()).toBe(1);
  expect(trash.list().map((t) => t.videoId)).toEqual([stuck]);
  expect(existsSync(h.ctx.paths.thumb(stuck))).toBe(true);
  trash.restore(item);
  expect(await h.api('GET', `/api/videos/${stuck}`)).toMatchObject({
    kind: 'local',
    title: 'Locked',
  });
  // Once it's unlocked, it goes like any other.
  trash.trashVideo(stuck, 'deleted');
  locked.file = null;
  expect(trash.emptyNow()).toBe(1);
  expect(trash.list()).toEqual([]);
  expect(existsSync(h.ctx.paths.videoDir(stuck))).toBe(false);
});

for (const name of ['video.mp4', 'preview.mp4', 'thumb.jpg', 'video.json'])
  it(`CLP-4.2, CLP-4.10: a deleted video with its ${name} locked stays in the trash with every file, and goes once it is unlocked`, async () => {
    const h = await harness();
    const id = local(h, 'Locked');
    const { trash } = h.ctx.services;
    const dir = h.ctx.paths.videoDir(id);
    const item = trash.trashVideo(id, 'deleted');
    const files = readdirSync(dir).sort();
    expect(files).toEqual(expect.arrayContaining(['video.mp4', 'preview.mp4', 'thumb.jpg']));
    writeFileSync(join(dir, name), name);
    if (!files.includes(name)) files.push(name);
    locked.file = join(dir, name);
    expect(trash.emptyNow()).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(files.sort());
    expect(readdirSync(h.ctx.paths.work)).toEqual([]);
    // Restoring writes the video.json.
    locked.file = null;
    trash.restore(item);
    expect(await h.api('GET', `/api/videos/${id}`)).toMatchObject({ kind: 'local' });
    trash.trashVideo(id, 'deleted');
    expect(trash.emptyNow()).toBe(1);
    expect(existsSync(dir)).toBe(false);
    expect(readdirSync(h.ctx.paths.work)).toEqual([]);
  });

for (const name of ['video.mp4', 'preview.mp4'])
  it(`CLP-4.3, CLP-4.10: a file kept as a link with its ${name} locked stays whole after 30 days, and goes once it is unlocked`, async () => {
    const h = await harness();
    const id = local(h, 'Kept');
    h.ctx.services.videos.patch(id, { source_url: 'https://www.youtube.com/watch?v=abcdefghijk' });
    const { trash } = h.ctx.services;
    const dir = h.ctx.paths.trashItemDir(trash.trashFile(id));
    const thumb = h.ctx.paths.thumb(id);
    h.ctx.db.run("UPDATE trash_items SET trashed_at = '2000-01-01T00:00:00.000Z'");
    locked.file = join(dir, name);
    expect(trash.purgeExpired()).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(['preview.mp4', 'video.mp4']);
    expect(trash.list()[0]).not.toHaveProperty('fileMissing');
    // The same when its video is deleted too: that one stays whole as well.
    trash.trashVideo(id, 'deleted');
    expect(trash.emptyNow()).toBe(0);
    expect(existsSync(thumb)).toBe(true);
    expect(readdirSync(dir).sort()).toEqual(['preview.mp4', 'video.mp4']);
    locked.file = null;
    expect(trash.emptyNow()).toBeGreaterThan(0);
    expect(trash.list()).toEqual([]);
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(thumb)).toBe(false);
  });

it('CLP-4.3, CLP-4.10: a file that is only read-only is no reason to keep its item', async () => {
  const h = await harness();
  const id = local(h, 'Read-only');
  const { trash } = h.ctx.services;
  trash.trashVideo(id, 'deleted');
  chmodSync(h.ctx.paths.videoFile(id), 0o444);
  expect(trash.emptyNow()).toBe(1);
  expect(existsSync(h.ctx.paths.videoDir(id))).toBe(false);
});

for (const which of ['older', 'newer'] as const)
  it(`CLP-4.10: with two files of one video in the trash and the ${which} one locked, the other still goes`, async () => {
    const h = await harness();
    const id = local(h, 'Twice');
    h.ctx.services.videos.patch(id, { source_url: 'https://www.youtube.com/watch?v=abcdefghijk' });
    const { trash } = h.ctx.services;
    const older = trash.trashFile(id);
    writeFileSync(h.ctx.paths.videoFile(id), 'another file');
    h.ctx.services.videos.patch(id, { kind: 'local', status: 'ready', has_file: 1 });
    const newer = trash.trashFile(id);
    const stuck = which === 'older' ? older : newer;
    locked.file = join(h.ctx.paths.trashItemDir(stuck), 'video.mp4');
    expect(trash.emptyNow()).toBe(1);
    expect(trash.list().map((t) => t.id)).toEqual([stuck]);
    expect(existsSync(locked.file)).toBe(true);
  });

for (const how of ['after 30 days', 'with "Empty now"'] as const)
  it(`CLP-4.10, BAK-6.3: the file of a deleted video that can’t be deleted stays with it, here and in the backup (${how})`, async () => {
    const h = await harness();
    const id = local(h, 'Kept');
    h.ctx.services.videos.patch(id, { source_url: 'https://www.youtube.com/watch?v=abcdefghijk' });
    const path = join(h.base, 'volumes', 'Backup');
    mkdirSync(path, { recursive: true });
    await backup(h, path);
    const { trash } = h.ctx.services;
    const file = trash.trashFile(id);
    const video = trash.trashVideo(id, 'deleted');
    h.ctx.db.run("UPDATE trash_items SET trashed_at = '2000-01-01T00:00:00.000Z'");
    locked.file = h.ctx.paths.thumb(id);
    expect(how === 'after 30 days' ? trash.purgeExpired() : trash.emptyNow()).toBe(0);
    expect(trash.list().map((t) => t.id)).toEqual(expect.arrayContaining([file, video]));
    await backup(h, path);
    expect(existsSync(join(path, BACKUP_DIR_NAME, 'videos', id, 'video.mp4'))).toBe(true);
    locked.file = null;
    trash.restore(video);
    trash.restore(file);
    expect(await h.api('GET', `/api/videos/${id}`)).toMatchObject({ kind: 'local' });
  });
