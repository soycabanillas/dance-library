import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MediaTool } from '../../src/server/adapters/types.ts';
import { FfmpegMediaTool } from '../../src/server/adapters/ffmpeg.ts';
import type { VideoDetail } from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';
import { streams } from '../helpers/media.ts';

let h: Harness;
afterEach(async () => {
  await h.close();
});

describe('shrinking with ffmpeg', () => {
  beforeEach(async () => {
    h = await createHarness({ startQueue: true });
  });

  it('SHR-1.1: a 1920×1080 video becomes a 1280×720 H.264 + AAC MP4', async () => {
    const id = await importTestVideo(h, 'wide', { width: 1920, height: 1080 });
    const out = await streams(h.ctx.paths.videoFile(id));
    expect(out.video).toMatchObject({ codec: 'h264', width: 1280, height: 720, pixFmt: 'yuv420p' });
    expect(out.audio).toEqual({ codec: 'aac' });
    expect(out.format).toContain('mp4');
    const v = await h.api<VideoDetail>('GET', `/api/videos/${id}`);
    expect(v).toMatchObject({ status: 'ready', width: 1280, height: 720, kind: 'local' });
    expect(v.durationMs).toBeGreaterThan(1500);
    expect(v.fileSize).toBeGreaterThan(0);
  });

  it('SHR-1.2: a vertical phone video (rotation metadata) stays vertical', async () => {
    const id = await importTestVideo(h, 'phone', { width: 1920, height: 1080, rotation: 90 });
    const out = await streams(h.ctx.paths.videoFile(id));
    expect(out.video).toMatchObject({ width: 720, height: 1280 });
  });

  it('SHR-2.1, SHR-2.2: 50 fps is kept, 120 fps becomes 60 fps', async () => {
    const a = await importTestVideo(h, 'fps50', { fps: 50 });
    const b = await importTestVideo(h, 'fps120', { fps: 120 });
    expect((await streams(h.ctx.paths.videoFile(a))).video?.fps).toBe(50);
    expect((await streams(h.ctx.paths.videoFile(b))).video?.fps).toBe(60);
  });

  it('SHR-3.1: a 640×360 video is not enlarged', async () => {
    const id = await importTestVideo(h, 'small', { width: 640, height: 360 });
    expect((await streams(h.ctx.paths.videoFile(id))).video).toMatchObject({
      width: 640,
      height: 360,
    });
  });

  it('SHR-5.1: changing quality affects only videos processed afterwards', async () => {
    const before = await importTestVideo(h, 'before', { width: 1920, height: 1080 });
    await h.api('PATCH', '/api/settings', { quality: 480 });
    const after = await importTestVideo(h, 'after', { width: 1920, height: 1080 });
    expect((await streams(h.ctx.paths.videoFile(before))).video).toMatchObject({ height: 720 });
    expect((await streams(h.ctx.paths.videoFile(after))).video).toMatchObject({
      width: 852,
      height: 480,
    });
    await h.api('PATCH', '/api/settings', { quality: 1080 });
    const big = await importTestVideo(h, 'big', { width: 1920, height: 1080 });
    expect((await streams(h.ctx.paths.videoFile(big))).video).toMatchObject({
      width: 1920,
      height: 1080,
    });
  });

  it('SHR-4.2: a file ffmpeg cannot read sets the video to error with the message', async () => {
    const file = join(h.base, 'broken.mp4');
    writeFileSync(file, 'not a video');
    const id = await h.ctx.services.inbox.importFile(file);
    await h.drain();
    const v = await h.api<VideoDetail>('GET', `/api/videos/${id}`);
    expect(v.status).toBe('error');
    expect(v.error).toBeTruthy();
  });
});

describe('processing queue', () => {
  it('SHR-4.1, SHR-4.2, SHR-4.3: one ffmpeg job at a time; a ready video plays while others still process', async () => {
    const real = new FfmpegMediaTool();
    let active = 0;
    let maxActive = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    const media: MediaTool = {
      probe: (f) => real.probe(f),
      extractFrame: (...a) => real.extractFrame(...a),
      makePreview: (...a) => real.makePreview(...a),
      cut: (...a) => real.cut(...a),
      versions: () => real.versions(),
      async transcode(...a) {
        calls++;
        active++;
        maxActive = Math.max(maxActive, active);
        try {
          if (calls === 2) await gate;
          return await real.transcode(...a);
        } finally {
          active--;
        }
      },
    };
    h = await createHarness({ media, startQueue: true });
    const ids: string[] = [];
    for (const n of [1, 2, 3]) {
      const f = join(h.base, `v${n}.mp4`);
      await makeTestVideo(f, { width: 640, height: 360, tag: `v${n}` });
      ids.push((await h.ctx.services.inbox.importFile(f))!);
    }
    for (let i = 0; i < 200 && calls < 2; i++) await new Promise((r) => setTimeout(r, 25));
    const status = async (id: string) =>
      (await h.api<VideoDetail>('GET', `/api/videos/${id}`)).status;
    expect(await status(ids[0]!)).toBe('ready');
    expect(await status(ids[1]!)).toBe('processing');
    expect(await status(ids[2]!)).toBe('processing');
    const app = await h.app();
    const res = await app.inject({
      url: `/media/${ids[0]}/video.mp4`,
      headers: { host: 'localhost' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('video/mp4');
    release();
    await h.drain();
    expect(maxActive).toBe(1);
    for (const id of ids) {
      expect(await status(id)).toBe('ready');
      expect(existsSync(h.ctx.paths.videoFile(id))).toBe(true);
    }
  });
});
