// A backup drive that fails to read some files: what a restore brings back (BAK-4.13 to BAK-4.19), and that the next
// backups leave those files alone (BAK-6.14).
import { execFile } from 'node:child_process';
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
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import { copyFromDrive } from '../../src/server/services/drive-copy.ts';
import type { NewVideo } from '../../src/server/services/video-rows.ts';
import {
  FILE_NOT_RESTORED,
  type BackupStatus,
  type RestoreResult,
  type VideoDetail,
} from '../../src/shared/types.ts';
import { makeVideo, V } from '../helpers/fixtures.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';

const run = promisify(execFile);
const open: Harness[] = [];
async function harness(opts: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness(opts);
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const root = (path: string) => join(path, BACKUP_DIR_NAME);
const inBackup = (path: string, id: string, file: string) => join(root(path), 'videos', id, file);
const detail = (h: Harness, id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const restore = (h: Harness, from: string) =>
  h.api<RestoreResult>('POST', '/api/backup/restore', { from });
const status = (h: Harness) => h.api<BackupStatus>('GET', '/api/backup');
const jobs = (h: Harness) =>
  h.ctx.db.all<{ type: string; video_id: string }>('SELECT type, video_id FROM jobs ORDER BY id');

function drive(h: Harness, name = 'Backup'): string {
  const path = join(h.base, 'volumes', name);
  mkdirSync(path, { recursive: true });
  return path;
}
async function backup(h: Harness, path: string) {
  await h.api('PUT', '/api/backup/target', { path });
  return (await h.api<{ result: { copied: number; removed: number } }>('POST', '/api/backup/run'))
    .result;
}
/** A video with its three files, which only have their name as content. */
function local(h: Harness, title: string, fields: Partial<NewVideo> = {}): string {
  const id = makeVideo(h, title, {
    kind: 'local',
    status: 'ready',
    has_file: 1,
    file_size: 9,
    duration_ms: 60_000,
    thumb_version: 1,
    thumb_time_ms: 20_000,
    preview_version: 1,
    ...fields,
  });
  mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
  for (const f of ['video.mp4', 'thumb.jpg', 'preview.mp4'])
    writeFileSync(join(h.ctx.paths.videoDir(id), f), f);
  return id;
}
/** The drive lists the file but fails to read it. Returns the repair. */
function unreadable(file: string): () => void {
  chmodSync(file, 0o000);
  return () => chmodSync(file, 0o644);
}
/** The drive fails even to say what the file is. */
function broken(file: string): () => void {
  const content = readFileSync(file);
  rmSync(file);
  symlinkSync(file, file); // points to itself
  return () => {
    rmSync(file);
    writeFileSync(file, content);
  };
}
const URL = 'https://www.youtube.com/watch?v=abcdefghijk';

describe('a restore from a drive that fails to read some files', () => {
  for (const method of ['database', 'sidecars'] as const) {
    it(`BAK-4.13, BAK-4.15, BAK-4.16, BAK-4.17: everything else is restored, and the files are named (${method})`, async () => {
      const h = await harness();
      const lost = local(h, 'Lost', { source_url: URL, notes: 'Frame', thumb_version: 3 });
      const bare = local(h, 'Bare');
      const link = makeVideo(h, 'Link', { source_url: URL, thumb_version: 1 });
      mkdirSync(h.ctx.paths.videoDir(link), { recursive: true });
      writeFileSync(h.ctx.paths.thumb(link), 'thumb.jpg');
      const fine = local(h, 'Fine');
      await h.api('PUT', `/api/videos/${lost}/categories`, { valueIds: [V.lindy] });
      await h.api('PUT', `/api/videos/${lost}/tags`, { tags: ['turns'] });
      await h.api('POST', `/api/videos/${lost}/markers`, { timeMs: 42_000, label: 'Kick' });
      await h.api('POST', `/api/videos/${lost}/loops`, { name: 'A', startMs: 1000, endMs: 9000 });
      h.ctx.services.practice.write([fine, lost]);
      const path = drive(h);
      await backup(h, path);
      const before = await detail(h, lost);
      unreadable(inBackup(path, lost, 'video.mp4'));
      unreadable(inBackup(path, bare, 'thumb.jpg'));
      broken(inBackup(path, bare, 'preview.mp4'));
      unreadable(inBackup(path, link, 'thumb.jpg'));
      if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));

      const n = await harness();
      const warn = vi.spyOn(n.ctx.log, 'warn');
      const r = await restore(n, path);
      expect(r).toMatchObject({ count: 4, method });
      const named = [
        { id: lost, title: 'Lost', file: 'video.mp4' },
        { id: bare, title: 'Bare', file: 'preview.mp4' },
        { id: bare, title: 'Bare', file: 'thumb.jpg' },
        { id: link, title: 'Link', file: 'thumb.jpg' },
      ];
      const byName = (a: { id: string; file: string }, b: { id: string; file: string }) =>
        `${a.id}${a.file}`.localeCompare(`${b.id}${b.file}`);
      expect([...r.notCopied!].sort(byName)).toEqual([...named].sort(byName));
      const logged = JSON.stringify(warn.mock.calls);
      for (const f of named) expect(logged).toContain(`videos/${f.id}/${f.file}`);

      const v = await detail(n, lost);
      expect(v).toMatchObject({
        kind: 'local',
        status: 'error',
        error: FILE_NOT_RESTORED,
        videoUrl: null,
        previewUrl: null,
        notes: 'Frame',
        tags: ['turns'],
        practicePosition: 2,
      });
      expect(v.thumbUrl).not.toBeNull();
      expect(v.categories.map((c) => c.valueId)).toEqual(before.categories.map((c) => c.valueId));
      expect(v.markers).toMatchObject([{ timeMs: 42_000, label: 'Kick' }]);
      expect(v.loops).toMatchObject([{ name: 'A', startMs: 1000, endMs: 9000 }]);
      expect(readdirSync(n.ctx.paths.videoDir(lost)).sort()).toEqual([
        'preview.mp4',
        'thumb.jpg',
        'video.json',
      ]);
      expect(await detail(n, bare)).toMatchObject({
        status: 'ready',
        error: null,
        thumbUrl: null,
        previewUrl: null,
      });
      expect(await detail(n, link)).toMatchObject({ status: 'linked', thumbUrl: null });
      expect(await detail(n, fine)).toMatchObject({ status: 'ready', practicePosition: 1 });
      expect(readFileSync(n.ctx.paths.videoFile(fine), 'utf8')).toBe('video.mp4');
      // Only the video that has its file can have its pictures made again.
      expect(jobs(n)).toEqual([{ type: 'preview', video_id: bare }]);
    });
  }

  it('BAK-4.13, BAK-4.14: a file is read a second time, and only counts as unreadable if the drive still answers', async () => {
    const h = await harness();
    const src = join(h.base, 'src.mp4');
    const dest = join(h.base, 'dest.mp4');
    writeFileSync(src, 'video');
    const repair = unreadable(src);
    expect(copyFromDrive(src, dest, () => true)).toBe(false);
    expect(existsSync(dest)).toBe(false);
    expect(() => copyFromDrive(src, dest, () => false)).toThrow('EACCES');
    let asked = 0;
    expect(() => copyFromDrive(src, dest, () => ++asked === 1)).toThrow('EACCES');
    // It can be read by the second time.
    const answers = () => {
      repair();
      return true;
    };
    expect(copyFromDrive(src, dest, answers)).toBe(true);
    expect(readFileSync(dest, 'utf8')).toBe('video');
    // What was already there stays whole when the new one can't be read.
    unreadable(src);
    expect(copyFromDrive(src, dest, () => true)).toBe(false);
    expect(readFileSync(dest, 'utf8')).toBe('video');
    expect(readdirSync(h.base).filter((f) => f.includes('.partial'))).toEqual([]);
  });

  it('BAK-4.13: a file that is still in the library’s folder, from before its database was lost, is used and never removed', async () => {
    const h = await harness();
    const id = local(h, 'A');
    const path = drive(h);
    await backup(h, path);
    const bad = inBackup(path, id, 'video.mp4');
    for (const f of [bad, h.ctx.paths.videoFile(id)]) utimesSync(f, 1_750_000_000, 1_750_000_000);
    unreadable(bad);
    const n = await harness();
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    cpSync(h.ctx.paths.videoFile(id), n.ctx.paths.videoFile(id), { preserveTimestamps: true });
    const warn = vi.spyOn(n.ctx.log, 'warn');
    expect(await restore(n, path)).toEqual({ count: 1, method: 'database' });
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
    expect(await detail(n, id)).toMatchObject({ status: 'ready', error: null });
    // The drive's copy is a bad one, though it looks the same: it's named in the log, and the next backup replaces it.
    expect(JSON.stringify(warn.mock.calls)).toContain(`videos/${id}/video.mp4`);
    await backup(n, path);
    expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
  });

  it('BAK-4.3: a video that arrives while the restore asks for the drive’s format still refuses it', async () => {
    const h = await harness();
    local(h, 'Backed up');
    const path = drive(h);
    await backup(h, path);
    const n = await harness();
    let arrived = '';
    // An upload from a phone that finishes, or an Inbox scan: the queues are stopped, these aren't.
    vi.spyOn(n.system, 'isFat32').mockImplementation(() => {
      arrived = local(n, 'Arrived');
      return Promise.resolve(false);
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('empty library');
    expect(arrived).not.toBe('');
    expect(n.ctx.db.all<{ id: string }>('SELECT id FROM videos').map((v) => v.id)).toEqual([
      arrived,
    ]);
  });

  it('BAK-4.14, BAK-4.11: an unplugged drive, a Mac that cannot write, or no video at all fails, and leaves the library empty', async () => {
    const h = await harness();
    const ids = [local(h, 'A'), local(h, 'B'), local(h, 'C')].sort();
    const path = drive(h);
    await backup(h, path);
    const n = await harness();
    const empty = () => {
      expect(n.ctx.db.all('SELECT id FROM videos')).toEqual([]);
      expect(jobs(n)).toEqual([]);
    };
    const { paths } = n.ctx;

    // Unplugged at the second video.
    const videoDir = paths.videoDir.bind(paths);
    const away = `${path}-away`;
    paths.videoDir = (id) => {
      if (id === ids[1] && existsSync(path)) renameSync(path, away);
      return videoDir(id);
    };
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('ENOENT');
    paths.videoDir = videoDir;
    renameSync(away, path);
    empty();
    expect(readdirSync(paths.videos)).toEqual([]);

    // The Mac can't write one copy: something is in its place.
    const inTheWay = join(paths.videoDir(ids[1]!), 'video.mp4');
    mkdirSync(inTheWay, { recursive: true });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow();
    empty();
    expect(statSync(inTheWay).isDirectory()).toBe(true);
    rmSync(paths.videoDir(ids[1]!), { recursive: true });

    // Another drive in its place: its manifest can be read, and says something else.
    const manifest = join(root(path), 'backup-manifest.json');
    const said = readFileSync(manifest, 'utf8');
    const repairOne = unreadable(inBackup(path, ids[1]!, 'video.mp4'));
    paths.videoDir = (id) => {
      if (id === ids[1])
        writeFileSync(manifest, said.replace('"videoCount": 3', '"videoCount": 9'));
      return videoDir(id);
    };
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('EACCES');
    paths.videoDir = videoDir;
    writeFileSync(manifest, said);
    repairOne();
    empty();

    // Not one video can be read, though the drive answers.
    const repairs = ids.map((id) => unreadable(inBackup(path, id, 'video.mp4')));
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('can be read');
    empty();
    expect(readdirSync(paths.videos)).toEqual([]);

    // Each time, the backup is as it was: the restore works once the cause is gone.
    for (const repair of repairs) repair();
    expect(await restore(n, path)).toEqual({ count: 3, method: 'database' });
  });

  it('BAK-4.15: the restore script names the files too', async () => {
    const h = await harness();
    const lost = local(h, 'Lost');
    local(h, 'Fine');
    const path = drive(h);
    await backup(h, path);
    unreadable(inBackup(path, lost, 'video.mp4'));
    const { stdout } = await run(
      process.execPath,
      ['scripts/restore.ts', '--from', path, '--to', join(h.base, 'new-library')],
      { env: { ...process.env, DL_TEST: '1' } },
    );
    expect(stdout).toContain('Restored 2 videos');
    expect(stdout).toContain(`videos/${lost}/video.mp4`);
  });

  it('BAK-4.16, BAK-6.14: a video downloaded again plays with its details, and the next backup takes its new file', async () => {
    const h = await harness();
    const lost = local(h, 'Lost', { source_url: URL, source_site: 'youtube', notes: 'Frame' });
    local(h, 'Fine');
    await h.api('POST', `/api/videos/${lost}/markers`, { timeMs: 500, label: 'Kick' });
    await h.api('POST', `/api/videos/${lost}/loops`, { name: 'A', startMs: 200, endMs: 900 });
    const path = drive(h);
    await backup(h, path);
    const old = inBackup(path, lost, 'video.mp4');
    unreadable(old);

    const n = await harness();
    await restore(n, path);
    n.startQueue();
    // A download that fails leaves the page as it was, from there and from the Queue.
    n.downloader.failNextDownload(URL);
    await n.api('POST', `/api/videos/${lost}/download`);
    await n.drain();
    const missing = { kind: 'local', status: 'error', error: FILE_NOT_RESTORED };
    expect(await detail(n, lost)).toMatchObject(missing);
    const failed = n.ctx.db.get<{ id: number; error: string }>(
      "SELECT id, error FROM jobs WHERE status = 'error'",
    )!;
    expect(failed.error).not.toBe(FILE_NOT_RESTORED); // the Queue says what went wrong
    n.downloader.failNextDownload(URL);
    await n.api('POST', `/api/jobs/${failed.id}/retry`);
    await n.drain();
    expect(await detail(n, lost)).toMatchObject(missing);
    await n.api('POST', `/api/videos/${lost}/download`);
    await n.drain();
    const v = await detail(n, lost);
    expect(v).toMatchObject({ status: 'ready', error: null, notes: 'Frame' });
    expect(v.videoUrl).not.toBeNull();
    expect(v.markers).toMatchObject([{ timeMs: 500, label: 'Kick' }]);
    expect(v.loops).toMatchObject([{ name: 'A', startMs: 200, endMs: 900 }]);
    await backup(n, path);
    expect(readFileSync(old).equals(readFileSync(n.ctx.paths.videoFile(lost)))).toBe(true);
  });

  it('BAK-4.17, BAK-6.14: a missing thumbnail and preview are made again at the same moment, and reach the backup', async () => {
    const h = await harness({ startQueue: true });
    const id = await importTestVideo(h, 'pictures', { seconds: 4 });
    const short = await importTestVideo(h, 'short', { seconds: 1 }); // shorter than the shortest preview
    await h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: 3000 });
    h.ctx.services.processing.setPreview(id, 1000, 2000);
    await h.drain();
    const path = drive(h);
    await backup(h, path);
    const old = await detail(h, id);
    const files = [id, short].flatMap((v) =>
      ['thumb.jpg', 'preview.mp4'].map((f) => inBackup(path, v, f)),
    );
    for (const f of files) {
      utimesSync(f, 1_750_000_000, 1_750_000_000); // the new ones are as big, and not made in the same second
      unreadable(f);
    }

    const n = await harness();
    const frame = vi.spyOn(n.ctx.adapters.media, 'extractFrame');
    const preview = vi.spyOn(n.ctx.adapters.media, 'makePreview');
    await restore(n, path);
    // 0 is "no picture" for the previous release too, which only ever adds 1 (docs/process.md § 9).
    expect(
      n.ctx.db.all('SELECT DISTINCT thumb_version AS t, preview_version AS p FROM videos'),
    ).toEqual([{ t: 0, p: 0 }]);
    n.startQueue();
    await n.drain();
    const v = await detail(n, id);
    expect(v.thumbUrl).not.toBeNull();
    expect(v.previewUrl).not.toBeNull();
    // Browsers keep each address for good: the new pictures have one that was never used before.
    const version = (url: string | null) => Number(url!.split('?v=')[1]);
    expect(version(v.thumbUrl)).toBeGreaterThan(version(old.thumbUrl));
    expect(version(v.previewUrl)).toBeGreaterThan(version(old.previewUrl));
    const s = await detail(n, short);
    const frames = frame.mock.calls.map((c) => [c[0], c[1]]);
    expect(frames).toHaveLength(2);
    expect(frames).toContainEqual([n.ctx.paths.videoFile(id), 3000]);
    expect(frames).toContainEqual([n.ctx.paths.videoFile(short), s.thumbTimeMs]);
    const windows = preview.mock.calls.map((c) => [c[0], c[2], c[3]]);
    expect(windows).toHaveLength(2);
    expect(windows).toContainEqual([n.ctx.paths.videoFile(id), 1000, 2000]);
    expect(windows).toContainEqual([n.ctx.paths.videoFile(short), 0, s.durationMs]);
    expect(s).toMatchObject({ status: 'ready', error: null });
    expect(s.previewUrl).not.toBeNull();
    await backup(n, path);
    for (const f of files) expect(readFileSync(f).length).toBeGreaterThan(0);
  });

  it('BAK-4.18: a later restore gives a video its file back when it can be read by then', async () => {
    const h = await harness();
    const lost = local(h, 'Lost');
    const fine = local(h, 'Fine');
    const link = makeVideo(h, 'Link', { source_url: URL, thumb_version: 1 });
    mkdirSync(h.ctx.paths.videoDir(link), { recursive: true });
    writeFileSync(h.ctx.paths.thumb(link), 'thumb.jpg');
    const path = drive(h);
    await backup(h, path);
    const repairs = [
      inBackup(path, lost, 'video.mp4'),
      inBackup(path, lost, 'thumb.jpg'),
      inBackup(path, link, 'thumb.jpg'),
      inBackup(path, fine, 'preview.mp4'),
    ].map(unreadable);
    const first = await harness();
    await restore(first, path);
    expect(jobs(first).map((j) => j.video_id)).toEqual([fine]); // nothing to make the lost one's pictures from
    await backup(first, path); // its database says that the video has no file
    // Still not readable: it stays missing.
    const second = await harness();
    expect((await restore(second, path)).notCopied).toHaveLength(4);
    expect(await detail(second, lost)).toMatchObject({
      status: 'error',
      error: FILE_NOT_RESTORED,
      thumbUrl: null, // BAK-4.17: there's no video to make it from
    });
    expect(jobs(second).map((j) => j.video_id)).toEqual([fine]);
    for (const repair of repairs) repair();
    for (const method of ['database', 'sidecars']) {
      if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));
      const n = await harness();
      const r = await restore(n, path);
      expect(r).toEqual({ count: 3, method });
      const v = await detail(n, lost);
      expect(v).toMatchObject({ kind: 'local', status: 'ready', error: null });
      expect(v.videoUrl).not.toBeNull();
      expect(v.thumbUrl).not.toBeNull();
      expect(readFileSync(n.ctx.paths.videoFile(lost), 'utf8')).toBe('video.mp4');
      expect((await detail(n, link)).thumbUrl).not.toBeNull();
      const f = await detail(n, fine);
      expect(f.status).toBe('ready');
      expect(f.previewUrl).not.toBeNull();
      expect(jobs(n)).toEqual([]);
    }
  });

  for (const method of ['database', 'sidecars'] as const)
    it(`BAK-4.18: also a video that was made a link while its file was missing (${method})`, async () => {
      const h = await harness();
      const id = local(h, 'Lost', { source_url: URL });
      const kept = local(h, 'Kept as a link', { source_url: URL });
      local(h, 'Fine');
      const path = drive(h);
      await backup(h, path);
      const repair = unreadable(inBackup(path, id, 'video.mp4'));
      const first = await harness();
      await restore(first, path);
      first.ctx.services.videos.patch(id, { kind: 'linked', status: 'linked', error: null });
      first.ctx.services.trash.trashFile(kept);
      await backup(first, path);
      repair();
      if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));
      const n = await harness();
      expect((await restore(n, path)).method).toBe(method);
      expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      expect((await detail(n, id)).videoUrl).not.toBeNull();
      // Not one that I kept as a link myself, whose file is still in the backup until it leaves the trash.
      expect(await detail(n, kept)).toMatchObject({ kind: 'linked', videoUrl: null });
      expect(n.ctx.services.trash.list().map((i) => i.videoId)).toEqual([kept]);
    });

  it('BAK-4.16: what was wrong with the download of such a video never hides that its file is missing', async () => {
    const h = await harness();
    const a = local(h, 'Downloading', { source_url: URL });
    const b = local(h, 'Shrinking', { source_url: `${URL}2` });
    local(h, 'Fine');
    const path = drive(h);
    await backup(h, path);
    for (const id of [a, b]) unreadable(inBackup(path, id, 'video.mp4'));
    const first = await harness();
    await restore(first, path);
    // Both are being downloaded again while a backup runs, to a drive that never had their files.
    first.ctx.services.videos.patch(a, { status: 'pending', error: null });
    first.ctx.services.videos.patch(b, { status: 'processing', error: null });
    const other = drive(h, 'Other');
    await backup(first, other);
    const n = await harness();
    n.downloader.failNextDownload(URL);
    await restore(n, other);
    n.startQueue();
    await n.drain();
    const missing = { kind: 'local', status: 'error', error: FILE_NOT_RESTORED };
    expect(await detail(n, a)).toMatchObject(missing);
    expect(await detail(n, b)).toMatchObject(missing);

    // A new download takes the place of the one that failed: retrying that one later could only do harm.
    vi.spyOn(n.ctx.adapters.media, 'transcode').mockRejectedValueOnce(new Error('disk full'));
    await n.api('POST', `/api/videos/${a}/download`);
    await n.drain();
    expect(await detail(n, a)).toMatchObject(missing);
    const failed = () =>
      n.ctx.db.all<{ type: string }>(
        "SELECT type FROM jobs WHERE status = 'error' AND video_id = ?",
        a,
      );
    expect(failed().map((j) => j.type)).toEqual(['transcode']);
    await n.api('POST', `/api/videos/${a}/download`);
    await n.drain();
    expect(await detail(n, a)).toMatchObject({ status: 'ready', error: null });
    expect(failed()).toEqual([]);
  });

  it('BAK-4.16, BAK-6.14: a library rebuilt from a drive that never had the file knows that it is missing', async () => {
    const h = await harness();
    const lost = local(h, 'Lost', { source_url: URL });
    const clip = local(h, 'Clip', { source_url: URL, parent_id: lost });
    local(h, 'Fine');
    const path = drive(h);
    await backup(h, path);
    const repairs = [lost, clip].map((id) => unreadable(inBackup(path, id, 'video.mp4')));
    const first = await harness();
    await restore(first, path);
    const other = drive(h, 'Other');
    await backup(first, other);
    rmSync(join(root(other), 'library.sqlite'));
    const n = await harness();
    // This library gave the file up once, before all its videos were deleted.
    n.ctx.db.run("INSERT INTO purged_files (video_id, purged_at) VALUES (?, '2026-01-01')", lost);
    expect((await restore(n, other)).method).toBe('sidecars');
    for (const id of [lost, clip])
      expect(await detail(n, id)).toMatchObject({
        kind: 'local',
        status: 'error',
        error: FILE_NOT_RESTORED,
      });
    expect((await backup(n, path)).removed).toBe(0);
    for (const repair of repairs) repair();
    expect(readFileSync(inBackup(path, lost, 'video.mp4'), 'utf8')).toBe('video.mp4');
  });

  it('BAK-4.19: with a usable database, a video.json that cannot be read is written again, here and in the backup', async () => {
    const h = await harness();
    const a = local(h, 'A', { notes: 'Frame' });
    const b = local(h, 'B');
    const path = drive(h);
    await backup(h, path);
    const good = JSON.parse(readFileSync(inBackup(path, a, 'video.json'), 'utf8')) as object;
    unreadable(inBackup(path, a, 'video.json'));
    broken(inBackup(path, b, 'video.json'));
    const n = await harness();
    expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
    expect(JSON.parse(readFileSync(n.ctx.paths.sidecar(a), 'utf8'))).toEqual(good);
    await backup(n, path);
    expect(JSON.parse(readFileSync(inBackup(path, a, 'video.json'), 'utf8'))).toEqual(good);
    expect(readFileSync(inBackup(path, b, 'video.json'), 'utf8')).toContain('"title": "B"');
  });
});

describe('the next backups', () => {
  it('BAK-6.14: leave the files the library is missing as they are, on every drive', async () => {
    const h = await harness();
    const lost = local(h, 'Lost', { source_url: URL });
    const link = makeVideo(h, 'Link', { source_url: URL, thumb_version: 1 });
    mkdirSync(h.ctx.paths.videoDir(link), { recursive: true });
    writeFileSync(h.ctx.paths.thumb(link), 'thumb.jpg');
    local(h, 'Fine');
    const path = drive(h);
    const other = drive(h, 'Other'); // with good copies, older than the backup restored
    await backup(h, other);
    await backup(h, path);
    const files: [string, string][] = [
      [lost, 'video.mp4'],
      [lost, 'thumb.jpg'],
      [lost, 'preview.mp4'],
      [link, 'thumb.jpg'],
    ];
    const repairs = files.map(([id, f]) => unreadable(inBackup(path, id, f)));
    const times = files.map(([id, f]) => statSync(inBackup(path, id, f)).mtimeMs);

    const n = await harness();
    await restore(n, path);
    for (const p of [path, other, path]) {
      expect((await backup(n, p)).removed).toBe(0);
      expect((await status(n)).lastRun?.status).toBe('ok');
    }
    expect(files.map(([id, f]) => statSync(inBackup(path, id, f)).mtimeMs)).toEqual(times);
    for (const repair of repairs) repair();
    for (const p of [path, other])
      for (const [id, f] of files) expect(readFileSync(inBackup(p, id, f), 'utf8')).toBe(f);

    // Deleted for good: gone from the backup, like any other video.
    n.ctx.services.trash.trashVideo(lost, 'deleted');
    n.ctx.services.trash.emptyNow();
    expect((await backup(n, path)).removed).toBe(1);
    expect(existsSync(inBackup(path, lost, 'video.mp4'))).toBe(false);
  });

  it('BAK-6.14: a video that becomes a link in any other way does not lose its file in the backup', async () => {
    const h = await harness();
    const asLink = local(h, 'Added as a link', { source_url: URL });
    const inTrash = local(h, 'In the trash', { source_url: URL });
    const rebuilt = local(h, 'Rebuilt', { source_url: URL });
    local(h, 'Fine');
    h.ctx.services.trash.trashFile(inTrash);
    const path = drive(h);
    await backup(h, path);
    // Kept as a link after a backup, so its file is there and its trash entry in the database.
    cpSync(inBackup(path, asLink, 'video.mp4'), inBackup(path, inTrash, 'video.mp4'));
    const ids = [asLink, inTrash, rebuilt];
    const repairs = ids.map((id) => unreadable(inBackup(path, id, 'video.mp4')));

    const n = await harness();
    await restore(n, path);
    // "Add as link" in a collection takes it for a failed download.
    n.ctx.services.videos.patch(asLink, { kind: 'linked', status: 'linked', error: null });
    expect(n.ctx.services.trash.list()).toMatchObject([{ videoId: inTrash, fileMissing: true }]);
    expect((await backup(n, path)).removed).toBe(0);

    // A drive that never had the files, and a library rebuilt from its video.json files: the first drive keeps them.
    const other = drive(h, 'Other');
    await backup(n, other);
    rmSync(join(root(other), 'library.sqlite'));
    const again = await harness();
    expect((await restore(again, other)).method).toBe('sidecars');
    expect((await backup(again, path)).removed).toBe(0);
    for (const repair of repairs) repair();
    for (const id of ids)
      expect(readFileSync(inBackup(path, id, 'video.mp4'), 'utf8')).toBe('video.mp4');
  });

  /** Downloads a video kept as a link again. The file it had stays in the trash. */
  function downloadAgain(h: Harness, id: string): void {
    mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
    writeFileSync(h.ctx.paths.videoFile(id), 'downloaded again');
    h.ctx.services.videos.patch(id, { kind: 'local', status: 'ready', has_file: 1 });
  }

  it('BAK-6.14: an older file of the video that leaves the trash does not give up the one a restore could not read', async () => {
    const h = await harness();
    const id = local(h, 'Again', { source_url: URL });
    local(h, 'Fine');
    h.ctx.services.trash.trashFile(id);
    downloadAgain(h, id);
    const path = drive(h);
    await backup(h, path);
    const file = inBackup(path, id, 'video.mp4');
    const repair = unreadable(file);
    for (const asLink of [false, true]) {
      const n = await harness();
      await restore(n, path);
      if (asLink)
        n.ctx.services.videos.patch(id, { kind: 'linked', status: 'linked', error: null });
      n.ctx.services.trash.emptyNow();
      expect((await backup(n, path)).removed).toBe(0);
    }
    repair();
    expect(readFileSync(file, 'utf8')).toBe('downloaded again');
  });

  it('BAK-6.14: an older file still in the trash of this Mac can be put back when a restore could not read the newer one', async () => {
    const h = await harness();
    const id = local(h, 'Again', { source_url: URL });
    local(h, 'Fine');
    const item = h.ctx.services.trash.trashFile(id);
    downloadAgain(h, id);
    const path = drive(h);
    await backup(h, path);
    unreadable(inBackup(path, id, 'video.mp4'));
    // Only the library's database was lost: its trash is still there.
    const n = await harness();
    const inTrash = n.ctx.paths.trashItemDir(item);
    cpSync(h.ctx.paths.trashItemDir(item), inTrash, { recursive: true });
    await restore(n, path);
    expect(n.ctx.services.trash.list().map((t) => t.id)).toEqual([item]);
    n.ctx.services.trash.restore(item);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
  });

  it('BAK-6.3: a restore puts a file kept as link only back in the trash, from where it comes back or leaves the backup', async () => {
    const h = await harness();
    const back = local(h, 'Back', { source_url: URL });
    const gone = local(h, 'Gone', { source_url: `${URL}2` });
    local(h, 'Fine');
    const path = drive(h);
    await backup(h, path);
    const items = [back, gone].map((id) => h.ctx.services.trash.trashFile(id));
    await backup(h, path);
    const n = await harness();
    await restore(n, path);
    for (const [i, id] of [back, gone].entries()) {
      expect(existsSync(n.ctx.paths.videoFile(id))).toBe(false);
      expect(readdirSync(n.ctx.paths.trashItemDir(items[i]!)).sort()).toEqual([
        'preview.mp4',
        'video.mp4',
      ]);
    }
    n.ctx.services.trash.restore(items[0]!);
    expect(await detail(n, back)).toMatchObject({ kind: 'local', status: 'ready' });
    n.ctx.services.trash.emptyNow();
    expect((await backup(n, path)).removed).toBe(2);
    expect(existsSync(inBackup(path, gone, 'video.mp4'))).toBe(false);
    expect(existsSync(inBackup(path, back, 'video.mp4'))).toBe(true);
  });

  /** As versions before 1.8.0 left a video when an item was put back whose file wasn't there (CLP-4.6). */
  function putBackWithoutFile(h: Harness, item: number, olderIsHere: boolean): void {
    const { videoId } = h.ctx.services.trash.list().find((t) => t.id === item)!;
    h.ctx.db.run('DELETE FROM trash_items WHERE id = ?', item);
    h.ctx.services.videos.patch(videoId, {
      file_missing: 1,
      ...(olderIsHere
        ? {}
        : { kind: 'local' as const, status: 'error' as const, error: FILE_NOT_RESTORED }),
    });
  }

  /** A backup made while the file of a video kept as a link only was in the trash. */
  async function backedUpInTrash() {
    const h = await harness();
    const id = local(h, 'Kept', { source_url: URL });
    local(h, 'Fine');
    const path = drive(h);
    await backup(h, path);
    const item = h.ctx.services.trash.trashFile(id);
    await backup(h, path);
    return { h, id, path, item };
  }

  it('BAK-6.14: a file I put back that the restore could not read stays in the backup when an older one leaves the trash', async () => {
    const { h, id, path } = await backedUpInTrash();
    // Kept as a link only twice.
    h.ctx.db.run(
      `INSERT INTO trash_items (kind, video_id, title, reason, size, trashed_at)
       SELECT kind, video_id, title, reason, size, trashed_at FROM trash_items WHERE video_id = ?`,
      id,
    );
    await backup(h, path);
    const repair = unreadable(inBackup(path, id, 'video.mp4'));
    const n = await harness();
    await restore(n, path);
    const items = n.ctx.services.trash.list().map((x) => x.id);
    expect(items).toHaveLength(2);
    putBackWithoutFile(n, Math.max(...items), false);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', error: FILE_NOT_RESTORED });
    n.ctx.services.trash.emptyNow();
    await backup(n, path);
    repair();
    expect(readFileSync(inBackup(path, id, 'video.mp4'), 'utf8')).toBe('video.mp4');
  });

  for (const then of ['put the older one back', 'empty the trash'] as const)
    it(`BAK-6.3, BAK-6.14: while the older file is still on this Mac, it can be put back instead; the newer one stays in the backup (${then})`, async () => {
      const h = await harness();
      const id = local(h, 'Twice', { source_url: URL });
      const older = h.ctx.services.trash.trashFile(id);
      writeFileSync(h.ctx.paths.videoFile(id), 'newer');
      h.ctx.db.run(
        "UPDATE videos SET kind = 'local', status = 'ready', has_file = 1 WHERE id = ?",
        id,
      );
      const path = drive(h);
      await backup(h, path);
      const newer = h.ctx.services.trash.trashFile(id);
      rmSync(h.ctx.paths.trashItemDir(newer), { recursive: true });
      putBackWithoutFile(h, newer, true);
      expect(await detail(h, id)).toMatchObject({ kind: 'linked', status: 'linked', error: null });
      if (then === 'put the older one back') {
        h.ctx.services.trash.restore(older);
        expect(await detail(h, id)).toMatchObject({ kind: 'local', status: 'ready' });
        expect(readFileSync(h.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
        return;
      }
      // The newer file, which I asked back, is only in the backup: deleting the older one doesn't give it up.
      h.ctx.services.trash.emptyNow();
      expect((await backup(h, path)).removed).toBe(0);
      expect(readFileSync(inBackup(path, id, 'video.mp4'), 'utf8')).toBe('newer');
    });

  for (const method of ['database', 'sidecars'] as const)
    it(`BAK-6.14: another file of a video's folder that a restore could not read stays in the backup (${method})`, async () => {
      const h = await harness();
      const id = local(h, 'Extra');
      writeFileSync(join(h.ctx.paths.videoDir(id), 'notes.pdf'), 'steps');
      const path = drive(h);
      await backup(h, path);
      if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));
      const repair = unreadable(inBackup(path, id, 'notes.pdf'));
      const n = await harness();
      expect((await restore(n, path)).notCopied).toEqual([
        { id, title: 'Extra', file: 'notes.pdf' },
      ]);
      await backup(n, path);
      expect((await backup(n, path)).removed).toBe(0);
      repair();
      expect(readFileSync(inBackup(path, id, 'notes.pdf'), 'utf8')).toBe('steps');
      // Another restore, also from this backup, that can read it: then it's the library's again, and leaves with it.
      const m = await harness();
      expect((await restore(m, path)).notCopied).toBeUndefined();
      await backup(m, path);
      rmSync(join(m.ctx.paths.videoDir(id), 'notes.pdf'));
      expect((await backup(m, path)).removed).toBe(1);
      expect(existsSync(inBackup(path, id, 'notes.pdf'))).toBe(false);
    });

  it('BAK-6.14: a rebuild keeps an unreadable file in the backup, also when this library had given it up before', async () => {
    const { id, path } = await backedUpInTrash();
    const repair = unreadable(inBackup(path, id, 'video.mp4'));
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    n.ctx.db.run("INSERT INTO purged_files (video_id, purged_at) VALUES (?, '2026-01-01')", id);
    const r = await restore(n, path);
    expect(r).toMatchObject({ method: 'sidecars', notCopied: [{ id, file: 'video.mp4' }] });
    await backup(n, path);
    repair();
    expect(existsSync(inBackup(path, id, 'video.mp4'))).toBe(true);
  });

  it('BAK-4.11, BAK-4.13: a restore that fails leaves such a file of the library where it was', async () => {
    const { id, path } = await backedUpInTrash();
    // Put back from the trash after that backup. Then only the library's database was lost.
    const n = await harness();
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    writeFileSync(n.ctx.paths.videoFile(id), 'mine');
    const write = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('mine');
    write.mockRestore();
    // Once it works, that file is the video's, and the backup's older one is in the trash (BAK-4.21).
    await restore(n, path);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('mine');
    expect(n.ctx.services.trash.list()).toMatchObject([{ videoId: id, videoHasFile: true }]);
  });

  for (const method of ['database', 'sidecars'] as const)
    for (const works of [false, true])
      it(`BAK-4.11, BAK-4.20: files that were already in a video's folder are ${works ? 'replaced by the backup’s when the restore works' : 'as they were when it fails'} (${method})`, async () => {
        const h = await harness();
        const id = local(h, 'Here');
        const path = drive(h);
        await backup(h, path);
        if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));
        // Only the library's database was lost.
        const n = await harness();
        const names = ['video.mp4', 'thumb.jpg', 'preview.mp4', 'video.json'];
        const mine = (f: string) => join(n.ctx.paths.videoDir(id), f);
        mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
        for (const f of names) {
          writeFileSync(mine(f), `mine: ${f}`);
          utimesSync(mine(f), 1_750_000_000, 1_750_000_000);
        }
        if (works) {
          await restore(n, path);
          for (const f of names.slice(0, 3)) expect(readFileSync(mine(f), 'utf8')).toBe(f);
          expect(JSON.parse(readFileSync(mine('video.json'), 'utf8'))).toMatchObject({ id });
        } else {
          // It fails at the very end, with everything copied and written.
          const write = n.ctx.services.sidecars.write.bind(n.ctx.services.sidecars);
          const spy = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation((v) => {
            write(v);
            throw new Error('disk full');
          });
          await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
          spy.mockRestore();
          for (const f of names) {
            expect(readFileSync(mine(f), 'utf8')).toBe(`mine: ${f}`);
            expect(statSync(mine(f)).mtimeMs).toBe(1_750_000_000_000);
          }
        }
        // Nothing of it is left behind.
        expect(readdirSync(n.ctx.paths.videoDir(id)).sort()).toEqual([...names].sort());
        expect(readdirSync(n.ctx.paths.work)).toEqual([]);
      });

  it('BAK-4.11: a restore, whether it fails or works, leaves what an earlier one, cut short, had kept', async () => {
    const h = await harness();
    const id = local(h, 'Here');
    const path = drive(h);
    await backup(h, path);
    const n = await harness();
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    writeFileSync(n.ctx.paths.videoFile(id), 'mine');
    const left = join(n.ctx.paths.work, 'before-restore-earlier', 'file');
    mkdirSync(join(n.ctx.paths.work, 'before-restore-earlier'), { recursive: true });
    writeFileSync(left, 'kept');
    const write = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    write.mockRestore();
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('mine');
    expect(readdirSync(n.ctx.paths.work)).toEqual(['before-restore-earlier']);
    expect(readFileSync(left, 'utf8')).toBe('kept');
    await restore(n, path);
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
    expect(readdirSync(n.ctx.paths.work)).toEqual(['before-restore-earlier']);
    expect(readFileSync(left, 'utf8')).toBe('kept');
  });

  it('BAK-4.11, BAK-4.20: a file that is the same as the backup’s keeps its time, and needs no second copy meanwhile', async () => {
    const h = await harness();
    const id = local(h, 'Here');
    const path = drive(h);
    await backup(h, path);
    const n = await harness();
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    writeFileSync(n.ctx.paths.videoFile(id), 'video.mp4');
    for (const f of [n.ctx.paths.videoFile(id), inBackup(path, id, 'video.mp4')])
      utimesSync(f, 1_750_000_000, 1_750_000_000);
    const kept: number[] = [];
    const write = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation(() => {
      const dir = readdirSync(n.ctx.paths.work).find((d) => d.startsWith('before-restore-'));
      kept.push(dir ? readdirSync(join(n.ctx.paths.work, dir)).length : 0);
      throw new Error('disk full');
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    write.mockRestore();
    expect(kept).toEqual([0]);
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
    expect(statSync(n.ctx.paths.videoFile(id)).mtimeMs).toBe(1_750_000_000_000);
  });

  for (const method of ['database', 'sidecars'] as const)
    it(`BAK-4.11: files that differ from the backup's only by their time need no second copy meanwhile, and get their time back (${method})`, async () => {
      const h = await harness();
      const id = local(h, 'Here');
      const path = drive(h);
      await backup(h, path);
      if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));
      const n = await harness();
      const names = ['video.mp4', 'thumb.jpg', 'preview.mp4', 'video.json'];
      const mine = (f: string) => join(n.ctx.paths.videoDir(id), f);
      cpSync(join(root(path), 'videos', id), n.ctx.paths.videoDir(id), { recursive: true });
      const json = readFileSync(mine('video.json'), 'utf8');
      // Same size as the drive's, other content: this one is kept.
      writeFileSync(mine('thumb.jpg'), 'THUMB.JPG');
      for (const f of names) utimesSync(mine(f), 1_750_000_000, 1_750_000_000);
      const kept: number[] = [];
      const write = n.ctx.services.sidecars.write.bind(n.ctx.services.sidecars);
      const spy = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation((v) => {
        const dir = readdirSync(n.ctx.paths.work).find((d) => d.startsWith('before-restore-'));
        kept.push(dir ? readdirSync(join(n.ctx.paths.work, dir)).length : 0);
        write(v);
        throw new Error('disk full');
      });
      await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
      spy.mockRestore();
      // The thumbnail, and the video.json just before the app writes it.
      expect(kept).toEqual([2]);
      expect(names.map((f) => readFileSync(mine(f), 'utf8'))).toEqual([
        'video.mp4',
        'THUMB.JPG',
        'preview.mp4',
        json,
      ]);
      for (const f of names) expect(statSync(mine(f)).mtimeMs).toBe(1_750_000_000_000);
      expect(readdirSync(n.ctx.paths.work)).toEqual([]);
    });

  it('BAK-4.11: a file whose copy on the drive is damaged, with the same size and time, comes back when the restore fails', async () => {
    const h = await harness();
    const id = local(h, 'Here');
    const path = drive(h);
    await backup(h, path);
    const n = await harness();
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    writeFileSync(n.ctx.paths.videoFile(id), 'video.mp4');
    writeFileSync(inBackup(path, id, 'video.mp4'), 'damaged!!');
    for (const f of [n.ctx.paths.videoFile(id), inBackup(path, id, 'video.mp4')])
      utimesSync(f, 1_750_000_000, 1_750_000_000);
    const write = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    write.mockRestore();
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
    expect(statSync(n.ctx.paths.videoFile(id)).mtimeMs).toBe(1_750_000_000_000);
    expect(readdirSync(n.ctx.paths.work)).toEqual([]);
  });

  it('BAK-4.11: a rebuild that fails gives back the content of a video.json it had already changed', async () => {
    const h = await harness();
    const id = local(h, 'Practiced');
    h.ctx.services.practice.write([id]);
    const path = drive(h);
    await backup(h, path);
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    const mine = join(n.ctx.paths.videoDir(id), 'video.json');
    cpSync(join(root(path), 'videos', id), n.ctx.paths.videoDir(id), { recursive: true });
    utimesSync(mine, 1_750_000_000, 1_750_000_000);
    const before = readFileSync(mine, 'utf8');
    let writes = 0;
    const write = n.ctx.services.sidecars.write.bind(n.ctx.services.sidecars);
    const spy = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation((v) => {
      write(v);
      // The practice list writes it first, and then the end of the restore.
      if (++writes === 2) throw new Error('disk full');
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    spy.mockRestore();
    expect(readFileSync(mine, 'utf8')).toBe(before);
    expect(statSync(mine).mtimeMs).toBe(1_750_000_000_000);
    expect(readdirSync(n.ctx.paths.work)).toEqual([]);
  });

  it('BAK-4.11: a video.json the restore had not written again yet gets its time back when it fails', async () => {
    const h = await harness();
    const id = local(h, 'Here');
    const path = drive(h);
    await backup(h, path);
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    const mine = join(n.ctx.paths.videoDir(id), 'video.json');
    cpSync(join(root(path), 'videos', id), n.ctx.paths.videoDir(id), { recursive: true });
    utimesSync(mine, 1_750_000_000, 1_750_000_000);
    const write = vi.spyOn(n.ctx.services.sidecars, 'write').mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    write.mockRestore();
    expect(statSync(mine).mtimeMs).toBe(1_750_000_000_000);
    expect(readdirSync(n.ctx.paths.work)).toEqual([]);
  });

  it('BAK-6.3: a restore over a trash that is still on this Mac leaves no copy behind once it is purged', async () => {
    const { h, id, path, item } = await backedUpInTrash();
    const n = await harness();
    cpSync(h.ctx.paths.trashItemDir(item), n.ctx.paths.trashItemDir(item), { recursive: true });
    await restore(n, path);
    n.ctx.services.trash.emptyNow();
    expect(readdirSync(n.ctx.paths.videoDir(id)).sort()).toEqual(['thumb.jpg', 'video.json']);
    expect((await backup(n, path)).removed).toBe(2);
    expect(existsSync(inBackup(path, id, 'video.mp4'))).toBe(false);
  });

  it('BAK-4.13: the drive’s bad copy is written again also when its file went back to the trash and I put it back', async () => {
    const { h, id, path, item } = await backedUpInTrash();
    const bad = inBackup(path, id, 'video.mp4');
    // Put back from the trash after that backup. Then only the library's database was lost.
    const n = await harness();
    mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
    cpSync(join(h.ctx.paths.trashItemDir(item), 'video.mp4'), n.ctx.paths.videoFile(id));
    for (const f of [bad, n.ctx.paths.videoFile(id)]) utimesSync(f, 1_750_000_000, 1_750_000_000);
    unreadable(bad);
    expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
    n.ctx.services.trash.restore(item);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    // It looks the same as the library's file, by size and time, but the drive can't read it.
    await backup(n, path);
    expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
  });

  for (const where of ['in the trash', 'in the trash and in the video’s own folder'] as const)
    it(`BAK-4.13: the drive’s bad copy is written again also when the library’s file is still ${where} of this Mac`, async () => {
      const { h, id, path, item } = await backedUpInTrash();
      const bad = inBackup(path, id, 'video.mp4');
      // Only the library's database was lost: its trash still has the file.
      const n = await harness();
      const good = join(h.ctx.paths.trashItemDir(item), 'video.mp4');
      const kept = [join(n.ctx.paths.trashItemDir(item), 'video.mp4')];
      if (where !== 'in the trash') kept.push(n.ctx.paths.videoFile(id));
      mkdirSync(n.ctx.paths.trashItemDir(item), { recursive: true });
      mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
      for (const f of kept) cpSync(good, f);
      for (const f of [bad, ...kept]) utimesSync(f, 1_750_000_000, 1_750_000_000);
      unreadable(bad);
      // Nothing is missing, so no file is named.
      expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
      n.ctx.services.trash.restore(item);
      expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
      await backup(n, path);
      expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
    });

  it('BAK-4.13, BAK-4.15: a file in the trash of this Mac that is some other video’s is not taken for the one the drive cannot read', async () => {
    const { id, path, item } = await backedUpInTrash();
    unreadable(inBackup(path, id, 'video.mp4'));
    // After that backup the trash was emptied, and its number went to another video's file.
    const n = await harness();
    mkdirSync(n.ctx.paths.trashItemDir(item), { recursive: true });
    writeFileSync(join(n.ctx.paths.trashItemDir(item), 'video.mp4'), 'another video');
    expect((await restore(n, path)).notCopied).toEqual([{ id, title: 'Kept', file: 'video.mp4' }]);
  });

  /** After the backup the trash was emptied, and a number of it went to another video's file. */
  function anothers(h: Harness, item: number): string {
    const file = join(h.ctx.paths.trashItemDir(item), 'video.mp4');
    mkdirSync(h.ctx.paths.trashItemDir(item), { recursive: true });
    writeFileSync(file, 'another video');
    return file;
  }

  it('BAK-6.3: a restore gives an item its own file back, not another video’s that has its number', async () => {
    const { id, path, item } = await backedUpInTrash();
    const n = await harness();
    const others = anothers(n, item);
    await restore(n, path);
    // In the trash, not in the video's own folder.
    expect(existsSync(n.ctx.paths.videoFile(id))).toBe(false);
    const [entry] = n.ctx.services.trash.list();
    expect(entry).toMatchObject({ kind: 'file', videoId: id });
    n.ctx.services.trash.restore(entry!.id);
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
    expect(readFileSync(others, 'utf8')).toBe('another video');
  });

  it('BAK-6.3: when the drive cannot read its copy, putting the item back or emptying it leaves another video’s file alone', async () => {
    for (const how of ['put back', 'empty'] as const) {
      const { id, path, item } = await backedUpInTrash();
      unreadable(inBackup(path, id, 'video.mp4'));
      const n = await harness();
      const others = anothers(n, item);
      expect((await restore(n, path)).notCopied).toMatchObject([{ id, file: 'video.mp4' }]);
      const [entry] = n.ctx.services.trash.list();
      if (how === 'put back')
        expect(() => n.ctx.services.trash.restore(entry!.id)).toThrow('isn’t on this Mac');
      else n.ctx.services.trash.emptyNow();
      expect(existsSync(n.ctx.paths.videoFile(id))).toBe(false);
      expect(readFileSync(others, 'utf8')).toBe('another video');
    }
  });

  it('BAK-6.3: a newer file of the same video that got the item’s number is left alone, and the item gets the one of the backup', async () => {
    const { id, path, item } = await backedUpInTrash();
    // Trashed long before: if the newer file passed for the item's, it would go at the next purge.
    const db = new DatabaseSync(join(root(path), 'library.sqlite'));
    db.exec("UPDATE trash_items SET trashed_at = '2025-01-01T00:00:00.000Z'");
    db.close();
    const n = await harness();
    const newer = anothers(n, item);
    await restore(n, path);
    const [entry] = n.ctx.services.trash.list();
    expect(entry).toMatchObject({ videoId: id, size: 'video.mp4'.length });
    expect(existsSync(n.ctx.paths.videoFile(id))).toBe(false);
    expect(readFileSync(join(n.ctx.paths.trashItemDir(entry!.id), 'video.mp4'), 'utf8')).toBe(
      'video.mp4',
    );
    // The restore started its 30 days again (CLP-4.7). When they are over, only the item's own file goes.
    n.ctx.db.run("UPDATE trash_items SET trashed_at = '2025-01-01T00:00:00.000Z'");
    expect(n.ctx.services.trash.purgeExpired()).toBe(1);
    expect(readFileSync(newer, 'utf8')).toBe('another video');
  });

  it('BAK-6.3: a wrong size that an earlier version gave an item is corrected at the start, so a later restore knows its file', async () => {
    const { h, id, path, item } = await backedUpInTrash();
    writeFileSync(join(h.ctx.paths.trashItemDir(item), 'video.mp4'), 'another size');
    h.ctx.startBackground();
    await h.ctx.stopBackground();
    expect(h.ctx.services.trash.list()).toMatchObject([{ size: 'another size'.length }]);
    await backup(h, path);
    unreadable(inBackup(path, id, 'video.mp4'));
    const n = await harness();
    cpSync(h.ctx.paths.trash, n.ctx.paths.trash, { recursive: true });
    await restore(n, path);
    n.ctx.services.trash.restore(item);
    expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('another size');
  });

  it('BAK-6.3: a trash folder that cannot be opened does not stop the restore', async () => {
    const { id, path, item } = await backedUpInTrash();
    const n = await harness();
    anothers(n, item);
    const dir = n.ctx.paths.trashItemDir(item);
    chmodSync(dir, 0o000);
    try {
      await restore(n, path);
      const [entry] = n.ctx.services.trash.list();
      n.ctx.services.trash.restore(entry!.id);
      expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it('BAK-6.3: of two files of a video in the trash, the newest stays the newest when the older one’s number was taken', async () => {
    const h = await harness();
    const id = local(h, 'Twice', { source_url: URL });
    local(h, 'Fine');
    const older = h.ctx.services.trash.trashFile(id);
    h.ctx.db.run(
      "UPDATE trash_items SET trashed_at = '2025-01-01T00:00:00.000Z' WHERE id = ?",
      older,
    );
    downloadAgain(h, id);
    const path = drive(h);
    await backup(h, path);
    const newer = h.ctx.services.trash.trashFile(id);
    const { trashedAt } = h.ctx.services.trash.list().find((t) => t.id === newer)!;
    await backup(h, path);
    const n = await harness();
    anothers(n, older);
    await restore(n, path);
    // The backup has the newest one, and it goes to that one's item.
    expect(readFileSync(join(n.ctx.paths.trashItemDir(newer), 'video.mp4'), 'utf8')).toBe(
      'downloaded again',
    );
    expect(n.ctx.services.sidecars.read(n.ctx.paths.videoDir(id), id)?.trashedFile).toEqual({
      trashedAt,
    });
  });

  it('BAK-6.3: a file that goes to the trash after a restore is still its item’s in the next one', async () => {
    const { id, path } = await backedUpInTrash();
    // The backup's database has another size than its file's (a version before 1.7.2).
    const db = new DatabaseSync(join(root(path), 'library.sqlite'));
    db.exec('UPDATE trash_items SET size = 3');
    db.close();
    const n = await harness();
    await restore(n, path);
    const list = n.ctx.services.trash.list();
    expect(list).toMatchObject([{ videoId: id, size: 'video.mp4'.length }]);
    const [entry] = list;
    // That library's database is lost too; its trash is still here.
    await backup(n, path);
    const next = await harness();
    cpSync(n.ctx.paths.trash, next.ctx.paths.trash, { recursive: true });
    await restore(next, path);
    expect(next.ctx.services.trash.list()).toMatchObject([{ id: entry!.id, videoId: id }]);
    next.ctx.services.trash.restore(entry!.id);
    expect(readFileSync(next.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
  });

  it('BAK-6.3, LNK-5.3: an item in the trash has the size of its file, also when the database had another one', async () => {
    const h = await harness();
    const id = local(h, 'Kept', { source_url: URL, file_size: 4 });
    h.ctx.services.trash.trashFile(id);
    expect(h.ctx.services.trash.list()).toMatchObject([{ size: 'video.mp4'.length }]);
  });

  it('LNK-5.3: a file kept as link only never goes over one left in a trash folder that no item has', async () => {
    const h = await harness();
    const id = local(h, 'Kept', { source_url: URL });
    const left = anothers(h, 1);
    expect(h.ctx.services.trash.trashFile(id)).toBe(2);
    expect(readFileSync(left, 'utf8')).toBe('another video');
  });

  it('BAK-4.13: a rebuild uses the file that is still in the trash of this Mac when the drive cannot read its copy', async () => {
    const { h, id, path, item } = await backedUpInTrash();
    const bad = inBackup(path, id, 'video.mp4');
    // Only the library's database was lost, and the backup's can't be used either.
    const n = await harness();
    const kept = join(n.ctx.paths.trashItemDir(item), 'video.mp4');
    cpSync(h.ctx.paths.trashItemDir(item), n.ctx.paths.trashItemDir(item), { recursive: true });
    for (const f of [bad, kept]) utimesSync(f, 1_750_000_000, 1_750_000_000);
    unreadable(bad);
    rmSync(join(root(path), 'library.sqlite'));
    // Nothing is missing, so no file is named.
    expect(await restore(n, path)).toEqual({ count: 2, method: 'sidecars' });
    const items = n.ctx.services.trash.list();
    expect(items).toMatchObject([{ kind: 'file', videoId: id }]);
    // No trash folder that nothing points to is left.
    expect(readdirSync(n.ctx.paths.trash)).toEqual([String(items[0]!.id)]);
    n.ctx.services.trash.restore(items[0]!.id);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    await backup(n, path);
    expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
  });

  for (const method of ['database', 'sidecars'] as const)
    it(`BAK-4.13, BAK-6.3: each file in the trash of this Mac goes to its own video, whatever its number (${method})`, async () => {
      const h = await harness();
      const files = { first: 'one', second: 'the second' };
      const videos = Object.entries(files).map(([title, content], i) => {
        const id = local(h, title, { source_url: `${URL}${i}`, file_size: content.length });
        writeFileSync(h.ctx.paths.videoFile(id), content);
        utimesSync(h.ctx.paths.videoFile(id), 1_750_000_000 + i * 60, 1_750_000_000 + i * 60);
        return { id, content, time: 1_750_000_000 + i * 60 };
      });
      local(h, 'Fine');
      const deleted = local(h, 'Deleted');
      const path = drive(h);
      await backup(h, path);
      const items = videos.map((v) => h.ctx.services.trash.trashFile(v.id));
      h.ctx.services.trash.trashVideo(deleted, 'deleted');
      await backup(h, path);
      if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));
      const n = await harness();
      // The numbers were used again the other way round.
      for (const [i, v] of videos.entries()) {
        const dir = n.ctx.paths.trashItemDir(items[1 - i]!);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'video.mp4'), v.content);
        utimesSync(join(dir, 'video.mp4'), v.time, v.time);
        unreadable(inBackup(path, v.id, 'video.mp4'));
      }
      expect(await restore(n, path)).toEqual({ count: 4, method });
      const list = n.ctx.services.trash.list();
      expect(list.map((t) => t.videoId).sort()).toEqual(
        [...videos.map((v) => v.id), deleted].sort(),
      );
      for (const t of list) n.ctx.services.trash.restore(t.id);
      for (const v of videos)
        expect(readFileSync(n.ctx.paths.videoFile(v.id), 'utf8')).toBe(v.content);
    });

  for (const where of ['the trash', 'the video’s folder'] as const)
    it(`BAK-4.13: a file left in the trash after a rebuild is found again by the next one (first it was in ${where})`, async () => {
      const { h, id, path, item } = await backedUpInTrash();
      const bad = inBackup(path, id, 'video.mp4');
      const from = join(h.ctx.paths.trashItemDir(item), 'video.mp4');
      utimesSync(bad, 1_750_000_000, 1_750_000_000);
      utimesSync(from, 1_750_000_000, 1_750_000_000);
      unreadable(bad);
      rmSync(join(root(path), 'library.sqlite'));
      const first = await harness();
      const dir =
        where === 'the trash' ? first.ctx.paths.trashItemDir(7) : first.ctx.paths.videoDir(id);
      mkdirSync(dir, { recursive: true });
      cpSync(from, join(dir, 'video.mp4'), { preserveTimestamps: true });
      await restore(first, path);
      const [once] = first.ctx.services.trash.list();
      expect(once).not.toHaveProperty('fileMissing');
      // The database was lost again.
      const second = await harness();
      cpSync(first.ctx.paths.trash, second.ctx.paths.trash, {
        recursive: true,
        preserveTimestamps: true,
      });
      expect(await restore(second, path)).toEqual({ count: 2, method: 'sidecars' });
      const [again] = second.ctx.services.trash.list();
      expect(again).toMatchObject({ id: once!.id, videoId: id });
      second.ctx.services.trash.restore(again!.id);
      await backup(second, path);
      expect(readFileSync(bad, 'utf8')).toBe('video.mp4');
    });

  for (const unclear of [
    'two folders fit it',
    'it may be another video’s in the backup',
    'its video has a later download on this Mac',
  ] as const)
    it(`BAK-4.13: a rebuild leaves a file of the trash of this Mac where it is when ${unclear}`, async () => {
      const h = await harness();
      const id = local(h, 'Kept', { source_url: URL });
      const other = local(h, 'Other');
      const path = drive(h);
      await backup(h, path);
      h.ctx.services.trash.trashFile(id);
      await backup(h, path);
      rmSync(join(root(path), 'library.sqlite'));
      const bad = inBackup(path, id, 'video.mp4');
      const same = unclear.startsWith('it may') ? [bad, inBackup(path, other, 'video.mp4')] : [bad];
      for (const f of same) utimesSync(f, 1_750_000_000, 1_750_000_000);
      const size = statSync(bad).size;
      unreadable(bad);
      const n = await harness();
      const left = (unclear.startsWith('two') ? [7, 8] : [7]).map((folder) => {
        const file = join(n.ctx.paths.trashItemDir(folder), 'video.mp4');
        mkdirSync(n.ctx.paths.trashItemDir(folder), { recursive: true });
        writeFileSync(file, 'x'.repeat(size));
        utimesSync(file, 1_750_000_000, 1_750_000_000);
        return file;
      });
      if (unclear.startsWith('its video')) {
        mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
        writeFileSync(n.ctx.paths.videoFile(id), 'downloaded later');
      }
      const result = await restore(n, path);
      const [item] = n.ctx.services.trash.list();
      expect(unclear.startsWith('two') ? [7, 8] : [7]).not.toContain(item!.id);
      if (unclear.startsWith('its video')) {
        expect(result.notCopied).toBeUndefined();
        n.ctx.services.trash.restore(item!.id);
        expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('downloaded later');
      } else {
        expect(result.notCopied).toMatchObject([{ id, file: 'video.mp4' }]);
        expect(item).toMatchObject({ fileMissing: true });
      }
      for (const f of left) expect(readFileSync(f, 'utf8')).toBe('x'.repeat(size));
    });

  it('BAK-6.14: a library that knew of such a file before its video.json named it writes the name at the next backup', async () => {
    const h = await harness();
    const id = local(h, 'Extra');
    writeFileSync(join(h.ctx.paths.videoDir(id), 'notes.pdf'), 'steps');
    const path = drive(h);
    await backup(h, path);
    unreadable(inBackup(path, id, 'notes.pdf'));
    const n = await harness();
    await restore(n, path);
    // As 1.5.0 to 1.6.2 wrote it.
    const sidecar = n.ctx.paths.sidecar(id);
    const { missingFiles, ...old } = JSON.parse(readFileSync(sidecar, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(missingFiles).toEqual(['notes.pdf']);
    writeFileSync(sidecar, JSON.stringify(old, null, 2) + '\n');
    const other = drive(h, 'Other');
    await backup(n, other);
    expect(JSON.parse(readFileSync(inBackup(other, id, 'video.json'), 'utf8'))).toMatchObject({
      missingFiles: ['notes.pdf'],
    });
  });

  it('BAK-4.13, BAK-4.15: an older file in the trash of this Mac is not taken for the newer one the drive cannot read', async () => {
    const { h, id, path, item } = await backedUpInTrash();
    // Kept as a link twice: the newer file was put back but couldn't be found, and the drive has it.
    h.ctx.services.videos.patch(id, { file_missing: 1 });
    await backup(h, path);
    unreadable(inBackup(path, id, 'video.mp4'));
    const n = await harness();
    cpSync(h.ctx.paths.trashItemDir(item), n.ctx.paths.trashItemDir(item), { recursive: true });
    // Older: the same size, another time.
    utimesSync(join(n.ctx.paths.trashItemDir(item), 'video.mp4'), 1_700_000_000, 1_700_000_000);
    expect((await restore(n, path)).notCopied).toEqual([{ id, title: 'Kept', file: 'video.mp4' }]);
  });

  for (const fat32 of [false, true])
    it(`BAK-4.13: the newest file, still in the trash of this Mac, is used also when the video is missing an older one I asked back (${fat32 ? 'FAT32' : 'another format'})`, async () => {
      const h = await harness();
      const id = local(h, 'Twice', { source_url: URL });
      local(h, 'Fine');
      const older = h.ctx.services.trash.trashFile(id);
      mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
      writeFileSync(h.ctx.paths.videoFile(id), 'newer file');
      h.ctx.services.videos.patch(id, {
        kind: 'local',
        status: 'ready',
        has_file: 1,
        file_size: 10,
      });
      const path = drive(h);
      await backup(h, path);
      const newer = h.ctx.services.trash.trashFile(id);
      // The older file is no longer on this Mac, and I put its entry back: the video is missing a file, while the
      // entry that is left has the newest one, the same as the drive's.
      rmSync(h.ctx.paths.trashItemDir(older), { recursive: true });
      putBackWithoutFile(h, older, true);
      expect(await detail(h, id)).toMatchObject({ kind: 'linked', status: 'linked' });
      await backup(h, path);
      const bad = inBackup(path, id, 'video.mp4');
      const good = join(h.ctx.paths.trashItemDir(newer), 'video.mp4');
      // Only the library's database was lost: its trash is still there.
      const n = await harness();
      n.system.fat32 = fat32;
      const kept = join(n.ctx.paths.trashItemDir(newer), 'video.mp4');
      mkdirSync(n.ctx.paths.trashItemDir(newer), { recursive: true });
      cpSync(good, kept);
      utimesSync(bad, 1_750_000_000, 1_750_000_000);
      // A FAT32 drive keeps times in steps of 2 seconds.
      utimesSync(kept, 1_750_000_000 + (fat32 ? 2 : 0), 1_750_000_000 + (fat32 ? 2 : 0));
      unreadable(bad);
      // Nothing is missing, so no file is named.
      expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
      n.ctx.services.trash.restore(newer);
      expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      await backup(n, path);
      expect(readFileSync(bad, 'utf8')).toBe('newer file');
    });

  it('BAK-6.3: a rebuild from the video.json files puts a file kept as link only back in the trash too', async () => {
    const h = await harness();
    const back = local(h, 'Back', { source_url: URL });
    const gone = local(h, 'Gone', { source_url: `${URL}2` });
    local(h, 'Fine');
    const path = drive(h);
    await backup(h, path);
    for (const id of [back, gone]) h.ctx.services.trash.trashFile(id);
    const since = h.ctx.services.trash.list().map((i) => i.trashedAt);
    await backup(h, path);
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    // What is left of the lost database's trash is some other video's file.
    mkdirSync(n.ctx.paths.trashItemDir(1), { recursive: true });
    writeFileSync(join(n.ctx.paths.trashItemDir(1), 'video.mp4'), 'another');
    expect(await restore(n, path)).toEqual({ count: 3, method: 'sidecars' });
    const items = n.ctx.services.trash.list();
    expect(items.map((i) => i.videoId).sort()).toEqual([back, gone].sort());
    for (const i of items) {
      expect(i).toMatchObject({ kind: 'file', reason: 'link-only', size: 9 });
      expect(since).toContain(i.trashedAt);
      expect(await detail(n, i.videoId)).toMatchObject({ kind: 'linked', status: 'linked' });
      expect(existsSync(n.ctx.paths.videoFile(i.videoId))).toBe(false);
      expect(existsSync(n.ctx.paths.preview(i.videoId))).toBe(false);
      const dir = n.ctx.paths.trashItemDir(i.id);
      expect(readdirSync(dir).sort()).toEqual(['preview.mp4', 'video.mp4']);
      expect(readFileSync(join(dir, 'video.mp4'), 'utf8')).toBe('video.mp4');
    }
    n.ctx.services.trash.restore(items.find((i) => i.videoId === back)!.id);
    expect(await detail(n, back)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(readFileSync(n.ctx.paths.videoFile(back), 'utf8')).toBe('video.mp4');
    n.ctx.services.trash.emptyNow();
    expect((await backup(n, path)).removed).toBe(2);
    expect(existsSync(inBackup(path, gone, 'video.mp4'))).toBe(false);
    expect(existsSync(inBackup(path, back, 'video.mp4'))).toBe(true);
    expect(readFileSync(join(n.ctx.paths.trashItemDir(1), 'video.mp4'), 'utf8')).toBe('another');
  });

  for (const then of ['empty the trash', 'try to put it back'] as const)
    it(`BAK-6.3: a rebuild keeps the trash entry of a file kept as link only that the drive cannot read (${then})`, async () => {
      const { h, id, path } = await backedUpInTrash();
      const since = h.ctx.services.trash.list()[0]!.trashedAt;
      const repair = unreadable(inBackup(path, id, 'video.mp4'));
      rmSync(join(root(path), 'library.sqlite'));
      const n = await harness();
      expect(await restore(n, path)).toMatchObject({
        method: 'sidecars',
        notCopied: [{ id, title: 'Kept', file: 'video.mp4' }],
      });
      expect(await detail(n, id)).toMatchObject({ kind: 'linked', status: 'linked', error: null });
      const items = n.ctx.services.trash.list();
      expect(items).toMatchObject([
        { kind: 'file', videoId: id, reason: 'link-only', size: 9, trashedAt: since },
      ]);
      // The drive's video.json goes on saying that the file is in the trash, for the next rebuild.
      expect((await backup(n, path)).removed).toBe(0);
      expect(JSON.parse(readFileSync(inBackup(path, id, 'video.json'), 'utf8'))).toMatchObject({
        trashedFile: { trashedAt: since },
      });
      if (then === 'try to put it back') {
        expect(() => n.ctx.services.trash.restore(items[0]!.id)).toThrow('isn’t on this Mac');
        expect(await detail(n, id)).toMatchObject({ kind: 'linked', trashedFileMissing: true });
        expect((await backup(n, path)).removed).toBe(0);
        repair();
        expect(readFileSync(inBackup(path, id, 'video.mp4'), 'utf8')).toBe('video.mp4');
        return;
      }
      n.ctx.services.trash.emptyNow();
      expect(readdirSync(n.ctx.paths.videoDir(id)).sort()).toEqual(['thumb.jpg', 'video.json']);
      expect((await backup(n, path)).removed).toBe(2);
      expect(existsSync(inBackup(path, id, 'video.mp4'))).toBe(false);
    });

  it('BAK-6.3: a rebuild from a drive that never had the file kept as link only keeps its trash entry, so the other drive loses it once purged', async () => {
    const { h, id, path } = await backedUpInTrash();
    const since = h.ctx.services.trash.list()[0]!.trashedAt;
    // This drive's first backup came after the file went to the trash.
    const other = drive(h, 'Other');
    await backup(h, other);
    expect(existsSync(inBackup(other, id, 'video.mp4'))).toBe(false);
    rmSync(join(root(other), 'library.sqlite'));
    const n = await harness();
    // Also when this library had given the file up before: the entry is back, so the file isn't given up yet.
    n.ctx.db.run("INSERT INTO purged_files (video_id, purged_at) VALUES (?, '2026-01-01')", id);
    expect(await restore(n, other)).toEqual({ count: 2, method: 'sidecars' });
    expect(await detail(n, id)).toMatchObject({ kind: 'linked', status: 'linked', error: null });
    expect(n.ctx.services.trash.list()).toMatchObject([
      { kind: 'file', videoId: id, reason: 'link-only', trashedAt: since },
    ]);
    expect((await backup(n, path)).removed).toBe(0);
    expect(readFileSync(inBackup(path, id, 'video.mp4'), 'utf8')).toBe('video.mp4');
    n.ctx.services.trash.emptyNow();
    expect((await backup(n, path)).removed).toBe(2);
    expect(existsSync(inBackup(path, id, 'video.mp4'))).toBe(false);
  });

  it('BAK-6.3: the video.json says while its file is in the trash, also one written before it could, and no longer', async () => {
    const h = await harness();
    const id = local(h, 'Kept', { source_url: URL });
    const path = drive(h);
    const item = h.ctx.services.trash.trashFile(id);
    const sidecar = h.ctx.paths.sidecar(id);
    const { trashedFile, ...old } = JSON.parse(readFileSync(sidecar, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(trashedFile).toEqual({ trashedAt: h.ctx.services.trash.list()[0]!.trashedAt });
    // As 1.6.2 wrote it.
    writeFileSync(sidecar, JSON.stringify(old, null, 2) + '\n');
    await backup(h, path);
    const said = () => JSON.parse(readFileSync(inBackup(path, id, 'video.json'), 'utf8')) as object;
    expect(said()).toMatchObject({ trashedFile });
    h.ctx.services.trash.restore(item);
    await backup(h, path);
    expect(said()).not.toHaveProperty('trashedFile');
    h.ctx.services.trash.trashFile(id);
    h.ctx.services.trash.emptyNow();
    await backup(h, path);
    expect(said()).not.toHaveProperty('trashedFile');
  });

  it('BAK-4.18: a rebuild gives a link its file back when no video.json says that it was in the trash', async () => {
    const { id, path } = await backedUpInTrash();
    // A backup last made before 1.6.3, or a video that had only lost its file in an earlier rebuild.
    const file = inBackup(path, id, 'video.json');
    const { trashedFile, ...old } = JSON.parse(readFileSync(file, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(trashedFile).toBeDefined();
    writeFileSync(file, JSON.stringify(old, null, 2) + '\n');
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    await restore(n, path);
    expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(n.ctx.services.trash.list()).toEqual([]);
  });

  it('BAK-6.14: a library rebuilt from a drive that never had such a file still knows that it is missing', async () => {
    const h = await harness();
    const id = local(h, 'Extra');
    writeFileSync(join(h.ctx.paths.videoDir(id), 'notes.pdf'), 'steps');
    const path = drive(h);
    await backup(h, path);
    const repair = unreadable(inBackup(path, id, 'notes.pdf'));
    const first = await harness();
    await restore(first, path);
    const other = drive(h, 'Other');
    await backup(first, other);
    rmSync(join(root(other), 'library.sqlite'));
    const n = await harness();
    expect(await restore(n, other)).toEqual({ count: 1, method: 'sidecars' });
    for (const p of [path, other, path]) expect((await backup(n, p)).removed).toBe(0);
    repair();
    expect(readFileSync(inBackup(path, id, 'notes.pdf'), 'utf8')).toBe('steps');
    // Once the library has it again, it's the library's own, and leaves the backups with it.
    writeFileSync(join(n.ctx.paths.videoDir(id), 'notes.pdf'), 'new steps');
    await backup(n, path);
    expect(readFileSync(inBackup(path, id, 'notes.pdf'), 'utf8')).toBe('new steps');
    expect(readFileSync(inBackup(path, id, 'video.json'), 'utf8')).not.toContain('notes.pdf');
    rmSync(join(n.ctx.paths.videoDir(id), 'notes.pdf'));
    expect((await backup(n, path)).removed).toBe(1);
  });

  for (const status of ['error', 'pending', 'downloading'] as const)
    it(`BAK-6.3: emptying the trash leaves no copy in the video’s own folder, whatever was being tried (${status})`, async () => {
      const { h, id, path, item } = await backedUpInTrash();
      const n = await harness();
      cpSync(h.ctx.paths.trashItemDir(item), n.ctx.paths.trashItemDir(item), { recursive: true });
      await restore(n, path);
      // A download that is waiting or running, or a shrink that failed.
      n.ctx.services.videos.patch(id, { status, error: status === 'error' ? 'disk full' : null });
      n.ctx.services.trash.emptyNow();
      expect(readdirSync(n.ctx.paths.videoDir(id)).sort()).toEqual(['thumb.jpg', 'video.json']);
      expect((await backup(n, path)).removed).toBe(2);
      expect(existsSync(inBackup(path, id, 'video.mp4'))).toBe(false);
    });

  it('BAK-6.3: a copy left in the video’s own folder while a shrink was running goes when that shrink fails', async () => {
    const { h, id, path, item } = await backedUpInTrash();
    const n = await harness();
    cpSync(h.ctx.paths.trashItemDir(item), n.ctx.paths.trashItemDir(item), { recursive: true });
    await restore(n, path);
    n.startQueue();
    n.ctx.services.videos.patch(id, { status: 'processing' });
    n.ctx.services.trash.emptyNow();
    // It may be the new file, which the shrink has just finished.
    expect(existsSync(n.ctx.paths.videoFile(id))).toBe(true);
    vi.spyOn(n.ctx.adapters.media, 'transcode').mockRejectedValueOnce(new Error('disk full'));
    await n.api('POST', `/api/videos/${id}/download`);
    await n.drain();
    expect(await detail(n, id)).toMatchObject({ kind: 'linked', status: 'error' });
    expect(readdirSync(n.ctx.paths.videoDir(id)).sort()).toEqual(['thumb.jpg', 'video.json']);
    expect((await backup(n, path)).removed).toBe(2);
  });

  it('BAK-6.3, BAK-6.14: a rebuild that cannot read another file of a folder does not take back the video file this library gave up', async () => {
    const h = await harness();
    const id = local(h, 'Extra', { source_url: URL });
    local(h, 'Fine');
    writeFileSync(join(h.ctx.paths.videoDir(id), 'notes.pdf'), 'steps');
    const other = drive(h, 'Other');
    await backup(h, other);
    // Kept as a link only, and its file deleted for good: this drive has lost it, the other one not yet.
    const path = drive(h);
    await backup(h, path);
    h.ctx.services.trash.trashFile(id);
    h.ctx.services.trash.emptyNow();
    expect((await backup(h, path)).removed).toBe(2);
    unreadable(inBackup(path, id, 'notes.pdf'));
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    n.ctx.db.run("INSERT INTO purged_files (video_id, purged_at) VALUES (?, '2026-01-01')", id);
    expect(await restore(n, path)).toMatchObject({
      method: 'sidecars',
      notCopied: [{ id, file: 'notes.pdf' }],
    });
    expect((await backup(n, other)).removed).toBe(2);
    expect(existsSync(inBackup(other, id, 'video.mp4'))).toBe(false);
    expect(readFileSync(inBackup(other, id, 'notes.pdf'), 'utf8')).toBe('steps');
  });

  it('BAK-6.3: a file that an earlier version restored into the video’s own folder is found when it is put back', async () => {
    const { h, id, item } = await backedUpInTrash();
    const trashed = h.ctx.paths.trashItemDir(item);
    for (const f of ['video.mp4', 'preview.mp4'])
      renameSync(join(trashed, f), join(h.ctx.paths.videoDir(id), f));
    h.ctx.services.trash.restore(item);
    const v = await detail(h, id);
    expect(v).toMatchObject({ kind: 'local', status: 'ready', error: null });
    expect(v.previewUrl).not.toBeNull();
  });

  it('BAK-6.14, CLP-4.6: a trashed file that the restore could not read cannot be put back, and stays in the backup', async () => {
    const h = await harness();
    const id = local(h, 'Kept', { source_url: URL });
    local(h, 'Fine');
    const path = drive(h);
    await backup(h, path);
    const item = h.ctx.services.trash.trashFile(id);
    await backup(h, path);
    const repair = unreadable(inBackup(path, id, 'video.mp4'));
    const n = await harness();
    await restore(n, path);
    expect(() => n.ctx.services.trash.restore(item)).toThrow('isn’t on this Mac');
    expect(await detail(n, id)).toMatchObject({
      kind: 'linked',
      status: 'linked',
      error: null,
      trashedFileMissing: true,
    });
    expect((await backup(n, path)).removed).toBe(0);
    repair();
    expect(readFileSync(inBackup(path, id, 'video.mp4'), 'utf8')).toBe('video.mp4');
  });

  it('BAK-4.17: a file put back from the trash without its preview gets a new one', async () => {
    const h = await harness();
    const id = local(h, 'No preview', { source_url: URL, preview_version: 0 });
    rmSync(h.ctx.paths.preview(id));
    h.ctx.services.trash.restore(h.ctx.services.trash.trashFile(id));
    expect(await detail(h, id)).toMatchObject({ status: 'ready', previewUrl: null });
    expect(jobs(h)).toEqual([{ type: 'preview', video_id: id }]);
  });

  it('BAK-6.3: a video kept as a link twice stays in the backup until its last file leaves the trash', async () => {
    const h = await harness();
    const id = local(h, 'Twice', { source_url: URL });
    h.ctx.services.trash.trashFile(id);
    downloadAgain(h, id);
    const path = drive(h);
    await backup(h, path);
    h.ctx.services.trash.trashFile(id);
    h.ctx.db.run(
      "UPDATE trash_items SET trashed_at = '2000-01-01T00:00:00.000Z' WHERE id = (SELECT MIN(id) FROM trash_items)",
    );
    expect(h.ctx.services.trash.purgeExpired()).toBe(1);
    expect(h.ctx.services.trash.list()).toHaveLength(1);
    expect((await backup(h, path)).removed).toBe(0);
    h.ctx.services.trash.emptyNow();
    expect((await backup(h, path)).removed).toBe(1);
  });

  it('BAK-6.3: a video rebuilt with its file is not given up, also when this library had given it up before', async () => {
    const h = await harness();
    const id = local(h, 'Rebuilt', { source_url: URL });
    const path = drive(h);
    await backup(h, path);
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    n.ctx.db.run("INSERT INTO purged_files (video_id, purged_at) VALUES (?, '2026-01-01')", id);
    expect((await restore(n, path)).method).toBe('sidecars');
    n.ctx.services.trash.trashFile(id);
    expect((await backup(n, path)).removed).toBe(0);
  });

  it('BAK-6.14, BAK-6.3: a file kept as link only still leaves the backup once it is purged', async () => {
    const h = await harness();
    const id = local(h, 'Kept as link', { source_url: URL });
    const path = drive(h);
    await backup(h, path);
    h.ctx.services.trash.trashFile(id);
    expect((await backup(h, path)).removed).toBe(0);
    h.ctx.services.trash.emptyNow();
    expect((await backup(h, path)).removed).toBe(2);
    expect(readdirSync(join(root(path), 'videos', id)).sort()).toEqual(['thumb.jpg', 'video.json']);
  });

  it('BAK-6.6, BAK-6.12: a first backup over an empty one from before 1.3.0 writes the ID first too', async () => {
    const h = await harness();
    makeVideo(h, 'A');
    const path = drive(h);
    await backup(h, path);
    // Made later than that backup, by an earlier version, of a library that was still empty.
    const blank = await harness();
    const old = drive(h, 'Old');
    await backup(blank, old);
    const manifest = join(root(old), 'backup-manifest.json');
    const m = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>;
    delete m.libraryId;
    writeFileSync(manifest, JSON.stringify({ ...m, createdAt: '2999-01-01T00:00:00.000Z' }));

    const n = await harness();
    await restore(n, path);
    await n.api('PUT', '/api/backup/target', { path: old });
    const snapshot = n.ctx.db.snapshotTo.bind(n.ctx.db);
    n.ctx.db.snapshotTo = () => {
      throw new Error('unplugged');
    };
    await n.api('POST', '/api/backup/run', undefined, 500);
    n.ctx.db.snapshotTo = snapshot;
    expect((await status(n)).refused).toBeNull();
    await backup(n, old);
    expect((await status(n)).lastRun?.status).toBe('ok');
  });
});
