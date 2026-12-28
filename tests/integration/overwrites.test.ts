// Two files of one video: neither is ever written over by the other (CLP-4.11, BAK-4.21).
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
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import { createBackupService } from '../../src/server/services/backup.ts';
import type {
  BackupStatus,
  QueueState,
  RestoreResult,
  TrashItem,
  VideoDetail,
} from '../../src/shared/types.ts';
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

const HOUR = 60 * 60 * 1000;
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
  async function downloadedAfter(opts: { trashHere: boolean; clock?: FakeClock }) {
    const h = await harness();
    const id = local(h, 'older');
    local(h, 'fine');
    const path = join(h.base, 'volumes', 'Backup');
    mkdirSync(path, { recursive: true });
    await backup(h, path);
    const item = h.ctx.services.trash.trashFile(id);
    await backup(h, path);
    expect(read(inBackup(path, id))).toBe('older');
    const n = await harness(opts.clock ? { clock: opts.clock } : {});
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
    expect(said.olderNotCopied).toMatchObject([
      { id, file: 'video.mp4' },
      { id, file: 'preview.mp4' },
    ]);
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

  describe('BAK-4.21: after a restore whose drive cannot read the older file, backups there wait', () => {
    async function restored(opts: { unreadable: boolean; choose?: boolean }) {
      const clock = new FakeClock(new Date().toISOString());
      const { n, id, path } = await downloadedAfter({ trashHere: false, clock });
      if (opts.choose !== false) await n.api('PUT', '/api/backup/target', { path });
      if (opts.unreadable) chmodSync(inBackup(path, id), 0o000);
      const said = await restore(n, path);
      expect(!!said.olderNotCopied).toBe(opts.unreadable);
      const replaced = () => (statSync(inBackup(path, id)).mode & 0o777) !== 0;
      return { n, id, path, clock, replaced, tick: () => n.ctx.services.backup.tick() };
    }

    it('BAK-4.21: for 24 hours, also when the app starts again', async () => {
      const { clock, replaced, tick, n } = await restored({ unreadable: true });
      expect(await tick()).toBe(false);
      clock.advanceMs(23 * HOUR);
      expect(await tick()).toBe(false);
      // What the app knows after a start is what the database has.
      n.ctx.services.backup = createBackupService(n.ctx);
      expect(await n.ctx.services.backup.tick()).toBe(false);
      expect(replaced()).toBe(false);
      clock.advanceMs(2 * HOUR);
      expect(await n.ctx.services.backup.tick()).toBe(true);
      expect(replaced()).toBe(true);
    });

    it('BAK-4.21: also when the drive is plugged in again, or is not there yet when the app starts', async () => {
      const { n, path, clock, replaced, tick } = await restored({ unreadable: true });
      for (const start of [false, true]) {
        if (start) n.ctx.services.backup = createBackupService(n.ctx);
        renameSync(path, `${path} away`);
        expect(await tick()).toBe(false);
        renameSync(`${path} away`, path);
        expect(await tick()).toBe(false);
      }
      expect(replaced()).toBe(false);
      clock.advanceMs(25 * HOUR);
      expect(await tick()).toBe(true);
    });

    for (const what of ['backup-manifest.json', 'the folder of the backup'])
      it(`BAK-4.21: also when the drive fails to read ${what} at a check`, async () => {
        const { path, replaced, tick } = await restored({ unreadable: true });
        const root = join(path, BACKUP_DIR_NAME);
        const unread = what === 'backup-manifest.json' ? join(root, what) : root;
        const { mode } = statSync(unread);
        chmodSync(unread, 0o000);
        try {
          expect(await tick()).toBe(false);
        } finally {
          chmodSync(unread, mode);
        }
        expect(await tick()).toBe(false);
        expect(replaced()).toBe(false);
      });

    it('BAK-4.21: "Back up now" does not wait, and then backups start by themselves as always', async () => {
      const { n, path, clock, replaced, tick } = await restored({ unreadable: true });
      expect(await tick()).toBe(false);
      await backup(n, path);
      expect(replaced()).toBe(true);
      expect(await tick()).toBe(true); // the drive was just chosen again
      expect(await tick()).toBe(false);
      clock.advanceMs(25 * HOUR);
      expect(await tick()).toBe(true);
    });

    it('BAK-4.21: a drive chosen after the restore waits too, and another drive does not', async () => {
      const { n, path, replaced, tick } = await restored({ unreadable: true, choose: false });
      expect((await n.api<BackupStatus>('GET', '/api/backup')).backupPath).toBeNull();
      const other = join(n.base, 'volumes', 'Other');
      mkdirSync(other, { recursive: true });
      await n.api('PUT', '/api/backup/target', { path: other });
      expect(await tick()).toBe(true);
      await n.api('PUT', '/api/backup/target', { path });
      expect(await tick()).toBe(false);
      expect(replaced()).toBe(false);
    });

    for (const chosen of [true, false])
      it(`BAK-4.21, BAK-6.11: another drive that cannot be read does not wait, so its failed backup shows (the first drive ${chosen ? 'was' : 'was not'} chosen)`, async () => {
        const { n, path, tick } = await restored({ unreadable: true, choose: chosen });
        const other = join(n.base, 'volumes', 'Other');
        cpSync(join(path, BACKUP_DIR_NAME, 'backup-manifest.json'), join(other, 'copy.json'));
        mkdirSync(join(other, BACKUP_DIR_NAME));
        renameSync(join(other, 'copy.json'), join(other, BACKUP_DIR_NAME, 'backup-manifest.json'));
        chmodSync(join(other, BACKUP_DIR_NAME, 'backup-manifest.json'), 0o000);
        await n.api('PUT', '/api/backup/target', { path: other });
        expect(await tick()).toBe(true);
        const { lastRun } = await n.api<BackupStatus>('GET', '/api/backup');
        expect(lastRun).toMatchObject({ status: 'error', trigger: 'auto' });
      });

    it('BAK-4.21: the drive waits under another name too, also when it then fails to be read', async () => {
      const { n, path, tick } = await restored({ unreadable: true });
      const renamed = `${path} renamed`;
      renameSync(path, renamed);
      await n.api('PUT', '/api/backup/target', { path: renamed });
      expect(await tick()).toBe(false);
      chmodSync(join(renamed, BACKUP_DIR_NAME, 'backup-manifest.json'), 0o000);
      expect(await tick()).toBe(false);
    });

    it('BAK-4.21: a backup to another drive in the same place does not end the wait', async () => {
      const { n, path, replaced, tick } = await restored({ unreadable: true });
      renameSync(path, `${path} away`);
      mkdirSync(path);
      expect(await tick()).toBe(true);
      renameSync(path, `${path} other`);
      renameSync(`${path} away`, path);
      expect(await tick()).toBe(false);
      await n.api('PUT', '/api/backup/target', { path });
      expect(await tick()).toBe(false);
      expect(replaced()).toBe(false);
    });

    it('BAK-4.21, BAK-6.11: once a backup worked there, a drive that cannot be read does not wait any more', async () => {
      const { n, path, tick } = await restored({ unreadable: true });
      await backup(n, path);
      chmodSync(join(path, BACKUP_DIR_NAME, 'backup-manifest.json'), 0o000);
      expect(await tick()).toBe(true);
      const { lastRun } = await n.api<BackupStatus>('GET', '/api/backup');
      expect(lastRun).toMatchObject({ status: 'error', trigger: 'auto' });
    });

    it('BAK-4.21: no other restore makes them wait', async () => {
      const { tick } = await restored({ unreadable: false });
      expect(await tick()).toBe(true);
    });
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
