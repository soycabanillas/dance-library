// Generates tiny test videos with ffmpeg (testsrc2 + sine). Used by tests and the fake downloader.
// Never commit binary fixtures: make them at test time with this.
import { mkdir, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { findTool, run } from '../process.ts';

export interface TestVideoOptions {
  seconds?: number;
  width?: number;
  height?: number;
  fps?: number;
  audio?: boolean;
  /** Display rotation metadata in degrees (phone videos). */
  rotation?: number;
  /** creation_time metadata (ISO). */
  creationTime?: string;
  /** Written as the title metadata, so two otherwise equal test videos have different content. */
  tag?: string;
}

export async function makeTestVideo(path: string, opts: TestVideoOptions = {}): Promise<void> {
  const { seconds = 2, width = 320, height = 180, fps = 25, audio = true } = opts;
  await mkdir(dirname(path), { recursive: true });
  const ffmpeg = findTool('ffmpeg', process.env.DL_FFMPEG);
  const args = [
    '-y',
    '-hide_banner',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${width}x${height}:rate=${fps}:duration=${seconds}`,
  ];
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  if (audio) args.push('-c:a', 'aac', '-b:a', '64k', '-shortest');
  if (opts.creationTime) args.push('-metadata', `creation_time=${opts.creationTime}`);
  if (opts.tag) args.push('-metadata', `title=${opts.tag}`);
  if (opts.rotation) {
    // Write once, then remux with display rotation metadata.
    const tmp = `${path}.norot.mp4`;
    await run(ffmpeg, [...args, tmp]);
    await run(ffmpeg, [
      '-y',
      '-hide_banner',
      '-v',
      'error',
      '-display_rotation:v:0',
      String(opts.rotation),
      '-i',
      tmp,
      '-c',
      'copy',
      path,
    ]);
    await rm(tmp, { force: true });
    return;
  }
  await run(ffmpeg, [...args, path]);
}

/** A 2×2 PNG, enough for ffmpeg to read as a thumbnail source. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP8wwACLGCSAQANBAECv1AVswAAAABJRU5ErkJggg==',
  'base64',
);
