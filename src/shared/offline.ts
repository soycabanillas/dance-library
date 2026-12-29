// Offline copies (OFF-2 … OFF-4, ADR 0012): pure logic shared by the page, the service worker and the server.
// No DOM or Node APIs here.
import type { VideoCard } from './types.ts';

/** Cache Storage name for offline copies (media under their versioned URLs, details, meta entries). */
export const OFFLINE_CACHE = 'dl-offline-v1';
/** Prefix of the cache that holds the app's own files; the rest of the name is the build's hash. */
export const SHELL_CACHE_PREFIX = 'dl-shell-';
/** Set by the service worker on answers it made up because the Mac didn't answer (OFF-3). */
export const OFFLINE_HEADER = 'x-dl-offline';

/**
 * The phone address answers 502 when the Mac's app isn't running (`tailscale serve`); the app itself never does.
 * It counts as no answer (OFF-3.16).
 */
export function appNotRunning(res: { status: number }): boolean {
  return res.status === 502;
}

/** Where a copy's meta entry is stored. Not a real route: only read from Cache Storage. */
export function metaUrl(id: string): string {
  return `/offline-copies/${id}`;
}

/** Why a device keeps a video (OFF-2). */
export type OfflineReason = 'marked' | 'practice' | 'both';

/** One video every device should keep, as `GET /api/offline` lists it. */
export interface OfflineItem {
  id: string;
  title: string;
  reason: OfflineReason;
  practicePosition: number | null;
  /** Size of video.mp4 in bytes. */
  size: number;
  videoUrl: string;
  thumbUrl: string | null;
  previewUrl: string | null;
}

/** A video a device should still keep although the Mac has no file to give for it right now (OFF-4.11). */
export interface OfflineWaiting {
  id: string;
  reason: OfflineReason;
  practicePosition: number | null;
}

export interface OfflineList {
  /** How many of the practice list's first videos are kept automatically (0 = none). */
  practiceTopN: number;
  items: OfflineItem[];
  /**
   * Videos a device should still keep that have no file to give right now (missing, in error, or being downloaded
   * or shrunk): a device leaves its copy of them as it is (OFF-4.11). Not sent before 1.7.0.
   */
  waiting?: OfflineWaiting[];
  /**
   * IDs of the videos this library knows and devices shouldn't keep (OFF-2.9): the only copies a sync removes
   * (OFF-4.6). A copy of a video that is named nowhere in this answer stays (OFF-4.14, OFF-4.15). Not sent before
   * 1.7.0: without it, a device removes what isn't in `items`, as it always did.
   */
  unwanted?: string[];
}

/** What a device has stored for one video (its `meta` entry). */
export interface OfflineCopy {
  id: string;
  title: string;
  reason: OfflineReason;
  practicePosition: number | null;
  videoUrl: string;
  thumbUrl: string | null;
  previewUrl: string | null;
  /** Bytes stored for this video: file, thumbnail and preview. */
  bytes: number;
  /** When it was last synced (ISO). */
  syncedAt: string;
  /** What the offline list shows. */
  card: VideoCard;
}

export type SyncAction =
  | { kind: 'remove'; id: string }
  | { kind: 'download'; item: OfflineItem; replaces: OfflineCopy | null }
  | { kind: 'refresh'; item: OfflineItem; copy: OfflineCopy }
  | { kind: 'hold'; copy: OfflineCopy; reason: OfflineReason; practicePosition: number | null };

/**
 * Compares what the Mac wants kept with what this device has (OFF-4). Removals come first (they free space), then
 * downloads in the Mac's order (the practice list first), then refreshes of copies whose file didn't change.
 * A copy whose file URL changed is downloaded again (the Mac re-shrank or replaced it).
 *
 * Only a copy the Mac names as unwanted is removed (OFF-4.6): one of a video it doesn't know, such as a library that
 * is still empty before a restore, stays (OFF-4.14). A copy of a waiting video keeps its files and details, because
 * it may be the last copy (OFF-4.11): it gets a `hold` when its reason or practice position changed, and nothing
 * otherwise. A Mac that doesn't name the unwanted ones (before 1.7.0) gets the old rule: what isn't listed goes.
 */
export function planOfflineSync(
  wanted: OfflineItem[],
  have: OfflineCopy[],
  says: Pick<OfflineList, 'waiting' | 'unwanted'> = {},
): SyncAction[] {
  const want = new Map(wanted.map((w) => [w.id, w]));
  const copies = new Map(have.map((c) => [c.id, c]));
  const waiting = new Map((says.waiting ?? []).map((w) => [w.id, w]));
  const unwanted = says.unwanted ? new Set(says.unwanted) : null;
  const rest = have.filter((c) => !want.has(c.id));
  const removes: SyncAction[] = rest
    .filter((c) => (unwanted ? unwanted.has(c.id) && !waiting.has(c.id) : !waiting.has(c.id)))
    .map((c) => ({ kind: 'remove', id: c.id }));
  const holds: SyncAction[] = [];
  for (const c of rest) {
    const w = waiting.get(c.id);
    if (w && (w.reason !== c.reason || w.practicePosition !== c.practicePosition))
      holds.push({ kind: 'hold', copy: c, reason: w.reason, practicePosition: w.practicePosition });
  }
  const downloads: SyncAction[] = [];
  const refreshes: SyncAction[] = [];
  for (const w of wanted) {
    const c = copies.get(w.id);
    if (!c || c.videoUrl !== w.videoUrl)
      downloads.push({ kind: 'download', item: w, replaces: c ?? null });
    else refreshes.push({ kind: 'refresh', item: w, copy: c });
  }
  return [...removes, ...downloads, ...refreshes, ...holds];
}

/**
 * Why the Mac has devices keep this video now, from its list: `null` when it doesn't (unwanted, or a video it doesn't
 * know). The reason a copy stored may be older than this (OFF-5.10).
 */
export function keptReason(
  list: Pick<OfflineList, 'items' | 'waiting'>,
  id: string,
): OfflineReason | null {
  return (
    list.items.find((i) => i.id === id)?.reason ??
    list.waiting?.find((w) => w.id === id)?.reason ??
    null
  );
}

/**
 * The reason the Offline page gives for a copy (OFF-5.10): the Mac's, while it has devices keep the video; none when
 * the Mac answered and doesn't (unwanted, a video it doesn't know, or one that only stays because its file is
 * missing): what the copy stored would be untrue by now, and no sync updates it. Without the Mac's answer (not asked
 * yet, offline, or a Mac before 1.7.0) the stored reason is all there is.
 */
export function shownReason(
  list: OfflineList | null,
  copy: Pick<OfflineCopy, 'id' | 'reason'>,
): OfflineReason | null {
  return list?.unwanted ? keptReason(list, copy.id) : copy.reason;
}

/**
 * Whether a copy gets Remove on the Offline page (OFF-5.4, OFF-5.6, OFF-5.10): always, unless the Mac keeps the video
 * for the practice list alone. Without the Mac's answer (not asked yet, offline, or a Mac before 1.7.0, which doesn't
 * say which videos it knows) the reason the copy stored decides.
 */
export function removeShows(
  list: OfflineList | null,
  copy: Pick<OfflineCopy, 'id' | 'reason'>,
): boolean {
  return shownReason(list, copy) !== 'practice';
}

/** Offline videos in the order the offline list shows them: practice position, then title (OFF-3). */
export function sortOfflineCopies<T extends { practicePosition: number | null; title: string }>(
  copies: T[],
): T[] {
  return [...copies].sort((a, b) => {
    const pa = a.practicePosition ?? Number.POSITIVE_INFINITY;
    const pb = b.practicePosition ?? Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  });
}

export type RangeAnswer =
  { kind: 'full' } | { kind: 'partial'; start: number; end: number } | { kind: 'unsatisfiable' };

/**
 * Reads a `Range` header for a stored file of `size` bytes (OFF-3). Supports one range: `bytes=a-b`, `bytes=a-` and
 * `bytes=-n`. A missing or malformed header, or several ranges, get the whole file (servers may ignore Range); a
 * range that starts past the end gets 416.
 */
export function parseRange(header: string | null | undefined, size: number): RangeAnswer {
  if (!header) return { kind: 'full' };
  const m = /^bytes=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header.trim());
  if (!m) return { kind: 'full' };
  const [, a = '', b = ''] = m;
  if (a === '' && b === '') return { kind: 'full' };
  if (a === '') {
    const n = Number(b);
    if (n === 0) return { kind: 'unsatisfiable' };
    if (size === 0) return { kind: 'unsatisfiable' };
    return { kind: 'partial', start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  if (start >= size) return { kind: 'unsatisfiable' };
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (end < start) return { kind: 'full' };
  return { kind: 'partial', start, end };
}
