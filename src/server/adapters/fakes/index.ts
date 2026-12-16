// Fakes for tests and the E2E server (ADR 0004). Deterministic and offline.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type {
  Clock,
  Downloader,
  ProbeResult,
  ProbeVideo,
  Progress,
  SystemInfo,
  SystemTrash,
  ToolUpdater,
} from '../types.ts';
import type { Volume } from '../../../shared/types.ts';
import { parseSourceUrl } from '../../../shared/source-url.ts';
import { makeTestVideo, TINY_PNG } from './test-media.ts';

/**
 * Scripted downloader:
 * - any YouTube video ID works; IDs starting with `chap` have 3 chapters, `bad` fail to resolve,
 *   `dlfail` fail to download;
 * - `youtube.com/playlist?list=…` returns 3 entries: plvideo0001…0003;
 * - Instagram `/reel/<code>` and `/p/<code>` work; other URLs resolve as a generic video.
 * - `set(url, info)` overrides any URL.
 */
export class FakeDownloader implements Downloader {
  readonly probes: string[] = [];
  readonly downloads: string[] = [];
  readonly thumbnails: string[] = [];
  /** Seconds of video generated per download. */
  videoSeconds = 2;
  private readonly overrides = new Map<string, ProbeResult>();
  private readonly failDownloadsOnce = new Set<string>();

  set(url: string, info: ProbeResult): void {
    this.overrides.set(url, info);
  }

  /** Makes the next download of this URL fail once (to test retry). */
  failNextDownload(url: string): void {
    this.failDownloadsOnce.add(url);
  }

  async probe(url: string): Promise<ProbeResult> {
    this.probes.push(url);
    await Promise.resolve();
    const o = this.overrides.get(url);
    if (o) return o;
    const parsed = parseSourceUrl(url);
    if (!parsed) throw new Error(`Unsupported URL: ${url}`);
    if (parsed.kind === 'playlist') {
      const list = new URL(parsed.url).searchParams.get('list') ?? 'PL';
      return {
        kind: 'playlist',
        id: list,
        title: `Fake playlist ${list}`,
        entries: ['plvideo0001', 'plvideo0002', 'plvideo0003'].map((id) => ({
          url: `https://www.youtube.com/watch?v=${id}`,
          id,
          title: `Playlist video ${id}`,
          extractorKey: 'Youtube',
        })),
      };
    }
    if (parsed.key?.startsWith('youtube:')) {
      const id = parsed.key.slice(8);
      if (id.startsWith('bad')) throw new Error('ERROR: [youtube] Video unavailable');
      return this.video(id, 'Youtube', parsed.url, `Fake video ${id}`, 'Fake Channel');
    }
    if (parsed.key?.startsWith('instagram:')) {
      const code = parsed.key.slice(10);
      return this.video(code, 'Instagram', parsed.url, `Instagram reel ${code}`, 'fake_account');
    }
    const id = Buffer.from(url).toString('hex').slice(-12);
    return this.video(id, 'Generic', url, `Video from ${new URL(url).hostname}`, null);
  }

  private video(
    id: string,
    extractorKey: string,
    url: string,
    title: string,
    channel: string | null,
  ): ProbeVideo {
    return {
      kind: 'video',
      id,
      extractorKey,
      url,
      title,
      channel,
      durationMs: this.videoSeconds * 1000,
      uploadDate: '2024-05-01',
      description: `Description of ${title}`,
      chapters: id.startsWith('chap')
        ? [
            { startMs: 0, title: 'Intro' },
            { startMs: 500, title: 'Swingout' },
            { startMs: 1500, title: 'Outro' },
          ]
        : [],
      thumbnailUrl: `https://example.invalid/thumb/${id}.jpg`,
    };
  }

  async download(url: string, destDir: string, onProgress: Progress): Promise<string> {
    this.downloads.push(url);
    const id = parseSourceUrl(url)?.key ?? '';
    if (id.startsWith('youtube:dlfail') || this.failDownloadsOnce.delete(url)) {
      throw new Error('ERROR: fake download failure');
    }
    onProgress(0.5);
    const file = join(destDir, 'source.mp4');
    await makeTestVideo(file, { seconds: this.videoSeconds, width: 640, height: 360, tag: url });
    onProgress(1);
    return file;
  }

  async fetchThumbnail(url: string, _thumbnailUrl: string | null, destFile: string): Promise<void> {
    this.thumbnails.push(url);
    await writeFile(destFile, TINY_PNG);
  }

  version(): Promise<string> {
    return Promise.resolve('fake-yt-dlp 1.0');
  }
}

/** Moves "trashed" files into a folder so tests can check them. Never touches the Mac Trash. */
export class FakeTrash implements SystemTrash {
  readonly trashed: string[] = [];
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }
  async trash(paths: string[]): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    for (const p of paths) {
      await rename(p, join(this.dir, `${Date.now()}-${basename(p)}`));
      this.trashed.push(p);
    }
  }
}

export class FakeSystemInfo implements SystemInfo {
  langs: string[] = ['en-US'];
  vols: Volume[] = [];
  languages(): Promise<string[]> {
    return Promise.resolve(this.langs);
  }
  volumes(): Promise<Volume[]> {
    return Promise.resolve(this.vols);
  }
}

export class FakeToolUpdater implements ToolUpdater {
  calls = 0;
  update(): Promise<{ ok: boolean; output: string }> {
    this.calls++;
    return Promise.resolve({ ok: true, output: 'fake update' });
  }
}

export class FakeClock implements Clock {
  private t: number;
  constructor(start = '2026-01-10T10:00:00.000Z') {
    this.t = new Date(start).getTime();
  }
  now(): Date {
    return new Date(this.t);
  }
  advanceDays(days: number): void {
    this.t += days * 24 * 60 * 60 * 1000;
  }
  advanceMs(ms: number): void {
    this.t += ms;
  }
}
