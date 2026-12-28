import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sourceUrlAt } from '../../src/shared/source-url.ts';
import type {
  AddResultItem,
  TrashItem,
  VideoCard,
  VideoDetail,
  VideoPage,
} from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';
import { V } from '../helpers/fixtures.ts';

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
