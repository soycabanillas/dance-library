// Home screen and offline (OFF-1 … OFF-5) in Chrome, WebKit, iPhone and Pixel emulation, with the service worker on.
// "Offline" is Playwright's setOffline(true): the page and the worker can't reach the Mac. Only OFF-3.1's slow Mac,
// OFF-3.16's stopped app and OFF-4.18's silent Mac are offline with the network on (slow-mac.ts).
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { OFFLINE_CACHE, type OfflineList } from '../../src/shared/offline.ts';
import type { VideoDetail } from '../../src/shared/types.ts';
import { center, Finger } from './finger.ts';
import { importIntoInbox, unique } from './helpers.ts';
import { slowMac } from './slow-mac.ts';

test.use({ serviceWorkers: 'allow' });

/** Waits until the service worker controls the page. */
async function controlled(page: Page): Promise<void> {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });
}

/** An empty practice list and the given top N. */
async function reset(request: APIRequestContext, topN: number): Promise<void> {
  for (const v of (await (await request.get('/api/practice')).json()) as { id: string }[])
    await request.delete(`/api/practice/${v.id}`);
  const marked = (await (await request.get('/api/offline')).json()) as OfflineList;
  if (marked.items.length)
    await request.post('/api/videos/bulk', {
      data: { ids: marked.items.map((i) => i.id), keepOffline: false },
    });
  await request.patch('/api/settings', { data: { offlinePracticeTopN: topN } });
}

/** Turns on "Keep offline copies on this device" (off on 127.0.0.1, which counts as the Mac). */
async function keepCopiesHere(page: Page, mac = ''): Promise<void> {
  await page.goto(`${mac}/#/offline`);
  await controlled(page);
  const device = page.getByTestId('offline-device');
  await expect(device).not.toBeChecked();
  await device.check();
}

const copies = (page: Page) => page.getByTestId('offline-copy');

/** Marks videos Keep offline on the Mac, without this device. */
async function markOnTheMac(request: APIRequestContext, ids: string[]): Promise<void> {
  const res = await request.post('/api/videos/bulk', { data: { ids, keepOffline: true } });
  expect(res.ok()).toBe(true);
}

test('OFF-1.1, OFF-1.2, OFF-1.3, OFF-1.4, OFF-1.6, OFF-3.1, OFF-3.2, OFF-3.3, OFF-3.4: installable, and the app opens without a connection', async ({
  page,
  request,
  context,
}) => {
  const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
    name: string;
    short_name: string;
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; purpose: string }[];
  };
  expect(manifest).toMatchObject({
    name: 'Dance Library',
    short_name: 'Dance',
    display: 'standalone',
    start_url: '/',
  });
  expect(manifest.icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual([
    '192x192 any',
    '512x512 any',
    '512x512 maskable',
  ]);
  for (const src of [...manifest.icons.map((i) => i.src), '/icons/apple-touch-icon.png']) {
    const res = await request.get(src);
    expect(res.status(), src).toBe(200);
    expect(res.headers()['content-type']).toBe('image/png');
  }

  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    '/icons/apple-touch-icon.png',
  );
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
    'content',
    'yes',
  );
  await controlled(page);
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toMatch(
    /\/sw\.js$/,
  );
  await page.goto('/#/offline');
  const help = page.getByTestId('install-help');
  await expect(help).toContainText(
    /iPhone: .*Share \(on iOS 26 it’s in the ⋯ menu\).*Add to Home Screen \(under View More\)/,
  );
  await expect(help).toContainText(/Android: .*⋮.*Install app/);

  // No connection: the app still opens, from the worker's copy of its files, and says it's offline.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('offline-banner')).toHaveText(
    'Offline: showing the videos kept on this device',
  );
  await page.goto('/#/');
  await expect(page.getByTestId('offline-library')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByTestId('offline-banner')).toHaveCount(0, { timeout: 20_000 });
  // Connected again: the page loads the library from the Mac, without a reload.
  await expect(page.getByTestId('count')).toBeVisible();
  await expect(page.locator('main .error')).toHaveCount(0);
});

test('OFF-2.1, OFF-2.2, OFF-2.6, OFF-2.10, OFF-2.11, OFF-2.14, OFF-3.1, OFF-3.6, OFF-3.7, OFF-3.9, OFF-3.10, OFF-3.11, OFF-3.12, OFF-3.13, OFF-3.14, OFF-3.15, OFF-4.2, OFF-4.3, OFF-5.1, OFF-5.3, OFF-5.6, OFF-5.8, OFF-5.9: keep offline and the practice top N; browse and practice offline with Range', async ({
  page,
  request,
  context,
}) => {
  await reset(request, 1);
  const marked = await importIntoInbox(request, unique('Marked '), 4);
  const practice = await importIntoInbox(request, unique('Practice '), 3);
  const second = await importIntoInbox(request, unique('Second '), 3);
  const other = await importIntoInbox(request, unique('Other '), 3);
  await request.post('/api/practice', { data: { ids: [practice, second] } });
  await request.post(`/api/videos/${marked}/markers`, {
    data: { timeMs: 2500, label: 'Swing out' },
  });

  // Keep offline on the video page; the mark is saved on the Mac.
  await page.goto(`/#/video/${marked}`);
  await page.getByRole('checkbox', { name: 'Keep offline', exact: true }).check();
  await expect
    .poll(
      async () =>
        ((await (await request.get(`/api/videos/${marked}`)).json()) as VideoDetail).keepOffline,
    )
    .toBe(true);
  const list = (await (await request.get('/api/offline')).json()) as OfflineList;
  expect(list.items.map((i) => [i.id, i.reason])).toEqual([
    [practice, 'practice'],
    [marked, 'marked'],
  ]);

  // This device starts keeping copies: both are downloaded.
  await keepCopiesHere(page);
  await expect(copies(page)).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByTestId('offline-sync')).toHaveAttribute('data-running', 'false');
  await expect(page.getByTestId('offline-count')).toContainText('2 videos');
  await expect(page.locator(`[data-testid="offline-copy"][data-id="${practice}"]`)).toContainText(
    'In the first 1 of the practice list',
  );
  // It says how to stop keeping it.
  const byPractice = page.locator(`[data-testid="offline-copy"][data-id="${practice}"]`);
  await expect(byPractice).toContainText(
    'To stop keeping it, change the number in Settings › Offline or move it down the practice list.',
  );
  await expect(byPractice.getByRole('link', { name: 'Settings', exact: true })).toHaveAttribute(
    'href',
    '#/settings',
  );
  await expect(page.getByTestId('offline-persist')).toBeVisible();
  await expect(page.getByTestId('offline-estimate')).toBeVisible();

  // Cards show the Offline badge for stored videos only.
  await page.goto('/#/');
  await expect(page.locator(`[data-id="${marked}"] [data-testid="offline-badge"]`)).toBeVisible();
  await expect(page.locator(`[data-id="${marked}"] [data-testid="offline-badge"]`)).toHaveText(
    'Offline',
  );
  await expect(page.locator(`[data-id="${practice}"] [data-testid="offline-badge"]`)).toBeVisible();
  await expect(page.locator(`[data-id="${other}"] [data-testid="offline-badge"]`)).toHaveCount(0);

  const detail = (await (await request.get(`/api/videos/${marked}`)).json()) as VideoDetail;
  const videoUrl = detail.videoUrl!;
  const size = detail.fileSize!;

  // Offline: the library is this device's copies, practice list first, with a title search.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  const cards = page.getByTestId('offline-library').getByTestId('video-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toHaveAttribute('data-id', practice);
  // Thumbnails come from the stored copies.
  await expect
    .poll(() =>
      cards
        .first()
        .locator('img')
        .evaluate((i: HTMLImageElement) => i.naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.getByTestId('offline-search').fill('marked');
  await expect(cards).toHaveCount(1);
  for (const list of ['/#/practice', '/#/new']) {
    await page.goto(list);
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toHaveAttribute('data-id', practice);
  }
  // Each with its length, and its place in the practice list.
  await expect(cards.first().locator('.duration')).toHaveText('0:03');
  await expect(cards.first()).toContainText('Practice #1');
  await expect(cards.last().locator('.duration')).toHaveText('0:04');
  await expect(cards.last()).not.toContainText('Practice #');

  // A stored video plays with the practice tools; editing needs the Mac.
  await page.goto(`/#/video/${marked}`);
  await expect(page.getByTestId('video-title')).toHaveText(detail.title);
  await expect(page.getByTestId('offline-readonly')).toHaveText('Needs a connection to the Mac');
  const video = page.getByTestId('player-video');
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20_000 })
    .toBeGreaterThanOrEqual(2);
  await video.evaluate((v: HTMLVideoElement) => (v.currentTime = 3));
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(3, 0);
  await page.getByTestId('marker-jump').click();
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeCloseTo(2.5, 0);
  await page.getByTestId('mirror').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-mirrored', 'true');
  await page.getByTestId('speed').selectOption('0.5');
  await video.evaluate((v: HTMLVideoElement) => (v.currentTime = 1));
  await page.getByTestId('set-a').click();
  await video.evaluate((v: HTMLVideoElement) => (v.currentTime = 2));
  await page.getByTestId('set-b').click();
  await expect(page.getByTestId('loop')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('save-loop')).toBeDisabled();
  await expect(page.getByTestId('details-form').locator('input[name="title"]')).toBeDisabled();
  await expect(page.getByTestId('keep-offline')).toBeDisabled();
  await expect(page.getByTestId('add-marker')).toBeHidden();

  // The worker answers stored media with proper Range responses (Safari needs them).
  const ranges = await page.evaluate(async (url) => {
    const get = async (range?: string) => {
      const r = await fetch(url, range ? { headers: { Range: range } } : {});
      return {
        status: r.status,
        bytes: (await r.arrayBuffer()).byteLength,
        contentLength: r.headers.get('content-length'),
        contentRange: r.headers.get('content-range'),
        acceptRanges: r.headers.get('accept-ranges'),
      };
    };
    return {
      part: await get('bytes=0-99'),
      tail: await get('bytes=-10'),
      past: await get('bytes=999999999-'),
      all: await get(),
    };
  }, videoUrl);
  expect(ranges.part).toEqual({
    status: 206,
    bytes: 100,
    contentLength: '100',
    contentRange: `bytes 0-99/${size}`,
    acceptRanges: 'bytes',
  });
  expect(ranges.tail).toMatchObject({
    status: 206,
    bytes: 10,
    contentLength: '10',
    contentRange: `bytes ${size - 10}-${size - 1}/${size}`,
  });
  expect(ranges.past).toMatchObject({ status: 416, contentRange: `bytes */${size}` });
  expect(ranges.all).toMatchObject({ status: 200, bytes: size });

  // A video without a copy isn't available offline.
  await page.goto(`/#/video/${other}`);
  await expect(page.getByTestId('video-error')).toHaveText('Not available offline');

  // Removing everything works offline too, and turns the device switch off.
  await page.goto('/#/offline');
  await page.getByTestId('offline-remove-all').click();
  await expect(copies(page)).toHaveCount(0);
  await expect(page.getByTestId('offline-device')).not.toBeChecked();
  await context.setOffline(false);
});

test('OFF-3.1, OFF-3.3, OFF-4.1, OFF-4.2, OFF-4.3, OFF-4.5, OFF-4.6, OFF-5.4, OFF-5.5: copies follow the Mac when connected again; Remove unmarks on the Mac', async ({
  page,
  request,
  context,
}) => {
  await reset(request, 1);
  const a = await importIntoInbox(request, unique('Follow '), 3);
  const b = await importIntoInbox(request, unique('Leaves '), 3);
  await request.post('/api/videos/bulk', { data: { ids: [a], keepOffline: true } });
  await request.post('/api/practice', { data: { ids: [b] } });
  await keepCopiesHere(page);
  await expect(copies(page)).toHaveCount(2, { timeout: 30_000 });

  // Meanwhile, on the Mac: a is renamed, b leaves the practice list. Offline nothing changes.
  await context.setOffline(true);
  const renamed = unique('Renamed ');
  await request.patch(`/api/videos/${a}`, { data: { title: renamed } });
  await request.delete(`/api/practice/${b}`);
  await page.reload();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await expect(copies(page)).toHaveCount(2);
  // Removing a marked video's copy needs the Mac.
  const removeA = page
    .locator(`[data-testid="offline-copy"][data-id="${a}"]`)
    .getByTestId('offline-remove');
  await expect(removeA).toBeDisabled();
  await expect(removeA).toHaveAttribute('title', 'Needs a connection to the Mac');

  // Connected again: the sync brings the new title and removes b's copy.
  await context.setOffline(false);
  await expect(page.getByTestId('offline-banner')).toHaveCount(0, { timeout: 20_000 });
  await expect(copies(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(copies(page).first()).toContainText(renamed);
  await expect(copies(page).first()).toHaveAttribute('data-id', a);

  // Remove: Keep offline is turned off on the Mac and the copy deleted.
  await copies(page).first().getByTestId('offline-remove').click();
  await expect(copies(page)).toHaveCount(0);
  await expect
    .poll(
      async () => ((await (await request.get('/api/offline')).json()) as OfflineList).items.length,
    )
    .toBe(0);
  await expect(page.getByTestId('offline-device')).toBeChecked();
});

test('OFF-2.1, OFF-2.2, OFF-2.3, OFF-2.4: Keep offline in bulk from the library, and only for downloaded videos', async ({
  page,
  request,
}) => {
  await reset(request, 0);
  const a = await importIntoInbox(request, unique('Bulk '), 2);
  await page.goto('/#/');
  await page.getByTestId('select-mode').click();
  await page.locator(`[data-id="${a}"] .select-box`).check();
  await expect(page.getByTestId('bulk-keep-offline')).toHaveText('Keep offline');
  await expect(page.getByTestId('bulk-no-offline')).toHaveText("Don't keep offline");
  await page.getByTestId('bulk-keep-offline').click();
  await expect
    .poll(async () =>
      ((await (await request.get('/api/offline')).json()) as OfflineList).items.map((i) => i.id),
    )
    .toEqual([a]);
  await page.getByTestId('bulk-no-offline').click();
  await expect
    .poll(
      async () => ((await (await request.get('/api/offline')).json()) as OfflineList).items.length,
    )
    .toBe(0);

  // A linked video: the switch is off and disabled.
  const add = await request.post('/api/add', {
    data: { text: 'https://www.youtube.com/watch?v=offlinelnk1', mode: 'link' },
  });
  expect(add.ok()).toBe(true);
  await expect
    .poll(async () => {
      const r = await request.get(`/api/videos?q=offlinelnk1`);
      return ((await r.json()) as { items: { id: string }[] }).items[0]?.id ?? null;
    })
    .not.toBeNull();
  const linked = (
    (await (await request.get(`/api/videos?q=offlinelnk1`)).json()) as {
      items: { id: string }[];
    }
  ).items[0]!.id;
  await page.goto(`/#/video/${linked}`);
  await expect(page.getByTestId('keep-offline')).toBeDisabled();
  await expect(page.getByTestId('keep-offline')).not.toBeChecked();
  await expect(page.getByTestId('keep-offline-panel')).toContainText(
    'Only downloaded videos can be kept offline',
  );
});

test('OFF-1.7: the page has an Install button once the browser offers its install prompt, which it opens', async ({
  page,
}) => {
  await page.goto('/#/offline');
  await expect(page.getByTestId('install-help')).toBeVisible();
  await expect(page.getByTestId('install')).toHaveCount(0);
  // Chrome sends this event when it finds the app can be installed; here the test does.
  await page.evaluate(() => {
    const prompt = () => {
      document.documentElement.dataset.prompted = 'yes';
      return Promise.resolve();
    };
    window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt }));
  });
  await page.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-prompted', 'yes');
});

test("OFF-1.8: opened from the home screen, the page doesn't say how to install", async ({
  context,
}) => {
  // What the browser tells an app opened from the home screen: Android, then iPhone.
  const android = () => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      real(query.replace('(display-mode: standalone)', '(min-width: 1px)'));
  };
  const iphone = () => void Object.defineProperty(navigator, 'standalone', { value: true });
  for (const opened of [android, iphone]) {
    const page = await context.newPage();
    await page.addInitScript(opened);
    await page.goto('/#/offline');
    await expect(page.getByTestId('offline-device')).toBeVisible();
    await expect(page.getByTestId('install-help')).toHaveCount(0);
    await page.close();
  }
});

test('OFF-2.7: the number of practice videos kept offline is set in Settings › Offline', async ({
  page,
  request,
}) => {
  await reset(request, 10);
  try {
    await page.goto('/#/settings');
    const n = page.getByLabel('Keep the first videos of the practice list offline on phones');
    await expect(n).toHaveValue('10');
    await n.fill('3');
    await n.blur();
    await expect
      .poll(
        async () =>
          ((await (await request.get('/api/offline')).json()) as OfflineList).practiceTopN,
      )
      .toBe(3);
    await page.reload();
    await expect(n).toHaveValue('3');
  } finally {
    await reset(request, 10);
  }
});

test('OFF-2.10, OFF-2.13: turning "Keep offline copies on this device" off removes the copies', async ({
  page,
  request,
}) => {
  await reset(request, 0);
  try {
    const id = await importIntoInbox(request, unique('Switched '), 2);
    await request.post('/api/videos/bulk', { data: { ids: [id], keepOffline: true } });
    await keepCopiesHere(page);
    await expect(copies(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(page.getByTestId('offline-sync')).toHaveAttribute('data-running', 'false');
    /** Everything stored for offline copies. */
    const stored = () =>
      page.evaluate(async (name) => {
        const keys = await (await caches.open(name)).keys();
        return keys.map((r) => new URL(r.url).pathname);
      }, OFFLINE_CACHE);
    expect(await stored()).toContain(`/media/${id}/video.mp4`);

    await page
      .getByRole('checkbox', { name: 'Keep offline copies on this device', exact: true })
      .uncheck();
    await expect(copies(page)).toHaveCount(0);
    expect(await stored()).toEqual([]);
  } finally {
    await reset(request, 10);
  }
});

test('OFF-3.1: a Mac that takes longer than 6 seconds to answer counts as offline', async ({
  page,
  baseURL,
}) => {
  const mac = await slowMac(baseURL!);
  try {
    await page.goto(mac.url);
    await controlled(page);
    await expect(page.getByTestId('count')).toBeVisible();
    // Nothing answers any more, though the network is there. The service worker gives up after 6 seconds; without it,
    // the page would ask the Mac once more and take 12.
    mac.hold(/^\/api\//);
    const from = Date.now();
    await page.goto(`${mac.url}/#/practice`);
    await expect(page.getByTestId('offline-banner')).toBeVisible({ timeout: 10_000 });
    expect(Date.now() - from).toBeGreaterThan(5500);
  } finally {
    await mac.close();
  }
});

test("OFF-3.16: with the Mac's app not running, the stored app opens with the banner and the offline videos", async ({
  page,
  request,
  baseURL,
}) => {
  const mac = await slowMac(baseURL!);
  try {
    await reset(request, 0);
    const id = await importIntoInbox(request, unique('Stopped '), 1);
    await markOnTheMac(request, [id]);
    await keepCopiesHere(page, mac.url);
    await expect(copies(page)).toHaveCount(1, { timeout: 30_000 });

    mac.stopApp();
    await page.goto(`${mac.url}/#/`);
    await page.reload();
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await expect(page.getByTestId('offline-library').getByTestId('video-card')).toHaveCount(1);
  } finally {
    await mac.close();
    await reset(request, 10);
  }
});

test('OFF-4.8: a sync deletes an old file that no copy names, and every file it stores says when it came', async ({
  page,
  request,
}) => {
  try {
    await reset(request, 0);
    const id = await importIntoInbox(request, unique('Dated '), 1);
    await markOnTheMac(request, [id]);
    await keepCopiesHere(page);
    await expect(copies(page)).toHaveCount(1, { timeout: 30_000 });

    // What a download cut off two days ago left.
    const left = '/media/cutoff/thumb.jpg?v=1';
    await page.evaluate(
      async ([name, url]) => {
        const date = new Date(Date.now() - 48 * 3600_000).toUTCString();
        const cache = await caches.open(name!);
        await cache.put(url!, new Response('old', { headers: { date } }));
      },
      [OFFLINE_CACHE, left],
    );
    /** Every stored path, with whether its date can be read. */
    const stored = () =>
      page.evaluate(async (name) => {
        const cache = await caches.open(name);
        const all: Record<string, boolean> = {};
        for (const req of await cache.keys()) {
          const res = await cache.match(req);
          if (!res) continue; // deleted by the sync just now
          const at = Date.parse(res.headers.get('date') ?? '');
          all[new URL(req.url).pathname] = Math.abs(Date.now() - at) < 72 * 3600_000;
        }
        return all;
      }, OFFLINE_CACHE);
    expect(Object.keys(await stored())).toContain('/media/cutoff/thumb.jpg');
    await page.getByTestId('offline-sync-now').click();
    await expect
      .poll(async () => Object.keys(await stored()))
      .not.toContain('/media/cutoff/thumb.jpg');
    const kept = await stored();
    expect(Object.keys(kept)).toEqual(
      expect.arrayContaining([
        `/media/${id}/video.mp4`,
        `/media/${id}/thumb.jpg`,
        `/api/videos/${id}`,
      ]),
    );
    expect(Object.values(kept)).not.toContain(false);
    await expect(copies(page)).toHaveCount(1);
  } finally {
    await reset(request, 10);
  }
});

test('OFF-3.5: without a connection the app opens in the language last used', async ({
  page,
  request,
  context,
}) => {
  await request.patch('/api/settings', { data: { language: 'es' } });
  try {
    await page.goto('/');
    await controlled(page);
    await expect(page.getByRole('navigation', { name: 'Menú' })).toContainText('Biblioteca');
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('offline-banner')).toHaveText(
      'Sin conexión: se muestran los vídeos guardados en este dispositivo',
    );
    await expect(page.getByRole('navigation', { name: 'Menú' })).toContainText('Biblioteca');
  } finally {
    await context.setOffline(false);
    await request.patch('/api/settings', { data: { language: 'auto' } });
  }
});

test('OFF-3.7, OFF-3.8, OFF-3.9, OFF-3.12: offline, previews play, a video has its synced details and practice tools, and nothing else can be changed', async ({
  page,
  request,
  context,
  browserName,
  isMobile,
}) => {
  await reset(request, 0);
  const id = await importIntoInbox(request, unique('Tools '), 4);
  const details = {
    title: unique('Synced '),
    notes: 'Keep the frame',
    songTitle: 'Shiny Stockings',
    songArtist: 'A big band',
    recordedAt: '2026-05-01',
  };
  await request.patch(`/api/videos/${id}`, { data: details });
  await request.put(`/api/videos/${id}/tags`, { data: { tags: ['musicality'] } });
  await request.post(`/api/videos/${id}/loops`, {
    data: { name: 'Turn', startMs: 1500, endMs: 2500 },
  });
  await request.post(`/api/videos/${id}/markers`, { data: { timeMs: 500, label: 'Start' } });
  await markOnTheMac(request, [id]);
  await keepCopiesHere(page);
  await expect(copies(page)).toHaveCount(1, { timeout: 30_000 });

  // Changed on the Mac while this device can't reach it: here the details stay as they were.
  await context.setOffline(true);
  await request.patch(`/api/videos/${id}`, { data: { notes: 'Changed since' } });
  await page.reload();
  await page.goto('/#/');

  // A mouse over the thumbnail, or a finger held on it, plays the stored preview.
  const card = page.getByTestId('offline-library').getByTestId('video-card');
  const thumb = card.locator('.thumb');
  await expect(thumb.locator('img')).toBeVisible();
  if (isMobile) {
    const at = await center(thumb);
    await (await Finger.on(page, browserName)).down(at.x, at.y);
  } else await thumb.hover();
  const preview = card.getByTestId('hover-preview');
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((v: HTMLVideoElement) => (v.error ? -1 : v.readyState)))
    .toBeGreaterThanOrEqual(2);

  await page.goto(`/#/video/${id}`);
  const form = page.getByTestId('details-form');
  for (const [name, value] of Object.entries(details))
    await expect(form.locator(`[name="${name}"]`)).toHaveValue(value);
  await expect(page.getByTestId('offline-categories')).toContainText('musicality');

  const video = page.getByTestId('player-video');
  const at = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 20_000 })
    .toBeGreaterThanOrEqual(2);
  await page.getByTestId('speed').selectOption('0.5');
  await expect(video).toHaveJSProperty('playbackRate', 0.5);
  // The saved loop: from its start, repeating.
  await page.getByTestId('loop-row').getByRole('button').click();
  await expect.poll(at).toBeCloseTo(1.5, 1);
  await expect(page.getByTestId('loop')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('set-b')).toContainText('0:02.5');
  // One frame on, and back.
  const { fps } = (await (await request.get(`/api/videos/${id}`)).json()) as VideoDetail;
  const start = await at();
  await page.getByTestId('frame-fwd').click();
  await expect.poll(at).toBeGreaterThan(start + 0.5 / fps!);
  expect(await at()).toBeLessThan(start + 1.9 / fps!);
  await page.getByTestId('frame-back').click();
  await expect.poll(at).toBeLessThan(start + 0.5 / fps!);
  const player = page.getByTestId('player');
  await page.getByTestId('fullscreen').click();
  await expect(player).toHaveAttribute('data-fullscreen', /^(element|window)$/);
  await page.getByTestId('fullscreen').click();
  await expect(player).toHaveAttribute('data-fullscreen', 'off');

  // Outside the player, only these answer: jumping to the marker and to the loop, and the name of a loop, which
  // can't be saved.
  const enabled = await page
    .getByTestId('video-page')
    .evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('button, input, textarea, select')]
        .filter((c) => !c.closest('[data-testid="player"]') && !c.matches(':disabled'))
        .map((c) => c.dataset.testid ?? c.textContent),
    );
  expect(enabled).toEqual(['marker-jump', 'loop-name', '0:01.5–0:02.5']);
  await context.setOffline(false);
});

test('OFF-4.1: this device syncs when the app opens, after a Keep offline change here, and every 10 minutes', async ({
  page,
  request,
}) => {
  await reset(request, 0);
  const [first, onOpen, here, later] = [
    await importIntoInbox(request, unique('First '), 2),
    await importIntoInbox(request, unique('Open '), 2),
    await importIntoInbox(request, unique('Here '), 2),
    await importIntoInbox(request, unique('Later '), 2),
  ];
  await markOnTheMac(request, [first]);
  await page.clock.install();
  await keepCopiesHere(page);
  await expect(copies(page)).toHaveCount(1, { timeout: 30_000 });
  const copy = (id: string) => page.locator(`[data-testid="offline-copy"][data-id="${id}"]`);

  await markOnTheMac(request, [onOpen]);
  await page.reload();
  await expect(copy(onOpen)).toBeVisible({ timeout: 30_000 });

  // Only the address after the # changes, so the app doesn't open again.
  await page.goto(`/#/video/${here}`);
  await page.getByTestId('keep-offline').check();
  await expect(page.getByTestId('offline-stored')).toBeVisible({ timeout: 30_000 });
  await page.goto('/#/offline');
  await expect(copies(page)).toHaveCount(3);
  await expect(page.getByTestId('offline-sync')).toHaveAttribute('data-running', 'false');

  await markOnTheMac(request, [later]);
  /** How many times a sync asked the Mac for the list. */
  let asked = 0;
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/offline') asked += 1;
  });
  await page.clock.fastForward('09:00');
  // A sync would have asked before this request.
  await page.evaluate(() => fetch('/api/health').then((r) => r.text()));
  expect(asked).toBe(0);
  await page.clock.fastForward('01:00');
  await expect(copy(later)).toBeVisible({ timeout: 30_000 });
  expect(asked).toBeGreaterThan(0);
});

test('OFF-4.3: a download shows its progress on the Offline page and in the header', async ({
  page,
  request,
  baseURL,
}) => {
  await reset(request, 0);
  const title = unique('Slow ');
  const slow = await importIntoInbox(request, title, 4);
  const next = await importIntoInbox(request, unique('Next '), 2);
  await markOnTheMac(request, [slow, next]);
  const mac = await slowMac(baseURL!);
  try {
    // Each stops halfway: whichever is first, the other waits for its turn.
    const release = {
      [slow]: mac.holdHalfway(new RegExp(`^/media/${slow}/video`)),
      [next]: mac.holdHalfway(new RegExp(`^/media/${next}/video`)),
    };
    const { items } = (await (await request.get('/api/offline')).json()) as OfflineList;
    await keepCopiesHere(page, mac.url);
    const line = page.getByTestId('offline-sync');
    const header = page.getByTestId('sync-indicator');
    for (const [done, item] of items.entries()) {
      await expect(line).toContainText(`Downloading ${item.title}: `);
      await expect
        .poll(() => line.locator('progress').evaluate((p: HTMLProgressElement) => p.position))
        .toBeCloseTo(0.5, 1);
      await expect(header).toContainText(`Updating offline copies ${done}/2`);
      release[item.id]!();
    }
    await expect(copies(page)).toHaveCount(2, { timeout: 30_000 });
    await expect(header).toHaveCount(0);
    await expect(line.locator('progress')).toHaveCount(0);
  } finally {
    await mac.close();
  }
});

test('OFF-2.14, OFF-4.16: a finished copy is listed and gets its badge while the next video downloads', async ({
  page,
  request,
  baseURL,
}) => {
  await reset(request, 0);
  const ids = [
    await importIntoInbox(request, unique('Done '), 2),
    await importIntoInbox(request, unique('Held '), 2),
  ];
  await markOnTheMac(request, ids);
  const { items } = (await (await request.get('/api/offline')).json()) as OfflineList;
  const mac = await slowMac(baseURL!);
  try {
    const release = mac.hold(new RegExp(`^/media/${items[1]!.id}/video`));
    await keepCopiesHere(page, mac.url);
    await expect(copies(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(copies(page)).toHaveAttribute('data-id', items[0]!.id);
    await expect(page.getByTestId('offline-sync')).toHaveAttribute('data-running', 'true');
    // Only the address after the # changes, so the sync goes on.
    await page.goto(`${mac.url}/#/`);
    await expect(page.getByTestId('offline-badge')).toHaveCount(1);
    await expect(page.getByTestId('sync-indicator')).toBeVisible();
    release();
    await expect(page.getByTestId('offline-badge')).toHaveCount(2, { timeout: 30_000 });
  } finally {
    await mac.close();
  }
});

test('OFF-4.17: a video that fails does not stop the others, and the Offline page says so', async ({
  page,
  request,
}) => {
  await reset(request, 0);
  const ids = [
    await importIntoInbox(request, unique('One '), 2),
    await importIntoInbox(request, unique('Two '), 2),
  ];
  await markOnTheMac(request, ids);
  const { items } = (await (await request.get('/api/offline')).json()) as OfflineList;
  // The first one's preview is missing on the Mac.
  await page.addInitScript((path) => {
    const real = window.fetch.bind(window);
    window.fetch = (input, init) =>
      typeof input === 'string' && input === path
        ? Promise.resolve(new Response('not found', { status: 404 }))
        : real(input, init);
  }, items[0]!.previewUrl);
  await keepCopiesHere(page);
  await expect(page.getByTestId('offline-sync-error')).toHaveText(
    "Some offline copies couldn't be updated; they'll be tried again",
    { timeout: 30_000 },
  );
  await expect(copies(page)).toHaveCount(1);
  await expect(copies(page)).toHaveAttribute('data-id', items[1]!.id);
});

test('OFF-4.1, OFF-4.18: the Mac goes silent before a file or in the middle of it: the sync stops, says so, and goes on when the Mac is back', async ({
  page,
  request,
  baseURL,
}) => {
  await reset(request, 0);
  const id = await importIntoInbox(request, unique('Silent '), 2);
  await markOnTheMac(request, [id]);
  const mac = await slowMac(baseURL!);
  const line = page.getByTestId('offline-sync');
  const error = page.getByTestId('offline-sync-error');
  /** Lets time pass on the page until `seen` holds: the seconds of silence, and those until it asks again. */
  const passTimeUntil = (seen: () => Promise<void>) =>
    expect(async () => {
      await page.clock.fastForward(6_000);
      await seen();
    }).toPass({ timeout: 30_000 });
  try {
    await page.clock.install();
    const video = new RegExp(`^/media/${id}/video`);
    let release = [mac.hold(video)];
    await keepCopiesHere(page, mac.url);
    for (const progress of [0, 0.5]) {
      await expect(line).toContainText('Downloading Silent ');
      await expect
        .poll(() => line.locator('progress').evaluate((p: HTMLProgressElement) => p.position))
        .toBeCloseTo(progress, 1);
      release.push(mac.hold(/^\/api\/health$/));
      await passTimeUntil(() =>
        expect(error).toHaveText("Couldn't update the offline copies; they'll be tried again", {
          timeout: 500,
        }),
      );
      await expect(copies(page)).toHaveCount(0);
      for (const r of release) r();
      // The next time it stops halfway; after that it doesn't stop.
      release = progress ? [] : [mac.holdHalfway(video)];
      if (!progress)
        await passTimeUntil(() => expect(line.locator('progress')).toBeVisible({ timeout: 500 }));
    }
    await passTimeUntil(() => expect(copies(page)).toHaveCount(1, { timeout: 500 }));
    await expect(error).toHaveCount(0);
  } finally {
    await mac.close();
  }
});

test("OFF-4.9: when the phone's storage is full, the Offline page says so", async ({
  page,
  request,
}) => {
  await reset(request, 0);
  await markOnTheMac(request, [await importIntoInbox(request, unique('Full '), 2)]);
  // What the browser answers when nothing more fits.
  await page.addInitScript(() => {
    Cache.prototype.put = () => Promise.reject(new DOMException('full', 'QuotaExceededError'));
  });
  await keepCopiesHere(page);
  await expect(page.getByTestId('offline-sync-error')).toHaveText(
    'The phone is out of space for offline copies',
  );
  await expect(copies(page)).toHaveCount(0);
});

test('OFF-5.3: the Offline page says whether the copies are protected', async ({
  context,
  request,
}) => {
  await reset(request, 0);
  for (const [answer, says] of [
    [true, 'Protected from automatic cleanup'],
    [false, "The phone may remove offline copies when it's short on space"],
  ] as const) {
    const page = await context.newPage();
    await page.addInitScript((yes) => {
      StorageManager.prototype.persist = () => Promise.resolve(yes);
      StorageManager.prototype.persisted = () => Promise.resolve(yes);
    }, answer);
    await keepCopiesHere(page);
    await expect(page.getByTestId('offline-persist')).toHaveText(says);
    await page.getByTestId('offline-device').uncheck();
    await page.close();
  }
});

test('OFF-5.2, OFF-5.3: while the copies are not protected the app asks each time it opens, also when the switch was never touched', async ({
  page,
  request,
}) => {
  await reset(request, 0);
  // A device that keeps copies from the start, as at the phone address, whose browser says no at first.
  await page.addInitScript(() => {
    if (!localStorage.getItem('dl.offline.device')) localStorage.setItem('dl.offline.device', 'on');
    const answer = () => Promise.resolve(localStorage.getItem('test.granted') === 'yes');
    StorageManager.prototype.persisted = answer;
    StorageManager.prototype.persist = () => {
      const asked = Number(localStorage.getItem('test.asked') ?? 0);
      localStorage.setItem('test.asked', String(asked + 1));
      if (localStorage.getItem('test.grants') === 'yes')
        localStorage.setItem('test.granted', 'yes');
      return answer();
    };
  });
  const asked = () => page.evaluate(() => Number(localStorage.getItem('test.asked') ?? 0));
  const says = page.getByTestId('offline-persist');
  await page.goto('/#/offline');
  await expect(says).toHaveText("The phone may remove offline copies when it's short on space");
  expect(await asked()).toBe(1);

  // The next time it opens the browser agrees, and the page says so at once.
  await page.evaluate(() => localStorage.setItem('test.grants', 'yes'));
  await page.reload();
  await expect(says).toHaveText('Protected from automatic cleanup');
  expect(await asked()).toBe(2);

  // Protected: nothing left to ask.
  await page.reload();
  await expect(says).toHaveText('Protected from automatic cleanup');
  expect(await asked()).toBe(2);

  // A device that keeps no copies doesn't ask until the switch is turned on.
  const device = page.getByTestId('offline-device');
  await device.uncheck();
  await page.evaluate(() => localStorage.removeItem('test.granted'));
  await page.reload();
  await expect(device).not.toBeChecked();
  expect(await asked()).toBe(2);
  await device.check();
  await expect(says).toHaveText('Protected from automatic cleanup');
  expect(await asked()).toBe(3);
});
