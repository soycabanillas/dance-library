import { describe, expect, it } from 'vitest';
import {
  autoPreviewWindow,
  autoThumbTimeMs,
  clampPreviewWindow,
  displaySize,
  encodePlan,
  frameTimes,
  isQuality,
  previewSize,
  targetFps,
  targetSize,
  transcodeArgs,
  type MediaInfo,
} from '../../src/server/domain/shrink.ts';

const info = (p: Partial<MediaInfo>): MediaInfo => ({
  width: 1920,
  height: 1080,
  rotation: 0,
  fps: 30,
  durationMs: 60_000,
  hasAudio: true,
  creationTime: null,
  ...p,
});

describe('shrink plan', () => {
  it('SHR-1.1: 1920×1080 at quality 720 becomes 1280×720 H.264 + AAC', () => {
    const plan = encodePlan(info({}), 720);
    expect(plan).toMatchObject({ width: 1280, height: 720, hasAudio: true });
    const args = transcodeArgs('in.mov', 'out.mp4', plan);
    expect(args).toContain('libx264');
    expect(args).toContain('aac');
    expect(args.join(' ')).toContain('scale=1280:720');
    expect(args.at(-1)).toBe('out.mp4');
  });

  it('SHR-1.2: a vertical phone video (rotation 90) stays vertical, 720 wide', () => {
    const plan = encodePlan(info({ width: 1920, height: 1080, rotation: 90 }), 720);
    expect(plan.width).toBe(720);
    expect(plan.height).toBe(1280);
    expect(displaySize(1920, 1080, -90)).toEqual({ w: 1080, h: 1920 });
    expect(displaySize(1920, 1080, 180)).toEqual({ w: 1920, h: 1080 });
  });

  it('SHR-1.3: odd sizes are rounded down to even numbers', () => {
    expect(targetSize(1081, 1921, 720)).toEqual({ width: 720, height: 1278 });
    expect(targetSize(641, 359, 720)).toEqual({ width: 640, height: 358 });
  });

  it('SHR-1.4: bitrate is capped so a minute at 720p is about 10 MB', () => {
    const plan = encodePlan(info({}), 720);
    const mbPerMinute = ((plan.maxrateKbps + plan.audioKbps) * 60) / 8 / 1000;
    expect(mbPerMinute).toBeLessThanOrEqual(13);
    expect(plan.crf).toBe(23);
  });

  it('SHR-1.4: the bitrate cap is passed to ffmpeg', () => {
    const args = transcodeArgs('in.mov', 'out.mp4', encodePlan(info({}), 720));
    const i = args.indexOf('-maxrate');
    expect(args.slice(i, i + 4)).toEqual(['-maxrate', '1500k', '-bufsize', '3000k']);
  });

  it('SHR-2.1, SHR-2.2: up to 60 fps is kept; 120 fps becomes 60', () => {
    expect(targetFps(50)).toBeNull();
    expect(targetFps(59.94)).toBeNull();
    expect(targetFps(60)).toBeNull();
    expect(targetFps(120)).toBe(60);
    expect(targetFps(240)).toBe(60);
    expect(targetFps(null)).toBeNull();
    expect(transcodeArgs('a', 'b', encodePlan(info({ fps: 120 }), 720)).join(' ')).toContain(
      'fps=60',
    );
    expect(transcodeArgs('a', 'b', encodePlan(info({ fps: 50 }), 720)).join(' ')).not.toContain(
      'fps=',
    );
  });

  it('SHR-3.1: never enlarges a small video', () => {
    expect(encodePlan(info({ width: 640, height: 360 }), 720)).toMatchObject({
      width: 640,
      height: 360,
    });
    expect(encodePlan(info({ width: 640, height: 360 }), 1080)).toMatchObject({
      width: 640,
      height: 360,
    });
  });

  it('SHR-5.1: the quality setting decides the short side', () => {
    expect(encodePlan(info({}), 480)).toMatchObject({ width: 852, height: 480 });
    expect(encodePlan(info({}), 1080)).toMatchObject({ width: 1920, height: 1080 });
    expect(isQuality(720)).toBe(true);
    expect(isQuality(360)).toBe(false);
  });

  it('shrink plan: videos without audio get no audio stream', () => {
    const args = transcodeArgs('a', 'b', encodePlan(info({ hasAudio: false }), 720));
    expect(args).not.toContain('aac');
    expect(args.filter((a) => a === '-map')).toHaveLength(1);
  });
});

describe('thumbnails and previews', () => {
  it('THM-1.1: automatic thumbnail at 10%, at most 30 s', () => {
    expect(autoThumbTimeMs(10_000)).toBe(1000);
    expect(autoThumbTimeMs(20 * 60_000)).toBe(30_000);
  });

  it('THM-1.3: 12 evenly spread frames inside the video', () => {
    const times = frameTimes(13_000);
    expect(times).toHaveLength(12);
    expect(times[0]).toBe(1000);
    expect(times[11]).toBe(12_000);
  });

  it('THM-2.1: automatic preview is 4 s from 25% in; short videos start at 0', () => {
    expect(autoPreviewWindow(100_000)).toEqual({ startMs: 25_000, durationMs: 4000 });
    expect(autoPreviewWindow(5000)).toEqual({ startMs: 1000, durationMs: 4000 });
    expect(autoPreviewWindow(3000)).toEqual({ startMs: 0, durationMs: 3000 });
  });

  it('THM-2.3, THM-2.4: custom preview length must be 2–8 s and is kept inside the video', () => {
    expect(clampPreviewWindow(60_000, 58_000, 4000)).toEqual({ startMs: 56_000, durationMs: 4000 });
    expect(clampPreviewWindow(60_000, -5, 2000)).toEqual({ startMs: 0, durationMs: 2000 });
    expect(() => clampPreviewWindow(60_000, 0, 1000)).toThrow(RangeError);
    expect(() => clampPreviewWindow(60_000, 0, 9000)).toThrow(RangeError);
  });

  it('THM-3.1: previews are small: long side 400 px, never enlarged', () => {
    expect(previewSize(1280, 720)).toEqual({ width: 400, height: 224 });
    expect(previewSize(720, 1280)).toEqual({ width: 224, height: 400 });
    expect(previewSize(320, 180)).toEqual({ width: 320, height: 180 });
  });

  it('THM-2.3, THM-2.4: lengths of exactly 2 s and 8 s are accepted', () => {
    expect(clampPreviewWindow(60_000, 1000, 8000)).toEqual({ startMs: 1000, durationMs: 8000 });
    expect(clampPreviewWindow(60_000, 1000, 2000)).toEqual({ startMs: 1000, durationMs: 2000 });
  });
});
