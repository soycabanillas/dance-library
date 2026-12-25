// What the phone's offline code finds in a browser and Node doesn't have: Cache Storage and localStorage, in memory.
// Used by the page's tests (DOM types) and the service worker's (worker types), so it uses only what both have.
import { vi } from 'vitest';

/** The phone address (PHN-1), made up. */
export const PHONE_HOST = 'dance-mac.tailnet-example.ts.net';
export const PHONE_ORIGIN = `https://${PHONE_HOST}`;

/** What a cache stores an answer under: its path and query. */
function keyOf(req: RequestInfo | URL): string {
  const url = new URL(req instanceof URL || typeof req === 'string' ? req : req.url, PHONE_ORIGIN);
  return url.pathname + url.search;
}

/** One cache. As in a browser, an answer that breaks off midway isn't stored, and `put` fails. */
class MemoryCache implements Pick<Cache, 'addAll' | 'put' | 'match' | 'keys' | 'delete'> {
  readonly entries = new Map<string, { body: Uint8Array<ArrayBuffer>; headers: Headers }>();
  private readonly storage: MemoryCaches;
  constructor(storage: MemoryCaches) {
    this.storage = storage;
  }
  async addAll(requests: Iterable<RequestInfo>): Promise<void> {
    const all = await Promise.all([...requests].map(async (r) => [r, await fetch(r)] as const));
    if (all.some(([, res]) => !res.ok)) throw new TypeError('addAll: an answer is an error');
    for (const [r, res] of all) await this.put(r, res);
  }
  async put(req: RequestInfo | URL, res: Response): Promise<void> {
    const key = keyOf(req);
    if (this.storage.full(key)) throw new DOMException('Quota exceeded', 'QuotaExceededError');
    this.entries.set(key, { body: new Uint8Array(await res.arrayBuffer()), headers: res.headers });
  }
  match(req: RequestInfo | URL): Promise<Response | undefined> {
    const hit = this.entries.get(keyOf(req));
    return Promise.resolve(hit && new Response(hit.body, { headers: hit.headers }));
  }
  keys(): Promise<Request[]> {
    return Promise.resolve([...this.entries.keys()].map((k) => new Request(PHONE_ORIGIN + k)));
  }
  delete(req: RequestInfo | URL): Promise<boolean> {
    return Promise.resolve(this.entries.delete(keyOf(req)));
  }
}

/** The browser's `caches`. */
export class MemoryCaches implements Pick<CacheStorage, 'open' | 'keys' | 'delete' | 'match'> {
  private readonly caches = new Map<string, MemoryCache>();
  /** Which paths no longer fit: a full phone. */
  full: (path: string) => boolean = () => false;
  open(name: string): Promise<Cache> {
    const cache = this.caches.get(name) ?? new MemoryCache(this);
    this.caches.set(name, cache);
    return Promise.resolve(cache as unknown as Cache);
  }
  keys(): Promise<string[]> {
    return Promise.resolve([...this.caches.keys()]);
  }
  delete(name: string): Promise<boolean> {
    return Promise.resolve(this.caches.delete(name));
  }
  async match(req: RequestInfo | URL): Promise<Response | undefined> {
    for (const cache of this.caches.values()) {
      const hit = await cache.match(req);
      if (hit) return hit;
    }
    return undefined;
  }
  /** Every path stored in the cache `name`, sorted. */
  paths(name: string): string[] {
    return [...(this.caches.get(name)?.entries.keys() ?? [])].sort();
  }
}

/** Puts an empty Cache Storage in place until `vi.unstubAllGlobals()`. */
export function stubCaches(): MemoryCaches {
  const caches = new MemoryCaches();
  vi.stubGlobal('caches', caches);
  return caches;
}

/** Puts a localStorage with `saved` in place until `vi.unstubAllGlobals()`. */
export function stubLocalStorage(saved: Record<string, string> = {}): void {
  const items = new Map(Object.entries(saved));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  });
}

/** Puts `answer` in place of the network until `vi.unstubAllGlobals()`. */
export function stubFetch(answer: (path: string, init?: RequestInit) => Promise<Response>): void {
  vi.stubGlobal('fetch', (req: RequestInfo | URL, init?: RequestInit) => answer(keyOf(req), init));
}
