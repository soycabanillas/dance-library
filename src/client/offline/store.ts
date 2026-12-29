// This device's offline copies in Cache Storage (OFF-2 … OFF-5, ADR 0012). A copy counts only once its meta entry
// is stored; the meta entry is written last and deleted first.
import { metaUrl, OFFLINE_CACHE, type OfflineCopy } from '../../shared/offline.ts';
import { onTheMac } from '../device.ts';

/** Cache Storage needs a secure context: https (the phone address) or localhost. */
export const offlineSupported = (): boolean => typeof caches !== 'undefined';

const DEVICE_KEY = 'dl.offline.device';

/** "Keep offline copies on this device": on at the phone address, off on the Mac, unless changed here. */
export function deviceKeepsCopies(): boolean {
  if (!offlineSupported()) return false;
  const v = localStorage.getItem(DEVICE_KEY);
  return v === null ? !onTheMac() : v === 'on';
}

export function setDeviceKeepsCopies(on: boolean): void {
  localStorage.setItem(DEVICE_KEY, on ? 'on' : 'off');
}

export async function listCopies(): Promise<OfflineCopy[]> {
  if (!offlineSupported()) return [];
  const cache = await caches.open(OFFLINE_CACHE);
  const copies: OfflineCopy[] = [];
  for (const req of await cache.keys()) {
    if (!new URL(req.url).pathname.startsWith(metaUrl(''))) continue;
    const res = await cache.match(req);
    if (res) copies.push((await res.json()) as OfflineCopy);
  }
  return copies;
}

/** Every URL stored for a copy, the meta entry first. */
export function copyUrls(
  c: Pick<OfflineCopy, 'id' | 'videoUrl' | 'thumbUrl' | 'previewUrl'>,
): string[] {
  return [metaUrl(c.id), `/api/videos/${c.id}`, c.videoUrl, c.thumbUrl, c.previewUrl].filter(
    (u): u is string => !!u,
  );
}

export async function deleteUrls(urls: string[]): Promise<void> {
  const cache = await caches.open(OFFLINE_CACHE);
  for (const u of urls) await cache.delete(u);
}

/** Old enough that no open tab is still downloading the video the file belongs to. */
const LEFTOVER_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes the files that no copy names, left behind when the app closed during a download or a refresh (OFF-4.8).
 * Recent ones stay: another tab may be storing them for a copy it hasn't finished.
 */
export async function removeLeftovers(): Promise<void> {
  const cache = await caches.open(OFFLINE_CACHE);
  const stored = await cache.keys();
  const named = new Set((await listCopies()).flatMap(copyUrls));
  for (const req of stored) {
    const { pathname, search } = new URL(req.url);
    if (named.has(pathname + search)) continue;
    // When it was stored (before 1.14.2, when the Mac sent it). A file without a date is left alone.
    const at = Date.parse((await cache.match(req))?.headers.get('date') ?? '');
    if (Date.now() - at > LEFTOVER_MS) await cache.delete(req);
  }
}

let turn: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` once every earlier call has ended: removing a copy and writing to one that is already stored take turns,
 * so a copy removed on the Offline page during a sync isn't written back half (OFF-4.7). Within this page only.
 */
export function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const mine = turn.then(fn, fn);
  turn = mine.catch(() => undefined);
  return mine;
}

export function removeCopy(c: OfflineCopy): Promise<void> {
  return inTurn(async () => {
    // Read again: a sync may have given the copy a new thumbnail or preview since `c` was read.
    const now = (await listCopies()).find((o) => o.id === c.id);
    await deleteUrls([...copyUrls(c), ...(now ? copyUrls(now) : [])]);
  });
}

export async function removeAllCopies(): Promise<void> {
  if (!offlineSupported()) return;
  await caches.delete(OFFLINE_CACHE);
}

export interface StorageInfo {
  usage: number | null;
  quota: number | null;
  persisted: boolean | null;
}

export async function storageInfo(): Promise<StorageInfo> {
  const s = navigator.storage as StorageManager | undefined;
  const est = s?.estimate ? await s.estimate().catch(() => null) : null;
  const persisted = s?.persisted ? await s.persisted().catch(() => null) : null;
  return { usage: est?.usage ?? null, quota: est?.quota ?? null, persisted };
}

/** Asks the browser not to clear offline copies when it's short on space, unless it already agreed (OFF-5.2). */
export async function askPersistent(): Promise<void> {
  if ((await storageInfo()).persisted) return;
  const s = navigator.storage as StorageManager | undefined;
  await s?.persist?.().catch(() => undefined);
}
