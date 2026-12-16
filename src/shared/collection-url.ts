// Parsing of pasted collection pages (COL-2, COL-3). Pure; shared by server and client.
import type { CollectionKind, CollectionSite } from './types.ts';

export interface ParsedCollection {
  site: CollectionSite;
  kind: CollectionKind;
  /** Stable identity within (site, kind): playlist ID, `LL`, `WL`, channel handle/ID, collection ID, username. */
  externalId: string;
  /** What the listing tool is given (channels get their tabs appended when listed). */
  url: string;
  /** Name taken from the link, when the link carries one. */
  name: string | null;
  /** The page to open in the browser. */
  webUrl: string;
}

const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const IG_RESERVED = new Set([
  'p',
  'reel',
  'reels',
  'tv',
  'explore',
  'stories',
  'accounts',
  'direct',
  'about',
  'legal',
  'developer',
  'web',
  'api',
  'challenge',
  'saved',
]);
const CHANNEL_TABS = new Set(['videos', 'shorts', 'streams', 'featured', 'playlists', 'live']);

export const LIKED_URL = 'https://www.youtube.com/playlist?list=LL';
export const WATCH_LATER_URL = 'https://www.youtube.com/playlist?list=WL';
export const YOUR_PLAYLISTS_URL = 'https://www.youtube.com/feed/playlists';
export const INSTAGRAM_SAVED_URL = 'https://www.instagram.com/me/saved/all-posts/';
export const INSTAGRAM_WEB = 'https://www.instagram.com/';

/** Turns a collection slug from an Instagram link into a name: `lindy-hop_moves` → `lindy hop moves`. */
export function nameFromSlug(slug: string): string {
  let text = slug;
  try {
    text = decodeURIComponent(slug);
  } catch {
    // keep as is
  }
  return text.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function youtubePlaylist(listId: string): ParsedCollection {
  if (listId === 'LL') {
    return {
      site: 'youtube',
      kind: 'liked',
      externalId: 'LL',
      url: LIKED_URL,
      name: null,
      webUrl: LIKED_URL,
    };
  }
  if (listId === 'WL') {
    return {
      site: 'youtube',
      kind: 'watchlater',
      externalId: 'WL',
      url: WATCH_LATER_URL,
      name: null,
      webUrl: WATCH_LATER_URL,
    };
  }
  const url = `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`;
  return { site: 'youtube', kind: 'playlist', externalId: listId, url, name: null, webUrl: url };
}

/** Returns null when the text is not a YouTube or Instagram collection page we can list. */
export function parseCollectionUrl(input: string): ParsedCollection | null {
  const text = input.trim();
  if (!text) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const h = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  if (YT_HOSTS.has(h)) {
    const list = u.searchParams.get('list');
    if (
      list &&
      /^[A-Za-z0-9_-]{2,64}$/.test(list) &&
      (parts[0] === 'playlist' || parts[0] === 'watch')
    ) {
      return youtubePlaylist(list);
    }
    const first = parts[0] ?? '';
    let base: string | null = null;
    let externalId: string | null = null;
    if (first.startsWith('@') && /^@[\w.-]{1,100}$/.test(first)) {
      base = `https://www.youtube.com/${first}`;
      externalId = first.toLowerCase();
    } else if (first === 'channel' && /^UC[\w-]{22}$/.test(parts[1] ?? '')) {
      base = `https://www.youtube.com/channel/${parts[1]}`;
      externalId = parts[1]!;
    } else if ((first === 'c' || first === 'user') && /^[\w.-]{1,100}$/.test(parts[1] ?? '')) {
      base = `https://www.youtube.com/${first}/${parts[1]}`;
      externalId = `${first}/${parts[1]!.toLowerCase()}`;
    }
    if (base && externalId) {
      const tab = parts[first.startsWith('@') ? 1 : 2];
      if (tab !== undefined && !CHANNEL_TABS.has(tab)) return null;
      return { site: 'youtube', kind: 'channel', externalId, url: base, name: null, webUrl: base };
    }
    return null;
  }

  if (h === 'instagram.com' || h === 'www.instagram.com' || h === 'm.instagram.com') {
    // /<user>/saved/ , /<user>/saved/all-posts/ , /<user>/saved/<name>/<id>/
    const savedAt = parts.indexOf('saved');
    if (savedAt >= 0) {
      const after = parts.slice(savedAt + 1);
      if (after.length === 0 || (after.length === 1 && after[0] === 'all-posts')) {
        return {
          site: 'instagram',
          kind: 'saved',
          externalId: 'saved',
          url: INSTAGRAM_SAVED_URL,
          name: null,
          webUrl:
            parts[0] && savedAt > 0
              ? `https://www.instagram.com/${parts[0]}/saved/`
              : INSTAGRAM_WEB,
        };
      }
      const [slug, id] = after;
      if (slug && id && /^\d{5,30}$/.test(id)) {
        return {
          site: 'instagram',
          kind: 'collection',
          externalId: id,
          url: `https://www.instagram.com/me/saved/${encodeURIComponent(slug)}/${id}/`,
          name: nameFromSlug(slug) || id,
          webUrl:
            savedAt > 0
              ? `https://www.instagram.com/${parts[0]}/saved/${encodeURIComponent(slug)}/${id}/`
              : INSTAGRAM_WEB,
        };
      }
      return null;
    }
    const user = parts[0];
    if (
      user &&
      !IG_RESERVED.has(user.toLowerCase()) &&
      /^[A-Za-z0-9._]{1,30}$/.test(user) &&
      (parts.length === 1 || (parts.length === 2 && ['reels', 'posts'].includes(parts[1]!)))
    ) {
      const username = user.toLowerCase();
      return {
        site: 'instagram',
        kind: 'account',
        externalId: username,
        url: `https://www.instagram.com/${username}/posts/`,
        name: `@${username}`,
        webUrl: `https://www.instagram.com/${username}/`,
      };
    }
    return null;
  }
  return null;
}
