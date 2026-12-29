// The service worker (OFF-1, OFF-3, ADR 0012), built by vite.config.ts into /sw.js with the list of the app's files.
// - The app's own files come from storage, so the app opens without a connection.
// - Stored offline copies (video, thumbnail, preview) are answered from storage, with Range support for Safari;
//   other media goes to the network unchanged.
// - Quick reads from the Mac give up after 6 seconds; a stored video's details are then answered from its copy.
// Everything else goes to the network untouched.
import {
  appNotRunning,
  OFFLINE_CACHE,
  OFFLINE_HEADER,
  parseRange,
  SHELL_CACHE_PREFIX,
} from '../../shared/offline.ts';

declare const self: ServiceWorkerGlobalScope;
/** The app's files, e.g. `/index.html`, `/assets/index-abc.js` (injected at build time). */
declare const __SHELL__: string[];
/** Hash of the build, so a new version installs a new cache (injected at build time). */
declare const __VERSION__: string;

const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${__VERSION__}`;
const TIMEOUT_MS = 6000;
/** Opening the app: after this, the stored app is shown instead of waiting for the Mac. */
const NAVIGATION_TIMEOUT_MS = 4000;
/** Reads that are quick on the Mac, so a slow answer means it can't be reached (OFF-3). */
const QUICK_READS = [
  /^\/api\/health$/,
  /^\/api\/settings$/,
  /^\/api\/videos$/,
  /^\/api\/videos\/[a-z0-9]+$/,
  /^\/api\/practice$/,
  /^\/api\/categories$/,
  /^\/api\/tags$/,
  /^\/api\/offline$/,
];
const DETAILS = /^\/api\/videos\/([a-z0-9]+)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(__SHELL__);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // An update: drop the previous app's files. Offline copies are kept.
      for (const key of await caches.keys())
        if (key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') return event.respondWith(openApp(req));
  // Looked up in storage on every request, so it's never out of date; not stored → the network, unchanged.
  if (url.pathname.startsWith('/media/')) return event.respondWith(media(req, url));
  if (url.pathname.startsWith('/api/')) {
    if (QUICK_READS.some((r) => r.test(url.pathname))) event.respondWith(quickRead(req, url));
    return;
  }
  event.respondWith(appFile(req));
});

/** Asks the Mac; fails when it doesn't answer in time or its app isn't running. */
async function askMac(req: Request, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const res = await fetch(req, { signal: ctl.signal }).finally(() => clearTimeout(timer));
  if (appNotRunning(res)) throw new Error("The Mac's app isn't running");
  return res;
}

async function openApp(req: Request): Promise<Response> {
  try {
    return await askMac(req, NAVIGATION_TIMEOUT_MS);
  } catch {
    const shell = await caches.open(SHELL_CACHE);
    return (await shell.match('/index.html')) ?? Response.error();
  }
}

async function appFile(req: Request): Promise<Response> {
  const hit = await caches.match(req, { ignoreSearch: false });
  return hit ?? fetch(req);
}

function offlineAnswer(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', [OFFLINE_HEADER]: '1' },
  });
}

async function quickRead(req: Request, url: URL): Promise<Response> {
  try {
    return await askMac(req, TIMEOUT_MS);
  } catch {
    const id = DETAILS.exec(url.pathname)?.[1];
    if (id) {
      const copy = await (await caches.open(OFFLINE_CACHE)).match(`/api/videos/${id}`);
      if (copy) {
        const headers = new Headers(copy.headers);
        headers.set(OFFLINE_HEADER, '1');
        return new Response(copy.body, { status: 200, headers });
      }
    }
    return offlineAnswer({ error: 'offline', message: 'Needs a connection to the Mac' }, 503);
  }
}

async function media(req: Request, url: URL): Promise<Response> {
  const cache = await caches.open(OFFLINE_CACHE);
  const hit = await cache.match(url.pathname + url.search);
  if (!hit) return fetch(req);
  // Safari plays video only with proper Range answers (OFF-3).
  const blob = await hit.blob();
  const type = hit.headers.get('content-type') ?? blob.type ?? 'application/octet-stream';
  const range = parseRange(req.headers.get('range'), blob.size);
  if (range.kind === 'unsatisfiable')
    return new Response(null, {
      status: 416,
      headers: { 'content-range': `bytes */${blob.size}` },
    });
  if (range.kind === 'full')
    return new Response(blob, {
      status: 200,
      headers: {
        'content-type': type,
        'content-length': String(blob.size),
        'accept-ranges': 'bytes',
      },
    });
  const part = blob.slice(range.start, range.end + 1, type);
  return new Response(part, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'content-type': type,
      'content-length': String(part.size),
      'content-range': `bytes ${range.start}-${range.end}/${blob.size}`,
      'accept-ranges': 'bytes',
    },
  });
}
