// This device's side of offline (OFF-2 … OFF-4): whether it keeps copies, whether the Mac answers, and the sync,
// against a fake Mac and an in-memory Cache Storage. What the pages show is in tests/e2e/offline.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFLINE_CACHE, type OfflineItem, type OfflineList } from '../../../src/shared/offline.ts';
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
const { deviceKeepsCopies, listCopies, removeAllCopies, setDeviceKeepsCopies } =
  await import('../../../src/client/offline/store.ts');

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
  /** IDs the Mac names as waiting for a file; `null` is a Mac that doesn't know the word (before 1.7.0). */
  waiting: string[] | null = [];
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
      } satisfies OfflineList);
    const details = this.items.find((i) => path === `/api/videos/${i.id}`);
    if (details) return Response.json({ id: details.id, title: details.title });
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
      '/media/a/video.mp4?v=1000',
      '/media/a/thumb.jpg?v=1',
      '/media/a/preview.mp4?v=1',
      '/api/videos/a',
      '/media/b/video.mp4?v=1000',
      '/media/b/thumb.jpg?v=1',
      '/media/b/preview.mp4?v=1',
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

  it('OFF-4.6, OFF-4.11: a copy whose video has no file on the Mac right now stays as it is, with its old details', async () => {
    mac.items = [item('a'), item('lost')];
    await sync.run();
    const before = await listCopies();
    // The Mac lost the file: the video leaves the list, and is named as waiting.
    mac.items = [item('a')];
    mac.waiting = ['lost'];
    mac.asked = [];
    await sync.run();
    expect(sync.status).toMatchObject({ running: false, error: null, done: 1, total: 1 });
    expect(mac.asked).toEqual(['/api/offline', '/api/videos/a']);
    expect(stored()).toEqual([...allOf('a'), ...allOf('lost')].sort());
    expect((await listCopies()).find((c) => c.id === 'lost')).toEqual(
      before.find((c) => c.id === 'lost'),
    );
  });

  it('OFF-4.12: once the Mac has a file again, the copy is downloaded again if it changed', async () => {
    mac.items = [item('lost')];
    await sync.run();
    mac.items = [];
    mac.waiting = ['lost'];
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

  it('OFF-4.13: a copy goes when its video is neither in the list nor waiting, also with a Mac that names none', async () => {
    mac.items = [item('a'), item('b'), item('c')];
    await sync.run();
    mac.items = [item('a')];
    mac.waiting = ['b'];
    await sync.run();
    expect(await copies()).toEqual(['a', 'b']);
    mac.waiting = null;
    await sync.run();
    expect(await copies()).toEqual(['a']);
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
    expect(await Promise.all(counted)).toEqual([[], [], [], [], []]);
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

  it('OFF-4.8: a download that fails or is cut off leaves nothing stored, and is tried again at the next sync', async () => {
    for (const how of ['error', 'cut off'] as const) {
      caches = stubCaches();
      mac.items = [item('a')];
      mac.asked = [];
      mac.broken.set('/media/a/preview.mp4?v=1', how);
      await sync.run();
      // The file and the thumbnail were already stored when the preview went wrong.
      expect(mac.asked, how).toContain('/media/a/preview.mp4?v=1');
      expect(stored(), how).toEqual([]);
      expect(sync.status, how).toMatchObject({ running: false, error: 'failed' });

      mac.broken.clear();
      await sync.run();
      expect(sync.status.error, how).toBeNull();
      expect(stored(), how).toEqual(allOf('a'));
    }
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
      '/media/a/video.mp4?v=1000',
      '/media/a/thumb.jpg?v=1',
      '/media/a/preview.mp4?v=1',
      '/api/videos/a',
      // The second: the copy is there, so only its details are asked for.
      '/api/offline',
      '/api/videos/a',
    ]);
  });
});
