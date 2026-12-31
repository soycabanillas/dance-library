// Two files of one video: neither is ever written over by the other (CLP-4.11, BAK-4.21, BAK-4.22).
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type {
  BackupStatus,
  QueueState,
  RestoreResult,
  TrashItem,
  VideoDetail,
} from '../../src/shared/types.ts';
import { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import { makeVideo } from '../helpers/fixtures.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';

const open: Harness[] = [];
async function harness(opts: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness(opts);
  open.push(h);
  return h;
}
const closed: string[] = [];
afterEach(async () => {
  for (const dir of closed.splice(0)) chmodSync(dir, 0o755);
  for (const h of open.splice(0)) await h.close();
});

const URL = 'https://www.youtube.com/watch?v=abcdefghijk';
const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : null);
const trash = (h: Harness) => h.api<TrashItem[]>('GET', '/api/trash');
const detail = (h: Harness, id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const mine = (h: Harness, id: string) => read(h.ctx.paths.videoFile(id));
const inTrash = (h: Harness, item: number, file = 'video.mp4') =>
  read(join(h.ctx.paths.trashItemDir(item), file));

/** Gives a video a file and a preview with this content. */
function has(h: Harness, id: string, content: string): void {
  mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
  writeFileSync(h.ctx.paths.videoFile(id), content);
  writeFileSync(h.ctx.paths.preview(id), `preview of ${content}`);
  h.ctx.services.videos.patch(id, {
    kind: 'local',
    status: 'ready',
    has_file: 1,
    file_size: content.length,
    preview_version: 1,
  });
}
const local = (h: Harness, content: string) => {
  const id = makeVideo(h, content, { source_url: URL, duration_ms: 60_000 });
  has(h, id, content);
  return id;
};
/** As a restore before 1.5.0, or one that couldn't move the file, left it: in the video's own folder. */
function inOwnFolder(h: Harness, id: string, item: number): void {
  const dir = h.ctx.paths.trashItemDir(item);
  for (const f of ['video.mp4', 'preview.mp4'])
    if (existsSync(join(dir, f))) renameSync(join(dir, f), join(h.ctx.paths.videoDir(id), f));
  rmSync(dir, { recursive: true });
}
/** Nothing new can be put in the trash. */
function closeTrash(h: Harness): void {
  chmodSync(h.ctx.paths.trash, 0o555);
  closed.push(h.ctx.paths.trash);
}

describe('a trashed file in its video’s own folder', () => {
  it('CLP-4.11: goes to its place in the trash before a new download', async () => {
    const h = await harness({ startQueue: true });
    const id = local(h, 'older');
    const item = h.ctx.services.trash.trashFile(id);
    inOwnFolder(h, id, item);
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(mine(h, id)).not.toBe('older');
    expect([inTrash(h, item), inTrash(h, item, 'preview.mp4')]).toEqual([
      'older',
      'preview of older',
    ]);
    const [listed] = await trash(h);
    expect(listed).toMatchObject({ id: item, videoHasFile: true });
    expect(listed).not.toHaveProperty('fileMissing');
  });

  it('CLP-4.11: goes to its place in the trash before its video is imported again', async () => {
    const h = await harness({ startQueue: true });
    const id = await importTestVideo(h, 'phone');
    const [original] = readdirSync(h.ctx.paths.originals);
    has(h, id, 'older');
    h.ctx.services.videos.patch(id, { source_url: URL });
    const item = h.ctx.services.trash.trashFile(id);
    inOwnFolder(h, id, item);
    // A local video without its file: the one it was imported from goes back into it (ADD-5.4).
    h.ctx.services.videos.patch(id, { kind: 'local', status: 'error' });
    const again = join(h.base, 'again.mp4');
    cpSync(join(h.ctx.paths.originals, original!), again);
    expect(await h.ctx.services.inbox.importFile(again)).toBe(id);
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(mine(h, id)).not.toBe('older');
    expect(inTrash(h, item)).toBe('older');
  });

  /** Two files in the trash, of which the newer one lies in the video's own folder. */
  async function two(h: Harness) {
    const id = local(h, 'older');
    const older = h.ctx.services.trash.trashFile(id);
    h.ctx.db.run("UPDATE trash_items SET trashed_at = '2026-12-01T00:00:00.000Z'");
    has(h, id, 'the newer');
    const newer = h.ctx.services.trash.trashFile(id);
    inOwnFolder(h, id, newer);
    expect((await trash(h)).map((t) => [t.id, t.fileMissing])).toEqual([
      [newer, undefined],
      [older, undefined],
    ]);
    return { id, older, newer };
  }

  it('CLP-4.11: goes to its place in the trash before an older one is restored', async () => {
    const h = await harness();
    const { id, older, newer } = await two(h);
    await h.api('POST', `/api/trash/${older}/restore`);
    expect(mine(h, id)).toBe('older');
    expect(await detail(h, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect([inTrash(h, newer), inTrash(h, newer, 'preview.mp4')]).toEqual([
      'the newer',
      'preview of the newer',
    ]);
    const list = await trash(h);
    expect(list).toMatchObject([{ id: newer, videoHasFile: true }]);
    expect(list[0]).not.toHaveProperty('fileMissing');
  });

  it('CLP-4.11: is not written over by an older one when it cannot be moved, and the restore says why', async () => {
    const h = await harness();
    const { id, older, newer } = await two(h);
    closeTrash(h);
    const answer = await h.api<{ message: string }>(
      'POST',
      `/api/trash/${older}/restore`,
      undefined,
      409,
    );
    expect(answer.message).toMatch(/can’t be moved.*EACCES/s);
    expect(mine(h, id)).toBe('the newer');
    expect(inTrash(h, older)).toBe('older');
    expect(await detail(h, id)).toMatchObject({ kind: 'linked', hasTrashedFile: true });
    expect((await trash(h)).map((t) => t.id)).toEqual([newer, older]);
  });

  it('CLP-4.11: is not written over by a download when it cannot be moved, and the Queue says why', async () => {
    const h = await harness({ startQueue: true });
    const id = local(h, 'older');
    const item = h.ctx.services.trash.trashFile(id);
    inOwnFolder(h, id, item);
    closeTrash(h);
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    expect(mine(h, id)).toBe('older');
    const { jobs } = await h.api<QueueState>('GET', '/api/jobs');
    expect(jobs).toMatchObject([{ videoId: id, type: 'transcode', status: 'error' }]);
    expect(jobs[0]!.error).toMatch(/can’t be moved.*EACCES/s);
    // Once it can be moved, the same one works.
    chmodSync(h.ctx.paths.trash, 0o755);
    await h.api('POST', `/api/jobs/${jobs[0]!.id}/retry`);
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(inTrash(h, item)).toBe('older');
  });

  it('CLP-4.6: a file that a failed shrink had just written is not taken for the one of an item without its file', async () => {
    const h = await harness({ startQueue: true });
    const id = local(h, 'older');
    const item = h.ctx.services.trash.trashFile(id);
    rmSync(h.ctx.paths.trashItemDir(item), { recursive: true });
    const { media } = h.ctx.adapters;
    const probe = media.probe.bind(media);
    vi.spyOn(media, 'probe').mockImplementation((file) =>
      file.startsWith(h.ctx.paths.videoDir(id))
        ? Promise.reject(new Error('no answer'))
        : probe(file),
    );
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    expect((await h.api<QueueState>('GET', '/api/jobs')).jobs).toMatchObject([
      { type: 'transcode', status: 'error', error: 'no answer' },
    ]);
    expect(await trash(h)).toMatchObject([{ id: item, fileMissing: true, untilEmptied: true }]);
    expect(readdirSync(h.ctx.paths.videoDir(id)).filter((f) => f.endsWith('.mp4'))).toEqual([]);
  });

  it('CLP-4.6: a shrink cut short before the video has its file leaves nothing that passes for the one of such an item', async () => {
    const h = await harness({ startQueue: true });
    const id = local(h, 'older');
    const item = h.ctx.services.trash.trashFile(id);
    rmSync(h.ctx.paths.trashItemDir(item), { recursive: true });
    const { media } = h.ctx.adapters;
    const probe = media.probe.bind(media);
    // What the folder has once ffmpeg is done, while the app looks at the new file: here it could be stopped.
    let there: string[] | null = null;
    vi.spyOn(media, 'probe').mockImplementation((file) => {
      if (file.startsWith(h.ctx.paths.videoDir(id)))
        there ??= readdirSync(h.ctx.paths.videoDir(id));
      return probe(file);
    });
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    expect(there).toContain('video.mp4.part');
    expect(there).not.toContain('video.mp4');
    expect(await detail(h, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(await trash(h)).toMatchObject([{ id: item, fileMissing: true }]);
  });
});

describe('a restore after only the library’s database was lost', () => {
  const inBackup = (path: string, id: string, file = 'video.mp4') =>
    join(path, BACKUP_DIR_NAME, 'videos', id, file);
  async function backup(h: Harness, path: string): Promise<void> {
    await h.api('PUT', '/api/backup/target', { path });
    await h.api('POST', '/api/backup/run');
  }
  const restore = (h: Harness, from: string) =>
    h.api<RestoreResult>('POST', '/api/backup/restore', { from });

  /** Kept as a link only when it was backed up, and downloaded again after it: the new library's folder has both files. */
  async function downloadedAfter(opts: { trashHere: boolean; method?: RestoreResult['method'] }) {
    const h = await harness();
    const id = local(h, 'older');
    local(h, 'fine');
    const path = join(h.base, 'volumes', 'Backup');
    mkdirSync(path, { recursive: true });
    await backup(h, path);
    const item = h.ctx.services.trash.trashFile(id);
    await backup(h, path);
    expect(read(inBackup(path, id))).toBe('older');
    if (opts.method === 'sidecars') rmSync(join(path, BACKUP_DIR_NAME, 'library.sqlite'));
    const n = await harness();
    if (opts.trashHere)
      cpSync(h.ctx.paths.trashItemDir(item), n.ctx.paths.trashItemDir(item), {
        recursive: true,
        preserveTimestamps: true,
      });
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    writeFileSync(n.ctx.paths.videoFile(id), 'the newer');
    writeFileSync(n.ctx.paths.preview(id), 'preview of the newer');
    return { n, id, item, path };
  }

  for (const { drive, trashHere } of [
    { drive: 'can read its copy', trashHere: true },
    { drive: 'can read its copy', trashHere: false },
    { drive: 'cannot read its copy', trashHere: true },
  ])
    it(`BAK-4.21, BAK-4.20: the file downloaded after the backup is the video’s, and the older one stays in the trash (the drive ${drive}, ${trashHere ? 'and' : 'not'} in the trash of this Mac)`, async () => {
      const { n, id, item, path } = await downloadedAfter({ trashHere });
      if (drive !== 'can read its copy')
        for (const f of ['video.mp4', 'preview.mp4']) chmodSync(inBackup(path, id, f), 0o000);
      expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
      expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      const both = () => [
        mine(n, id),
        read(n.ctx.paths.preview(id)),
        inTrash(n, item),
        inTrash(n, item, 'preview.mp4'),
      ];
      const kept = ['the newer', 'preview of the newer', 'older', 'preview of older'];
      expect(both()).toEqual(kept);
      expect(await trash(n)).toMatchObject([{ id: item, videoHasFile: true }]);
      expect((await trash(n))[0]).not.toHaveProperty('fileMissing');
      await n.api('POST', `/api/trash/${item}/restore`, undefined, 409);
      expect(both()).toEqual(kept);
      await backup(n, path);
      expect(read(inBackup(path, id))).toBe('the newer');
      // Emptying the trash deletes only the older one.
      n.ctx.services.trash.emptyNow();
      expect(both()).toEqual(['the newer', 'preview of the newer', null, null]);
      expect(readdirSync(n.ctx.paths.work)).toEqual([]);
    });

  for (const { drive, trashHere } of [
    { drive: 'can read its copy', trashHere: false },
    { drive: 'cannot read its copy', trashHere: true },
  ])
    it(`BAK-4.21: the same in a restore from the video.json files (the drive ${drive})`, async () => {
      const { n, id, path } = await downloadedAfter({ trashHere, method: 'sidecars' });
      if (trashHere)
        for (const f of ['video.mp4', 'preview.mp4']) chmodSync(inBackup(path, id, f), 0o000);
      expect(await restore(n, path)).toEqual({ count: 2, method: 'sidecars' });
      expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      const [item, ...others] = await trash(n);
      expect(others).toEqual([]);
      expect(item).toMatchObject({ videoId: id, videoHasFile: true, size: 'older'.length });
      expect(item).not.toHaveProperty('fileMissing');
      const both = () => [
        mine(n, id),
        read(n.ctx.paths.preview(id)),
        inTrash(n, item!.id),
        inTrash(n, item!.id, 'preview.mp4'),
      ];
      const kept = ['the newer', 'preview of the newer', 'older', 'preview of older'];
      expect(both()).toEqual(kept);
      await backup(n, path);
      expect(read(inBackup(path, id))).toBe('the newer');
      expect(both()).toEqual(kept);
    });

  it('BAK-4.21, BAK-4.8: a restore from the video.json files says too that the older file is nowhere to be read', async () => {
    const { n, id, path } = await downloadedAfter({ trashHere: false, method: 'sidecars' });
    await n.api('PUT', '/api/backup/target', { path });
    chmodSync(inBackup(path, id), 0o000);
    const said = await restore(n, path);
    expect(said.olderNotCopied).toMatchObject([{ id, file: 'video.mp4' }]);
    expect(said).not.toHaveProperty('notCopied');
    expect(mine(n, id)).toBe('the newer');
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
    expect(await trash(n)).toMatchObject([{ videoId: id, fileMissing: true }]);
    expect(await backupStatus(n)).toMatchObject({ backupPath: null });
  });

  it('BAK-4.21: when the drive never had the older file, a restore from the video.json files puts the one it found in the trash', async () => {
    const { n, id, path } = await downloadedAfter({ trashHere: false, method: 'sidecars' });
    for (const f of ['video.mp4', 'preview.mp4']) rmSync(inBackup(path, id, f));
    await restore(n, path);
    const [item] = await trash(n);
    expect(await detail(n, id)).toMatchObject({ kind: 'linked', hasTrashedFile: true });
    expect([mine(n, id), inTrash(n, item!.id)]).toEqual([null, 'the newer']);
  });

  it('BAK-4.21: a restore from the video.json files that fails leaves both files as they were', async () => {
    const { n, id, item, path } = await downloadedAfter({ trashHere: true, method: 'sidecars' });
    vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation(() => {
      throw new Error('no space');
    });
    await expect(restore(n, path)).rejects.toThrow('no space');
    expect([mine(n, id), inTrash(n, item)]).toEqual(['the newer', 'older']);
    expect(n.ctx.services.trash.folders()).toEqual([item]);
    expect(await trash(n)).toEqual([]);
  });

  /** Two files of a video in the trash: the older one is only on drive A, and drive B has the newer one. */
  async function onTwoDrives() {
    const clock = new FakeClock();
    const h = await harness({ clock });
    const id = local(h, 'older');
    local(h, 'fine');
    const [a, b] = ['A', 'B'].map((name) => join(h.base, 'volumes', name)) as [string, string];
    for (const path of [a, b]) mkdirSync(path, { recursive: true });
    await backup(h, a);
    const older = h.ctx.services.trash.trashFile(id);
    await backup(h, a);
    clock.advanceDays(1);
    has(h, id, 'the newer');
    await backup(h, b);
    return { h, clock, id, a, b, older };
  }

  it('BAK-4.22, BAK-6.14: an item that waits for its file does not get a newer one of its video, which has an item of its own', async () => {
    const { h, clock, id, a, b, older } = await onTwoDrives();
    rmSync(h.ctx.paths.trashItemDir(older), { recursive: true });
    h.ctx.services.trash.trashFile(id);
    clock.advanceDays(31);
    h.ctx.services.trash.purgeExpired();
    await backup(h, b);
    expect([read(inBackup(a, id)), read(inBackup(b, id))]).toEqual(['older', 'the newer']);
    const n = await harness({ clock });
    await restore(n, b);
    const list = await trash(n);
    const own = list[0]!.id;
    expect(list).toMatchObject([
      { videoId: id, size: 'the newer'.length, daysLeft: 30 },
      { id: older, size: 'older'.length, fileMissing: true, untilEmptied: true },
    ]);
    expect(list[0]).not.toHaveProperty('fileMissing');
    expect([mine(n, id), inTrash(n, own), inTrash(n, own, 'preview.mp4')]).toEqual([
      null,
      'the newer',
      'preview of the newer',
    ]);
    // After its 30 days only the newer one goes, and drive A keeps the older one's only copy.
    clock.advanceDays(31);
    expect(n.ctx.services.trash.purgeExpired()).toBe(1);
    expect(await trash(n)).toMatchObject([{ id: older, untilEmptied: true }]);
    await backup(n, a);
    expect(read(inBackup(a, id))).toBe('older');
  });

  it('BAK-4.22: of two items, the one whose size the drive’s file has gets it', async () => {
    const { h, clock, id, a, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    // Drive A never had the newer one.
    await backup(h, a);
    const n = await harness({ clock });
    await restore(n, a);
    expect([inTrash(n, older), inTrash(n, newer), mine(n, id)]).toEqual(['older', null, null]);
    expect(await trash(n)).toMatchObject([
      { id: newer, size: 'the newer'.length, fileMissing: true },
      { id: older, size: 'older'.length },
    ]);
  });

  for (const newest of ['a link only', 'downloaded again'] as const)
    it(`BAK-4.22: a file that its item already has in the trash of this Mac is not there twice (the video is ${newest})`, async () => {
      const { h, clock, id, a, older } = await onTwoDrives();
      const newer = h.ctx.services.trash.trashFile(id);
      await backup(h, a);
      const n = await harness({ clock });
      cpSync(h.ctx.paths.trash, n.ctx.paths.trash, { recursive: true, preserveTimestamps: true });
      if (newest === 'downloaded again') {
        mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
        writeFileSync(n.ctx.paths.videoFile(id), 'the newest of them');
        chmodSync(inBackup(a, id), 0o000);
      }
      // Nor does the restore say that a file couldn't be read, when the trash has it.
      expect(await restore(n, a)).toEqual({ count: 2, method: 'database' });
      expect((await trash(n)).map((t) => [t.id, t.fileMissing])).toEqual([
        [newer, undefined],
        [older, undefined],
      ]);
      expect([inTrash(n, newer), inTrash(n, older)]).toEqual(['the newer', 'older']);
      expect(mine(n, id)).toBe(newest === 'downloaded again' ? 'the newest of them' : null);
    });

  /** A library that has lost only its database, with these files of the trash of `h`. */
  async function withTrashOf(h: Harness, clock: FakeClock, items: number[]) {
    const n = await harness({ clock });
    for (const item of items)
      cpSync(h.ctx.paths.trashItemDir(item), n.ctx.paths.trashItemDir(item), {
        recursive: true,
        preserveTimestamps: true,
      });
    return n;
  }

  it('BAK-4.22: a file that its item already has does not get to the drive that has the only copy of another one', async () => {
    const { h, clock, id, a, b, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    await backup(h, a);
    const n = await withTrashOf(h, clock, [older]);
    await restore(n, a);
    expect(mine(n, id)).toBeNull();
    await backup(n, b);
    expect(read(inBackup(b, id))).toBe('the newer');
    expect((await trash(n)).map((t) => [t.id, t.fileMissing])).toEqual([
      [newer, true],
      [older, undefined],
    ]);
  });

  it('BAK-4.22: a copy of an item’s file that an earlier version left in the video’s own folder goes with that item', async () => {
    const { h, clock, id, a, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    await backup(h, a);
    const n = await withTrashOf(h, clock, [older]);
    await restore(n, a);
    writeFileSync(n.ctx.paths.videoFile(id), 'older');
    clock.advanceDays(31);
    n.ctx.services.trash.purgeExpired();
    expect(mine(n, id)).toBeNull();
    expect((await trash(n)).map((t) => [t.id, t.fileMissing])).toEqual([[newer, true]]);
  });

  for (const here of ['newer', 'older'] as const)
    it(`BAK-4.13, BAK-4.15: of two files in the trash, the restore says that the older one can’t be read ${here === 'newer' ? 'when only the newer one is' : 'only when it isn’t'} on this Mac`, async () => {
      const { h, clock, id, a, older } = await onTwoDrives();
      const newer = h.ctx.services.trash.trashFile(id);
      await backup(h, a);
      const n = await withTrashOf(h, clock, [here === 'newer' ? newer : older]);
      for (const f of ['video.mp4', 'preview.mp4'])
        if (existsSync(inBackup(a, id, f))) chmodSync(inBackup(a, id, f), 0o000);
      const { notCopied = [] } = await restore(n, a);
      expect(notCopied.some((f) => f.id === id && f.file === 'video.mp4')).toBe(here === 'newer');
      expect((await trash(n)).map((t) => [t.id, t.fileMissing])).toEqual([
        [newer, here === 'newer' ? undefined : true],
        [older, here === 'newer' ? true : undefined],
      ]);
    });

  it('BAK-4.13, BAK-4.15: when no item has the size of the file the drive can’t read, the restore says so, and does not take the newest one for it', async () => {
    const { h, clock, id, a, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    // As a version before 1.7.2 could write it.
    h.ctx.db.run('UPDATE trash_items SET size = 999 WHERE id = ?', older);
    await backup(h, a);
    const n = await withTrashOf(h, clock, [newer]);
    chmodSync(inBackup(a, id), 0o000);
    const { notCopied } = await restore(n, a);
    expect(notCopied).toMatchObject([{ id, file: 'video.mp4' }]);
    expect(n.ctx.services.settings.get('library.badCopies')).toEqual({});
    expect((await trash(n)).map((t) => [t.id, t.fileMissing])).toEqual([
      [newer, undefined],
      [older, true],
    ]);
    await backup(n, a);
    chmodSync(inBackup(a, id), 0o644);
    expect(read(inBackup(a, id))).toBe('older');
  });

  it('BAK-4.13, BAK-4.15: a copy that is damaged and shorter on the drive is named too, and its file in the trash is kept and backed up again', async () => {
    const { h, clock, id, b, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    await backup(h, b);
    writeFileSync(inBackup(b, id), 'the ne');
    chmodSync(inBackup(b, id), 0o000);
    const n = await withTrashOf(h, clock, [older, newer]);
    expect((await restore(n, b)).notCopied).toMatchObject([{ id, file: 'video.mp4' }]);
    expect([inTrash(n, older), inTrash(n, newer)]).toEqual(['older', 'the newer']);
    await n.api('POST', `/api/trash/${newer}/restore`);
    await backup(n, b);
    chmodSync(inBackup(b, id), 0o644);
    expect(read(inBackup(b, id))).toBe('the newer');
  });

  it('BAK-4.13: a preview that the drive can’t read is written again also when its copy of the video is damaged and shorter', async () => {
    const { h, clock, id, b, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    await backup(h, b);
    writeFileSync(inBackup(b, id), 'the ne');
    // It still says the same size and time as the one in the trash.
    for (const f of ['video.mp4', 'preview.mp4']) chmodSync(inBackup(b, id, f), 0o000);
    const n = await withTrashOf(h, clock, [older, newer]);
    expect((await restore(n, b)).notCopied).toMatchObject([{ id, file: 'video.mp4' }]);
    await n.api('POST', `/api/trash/${newer}/restore`);
    await backup(n, b);
    // What the backup wrote can be read again.
    expect([read(inBackup(b, id)), read(inBackup(b, id, 'preview.mp4'))]).toEqual([
      'the newer',
      'preview of the newer',
    ]);
  });

  it('BAK-4.13: when the drive can’t even say the size, the newest file in the trash is used', async () => {
    const { h, clock, id, b, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    await backup(h, b);
    rmSync(inBackup(b, id));
    // It's listed, but nothing more is known of it.
    symlinkSync(join(h.base, 'nowhere'), inBackup(b, id));
    const n = await withTrashOf(h, clock, [older, newer]);
    expect(await restore(n, b)).toEqual({ count: 2, method: 'database' });
    expect([inTrash(n, older), inTrash(n, newer)]).toEqual(['older', 'the newer']);
  });

  it('BAK-6.14: a trashed file that cannot be moved out of its video’s folder does not get to the drive that has the only copy of another one', async () => {
    const { h, clock, id, a, b, older } = await onTwoDrives();
    rmSync(h.ctx.paths.trashItemDir(older), { recursive: true });
    const newer = h.ctx.services.trash.trashFile(id);
    await backup(h, b);
    const n = await harness({ clock });
    closeTrash(n);
    await restore(n, b);
    expect(mine(n, id)).toBe('the newer');
    await backup(n, a);
    expect([read(inBackup(a, id)), read(inBackup(a, id, 'preview.mp4'))]).toEqual([
      'older',
      'preview of older',
    ]);
    // Put back, it's the video's file, and the next backup copies it like any other (BAK-2.1).
    chmodSync(n.ctx.paths.trash, 0o755);
    await n.api('POST', `/api/trash/${newer}/restore`);
    await backup(n, a);
    expect(read(inBackup(a, id))).toBe('the newer');
  });

  it('BAK-6.3: such a file still gets to a drive that has no file of its video, with its preview', async () => {
    const { h, clock, id, b } = await onTwoDrives();
    h.ctx.services.trash.trashFile(id);
    await backup(h, b);
    const n = await harness({ clock });
    closeTrash(n);
    await restore(n, b);
    const c = join(h.base, 'volumes', 'C');
    mkdirSync(c);
    for (let run = 1; run <= 2; run++) {
      await backup(n, c);
      expect([read(inBackup(c, id)), read(inBackup(c, id, 'preview.mp4'))]).toEqual([
        'the newer',
        'preview of the newer',
      ]);
    }
  });

  it('BAK-6.3: a copy that an earlier version left in the video’s own folder does not replace the drive’s copy of a newer file in the trash', async () => {
    const { h, id, b, older } = await onTwoDrives();
    h.ctx.services.trash.trashFile(id);
    await backup(h, b);
    // Restores before 1.15.0 could leave it there.
    writeFileSync(h.ctx.paths.videoFile(id), inTrash(h, older)!);
    await backup(h, b);
    expect(read(inBackup(b, id))).toBe('the newer');
  });

  // Earlier versions could leave such a copy. It passes for a newer download, but no file is lost by it.
  for (const method of ['database', 'sidecars'] as const)
    for (const reads of [true, false])
      it(`BAK-4.21: with a copy of an older file of the trash left in the video’s own folder, a restore loses no file (${method}, the drive ${reads ? 'can' : 'cannot'} read its copy)`, async () => {
        const { h, clock, id, b, older } = await onTwoDrives();
        h.ctx.services.trash.trashFile(id);
        await backup(h, b);
        if (method === 'sidecars') rmSync(join(b, BACKUP_DIR_NAME, 'library.sqlite'));
        const n = await withTrashOf(h, clock, [older]);
        mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
        writeFileSync(n.ctx.paths.videoFile(id), 'older');
        if (!reads) chmodSync(inBackup(b, id), 0o000);
        const result = await restore(n, b);
        expect(result.method).toBe(method);
        expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
        expect([mine(n, id), inTrash(n, older)]).toEqual(['older', 'older']);
        const files = n.ctx.services.trash.folders().map((folder) => inTrash(n, folder));
        expect(files.includes('the newer')).toBe(reads);
        // Or else it's still on the drive, and no backup writes over it.
        if (!reads) {
          expect(result.olderNotCopied).toMatchObject([{ id, file: 'video.mp4' }]);
          expect(n.ctx.services.settings.get('backupPath')).toBeNull();
          chmodSync(inBackup(b, id), 0o644);
          expect(read(inBackup(b, id))).toBe('the newer');
        }
      });

  it('BAK-4.21: the newer download stays the video’s, also when a backup that was cut short had copied it already', async () => {
    const { n, id, item, path } = await downloadedAfter({ trashHere: true });
    writeFileSync(inBackup(path, id), 'the newer');
    expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect([mine(n, id), inTrash(n, item)]).toEqual(['the newer', 'older']);
    expect((await trash(n)).map((t) => t.id)).toEqual([item]);
  });

  it('BAK-4.22: an item whose size is not known gets the drive’s file, also when it is not the newest', async () => {
    const { h, clock, id, a, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    h.ctx.db.run('UPDATE trash_items SET size = 0 WHERE id = ?', older);
    await backup(h, a);
    const n = await harness({ clock });
    await restore(n, a);
    expect((await trash(n)).map((t) => [t.id, t.size, t.fileMissing])).toEqual([
      [newer, 'the newer'.length, true],
      [older, 'older'.length, undefined],
    ]);
    expect(inTrash(n, older)).toBe('older');
  });

  it('BAK-4.22: when the file cannot be moved to the trash after the restore, it is still its own item’s', async () => {
    const { h, clock, id, a, older } = await onTwoDrives();
    const newer = h.ctx.services.trash.trashFile(id);
    await backup(h, a);
    const n = await harness({ clock });
    closeTrash(n);
    await restore(n, a);
    expect(mine(n, id)).toBe('older');
    const states = async () => (await trash(n)).map((t) => [t.id, t.fileMissing]);
    const right = [
      [newer, true],
      [older, undefined],
    ];
    expect(await states()).toEqual(right);
    await n.api('POST', `/api/trash/${newer}/restore`, undefined, 409);
    // The newer one waits for its own file, and doesn't take this one with it.
    clock.advanceDays(20);
    n.ctx.services.trash.purgeExpired();
    expect(mine(n, id)).toBe('older');
    chmodSync(n.ctx.paths.trash, 0o755);
    await n.api('POST', `/api/trash/${older}/restore`);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect([mine(n, id), (await trash(n)).map((t) => t.id)]).toEqual(['older', [newer]]);
  });

  for (const newest of ['a link only', 'downloaded again'] as const)
    it(`BAK-4.22: a file found in a trash folder without an item does not go to one that waits for another (the video is ${newest})`, async () => {
      const { h, clock, id, b, older } = await onTwoDrives();
      rmSync(h.ctx.paths.trashItemDir(older), { recursive: true });
      const newer = h.ctx.services.trash.trashFile(id);
      const kept = join(h.ctx.paths.trashItemDir(newer), 'video.mp4');
      h.ctx.db.run('DELETE FROM trash_items WHERE id = ?', newer);
      await backup(h, b);
      const n = await harness({ clock });
      mkdirSync(n.ctx.paths.trashItemDir(8), { recursive: true });
      const { atime, mtime } = statSync(inBackup(b, id));
      cpSync(kept, join(n.ctx.paths.trashItemDir(8), 'video.mp4'));
      utimesSync(join(n.ctx.paths.trashItemDir(8), 'video.mp4'), atime, mtime);
      chmodSync(inBackup(b, id), 0o000);
      if (newest === 'downloaded again') {
        mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
        writeFileSync(n.ctx.paths.videoFile(id), 'the newest of them');
      }
      expect(await restore(n, b)).toEqual({ count: 2, method: 'database' });
      const list = await trash(n);
      expect(list).toMatchObject([
        { id: 8, size: 'the newer'.length, daysLeft: 30 },
        { id: older, size: 'older'.length, fileMissing: true },
      ]);
      expect(list[0]).not.toHaveProperty('fileMissing');
      expect(inTrash(n, 8)).toBe('the newer');
    });

  it('BAK-4.22: an item whose size is not known gets the drive’s file', async () => {
    const { h, id, a, older } = await onTwoDrives();
    h.ctx.services.trash.trashFile(id);
    h.ctx.db.run('DELETE FROM trash_items WHERE id <> ?', older);
    h.ctx.db.run('UPDATE trash_items SET size = 0');
    await backup(h, a);
    const n = await harness();
    await restore(n, a);
    expect(await trash(n)).toMatchObject([{ id: older, size: 'older'.length }]);
    expect(inTrash(n, older)).toBe('older');
  });

  it('BAK-4.22, BAK-4.21: the drive’s file gets its own item also when the video has a newer download', async () => {
    const { h, clock, id, b, older } = await onTwoDrives();
    rmSync(h.ctx.paths.trashItemDir(older), { recursive: true });
    const newer = h.ctx.services.trash.trashFile(id);
    h.ctx.db.run('DELETE FROM trash_items WHERE id = ?', newer);
    await backup(h, b);
    const n = await harness({ clock });
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    writeFileSync(n.ctx.paths.videoFile(id), 'the newest of them');
    await restore(n, b);
    const list = await trash(n);
    expect(mine(n, id)).toBe('the newest of them');
    expect(list).toMatchObject([
      { size: 'the newer'.length, videoHasFile: true },
      { id: older, size: 'older'.length, fileMissing: true },
    ]);
    expect(inTrash(n, list[0]!.id)).toBe('the newer');
  });

  it('BAK-4.21: the older file gets a free place in the trash when another video’s file has its own', async () => {
    const { n, id, item, path } = await downloadedAfter({ trashHere: false });
    mkdirSync(n.ctx.paths.trashItemDir(item), { recursive: true });
    writeFileSync(join(n.ctx.paths.trashItemDir(item), 'video.mp4'), 'another video');
    await restore(n, path);
    const [listed] = await trash(n);
    expect(listed!.id).not.toBe(item);
    expect([mine(n, id), inTrash(n, listed!.id), inTrash(n, item)]).toEqual([
      'the newer',
      'older',
      'another video',
    ]);
  });

  it('BAK-4.21, BAK-4.16: the newer file is the video’s also when the older one is nowhere to be read, which the restore says', async () => {
    const { n, id, item, path } = await downloadedAfter({ trashHere: false });
    for (const f of ['video.mp4', 'preview.mp4']) chmodSync(inBackup(path, id, f), 0o000);
    const said = await restore(n, path);
    // Apart from the files that stay in the backup: the next one replaces these.
    expect(said.olderNotCopied).toMatchObject([{ id, file: 'video.mp4' }]);
    expect(said).not.toHaveProperty('notCopied');
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
    expect(mine(n, id)).toBe('the newer');
    // Its item says that the older one isn't on this Mac (CLP-4.6).
    expect(await trash(n)).toMatchObject([{ id: item, fileMissing: true }]);
    await backup(n, path);
    expect(read(inBackup(path, id))).toBe('the newer');
  });

  it('BAK-4.21: the newer file stays also when the older one in the trash of this Mac cannot be read', async () => {
    const { n, id, item, path } = await downloadedAfter({ trashHere: true });
    const older = join(n.ctx.paths.trashItemDir(item), 'video.mp4');
    chmodSync(older, 0o000);
    await restore(n, path);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(mine(n, id)).toBe('the newer');
    chmodSync(older, 0o644);
    expect(inTrash(n, item)).toBe('older');
  });

  const backupStatus = (h: Harness) => h.api<BackupStatus>('GET', '/api/backup');

  it('BAK-4.21, BAK-4.8: after a restore that could not read the older file, no backup starts until I choose a drive, and Settings says it until then', async () => {
    const { n, id, path } = await downloadedAfter({ trashHere: false });
    await n.api('PUT', '/api/backup/target', { path });
    chmodSync(inBackup(path, id), 0o000);
    const { olderNotCopied } = await restore(n, path);
    const notice = [{ id, title: 'older', file: 'video.mp4' }];
    expect(olderNotCopied).toEqual(notice);
    const tick = () => n.ctx.services.backup.tick();
    // Any page that asks later gets it too.
    expect(await backupStatus(n)).toMatchObject({ backupPath: null, olderNotCopied: notice });
    expect(await tick()).toBe(false);
    await n.api('POST', '/api/backup/run', undefined, 400);
    await n.api('PUT', '/api/backup/target', { path: null });
    await n.api('PUT', '/api/backup/target', { path: join(path, 'not there') }, 400);
    expect(await backupStatus(n)).toMatchObject({ backupPath: null, olderNotCopied: notice });
    expect(statSync(inBackup(path, id)).mode & 0o777).toBe(0);
    await n.api('PUT', '/api/backup/target', { path });
    expect(await backupStatus(n)).not.toHaveProperty('olderNotCopied');
    expect(await tick()).toBe(true);
    expect(read(inBackup(path, id))).toBe('the newer');
  });

  for (const unread of ['nothing', 'its preview'])
    it(`BAK-4.21, BAK-4.8: the drive stays chosen after a restore that could read the older file (it could not read ${unread})`, async () => {
      const { n, id, item, path } = await downloadedAfter({ trashHere: false });
      await n.api('PUT', '/api/backup/target', { path });
      if (unread === 'its preview') chmodSync(inBackup(path, id, 'preview.mp4'), 0o000);
      const said = await restore(n, path);
      expect(said).toEqual({ count: 2, method: 'database' });
      expect(inTrash(n, item)).toBe('older');
      const status = await backupStatus(n);
      expect(status.backupPath).toBe(path);
      expect(status).not.toHaveProperty('olderNotCopied');
      expect(await n.ctx.services.backup.tick()).toBe(true);
    });

  it('BAK-4.21: so does it with a backup of a version that did not know about missing files (before 1.5.0)', async () => {
    const { n, id, item, path } = await downloadedAfter({ trashHere: false });
    const db = new DatabaseSync(join(path, BACKUP_DIR_NAME, 'library.sqlite'));
    db.exec(`DROP TRIGGER video_file_found;
      ALTER TABLE videos DROP COLUMN file_missing;
      DELETE FROM schema_migrations WHERE version >= 8;`);
    db.close();
    expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect([mine(n, id), inTrash(n, item)]).toEqual(['the newer', 'older']);
  });

  it('BAK-4.21: the newer file without a preview gets a new one', async () => {
    const { n, id, path } = await downloadedAfter({ trashHere: true });
    rmSync(n.ctx.paths.preview(id));
    await restore(n, path);
    expect(existsSync(n.ctx.paths.preview(id))).toBe(false);
    expect((await n.api<QueueState>('GET', '/api/jobs')).jobs).toMatchObject([
      { type: 'preview', videoId: id, status: 'queued' },
    ]);
  });

  it('BAK-4.21, BAK-4.11: a restore that fails leaves both places as they were', async () => {
    const { n, id, item, path } = await downloadedAfter({ trashHere: false });
    const spy = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    spy.mockRestore();
    expect(mine(n, id)).toBe('the newer');
    expect(existsSync(n.ctx.paths.trashItemDir(item))).toBe(false);
    await restore(n, path);
    expect([mine(n, id), inTrash(n, item)]).toEqual(['the newer', 'older']);
  });
});
