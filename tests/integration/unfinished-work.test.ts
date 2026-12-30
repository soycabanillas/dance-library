// Work that stopped before its end: a video with its whole file becomes ready (SHR-4), and a cut goes on (CLP-2).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  QueueState,
  TrashItem,
  VideoCard,
  VideoDetail,
  VideoPage,
} from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';
import { makeVideo } from '../helpers/fixtures.ts';

const open: Harness[] = [];
const held: (() => void)[] = [];
afterEach(async () => {
  // A test that fails lets the work go too, or the app would wait for it to end.
  held.splice(0).forEach((go) => go());
  for (const h of open.splice(0)) await h.close();
});
async function harness(opts: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness({ startQueue: true, ...opts });
  open.push(h);
  return h;
}

type Tool = 'extractFrame' | 'makePreview' | 'cut';
/** Holds one call of a media tool (the `nth` from now), which is then waiting inside its work, until `go`. */
function hold(h: Harness, tool: Tool, nth = 1) {
  const { media } = h.ctx.adapters;
  const real = media[tool].bind(media) as (...args: unknown[]) => Promise<void>;
  let go = () => {};
  const released = new Promise<void>((resolve) => (go = resolve));
  held.push(() => go());
  let begun = () => {};
  const started = new Promise<void>((resolve) => (begun = resolve));
  let calls = 0;
  const spy = vi.spyOn(media, tool as 'cut').mockImplementation(async (...args) => {
    if (++calls === nth) {
      begun();
      await released;
    }
    await real(...args);
  });
  return { go: () => go(), started, spy };
}
/** Makes one call of a media tool (the `nth` from now) fail. */
function failOnce(h: Harness, tool: Tool, nth = 1) {
  const { media } = h.ctx.adapters;
  const real = media[tool].bind(media) as (...args: unknown[]) => Promise<void>;
  let calls = 0;
  vi.spyOn(media, tool as 'cut').mockImplementation(async (...args) => {
    if (++calls === nth) throw new Error('disk full');
    await real(...args);
  });
}

const detail = (h: Harness, id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const grid = async (h: Harness) =>
  (await h.api<VideoPage>('GET', '/api/videos?sort=title&dir=asc')).items;
const jobs = async (h: Harness) => (await h.api<QueueState>('GET', '/api/jobs')).jobs;
const clipJob = (h: Harness) =>
  h.ctx.db.get<{ id: number }>("SELECT id FROM jobs WHERE type = 'clip'")!.id;
const PARTS = {
  parts: [
    { startMs: 0, endMs: 1000 },
    { startMs: 1000, endMs: 2000 },
  ],
};
const cut = (h: Harness, id: string) => h.api('POST', `/api/videos/${id}/clips`, PARTS);
const start = (h: Harness) => {
  h.ctx.startBackground();
  return h.drain();
};

/** The app that starts after a crash: the library's folder as it is at this moment. */
async function afterCrash(h: Harness): Promise<Harness> {
  const root = join(h.base, 'after-crash');
  mkdirSync(root);
  h.ctx.db.snapshotTo(join(root, 'library.sqlite'));
  for (const dir of ['videos', '.work', 'Originals'])
    cpSync(join(h.ctx.paths.root, dir), join(root, dir), { recursive: true });
  return harness({ libraryRoot: root, startQueue: false });
}
/** Backs up now and restores into an empty library whose app is running. */
async function restored(h: Harness): Promise<Harness> {
  const path = join(h.base, 'volumes', 'Backup');
  mkdirSync(path, { recursive: true });
  await h.api('PUT', '/api/backup/target', { path });
  await h.api('POST', '/api/backup/run');
  const next = await harness({ startQueue: false });
  next.ctx.startBackground();
  await next.api('POST', '/api/backup/restore', { from: path });
  return next;
}
async function plays(h: Harness, id: string): Promise<void> {
  const v = await detail(h, id);
  expect(v).toMatchObject({ kind: 'local', status: 'ready', error: null });
  expect(v.videoUrl).not.toBeNull();
}
/** Its pictures are those that a video gets when nothing goes wrong (THM-1.1, THM-2.1). */
async function hasPictures(h: Harness, id: string): Promise<void> {
  expect(existsSync(h.ctx.paths.thumb(id))).toBe(true);
  expect(existsSync(h.ctx.paths.preview(id))).toBe(true);
  const v = await detail(h, id);
  expect(v.thumbUrl).not.toBeNull();
  expect(v.previewUrl).not.toBeNull();
  expect(v.fileInUse).toBe(false);
}

describe('a video with its whole file that nothing works on', () => {
  for (const tool of ['extractFrame', 'makePreview'] as const) {
    it(`SHR-4.4, SHR-4.5: becomes ready after a restore from a backup made while its pictures were made (${tool})`, async () => {
      const h = await harness();
      const work = hold(h, tool);
      const importing = importTestVideo(h, 'New', { seconds: 6 });
      await work.started;
      const after = await restored(h);
      const [video] = await grid(after);
      await plays(after, video!.id);
      await after.drain();
      await hasPictures(after, video!.id);
      const { previewStartMs, durationMs } = await detail(after, video!.id);
      expect(previewStartMs).toBe(Math.floor(durationMs! * 0.25));
      work.go();
      await importing;
    });

    it(`SHR-4.4, SHR-4.5: so does a clip after a restore (${tool})`, async () => {
      const h = await harness();
      const id = await importTestVideo(h, 'Social');
      const work = hold(h, tool);
      await cut(h, id);
      await work.started;
      const after = await restored(h);
      const clip = (await grid(after)).find((v) => v.title === 'Social – part 1')!;
      await plays(after, clip.id);
      await after.drain();
      await hasPictures(after, clip.id);
      work.go();
      await h.drain();
    });

    it(`SHR-4.4, SHR-4.5, CLP-2.3: so does a clip when the app stopped suddenly, and the cut goes on (${tool})`, async () => {
      const h = await harness();
      const id = await importTestVideo(h, 'Social', { seconds: 4 });
      const work = hold(h, tool);
      await cut(h, id);
      await work.started;
      const clip = (await grid(h)).find((v) => v.title === 'Social – part 1')!;
      const after = await afterCrash(h);
      after.ctx.services.queue.pauseQueue('process', true);
      after.ctx.startBackground();
      await plays(after, clip.id);
      after.ctx.services.queue.pauseQueue('process', false);
      await after.drain();
      const videos = await grid(after);
      expect(videos.map((v) => v.title)).toEqual(['Social – part 1', 'Social – part 2']);
      expect(videos[0]!.id).toBe(clip.id);
      for (const v of videos) {
        await plays(after, v.id);
        await hasPictures(after, v.id);
      }
      work.go();
      await h.drain();
    });
  }

  it('SHR-4.4: also one whose shrink failed at its pictures, when a restore dropped the failed work', async () => {
    const h = await harness();
    failOnce(h, 'makePreview');
    const id = await importTestVideo(h, 'New');
    expect((await detail(h, id)).status).toBe('error');
    const after = await restored(h);
    await plays(after, id);
    await after.drain();
    await hasPictures(after, id);
  });

  it('SHR-4.4, SHR-4.5: a clip whose cut failed plays at once, also while the Queue is paused', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    failOnce(h, 'makePreview');
    const work = hold(h, 'extractFrame');
    await cut(h, id);
    await work.started;
    const clip = (await grid(h)).find((v) => v.id !== id)!;
    h.ctx.services.queue.pauseQueue('process', true);
    work.go();
    await vi.waitFor(() => plays(h, clip.id), 10_000);
    expect((await detail(h, clip.id)).previewUrl).toBeNull();
    expect((await jobs(h)).map((j) => [j.type, j.videoId, j.status])).toEqual([
      ['clip', id, 'error'],
      ['preview', clip.id, 'queued'],
    ]);
    h.ctx.services.queue.pauseQueue('process', false);
    await h.drain();
    await hasPictures(h, clip.id);
  });

  it('SHR-4.5: when its pictures cannot be made, it still plays, and the Queue has the failed work', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'New');
    rmSync(h.ctx.paths.preview(id));
    h.ctx.services.videos.patch(id, { status: 'processing', preview_version: 0 });
    failOnce(h, 'makePreview');
    await start(h);
    expect(await detail(h, id)).toMatchObject({ status: 'ready', error: 'disk full' });
    const [job] = await jobs(h);
    expect(job).toMatchObject({ type: 'preview', videoId: id, status: 'error' });
    await h.api('POST', `/api/jobs/${job!.id}/retry`);
    await h.drain();
    await plays(h, id);
    await hasPictures(h, id);
  });

  it('SHR-4.5: pictures that still waited when the backup was made are made after the restore', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    failOnce(h, 'makePreview');
    const work = hold(h, 'extractFrame');
    await cut(h, id);
    await work.started;
    h.ctx.services.queue.pauseQueue('process', true);
    work.go();
    const clip = (await grid(h)).find((v) => v.id !== id)!;
    await vi.waitFor(() => plays(h, clip.id), 10_000);
    const after = await restored(h);
    await after.api('POST', '/api/queues/process/resume');
    await after.drain();
    await plays(after, clip.id);
    await hasPictures(after, clip.id);
  });

  it('SHR-4.5: a waiting preview does not take the place of a thumbnail that is missing too', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'New');
    h.ctx.services.queue.pauseQueue('process', true);
    await h.api('POST', `/api/videos/${id}/preview`, { startMs: 0, durationMs: 2000 });
    rmSync(h.ctx.paths.thumb(id));
    h.ctx.services.videos.patch(id, { status: 'processing', thumb_version: 0 });
    h.ctx.services.processing.finishStopped();
    // Asked twice, it isn't queued twice.
    h.ctx.services.processing.finishStopped();
    expect(await jobs(h)).toHaveLength(2);
    h.ctx.services.queue.pauseQueue('process', false);
    await h.drain();
    await hasPictures(h, id);
  });

  it('SHR-4.5: while its pictures are on their way, the grid and the page are told, so that they look again', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'New');
    const told = async () => [
      (await grid(h))[0]!.picturesComing,
      (await detail(h, id)).picturesComing,
    ];
    expect(await told()).toEqual([undefined, undefined]);
    const work = hold(h, 'makePreview');
    rmSync(h.ctx.paths.preview(id));
    h.ctx.services.videos.patch(id, { status: 'processing', preview_version: 0 });
    h.ctx.services.processing.finishStopped();
    await work.started;
    expect(await told()).toEqual([true, true]);
    // Work that runs goes on when the Queue is paused; work that waits there may take days.
    h.ctx.services.queue.pauseQueue('process', true);
    expect(await told()).toEqual([true, true]);
    work.go();
    await vi.waitFor(async () => expect(await told()).toEqual([undefined, undefined]), 10_000);
    rmSync(h.ctx.paths.preview(id));
    h.ctx.services.videos.patch(id, { preview_version: 0 });
    h.ctx.services.processing.finishStopped();
    expect(await jobs(h)).toMatchObject([{ type: 'preview', status: 'queued' }]);
    expect(await told()).toEqual([undefined, undefined]);
    h.ctx.services.queue.pauseQueue('process', false);
    expect(await told()).toEqual([true, true]);
    await h.drain();
    expect(await told()).toEqual([undefined, undefined]);
  });

  it('SHR-4.5, THM-1.2, THM-2.3: what I choose while the missing pictures are made is kept', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'New', { seconds: 6 });
    const missing = () =>
      h.ctx.db.run(
        'UPDATE videos SET thumb_version = 0, thumb_time_ms = NULL, preview_version = 0, preview_start_ms = NULL WHERE id = ?',
        id,
      );
    missing();
    let work = hold(h, 'makePreview');
    h.ctx.services.processing.finishStopped();
    await work.started;
    await h.api('POST', `/api/videos/${id}/preview`, { startMs: 3000, durationMs: 2000 });
    work.go();
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ previewStartMs: 3000, previewDurationMs: 2000 });
    expect(work.spy).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), 3000, 2000);

    // The preview chosen while the thumbnail before it is made, and the thumbnail itself.
    missing();
    work = hold(h, 'extractFrame');
    h.ctx.services.processing.finishStopped();
    await work.started;
    await h.api('POST', `/api/videos/${id}/preview`, { startMs: 2500, durationMs: 2000 });
    const chosen = h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: 4000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    work.go();
    await chosen;
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ thumbTimeMs: 4000, previewStartMs: 2500 });
    // The last frame written is the chosen one.
    expect(work.spy.mock.lastCall?.[1]).toBe(4000);
  });

  it('SHR-4.5: a thumbnail made after a failed try clears the old error', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'New');
    h.ctx.services.videos.patch(id, { thumb_version: 0 });
    failOnce(h, 'extractFrame');
    h.ctx.services.processing.finishStopped();
    await h.drain();
    expect(await detail(h, id)).toMatchObject({ status: 'ready', error: 'disk full' });
    await h.api('POST', `/api/jobs/${(await jobs(h))[0]!.id}/retry`);
    await h.drain();
    await plays(h, id);
  });

  it('SHR-4.4: a clip whose frames are read while its cut fails becomes ready too', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    failOnce(h, 'makePreview');
    const cutting = hold(h, 'extractFrame');
    await cut(h, id);
    await cutting.started;
    const clip = (await grid(h)).find((v) => v.id !== id)!;
    let read = () => {};
    const reading = new Promise<void>((resolve) => (read = resolve));
    held.push(() => read());
    cutting.spy.mockImplementationOnce(() => reading);
    const frames = h.api('POST', `/api/videos/${clip.id}/frames`);
    await vi.waitFor(() => expect(cutting.spy).toHaveBeenCalledTimes(2));
    cutting.go();
    await vi.waitFor(() => plays(h, clip.id), 10_000);
    read();
    await frames;
    await h.drain();
  });

  it('SHR-4.6: one whose own work runs, waits, is paused or can be tried again stays as it is', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'New');
    const file = readFileSync(h.ctx.paths.videoFile(id));
    const { db } = h.ctx;
    await h.ctx.services.queue.stop();
    const set = (type: string, status: string) =>
      db.run('UPDATE jobs SET type = ?, status = ? WHERE video_id = ?', type, status, id);
    for (const type of ['download', 'transcode', 'clip'])
      for (const status of ['queued', 'running', 'paused']) {
        h.ctx.services.videos.patch(id, { status: 'processing' });
        set(type, status);
        h.ctx.services.processing.finishStopped();
        expect((await detail(h, id)).status, `${type} ${status}`).toBe('processing');
      }
    h.ctx.services.videos.patch(id, { status: 'error', error: 'disk full' });
    set('transcode', 'error');
    h.ctx.services.processing.finishStopped();
    expect(await detail(h, id)).toMatchObject({ status: 'error', error: 'disk full' });
    set('transcode', 'done');
    h.ctx.services.processing.finishStopped();
    await plays(h, id);
    expect(readFileSync(h.ctx.paths.videoFile(id)).equals(file)).toBe(true);
  });

  it('SHR-4.6: one without its whole file does not become ready', async () => {
    const h = await harness({ startQueue: false });
    const none = makeVideo(h, 'None', { kind: 'local', status: 'error', error: 'broken' });
    const gone = makeVideo(h, 'Gone', { kind: 'local', status: 'processing' });
    h.ctx.services.videos.patch(gone, { has_file: 1, duration_ms: 2000 });
    await start(h);
    expect(await detail(h, none)).toMatchObject({ status: 'error', error: 'broken' });
    expect((await detail(h, gone)).status).toBe('processing');
    expect(await jobs(h)).toEqual([]);
  });

  it('SHR-4.6: a clip that is being made stays as it is while the app checks', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    const work = hold(h, 'makePreview');
    await cut(h, id);
    await work.started;
    const clip = (await grid(h)).find((v) => v.id !== id)!;
    h.ctx.services.processing.finishStopped();
    expect((await detail(h, clip.id)).status).toBe('processing');
    expect((await jobs(h)).map((j) => j.type)).toEqual(['clip']);
    work.go();
    await h.drain();
  });
});

describe('a cut that runs again', () => {
  const titles = async (h: Harness) => (await grid(h)).map((v) => v.title);

  it('CLP-2.1, CLP-2.3: after a failure, Retry keeps the finished part and cuts the other one in the same video', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    await h.api('PUT', `/api/videos/${id}/tags`, { tags: ['herrang'] });
    await h.api('POST', `/api/videos/${id}/markers`, { timeMs: 1500, label: 'in part 2' });
    await h.api('POST', '/api/practice', { ids: [id] });
    failOnce(h, 'cut', 2);
    await cut(h, id);
    await h.drain();
    const [, one, two] = await grid(h);
    await plays(h, one!.id);
    expect(await detail(h, two!.id)).toMatchObject({ status: 'error', videoUrl: null });
    // What I changed meanwhile stays, in both.
    await h.api('PATCH', `/api/videos/${one!.id}`, { title: 'A swingout' });
    await h.api('PATCH', `/api/videos/${two!.id}`, { title: 'B circle' });
    const file = readFileSync(h.ctx.paths.videoFile(one!.id));

    h.ctx.services.queue.pauseQueue('process', true);
    await h.api('POST', `/api/jobs/${clipJob(h)}/retry`);
    expect((await detail(h, two!.id)).status).toBe('processing');
    h.ctx.services.queue.pauseQueue('process', false);
    await h.drain();
    const after = await grid(h);
    expect(after.map((v) => [v.id, v.title])).toEqual([
      [one!.id, 'A swingout'],
      [two!.id, 'B circle'],
    ]);
    expect(readFileSync(h.ctx.paths.videoFile(one!.id)).equals(file)).toBe(true);
    await plays(h, two!.id);
    await hasPictures(h, two!.id);
    const made = await detail(h, two!.id);
    expect(made.tags).toEqual(['herrang']);
    expect(made.markers.map((m) => [m.timeMs, m.label])).toEqual([[500, 'in part 2']]);
    const practice = await h.api<VideoCard[]>('GET', '/api/practice');
    expect(practice.map((v) => v.id)).toEqual([one!.id, two!.id]);
  });

  it('CLP-2.3: a finished part that I put in the practice list keeps its place there', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    const other = makeVideo(h, 'Other');
    await h.api('POST', '/api/practice', { ids: [other, id] });
    failOnce(h, 'cut', 2);
    await cut(h, id);
    await h.drain();
    const [one, two] = h.ctx.db
      .all<{ id: string }>('SELECT id FROM videos WHERE parent_id = ? ORDER BY rowid', id)
      .map((r) => r.id);
    h.ctx.services.practice.add([one!]);
    h.ctx.services.practice.moveToTop(one!);
    await h.api('POST', `/api/jobs/${clipJob(h)}/retry`);
    await h.drain();
    const practice = await h.api<VideoCard[]>('GET', '/api/practice');
    expect(practice.map((v) => v.id)).toEqual([one, other, two]);
  });

  it('CLP-2.3: after the app stopped normally or the cut was paused, no part is made twice', async () => {
    for (const how of ['stop', 'pause'] as const) {
      const h = await harness();
      const id = await importTestVideo(h, 'Social');
      const work = hold(h, 'cut', 2);
      await cut(h, id);
      await work.started;
      const before = (await grid(h)).filter((v) => v.id !== id).map((v) => v.id);
      const { queue } = h.ctx.services;
      const stopped = how === 'stop' ? queue.stop() : queue.pauseJob(clipJob(h));
      work.go();
      await stopped;
      if (how === 'stop') await start(h);
      else {
        await vi.waitFor(() => expect(h.ctx.services.processing.usesFile(before[1]!)).toBe(false));
        // Its part waits with it.
        expect((await detail(h, before[1]!)).status).toBe('processing');
        queue.resumeJob(clipJob(h));
        await h.drain();
      }
      expect((await grid(h)).map((v) => v.id)).toEqual(before);
      expect(await titles(h)).toEqual(['Social – part 1', 'Social – part 2']);
      for (const v of before) await plays(h, v);
    }
  });

  for (const how of ['deleted', 'deleted for good', 'kept as a link only'] as const)
    it(`CLP-2.3: a finished part that was ${how} in the meantime stays so`, async () => {
      const h = await harness();
      await h.api('POST', '/api/add', {
        text: 'https://www.youtube.com/watch?v=again000001',
        mode: 'download',
      });
      await h.drain();
      const id = (await grid(h))[0]!.id;
      await h.api('POST', '/api/practice', { ids: [id] });
      failOnce(h, 'cut', 2);
      await cut(h, id);
      await h.drain();
      const [one, two] = h.ctx.db
        .all<{ id: string }>('SELECT id FROM videos WHERE parent_id = ? ORDER BY rowid', id)
        .map((r) => r.id);
      if (how === 'kept as a link only') await h.api('POST', `/api/videos/${one}/keep-link-only`);
      else await h.api('DELETE', `/api/videos/${one}`);
      if (how === 'deleted for good') await h.api('POST', '/api/trash/empty');
      await h.api('POST', `/api/jobs/${clipJob(h)}/retry`);
      await h.drain();
      const kept = how === 'kept as a link only';
      expect((await grid(h)).map((v) => v.id).sort()).toEqual((kept ? [one, two] : [two]).sort());
      if (kept) expect(await detail(h, one!)).toMatchObject({ kind: 'linked', status: 'linked' });
      if (how === 'deleted') expect((await detail(h, one!)).deletedAt).not.toBeNull();
      await plays(h, two!);
      const practice = await h.api<VideoCard[]>('GET', '/api/practice');
      expect(practice.map((v) => v.id)).toEqual(kept ? [one, two] : [two]);
      expect(await jobs(h)).toEqual([]);
    });

  it('CLP-2.3: an unfinished part that I deleted is made as a new video, so nothing of the original is lost', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    failOnce(h, 'cut', 2);
    await cut(h, id);
    await h.drain();
    const [, one, two] = await grid(h);
    await h.api('DELETE', `/api/videos/${two!.id}`);
    await h.api('POST', `/api/jobs/${clipJob(h)}/retry`);
    await h.drain();
    const after = await grid(h);
    expect(after.map((v) => v.title)).toEqual(['Social – part 1', 'Social – part 2']);
    expect(after[0]!.id).toBe(one!.id);
    expect(after[1]!.id).not.toBe(two!.id);
    expect((await detail(h, two!.id)).deletedAt).not.toBeNull();
  });

  it('CLP-2.3: an unfinished part says "Error" when its paused cut goes away with the original', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    const work = hold(h, 'cut', 2);
    await cut(h, id);
    await work.started;
    h.ctx.services.queue.pauseJob(clipJob(h));
    work.go();
    const two = (await grid(h)).find((v) => v.title === 'Social – part 2')!;
    await vi.waitFor(() => expect(h.ctx.services.processing.usesFile(two.id)).toBe(false));
    await h.api('DELETE', `/api/videos/${id}`);
    await h.api('POST', '/api/trash/empty');
    expect((await grid(h)).map((v) => [v.title, v.status])).toEqual([
      ['Social – part 1', 'ready'],
      ['Social – part 2', 'error'],
    ]);
  });

  it('CLP-2.3: so does one that I deleted while its cut was paused, when I restore it after the cut', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    const work = hold(h, 'cut', 2);
    await cut(h, id);
    await work.started;
    h.ctx.services.queue.pauseJob(clipJob(h));
    work.go();
    const two = (await grid(h)).find((v) => v.title === 'Social – part 2')!;
    await vi.waitFor(() => expect(h.ctx.services.processing.usesFile(two.id)).toBe(false));
    await h.api('DELETE', `/api/videos/${two.id}`);
    h.ctx.services.queue.resumeJob(clipJob(h));
    await h.drain();
    const item = (await h.api<TrashItem[]>('GET', '/api/trash')).find((t) => t.videoId === two.id)!;
    await h.api('POST', `/api/trash/${item.id}/restore`);
    expect((await detail(h, two.id)).status).toBe('error');
  });

  it('CLP-2.3: a part without a file that an earlier cut left on "Shrinking" says "Error" at the next start and can be deleted', async () => {
    const h = await harness({ startQueue: false });
    const old = makeVideo(h, 'Old – part 1', {
      kind: 'local',
      status: 'processing',
      parent_id: 'gone0000001',
    });
    await start(h);
    expect((await detail(h, old)).status).toBe('error');
    await h.api('DELETE', `/api/videos/${old}`);
    expect(await grid(h)).toEqual([]);
  });

  it('CLP-2.3: the unfinished part of a cut that still waits keeps its status when the app starts', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Social');
    const work = hold(h, 'cut', 2);
    await cut(h, id);
    await work.started;
    const after = await afterCrash(h);
    after.ctx.services.queue.pauseQueue('process', true);
    after.ctx.startBackground();
    const waiting = (await grid(after)).find((v) => v.title === 'Social – part 2')!;
    expect(waiting.status).toBe('processing');
    work.go();
    await h.drain();
  });
});
