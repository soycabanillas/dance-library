// Shrink plan (SHR-1…SHR-3, SHR-5, ADR 0002). Pure: no I/O.
import type { Quality } from '../../shared/types.ts';

export interface MediaInfo {
  width: number;
  height: number;
  /** Display rotation in degrees from phone metadata (0, 90, 180, 270, or negatives). */
  rotation: number;
  fps: number | null;
  durationMs: number;
  hasAudio: boolean;
  /** ISO date-time the file was recorded, when the container says so. */
  creationTime: string | null;
}

export interface EncodePlan {
  width: number;
  height: number;
  /** Output frame rate, or null to keep the source rate. */
  fps: number | null;
  crf: number;
  maxrateKbps: number;
  bufsizeKbps: number;
  audioKbps: number;
  hasAudio: boolean;
}

export const MAX_FPS = 60;

const BITRATE: Record<Quality, { maxrate: number; bufsize: number }> = {
  480: { maxrate: 800, bufsize: 1600 },
  720: { maxrate: 1500, bufsize: 3000 },
  1080: { maxrate: 3000, bufsize: 6000 },
};

export function isQuality(n: unknown): n is Quality {
  return n === 480 || n === 720 || n === 1080;
}

/** Width/height as displayed, after applying rotation metadata. */
export function displaySize(
  width: number,
  height: number,
  rotation: number,
): { w: number; h: number } {
  const r = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
  return r === 90 || r === 270 ? { w: height, h: width } : { w: width, h: height };
}

const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

/**
 * Scales so the short side equals `shortSide`, never enlarging (SHR-3), keeping the aspect ratio and
 * orientation (SHR-1). Results are even numbers (H.264 with yuv420p needs that).
 */
export function targetSize(
  w: number,
  h: number,
  shortSide: number,
): { width: number; height: number } {
  const short = Math.min(w, h);
  if (short <= shortSide) return { width: even(w), height: even(h) };
  const scale = shortSide / short;
  if (w <= h) return { width: even(shortSide), height: even(h * scale) };
  return { width: even(w * scale), height: even(shortSide) };
}

/** Keep the frame rate up to 60; reduce anything higher to 60 (SHR-2). */
export function targetFps(fps: number | null): number | null {
  if (fps === null || !Number.isFinite(fps) || fps <= 0) return null;
  return fps > MAX_FPS + 0.5 ? MAX_FPS : null;
}

export function encodePlan(info: MediaInfo, quality: Quality): EncodePlan {
  const { w, h } = displaySize(info.width, info.height, info.rotation);
  const size = targetSize(w, h, quality);
  const rate = BITRATE[quality];
  return {
    ...size,
    fps: targetFps(info.fps),
    crf: 23,
    maxrateKbps: rate.maxrate,
    bufsizeKbps: rate.bufsize,
    audioKbps: 128,
    hasAudio: info.hasAudio,
  };
}

/** ffmpeg arguments for the shrink (the adapter adds progress flags). */
export function transcodeArgs(input: string, output: string, plan: EncodePlan): string[] {
  const filters = [`scale=${plan.width}:${plan.height}:flags=lanczos`, 'setsar=1'];
  if (plan.fps !== null) filters.push(`fps=${plan.fps}`);
  const args = ['-y', '-hide_banner', '-nostdin', '-i', input, '-map', '0:v:0'];
  if (plan.hasAudio) args.push('-map', '0:a:0');
  args.push(
    '-vf',
    filters.join(','),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    String(plan.crf),
    '-maxrate',
    `${plan.maxrateKbps}k`,
    '-bufsize',
    `${plan.bufsizeKbps}k`,
    '-profile:v',
    'high',
    '-pix_fmt',
    'yuv420p',
  );
  if (plan.hasAudio) args.push('-c:a', 'aac', '-b:a', `${plan.audioKbps}k`);
  args.push('-movflags', '+faststart', '-map_metadata', '-1', output);
  return args;
}

/** Preview size: long side 400 px, never enlarged (THM-3). */
export function previewSize(w: number, h: number): { width: number; height: number } {
  const long = Math.max(w, h);
  if (long <= 400) return { width: even(w), height: even(h) };
  const scale = 400 / long;
  return { width: even(w * scale), height: even(h * scale) };
}

/** Automatic thumbnail time: 10% in, at most 30 s (THM-1). */
export function autoThumbTimeMs(durationMs: number): number {
  return Math.min(Math.floor(durationMs * 0.1), 30_000);
}

/** Automatic preview window: 4 s from 25% in; short videos from 0 (THM-2). */
export function autoPreviewWindow(
  durationMs: number,
  lengthMs = 4000,
): { startMs: number; durationMs: number } {
  if (durationMs <= lengthMs) return { startMs: 0, durationMs: Math.max(500, durationMs) };
  const start = Math.floor(durationMs * 0.25);
  return { startMs: Math.min(start, durationMs - lengthMs), durationMs: lengthMs };
}

export const PREVIEW_MIN_MS = 2000;
export const PREVIEW_MAX_MS = 8000;

/** Clamps a requested preview window into the video (THM-2). Throws when the length is out of range. */
export function clampPreviewWindow(
  videoDurationMs: number,
  startMs: number,
  lengthMs: number,
): { startMs: number; durationMs: number } {
  if (!(lengthMs >= PREVIEW_MIN_MS && lengthMs <= PREVIEW_MAX_MS)) {
    throw new RangeError(
      `Preview length must be ${PREVIEW_MIN_MS / 1000}–${PREVIEW_MAX_MS / 1000} s`,
    );
  }
  const len = Math.min(lengthMs, videoDurationMs);
  const start = Math.max(0, Math.min(Math.floor(startMs), videoDurationMs - len));
  return { startMs: start, durationMs: len };
}

/** Evenly spread frame times for "choose from 12 frames" (THM-1). */
export function frameTimes(durationMs: number, count = 12): number[] {
  const step = durationMs / (count + 1);
  return Array.from({ length: count }, (_, i) => Math.floor(step * (i + 1)));
}
