// Downloader backed by yt-dlp.
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Downloader, ProbeResult, Progress } from './types.ts';
import { findTool, run } from './process.ts';

interface YtInfo {
  _type?: string;
  id?: string;
  title?: string;
  extractor_key?: string;
  ie_key?: string;
  webpage_url?: string;
  original_url?: string;
  url?: string;
  channel?: string;
  uploader?: string;
  uploader_id?: string;
  duration?: number;
  upload_date?: string;
  timestamp?: number;
  description?: string;
  chapters?: { start_time: number; end_time?: number; title?: string }[] | null;
  thumbnail?: string;
  entries?: YtInfo[];
}

function isoDate(yyyymmdd: string | undefined, timestamp?: number): string | null {
  if (yyyymmdd && /^\d{8}$/.test(yyyymmdd)) {
    return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
  }
  if (timestamp) return new Date(timestamp * 1000).toISOString().slice(0, 10);
  return null;
}

/** Maps yt-dlp's JSON to ProbeResult (exported for unit tests). */
export function parseYtInfo(info: YtInfo, requestedUrl: string): ProbeResult {
  if (info._type === 'playlist' || Array.isArray(info.entries)) {
    return {
      kind: 'playlist',
      id: info.id ?? '',
      title: info.title ?? '',
      entries: (info.entries ?? [])
        .filter((e) => e && (e.url || e.webpage_url || e.id))
        .map((e) => ({
          url:
            e.webpage_url ??
            (e.url && /^https?:/.test(e.url)
              ? e.url
              : e.id && (e.ie_key ?? '').toLowerCase().startsWith('youtube')
                ? `https://www.youtube.com/watch?v=${e.id}`
                : (e.url ?? '')),
          id: e.id ?? null,
          title: e.title ?? null,
          extractorKey: e.ie_key ?? e.extractor_key ?? null,
        }))
        .filter((e) => e.url),
    };
  }
  return {
    kind: 'video',
    id: info.id ?? '',
    extractorKey: info.extractor_key ?? info.ie_key ?? 'generic',
    url: info.webpage_url ?? info.original_url ?? requestedUrl,
    title: (info.title ?? '').trim() || requestedUrl,
    channel: info.channel ?? info.uploader ?? info.uploader_id ?? null,
    durationMs: typeof info.duration === 'number' ? Math.round(info.duration * 1000) : null,
    uploadDate: isoDate(info.upload_date, info.timestamp),
    description: info.description ?? null,
    chapters: (info.chapters ?? []).map((c) => ({
      startMs: Math.round(c.start_time * 1000),
      title: c.title ?? '',
    })),
    thumbnailUrl: info.thumbnail ?? null,
  };
}

export class YtDlpDownloader implements Downloader {
  private readonly bin = findTool('yt-dlp', process.env.DL_YTDLP);
  private readonly ffmpeg = findTool('ffmpeg', process.env.DL_FFMPEG);

  async probe(url: string, signal?: AbortSignal): Promise<ProbeResult> {
    const { stdout } = await run(
      this.bin,
      ['-J', '--no-playlist', '--flat-playlist', '--no-warnings', '--no-colors', url],
      { signal, timeoutMs: 120_000 },
    );
    return parseYtInfo(JSON.parse(stdout) as YtInfo, url);
  }

  async download(
    url: string,
    destDir: string,
    onProgress: Progress,
    signal?: AbortSignal,
  ): Promise<string> {
    await mkdir(destDir, { recursive: true });
    let finalPath = '';
    await run(
      this.bin,
      [
        '--no-playlist',
        '--newline',
        '--no-colors',
        '--no-mtime',
        '--progress',
        '-f',
        'bv*[height<=?1080]+ba/b[height<=?1080]/bv*+ba/b',
        '--merge-output-format',
        'mkv',
        '--ffmpeg-location',
        this.ffmpeg,
        '-o',
        join(destDir, 'source.%(ext)s'),
        '--progress-template',
        'download:[dlprog] %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
        '--print',
        'after_move:[dlfile] %(filepath)s',
        url,
      ],
      {
        signal,
        timeoutMs: 60 * 60 * 1000,
        onStdoutLine: (line) => {
          const p = /^\[dlprog\] (\d+) (\S+) (\S+)/.exec(line);
          if (p) {
            const done = Number(p[1]);
            const total = Number(p[2]) || Number(p[3]);
            if (total > 0) onProgress(Math.min(1, done / total));
          }
          const f = /^\[dlfile\] (.+)$/.exec(line);
          if (f) finalPath = f[1]!.trim();
        },
      },
    );
    if (finalPath) return finalPath;
    const files = (await readdir(destDir)).filter((f) => f.startsWith('source.'));
    if (!files[0]) throw new Error('yt-dlp finished but no file was found');
    return join(destDir, files[0]);
  }

  async fetchThumbnail(
    url: string,
    thumbnailUrl: string | null,
    destFile: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (thumbnailUrl) {
      const res = await fetch(thumbnailUrl, { signal: signal ?? null });
      if (res.ok) {
        await writeFile(destFile, Buffer.from(await res.arrayBuffer()));
        return;
      }
    }
    // Fall back to yt-dlp, which knows each site's thumbnail rules.
    const dir = `${destFile}.d`;
    await mkdir(dir, { recursive: true });
    await run(
      this.bin,
      [
        '--skip-download',
        '--no-playlist',
        '--write-thumbnail',
        '--convert-thumbnails',
        'jpg',
        '--ffmpeg-location',
        this.ffmpeg,
        '-o',
        join(dir, 'thumb.%(ext)s'),
        url,
      ],
      { signal, timeoutMs: 120_000 },
    );
    const files = await readdir(dir);
    const img = files.find((f) => f.startsWith('thumb.'));
    if (!img) throw new Error('No thumbnail available');
    await rename(join(dir, img), destFile);
  }

  async version(): Promise<string> {
    const { stdout } = await run(this.bin, ['--version']);
    return stdout.trim();
  }
}
