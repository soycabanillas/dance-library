// The original of a video that has lost its file goes back into that video, from the Inbox (ADD-5.4 to ADD-5.7), the
// Inbox page's "Use this file" (ADD-6.4) or a phone (PHN-2.27), and is never offered for removal before (ADD-6.2, ADD-6.3).
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import { blobFingerprint } from '../../src/shared/fingerprint.ts';
import {
  FILE_NOT_RESTORED,
  type Original,
  type QueueState,
  type TrashItem,
  type UploadInfo,
  type VideoDetail,
  type VideoPage,
} from '../../src/shared/types.ts';
import { V } from '../helpers/fixtures.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';

const open: Harness[] = [];
async function harness(opts: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness({ startQueue: true, ...opts });
  open.push(h);
  return h;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const h of open.splice(0)) await h.close();
});

const detail = (h: Harness, id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const total = async (h: Harness) => (await h.api<VideoPage>('GET', '/api/videos')).total;
const trash = (h: Harness) => h.api<TrashItem[]>('GET', '/api/trash');
const failed = async (h: Harness) =>
  (await h.api<QueueState>('GET', '/api/jobs')).jobs.filter((j) => j.status === 'error');
const originals = async (h: Harness) =>
  (await h.api<{ originals: Original[] }>('GET', '/api/originals')).originals;
const removeAll = (h: Harness) =>
  h.api<{ removed: number }>('POST', '/api/originals/remove', { all: true });
const use = (h: Harness, id: number, status?: number) =>
  h.api<{ videoId: string }>('POST', `/api/originals/${id}/use`, undefined, status);

/** A copy of an imported file, outside the library. */
function copyOf(h: Harness, name: string, as = `${name} again.mp4`): string {
  const to = join(h.base, as);
  copyFileSync(join(h.ctx.paths.originals, `${name}.mp4`), to);
  return to;
}
/** Puts a file in the Inbox and waits until it's imported (not shrunk). */
async function intoInbox(h: Harness, file: string): Promise<void> {
  const inbox = h.ctx.services.settings.inboxPath();
  mkdirSync(inbox, { recursive: true });
  copyFileSync(file, join(inbox, file.split('/').at(-1)!));
  await h.ctx.services.inbox.scanOnce();
  expect(await h.ctx.services.inbox.scanOnce()).toBe(1);
}
/** Leaves a video as a restore does when the drive can't read its file (BAK-4.16). */
function lose(h: Harness, id: string): void {
  rmSync(h.ctx.paths.videoFile(id));
  h.ctx.services.videos.patch(id, {
    has_file: 0,
    file_missing: 1,
    status: 'error',
    error: FILE_NOT_RESTORED,
    file_size: null,
  });
}
/** What the previous release did with the original of such a video: a duplicate, still in Originals. */
function recordedBefore(h: Harness, name: string): void {
  h.ctx.db.run(
    'UPDATE originals SET duplicate_of = video_id, video_id = NULL WHERE file_name = ?',
    `${name}.mp4`,
  );
}
async function upload(h: Harness, file: string): Promise<UploadInfo> {
  const data = readFileSync(file);
  const up = await h.api<UploadInfo>('POST', '/api/uploads', {
    name: 'IMG_1.MOV',
    size: data.length,
    quickHash: await blobFingerprint(new Blob([new Uint8Array(data)])),
  });
  if (up.status !== 'uploading') return up;
  const res = await (
    await h.app()
  ).inject({
    method: 'PATCH',
    url: `/api/uploads/${up.id}`,
    headers: {
      host: 'localhost:4747',
      'content-type': 'application/offset+octet-stream',
      'upload-offset': '0',
    },
    payload: data,
  });
  expect(res.statusCode, res.body).toBe(200);
  return JSON.parse(res.body) as UploadInfo;
}
/** A clip that has lost its file, cut from a longer video that was then deleted for good. */
async function orphanClip(h: Harness): Promise<{ clip: string; file: string }> {
  const long = await importTestVideo(h, 'Long', { seconds: 4 });
  const file = copyOf(h, 'Long');
  await h.api('POST', `/api/videos/${long}/clips`, { parts: [{ startMs: 1000, endMs: 3000 }] });
  await h.drain();
  await h.api('POST', '/api/trash/empty');
  const [clip] = (await h.api<VideoPage>('GET', '/api/videos')).items;
  lose(h, clip!.id);
  return { clip: clip!.id, file };
}

describe('the original of a video without its file', () => {
  it('ADD-5.4: after a restore that could not read it, the file put in the Inbox goes back into the same video', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class', { seconds: 3 });
    const other = await importTestVideo(h, 'Other');
    await h.api('PATCH', `/api/videos/${id}`, { title: 'Swingout class', notes: 'Frame' });
    await h.api('PUT', `/api/videos/${id}/categories`, { valueIds: [V.lindy] });
    await h.api('PUT', `/api/videos/${id}/tags`, { tags: ['turns'] });
    await h.api('POST', `/api/videos/${id}/markers`, { timeMs: 1500, label: 'Kick' });
    await h.api('POST', `/api/videos/${id}/loops`, { name: 'A', startMs: 500, endMs: 1500 });
    await h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: 1200 });
    h.ctx.services.practice.write([other, id]);
    const file = copyOf(h, 'Class');
    const before = await detail(h, id);
    const drive = join(h.base, 'volumes', 'Backup');
    mkdirSync(drive, { recursive: true });
    await h.api('PUT', '/api/backup/target', { path: drive });
    await h.api('POST', '/api/backup/run');
    const onDrive = join(drive, BACKUP_DIR_NAME, 'videos', id, 'video.mp4');
    chmodSync(onDrive, 0o000);

    const n = await harness({ startQueue: false });
    await n.api('POST', '/api/backup/restore', { from: drive });
    expect(await detail(n, id)).toMatchObject({ status: 'error', error: FILE_NOT_RESTORED });
    await intoInbox(n, file);
    expect(await detail(n, id)).toMatchObject({ status: 'processing', error: null });
    n.startQueue();
    await n.drain();
    const after = await detail(n, id);
    expect(after).toMatchObject({
      status: 'ready',
      error: null,
      title: 'Swingout class',
      notes: 'Frame',
      tags: ['turns'],
      practicePosition: 2,
      durationMs: before.durationMs,
      thumbTimeMs: before.thumbTimeMs,
      previewStartMs: before.previewStartMs,
      recordedAt: before.recordedAt,
    });
    expect(after.videoUrl).not.toBeNull();
    expect(after.categories).toEqual(before.categories);
    expect(after.markers).toMatchObject([{ timeMs: 1500, label: 'Kick' }]);
    expect(after.loops).toMatchObject([{ name: 'A', startMs: 500, endMs: 1500 }]);
    expect(await total(n)).toBe(2);
    expect(existsSync(join(n.ctx.paths.originals, 'Class again.mp4'))).toBe(true);
    expect((await originals(n))[0]).toMatchObject({
      fileName: 'Class again.mp4',
      videoId: id,
      duplicateOf: null,
      removable: true,
    });
  });

  it('ADD-5.4, ADD-6.4: a video whose first shrinking failed takes the file too, and its failed job leaves the Queue', async () => {
    const h = await harness();
    const file = join(h.base, 'first.mp4');
    await makeTestVideo(file, { tag: 'f' });
    const spy = vi
      .spyOn(h.ctx.adapters.media, 'transcode')
      .mockRejectedValue(new Error('Disk full'));
    const id = (await h.ctx.services.inbox.importFile(file))!;
    await h.drain();
    expect(await failed(h)).toHaveLength(1);
    expect((await originals(h))[0]).toMatchObject({
      removable: false,
      usable: true,
      missing: { videoId: id, title: 'first' },
      videoStatus: 'error',
    });
    spy.mockRestore();
    await intoInbox(h, copyOf(h, 'first'));
    expect(await failed(h)).toEqual([]);
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready', error: null });
    expect(await total(h)).toBe(1);
  });

  it('ADD-5.4, ADD-6.2, ADD-7.1: while the video has a job, the same file is a duplicate, kept until the video has its file', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    lose(h, id);
    await h.ctx.services.queue.stop();
    await intoInbox(h, file);
    await intoInbox(h, file);
    expect((await originals(h))[0]).toMatchObject({
      videoId: null,
      duplicateOf: id,
      removable: false,
      usable: false,
      missing: null,
    });
    expect((await removeAll(h)).removed).toBe(0);
    expect(h.trash.trashed).toEqual([]);
    h.startQueue();
    await h.drain();
    expect((await originals(h)).map((o) => o.removable)).toEqual([true, true, true]);
    expect((await removeAll(h)).removed).toBe(3);
  });

  it('ADD-5.5, ADD-6.2, ADD-6.4: when that shrinking fails, the video is as before and the original is kept and can be used again', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    await removeAll(h);
    lose(h, id);
    const spy = vi
      .spyOn(h.ctx.adapters.media, 'transcode')
      .mockRejectedValue(new Error('Disk full'));
    await intoInbox(h, file);
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'error', error: FILE_NOT_RESTORED });
    expect((await failed(h))[0]!.error).toContain('Disk full');
    const [o] = await originals(h);
    expect(o).toMatchObject({ removable: false, usable: true, missing: { videoId: id } });
    expect((await removeAll(h)).removed).toBe(0);
    spy.mockRestore();
    expect(await use(h, o!.id)).toEqual({ videoId: id });
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready', error: null });
    expect((await originals(h))[0]).toMatchObject({ removable: true, usable: false });
  });

  it('ADD-5.6: a video in the trash gets its file back there, with the days it had left', async () => {
    const h = await harness({ clock: 'fake' });
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    lose(h, id);
    await h.api('DELETE', `/api/videos/${id}`);
    (h.clock as FakeClock).advanceMs(10 * 24 * 3600 * 1000);
    await intoInbox(h, file);
    await h.drain();
    const [item] = await trash(h);
    expect(item).toMatchObject({ videoId: id, daysLeft: 20 });
    expect(await total(h)).toBe(0);
    expect((await originals(h))[0]).toMatchObject({ videoId: id, inTrash: true, removable: true });
    await h.api('POST', `/api/trash/${item!.id}/restore`);
    expect(await detail(h, id)).toMatchObject({ status: 'ready', deletedAt: null });
    expect((await originals(h))[0]).toMatchObject({ inTrash: false });
  });

  it('ADD-5.7, ADD-6.3: the original of a clip without its file, whose longer video is gone, is imported as a new video, once', async () => {
    const h = await harness();
    const { clip, file } = await orphanClip(h);
    expect((await originals(h))[0]).toMatchObject({
      removable: false,
      usable: true,
      missing: { videoId: clip },
      videoStatus: 'error',
    });
    expect((await removeAll(h)).removed).toBe(0);
    await intoInbox(h, file);
    await h.drain();
    const items = (await h.api<VideoPage>('GET', '/api/videos')).items;
    expect(items).toHaveLength(2);
    const again = items.find((v) => v.id !== clip)!;
    expect(again).toMatchObject({ title: 'Long again', status: 'ready' });
    expect(await detail(h, clip)).toMatchObject({ status: 'error', error: FILE_NOT_RESTORED });
    // Once more: a duplicate of the new video. The old original isn't needed any more either.
    await intoInbox(h, file);
    expect(await total(h)).toBe(2);
    const list = await originals(h);
    expect(list[0]).toMatchObject({ duplicateOf: again.id, duplicateTitle: 'Long again' });
    expect(list.map((o) => o.removable)).toEqual([true, true, true]);
  });

  it('ADD-5.7, ADD-7.1: while the longer video is in the trash with its file, its original is a duplicate', async () => {
    const h = await harness();
    const long = await importTestVideo(h, 'Long', { seconds: 4 });
    const file = copyOf(h, 'Long');
    await h.api('POST', `/api/videos/${long}/clips`, { parts: [{ startMs: 0, endMs: 2000 }] });
    await h.drain();
    lose(h, (await h.api<VideoPage>('GET', '/api/videos')).items[0]!.id);
    await intoInbox(h, file);
    expect((await originals(h))[0]).toMatchObject({ duplicateOf: long, removable: true });
    expect(await total(h)).toBe(1);
  });

  it('ADD-6.2: the original of a video deleted for good can be removed', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    lose(h, id);
    await h.api('DELETE', `/api/videos/${id}`);
    expect((await removeAll(h)).removed).toBe(0);
    await h.api('POST', '/api/trash/empty');
    expect((await removeAll(h)).removed).toBe(1);
  });

  it('ADD-5.4, ADD-6.2: with two videos made from one file, the one without its file keeps both originals and gets it back', async () => {
    const h = await harness();
    const a = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    // Until 1.6.0, two copies that arrived at the same moment became two videos.
    const [first] = h.ctx.db.all<{ hash: string }>('SELECT hash FROM originals');
    h.ctx.db.run("UPDATE originals SET hash = 'other'");
    const b = (await h.ctx.services.inbox.importFile(copyOf(h, 'Class', 'Copy.mp4')))!;
    await h.drain();
    h.ctx.db.run('UPDATE originals SET hash = ?', first!.hash);
    expect(await originals(h)).toMatchObject([
      { videoId: b, removable: true },
      { videoId: a, removable: true },
    ]);
    lose(h, b);
    const kept = { removable: false, usable: true, missing: { videoId: b } };
    expect(await originals(h)).toMatchObject([kept, kept]);
    expect((await removeAll(h)).removed).toBe(0);
    await intoInbox(h, file);
    await h.drain();
    expect(await detail(h, b)).toMatchObject({ status: 'ready' });
    expect(await total(h)).toBe(2);
    expect(await originals(h)).toMatchObject([
      { videoId: b, removable: true },
      { videoId: b, removable: true },
      { videoId: a, removable: true },
    ]);
  });

  it('ADD-6.4: "Use this file" works for an original recorded as a duplicate before, and only while the video needs it', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    recordedBefore(h, 'Class');
    const [fine] = await originals(h);
    expect(fine).toMatchObject({ duplicateOf: id, removable: true, usable: false, missing: null });
    await use(h, fine!.id, 409);
    lose(h, id);
    expect((await originals(h))[0]).toMatchObject({
      removable: false,
      usable: true,
      missing: { videoId: id, title: 'Class' },
      videoStatus: 'error',
    });
    await h.ctx.services.queue.stop();
    expect(await use(h, fine!.id)).toEqual({ videoId: id });
    await use(h, fine!.id, 409); // a second click
    h.startQueue();
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready' });
    expect(await originals(h)).toHaveLength(1);
    expect((await originals(h))[0]).toMatchObject({ videoId: id, removable: true });
    await use(h, 999, 404);
  });

  it('ADD-6.4: "Use this file" imports the longer video of a clip as a new one', async () => {
    const h = await harness();
    const { clip } = await orphanClip(h);
    const [o] = await originals(h);
    const { videoId } = await use(h, o!.id);
    expect(videoId).not.toBe(clip);
    await h.drain();
    expect(await detail(h, videoId)).toMatchObject({ title: 'Long', status: 'ready' });
    expect((await originals(h))[0]).toMatchObject({ videoId, duplicateOf: null, removable: true });
    // The app still knows that the clip came from this file: with the new video gone too, it's kept again.
    await h.api('DELETE', `/api/videos/${videoId}`);
    await h.api('POST', '/api/trash/empty');
    expect((await originals(h))[0]).toMatchObject({ removable: false, missing: { videoId: clip } });
  });

  it('ADD-6.3, ADD-6.4: however often it is used, the original of a clip without its file is never forgotten', async () => {
    const h = await harness();
    const { clip } = await orphanClip(h);
    const [o] = await originals(h);
    const gone = async (id: string) => {
      await h.api('DELETE', `/api/videos/${id}`);
      await h.api('POST', '/api/trash/empty');
    };
    const kept = { id: o!.id, removable: false, usable: true, missing: { videoId: clip } };
    // Its shrinking fails, and it's used again for that same new video.
    const spy = vi
      .spyOn(h.ctx.adapters.media, 'transcode')
      .mockRejectedValue(new Error('Disk full'));
    const first = (await use(h, o!.id)).videoId;
    await h.drain();
    spy.mockRestore();
    expect(await use(h, o!.id)).toEqual({ videoId: first });
    await h.drain();
    await gone(first);
    expect(await originals(h)).toMatchObject([kept]);
    // Used once more, for another new video.
    const second = (await use(h, o!.id)).videoId;
    await h.drain();
    await gone(second);
    expect(await originals(h)).toMatchObject([kept]);
    expect((await removeAll(h)).removed).toBe(0);
  });

  it('ADD-6.4, ADD-6.6: another file that took the place of a missing original is never used for its video', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    lose(h, id);
    const place = join(h.ctx.paths.originals, 'Class.mp4');
    const size = readFileSync(place).length;
    await makeTestVideo(place, { seconds: 3, tag: 'other' });
    const [o] = await originals(h);
    expect(o).toMatchObject({ usable: false, missing: { videoId: id } });
    await use(h, o!.id, 409);
    writeFileSync(place, Buffer.alloc(size)); // the page only compares the sizes
    expect((await originals(h))[0]).toMatchObject({ usable: true });
    await use(h, o!.id, 409);
    expect(await detail(h, id)).toMatchObject({ status: 'error', error: FILE_NOT_RESTORED });
  });

  it('ADD-6.5: a new file never takes the place of an original that is not there, and removing one never removes the file of another', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    const place = join(h.ctx.paths.originals, 'Class.mp4');
    rmSync(place); // as after a restore on another Mac
    const file = join(h.base, 'Class.mp4');
    await makeTestVideo(file, { seconds: 3, tag: 'other' });
    const other = (await h.ctx.services.inbox.importFile(file))!;
    await h.drain();
    expect(existsSync(place)).toBe(false);
    expect(existsSync(join(h.ctx.paths.originals, 'Class (1).mp4'))).toBe(true);
    // Earlier versions did give both the same place.
    renameSync(join(h.ctx.paths.originals, 'Class (1).mp4'), place);
    h.ctx.db.run('UPDATE originals SET path = ? WHERE video_id = ?', place, other);
    lose(h, other);
    expect((await removeAll(h)).removed).toBe(1);
    expect(h.trash.trashed).toEqual([]);
    expect(await originals(h)).toMatchObject([{ videoId: other, usable: true }]);
    expect(await detail(h, id)).toMatchObject({ status: 'ready' });
  });

  it('ADD-6.5: names that differ only in capitals or in how an accent is stored are the same place', async () => {
    const h = await harness();
    await importTestVideo(h, 'Clásico');
    const place = join(h.ctx.paths.originals, 'Clásico.mp4');
    const put = async (name: string) => {
      const file = join(h.base, name);
      await makeTestVideo(file, { seconds: 3, tag: name });
      const id = (await h.ctx.services.inbox.importFile(file))!;
      await h.drain();
      return id;
    };
    rmSync(place); // as after a restore on another Mac
    const other = await put('clásico.mp4');
    await put('Cla\u0301sico.mp4');
    const names = readdirSync(h.ctx.paths.originals).map((n) => n.normalize('NFC'));
    expect(names.sort()).toEqual(['Clásico (2).mp4', 'clásico (1).mp4']);
    // Earlier versions did give the missing one's place to another. This part only proves something on the Mac: on CI's
    // Linux disk capitals count, so the first original's file isn't there at all.
    const taken = join(h.ctx.paths.originals, 'clásico.mp4');
    renameSync(join(h.ctx.paths.originals, 'clásico (1).mp4'), taken);
    h.ctx.db.run('UPDATE originals SET path = ? WHERE video_id = ?', taken, other);
    lose(h, other);
    const [, , first] = await originals(h);
    expect(await h.api('POST', '/api/originals/remove', { ids: [first!.id] })).toEqual({
      removed: 1,
    });
    expect(h.trash.trashed).toEqual([]);
    expect(existsSync(taken)).toBe(true);
  });

  it('ADD-5.7, ADD-6.2, ADD-7.1: what a failed cut leaves behind does not count as a clip without its file', async () => {
    const h = await harness();
    const long = await importTestVideo(h, 'Long', { seconds: 4 });
    const file = copyOf(h, 'Long');
    const spy = vi.spyOn(h.ctx.adapters.media, 'cut').mockRejectedValueOnce(new Error('Disk full'));
    await h.api('POST', `/api/videos/${long}/clips`, { parts: [{ startMs: 1000, endMs: 3000 }] });
    await h.drain();
    const [job] = await failed(h);
    await h.api('POST', `/api/jobs/${job!.id}/retry`);
    await h.drain();
    expect(spy).toHaveBeenCalledTimes(2);
    // The clip has its file. Before 1.18.0, the first try left a video that never had one (CLP-2.3).
    h.ctx.services.videos.create({
      kind: 'local',
      status: 'error',
      title: 'Long – part 1',
      parent_id: long,
    });
    await h.api('POST', '/api/trash/empty');
    const files = h.ctx.db.all('SELECT has_file, file_missing FROM videos ORDER BY has_file');
    expect(files).toEqual([
      { has_file: 0, file_missing: 0 },
      { has_file: 1, file_missing: 0 },
    ]);
    expect(await originals(h)).toMatchObject([{ removable: true, missing: null }]);
    expect(await upload(h, file)).toMatchObject({ status: 'duplicate' });
    await intoInbox(h, file);
    expect((await originals(h))[0]).toMatchObject({ duplicateOf: long, removable: true });
  });

  it('ADD-6.2, ADD-6.4: an original in a folder the app cannot enter has no button, and the others work', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    await importTestVideo(h, 'Other');
    lose(h, id);
    const closed = join(h.base, 'closed');
    mkdirSync(closed);
    h.ctx.db.run('UPDATE originals SET path = ? WHERE video_id = ?', join(closed, 'x.mp4'), id);
    chmodSync(closed, 0o000);
    try {
      expect(await originals(h)).toMatchObject([
        { removable: true },
        { removable: false, usable: false, missing: { videoId: id } },
      ]);
      const [, o] = await originals(h);
      await use(h, o!.id, 409);
      expect((await removeAll(h)).removed).toBe(1);
    } finally {
      chmodSync(closed, 0o755);
    }
  });

  it('ADD-6.6: when "Use this file" fails, the video and the original stay as they were', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    lose(h, id);
    const jobs = () => h.ctx.db.all('SELECT * FROM jobs ORDER BY id');
    h.ctx.db.run("UPDATE jobs SET status = 'error', error = 'Disk full' WHERE video_id = ?", id);
    const [o] = await originals(h);
    const before = { video: await detail(h, id), jobs: jobs() };
    const json = readFileSync(h.ctx.paths.sidecar(id), 'utf8');
    // A full disk often shows only when the database saves, after everything else.
    const { db } = h.ctx;
    const tx = db.tx.bind(db);
    const disk = vi.spyOn(db, 'tx').mockImplementationOnce((fn) =>
      tx(() => {
        fn();
        throw new Error('database or disk is full');
      }),
    );
    await use(h, o!.id, 500);
    disk.mockRestore();
    expect({ video: await detail(h, id), jobs: jobs() }).toEqual(before);
    expect(await originals(h)).toEqual([o]);
    expect(readFileSync(h.ctx.paths.sidecar(id), 'utf8')).toBe(json);
    expect(await use(h, o!.id)).toEqual({ videoId: id });
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready' });

    // The same when it would add a video, for a clip.
    const c = await harness();
    await orphanClip(c);
    const [long] = await originals(c);
    const folders = readdirSync(c.ctx.paths.videos);
    const spy = vi.spyOn(c.ctx.services.queue, 'enqueue').mockImplementation(() => {
      throw new Error('database or disk is full');
    });
    await use(c, long!.id, 500);
    spy.mockRestore();
    expect(await total(c)).toBe(1);
    expect(await originals(c)).toEqual([long]);
    expect(readdirSync(c.ctx.paths.videos)).toEqual(folders);
  });

  it('ADD-5.8: a file that cannot be taken in is in the Inbox again, and goes in 5 minutes later', async () => {
    const h = await harness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    const fresh = join(h.base, 'New one.mp4');
    await makeTestVideo(fresh, { seconds: 3, tag: 'new' });
    lose(h, id);
    const inbox = h.ctx.services.settings.inboxPath();
    mkdirSync(inbox, { recursive: true });
    copyFileSync(file, join(inbox, 'Class again.mp4'));
    copyFileSync(fresh, join(inbox, 'New one.mp4'));
    const list = await originals(h);
    const json = readFileSync(h.ctx.paths.sidecar(id), 'utf8');
    clock.advanceMs(1000);
    const folders = readdirSync(h.ctx.paths.videos);
    const spy = vi.spyOn(h.ctx.services.queue, 'enqueue').mockImplementation(() => {
      throw new Error('database or disk is full');
    });
    await h.ctx.services.inbox.scanOnce();
    expect(await h.ctx.services.inbox.scanOnce()).toBe(0);
    expect(spy).toHaveBeenCalledTimes(2);
    // It isn't read again on every scan.
    clock.advanceMs(4 * 60_000);
    for (let i = 0; i < 4; i++) await h.ctx.services.inbox.scanOnce();
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
    expect(readdirSync(inbox).sort()).toEqual(['Class again.mp4', 'New one.mp4']);
    expect(readdirSync(h.ctx.paths.originals)).toEqual(['Class.mp4']);
    expect(await originals(h)).toEqual(list);
    expect(await total(h)).toBe(1);
    expect(readdirSync(h.ctx.paths.videos)).toEqual(folders);
    expect(await detail(h, id)).toMatchObject({ status: 'error', error: FILE_NOT_RESTORED });
    expect(readFileSync(h.ctx.paths.sidecar(id), 'utf8')).toBe(json);
    clock.advanceMs(60_000);
    await h.ctx.services.inbox.scanOnce();
    expect(await h.ctx.services.inbox.scanOnce()).toBe(2);
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready' });
    expect(await total(h)).toBe(2);
    expect(readdirSync(inbox)).toEqual([]);
  });

  it('ADD-5.8: a file that could not be taken in is tried again at once when its size changes', async () => {
    const h = await harness({ clock: 'fake' });
    const inbox = h.ctx.services.settings.inboxPath();
    mkdirSync(inbox, { recursive: true });
    const file = join(inbox, 'Class.mp4');
    await makeTestVideo(file, { tag: 'a' });
    const spy = vi.spyOn(h.ctx.services.queue, 'enqueue').mockImplementationOnce(() => {
      throw new Error('database or disk is full');
    });
    await h.ctx.services.inbox.scanOnce();
    expect(await h.ctx.services.inbox.scanOnce()).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
    await makeTestVideo(file, { seconds: 3, tag: 'a' });
    await h.ctx.services.inbox.scanOnce();
    expect(await h.ctx.services.inbox.scanOnce()).toBe(1);
  });

  it('ADD-5.8: also when the database cannot be read any more, the file goes back where it was', async () => {
    const h = await harness({ startQueue: false });
    const file = join(h.base, 'Class.mp4');
    await makeTestVideo(file, { tag: 'a' });
    const { db } = h.ctx;
    const all = db.all.bind(db);
    let broken = false;
    const fail = () => {
      throw new Error('disk I/O error');
    };
    vi.spyOn(db, 'all').mockImplementation((sql, ...params) => {
      if (sql.includes('WHERE hash = ?')) broken = true;
      return broken ? fail() : all(sql, ...params);
    });
    const get = db.get.bind(db);
    vi.spyOn(db, 'get').mockImplementation((sql, ...params) =>
      broken ? fail() : get(sql, ...params),
    );
    await expect(h.ctx.services.inbox.importFile(file)).rejects.toThrow('disk I/O error');
    vi.restoreAllMocks();
    expect(existsSync(file)).toBe(true);
    expect(readdirSync(h.ctx.paths.originals)).toEqual([]);
  });

  it('ADD-6.4: an original whose own file is gone says so but has no button', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    lose(h, id);
    rmSync(join(h.ctx.paths.originals, 'Class.mp4'));
    const [o] = await originals(h);
    expect(o).toMatchObject({ removable: false, usable: false, missing: { videoId: id } });
    await use(h, o!.id, 409);
  });
});

describe('the same from a phone', () => {
  it('PHN-2.12, PHN-2.27: a file its video is missing is uploaded and goes back into that video', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    expect(await upload(h, file)).toMatchObject({ status: 'duplicate' });
    lose(h, id);
    expect(await upload(h, file)).toMatchObject({
      status: 'imported',
      videoId: id,
      videoTitle: 'Class',
      duplicateOf: null,
    });
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready' });
    expect(await total(h)).toBe(1);
    expect(await upload(h, file)).toMatchObject({
      status: 'duplicate',
      duplicateOf: { videoId: id },
    });
  });

  it('PHN-2.13, PHN-2.27: also when only the full hash knows the file', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    h.ctx.db.run("UPDATE originals SET quick_hash = NULL, removed_at = '2026-01-01T00:00:00.000Z'");
    lose(h, id);
    expect(await upload(h, file)).toMatchObject({ status: 'imported', videoId: id });
  });

  it('PHN-2.27: the longer video of a clip without its file is uploaded and becomes a new video', async () => {
    const h = await harness();
    const { clip, file } = await orphanClip(h);
    const up = await upload(h, file);
    expect(up).toMatchObject({ status: 'imported', videoTitle: 'IMG_1' });
    expect(up.videoId).not.toBe(clip);
    await h.drain();
    expect(await total(h)).toBe(2);
  });

  it('ADD-5.8, PHN-2.28: an upload that cannot be taken in fails, leaves nothing on the Mac and can be sent again', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    lose(h, id);
    const before = await detail(h, id);
    const list = await originals(h);
    const spy = vi.spyOn(h.ctx.services.queue, 'enqueue').mockImplementationOnce(() => {
      throw new Error('database or disk is full');
    });
    expect(await upload(h, file)).toMatchObject({
      status: 'failed',
      videoId: null,
      error: 'database or disk is full',
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(readdirSync(h.ctx.paths.uploads)).toEqual([]);
    expect(readdirSync(h.ctx.paths.originals)).toEqual(['Class.mp4']);
    expect(await originals(h)).toEqual(list);
    expect(await detail(h, id)).toEqual(before);
    expect(await upload(h, file)).toMatchObject({ status: 'imported', videoId: id });
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready' });
  });

  it('PHN-2.28: when the Mac cannot even record that an upload failed, it starts again from the beginning', async () => {
    const h = await harness({ startQueue: false });
    const file = join(h.base, 'New.mp4');
    await makeTestVideo(file, { tag: 'n' });
    const { db } = h.ctx;
    const run = db.run.bind(db);
    let broken = false;
    vi.spyOn(db, 'run').mockImplementation((sql, ...params) => {
      if (sql.includes('INTO originals')) broken = true;
      if (broken) throw new Error('disk I/O error');
      return run(sql, ...params);
    });
    await expect(upload(h, file)).rejects.toThrow('disk I/O error');
    vi.restoreAllMocks();
    expect(readdirSync(h.ctx.paths.uploads)).toEqual([]);
    expect(readdirSync(h.ctx.paths.originals)).toEqual([]);
    expect(await total(h)).toBe(0);
    const { id } = h.ctx.db.get<{ id: string }>('SELECT id FROM uploads')!;
    const asked = await h.api<UploadInfo>('GET', `/api/uploads/${id}`);
    expect(asked).toMatchObject({ status: 'uploading', offset: 0 });
    expect(await upload(h, file)).toMatchObject({ id, status: 'imported' });
  });

  it('PHN-2.27: a video in the trash gets its file from the phone and stays there', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Class');
    const file = copyOf(h, 'Class');
    lose(h, id);
    await h.api('DELETE', `/api/videos/${id}`);
    expect(await upload(h, file)).toMatchObject({ status: 'imported', videoId: id });
    await h.drain();
    expect(await trash(h)).toHaveLength(1);
    expect(await total(h)).toBe(0);
  });
});
