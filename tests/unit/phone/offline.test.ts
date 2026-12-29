// This device's side of offline (OFF-2 … OFF-4): whether it keeps copies, whether the Mac answers, and the sync,
// against a fake Mac and an in-memory Cache Storage. What the pages show is in tests/e2e/offline.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OFFLINE_CACHE,
  type OfflineItem,
  type OfflineList,
  type OfflineWaiting,
} from '../../../src/shared/offline.ts';
import type { SyncStatus } from '../../../src/client/offline/sync.ts';
import {
  PHONE_HOST,
  stubCaches,
  stubFetch,
  stubLocalStorage,
  type MemoryCaches,
} from './browser.ts';

/** The page's window: its address, and the browser's `online` event (connection.ts listens when it loads). */
const win = Object.assign(new EventTarget(), { location: { hostname: PHONE_HOST } });
vi.stubGlobal('window', win);
const connection = await import('../../../src/client/offline/connection.ts');
const { OfflineSync } = await import('../../../src/client/offline/sync.ts');
const { deviceKeepsCopies, listCopies, removeAllCopies, removeCopy, setDeviceKeepsCopies } =
  await import('../../../src/client/offline/store.ts');
const { removeFromDevice } = await import('../../../src/client/offline/remove.ts');

beforeEach(() => {
  win.location.hostname = PHONE_HOST;
  vi.stubGlobal('window', win);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('offline: whether this device keeps copies', () => {
  it('OFF-2.11: on by default at the phone address, off on the Mac, until changed on this device', () => {
    stubCaches();
    stubLocalStorage();
    const at = (hostname: string) => {
      win.location.hostname = hostname;
      return deviceKeepsCopies();
    };
    expect([PHONE_HOST, '100.64.0.1'].map(at)).toEqual([true, true]);
    expect(['localhost', '127.0.0.1', '[::1]'].map(at)).toEqual([false, false, false]);
    setDeviceKeepsCopies(false);
    expect(at(PHONE_HOST)).toBe(false);
    setDeviceKeepsCopies(true);
    expect(at('localhost')).toBe(true);
  });
});

describe('offline: whether the Mac answers', () => {
  /** What `GET /api/health` gets: an answer, an error at once, or nothing until the page gives up. */
  let mac: 'answers' | 'fails' | 'hangs';
  let asked: string[];
  beforeEach(() => {
    vi.useFakeTimers();
    mac = 'answers';
    asked = [];
    stubFetch((path, init) => {
      asked.push(path);
      if (mac === 'answers') return Promise.resolve(Response.json({ ok: true }));
      if (mac === 'fails') return Promise.reject(new TypeError('Failed to fetch'));
      return new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        ),
      );
    });
    connection.reportAnswer(new Response());
  });
  afterEach(() => {
    connection.reportAnswer(new Response());
    vi.useRealTimers();
  });

  it('OFF-3.1: a request unanswered after 6 seconds makes the app ask the Mac, and go offline when that gets no answer either', async () => {
    // Answered in time: nothing to ask.
    await connection.watchRequest(Promise.resolve('quick'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(asked).toEqual([]);

    // Not answered: the app asks, and gives that question 6 seconds too.
    mac = 'hangs';
    void connection.watchRequest(new Promise(() => undefined));
    await vi.advanceTimersByTimeAsync(5_999);
    expect(asked).toEqual([]);
    expect(connection.isOffline()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['/api/health']);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(connection.isOffline()).toBe(true);
  });

  it("OFF-3.16: a page with no service worker goes offline when the phone address answers that the Mac's app isn't running", async () => {
    const { api } = await import('../../../src/client/api.ts');
    stubFetch(() => Promise.resolve(new Response(null, { status: 502 })));
    await expect(api.practice()).rejects.toThrow('Needs a connection to the Mac');
    expect(connection.isOffline()).toBe(true);
  });

  it('OFF-3.3: offline, the app asks the Mac again every 15 seconds, and at once when the network comes back', async () => {
    mac = 'fails';
    connection.reportNoAnswer();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['/api/health']);
    expect(connection.isOffline()).toBe(true);

    // The next check gets an answer, with no word from the browser about the network.
    mac = 'answers';
    await vi.advanceTimersByTimeAsync(15_000);
    expect(asked).toHaveLength(2);
    expect(connection.isOffline()).toBe(false);
    // Connected: no more checks.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(2);

    // Offline again, and the network comes back: asked without waiting for the 15 seconds.
    connection.reportNoAnswer();
    win.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(3);
    expect(connection.isOffline()).toBe(false);
  });
});

const item = (id: string, extra: Partial<OfflineItem> = {}): OfflineItem => ({
  id,
  title: id,
  reason: 'marked',
  practicePosition: null,
  size: 1000,
  videoUrl: `/media/${id}/video.mp4?v=1000`,
  thumbUrl: `/media/${id}/thumb.jpg?v=1`,
  previewUrl: `/media/${id}/preview.mp4?v=1`,
  ...extra,
});

/** The Mac as the sync sees it: the offline list, each video's details and its files. */
class FakeMac {
  items: OfflineItem[] = [];
  /** The videos the Mac names as waiting for a file, and as unwanted; `null` is a Mac of 1.6, which names neither. */
  waiting: OfflineWaiting[] | null = [];
  unwanted: string[] | null = [];
  /** Videos the Mac knows that aren't in the list: asked to unmark one, it answers. Any other gets 404. */
  known: string[] = [];
  /** Every request, in order. */
  asked: string[] = [];
  /** Files whose download goes wrong: the Mac answers with an error, or it breaks off after the first bytes. */
  readonly broken = new Map<string, 'error' | 'cut off'>();
  answer(path: string): Response {
    this.asked.push(path);
    if (path === '/api/health') return Response.json({ ok: true });
    if (path === '/api/offline')
      return Response.json({
        practiceTopN: 0,
        items: this.items,
        ...(this.waiting ? { waiting: this.waiting } : {}),
        ...(this.unwanted ? { unwanted: this.unwanted } : {}),
      } satisfies OfflineList);
    const unmark = /^\/api\/videos\/([a-z0-9]+)\/offline$/i.exec(path)?.[1];
    if (unmark)
      return this.items.some((i) => i.id === unmark) || this.known.includes(unmark)
        ? Response.json({ id: unmark, keepOffline: false })
        : Response.json({ error: 'not_found', message: 'Video not found' }, { status: 404 });
    const details = this.items.find((i) => path === `/api/videos/${i.id}`);
    if (details)
      return Response.json({
        id: details.id,
        title: details.title,
        practicePosition: details.practicePosition,
      });
    if (!this.items.some((i) => [i.videoUrl, i.thumbUrl, i.previewUrl].includes(path)))
      return new Response('not found', { status: 404 });
    const broken = this.broken.get(path);
    if (!broken) return new Response(new Uint8Array(100));
    if (broken === 'error') return Response.json({ error: 'internal' }, { status: 500 });
    let sent = false;
    return new Response(
      new ReadableStream({
        pull(c) {
          if (sent) return c.error(new TypeError('The network connection was lost.'));
          sent = true;
          c.enqueue(new Uint8Array(10));
        },
      }),
    );
  }
}

describe('offline: the sync of this device', () => {
  let mac: FakeMac;
  let caches: MemoryCaches;
  let sync: InstanceType<typeof OfflineSync>;
  const stored = () => caches.paths(OFFLINE_CACHE);
  const copies = async () => (await listCopies()).map((c) => c.id);
  /** Everything stored for a video whose files are the ones of `item(id)`. */
  const allOf = (id: string) => [
    `/api/videos/${id}`,
    `/media/${id}/preview.mp4?v=1`,
    `/media/${id}/thumb.jpg?v=1`,
    `/media/${id}/video.mp4?v=1000`,
    `/offline-copies/${id}`,
  ];
  beforeEach(() => {
    mac = new FakeMac();
    caches = stubCaches();
    stubFetch((path) => Promise.resolve(mac.answer(path)));
    stubLocalStorage();
    sync = new OfflineSync();
  });

  it('OFF-2.12: while "Keep offline copies on this device" is off, a sync stores nothing', async () => {
    mac.items = [item('a')];
    setDeviceKeepsCopies(false);
    await sync.run();
    expect(stored()).toEqual([]);
    // Turned on, the same sync stores the video.
    setDeviceKeepsCopies(true);
    await sync.run();
    expect(stored()).toEqual(allOf('a'));

    // Turned off while b downloads, as the switch on the Offline page does it: c isn't even asked for.
    mac.items = [item('b'), item('c')];
    stubFetch(async (path) => {
      if (path === '/api/videos/b') {
        setDeviceKeepsCopies(false);
        await removeAllCopies();
      }
      return mac.answer(path);
    });
    await sync.run();
    expect(mac.asked).toContain('/api/videos/b');
    expect(mac.asked.filter((p) => p.includes('/c'))).toEqual([]);
    expect(stored()).toEqual([]);
  });

  it('OFF-4.3: the missing videos are downloaded one at a time', async () => {
    mac.items = [item('a'), item('b')];
    const seen: SyncStatus[] = [];
    sync.subscribe((s) => seen.push(s));
    await sync.run();
    expect(mac.asked).toEqual([
      '/api/offline',
      '/media/a/thumb.jpg?v=1',
      '/media/a/preview.mp4?v=1',
      '/api/videos/a',
      '/media/a/video.mp4?v=1000',
      '/api/videos/a',
      '/media/b/thumb.jpg?v=1',
      '/media/b/preview.mp4?v=1',
      '/api/videos/b',
      '/media/b/video.mp4?v=1000',
      '/api/videos/b',
    ]);
    // b starts once a is done.
    expect(seen.find((s) => s.current?.id === 'b')).toMatchObject({ done: 1, total: 2 });
  });

  it('OFF-4.4: a video whose file changed is downloaded again, and the old file goes', async () => {
    mac.items = [item('a')];
    await sync.run();
    mac.items = [item('a', { videoUrl: '/media/a/video.mp4?v=600' })];
    mac.asked = [];
    await sync.run();
    expect(mac.asked).toContain('/media/a/video.mp4?v=600');
    expect(stored().filter((p) => p.includes('/video.mp4'))).toEqual(['/media/a/video.mp4?v=600']);
    expect((await listCopies()).map((c) => c.videoUrl)).toEqual(['/media/a/video.mp4?v=600']);
  });

  it('OFF-4.5: a changed thumbnail or preview is downloaded again and replaces the old one, without the video', async () => {
    mac.items = [item('a'), item('b')];
    await sync.run();
    const thumbUrl = '/media/a/thumb.jpg?v=2';
    const previewUrl = '/media/b/preview.mp4?v=2';
    mac.items = [item('a', { thumbUrl }), item('b', { previewUrl })];
    mac.asked = [];
    await sync.run();
    expect(mac.asked.filter((p) => p.startsWith('/media/'))).toEqual([thumbUrl, previewUrl]);
    expect(stored().filter((p) => p.startsWith('/media/'))).toEqual([
      '/media/a/preview.mp4?v=1',
      thumbUrl,
      '/media/a/video.mp4?v=1000',
      previewUrl,
      '/media/b/thumb.jpg?v=1',
      '/media/b/video.mp4?v=1000',
    ]);
    expect((await listCopies()).map((c) => [c.thumbUrl, c.previewUrl])).toEqual([
      [thumbUrl, '/media/a/preview.mp4?v=1'],
      ['/media/b/thumb.jpg?v=1', previewUrl],
    ]);
  });

  const waits = (id: string, extra: Partial<OfflineWaiting> = {}): OfflineWaiting => ({
    id,
    reason: 'marked',
    practicePosition: null,
    ...extra,
  });

  it('OFF-4.6, OFF-4.11: a copy whose video has no file on the Mac right now stays as it is, with its old details', async () => {
    mac.items = [item('a'), item('lost')];
    await sync.run();
    const before = await listCopies();
    // The Mac lost the file: the video leaves the list, and is named as waiting.
    mac.items = [item('a')];
    mac.waiting = [waits('lost')];
    mac.asked = [];
    await sync.run();
    expect(sync.status).toMatchObject({ running: false, error: null, done: 1, total: 1 });
    expect(mac.asked).toEqual(['/api/offline', '/api/videos/a']);
    expect(stored()).toEqual([...allOf('a'), ...allOf('lost')].sort());
    expect((await listCopies()).find((c) => c.id === 'lost')).toEqual(
      before.find((c) => c.id === 'lost'),
    );
  });

  it('OFF-4.11: only the reason and the practice position of such a copy follow the Mac', async () => {
    mac.items = [item('lost')];
    await sync.run();
    const [before] = await listCopies();
    mac.items = [];
    mac.waiting = [waits('lost', { reason: 'both', practicePosition: 2 })];
    mac.asked = [];
    await sync.run();
    expect(sync.status).toMatchObject({ running: false, error: null });
    expect(mac.asked).toEqual(['/api/offline']);
    expect(stored()).toEqual(allOf('lost'));
    const [now] = await listCopies();
    expect(now).toEqual({
      ...before!,
      reason: 'both',
      practicePosition: 2,
      card: { ...before!.card, practicePosition: 2 },
    });
  });

  it('OFF-4.7, OFF-4.11, OFF-5.10: a waiting copy removed on this device while the sync downloads another video is not written back', async () => {
    mac.items = [item('lost')];
    await sync.run();
    const [lost] = await listCopies();
    mac.items = [item('new')];
    mac.waiting = [waits('lost', { reason: 'both', practicePosition: 1 })];
    stubFetch(async (path) => {
      // Remove on the Offline page, while the new video's file arrives.
      if (path === '/media/new/video.mp4?v=1000') await removeCopy(lost!);
      return mac.answer(path);
    });
    await sync.run();
    expect(sync.status).toMatchObject({ running: false, error: null });
    expect(stored()).toEqual(allOf('new'));
    expect(await copies()).toEqual(['new']);
  });

  it('OFF-4.7, OFF-4.11: a waiting copy removed at the very moment the sync writes its reason is not written back either', async () => {
    mac.items = [item('lost')];
    await sync.run();
    const [lost] = await listCopies();
    mac.items = [];
    mac.waiting = [waits('lost', { reason: 'both', practicePosition: 1 })];
    const removals: Promise<void>[] = [];
    caches.full = (path) => {
      // Remove on the Offline page, as the sync starts to store the copy's entry.
      if (path === '/offline-copies/lost' && !removals.length) removals.push(removeCopy(lost!));
      return false;
    };
    await sync.run();
    expect(removals).toHaveLength(1);
    await Promise.all(removals);
    expect(stored()).toEqual([]);
  });

  it('OFF-4.12: once the Mac has a file again, the copy is downloaded again if it changed', async () => {
    mac.items = [item('lost')];
    await sync.run();
    mac.items = [];
    mac.waiting = [waits('lost')];
    await sync.run();
    mac.items = [item('lost', { videoUrl: '/media/lost/video.mp4?v=600' })];
    mac.waiting = [];
    mac.asked = [];
    await sync.run();
    expect(mac.asked).toContain('/media/lost/video.mp4?v=600');
    expect(stored().filter((p) => p.includes('/video.mp4'))).toEqual([
      '/media/lost/video.mp4?v=600',
    ]);
  });

  it('OFF-4.6, OFF-4.13: a copy goes when the Mac names its video as unwanted; with a Mac of 1.6, when it is not in the list', async () => {
    mac.items = [item('a'), item('b'), item('c')];
    await sync.run();
    mac.items = [item('a')];
    mac.waiting = [waits('b')];
    mac.unwanted = ['c'];
    await sync.run();
    expect(await copies()).toEqual(['a', 'b']);
    mac.waiting = null;
    mac.unwanted = null;
    await sync.run();
    expect(await copies()).toEqual(['a']);
    expect(stored()).toEqual(allOf('a'));
  });

  it('OFF-4.14: a Mac whose library does not know the videos, as before a restore, takes no copy away', async () => {
    mac.items = [item('a'), item('b')];
    await sync.run();
    // A new, empty library: nothing to keep, nothing waiting, nothing it could call unwanted.
    mac.items = [];
    mac.asked = [];
    await sync.run();
    expect(sync.status).toMatchObject({ running: false, error: null });
    expect(mac.asked).toEqual(['/api/offline']);
    expect(stored()).toEqual([...allOf('a'), ...allOf('b')].sort());
  });

  it('OFF-5.5, OFF-5.7, OFF-5.10: Remove unmarks on the Mac, then deletes the copy only if the Mac no longer keeps the video', async () => {
    mac.items = ['gone', 'top', 'lost', 'unknown', 'old'].map((id) => item(id));
    await sync.run();
    const copy = async (id: string) => (await listCopies()).find((c) => c.id === id)!;
    // What the Mac says after the unmarking, whatever reason this device stored ("marked" for all of them).
    mac.items = [item('top', { reason: 'practice', practicePosition: 1 })];
    mac.waiting = [waits('lost', { reason: 'practice', practicePosition: 2 })];
    mac.unwanted = ['gone'];
    mac.known = ['gone', 'lost'];
    mac.asked = [];
    expect(await removeFromDevice(await copy('gone'))).toBe(true);
    expect(mac.asked).toEqual(['/api/videos/gone/offline', '/api/offline']);
    // Now in the top N, and one of them without a file on the Mac: the copies stay.
    expect(await removeFromDevice(await copy('top'))).toBe(false);
    expect(await removeFromDevice(await copy('lost'))).toBe(false);
    // The Mac doesn't know the video at all: the copy goes.
    expect(await removeFromDevice(await copy('unknown'))).toBe(true);
    expect((await copies()).sort()).toEqual(['lost', 'old', 'top']);

    // A Mac of 1.6 doesn't say: the stored reason decides, as before.
    mac.items = [];
    mac.waiting = null;
    mac.unwanted = null;
    mac.known = ['old', 'top'];
    expect(await removeFromDevice(await copy('old'))).toBe(true);
    expect(await removeFromDevice({ ...(await copy('top')), reason: 'both' })).toBe(false);
    expect((await copies()).sort()).toEqual(['lost', 'top']);
  });

  it('OFF-5.5: Remove without an answer from the Mac deletes nothing', async () => {
    mac.items = [item('a')];
    await sync.run();
    const [copy] = await listCopies();
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(removeFromDevice(copy!)).rejects.toThrow('Needs a connection to the Mac');
    stubFetch((path) =>
      Promise.resolve(
        path === '/api/offline'
          ? Response.json({ error: 'internal' }, { status: 500 })
          : mac.answer(path),
      ),
    );
    await expect(removeFromDevice(copy!)).rejects.toThrow();
    expect(stored()).toEqual(allOf('a'));
  });

  it('OFF-4.7: a video counts as a copy only once its file, thumbnail, preview and details are stored', async () => {
    mac.items = [item('a')];
    /** The copies there are at each request of the sync. */
    const counted: Promise<string[]>[] = [];
    stubFetch(async (path) => {
      counted.push(copies());
      await counted.at(-1);
      return mac.answer(path);
    });
    await sync.run();
    expect(await Promise.all(counted)).toEqual([[], [], [], [], [], []]);
    expect(mac.asked.at(-1)).toBe('/api/videos/a');
    expect(await copies()).toEqual(['a']);
    expect(stored()).toEqual(allOf('a'));

    // Everything of b arrives, but its details can't be stored: it doesn't count.
    mac.items = [item('a'), item('b')];
    caches.full = (path) => path === '/api/videos/b';
    await sync.run();
    expect(mac.asked).toContain('/api/videos/b');
    expect(await copies()).toEqual(['a']);
  });

  it('OFF-4.7: a copy removed on this device while the sync refreshes it does not come back, and leaves nothing', async () => {
    const newThumb = item('a', { thumbUrl: '/media/a/thumb.jpg?v=2' });
    /** Refreshes a's copy, and removes it when the sync gets to `when`. */
    const removeAt = async (when: 'its details are asked for' | 'its entry is written') => {
      caches = stubCaches();
      stubFetch((path) => Promise.resolve(mac.answer(path)));
      mac.items = [item('a')];
      await sync.run();
      const [copy] = await listCopies();
      const removals: Promise<void>[] = [];
      mac.items = [newThumb];
      stubFetch(async (path) => {
        if (path === '/api/videos/a' && when === 'its details are asked for')
          await removeCopy(copy!);
        return mac.answer(path);
      });
      caches.full = (path) => {
        if (path === '/offline-copies/a' && when === 'its entry is written' && !removals.length)
          removals.push(removeCopy(copy!));
        return false;
      };
      await sync.run();
      await Promise.all(removals);
      expect(mac.asked, when).toContain(newThumb.thumbUrl);
      expect(sync.status, when).toMatchObject({ running: false, error: null });
      expect(stored(), when).toEqual([]);
    };
    await removeAt('its details are asked for');
    await removeAt('its entry is written');
  });

  it('OFF-4.4, OFF-4.7: a copy removed on this device while its new file downloads does not come back, and leaves nothing', async () => {
    mac.items = [item('a')];
    await sync.run();
    const [copy] = await listCopies();
    const videoUrl = '/media/a/video.mp4?v=600';
    mac.items = [item('a', { videoUrl })];
    stubFetch(async (path) => {
      if (path === videoUrl) await removeCopy(copy!);
      return mac.answer(path);
    });
    await sync.run();
    expect(mac.asked).toContain(videoUrl);
    expect(sync.status).toMatchObject({ running: false, error: null });
    expect(stored()).toEqual([]);
  });

  it('OFF-5.1: the space a copy uses is what it stores now, also after its thumbnail and preview changed', async () => {
    // The fake Mac's files have 100 bytes.
    mac.items = [item('a', { size: 100 })];
    await sync.run();
    const details = (await (await caches.match('/api/videos/a'))!.text()).length;
    const bytes = async () => (await listCopies())[0]!.bytes;
    expect(await bytes()).toBe(300 + details);
    for (const v of [2, 3]) {
      const urls = {
        thumbUrl: `/media/a/thumb.jpg?v=${v}`,
        previewUrl: `/media/a/preview.mp4?v=${v}`,
      };
      mac.items = [item('a', { size: 100, ...urls })];
      await sync.run();
      expect(await bytes()).toBe(300 + details);
    }
    // The video has no preview any more.
    mac.items = [item('a', { size: 100, thumbUrl: '/media/a/thumb.jpg?v=3', previewUrl: null })];
    await sync.run();
    expect(await bytes()).toBe(200 + details);
  });

  it('OFF-4.8: a download that fails or is cut off leaves nothing stored, and is tried again at the next sync', async () => {
    for (const file of ['/media/a/preview.mp4?v=1', '/media/a/video.mp4?v=1000'])
      for (const how of ['error', 'cut off'] as const) {
        const which = `${file}: ${how}`;
        caches = stubCaches();
        mac.items = [item('a')];
        mac.asked = [];
        mac.broken.set(file, how);
        await sync.run();
        // What came before it was already stored when the file went wrong.
        expect(mac.asked, which).toContain(file);
        expect(stored(), which).toEqual([]);
        expect(sync.status, which).toMatchObject({ running: false, error: 'some' });

        mac.broken.clear();
        await sync.run();
        expect(sync.status.error, which).toBeNull();
        expect(stored(), which).toEqual(allOf('a'));
      }
  });

  it('OFF-4.8: files left by a download that closing the app cut off go at a sync a day later, and no copy loses any', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      mac.items = [item('kept'), item('cut')];
      let reached!: () => void;
      const cutOff = new Promise<void>((r) => (reached = r));
      const { videoUrl } = item('cut');
      // No answer says when it was sent: the service worker leaves it out for a file that is already stored.
      const online = (path: string) => Promise.resolve(mac.answer(path));
      // The app closes while the file arrives: nothing after it runs.
      stubFetch((path) => {
        if (path !== videoUrl) return online(path);
        reached();
        return new Promise(() => undefined);
      });
      void sync.run();
      await cutOff;
      const left = ['/media/cut/preview.mp4?v=1', '/media/cut/thumb.jpg?v=1'];
      expect(stored()).toEqual([...allOf('kept'), ...left].sort());

      // Opened again, the video is no longer wanted. The files are recent: another tab may be downloading it.
      stubFetch(online);
      mac.items = [item('kept')];
      mac.unwanted = ['cut'];
      await new OfflineSync().run();
      expect(stored()).toEqual([...allOf('kept'), ...left].sort());

      vi.setSystemTime(Date.now() + 25 * 3600_000);
      await new OfflineSync().run();
      expect(stored()).toEqual(allOf('kept'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('OFF-4.7, OFF-4.8: a download that fails in one tab takes nothing from the copy another tab made or is making', async () => {
    const { videoUrl, thumbUrl } = item('a');
    mac.items = [item('a')];
    const other = new OfflineSync();
    /** This tab's download fails at the file, once `meanwhile` has run in the other tab. */
    const failAfter = (meanwhile: () => Promise<unknown>) => {
      let first = true;
      stubFetch(async (path) => {
        if (path !== videoUrl || !first) return mac.answer(path);
        first = false;
        await meanwhile();
        return new Response('no', { status: 500 });
      });
    };
    // The other tab has finished the copy.
    failAfter(() => other.run());
    await sync.run();
    expect(sync.status.error).toBe('some');
    expect(stored()).toEqual(allOf('a'));

    // The other tab is still downloading the file when this one fails and deletes the picture and the preview.
    caches = stubCaches();
    let failed!: () => void;
    const thisOneFailed = new Promise<void>((r) => (failed = r));
    let asked = 0;
    stubFetch(async (path) => {
      if (path !== videoUrl) return mac.answer(path);
      if (++asked === 1) return new Response('no', { status: 500 });
      await thisOneFailed;
      return mac.answer(path);
    });
    const both = [sync.run().then(failed), other.run()];
    await Promise.all(both);
    expect(asked).toBe(2);
    expect(stored()).toContain(thumbUrl);
    expect(stored()).toEqual(allOf('a'));

    // The other tab has just stored the file, and asks for the details again, when this one fails and deletes it.
    caches = stubCaches();
    let fail!: () => void;
    const otherHasTheFile = new Promise<void>((r) => (fail = r));
    let files = 0;
    stubFetch(async (path) => {
      if (path === videoUrl && ++files === 1) {
        await otherHasTheFile;
        return new Response('no', { status: 500 });
      }
      if (path === '/api/videos/a' && stored().includes(videoUrl)) {
        fail();
        await thisOne;
      }
      return mac.answer(path);
    });
    const thisOne = sync.run();
    await vi.waitFor(() => expect(files).toBe(1));
    await other.run();
    // Not a copy without its video: it's tried again.
    expect(await copies()).toEqual([]);
    expect(other.status.error).toBe('some');
    await other.run();
    expect(stored()).toEqual(allOf('a'));
  });

  it('OFF-4.7: a refresh whose copy was removed takes no video from another tab that is downloading it again', async () => {
    const { videoUrl } = item('a');
    mac.items = [item('a')];
    await sync.run();
    const [copy] = await listCopies();
    const other = new OfflineSync();
    let answerThis!: () => void;
    let answerOther!: () => void;
    const thisWaits = new Promise<void>((r) => (answerThis = r));
    const otherWaits = new Promise<void>((r) => (answerOther = r));
    /** Requests for the details: this tab's refresh, then the other tab's two, the second once it has the video. */
    let asked = 0;
    stubFetch(async (path) => {
      if (path === '/api/videos/a') {
        const n = ++asked;
        if (n === 1) await thisWaits;
        if (n === 3) await otherWaits;
      }
      return mac.answer(path);
    });
    const refresh = sync.run();
    await vi.waitFor(() => expect(asked).toBe(1));
    await removeCopy(copy!);
    const download = other.run();
    await vi.waitFor(() => expect(asked).toBe(3));
    answerThis();
    await refresh;
    expect(stored()).toContain(videoUrl);
    answerOther();
    await download;
    // The refresh took the pictures: it isn't a copy without them, and the next sync makes it whole.
    expect(await copies()).toEqual([]);
    expect(other.status.error).toBe('some');
    await other.run();
    expect(stored()).toEqual(allOf('a'));
  });

  it('OFF-4.4, OFF-4.8: a copy removed while the picture of its new file is fetched leaves nothing when that download fails', async () => {
    mac.items = [item('a')];
    await sync.run();
    const [copy] = await listCopies();
    const next = { videoUrl: '/media/a/video.mp4?v=600', thumbUrl: '/media/a/thumb.jpg?v=2' };
    mac.items = [item('a', next)];
    mac.broken.set(next.videoUrl, 'error');
    stubFetch(async (path) => {
      if (path === next.thumbUrl) await removeCopy(copy!);
      return mac.answer(path);
    });
    await sync.run();
    expect(sync.status.error).toBe('some');
    expect(stored()).toEqual([]);
  });

  it('OFF-4.9: when the phone is full the sync stops, and keeps the copies it had finished', async () => {
    mac.items = [item('a'), item('b'), item('c')];
    caches.full = (path) => path === '/media/b/thumb.jpg?v=1';
    await sync.run();
    expect(sync.status).toMatchObject({ running: false, error: 'quota' });
    expect(mac.asked.filter((p) => p.includes('/c/'))).toEqual([]);
    expect(stored()).toEqual(allOf('a'));
  });

  it('OFF-4.10: a sync asked for while one runs waits for it to end', async () => {
    mac.items = [item('a')];
    await Promise.all([sync.run(), sync.run()]);
    expect(mac.asked).toEqual([
      '/api/offline',
      '/media/a/thumb.jpg?v=1',
      '/media/a/preview.mp4?v=1',
      '/api/videos/a',
      '/media/a/video.mp4?v=1000',
      '/api/videos/a',
      // The second: the copy is there, so only its details are asked for.
      '/api/offline',
      '/api/videos/a',
    ]);
  });

  it('OFF-4.16: a finished copy can be shown before the next video starts', async () => {
    mac.items = [item('a'), item('b')];
    /** The copies stored each time the status says that nothing is being downloaded: the page reads them then. */
    const shown: Promise<string[]>[] = [];
    let bStarted = false;
    sync.subscribe((s) => {
      bStarted ||= s.current?.id === 'b';
      if (s.running && !s.current && !bStarted) shown.push(copies());
    });
    await sync.run();
    expect((await Promise.all(shown)).at(-1)).toEqual(['a']);
  });

  it('OFF-4.8, OFF-4.17: a video that fails to download or refresh does not stop the ones after it, and is tried again', async () => {
    mac.items = [item('old'), item('kept')];
    await sync.run();
    mac.items = [
      item('a'),
      item('b'),
      item('c'),
      item('old', { thumbUrl: '/media/old/thumb.jpg?v=2' }),
      item('kept', { title: 'New title' }),
    ];
    mac.broken.set('/media/a/video.mp4?v=1000', 'error');
    mac.broken.set('/media/b/preview.mp4?v=1', 'cut off');
    mac.broken.set('/media/old/thumb.jpg?v=2', 'error');
    await sync.run();
    expect((await copies()).sort()).toEqual(['c', 'kept', 'old']);
    expect((await listCopies()).find((c) => c.id === 'kept')?.title).toBe('New title');
    expect(sync.status).toMatchObject({ running: false, error: 'some', done: 5, total: 5 });

    mac.broken.clear();
    await sync.run();
    expect((await copies()).sort()).toEqual(['a', 'b', 'c', 'kept', 'old']);
    expect(sync.status.error).toBeNull();
  });

  it('OFF-4.18: when the Mac stops answering the sync stops there, also when the details come from the copy', async () => {
    mac.items = [item('a'), item('b')];
    await sync.run();
    const { lastSync } = sync.status;
    const before = await listCopies();
    // From a's details on, the service worker answers in the Mac's place: from the copy, or that there's no Mac.
    let gone = false;
    stubFetch(async (path) => {
      gone ||= path === '/api/videos/a';
      const res = mac.answer(path);
      if (!gone) return res;
      const headers = { 'x-dl-offline': '1' };
      return path.startsWith('/api/videos/')
        ? new Response(await res.text(), { headers })
        : Response.json({ error: 'offline' }, { status: 503, headers });
    });
    mac.asked = [];
    await sync.run();
    expect(mac.asked).toEqual(['/api/offline', '/api/videos/a', '/api/health']);
    expect(sync.status).toMatchObject({ running: false, error: 'failed', lastSync });
    expect(await listCopies()).toEqual(before);

    // The same in the middle of a download, with no answer at all.
    connection.reportAnswer(new Response());
    mac.items = [item('new'), item('next')];
    mac.asked = [];
    stubFetch((path) => {
      const res = mac.answer(path);
      return path === '/api/offline'
        ? Promise.resolve(res)
        : Promise.reject(new TypeError('Failed to fetch'));
    });
    await sync.run();
    expect(mac.asked).toEqual(['/api/offline', '/media/new/thumb.jpg?v=1', '/api/health']);
    expect(sync.status.error).toBe('failed');
    connection.reportAnswer(new Response());
  });

  describe('when nothing more arrives', () => {
    /** Files the Mac goes silent on: before their first byte, or after some of them. */
    let silent: Map<string, 'before the first byte' | 'in the middle'>;
    /** Whether the Mac still answers when asked if it's there. */
    let there: boolean;
    /** Ends a silent file: its last bytes arrive. */
    let goOn: () => void;
    beforeEach(() => {
      vi.useFakeTimers();
      silent = new Map();
      there = true;
      // As in a browser, a request given up on fails, also when its first bytes are there.
      stubFetch((path, init) => {
        const res = mac.answer(path);
        const how = path === '/api/health' && !there ? 'before the first byte' : silent.get(path);
        if (!how) return Promise.resolve(res);
        const gaveUp = (fail: (e: unknown) => void) =>
          init?.signal?.addEventListener('abort', () =>
            fail(new DOMException('Aborted', 'AbortError')),
          );
        if (how === 'before the first byte')
          return new Promise((resolve, reject) => {
            goOn = () => resolve(res);
            gaveUp(reject);
          });
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(new TextEncoder().encode('{'));
                goOn = () => c.close();
                gaveUp((e) => c.error(e));
              },
            }),
          ),
        );
      });
    });
    afterEach(() => {
      connection.reportAnswer(new Response());
      vi.useRealTimers();
    });

    for (const how of ['before the first byte', 'in the middle'] as const)
      it(`OFF-4.7, OFF-4.18: the sync stops when the Mac goes silent ${how} of a file, and the copies stay`, async () => {
        mac.items = [item('a')];
        await sync.run();
        const before = await listCopies();
        const files = stored();
        const changed = {
          thumbUrl: '/media/a/thumb.jpg?v=2',
          previewUrl: '/media/a/preview.mp4?v=2',
          videoUrl: '/media/a/video.mp4?v=600',
        };
        mac.items = [item('a', changed), item('next')];
        there = false;
        // Whichever request it is: the list, a picture, the preview, the details or the video.
        for (const path of ['/api/offline', ...Object.values(changed), '/api/videos/a']) {
          silent = new Map([[path, how]]);
          mac.asked = [];
          connection.reportAnswer(new Response());
          void sync.run();
          await vi.advanceTimersByTimeAsync(60_000);
          expect(sync.status, path).toMatchObject({ running: false, current: null });
          expect(sync.status.error, path).toBe('failed');
          expect(mac.asked.filter((p) => p.includes('next'))).toEqual([]);
          expect(await listCopies(), path).toEqual(before);
          expect(stored(), path).toEqual(files);
        }
        // The Mac is back: the next sync finishes.
        silent.clear();
        there = true;
        await sync.run();
        expect(sync.status.error).toBeNull();
        expect(await listCopies()).toMatchObject([changed, { id: 'next' }]);
      });

    for (const how of ['before the first byte', 'in the middle'] as const)
      it(`OFF-4.18: a download that stands still ${how} goes on while the Mac answers`, async () => {
        mac.items = [item('a')];
        silent.set('/media/a/video.mp4?v=1000', how);
        const run = sync.run();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(sync.status).toMatchObject({ running: true, current: { id: 'a' } });
        expect(mac.asked).toContain('/api/health');
        goOn();
        await run;
        expect(sync.status).toMatchObject({ running: false, error: null });
        expect(await copies()).toEqual(['a']);
        // Finished: the Mac isn't asked any more.
        mac.asked = [];
        await vi.advanceTimersByTimeAsync(60_000);
        expect(mac.asked).toEqual([]);
      });

    it('OFF-4.18: a gap of 20 seconds in the connection does not cost the download, also when it comes back twice', async () => {
      mac.items = [item('a')];
      const video = '/media/a/video.mp4?v=1000';
      silent.set(video, 'in the middle');
      const real = fetch;
      let network = true;
      // Without a network the check fails at once.
      stubFetch((path, init) =>
        network || path !== '/api/health'
          ? real(path, init)
          : Promise.reject(new TypeError('Failed to fetch')),
      );
      const run = sync.run();
      await vi.advanceTimersByTimeAsync(0);
      for (let gap = 0; gap < 2; gap++) {
        network = false;
        await vi.advanceTimersByTimeAsync(20_000);
        network = true;
        await vi.advanceTimersByTimeAsync(10_000);
      }
      expect(sync.status).toMatchObject({ running: true, current: { id: 'a' } });
      goOn();
      await run;
      expect(await copies()).toEqual(['a']);
      expect(mac.asked.filter((p) => p === video)).toHaveLength(1);
    });

    it('OFF-4.18: a download whose bytes arrive while the Mac is asked goes on, whatever the answer', async () => {
      mac.items = [item('a')];
      const video = '/media/a/video.mp4?v=1000';
      const real = fetch;
      let more = () => {};
      let end = () => {};
      stubFetch((path, init) => {
        if (path !== video) return real(path, init);
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(c) {
                more = () => c.enqueue(new Uint8Array(10));
                end = () => c.close();
                init?.signal?.addEventListener('abort', () =>
                  c.error(new DOMException('Aborted', 'AbortError')),
                );
              },
            }),
          ),
        );
      });
      const run = sync.run();
      await vi.advanceTimersByTimeAsync(0);
      there = false;
      // During the fourth check, the one after which the sync would give up.
      const checks = () => mac.asked.filter((p) => p === '/api/health').length;
      for (let s = 0; s < 60 && checks() < 4; s++) await vi.advanceTimersByTimeAsync(1_000);
      expect(checks()).toBe(4);
      more();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(connection.isOffline()).toBe(true);
      expect(sync.status).toMatchObject({ running: true, current: { id: 'a', received: 10 } });
      end();
      await run;
      expect(await copies()).toEqual(['a']);
    });
  });

  it('OFF-4.19: a sync asked for during one that ends with an error starts after it, unless the Mac is gone', async () => {
    const lists = () => mac.asked.filter((p) => p === '/api/offline').length;
    // The phone is full while b downloads, and I stop keeping a: the next sync makes room.
    mac.items = [item('a')];
    await sync.run();
    mac.items = [item('b'), item('a')];
    let full = true;
    caches.full = (path) => full && path === '/media/b/video.mp4?v=1000';
    stubFetch((path) => {
      if (path === '/media/b/thumb.jpg?v=1' && full && mac.unwanted?.length === 0) {
        mac.items = [item('b')];
        mac.unwanted = ['a'];
        void sync.run();
      } else if (path === '/api/offline' && mac.unwanted?.length) full = false;
      return Promise.resolve(mac.answer(path));
    });
    mac.asked = [];
    await sync.run();
    expect(lists()).toBe(2);
    expect(await copies()).toEqual(['b']);
    expect(sync.status).toMatchObject({ running: false, error: null });

    // The list itself fails, with the Mac there: asked for once more.
    let failing = true;
    stubFetch((path) => {
      const res = mac.answer(path);
      if (path !== '/api/offline' || !failing) return Promise.resolve(res);
      failing = false;
      void sync.run();
      return Promise.resolve(Response.json({ error: 'internal' }, { status: 500 }));
    });
    mac.asked = [];
    await sync.run();
    expect(lists()).toBe(2);
    expect(sync.status.error).toBeNull();

    // No Mac: it isn't asked again until the connection comes back.
    stubFetch((path) => {
      mac.answer(path);
      if (path === '/api/offline') void sync.run();
      return Promise.reject(new TypeError('Failed to fetch'));
    });
    mac.asked = [];
    await sync.run();
    expect(lists()).toBe(1);
    expect(sync.status).toMatchObject({ running: false, error: 'failed' });
    connection.reportAnswer(new Response());
  });

  it("OFF-4.7, OFF-4.18: a refresh that fails, or gets its details from the phone's own copy, leaves the copy with every file it names", async () => {
    const thumbUrl = '/media/a/thumb.jpg?v=2';
    const previewUrl = '/media/a/preview.mp4?v=2';
    /** What the phone gets for the details, or for the new preview: an error, or its own copy's details. */
    const fails: [string, () => Response][] = [
      ['/api/videos/a', () => Response.json({ error: 'internal' }, { status: 500 })],
      ['/api/videos/a', () => Response.json({ id: 'a' }, { headers: { 'x-dl-offline': '1' } })],
      [previewUrl, () => Response.json({ error: 'internal' }, { status: 500 })],
    ];
    mac.items = [item('a')];
    await sync.run();
    const before = await listCopies();
    mac.items = [item('a', { thumbUrl, previewUrl })];
    for (const [broken, answer] of fails) {
      stubFetch((path) => Promise.resolve(path === broken ? answer() : mac.answer(path)));
      await sync.run();
      expect(sync.status.error, broken).toBe('some');
      expect(stored(), broken).toEqual(expect.arrayContaining(allOf('a')));
      expect(await listCopies(), broken).toEqual(before);
    }
    // At the next sync that works, the new ones take the place of the old ones.
    stubFetch((path) => Promise.resolve(mac.answer(path)));
    await sync.run();
    expect(stored()).toEqual([
      '/api/videos/a',
      previewUrl,
      thumbUrl,
      '/media/a/video.mp4?v=1000',
      '/offline-copies/a',
    ]);
    expect(await listCopies()).toMatchObject([{ thumbUrl, previewUrl }]);
  });

  it('OFF-4.8, OFF-4.17: a video whose picture, preview or details fail costs no download of its large file', async () => {
    mac.items = [item('a')];
    for (const small of ['/media/a/thumb.jpg?v=1', '/media/a/preview.mp4?v=1', '/api/videos/a']) {
      stubFetch((path) => {
        const res = mac.answer(path);
        return Promise.resolve(path === small ? new Response('no', { status: 404 }) : res);
      });
      mac.asked = [];
      await sync.run();
      expect(mac.asked, small).toContain(small);
      expect(mac.asked, small).not.toContain('/media/a/video.mp4?v=1000');
      expect(stored(), small).toEqual([]);
      expect(sync.status.error, small).toBe('some');
    }
  });

  it('OFF-4.7: a refresh that fails in one tab takes no file from the copy another tab has just refreshed', async () => {
    mac.items = [item('a')];
    await sync.run();
    const thumbUrl = '/media/a/thumb.jpg?v=2';
    mac.items = [item('a', { thumbUrl })];
    // The other tab does its whole sync while this one waits for the details, which then fail.
    let waiting = false;
    stubFetch(async (path) => {
      if (path !== '/api/videos/a' || waiting) return mac.answer(path);
      waiting = true;
      await new OfflineSync().run();
      return Response.json({ error: 'internal' }, { status: 500 });
    });
    await sync.run();
    expect(sync.status.error).toBe('some');
    expect((await listCopies()).map((c) => c.thumbUrl)).toEqual([thumbUrl]);
    expect(stored()).toContain(thumbUrl);
  });

  it('OFF-4.7: a change made while the video downloads is in the copy', async () => {
    mac.items = [item('a')];
    stubFetch((path) => {
      const res = mac.answer(path);
      if (path === '/media/a/video.mp4?v=1000') mac.items = [item('a', { title: 'Renamed' })];
      return Promise.resolve(res);
    });
    await sync.run();
    const cache = await caches.open(OFFLINE_CACHE);
    expect(await (await cache.match('/api/videos/a'))?.json()).toMatchObject({ title: 'Renamed' });
    expect((await listCopies()).map((c) => c.card.title)).toEqual(['Renamed']);
  });
});
