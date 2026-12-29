// Files in the trash's folder that no item has: shown, added to the library, or deleted with "Empty now" (CLP-4.12 to
// CLP-4.14, ADR 0017).
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import type { TrashFiles, TrashItem, VideoDetail, VideoPage } from '../../src/shared/types.ts';
import { makeVideo } from '../helpers/fixtures.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';

const DATE = new Date('2026-11-03T10:00:00.000Z');
const TITLE = 'Video from the trash, 3 Nov 2026';

let h: Harness;
let clock: FakeClock;
const closed: string[] = [];
beforeEach(async () => {
  clock = new FakeClock();
  h = await createHarness({ clock });
});
afterEach(async () => {
  for (const path of closed.splice(0)) if (existsSync(path)) chmodSync(path, 0o755);
  await h.close();
});

const listed = () => h.api<TrashFiles>('GET', '/api/trash/files');
const left = async () => (await listed()).files;
const trash = () => h.api<TrashItem[]>('GET', '/api/trash');
const videos = async () => (await h.api<VideoPage>('GET', '/api/videos')).items;
const empty = (files?: number[]) =>
  h.api<{ purged: number }>('POST', '/api/trash/empty', files ? { files } : undefined);
const inFolder = (folder: number) => join(h.ctx.paths.trashItemDir(folder), 'video.mp4');

/** A file in the trash's folder that no item has. */
function leave(folder: number, content = 'a file', date = DATE): string {
  mkdirSync(h.ctx.paths.trashItemDir(folder), { recursive: true });
  const file = inFolder(folder);
  writeFileSync(file, content);
  utimesSync(file, date, date);
  return file;
}
/** The same with a real video, which also has a preview. */
async function leaveVideo(folder: number): Promise<{ file: string; bytes: Buffer }> {
  h.startQueue();
  const id = await importTestVideo(h, 'Source');
  mkdirSync(h.ctx.paths.trashItemDir(folder), { recursive: true });
  const file = inFolder(folder);
  cpSync(h.ctx.paths.videoFile(id), file);
  writeFileSync(join(h.ctx.paths.trashItemDir(folder), 'preview.mp4'), 'an old preview');
  utimesSync(file, DATE, DATE);
  h.ctx.services.trash.trashVideo(id, 'deleted');
  await empty();
  return { file, bytes: readFileSync(file) };
}
/** A video kept as a link only, with its file in the trash. */
function trashed(title: string): { id: string; item: number } {
  const id = makeVideo(h, title, { source_url: 'https://www.youtube.com/watch?v=abcdefghijk' });
  mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
  writeFileSync(h.ctx.paths.videoFile(id), title);
  h.ctx.services.videos.patch(id, { kind: 'local', status: 'ready', has_file: 1 });
  return { id, item: h.ctx.services.trash.trashFile(id) };
}
/** Nothing can be taken from this folder, as from one locked in Finder. */
function lock(path: string): void {
  chmodSync(path, 0o555);
  closed.push(path);
}

it('CLP-4.12: the trash lists its files that no item has, the newest first, and not those of its items', async () => {
  const { item } = trashed('Kept');
  expect(await left()).toEqual([]);
  leave(40, 'older', new Date('2026-10-18T10:00:00.000Z'));
  leave(41, 'the newer');
  // Not files of a video.
  mkdirSync(h.ctx.paths.trashItemDir(42));
  mkdirSync(join(h.ctx.paths.trashItemDir(43), 'video.mp4'), { recursive: true });
  mkdirSync(join(h.ctx.paths.trash, 'notes'));
  expect(await left()).toEqual([
    { id: 41, size: 'the newer'.length, date: DATE.toISOString() },
    { id: 40, size: 'older'.length, date: '2026-10-18T10:00:00.000Z' },
  ]);
  // The previous phone app would offer to restore them.
  expect((await trash()).map((t) => t.id)).toEqual([item]);
});

it('CLP-4.12: a folder with the number of a deleted video’s item is no item’s either', async () => {
  const id = makeVideo(h, 'Deleted');
  h.ctx.services.trash.trashVideo(id, 'deleted');
  const [item] = await trash();
  leave(item!.id);
  expect((await left()).map((f) => f.id)).toEqual([item!.id]);
});

it('CLP-4.12: such a file is not deleted after 30 days', async () => {
  const file = leave(40);
  const { item } = trashed('Kept');
  clock.advanceDays(31);
  h.ctx.services.trash.purgeExpired();
  expect(existsSync(inFolder(item))).toBe(false);
  expect(readFileSync(file, 'utf8')).toBe('a file');
  expect(await left()).toHaveLength(1);
});

it('CLP-4.15: the list says when the library is empty, by the rule of a restore', async () => {
  leave(40);
  expect((await listed()).libraryEmpty).toBe(true);
  const id = makeVideo(h, 'Deleted');
  expect((await listed()).libraryEmpty).toBe(false);
  // One in the trash is still in the library, and a restore refuses it too.
  h.ctx.services.trash.trashVideo(id, 'deleted');
  expect((await listed()).libraryEmpty).toBe(false);
  await empty();
  expect((await listed()).libraryEmpty).toBe(true);
});

it('CLP-4.13: "Add to the library" makes it a new video with the same file, new pictures and no other details', async () => {
  const { file, bytes } = await leaveVideo(40);
  const { videoId } = await h.api<{ videoId: string }>('POST', '/api/trash/files/40/add', {
    title: TITLE,
  });
  await h.drain();
  const v = await h.api<VideoDetail>('GET', `/api/videos/${videoId}`);
  expect(v).toMatchObject({
    title: TITLE,
    kind: 'local',
    status: 'ready',
    error: null,
    width: 640,
    height: 360,
    fileSize: bytes.length,
    sourceUrl: null,
    tags: [],
    markers: [],
    notes: '',
  });
  expect(v.durationMs).toBeGreaterThan(1500);
  expect(v.thumbUrl).not.toBeNull();
  expect(readFileSync(h.ctx.paths.videoFile(videoId)).equals(bytes)).toBe(true);
  expect(statSync(h.ctx.paths.thumb(videoId)).size).toBeGreaterThan(0);
  expect(readFileSync(h.ctx.paths.preview(videoId), 'latin1')).not.toBe('an old preview');
  expect(existsSync(h.ctx.paths.trashItemDir(40))).toBe(false);
  expect(existsSync(file)).toBe(false);
  expect(await left()).toEqual([]);
  expect((await videos()).map((x) => x.id)).toEqual([videoId]);
});

it('CLP-4.13: a file that cannot be read as a video stays where it is, and the answer says why', async () => {
  const file = leave(40);
  const add = () =>
    h.api<{ error: string; message: string }>(
      'POST',
      '/api/trash/files/40/add',
      { title: TITLE },
      409,
    );
  expect((await add()).error).toBe('not_a_video');
  // Nor one without a length, of which no picture can be made.
  const info = { width: 640, height: 360, rotation: 0, fps: 25, hasAudio: false };
  vi.spyOn(h.ctx.adapters.media, 'probe').mockResolvedValueOnce({
    ...info,
    durationMs: 0,
    creationTime: null,
  });
  expect((await add()).error).toBe('not_a_video');
  // The file may be fine when it couldn't be checked: the answer doesn't say that it's no video.
  vi.spyOn(h.ctx.adapters.media, 'probe').mockRejectedValueOnce(
    new Error('ffprobe: spawn ffprobe ENOENT'),
  );
  expect(await add()).toEqual({ error: 'not_read', message: 'ffprobe: spawn ffprobe ENOENT' });
  chmodSync(file, 0o000);
  expect(await add()).toMatchObject({
    error: 'not_read',
    message: expect.stringContaining('Permission denied') as string,
  });
  chmodSync(file, 0o644);
  expect(readFileSync(file, 'utf8')).toBe('a file');
  expect(await videos()).toEqual([]);
  expect(await left()).toHaveLength(1);
});

it('CLP-4.13: a file that cannot be moved stays where it is, and leaves no video', async () => {
  const { file, bytes } = await leaveVideo(40);
  const before = readdirSync(join(h.ctx.paths.videoDir('x'), '..'));
  lock(h.ctx.paths.trashItemDir(40));
  const no = await h.api<{ error: string; message: string }>(
    'POST',
    '/api/trash/files/40/add',
    { title: TITLE },
    409,
  );
  expect(no.error).toBe('not_moved');
  expect(no.message).toContain('EACCES');
  expect(readFileSync(file).equals(bytes)).toBe(true);
  expect(await videos()).toEqual([]);
  expect(readdirSync(join(h.ctx.paths.videoDir('x'), '..'))).toEqual(before);
});

it('CLP-4.13: two clicks add it once, and the file of an item is not added', async () => {
  await leaveVideo(40);
  const { item } = trashed('Kept');
  const app = await h.app();
  const add = (folder: number) =>
    app.inject({
      method: 'POST',
      url: `/api/trash/files/${folder}/add`,
      headers: { host: 'localhost:4747' },
      payload: { title: TITLE },
    });
  const codes = (await Promise.all([add(40), add(40)])).map((r) => r.statusCode).sort();
  expect(codes).toEqual([200, 404]);
  expect((await videos()).filter((v) => v.title === TITLE)).toHaveLength(1);
  expect((await add(item)).statusCode).toBe(404);
  expect(existsSync(inFolder(item))).toBe(true);
});

it('CLP-4.13: a click that reads the file while another one adds it is told that it is gone', async () => {
  await leaveVideo(40);
  const dir = h.ctx.paths.trashItemDir(40);
  vi.spyOn(h.ctx.adapters.media, 'probe').mockImplementationOnce(() => {
    rmSync(dir, { recursive: true });
    return Promise.reject(new Error('No such file or directory'));
  });
  await h.api('POST', '/api/trash/files/40/add', { title: TITLE }, 404);
});

it('CLP-4.14: "Empty now" deletes the files that the page showed, also when they are all there is', async () => {
  leave(40);
  leave(41);
  // Left there after the page was loaded: its question didn't count it.
  leave(42);
  expect(await empty([40, 41])).toEqual({ purged: 2 });
  expect((await left()).map((f) => f.id)).toEqual([42]);
  const { item } = trashed('Kept');
  expect(await empty([42])).toEqual({ purged: 2 });
  expect([existsSync(inFolder(item)), existsSync(inFolder(42))]).toEqual([false, false]);
});

it('CLP-4.14: the previous phone app, which does not show them, leaves them alone', async () => {
  leave(40);
  trashed('Kept');
  expect(await empty()).toEqual({ purged: 1 });
  expect((await h.api<{ purged: number }>('POST', '/api/trash/empty', {})).purged).toBe(0);
  expect(await left()).toHaveLength(1);
});

it('CLP-4.14: a trash folder that cannot be read keeps neither the list of items nor "Empty now" from working', async () => {
  const id = makeVideo(h, 'Deleted');
  h.ctx.services.trash.trashVideo(id, 'deleted');
  leave(40);
  chmodSync(h.ctx.paths.trash, 0o000);
  closed.push(h.ctx.paths.trash);
  await h.api('GET', '/api/trash/files', undefined, 500);
  expect(await trash()).toHaveLength(1);
  // It names a file that can't be looked for now: the items go, and that file stays.
  expect(await empty([40])).toEqual({ purged: 1 });
  chmodSync(h.ctx.paths.trash, 0o755);
  expect((await left()).map((f) => f.id)).toEqual([40]);
});

it('CLP-4.14: one that cannot be deleted stays, and does not keep the others', async () => {
  const file = leave(40);
  leave(41);
  lock(h.ctx.paths.trashItemDir(40));
  expect(await empty([40, 41])).toEqual({ purged: 1 });
  expect((await left()).map((f) => f.id)).toEqual([40]);
  expect(readFileSync(file, 'utf8')).toBe('a file');
});

it('CLP-4.14: a file that an item has got since the page was loaded stays as long as that item does', async () => {
  const { id, item } = trashed('Kept');
  h.ctx.services.trash.trashVideo(id, 'deleted');
  // The deleted video can't go, so its file stays with it (CLP-4.10), though nothing keeps that one from being deleted.
  writeFileSync(join(h.ctx.paths.videoDir(id), 'thumb.jpg'), 'a picture');
  lock(h.ctx.paths.videoDir(id));
  expect(await empty([item])).toEqual({ purged: 0 });
  expect(existsSync(inFolder(item))).toBe(true);
  expect(await trash()).toHaveLength(2);
});

it('CLP-4.14, CLP-4.13: a file that is being added is not deleted meanwhile', async () => {
  await leaveVideo(40);
  leave(41);
  const probe = h.ctx.adapters.media.probe.bind(h.ctx.adapters.media);
  let read = () => {};
  const reading = new Promise<void>((resolve) => (read = resolve));
  let started = () => {};
  const start = new Promise<void>((resolve) => (started = resolve));
  vi.spyOn(h.ctx.adapters.media, 'probe').mockImplementationOnce(async (file) => {
    started();
    await reading;
    return probe(file);
  });
  const adding = h.api<{ videoId: string }>('POST', '/api/trash/files/40/add', { title: TITLE });
  await start;
  expect(await empty([40, 41])).toEqual({ purged: 1 });
  read();
  const { videoId } = await adding;
  expect(existsSync(h.ctx.paths.videoFile(videoId))).toBe(true);
  // One whose adding failed can be deleted again.
  leave(42);
  await h.api('POST', '/api/trash/files/42/add', { title: TITLE }, 409);
  expect(await empty([42])).toEqual({ purged: 1 });
});
