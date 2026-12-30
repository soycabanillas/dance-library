import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sourceUrlAt } from '../../src/shared/source-url.ts';
import type {
  AddResultItem,
  QueueState,
  TrashItem,
  VideoCard,
  VideoDetail,
  VideoPage,
} from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';
import { V } from '../helpers/fixtures.ts';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ startQueue: true });
});
afterEach(async () => {
  await h.close();
});

const detail = (id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
async function addOne(url: string, mode: 'download' | 'link'): Promise<string> {
  await h.api<{ results: AddResultItem[] }>('POST', '/api/add', { text: url, mode });
  await h.drain();
  const page = await h.api<VideoPage>('GET', '/api/videos?sort=added');
  return page.items[0]!.id;
}

describe('linked videos as library members', () => {
  it('LNK-2.1, LNK-2.2, LNK-2.3, BRW-3.1: linked videos take categories, tags, notes, song, markers and loops, and show up everywhere', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0003', 'link');
    await h.api('PUT', `/api/videos/${id}/categories`, { valueIds: [V.lindy] });
    await h.api('PUT', `/api/videos/${id}/tags`, { tags: ['swingout'] });
    await h.api('PATCH', `/api/videos/${id}`, {
      notes: 'great lead',
      songTitle: 'Jumpin at the Woodside',
    });
    await h.api('POST', `/api/videos/${id}/markers`, { timeMs: 1200, label: 'mine' });
    await h.api('POST', `/api/videos/${id}/loops`, { name: 'Loop 1', startMs: 200, endMs: 900 });
    const d = await detail(id);
    expect(d).toMatchObject({
      kind: 'linked',
      notes: 'great lead',
      songTitle: 'Jumpin at the Woodside',
      tags: ['swingout'],
    });
    expect(d.markers.map((m) => [m.label, m.kind])).toEqual([
      ['Intro', 'chapter'],
      ['Swingout', 'chapter'],
      ['mine', 'user'],
      ['Outro', 'chapter'],
    ]);
    expect(d.loops).toHaveLength(1);
    const q = async (qs: string) =>
      (await h.api<VideoPage>('GET', `/api/videos?${qs}`)).items.map((v) => v.id);
    expect(await q('q=woodside')).toEqual([id]);
    expect(await q(`values=${V.swing}`)).toEqual([id]);
    expect(await q('tags=swingout')).toEqual([id]);
    expect(await q('kind=linked')).toEqual([id]);
    await h.api('POST', '/api/videos/bulk', { ids: [id], addTags: ['bulk'], addToPractice: true });
    const practice = await h.api<VideoCard[]>('GET', '/api/practice');
    expect(practice.map((v) => [v.id, v.kind])).toEqual([[id, 'linked']]);
    expect((await detail(id)).tags).toEqual(['bulk', 'swingout']);
  });

  it('LNK-3.2, LNK-3.3: markers on YouTube open at their time; on Instagram they open the post', async () => {
    const id = await addOne('https://youtu.be/chapter0004', 'link');
    const d = await detail(id);
    expect(d.sourceUrl).toBe('https://www.youtube.com/watch?v=chapter0004');
    const swingout = d.markers.find((m) => m.label === 'Swingout')!;
    expect(sourceUrlAt({ url: d.sourceUrl!, key: d.sourceKey }, swingout.timeMs / 1000)).toBe(
      'https://www.youtube.com/watch?v=chapter0004&t=0s',
    );
    const ig = await addOne('https://www.instagram.com/reel/Reel42/', 'link');
    const di = await detail(ig);
    expect(sourceUrlAt({ url: di.sourceUrl!, key: di.sourceKey }, 12)).toBe(
      'https://www.instagram.com/reel/Reel42/',
    );
  });

  it('LNK-4.1: a downloaded video keeps its source link', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=aaaaaaaaaa9', 'download');
    const d = await detail(id);
    expect(d).toMatchObject({
      kind: 'local',
      status: 'ready',
      sourceUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaa9',
    });
    expect(d.videoUrl).toMatch(/video\.mp4/);
  });
});

describe('switching between link and download', () => {
  it('LNK-5.1, LNK-5.2: Download turns a linked video into a local one with the same ID and all metadata', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0005', 'link');
    await h.api('PUT', `/api/videos/${id}/categories`, { valueIds: [V.balboa] });
    await h.api('PUT', `/api/videos/${id}/tags`, { tags: ['bal-swing'] });
    await h.api('PATCH', `/api/videos/${id}`, {
      title: 'My Balboa',
      notes: 'n',
      songArtist: 'Ella',
    });
    await h.api('POST', `/api/videos/${id}/loops`, { name: 'L', startMs: 100, endMs: 1000 });
    await h.api('POST', `/api/videos/${id}/download`);
    await h.api('POST', `/api/videos/${id}/download`, undefined, 409);
    await h.drain();
    const d = await detail(id);
    expect(d).toMatchObject({
      id,
      kind: 'local',
      status: 'ready',
      title: 'My Balboa',
      notes: 'n',
      songArtist: 'Ella',
      tags: ['bal-swing'],
    });
    expect(d.categories.map((c) => c.path)).toEqual(['Swing › Balboa']);
    expect(d.markers).toHaveLength(3);
    expect(d.loops).toHaveLength(1);
    expect(existsSync(h.ctx.paths.videoFile(id))).toBe(true);
    await h.api('POST', `/api/videos/${id}/download`, undefined, 400);
  });

  it('LNK-5.3, LNK-5.4, LNK-5.5, CLP-4.2: Keep as link only moves the file to the trash, keeps metadata, and restoring makes it local again', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0006', 'download');
    await h.api('PUT', `/api/videos/${id}/tags`, { tags: ['keep'] });
    const d = await h.api<VideoDetail>('POST', `/api/videos/${id}/keep-link-only`);
    expect(d).toMatchObject({
      kind: 'linked',
      status: 'linked',
      videoUrl: null,
      hasTrashedFile: true,
      tags: ['keep'],
    });
    expect(d.markers).toHaveLength(3);
    expect(existsSync(h.ctx.paths.videoFile(id))).toBe(false);
    expect(existsSync(h.ctx.paths.thumb(id))).toBe(true);
    const trash = await h.api<TrashItem[]>('GET', '/api/trash');
    expect(trash).toEqual([
      expect.objectContaining({ kind: 'file', videoId: id, reason: 'link-only' }),
    ]);
    expect(existsSync(join(h.ctx.paths.trashItemDir(trash[0]!.id), 'video.mp4'))).toBe(true);
    expect((await h.api<VideoPage>('GET', '/api/videos')).total).toBe(1);
    await h.api('POST', `/api/trash/${trash[0]!.id}/restore`);
    const back = await detail(id);
    expect(back).toMatchObject({ kind: 'local', status: 'ready', hasTrashedFile: false });
    expect(existsSync(h.ctx.paths.videoFile(id))).toBe(true);
  });

  describe('LNK-5.8: while the app works with the file', () => {
    // A test that fails lets the work go too, or the app would wait for it to end.
    const held: (() => void)[] = [];
    afterEach(() => held.splice(0).forEach((go) => go()));

    /** Holds the next call of a media tool, which is then waiting inside its work, until `go`. */
    function hold(tool: 'extractFrame' | 'makePreview' | 'cut') {
      const { media } = h.ctx.adapters;
      const real = media[tool].bind(media) as (...args: unknown[]) => Promise<void>;
      let go = () => {};
      const released = new Promise<void>((resolve) => (go = resolve));
      held.push(() => go());
      let begun = () => {};
      const started = new Promise<void>((resolve) => (begun = resolve));
      vi.spyOn(media, tool as 'cut').mockImplementationOnce(async (...args) => {
        begun();
        await released;
        await real(...args);
      });
      return { go: () => go(), started };
    }
    const refused = async (id: string) => {
      const res = await h.api<{ error: string }>(
        'POST',
        `/api/videos/${id}/keep-link-only`,
        undefined,
        409,
      );
      expect(res.error).toBe('file_in_use');
      expect(existsSync(h.ctx.paths.videoFile(id))).toBe(true);
      expect(await h.api<TrashItem[]>('GET', '/api/trash')).toEqual([]);
    };
    const allowed = async (id: string) =>
      expect(await h.api<VideoDetail>('POST', `/api/videos/${id}/keep-link-only`)).toMatchObject({
        kind: 'linked',
        error: null,
      });

    for (const tool of ['extractFrame', 'makePreview'] as const)
      it(`LNK-5.8: a new download that has its file but not yet its pictures cannot be kept as a link only (${tool})`, async () => {
        const id = await addOne('https://www.youtube.com/watch?v=chapter0030', 'link');
        const work = hold(tool);
        await h.api('POST', `/api/videos/${id}/download`);
        await work.started;
        expect(await detail(id)).toMatchObject({
          kind: 'local',
          status: 'processing',
          fileInUse: true,
        });
        await refused(id);
        work.go();
        await h.drain();
        expect(await detail(id)).toMatchObject({
          kind: 'local',
          status: 'ready',
          error: null,
          fileInUse: false,
        });
        await allowed(id);
      });

    it('LNK-5.8: nor one whose preview is made again, whether that runs, waits or is paused', async () => {
      const id = await addOne('https://www.youtube.com/watch?v=chapter0031', 'download');
      const { queue } = h.ctx.services;
      const work = hold('makePreview');
      const { jobId } = await h.api<{ jobId: number }>('POST', `/api/videos/${id}/preview`, {
        startMs: 0,
        durationMs: 2000,
      });
      await work.started;
      expect((await detail(id)).status).toBe('ready');
      await refused(id);
      for (const status of ['queued', 'paused']) {
        h.ctx.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, jobId);
        await refused(id);
      }
      work.go();
      await h.drain();
      // One that failed isn't working, and another video's work doesn't matter.
      h.ctx.db.run("UPDATE jobs SET status = 'error' WHERE id = ?", jobId);
      const other = await importTestVideo(h, 'Other');
      queue.pauseQueue('process', true);
      queue.enqueue('preview', other);
      await allowed(id);
    });

    it('LNK-5.8: nor one that is cut into clips, and the cut goes on', async () => {
      const id = await addOne('https://www.youtube.com/watch?v=chapter0032', 'download');
      const work = hold('cut');
      await h.api('POST', `/api/videos/${id}/clips`, {
        parts: [{ startMs: 0, endMs: 1000 }],
      });
      await work.started;
      await refused(id);
      work.go();
      await h.drain();
      const { items } = await h.api<VideoPage>('GET', '/api/videos');
      expect(items).toHaveLength(1);
      expect(await detail(items[0]!.id)).toMatchObject({ parentId: id, status: 'ready' });
    });

    it('LNK-5.8: nor one whose frames are read, to choose a thumbnail from', async () => {
      const id = await addOne('https://www.youtube.com/watch?v=chapter0035', 'download');
      const work = hold('extractFrame');
      const frames = h.api<{ frames: unknown[] }>('POST', `/api/videos/${id}/frames`);
      await work.started;
      await refused(id);
      work.go();
      expect((await frames).frames).toHaveLength(12);
      await allowed(id);
    });

    it('LNK-5.8: a video left as "Shrinking" with nothing working on it can be kept as a link only', async () => {
      // As a restore can leave a new download, whose jobs it drops.
      const id = await addOne('https://www.youtube.com/watch?v=chapter0036', 'download');
      h.ctx.services.videos.patch(id, { status: 'processing' });
      expect((await detail(id)).fileInUse).toBe(false);
      await allowed(id);
    });

    it('LNK-5.8: so can a clip whose cut failed after it got its file', async () => {
      const id = await addOne('https://www.youtube.com/watch?v=chapter0037', 'download');
      vi.spyOn(h.ctx.adapters.media, 'makePreview').mockRejectedValueOnce(new Error('disk full'));
      await h.api('POST', `/api/videos/${id}/clips`, { parts: [{ startMs: 0, endMs: 1000 }] });
      await h.drain();
      const clip = h.ctx.db.get<{ id: string }>('SELECT id FROM videos WHERE parent_id = ?', id)!;
      expect(await detail(clip.id)).toMatchObject({ status: 'processing', fileInUse: false });
      // Another cut of the same original makes new clips, and doesn't touch this one.
      const work = hold('cut');
      await h.api('POST', `/api/videos/${id}/clips`, { parts: [{ startMs: 0, endMs: 1000 }] });
      await work.started;
      await allowed(clip.id);
      work.go();
      await h.drain();
    });

    it('LNK-5.8: a new clip still counts when its original is deleted for good during the cut', async () => {
      const id = await addOne('https://www.youtube.com/watch?v=chapter0038', 'download');
      const work = hold('extractFrame');
      await h.api('POST', `/api/videos/${id}/clips`, { parts: [{ startMs: 0, endMs: 1000 }] });
      await work.started;
      const clip = h.ctx.db.get<{ id: string }>('SELECT id FROM videos WHERE parent_id = ?', id)!;
      // The job goes with the original, but the work goes on.
      await h.api('DELETE', `/api/videos/${id}`);
      await h.api('POST', '/api/trash/empty');
      expect(h.ctx.db.all('SELECT 1 FROM jobs WHERE type = ?', 'clip')).toEqual([]);
      expect((await detail(clip.id)).fileInUse).toBe(true);
      await refused(clip.id);
      work.go();
      await vi.waitFor(async () => expect((await detail(clip.id)).status).toBe('ready'), 20_000);
      await allowed(clip.id);
    });

    it('LNK-5.8: nor a new clip that has its file but not yet its pictures', async () => {
      const id = await addOne('https://www.youtube.com/watch?v=chapter0034', 'download');
      const work = hold('extractFrame');
      await h.api('POST', `/api/videos/${id}/clips`, { parts: [{ startMs: 0, endMs: 1000 }] });
      await work.started;
      // The job is the original's.
      const clip = h.ctx.db.get<{ id: string }>('SELECT id FROM videos WHERE parent_id = ?', id)!;
      expect(await detail(clip.id)).toMatchObject({ status: 'processing', fileInUse: true });
      expect((await detail(clip.id)).videoUrl).not.toBeNull();
      await refused(clip.id);
      work.go();
      await h.drain();
      expect(await detail(clip.id)).toMatchObject({ status: 'ready', error: null });
      await allowed(clip.id);
    });

    it('LNK-5.8: nor one whose thumbnail is made with "Use this frame"', async () => {
      const id = await addOne('https://www.youtube.com/watch?v=chapter0033', 'download');
      const work = hold('extractFrame');
      const chosen = h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: 500 });
      await work.started;
      await refused(id);
      work.go();
      await chosen;
      // Also when it fails, it has ended.
      vi.spyOn(h.ctx.adapters.media, 'extractFrame').mockRejectedValueOnce(new Error('disk full'));
      await h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: 500 }, 500);
      await allowed(id);
    });
  });

  it('CLP-4.9: a file in the trash whose video was downloaded again is never restored over it, nor deleted', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0016', 'download');
    await h.api('POST', `/api/videos/${id}/keep-link-only`);
    const items = () => h.api<TrashItem[]>('GET', '/api/trash');
    const [item] = await items();
    expect(item!.videoHasFile).toBeUndefined();
    const old = join(h.ctx.paths.trashItemDir(item!.id), 'video.mp4');
    writeFileSync(old, 'the older file');
    const { queue } = h.ctx.services;
    queue.pauseQueue('network', true);
    await h.api('POST', `/api/videos/${id}/download`);
    // Another file is on its way: it would replace the restored one.
    for (const status of ['pending', 'downloading', 'processing'] as const) {
      h.ctx.services.videos.patch(id, { status });
      expect(await items()).toMatchObject([
        { id: item!.id, videoHasFile: true, videoGetsFile: true },
      ]);
      await h.api('POST', `/api/trash/${item!.id}/restore`, undefined, 409);
      expect(readFileSync(old, 'utf8')).toBe('the older file');
      expect(existsSync(h.ctx.paths.videoFile(id))).toBe(false);
    }
    queue.pauseQueue('network', false);
    await h.drain();
    expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready' });
    const newer = readFileSync(h.ctx.paths.videoFile(id));
    expect(await items()).toMatchObject([
      { id: item!.id, videoHasFile: true, daysLeft: item!.daysLeft },
    ]);
    expect((await items())[0]).not.toHaveProperty('videoGetsFile');
    // The file is there a moment before its pictures are: "Keep as link only" would still break that work.
    queue.pauseQueue('process', true);
    const job = queue.enqueue('transcode', id);
    expect(await items()).toMatchObject([{ videoHasFile: true, videoGetsFile: true }]);
    h.ctx.db.run('DELETE FROM jobs WHERE id = ?', job);
    queue.pauseQueue('process', false);
    await h.api('POST', `/api/trash/${item!.id}/restore`, undefined, 409);
    expect(await items()).toHaveLength(1);
    expect(readFileSync(old, 'utf8')).toBe('the older file');
    expect(readFileSync(h.ctx.paths.videoFile(id)).equals(newer)).toBe(true);
    // As a link only again, the older file can be restored, and the newer one stays in the trash.
    await h.api('POST', `/api/videos/${id}/keep-link-only`);
    const both = await items();
    expect(both.map((t) => t.videoHasFile)).toEqual([undefined, undefined]);
    await h.api('POST', `/api/trash/${item!.id}/restore`);
    expect(readFileSync(h.ctx.paths.videoFile(id), 'utf8')).toBe('the older file');
    const [left, ...none] = await items();
    expect(none).toEqual([]);
    expect(left).toMatchObject({ videoId: id, videoHasFile: true });
    expect(readFileSync(join(h.ctx.paths.trashItemDir(left!.id), 'video.mp4')).equals(newer)).toBe(
      true,
    );
  });

  it('CLP-4.9: a file cannot be restored while a failed download of its video waits again, nor written over by one after', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0017', 'download');
    await h.api('POST', `/api/videos/${id}/keep-link-only`);
    const items = () => h.api<TrashItem[]>('GET', '/api/trash');
    const [item] = await items();
    // The download of it failed.
    const job = h.ctx.services.queue.enqueue('download', id);
    h.ctx.db.run("UPDATE jobs SET status = 'error', error = 'failed' WHERE id = ?", job);
    // Its shrink would start from the file it left here.
    mkdirSync(h.ctx.paths.workDir(id), { recursive: true });
    writeFileSync(join(h.ctx.paths.workDir(id), 'source.mp4'), 'full size');
    expect(await items()).not.toMatchObject([{ videoHasFile: true }]);
    expect(await detail(id)).toMatchObject({ hasTrashedFile: true });
    for (const status of ['queued', 'running', 'paused']) {
      h.ctx.db.run('UPDATE jobs SET status = ? WHERE id = ?', status, job);
      // Its page doesn't send me to the Trash meanwhile.
      expect(await detail(id)).toMatchObject({ status: 'linked', hasTrashedFile: false });
      expect(await items()).toMatchObject([
        { id: item!.id, videoHasFile: true, videoGetsFile: true },
      ]);
      await h.api('POST', `/api/trash/${item!.id}/restore`, undefined, 409);
    }
    // Once the file is back, that download can't be tried again.
    h.ctx.db.run("UPDATE jobs SET status = 'error' WHERE id = ?", job);
    await h.api('POST', `/api/trash/${item!.id}/restore`);
    expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(() => h.ctx.services.queue.retry(job)).toThrow();
    expect(existsSync(h.ctx.paths.workDir(id))).toBe(false);
  });

  /** A linked video whose download failed, and that failed job. */
  async function failedDownload(url: string): Promise<{ id: string; job: number }> {
    const id = await addOne(url, 'link');
    h.downloader.failNextDownload(url);
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    const [failed] = await inQueue();
    expect(failed).toMatchObject({ type: 'download', videoId: id, status: 'error' });
    return { id, job: failed!.id };
  }
  const inQueue = async () => (await h.api<QueueState>('GET', '/api/jobs')).jobs;

  it('LNK-5.7: a new download takes the place of the one that failed, which cannot be tried again over the new file', async () => {
    const { id, job } = await failedDownload('https://www.youtube.com/watch?v=chapter0018');
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(await inQueue()).toEqual([]);
    // A page that still shows the failed one changes nothing with its Retry. Its number may be the new download's by now.
    const good = readFileSync(h.ctx.paths.videoFile(id));
    const app = await h.app();
    const res = await app.inject({ method: 'POST', url: `/api/jobs/${job}/retry` });
    expect([400, 404]).toContain(res.statusCode);
    await h.drain();
    expect(readFileSync(h.ctx.paths.videoFile(id)).equals(good)).toBe(true);
  });

  it('LNK-5.7: a new download takes the place of one whose shrinking failed', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0019', 'link');
    vi.spyOn(h.ctx.adapters.media, 'transcode').mockRejectedValueOnce(new Error('disk full'));
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    expect(await inQueue()).toMatchObject([{ type: 'transcode', videoId: id, status: 'error' }]);
    await h.api('POST', `/api/videos/${id}/download`);
    await h.drain();
    expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready' });
    expect(await inQueue()).toEqual([]);
  });

  /** A failed job of a video that got its file from a later download, as a version before 1.10.0 left it in the Queue. */
  async function leftOver(type: 'download' | 'transcode'): Promise<{ id: string; job: number }> {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0021', 'download');
    const { queue } = h.ctx.services;
    queue.pauseQueue('network', true);
    queue.pauseQueue('process', true);
    const input = join(h.ctx.paths.workDir(id), 'source.mp4');
    const job = queue.enqueue(type, id, type === 'transcode' ? { input, deleteInput: true } : {});
    h.ctx.db.run("UPDATE jobs SET status = 'error', error = 'failed' WHERE id = ?", job);
    queue.pauseQueue('network', false);
    queue.pauseQueue('process', false);
    writeFileSync(h.ctx.paths.videoFile(id), 'the good file');
    return { id, job };
  }

  for (const status of ['ready', 'error'] as const)
    it(`LNK-5.7: a failed shrink still in the Queue whose input is gone leaves the video's file as it is when it is tried again (${status})`, async () => {
      const { id, job } = await leftOver('transcode');
      if (status === 'error') h.ctx.services.videos.patch(id, { status, error: 'failed' });
      await h.api('POST', `/api/jobs/${job}/retry`);
      await h.drain();
      expect(readFileSync(h.ctx.paths.videoFile(id), 'utf8')).toBe('the good file');
      expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      expect(await inQueue()).toEqual([]);
    });

  it('LNK-5.7: what a failed download had left on the disk goes with it, but not the input of a shrink', async () => {
    const { id, job } = await leftOver('download');
    const part = join(h.ctx.paths.workDir(id), 'source.mp4');
    mkdirSync(h.ctx.paths.workDir(id), { recursive: true });
    writeFileSync(part, 'part of it');
    const shrink = h.ctx.services.queue.enqueue('transcode', id, {
      input: part,
      deleteInput: true,
    });
    h.ctx.db.run("UPDATE jobs SET status = 'paused' WHERE id = ?", shrink);
    await h.api('POST', `/api/jobs/${job}/retry`);
    await h.drain();
    expect(existsSync(part)).toBe(true);
    h.ctx.db.run('DELETE FROM jobs WHERE id = ?', shrink);
    h.ctx.db.run("UPDATE jobs SET status = 'error' WHERE id = ?", job);
    await h.api('POST', `/api/jobs/${job}/retry`);
    await h.drain();
    expect(existsSync(h.ctx.paths.workDir(id))).toBe(false);
  });

  it('LNK-5.7: what an old failed shrink and an old failed download had left goes with the last of the two', async () => {
    const { id, job } = await leftOver('download');
    const { queue } = h.ctx.services;
    mkdirSync(h.ctx.paths.workDir(id), { recursive: true });
    writeFileSync(join(h.ctx.paths.workDir(id), 'part.mp4'), 'part of it');
    const input = join(h.ctx.paths.workDir(id), 'gone.mp4');
    h.ctx.db.run(
      `INSERT INTO jobs (queue, type, video_id, payload, status, created_at, updated_at)
       VALUES ('process', 'transcode', ?, ?, 'error', '2026-12-01', '2026-12-01')`,
      id,
      JSON.stringify({ input, deleteInput: true }),
    );
    queue.retry(job);
    await h.drain();
    const [shrink, ...none] = await inQueue();
    expect(none).toEqual([]);
    await h.api('POST', `/api/jobs/${shrink!.id}/retry`);
    await h.drain();
    expect(await inQueue()).toEqual([]);
    expect(existsSync(h.ctx.paths.workDir(id))).toBe(false);
  });

  it('LNK-5.7: a leftover that cannot be deleted never marks a good video as an error', async () => {
    const { id, job } = await leftOver('download');
    const dir = join(h.ctx.paths.workDir(id), 'locked');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'part.mp4'), 'part of it');
    chmodSync(dir, 0o555);
    try {
      await h.api('POST', `/api/jobs/${job}/retry`);
      await h.drain();
      expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      expect(await inQueue()).toEqual([]);
      // Nor when a shrink has just finished.
      const input = join(h.ctx.paths.workDir(id), 'source.mp4');
      await makeTestVideo(input, { seconds: 2, width: 640, height: 360 });
      h.ctx.services.queue.enqueue('transcode', id, { input, deleteInput: true });
      await h.drain();
      expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      expect(await inQueue()).toEqual([]);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  for (const status of ['ready', 'error'] as const)
    it(`LNK-5.7: a failed download still in the Queue leaves the video's file as it is when it is tried again (${status})`, async () => {
      const url = 'https://www.youtube.com/watch?v=chapter0020';
      const { id, job } = await failedDownload(url);
      // As a version before 1.10.0 left it: the new download worked, and the failed one stayed.
      const failed = h.ctx.db.get<{ created_at: string }>('SELECT * FROM jobs WHERE id = ?', job)!;
      await h.api('POST', `/api/videos/${id}/download`);
      await h.drain();
      h.ctx.db.run(
        `INSERT OR REPLACE INTO jobs (id, queue, type, video_id, status, error, created_at, updated_at)
         VALUES (?, 'network', 'download', ?, 'error', 'failed', ?, ?)`,
        job,
        id,
        failed.created_at,
        failed.created_at,
      );
      writeFileSync(h.ctx.paths.videoFile(id), 'the good file');
      // Trying it again there, and failing again, had also marked the video.
      if (status === 'error') h.ctx.services.videos.patch(id, { status, error: 'failed' });
      const downloads = h.downloader.downloads.length;
      await h.api('POST', `/api/jobs/${job}/retry`);
      await h.drain();
      expect(h.downloader.downloads).toHaveLength(downloads);
      expect(readFileSync(h.ctx.paths.videoFile(id), 'utf8')).toBe('the good file');
      expect(await detail(id)).toMatchObject({ kind: 'local', status: 'ready', error: null });
      expect(await inQueue()).toEqual([]);
    });

  it('LNK-5.3: Keep as link only moves the preview to the trash too', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0007', 'download');
    expect(existsSync(h.ctx.paths.preview(id))).toBe(true);
    await h.api('POST', `/api/videos/${id}/keep-link-only`);
    const [item] = await h.api<TrashItem[]>('GET', '/api/trash');
    expect(existsSync(h.ctx.paths.preview(id))).toBe(false);
    expect(existsSync(join(h.ctx.paths.trashItemDir(item!.id), 'preview.mp4'))).toBe(true);
  });

  it('LNK-5.4: Keep as link only keeps the title, categories, notes, song, loops and source', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0008', 'download');
    await h.api('PUT', `/api/videos/${id}/categories`, { valueIds: [V.balboa] });
    await h.api('PATCH', `/api/videos/${id}`, {
      title: 'My Balboa',
      notes: 'n',
      songTitle: 'Shiny Stockings',
      songArtist: 'Ella',
    });
    await h.api('POST', `/api/videos/${id}/loops`, { name: 'L', startMs: 100, endMs: 1000 });
    const before = await detail(id);
    await h.api('POST', `/api/videos/${id}/keep-link-only`);
    const after = await detail(id);
    expect(after).toMatchObject({
      kind: 'linked',
      title: 'My Balboa',
      notes: 'n',
      songTitle: 'Shiny Stockings',
      songArtist: 'Ella',
      sourceUrl: before.sourceUrl,
      sourceTitle: before.sourceTitle,
      sourceChannel: before.sourceChannel,
      sourceKey: before.sourceKey,
    });
    expect(after.categories.map((c) => c.path)).toEqual(['Swing › Balboa']);
    expect(after.loops).toHaveLength(1);
  });

  it('SHR-4.2: a linked video waiting for its download is pending, then ready', async () => {
    const id = await addOne('https://www.youtube.com/watch?v=chapter0009', 'link');
    await h.api('POST', '/api/queues/network/pause');
    await h.api('POST', `/api/videos/${id}/download`);
    expect((await detail(id)).status).toBe('pending');
    await h.api('POST', '/api/queues/network/resume');
    await h.drain();
    expect((await detail(id)).status).toBe('ready');
  });

  it('LNK-5.6: videos without a source link (Inbox imports) cannot be kept as links', async () => {
    const id = await importTestVideo(h, 'phone');
    await h.api('POST', `/api/videos/${id}/keep-link-only`, undefined, 400);
    await h.api('POST', `/api/videos/${id}/download`, undefined, 400);
  });
});
