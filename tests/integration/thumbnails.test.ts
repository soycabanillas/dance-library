import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findTool, run } from '../../src/server/adapters/process.ts';
import type { VideoDetail } from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';
import { streams } from '../helpers/media.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ startQueue: true });
});
afterEach(async () => {
  await h.close();
});

const detail = (id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);

describe('thumbnails', () => {
  it('THM-1.1: a processed video has a thumbnail taken at 10% of its length', async () => {
    const id = await importTestVideo(h, 'thumb', { seconds: 10, width: 1280, height: 720 });
    const d = await detail(id);
    expect(existsSync(h.ctx.paths.thumb(id))).toBe(true);
    expect(d.thumbTimeMs).toBeGreaterThanOrEqual(900);
    expect(d.thumbTimeMs).toBeLessThanOrEqual(1100);
    expect(d.thumbUrl).toMatch(/thumb\.jpg\?v=1$/);
    const img = await streams(h.ctx.paths.thumb(id));
    expect(img.video).toMatchObject({ width: 640, height: 360 });
  });

  it('THM-1.2: "Use this frame" replaces the thumbnail with the frame at that time', async () => {
    const id = await importTestVideo(h, 'useframe', { seconds: 4 });
    const before = statSync(h.ctx.paths.thumb(id)).mtimeMs;
    const d = await h.api<VideoDetail>('POST', `/api/videos/${id}/thumbnail`, { timeMs: 3200 });
    expect(d.thumbTimeMs).toBe(3200);
    expect(d.thumbUrl).toMatch(/\?v=2$/);
    expect(statSync(h.ctx.paths.thumb(id)).mtimeMs).toBeGreaterThanOrEqual(before);
  });

  it('THM-1.3, THM-1.4: 12 frames spread across the video can be picked as the thumbnail', async () => {
    const id = await importTestVideo(h, 'frames', { seconds: 4 });
    const { frames } = await h.api<{ frames: { timeMs: number; url: string }[] }>(
      'POST',
      `/api/videos/${id}/frames`,
    );
    expect(frames).toHaveLength(12);
    expect(frames[0]!.url).toMatch(new RegExp(`^/media/${id}/frames/frame-01\\.jpg`));
    for (let i = 1; i <= 12; i++) expect(existsSync(h.ctx.paths.frame(id, i))).toBe(true);
    const app = await h.app();
    const res = await app.inject({ url: frames[5]!.url, headers: { host: 'localhost' } });
    expect(res.statusCode).toBe(200);
    const d = await h.api<VideoDetail>('POST', `/api/videos/${id}/thumbnail`, {
      timeMs: frames[5]!.timeMs,
    });
    expect(d.thumbTimeMs).toBe(frames[5]!.timeMs);
  });

  it('thumbnails: linked videos without a file cannot take frames', async () => {
    const id = h.ctx.services.videos.create({ kind: 'linked', status: 'linked', title: 'L' });
    await h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: 0 }, 400);
    await h.api('POST', `/api/videos/${id}/frames`, undefined, 400);
  });

  it('THM-1.1, THM-1.2: the thumbnail image is the frame at its time, automatic or chosen', async () => {
    const id = await importTestVideo(h, 'thumbimg', { seconds: 10, width: 1280, height: 720 });
    let n = 0;
    const frameAt = async (timeMs: number) => {
      const f = join(h.base, `ref-${n++}.jpg`);
      await h.ctx.adapters.media.extractFrame(h.ctx.paths.videoFile(id), timeMs, f, 640);
      return readFileSync(f);
    };
    const thumb = h.ctx.paths.thumb(id);
    const auto = await detail(id);
    expect(readFileSync(thumb).equals(await frameAt(auto.thumbTimeMs!))).toBe(true);
    expect((await frameAt(0)).equals(await frameAt(auto.thumbTimeMs!))).toBe(false);
    await h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: 7200 });
    expect(readFileSync(thumb).equals(await frameAt(7200))).toBe(true);
  });

  it('THM-1.3, THM-1.4: the 12 frames are taken evenly across the whole video, and the picked one becomes the thumbnail image', async () => {
    const id = await importTestVideo(h, 'spread', { seconds: 4 });
    const durationMs = (await detail(id)).durationMs!;
    const { frames } = await h.api<{ frames: { timeMs: number; url: string }[] }>(
      'POST',
      `/api/videos/${id}/frames`,
    );
    let n = 0;
    const frameAt = async (timeMs: number, side: number) => {
      const f = join(h.base, `ref-${n++}.jpg`);
      await h.ctx.adapters.media.extractFrame(h.ctx.paths.videoFile(id), timeMs, f, side);
      return readFileSync(f);
    };
    expect(frames).toHaveLength(12);
    frames.forEach((f, i) =>
      expect(Math.abs(f.timeMs - (durationMs / 13) * (i + 1))).toBeLessThanOrEqual(1),
    );
    const files = frames.map((_, i) => readFileSync(h.ctx.paths.frame(id, i + 1)));
    expect(new Set(files.map((b) => b.toString('base64'))).size).toBe(12);
    expect(files[11]!.equals(await frameAt(frames[11]!.timeMs, 320))).toBe(true);
    await h.api('POST', `/api/videos/${id}/thumbnail`, { timeMs: frames[5]!.timeMs });
    expect(readFileSync(h.ctx.paths.thumb(id)).equals(await frameAt(frames[5]!.timeMs, 640))).toBe(
      true,
    );
  });
});

describe('hover previews', () => {
  it('THM-2.1: a processed video gets a 4 s preview from 25% in; short videos from 0', async () => {
    const long = await importTestVideo(h, 'long', { seconds: 12 });
    const short = await importTestVideo(h, 'short', { seconds: 2 });
    const dl = await detail(long);
    expect(dl.previewStartMs).toBeGreaterThanOrEqual(2900);
    expect(dl.previewStartMs).toBeLessThanOrEqual(3100);
    expect(dl.previewDurationMs).toBe(4000);
    expect(dl.previewUrl).toMatch(/preview\.mp4\?v=1$/);
    const p = await streams(h.ctx.paths.preview(long));
    expect(p.durationMs).toBeGreaterThan(3500);
    expect(p.durationMs).toBeLessThan(4500);
    const ds = await detail(short);
    expect(ds.previewStartMs).toBe(0);
    expect((await streams(h.ctx.paths.preview(short))).durationMs).toBeLessThan(2600);
  });

  it('THM-2.3, THM-2.4: a custom start and length regenerates the preview; lengths outside 2–8 s are rejected', async () => {
    const id = await importTestVideo(h, 'custom', { seconds: 12 });
    await h.api('POST', `/api/videos/${id}/preview`, { startMs: 1000, durationMs: 6000 });
    await h.drain();
    const d = await detail(id);
    expect(d).toMatchObject({ previewStartMs: 1000, previewDurationMs: 6000 });
    expect(d.previewUrl).toMatch(/\?v=2$/);
    const p = await streams(h.ctx.paths.preview(id));
    expect(p.durationMs).toBeGreaterThan(5500);
    await h.api('POST', `/api/videos/${id}/preview`, { startMs: 0, durationMs: 1000 }, 400);
    await h.api('POST', `/api/videos/${id}/preview`, { startMs: 0, durationMs: 9000 }, 400);
  });

  it('THM-2.1, THM-3.1: previews are silent, at most 400 px on the long side, and a 4 s preview is under 250 KB', async () => {
    const id = await importTestVideo(h, 'small', { seconds: 10, width: 1920, height: 1080 });
    const p = await streams(h.ctx.paths.preview(id));
    expect(p.audio).toBeNull();
    expect(p.video).toMatchObject({ codec: 'h264', width: 400, height: 224 });
    expect(statSync(h.ctx.paths.preview(id)).size).toBeLessThan(250 * 1024);
  });

  it('THM-2.1, THM-2.3: the preview file shows the video from its start time, automatic or chosen', async () => {
    // 12 s of flat colour: black to 2 s, white to 8 s, grey to 12 s.
    const ffmpeg = findTool('ffmpeg', process.env.DL_FFMPEG);
    const file = join(h.base, 'steps.mp4');
    await run(ffmpeg, [
      '-y',
      '-v',
      'error',
      '-filter_complex',
      'color=c=black:s=640x360:r=25:d=2[a];color=c=white:s=640x360:r=25:d=6[b];' +
        'color=c=gray:s=640x360:r=25:d=4[c];[a][b][c]concat=n=3:v=1:a=0[v]',
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      file,
    ]);
    const id = (await h.ctx.services.inbox.importFile(file))!;
    await h.drain();
    let n = 0;
    const firstLuma = async () => {
      const px = join(h.base, `px-${n++}.raw`);
      await run(ffmpeg, [
        '-y',
        '-v',
        'error',
        '-i',
        h.ctx.paths.preview(id),
        '-frames:v',
        '1',
        '-vf',
        'scale=1:1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'gray',
        px,
      ]);
      return readFileSync(px)[0]!;
    };
    expect(await firstLuma()).toBeGreaterThan(180); // automatic: from 25 % (3 s), in the white part
    await h.api('POST', `/api/videos/${id}/preview`, { startMs: 9000, durationMs: 2000 });
    await h.drain();
    const grey = await firstLuma();
    expect(grey).toBeGreaterThan(80);
    expect(grey).toBeLessThan(170);
  });
});
