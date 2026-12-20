import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import { SETTING_DEFAULTS } from '../../src/server/services/settings.ts';
import type { AddResultItem, QueueState, VideoDetail, VideoPage } from '../../src/shared/types.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ startQueue: true });
});
afterEach(async () => {
  await h.close();
});

const add = (text: string, mode: 'download' | 'link' = 'download') =>
  h.api<{ results: AddResultItem[] }>('POST', '/api/add', { text, mode }).then((r) => r.results);
const list = (qs = '') => h.api<VideoPage>('GET', `/api/videos?${qs}`);
const detail = (id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);

describe('adding links', () => {
  it('ADD-1.1: several pasted links each get a result: queued, duplicate or invalid', async () => {
    const results = await add(
      [
        'https://www.youtube.com/watch?v=aaaaaaaaaa1',
        'https://youtu.be/aaaaaaaaaa1',
        'not a link',
        'https://www.youtube.com/shorts/aaaaaaaaaa2',
      ].join('\n'),
    );
    expect(results.map((r) => r.status)).toEqual(['queued', 'duplicate', 'invalid', 'queued']);
    await h.drain();
    const page = await list();
    expect(page.total).toBe(2);
    expect(page.items.every((v) => v.status === 'ready')).toBe(true);
    expect(h.downloader.downloads).toHaveLength(2);
  });

  it('ADD-1.1, ADD-1.3, ADD-7.2, LNK-6.2: any URL form of a video already in the library is a duplicate with its title', async () => {
    await add('https://www.youtube.com/watch?v=aaaaaaaaaa1', 'link');
    await h.drain();
    const [r] = await add('https://m.youtube.com/watch?v=aaaaaaaaaa1&t=3s');
    expect(r).toMatchObject({ status: 'duplicate', title: 'Fake video aaaaaaaaaa1' });
    expect(r!.videoId).toMatch(/^[a-z0-9]{12}$/);
    await h.drain();
    expect((await list()).total).toBe(1);
  });

  it('ADD-1.1, ADD-1.2: a playlist creates one video per entry and skips entries already in the library', async () => {
    await add('https://www.youtube.com/watch?v=plvideo0002', 'link');
    await h.drain();
    const [r] = await add('https://www.youtube.com/playlist?list=PLtest', 'link');
    expect(r!.status).toBe('queued');
    await h.drain();
    const titles = (await list('sort=title&dir=asc')).items.map((v) => v.title);
    expect(titles).toEqual([
      'Fake video plvideo0001',
      'Fake video plvideo0002',
      'Fake video plvideo0003',
    ]);
    const jobs = await h.api<QueueState>('GET', '/api/jobs?done=1');
    expect(jobs.jobs.find((j) => j.result?.startsWith('playlist'))?.result).toBe(
      'playlist: 2 added, 1 already in library',
    );
  });

  it('ADD-2.1, ADD-3.1, LNK-6.1: an Instagram link is resolved by the downloader and downloaded', async () => {
    const [r] = await add('https://www.instagram.com/reel/AbCdEf123/');
    expect(r!.status).toBe('queued');
    await h.drain();
    const [v] = (await list()).items;
    expect(v).toMatchObject({
      title: 'Instagram reel AbCdEf123',
      status: 'ready',
      sourceSite: 'instagram',
    });
    const d = await detail(v!.id);
    expect(d.sourceKey).toBe('instagram:AbCdEf123');
    expect(d.sourceChannel).toBe('fake_account');
  });

  it('ADD-2.1: TikTok and Facebook links are resolved by the downloader', async () => {
    const tiktok = 'https://www.tiktok.com/@dancer/video/7234567890123456789';
    const facebook = 'https://www.facebook.com/watch/?v=123456789';
    const probe = (url: string, id: string, extractorKey: string, title: string) => ({
      kind: 'video' as const,
      id,
      extractorKey,
      url,
      title,
      channel: 'Dancer',
      channelId: null,
      durationMs: 2000,
      uploadDate: null,
      description: null,
      chapters: [],
      thumbnailUrl: null,
    });
    h.downloader.set(tiktok, probe(tiktok, '7234567890123456789', 'TikTok', 'On TikTok'));
    h.downloader.set(facebook, probe(facebook, '123456789', 'FacebookReel', 'On Facebook'));
    const results = await add([tiktok, facebook].join('\n'));
    expect(results.map((r) => r.status)).toEqual(['queued', 'queued']);
    await h.drain();
    expect(h.downloader.probes).toEqual([tiktok, facebook]);
    const page = await list('sort=title&dir=asc');
    expect(page.items.map((v) => [v.title, v.status])).toEqual([
      ['On Facebook', 'ready'],
      ['On TikTok', 'ready'],
    ]);
  });

  it('ADD-2.2, ADD-4.4: a link the downloader cannot read fails with its error and can be retried', async () => {
    h.downloader.set('https://www.youtube.com/watch?v=badvideo001', {
      kind: 'video',
      id: 'badvideo001',
      extractorKey: 'Youtube',
      url: 'https://www.youtube.com/watch?v=badvideo001',
      title: 'Will work later',
      channel: null,
      channelId: null,
      durationMs: 2000,
      uploadDate: null,
      description: null,
      chapters: [],
      thumbnailUrl: null,
    });
    h.downloader.failNextDownload('https://www.youtube.com/watch?v=badvideo001');
    await add('https://www.youtube.com/watch?v=badvideo001');
    await h.drain();
    const [failed] = (await list()).items;
    expect(failed).toMatchObject({ status: 'error' });
    expect(failed!.error).toContain('fake download failure');
    const state = await h.api<QueueState>('GET', '/api/jobs');
    const job = state.jobs.find((j) => j.status === 'error');
    expect(job).toMatchObject({ type: 'download', error: 'ERROR: fake download failure' });
    await h.api('POST', `/api/jobs/${job!.id}/retry`);
    await h.drain();
    expect((await detail(failed!.id)).status).toBe('ready');
  });

  it('ADD-2.2, ADD-4.4: an unreadable link fails the resolve job with the downloader message', async () => {
    await add('https://www.youtube.com/watch?v=badxxxxxxxx');
    await h.drain();
    const state = await h.api<QueueState>('GET', '/api/jobs');
    expect(state.jobs).toHaveLength(1);
    expect(state.jobs[0]).toMatchObject({ type: 'resolve', status: 'error' });
    expect(state.jobs[0]!.error).toContain('Video unavailable');
    expect((await list()).total).toBe(0);
  });

  it('ADD-3.1, ADD-3.2, ADD-3.3, LNK-1.2, LNK-2.3: source title, channel, link, upload date and description are kept; chapters become markers', async () => {
    await add('https://www.youtube.com/watch?v=chapter0001', 'link');
    await h.drain();
    const [card] = (await list()).items;
    const d = await detail(card!.id);
    expect(d).toMatchObject({
      title: 'Fake video chapter0001',
      sourceTitle: 'Fake video chapter0001',
      sourceChannel: 'Fake Channel',
      sourceUrl: 'https://www.youtube.com/watch?v=chapter0001',
      sourceUploadDate: '2024-05-01',
      recordedAt: '2024-05-01',
      sourceDescription: 'Description of Fake video chapter0001',
    });
    expect(d.markers.map((m) => [m.timeMs, m.label, m.kind])).toEqual([
      [0, 'Intro', 'chapter'],
      [500, 'Swingout', 'chapter'],
      [1500, 'Outro', 'chapter'],
    ]);
    const renamed = await h.api<VideoDetail>('PATCH', `/api/videos/${d.id}`, { title: 'My title' });
    expect(renamed).toMatchObject({ title: 'My title', sourceTitle: 'Fake video chapter0001' });
  });

  it('ADD-8.1, ADD-8.2: a new video has no categories and is in the New view until it gets one', async () => {
    await add('https://www.youtube.com/watch?v=aaaaaaaaaa1', 'link');
    await h.drain();
    const [v] = (await list('view=new')).items;
    expect(v).toBeDefined();
    expect((await detail(v!.id)).categories).toEqual([]);
    await h.api('PUT', `/api/videos/${v!.id}/categories`, { valueIds: [8] });
    expect((await list('view=new')).total).toBe(0);
    expect((await list()).total).toBe(1);
  });
});

describe('linked videos', () => {
  it('LNK-1.1, LNK-1.2, LNK-1.3: link only stores metadata and a small thumbnail, and downloads nothing', async () => {
    const [r] = await add('https://www.youtube.com/watch?v=chapter0002', 'link');
    expect(r!.status).toBe('queued');
    await h.drain();
    expect(h.downloader.downloads).toEqual([]);
    expect(h.downloader.probes).toEqual(['https://www.youtube.com/watch?v=chapter0002']);
    const [card] = (await list()).items;
    expect(card).toMatchObject({ kind: 'linked', status: 'linked', durationMs: 2000 });
    expect(card!.thumbUrl).toMatch(/thumb\.jpg/);
    const d = await detail(card!.id);
    expect(d.videoUrl).toBeNull();
    expect(d.sourceChannel).toBe('Fake Channel');
    expect(d.markers).toHaveLength(3);
    expect(existsSync(h.ctx.paths.thumb(d.id))).toBe(true);
    expect(existsSync(h.ctx.paths.videoFile(d.id))).toBe(false);
    const thumb = await h.ctx.adapters.media.probe(h.ctx.paths.thumb(d.id));
    expect(Math.max(thumb.width, thumb.height)).toBeLessThanOrEqual(480);
  });

  it('ADD-1.3, LNK-6.2: duplicates are found by source ID across linked and downloaded videos, trashed included', async () => {
    await add('https://www.youtube.com/watch?v=aaaaaaaaaa1', 'link');
    await add('https://www.instagram.com/p/Insta123/');
    await h.drain();
    const dupes = await add(
      ['https://youtu.be/aaaaaaaaaa1', 'https://www.instagram.com/reel/Insta123/'].join('\n'),
      'link',
    );
    expect(dupes.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    const linked = (await list('kind=linked')).items[0]!;
    await h.api('DELETE', `/api/videos/${linked.id}`);
    const again = await add('https://www.youtube.com/watch?v=aaaaaaaaaa1');
    expect(again[0]!.status).toBe('duplicate');
  });

  it('ADD-1.3, LNK-6.1, LNK-6.2: a link resolved to a source already in the library (unknown key in URL) creates nothing', async () => {
    const url = 'https://vimeo.com/42';
    const info = {
      kind: 'video' as const,
      id: '42',
      extractorKey: 'Vimeo',
      url,
      title: 'Vimeo 42',
      channel: null,
      channelId: null,
      durationMs: 2000,
      uploadDate: null,
      description: null,
      chapters: [],
      thumbnailUrl: null,
    };
    h.downloader.set(url, info);
    h.downloader.set('https://player.vimeo.com/video/42', info);
    await add(url, 'link');
    await h.drain();
    await add('https://player.vimeo.com/video/42', 'link');
    await h.drain();
    expect((await list()).total).toBe(1);
    expect((await detail((await list()).items[0]!.id)).sourceKey).toBe('vimeo:42');
  });

  it('LNK-1.2: a large source thumbnail is kept at most 480 px on its long side', async () => {
    const big = join(h.base, 'big.mp4');
    await makeTestVideo(big, { width: 1280, height: 720, seconds: 1, audio: false });
    vi.spyOn(h.downloader, 'fetchThumbnail').mockImplementation((_url, _thumb, dest) =>
      h.ctx.adapters.media.extractFrame(big, 0, dest, 1280),
    );
    await add('https://www.youtube.com/watch?v=aaaaaaaaaa1', 'link');
    await h.drain();
    const [card] = (await list()).items;
    const thumb = await h.ctx.adapters.media.probe(h.ctx.paths.thumb(card!.id));
    expect([thumb.width, thumb.height]).toEqual([480, 270]);
  });

  it('LNK-6.2: a link to a downloaded video, or to a trashed one, creates nothing', async () => {
    const count = () => h.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM videos')!.n;
    await add('https://www.instagram.com/p/Insta123/');
    await h.drain();
    expect((await add('https://www.instagram.com/reel/Insta123/', 'link'))[0]!.status).toBe(
      'duplicate',
    );
    await h.drain();
    expect(count()).toBe(1);
    await h.api('DELETE', `/api/videos/${(await list()).items[0]!.id}`);
    expect((await add('https://www.instagram.com/p/Insta123/'))[0]!.status).toBe('duplicate');
    await h.drain();
    expect(count()).toBe(1);
  });

  it('LNK-6.2: once a trashed video is purged, its link is no longer a duplicate', async () => {
    await h.close();
    h = await createHarness({ clock: 'fake', startQueue: true });
    await add('https://www.youtube.com/watch?v=aaaaaaaaaa1', 'link');
    await h.drain();
    const first = (await list()).items[0]!.id;
    await h.api('DELETE', `/api/videos/${first}`);
    (h.clock as FakeClock).advanceDays(31);
    expect(h.ctx.services.trash.purgeExpired()).toBe(1);
    expect((await add('https://youtu.be/aaaaaaaaaa1', 'link'))[0]!.status).toBe('queued');
    await h.drain();
    const again = (await list()).items;
    expect(again).toHaveLength(1);
    expect(again[0]!.id).not.toBe(first);
  });
});

describe('queue', () => {
  it('ADD-4.1, ADD-4.2: jobs show type, video, status and progress; a paused network queue starts nothing', async () => {
    await h.api('POST', '/api/queues/network/pause');
    await add('https://www.youtube.com/watch?v=aaaaaaaaaa1');
    await new Promise((r) => setTimeout(r, 150));
    let state = await h.api<QueueState>('GET', '/api/jobs');
    expect(state.paused.network).toBe(true);
    expect(state.jobs).toEqual([
      expect.objectContaining({ type: 'resolve', status: 'queued', progress: 0 }),
    ]);
    expect(h.downloader.probes).toEqual([]);
    await h.api('POST', '/api/queues/network/resume');
    await h.drain();
    state = await h.api<QueueState>('GET', '/api/jobs?done=1');
    expect(state.jobs.map((j) => [j.type, j.status, j.progress])).toEqual([
      ['resolve', 'done', 1],
      ['download', 'done', 1],
      ['transcode', 'done', 1],
    ]);
    expect(state.jobs[1]!.videoTitle).toBe('Fake video aaaaaaaaaa1');
  });

  it('ADD-4.3: a single job can be paused and resumed', async () => {
    await h.api('POST', '/api/queues/network/pause');
    const [r] = await add('https://www.youtube.com/watch?v=aaaaaaaaaa1', 'link');
    await h.api('POST', `/api/jobs/${r!.jobId}/pause`);
    await h.api('POST', '/api/queues/network/resume');
    await h.drain();
    expect(h.downloader.probes).toEqual([]);
    await h.api('POST', `/api/jobs/${r!.jobId}/resume`);
    await h.drain();
    expect(h.downloader.probes).toHaveLength(1);
  });

  it('ADD-4.5: downloads are spaced out by the setting', async () => {
    h.ctx.services.settings.set('downloadSpacingSeconds', 1);
    const t0 = Date.now();
    await add(
      [
        'https://www.youtube.com/watch?v=aaaaaaaaaa1',
        'https://www.youtube.com/watch?v=aaaaaaaaaa2',
      ].join('\n'),
      'link',
    );
    await h.drain(30_000);
    // resolve, link-thumb, resolve, link-thumb: three gaps of at least 1 s after the first job.
    expect(Date.now() - t0).toBeGreaterThanOrEqual(3000);
  }, 30_000);

  it('ADD-4.5: a new library spaces network jobs 15 seconds apart', () => {
    expect(SETTING_DEFAULTS.downloadSpacingSeconds).toBe(15);
  });

  it('ADD-4.5: after a download, the next network job waits up to half as long again, at random', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    onTestFinished(() => random.mockRestore());
    h.ctx.services.settings.set('downloadSpacingSeconds', 1);
    await add(
      [
        'https://www.youtube.com/watch?v=aaaaaaaaaa1',
        'https://www.youtube.com/watch?v=aaaaaaaaaa2',
      ].join('\n'),
    );
    await h.drain(30_000);
    const [first] = h.ctx.db.all<{ updated_at: string }>(
      "SELECT updated_at FROM jobs WHERE type = 'download' ORDER BY id",
    );
    const second = h.downloader.calls.filter((c) => c.op === 'download')[1]!;
    // From the end of the first download: 1 s of spacing, plus 49.5 % of it (Math.random() gives 0.99).
    expect(second.at - Date.parse(first!.updated_at)).toBeGreaterThanOrEqual(1450);
  }, 30_000);

  it('ADD-4.6: jobs that were running when the app stopped run again at the next start', async () => {
    await h.ctx.services.queue.stop();
    const id = h.ctx.services.queue.enqueue('resolve', null, {
      url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      mode: 'link',
      key: 'youtube:aaaaaaaaaa1',
    });
    h.ctx.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", id);
    h.ctx.services.queue.start();
    await h.drain();
    expect((await list()).total).toBe(1);
  });
});
