// ffprobe helpers for assertions on real output files.
import { findTool, run } from '../../src/server/adapters/process.ts';

export interface StreamSummary {
  video: { codec: string; width: number; height: number; fps: number; pixFmt: string } | null;
  audio: { codec: string } | null;
  format: string;
  durationMs: number;
}

export async function streams(file: string): Promise<StreamSummary> {
  const { stdout } = await run(findTool('ffprobe', process.env.DL_FFPROBE), [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_streams',
    '-show_format',
    file,
  ]);
  const j = JSON.parse(stdout) as {
    streams: {
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      pix_fmt?: string;
    }[];
    format: { format_name: string; duration: string };
  };
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const rate = (r = '0/1') => {
    const [n, d] = r.split('/').map(Number);
    return d ? n! / d : 0;
  };
  return {
    video: v
      ? {
          codec: v.codec_name,
          width: v.width ?? 0,
          height: v.height ?? 0,
          fps: Math.round(rate(v.avg_frame_rate) * 100) / 100,
          pixFmt: v.pix_fmt ?? '',
        }
      : null,
    audio: a ? { codec: a.codec_name } : null,
    format: j.format.format_name,
    durationMs: Math.round(Number(j.format.duration) * 1000),
  };
}
