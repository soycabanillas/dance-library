// The page-driven sync of offline copies (OFF-4, ADR 0012): asks the Mac what to keep, then downloads, refreshes and
// removes copies, one video at a time. Only one sync runs at a time.
import {
  metaUrl,
  OFFLINE_CACHE,
  OFFLINE_HEADER,
  planOfflineSync,
  type OfflineCopy,
  type OfflineItem,
  type OfflineList,
  type SyncAction,
} from '../../shared/offline.ts';
import type { VideoDetail } from '../../shared/types.ts';
import { checkConnection, isOffline, REQUEST_TIMEOUT_MS } from './connection.ts';
import {
  copyUrls,
  deleteUrls,
  deviceKeepsCopies,
  inTurn,
  listCopies,
  removeCopy,
  removeLeftovers,
} from './store.ts';

export interface SyncStatus {
  running: boolean;
  /** Videos handled in this sync, of `total` to download or refresh. */
  done: number;
  total: number;
  /** The video being downloaded now. */
  current: { id: string; title: string; received: number; size: number } | null;
  /**
   * How the last sync went wrong: it stopped because the phone is full or the Mac didn't answer (or its list couldn't
   * be read), or it reached its end without some of the videos (OFF-4.17).
   */
  error: 'quota' | 'failed' | 'some' | null;
  lastSync: string | null;
}

export class QuotaError extends Error {}

const isQuota = (e: unknown) =>
  e instanceof QuotaError ||
  (e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22));

/** Checks in a row without an answer before a request is given up: a short gap in the connection costs no download. */
const UNANSWERED_CHECKS = 4;

/**
 * Runs a request to the Mac, body included, and gives it up when the Mac is gone (OFF-4.18): each time nothing has
 * arrived for some seconds, it asks the Mac whether it's there. While it answers, a slow request goes on.
 * `request` passes the signal to `fetch` and calls `heard` when something arrives.
 */
async function whileMacAnswers<T>(
  request: (signal: AbortSignal, heard: () => void) => Promise<T>,
): Promise<T> {
  const ctl = new AbortController();
  let arrivals = 0;
  let unanswered = 0;
  let ended = false;
  let timer: ReturnType<typeof setTimeout>;
  const watch = () => {
    const before = arrivals;
    const check = async () => {
      const gone = arrivals === before && !(await checkConnection()) && arrivals === before;
      if (ended) return;
      unanswered = gone ? unanswered + 1 : 0;
      if (unanswered === UNANSWERED_CHECKS) ctl.abort();
      else watch();
    };
    timer = setTimeout(() => void check(), REQUEST_TIMEOUT_MS);
  };
  watch();
  try {
    return await request(ctl.signal, () => arrivals++);
  } finally {
    ended = true;
    clearTimeout(timer!);
  }
}

/** Fetches `url` and stores it, counting bytes as they arrive. */
const store = (cache: Cache, url: string, onBytes?: (n: number) => void): Promise<void> =>
  whileMacAnswers((signal, heard) => storeFrom(cache, url, signal, heard, onBytes));

async function storeFrom(
  cache: Cache,
  url: string,
  signal: AbortSignal,
  heard: () => void,
  onBytes?: (n: number) => void,
): Promise<void> {
  const res = await fetch(url, { cache: 'no-store', signal });
  heard();
  if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`);
  let n = 0;
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        heard();
        n += chunk.byteLength;
        onBytes?.(n);
        ctl.enqueue(chunk);
      },
    }),
  );
  const headers = new Headers(res.headers);
  // For `removeLeftovers`. The service worker's answers from storage have no date.
  headers.set('date', new Date().toUTCString());
  try {
    await cache.put(url, new Response(counted, { status: 200, headers }));
  } catch (e) {
    if (isQuota(e)) throw new QuotaError('quota');
    throw e;
  }
}

function copyOf(item: OfflineItem, detail: VideoDetail, bytes: number): OfflineCopy {
  return {
    id: item.id,
    title: detail.title,
    reason: item.reason,
    practicePosition: detail.practicePosition,
    videoUrl: item.videoUrl,
    thumbUrl: item.thumbUrl,
    previewUrl: item.previewUrl,
    bytes,
    syncedAt: new Date().toISOString(),
    card: {
      id: detail.id,
      kind: detail.kind,
      status: detail.status,
      title: detail.title,
      durationMs: detail.durationMs,
      width: detail.width,
      height: detail.height,
      thumbUrl: detail.thumbUrl,
      previewUrl: detail.previewUrl,
      practicePosition: detail.practicePosition,
      createdAt: detail.createdAt,
      recordedAt: detail.recordedAt,
      sourceSite: detail.sourceSite,
      error: detail.error,
    },
  };
}

async function putJson(cache: Cache, url: string, data: unknown): Promise<number> {
  const body = JSON.stringify(data);
  const headers = { 'content-type': 'application/json', date: new Date().toUTCString() };
  try {
    await cache.put(url, new Response(body, { headers }));
  } catch (e) {
    if (isQuota(e)) throw new QuotaError('quota');
    throw e;
  }
  return body.length;
}

async function detailOf(id: string): Promise<{ detail: VideoDetail; json: string }> {
  const json = await whileMacAnswers(async (signal) => {
    const url = `/api/videos/${encodeURIComponent(id)}`;
    const res = await fetch(url, { cache: 'no-store', signal });
    // From this device's own copy: the Mac didn't answer (OFF-4.18).
    if (!res.ok || res.headers.has(OFFLINE_HEADER)) throw new Error(`details ${id}: ${res.status}`);
    return res.text();
  });
  return { detail: JSON.parse(json) as VideoDetail, json };
}

const picturesOf = (item: OfflineItem): string[] =>
  [item.thumbUrl, item.previewUrl].filter((u): u is string => !!u);

/** Fetches the thumbnail and the preview, except those of `have` that are still stored. */
async function storePictures(cache: Cache, item: OfflineItem, have: string[]): Promise<void> {
  for (const url of picturesOf(item))
    if (!(have.includes(url) && (await cache.match(url)))) await store(cache, url);
}

/** Writes the details and then the copy's entry, with the space its files use (OFF-5.1). */
async function storeCopy(
  cache: Cache,
  item: OfflineItem,
  { detail, json }: { detail: VideoDetail; json: string },
): Promise<void> {
  let bytes = item.size;
  for (const url of picturesOf(item)) bytes += (await (await cache.match(url))?.blob())?.size ?? 0;
  bytes += await putJson(cache, `/api/videos/${item.id}`, JSON.parse(json));
  // Written last: from now on the copy counts.
  await putJson(cache, metaUrl(item.id), copyOf(item, detail, bytes));
}

/** Whether this device still has a copy of the video: Remove on the Offline page may delete it during a sync. */
const hasCopy = async (id: string) => (await listCopies()).some((c) => c.id === id);

export class OfflineSync {
  status: SyncStatus = {
    running: false,
    done: 0,
    total: 0,
    current: null,
    error: null,
    lastSync: null,
  };
  private readonly listeners = new Set<(s: SyncStatus) => void>();
  private again = false;

  subscribe(cb: (s: SyncStatus) => void): () => void {
    this.listeners.add(cb);
    cb(this.status);
    return () => this.listeners.delete(cb);
  }

  private set(p: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...p };
    for (const l of this.listeners) l(this.status);
  }

  /** Runs a sync now, or once more after the one running (a mark changed meanwhile). */
  async run(): Promise<void> {
    if (!deviceKeepsCopies()) return;
    if (this.status.running) {
      this.again = true;
      return;
    }
    this.set({ running: true, done: 0, total: 0, current: null, error: null });
    try {
      do {
        this.again = false;
        this.set({ error: await this.pass() });
        // Without the Mac there's no point in asking again: a sync starts when it's back (OFF-4.19).
      } while (this.again && deviceKeepsCopies() && !isOffline());
    } finally {
      this.set({ running: false, current: null });
    }
  }

  /** One sync from the Mac's list on; returns what went wrong. */
  private async pass(): Promise<SyncStatus['error']> {
    try {
      const all = await this.once();
      this.set({ lastSync: new Date().toISOString() });
      return all ? null : 'some';
    } catch (e) {
      if (isQuota(e)) return 'quota';
      if (!isOffline()) await checkConnection();
      return 'failed';
    }
  }

  /** Returns whether every video was downloaded or refreshed. Throws when the sync can't go on. */
  private async once(): Promise<boolean> {
    const list = await whileMacAnswers(async (signal) => {
      const res = await fetch('/api/offline', { cache: 'no-store', signal });
      if (!res.ok) throw new Error(`offline list: ${res.status}`);
      return (await res.json()) as OfflineList;
    });
    const actions = planOfflineSync(list.items, await listCopies(), list);
    const cache = await caches.open(OFFLINE_CACHE);
    await removeLeftovers();
    const counted = (a: SyncAction) => a.kind === 'download' || a.kind === 'refresh';
    this.set({ total: actions.filter(counted).length, done: 0 });
    let all = true;
    for (const a of actions) {
      if (!deviceKeepsCopies()) break;
      if (a.kind === 'remove') {
        const copy = (await listCopies()).find((c) => c.id === a.id);
        if (copy) await removeCopy(copy);
        continue;
      }
      if (a.kind === 'hold') {
        // The Mac has no file for it now: only why it's kept is written, the rest stays as it was (OFF-4.11).
        // In its turn, and read again there: Remove on the Offline page may delete the copy during this sync.
        const { reason, practicePosition } = a;
        await inTurn(async () => {
          const copy = (await listCopies()).find((c) => c.id === a.copy.id);
          if (!copy) return;
          const card = { ...copy.card, practicePosition };
          await putJson(cache, metaUrl(copy.id), { ...copy, reason, practicePosition, card });
        });
        continue;
      }
      try {
        if (a.kind === 'download') await this.download(cache, a.item, a.replaces);
        else await this.refresh(cache, a.item, a.copy);
      } catch (e) {
        // One video's problem doesn't stop the others (OFF-4.17); a full phone or a Mac that's gone does.
        if (isQuota(e) || !(await checkConnection())) throw e;
        all = false;
      }
      // `current: null` between two videos: the page reads the finished copies then (OFF-4.16).
      this.set({ done: this.status.done + 1, current: null });
    }
    return all;
  }

  private async download(
    cache: Cache,
    item: OfflineItem,
    replaces: OfflineCopy | null,
  ): Promise<void> {
    const urls = copyUrls(item).filter((u) => u !== metaUrl(item.id));
    this.set({ current: { id: item.id, title: item.title, received: 0, size: item.size } });
    try {
      // The large file last: a video whose small ones fail isn't downloaded for nothing at every sync.
      await storePictures(cache, item, []);
      await detailOf(item.id);
      await store(cache, item.videoUrl, (n) =>
        this.set({ current: { id: item.id, title: item.title, received: n, size: item.size } }),
      );
      // Again: a download of this video that failed in another tab deletes them.
      await storePictures(cache, item, urls);
      // Asked again: they may have changed during a long download.
      const details = await detailOf(item.id);
      await inTurn(async () => {
        // The copy this one replaces was removed meanwhile: it stays removed (OFF-4.7).
        if (replaces && !(await hasCopy(item.id))) return deleteUrls(urls);
        // Another tab may have deleted a file just now: then it's no copy, and the next sync tries again.
        for (const url of [item.videoUrl, ...picturesOf(item)])
          if (!(await cache.match(url))) throw new Error(`${url}: deleted`);
        await storeCopy(cache, item, details);
      });
    } catch (e) {
      // Nothing half-stored stays behind. The copy there is now, if any, keeps its files: the old one, or a new one
      // that another tab has finished.
      const now = (await listCopies()).find((c) => c.id === item.id);
      const keep = new Set(now ? copyUrls(now) : []);
      await deleteUrls(urls.filter((u) => !keep.has(u)));
      throw e;
    }
    if (replaces) {
      const now = new Set(copyUrls(item));
      await deleteUrls(copyUrls(replaces).filter((u) => !now.has(u)));
    }
  }

  /**
   * Same file: new details, and a new thumbnail or preview if they changed. The old files go last, once the copy no
   * longer names them, so a refresh that fails leaves a whole copy (OFF-4.7). The new ones it had stored stay for the
   * next try: another tab's copy may already name them.
   */
  private async refresh(cache: Cache, item: OfflineItem, copy: OfflineCopy): Promise<void> {
    const before = copyUrls(copy);
    await storePictures(cache, item, before);
    const details = await detailOf(item.id);
    await inTurn(async () => {
      // Removed meanwhile: it stays removed (OFF-4.7). Only the pictures go: the video may be another tab's.
      if (!(await hasCopy(item.id))) return deleteUrls(picturesOf(item));
      await storeCopy(cache, item, details);
      const now = new Set(copyUrls(item));
      await deleteUrls(before.filter((u) => !now.has(u)));
    });
  }
}

export const offlineSync = new OfflineSync();
