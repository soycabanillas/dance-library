// Offline copies (OFF-2 … OFF-4, ADR 0012): pure logic shared by the page, the service worker and the server.
// No DOM or Node APIs here.
import type { VideoCard } from './types.ts';

/** Cache Storage name for offline copies (media under their versioned URLs, details, meta entries). */
export const OFFLINE_CACHE = 'dl-offline-v1';
/** Prefix of the cache that holds the app's own files; the rest of the name is the build's hash. */
export const SHELL_CACHE_PREFIX = 'dl-shell-';
/** Set by the service worker on answers it made up because the Mac didn't answer (OFF-3). */
export const OFFLINE_HEADER = 'x-dl-offline';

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

export interface OfflineList {
  /** How many of the practice list's first videos are kept automatically (0 = none). */
  practiceTopN: number;
  items: OfflineItem[];
  /**
   * IDs of videos a device should still keep that have no file to give right now (missing, in error, or being
   * downloaded or shrunk): a device leaves its copy of them as it is (OFF-4.11). Not sent before 1.7.0.
   */
  waiting?: string[];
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
  | { kind: 'refresh'; item: OfflineItem; copy: OfflineCopy };

/**
 * Compares what the Mac wants kept with what this device has (OFF-4). Removals come first (they free space), then
 * downloads in the Mac's order (the practice list first), then refreshes of copies whose file didn't change.
 * A copy whose file URL changed is downloaded again (the Mac re-shrank or replaced it). A copy of a `waiting` video
 * gets no action at all: the Mac has no file for it now, and this copy may be the last one (OFF-4.11).
 */
export function planOfflineSync(
  wanted: OfflineItem[],
  have: OfflineCopy[],
  waiting: string[] = [],
): SyncAction[] {
  const want = new Map(wanted.map((w) => [w.id, w]));
  const copies = new Map(have.map((c) => [c.id, c]));
  const keep = new Set(waiting);
  const removes: SyncAction[] = have
    .filter((c) => !want.has(c.id) && !keep.has(c.id))
    .map((c) => ({ kind: 'remove', id: c.id }));
  const downloads: SyncAction[] = [];
  const refreshes: SyncAction[] = [];
  for (const w of wanted) {
    const c = copies.get(w.id);
    if (!c || c.videoUrl !== w.videoUrl)
      downloads.push({ kind: 'download', item: w, replaces: c ?? null });
    else refreshes.push({ kind: 'refresh', item: w, copy: c });
  }
  return [...removes, ...downloads, ...refreshes];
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
