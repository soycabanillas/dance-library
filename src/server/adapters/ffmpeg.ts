// MediaTool backed by ffmpeg/ffprobe (ADR 0002).
import { rename, rm } from 'node:fs/promises';
import type { MediaTool, Progress } from './types.ts';
import { findTool, run } from './process.ts';
import { previewSize, transcodeArgs, type EncodePlan, type MediaInfo } from '../domain/shrink.ts';

interface FfprobeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  tags?: Record<string, string>;
  side_data_list?: { rotation?: number }[];
  duration?: string;
}
interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; tags?: Record<string, string> };
}

function parseRate(r: string | undefined): number | null {
  if (!r) return null;
  const [a, b] = r.split('/').map(Number);
  if (!a || !b) return null;
  const v = a / b;
  return Number.isFinite(v) && v > 0 && v < 1000 ? Math.round(v * 1000) / 1000 : null;
}

/** Parses ffprobe JSON (exported for unit tests). */
export function parseProbe(json: FfprobeOutput): MediaInfo {
  const streams = json.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  if (!v || !v.width || !v.height) throw new Error('No video stream found');
  const rotation =
    v.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation ??
    (v.tags?.rotate ? Number(v.tags.rotate) : 0);
  const durationSec = Number(json.format?.duration ?? v.duration ?? 0);
  const tags = { ...(json.format?.tags ?? {}), ...(v.tags ?? {}) };
  const created =
    tags['com.apple.quicktime.creationdate'] ?? tags.creation_time ?? tags['creation_time'] ?? null;
  return {
    width: v.width,
    height: v.height,
    rotation: Number.isFinite(rotation) ? rotation : 0,
    fps: parseRate(v.avg_frame_rate) ?? parseRate(v.r_frame_rate),
    durationMs: Math.round((Number.isFinite(durationSec) ? durationSec : 0) * 1000),
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    creationTime: created && !created.startsWith('1970') ? created : null,
  };
}

const sec = (ms: number) => (ms / 1000).toFixed(3);

function progressParser(durationMs: number, onProgress: Progress) {
  return (line: string) => {
    const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
    if (m && durationMs > 0) onProgress(Math.min(1, Number(m[1]) / 1000 / durationMs));
  };
}

export class FfmpegMediaTool implements MediaTool {
  private readonly ffmpeg = findTool('ffmpeg', process.env.DL_FFMPEG);
  private readonly ffprobe = findTool('ffprobe', process.env.DL_FFPROBE);

  async probe(file: string): Promise<MediaInfo> {
    const { stdout } = await run(this.ffprobe, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      '-show_format',
      file,
    ]);
    return parseProbe(JSON.parse(stdout) as FfprobeOutput);
  }

  async transcode(
    input: string,
    output: string,
    plan: EncodePlan,
    durationMs: number,
    onProgress: Progress,
    signal?: AbortSignal,
  ): Promise<void> {
    const tmp = `${output}.part.mp4`;
    const args = transcodeArgs(input, tmp, plan);
    args.splice(args.length - 1, 0, '-progress', 'pipe:1', '-nostats');
    try {
      await run(this.ffmpeg, args, {
        signal,
        onStdoutLine: progressParser(durationMs, onProgress),
      });
      await rename(tmp, output);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async extractFrame(
    input: string,
    timeMs: number,
    output: string,
    maxSide: number,
  ): Promise<void> {
    const tmp = `${output}.part.jpg`;
    const scale = `scale='if(gt(iw,ih),min(${maxSide},iw),-2)':'if(gt(iw,ih),-2,min(${maxSide},ih))'`;
    try {
      await run(this.ffmpeg, [
        '-y',
        '-hide_banner',
        '-nostdin',
        '-v',
        'error',
        ...(timeMs > 0 ? ['-ss', sec(timeMs)] : []),
        '-i',
        input,
        '-frames:v',
        '1',
        '-vf',
        scale,
        '-q:v',
        '3',
        '-update',
        '1',
        tmp,
      ]);
      await rename(tmp, output);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async makePreview(
    input: string,
    output: string,
    startMs: number,
    durationMs: number,
  ): Promise<void> {
    const info = await this.probe(input);
    const size = previewSize(info.width, info.height);
    const tmp = `${output}.part.mp4`;
    try {
      await run(this.ffmpeg, [
        '-y',
        '-hide_banner',
        '-nostdin',
        '-v',
        'error',
        '-ss',
        sec(startMs),
        '-i',
        input,
        '-t',
        sec(durationMs),
        '-an',
        '-vf',
        `scale=${size.width}:${size.height},setsar=1`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '30',
        '-maxrate',
        '350k',
        '-bufsize',
        '700k',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-map_metadata',
        '-1',
        tmp,
      ]);
      await rename(tmp, output);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async cut(
    input: string,
    output: string,
    startMs: number,
    endMs: number,
    onProgress: Progress,
    signal?: AbortSignal,
  ): Promise<void> {
    const info = await this.probe(input);
    const tmp = `${output}.part.mp4`;
    const args = [
      '-y',
      '-hide_banner',
      '-nostdin',
      '-ss',
      sec(startMs),
      '-i',
      input,
      '-t',
      sec(endMs - startMs),
      '-map',
      '0:v:0',
      ...(info.hasAudio ? ['-map', '0:a:0'] : []),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : []),
      '-movflags',
      '+faststart',
      '-progress',
      'pipe:1',
      '-nostats',
      tmp,
    ];
    try {
      await run(this.ffmpeg, args, {
        signal,
        onStdoutLine: progressParser(endMs - startMs, onProgress),
      });
      await rename(tmp, output);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async versions(): Promise<{ ffmpeg: string; ffprobe: string }> {
    const first = (s: string) => /version (\S+)/.exec(s)?.[1] ?? s.split('\n')[0] ?? '';
    const [a, b] = await Promise.all([
      run(this.ffmpeg, ['-version']),
      run(this.ffprobe, ['-version']),
    ]);
    return { ffmpeg: first(a.stdout), ffprobe: first(b.stdout) };
  }
}
