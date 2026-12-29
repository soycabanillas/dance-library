// The service worker when the Mac's app is updated (OFF-1) or stopped (OFF-3), against a fake Mac and an in-memory Cache Storage.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OFFLINE_CACHE,
  OFFLINE_HEADER,
  SHELL_CACHE_PREFIX,
} from '../../../../src/shared/offline.ts';
import { PHONE_ORIGIN, stubCaches, stubFetch } from '../browser.ts';

/** Loads the worker as built for `version`, and returns a way to send it events. */
async function startWorker(version: string) {
  const listeners = new Map<string, (event: object) => void>();
  const skipWaiting = vi.fn(() => Promise.resolve());
  const claim = vi.fn(() => Promise.resolve());
  vi.stubGlobal('__VERSION__', version);
  vi.stubGlobal('__SHELL__', ['/index.html', `/assets/index-${version}.js`]);
  vi.stubGlobal('self', {
    location: { origin: PHONE_ORIGIN },
    addEventListener: (type: string, l: (event: object) => void) => listeners.set(type, l),
    skipWaiting,
    clients: { claim },
  });
  vi.resetModules();
  await import('../../../../src/client/sw/sw.ts');
  const send = async (type: string, fields: object = {}): Promise<Response | undefined> => {
    let waited: Promise<unknown> = Promise.resolve();
    let answer: Promise<Response> | undefined;
    listeners.get(type)!({
      ...fields,
      waitUntil: (p: Promise<unknown>) => void (waited = p),
      respondWith: (p: Promise<Response>) => void (answer = p),
    });
    await waited;
    return answer;
  };
  /** Opens the app, as the home-screen icon does. A script can't make a real `navigate` request. */
  const open = async () => {
    const request = { method: 'GET', mode: 'navigate', url: `${PHONE_ORIGIN}/` };
    return (await send('fetch', { request }))!.text();
  };
  return { send, open, skipWaiting, claim };
}

describe("the service worker when the Mac's app is updated or stopped", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('OFF-1.10, OFF-1.11, OFF-1.12: the app opens in its new version, the old app files go and the offline copies stay', async () => {
    const caches = stubCaches();
    /** The version the Mac runs; null while it can't be reached. */
    let running: string | null = 'old';
    stubFetch((path) =>
      running
        ? Promise.resolve(new Response(`${running} ${path}`))
        : Promise.reject(new TypeError('Failed to fetch')),
    );
    const before = await startWorker('old');
    await before.send('install');
    await before.send('activate');
    const copies = await caches.open(OFFLINE_CACHE);
    await copies.put('/media/v1/video.mp4?v=9', new Response('video'));

    // The Mac's app is updated. The next time it opens, connected, the phone shows the new version.
    running = 'new';
    expect(await before.open()).toBe('new /');

    // Then the browser installs the new worker, which takes over at once.
    const after = await startWorker('new');
    await after.send('install');
    expect(after.skipWaiting).toHaveBeenCalledOnce();
    await after.send('activate');
    expect(after.claim).toHaveBeenCalledOnce();

    expect((await caches.keys()).sort()).toEqual([OFFLINE_CACHE, `${SHELL_CACHE_PREFIX}new`]);
    expect(caches.paths(`${SHELL_CACHE_PREFIX}new`)).toEqual([
      '/assets/index-new.js',
      '/index.html',
    ]);
    expect(await (await copies.match('/media/v1/video.mp4?v=9'))?.text()).toBe('video');

    // Without a connection it's the new version too.
    running = null;
    expect(await after.open()).toBe('new /index.html');
    const script = new Request(`${PHONE_ORIGIN}/assets/index-new.js`);
    expect(await (await after.send('fetch', { request: script }))?.text()).toBe(
      'new /assets/index-new.js',
    );
  });

  it("OFF-3.16: when the phone address answers that the Mac's app isn't running, the stored app opens and reads count as offline", async () => {
    const caches = stubCaches();
    let running = true;
    stubFetch((path) =>
      Promise.resolve(running ? new Response(`app ${path}`) : new Response(null, { status: 502 })),
    );
    const worker = await startWorker('v');
    await worker.send('install');
    const copies = await caches.open(OFFLINE_CACHE);
    await copies.put('/api/videos/v1', new Response('details of v1'));

    running = false;
    expect(await worker.open()).toBe('app /index.html');
    const read = (path: string) =>
      worker.send('fetch', { request: new Request(PHONE_ORIGIN + path) });
    const list = await read('/api/videos');
    expect(list?.status).toBe(503);
    expect(list?.headers.has(OFFLINE_HEADER)).toBe(true);
    const details = await read('/api/videos/v1');
    expect(details?.headers.has(OFFLINE_HEADER)).toBe(true);
    expect(await details?.text()).toBe('details of v1');
  });
});
