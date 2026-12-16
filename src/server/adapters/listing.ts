// Collection listings: yt-dlp for YouTube (ADR 0007), gallery-dl for Instagram (ADR 0008).
// The parsers are pure and exported for the fixture tests in tests/unit/listing-parsers.test.ts.
import type {
  CollectionLister,
  CookieSource,
  InstagramListOptions,
  ListedItem,
  ListedPlaylist,
  ListOptions,
} from './types.ts';
import { findTool, run } from './process.ts';
import { instagramItemUrl } from '../../shared/source-url.ts';

/** `--cookies <file>` or `--cookies-from-browser <browser>`; nothing without a sign-in. */
export function cookieArgs(src: CookieSource | null | undefined): string[] {
  if (!src) return [];
  return src.kind === 'file' ? ['--cookies', src.path] : ['--cookies-from-browser', src.spec];
}

// ── YouTube (yt-dlp -J --flat-playlist) ──────────────────────────────────────────────────────

interface YtFlatEntry {
  _type?: string;
  ie_key?: string;
  id?: string;
  title?: string;
  duration?: number | null;
  channel?: string | null;
  channel_id?: string | null;
  uploader?: string | null;
  uploader_id?: string | null;
  url?: string;
  description?: string | null;
}

interface YtFlatListing {
  id?: string;
  title?: string;
  channel?: string | null;
  uploader?: string | null;
  entries?: (YtFlatEntry | null)[];
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const UNAVAILABLE = /^\[(private|deleted|unavailable) video\]$/i;

/** Videos of a flat YouTube listing. Unavailable entries ("[Private video]", "[Deleted video]") are skipped. */
export function parseYtListing(json: YtFlatListing): { title: string | null; items: ListedItem[] } {
  const items: ListedItem[] = [];
  const seen = new Set<string>();
  for (const e of json.entries ?? []) {
    if (!e || !e.id || !YT_ID.test(e.id)) continue;
    if (e.ie_key && !e.ie_key.toLowerCase().startsWith('youtube')) continue;
    if (e.ie_key === 'YoutubeTab') continue; // a nested playlist or tab, not a video
    const title = (e.title ?? '').trim();
    if (UNAVAILABLE.test(title)) continue;
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    items.push({
      key: `youtube:${e.id}`,
      url: `https://www.youtube.com/watch?v=${e.id}`,
      title: title || e.id,
      author: e.channel ?? e.uploader ?? null,
      accountId: e.channel_id ?? null,
      durationMs: typeof e.duration === 'number' ? Math.round(e.duration * 1000) : null,
      thumbnailUrl: `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`,
      description: e.description ?? null,
      part: null,
      partCount: null,
    });
  }
  return { title: json.title?.trim() || null, items };
}

/** Your playlists from `https://www.youtube.com/feed/playlists`: entries that are playlists. */
export function parseYtPlaylists(json: YtFlatListing): ListedPlaylist[] {
  const out: ListedPlaylist[] = [];
  for (const e of json.entries ?? []) {
    if (!e) continue;
    let id = e.id ?? '';
    if (e.url) {
      try {
        id = new URL(e.url).searchParams.get('list') ?? id;
      } catch {
        // keep e.id
      }
    }
    if (!/^[A-Za-z0-9_-]{2,64}$/.test(id) || YT_ID.test(id)) continue;
    if (id === 'LL' || id === 'WL') continue; // always present on their own
    out.push({ id, title: (e.title ?? '').trim() || id, owner: e.channel ?? e.uploader ?? null });
  }
  return out;
}

// ── Instagram (gallery-dl -N template) ────────────────────────────────────────────────────────

/** Marker of our print template; bump the number when the field list changes. */
export const GALLERY_DL_MARKER = 'DLC1';
const GALLERY_DL_FIELDS = [
  'post_shortcode',
  'shortcode',
  'num',
  'count',
  'post_url',
  'username',
  'fullname',
  'description[:2000]',
  'post_date',
  'display_url',
  'video_url[:8]',
  '_ytdl_manifest_data[:1500]',
] as const;

/** `-N` template: one line per file, fields JSON-encoded (`!j`) and separated by tabs (ADR 0008). */
export const GALLERY_DL_TEMPLATE = `prepare:${[GALLERY_DL_MARKER, ...GALLERY_DL_FIELDS.map((f) => `{${f}!j}`)].join('\t')}`;

/** `PT1M5.25S` → 65250 ms. */
export function isoDurationMs(text: string | null | undefined): number | null {
  const m = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(text ?? '');
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  const s = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return Math.round(s * 1000);
}

/** Title for an Instagram video: the caption's first line (≤ 100 chars), else "Video by @user". */
export function instagramTitle(description: string | null, username: string | null): string {
  const line = (description ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (line) return line.length > 100 ? `${line.slice(0, 99).trimEnd()}…` : line;
  return username ? `Video by @${username}` : 'Instagram video';
}

/** One line of gallery-dl output → a video item; null for photos and for lines that aren't ours. */
export function parseGalleryDlLine(line: string): ListedItem | null {
  const cols = line.split('\t');
  if (cols[0] !== GALLERY_DL_MARKER || cols.length !== GALLERY_DL_FIELDS.length + 1) return null;
  let v: unknown[];
  try {
    v = cols.slice(1).map((c) => JSON.parse(c) as unknown);
  } catch {
    return null;
  }
  const str = (x: unknown) => (typeof x === 'string' && x.length > 0 ? x : null);
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const [
    postCode,
    code,
    slide,
    slides,
    postUrl,
    username,
    ,
    description,
    ,
    displayUrl,
    videoUrl,
    manifest,
  ] = v;
  if (!str(videoUrl)) return null; // photo
  const shortcode = str(code) ?? str(postCode);
  const post = str(postCode) ?? shortcode;
  if (
    !shortcode ||
    !post ||
    !/^[A-Za-z0-9_-]+$/.test(shortcode) ||
    !/^[A-Za-z0-9_-]+$/.test(post)
  ) {
    return null;
  }
  const count = num(slides);
  const part = num(slide);
  const user = str(username);
  const multi = count !== null && count > 1;
  return {
    key: `instagram:${shortcode}`,
    url: instagramItemUrl({
      postShortcode: post,
      slide: multi ? part : null,
      slideCount: count,
      reel: (str(postUrl) ?? '').includes('/reel/'),
    }),
    title: instagramTitle(str(description), user),
    author: user ? `@${user}` : null,
    accountId: user ? user.toLowerCase() : null,
    durationMs: isoDurationMs(/mediaPresentationDuration="([^"]+)"/.exec(str(manifest) ?? '')?.[1]),
    thumbnailUrl: str(displayUrl),
    description: str(description),
    part: multi ? part : null,
    partCount: multi ? count : null,
  };
}

export function galleryDlArgs(
  url: string,
  opts: Omit<InstagramListOptions, 'onItem' | 'signal'>,
): string[] {
  const [min, max] = opts.sleepRequest;
  return [
    ...cookieArgs(opts.cookies),
    '--retries',
    '0',
    '--sleep-request',
    `${min.toFixed(1)}-${max.toFixed(1)}`,
    ...(opts.maxPosts ? ['--post-range', `1-${opts.maxPosts}`] : []),
    '--no-colors',
    '-N',
    GALLERY_DL_TEMPLATE,
    url,
  ];
}

export class ToolCollectionLister implements CollectionLister {
  private readonly ytdlp = findTool('yt-dlp', process.env.DL_YTDLP);
  private readonly gallerydl = findTool('gallery-dl', process.env.DL_GALLERY_DL);

  private async ytFlat(url: string, opts: ListOptions): Promise<YtFlatListing> {
    const { stdout } = await run(
      this.ytdlp,
      ['-J', '--flat-playlist', '--no-warnings', '--no-colors', ...cookieArgs(opts.cookies), url],
      { timeoutMs: 15 * 60 * 1000, ...(opts.signal ? { signal: opts.signal } : {}) },
    );
    return JSON.parse(stdout) as YtFlatListing;
  }

  async youtube(url: string, opts: ListOptions) {
    return parseYtListing(await this.ytFlat(url, opts));
  }

  async youtubePlaylists(opts: ListOptions): Promise<ListedPlaylist[]> {
    return parseYtPlaylists(await this.ytFlat('https://www.youtube.com/feed/playlists', opts));
  }

  async instagram(url: string, opts: InstagramListOptions): Promise<void> {
    await run(this.gallerydl, galleryDlArgs(url, opts), {
      timeoutMs: 2 * 60 * 60 * 1000,
      ...(opts.signal ? { signal: opts.signal } : {}),
      onStdoutLine: (line) => {
        const item = parseGalleryDlLine(line);
        if (item) opts.onItem(item);
      },
    });
  }

  async galleryDlVersion(): Promise<string> {
    const { stdout } = await run(this.gallerydl, ['--version']);
    return stdout.trim();
  }
}
