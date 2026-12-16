// Parsing of source links: which site, and a stable source key for duplicate detection (ADD-1, LNK-6).
// Pure functions shared by server and client.

export type SourceSite = 'youtube' | 'instagram' | 'tiktok' | 'facebook' | 'other';

export interface ParsedSource {
  /** Normalized URL to hand to the downloader. */
  url: string;
  site: SourceSite;
  /** `youtube:<id>`, `instagram:<shortcode>`, `tiktok:<id>`; null when only the downloader can tell. */
  key: string | null;
  kind: 'video' | 'playlist' | 'unknown';
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

function host(u: URL): string {
  return u.hostname.toLowerCase();
}

/** Returns null when the text is not an http(s) URL. */
export function parseSourceUrl(input: string): ParsedSource | null {
  const text = input.trim();
  if (!text) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname.includes('.')) return null;
  const h = host(u);
  const parts = u.pathname.split('/').filter(Boolean);

  if (h === 'youtu.be') {
    const id = parts[0] ?? '';
    if (YT_ID.test(id)) return youtubeVideo(id);
    return { url: u.href, site: 'youtube', key: null, kind: 'unknown' };
  }
  if (YT_HOSTS.has(h)) {
    const v = u.searchParams.get('v');
    if (parts[0] === 'watch' && v && YT_ID.test(v)) return youtubeVideo(v);
    if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '') && YT_ID.test(parts[1] ?? '')) {
      return youtubeVideo(parts[1]!);
    }
    const list = u.searchParams.get('list');
    if (parts[0] === 'playlist' && list) {
      return {
        url: `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`,
        site: 'youtube',
        key: null,
        kind: 'playlist',
      };
    }
    return { url: u.href, site: 'youtube', key: null, kind: 'unknown' };
  }
  if (h === 'instagram.com' || h.endsWith('.instagram.com')) {
    const i = parts.findIndex((p) => ['p', 'reel', 'reels', 'tv'].includes(p));
    const code = i >= 0 ? parts[i + 1] : undefined;
    if (code && /^[A-Za-z0-9_-]+$/.test(code)) {
      const kindPath = parts[i] === 'p' ? 'p' : 'reel';
      // One slide of a multi-video post (COL-3): its own key is only known after resolving.
      const slide = Number(u.searchParams.get('img_index'));
      if (Number.isInteger(slide) && slide >= 1) {
        return {
          url: `https://www.instagram.com/p/${code}/?img_index=${slide}`,
          site: 'instagram',
          key: null,
          kind: 'video',
        };
      }
      return {
        url: `https://www.instagram.com/${kindPath}/${code}/`,
        site: 'instagram',
        key: `instagram:${code}`,
        kind: 'video',
      };
    }
    return { url: u.href, site: 'instagram', key: null, kind: 'unknown' };
  }
  if (h === 'tiktok.com' || h.endsWith('.tiktok.com')) {
    const i = parts.indexOf('video');
    const id = i >= 0 ? parts[i + 1] : undefined;
    if (id && /^\d+$/.test(id)) {
      return { url: u.href, site: 'tiktok', key: `tiktok:${id}`, kind: 'video' };
    }
    return { url: u.href, site: 'tiktok', key: null, kind: 'unknown' };
  }
  if (h === 'facebook.com' || h.endsWith('.facebook.com') || h === 'fb.watch') {
    return { url: u.href, site: 'facebook', key: null, kind: 'unknown' };
  }
  return { url: u.href, site: 'other', key: null, kind: 'unknown' };
}

/**
 * Link to one video of an Instagram post (COL-3): `?img_index=<slide>` when the post has several slides
 * (Instagram opens that slide), the plain post or reel link otherwise.
 */
export function instagramItemUrl(item: {
  postShortcode: string;
  slide: number | null;
  slideCount: number | null;
  reel: boolean;
}): string {
  if (item.slideCount !== null && item.slideCount > 1 && item.slide !== null) {
    return `https://www.instagram.com/p/${item.postShortcode}/?img_index=${item.slide}`;
  }
  return `https://www.instagram.com/${item.reel ? 'reel' : 'p'}/${item.postShortcode}/`;
}

/** Splits `?img_index=N` off an Instagram link: the tools get the post link plus the entry number. */
export function splitInstagramSlide(url: string): { url: string; slide: number | null } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { url, slide: null };
  }
  const host = u.hostname.toLowerCase();
  if (host !== 'instagram.com' && !host.endsWith('.instagram.com')) return { url, slide: null };
  const slide = Number(u.searchParams.get('img_index'));
  if (!Number.isInteger(slide) || slide < 1) return { url, slide: null };
  u.searchParams.delete('img_index');
  return { url: u.href, slide };
}

function youtubeVideo(id: string): ParsedSource {
  return {
    url: `https://www.youtube.com/watch?v=${id}`,
    site: 'youtube',
    key: `youtube:${id}`,
    kind: 'video',
  };
}

/** Source key from the downloader's extractor name and ID (after resolving). */
export function sourceKeyFromInfo(extractorKey: string, id: string): string {
  const ex = extractorKey.toLowerCase();
  if (ex.startsWith('youtube')) return `youtube:${id}`;
  if (ex.startsWith('instagram')) return `instagram:${id}`;
  if (ex.startsWith('tiktok')) return `tiktok:${id}`;
  if (ex.startsWith('facebook')) return `facebook:${id}`;
  return `${ex}:${id}`;
}

export function siteFromExtractor(extractorKey: string): SourceSite {
  const ex = extractorKey.toLowerCase();
  if (ex.startsWith('youtube')) return 'youtube';
  if (ex.startsWith('instagram')) return 'instagram';
  if (ex.startsWith('tiktok')) return 'tiktok';
  if (ex.startsWith('facebook')) return 'facebook';
  return 'other';
}

/**
 * URL that opens the source at a given time (LNK-3). YouTube supports `t=`; other sites open the post itself.
 */
export function sourceUrlAt(source: { url: string; key: string | null }, seconds: number): string {
  if (source.key?.startsWith('youtube:')) {
    const id = source.key.slice('youtube:'.length);
    return `https://www.youtube.com/watch?v=${id}&t=${Math.max(0, Math.floor(seconds))}s`;
  }
  return source.url;
}

/**
 * Splits pasted text into candidate links (ADD-1): one result per line. A line with several links gives one
 * candidate per link, and words around links (e.g. pasted from a chat) are ignored. A line without any link
 * is kept whole, so it shows up once as invalid.
 */
export function splitPastedLinks(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tokens = line.split(/[\s,]+/).filter(Boolean);
    const links = tokens.filter(
      (t) => /^(https?:\/\/|www\.)/i.test(t) || /^[\w-]+(\.[\w-]+)+\//.test(t),
    );
    out.push(...(links.length ? links : [line]));
  }
  return out;
}
