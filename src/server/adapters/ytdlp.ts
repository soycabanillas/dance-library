// Downloader backed by yt-dlp.
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Downloader, ProbeResult, Progress, ToolOptions } from './types.ts';
import { findTool, run } from './process.ts';
import { cookieArgs } from './listing.ts';
import { splitInstagramSlide } from '../../shared/source-url.ts';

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
  channel_id?: string;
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

/**
 * One slide of a multi-video Instagram post (COL-3): yt-dlp ran with `--playlist-items N` and returned a playlist
 * holding that entry. The entry carries the post's caption and account. Exported for unit tests.
 */
export function parseSlideInfo(info: YtInfo, requestedUrl: string): ProbeResult {
  const entry = info.entries?.find((e) => e && e.id);
  if (!entry) return parseYtInfo(info, requestedUrl);
  return parseYtInfo(
    {
      ...entry,
      _type: 'video',
      entries: undefined,
      extractor_key: entry.extractor_key ?? info.extractor_key ?? 'Instagram',
      webpage_url: requestedUrl,
      description: entry.description ?? info.description,
      channel: entry.channel ?? info.channel,
      timestamp: entry.timestamp ?? info.timestamp,
    },
    requestedUrl,
  );
}

/** yt-dlp arguments for the sign-in, pacing and Instagram slides. Exported for unit tests. */
export function toolArgs(url: string, opts: ToolOptions = {}): { url: string; args: string[] } {
  const { url: clean, slide } = splitInstagramSlide(url);
  return {
    url: clean,
    args: [
      ...(slide ? ['--playlist-items', String(slide)] : ['--no-playlist']),
      ...cookieArgs(opts.cookies),
      ...(opts.sleepRequests ? ['--sleep-requests', String(opts.sleepRequests)] : []),
    ],
  };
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
  const extractorKey = info.extractor_key ?? info.ie_key ?? 'generic';
  return {
    kind: 'video',
    id: info.id ?? '',
    extractorKey,
    url: info.webpage_url ?? info.original_url ?? requestedUrl,
    title: (info.title ?? '').trim() || requestedUrl,
    channel: info.channel ?? info.uploader ?? info.uploader_id ?? null,
    // Instagram's `channel` is the username, which is the account ID we use (COL-8).
    channelId: extractorKey.toLowerCase().startsWith('instagram')
      ? (info.channel ?? null)
      : (info.channel_id ?? null),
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

  async probe(url: string, signal?: AbortSignal, opts?: ToolOptions): Promise<ProbeResult> {
    const t = toolArgs(url, opts);
    const { stdout } = await run(
      this.bin,
      ['-J', ...t.args, '--flat-playlist', '--no-warnings', '--no-colors', t.url],
      { signal, timeoutMs: 120_000 },
    );
    const info = JSON.parse(stdout) as YtInfo;
    return t.url !== url ? parseSlideInfo(info, url) : parseYtInfo(info, url);
  }

  async download(
    url: string,
    destDir: string,
    onProgress: Progress,
    signal?: AbortSignal,
    opts?: ToolOptions,
  ): Promise<string> {
    await mkdir(destDir, { recursive: true });
    let finalPath = '';
    const t = toolArgs(url, opts);
    await run(
      this.bin,
      [
        ...t.args,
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
        t.url,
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
