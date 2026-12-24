// Fakes for tests and the E2E server (ADR 0004). Deterministic and offline.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type {
  BrowserCookie,
  ChromiumBrowser,
  Clock,
  CollectionLister,
  Downloader,
  ImageFetcher,
  InstagramListOptions,
  ListedItem,
  ListedPlaylist,
  ListOptions,
  ProbeResult,
  ProbeVideo,
  Progress,
  SignInReader,
  SystemInfo,
  SystemTrash,
  TailscaleCli,
  ToolOptions,
  ToolUpdater,
} from '../types.ts';
import { SignInError } from '../types.ts';
import type { Volume } from '../../../shared/types.ts';
import {
  instagramItemUrl,
  parseSourceUrl,
  splitInstagramSlide,
} from '../../../shared/source-url.ts';
import { makeTestVideo, TINY_PNG } from './test-media.ts';
import { instagramTitle } from '../listing.ts';
import { ToolError } from '../process.ts';
import {
  FAKE_CHALLENGE_ACCOUNT,
  FAKE_CHALLENGE_MESSAGE,
  FAKE_CHANNEL,
  FAKE_IG_ACCOUNTS,
  FAKE_IG_COLLECTION,
  FAKE_IG_POSTS,
  FAKE_IG_SAVED,
  FAKE_LIKED,
  FAKE_PLAYLISTS,
  FAKE_WATCH_LATER,
  fakeIgSlide,
  fakeYtVideo,
} from './world.ts';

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
  /** Every probe and download with whether it had a sign-in (COL-1). */
  readonly calls: {
    op: 'probe' | 'download';
    url: string;
    signedIn: boolean;
    sleep: number;
    /** When the call started (ms), to check Instagram spacing (COL-10). */
    at: number;
  }[] = [];
  /** Next Instagram probe/download fails with this message (COL-10 tests). */
  instagramError: string | null = null;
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

  private record(op: 'probe' | 'download', url: string, opts?: ToolOptions): void {
    this.calls.push({
      op,
      url,
      signedIn: !!opts?.cookies,
      sleep: opts?.sleepRequests ?? 0,
      at: Date.now(),
    });
    const site = parseSourceUrl(url)?.site;
    if (site === 'instagram' && this.instagramError) {
      const message = this.instagramError;
      this.instagramError = null;
      throw new ToolError(message, 1, message);
    }
  }

  async probe(url: string, _signal?: AbortSignal, opts?: ToolOptions): Promise<ProbeResult> {
    this.probes.push(url);
    this.record('probe', url, opts);
    await Promise.resolve();
    const o = this.overrides.get(url);
    if (o) return o;
    const { url: postUrl, slide } = splitInstagramSlide(url);
    if (slide !== null || /instagram\.com/.test(url)) {
      const code = parseSourceUrl(postUrl)?.key?.slice('instagram:'.length);
      const found = code ? fakeIgSlide(code, slide) : undefined;
      if (found) {
        return {
          ...this.video(
            found.media.shortcode,
            'Instagram',
            url,
            `Video by ${found.post.username}`,
            found.post.username,
          ),
          channelId: found.post.username,
          description: found.post.caption,
          durationMs: found.post.seconds * 1000,
        };
      }
    }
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
      if (id.startsWith('priv') && !opts?.cookies) {
        throw new ToolError(
          `ERROR: [youtube] ${id}: Private video. Sign in if you've been granted access to this video`,
          1,
          '',
        );
      }
      const known = fakeYtVideo(id);
      if (known) {
        return {
          ...this.video(id, 'Youtube', parsed.url, known.title, known.channel),
          channelId: known.channelId,
        };
      }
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
      channelId:
        extractorKey === 'Instagram' ? channel : channel ? 'UCfakechannel0000000000' : null,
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

  async download(
    url: string,
    destDir: string,
    onProgress: Progress,
    _signal?: AbortSignal,
    opts?: ToolOptions,
  ): Promise<string> {
    this.downloads.push(url);
    this.record('download', url, opts);
    const id = parseSourceUrl(url)?.key ?? '';
    if (id.startsWith('youtube:priv') && !opts?.cookies) {
      throw new ToolError('ERROR: [youtube] Private video. Sign in if you have access', 1, '');
    }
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
  /** Free space reported for every path (PHN-2). */
  free = 500 * 1024 ** 3;
  languages(): Promise<string[]> {
    return Promise.resolve(this.langs);
  }
  volumes(): Promise<Volume[]> {
    return Promise.resolve(this.vols);
  }
  /** Whether the drives are FAT32 (BAK-2.4); an error stands for a Mac that doesn't answer. */
  fat32: boolean | Error = false;
  freeBytes(): Promise<number> {
    return Promise.resolve(this.free);
  }
  isFat32(): Promise<boolean> {
    return this.fat32 instanceof Error ? Promise.reject(this.fat32) : Promise.resolve(this.fat32);
  }
}

/**
 * Tailscale CLI stand-in (PHN-1). By default it's installed, running and signed in as `dancer@example.test` on
 * `dance-mac.tailnet-example.ts.net`, with `tailscale serve` forwarding to `servePort` (null = nothing served).
 */
export class FakeTailscale implements TailscaleCli {
  installed = true;
  state = 'Running';
  dnsName = 'dance-mac.tailnet-example.ts.net.';
  login = 'dancer@example.test';
  servePort: number | null = null;
  funnel = false;
  calls = 0;
  status(): Promise<{ status: unknown; serve: unknown } | null> {
    this.calls++;
    if (!this.installed) return Promise.resolve(null);
    const host = this.dnsName.replace(/\.$/, '');
    return Promise.resolve({
      status: {
        BackendState: this.state,
        Self: { DNSName: this.dnsName, UserID: 7, HostName: 'dance-mac' },
        User: { '7': { ID: 7, LoginName: this.login, DisplayName: 'Dancer' } },
      },
      serve:
        this.servePort === null
          ? {}
          : {
              TCP: { '443': { HTTPS: true } },
              Web: {
                [`${host}:443`]: {
                  Handlers: { '/': { Proxy: `http://127.0.0.1:${this.servePort}` } },
                },
              },
              ...(this.funnel ? { AllowFunnel: { [`${host}:443`]: true } } : {}),
            },
    });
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

/** Signed in to both sites; values are obviously fake (tests look for them in the database). */
export const FAKE_COOKIES: BrowserCookie[] = [
  {
    domain: '.youtube.com',
    name: 'SAPISID',
    value: 'fake-sapisid-value',
    path: '/',
    secure: true,
    expires: 0,
  },
  {
    domain: '.youtube.com',
    name: 'LOGIN_INFO',
    value: 'fake-login-info',
    path: '/',
    secure: true,
    expires: 0,
  },
  {
    domain: '.google.com',
    name: 'SID',
    value: 'fake-google-sid',
    path: '/',
    secure: true,
    expires: 0,
  },
  {
    domain: '.instagram.com',
    name: 'sessionid',
    value: 'fake-ig-session',
    path: '/',
    secure: true,
    expires: 0,
  },
  {
    domain: '.instagram.com',
    name: 'csrftoken',
    value: 'fake-csrf',
    path: '/',
    secure: true,
    expires: 0,
  },
];

/** Stands in for the Keychain + cookie database (COL-1). */
export class FakeSignInReader implements SignInReader {
  reads = 0;
  mode: 'ok' | 'not-allowed' | 'timeout' = 'ok';
  cookies: BrowserCookie[] = [...FAKE_COOKIES];
  /** Signs out of a site (removes its cookies). */
  signOut(site: 'youtube' | 'instagram'): void {
    const d = site === 'youtube' ? ['youtube.com', 'google.com'] : ['instagram.com'];
    this.cookies = this.cookies.filter((c) => !d.some((x) => c.domain.endsWith(x)));
  }
  async read(
    _browser: ChromiumBrowser,
    _profile: string,
    domains: readonly string[],
  ): Promise<BrowserCookie[]> {
    this.reads++;
    await Promise.resolve();
    if (this.mode === 'not-allowed') throw new SignInError('not-allowed', 'Access was not allowed');
    if (this.mode === 'timeout')
      throw new SignInError('timeout', 'The Keychain prompt was not answered');
    return this.cookies.filter((c) => domains.some((d) => c.domain.replace(/^\./, '').endsWith(d)));
  }
}

function fakeYtItem(id: string): ListedItem {
  const v = fakeYtVideo(id);
  return {
    key: `youtube:${id}`,
    url: `https://www.youtube.com/watch?v=${id}`,
    title: v?.title ?? id,
    author: v?.channel ?? null,
    accountId: v?.channelId ?? null,
    durationMs: v ? v.seconds * 1000 : null,
    thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    description: null,
    part: null,
    partCount: null,
  };
}

function fakeIgItems(postCodes: string[]): ListedItem[] {
  const out: ListedItem[] = [];
  for (const code of postCodes) {
    const post = FAKE_IG_POSTS.find((p) => p.post === code);
    if (!post) continue;
    const multi = post.slides.length > 1;
    post.slides.forEach((s, i) => {
      if (!s.video) return;
      out.push({
        key: `instagram:${s.shortcode}`,
        url: instagramItemUrl({
          postShortcode: post.post,
          slide: multi ? i + 1 : null,
          slideCount: post.slides.length,
          reel: post.reel,
        }),
        title: instagramTitle(post.caption, post.username),
        author: `@${post.username}`,
        accountId: post.username,
        durationMs: post.seconds * 1000,
        thumbnailUrl: `https://scontent.example.invalid/${s.shortcode}.jpg`,
        description: post.caption,
        part: multi ? i + 1 : null,
        partCount: multi ? post.slides.length : null,
      });
    });
  }
  return out;
}

/** Lists the fake world (see world.ts). Records calls; scripted failures per URL. */
export class FakeCollectionLister implements CollectionLister {
  readonly calls: {
    url: string;
    signedIn: boolean;
    sleepRequest?: [number, number];
    maxPosts?: number;
  }[] = [];
  private readonly failures = new Map<string, string>();
  /** Extra items per URL, e.g. to simulate new uploads between refreshes. */
  readonly extra = new Map<string, ListedItem[]>();
  /** Items removed from a URL's listing. */
  readonly removed = new Map<string, Set<string>>();

  failNext(url: string, message: string): void {
    this.failures.set(url, message);
  }

  private check(
    url: string,
    opts: ListOptions,
    sleepRequest?: [number, number],
    maxPosts?: number,
  ): void {
    this.calls.push({
      url,
      signedIn: !!opts.cookies,
      ...(sleepRequest ? { sleepRequest } : {}),
      ...(maxPosts ? { maxPosts } : {}),
    });
    const f = this.failures.get(url);
    if (f) {
      this.failures.delete(url);
      throw new ToolError(f, 1, f);
    }
  }

  private finish(url: string, items: ListedItem[]): ListedItem[] {
    const gone = this.removed.get(url) ?? new Set<string>();
    return [...items, ...(this.extra.get(url) ?? [])].filter((i) => !gone.has(i.key));
  }

  async youtube(url: string, opts: ListOptions) {
    this.check(url, opts);
    await Promise.resolve();
    const list = new URL(url).searchParams.get('list');
    let ids: string[];
    let title: string | null;
    if (list === 'LL') [ids, title] = [FAKE_LIKED, 'Liked videos'];
    else if (list === 'WL') [ids, title] = [FAKE_WATCH_LATER, 'Watch later'];
    else if (list) {
      const p = FAKE_PLAYLISTS.find((x) => x.id === list);
      if (!p) throw new ToolError('ERROR: [youtube:tab] The playlist does not exist', 1, '');
      [ids, title] = [p.videos, p.title];
    } else if (url.includes(FAKE_CHANNEL.handle)) {
      title = 'Fake Swing Channel';
      ids = url.endsWith('/shorts') ? FAKE_CHANNEL.shorts : FAKE_CHANNEL.videos;
    } else throw new ToolError('ERROR: Unsupported URL', 1, '');
    return { title, items: this.finish(url, ids.map(fakeYtItem)) };
  }

  async youtubePlaylists(opts: ListOptions): Promise<ListedPlaylist[]> {
    this.check('https://www.youtube.com/feed/playlists', opts);
    await Promise.resolve();
    return FAKE_PLAYLISTS.map((p) => ({ id: p.id, title: p.title, owner: p.owner }));
  }

  async instagram(url: string, opts: InstagramListOptions): Promise<void> {
    this.check(url, opts, opts.sleepRequest, opts.maxPosts);
    await Promise.resolve();
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    let posts: string[];
    if (parts[1] === 'saved' && parts[2] === 'all-posts') posts = FAKE_IG_SAVED;
    else if (parts[1] === 'saved' && parts[3] === FAKE_IG_COLLECTION.id)
      posts = FAKE_IG_COLLECTION.posts;
    else if (parts[1] === 'posts' && parts[0] && FAKE_IG_ACCOUNTS[parts[0]]) {
      posts = FAKE_IG_ACCOUNTS[parts[0]]!;
    } else throw new ToolError('[instagram][error] Unsupported URL', 1, '');
    const items = this.finish(url, fakeIgItems(posts));
    for (const [i, item] of items.entries()) {
      if (parts[0] === FAKE_CHALLENGE_ACCOUNT && i === 1) {
        throw new ToolError(FAKE_CHALLENGE_MESSAGE, 1, FAKE_CHALLENGE_MESSAGE);
      }
      opts.onItem(item);
    }
  }

  galleryDlVersion(): Promise<string> {
    return Promise.resolve('fake-gallery-dl 1.0');
  }
}

/** Writes a tiny PNG instead of downloading a thumbnail. */
export class FakeImageFetcher implements ImageFetcher {
  readonly fetched: string[] = [];
  async fetch(url: string, destFile: string): Promise<void> {
    this.fetched.push(url);
    await writeFile(destFile, TINY_PNG);
  }
}
