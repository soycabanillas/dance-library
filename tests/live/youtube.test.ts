// Live network tests: real yt-dlp against one short public YouTube video ("Me at the zoo", 19 s, 2005).
// Only via `npm run test:live` (never in verify). Downloads into a temp library that is deleted afterwards.
import { existsSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { YtDlpDownloader } from '../../src/server/adapters/ytdlp.ts';
import type { VideoDetail, VideoPage } from '../../src/shared/types.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { streams } from '../helpers/media.ts';

const URL = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const live = process.env.DL_LIVE_TESTS === '1';

describe.runIf(live)('live: YouTube through yt-dlp', () => {
  let h: Harness | null = null;
  afterAll(async () => {
    const root = h?.ctx.config.libraryRoot;
    await h?.close();
    if (root) expect(existsSync(root)).toBe(false); // temp library removed
  });

  it('ADD-3, LNK-1: reads title, channel, length and date without downloading', async () => {
    const info = await new YtDlpDownloader().probe(URL);
    expect(info.kind).toBe('video');
    if (info.kind !== 'video') return;
    expect(info).toMatchObject({
      id: 'jNQXAC9IVRw',
      extractorKey: 'Youtube',
      uploadDate: '2005-04-24',
    });
    expect(info.title.toLowerCase()).toContain('zoo');
    expect(info.channel).toBeTruthy();
    expect(info.durationMs).toBeGreaterThan(15_000);
    expect(info.durationMs).toBeLessThan(25_000);
  });

  it('ADD-1, SHR-1, THM-1: one tiny video is downloaded, shrunk and given a thumbnail and preview', async () => {
    h = await createHarness({ downloader: new YtDlpDownloader(), startQueue: true });
    await h.api('POST', '/api/add', { text: URL, mode: 'download' });
    await h.drain(170_000);
    const { items } = await h.api<VideoPage>('GET', '/api/videos');
    expect(items).toHaveLength(1);
    const v = await h.api<VideoDetail>('GET', `/api/videos/${items[0]!.id}`);
    expect(v).toMatchObject({ kind: 'local', status: 'ready', sourceSite: 'youtube' });
    const s = await streams(h.ctx.paths.videoFile(v.id));
    expect(s.video?.codec).toBe('h264');
    expect(Math.max(s.video!.width, s.video!.height)).toBeLessThanOrEqual(1080);
    expect(existsSync(h.ctx.paths.thumb(v.id))).toBe(true);
    expect(existsSync(h.ctx.paths.preview(v.id))).toBe(true);
    // Pasting it again is a duplicate (LNK-6).
    const again = await h.api<{ results: { status: string }[] }>('POST', '/api/add', {
      text: 'https://youtu.be/jNQXAC9IVRw',
      mode: 'link',
    });
    expect(again.results[0]!.status).toBe('duplicate');
  });
});
