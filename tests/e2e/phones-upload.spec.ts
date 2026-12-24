// Phone upload (PHN-2) in every project: Chrome, WebKit, iPhone and Pixel emulation. The e2e server asks for 64 KiB
// chunks, so a few-second test video spans several and the connection can drop in the middle.
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { expect, test, type Page, type Request } from '@playwright/test';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import type { VideoPage } from '../../src/shared/types.ts';
import { expectNoHorizontalScroll, unique, waitForQueue } from './helpers.ts';

const CHUNK = 64 * 1024;

async function testVideo(path: string, tag: string): Promise<number> {
  await makeTestVideo(path, { seconds: 3, width: 640, height: 360, tag });
  return statSync(path).size;
}

/** Records the upload calls the page makes. */
function watchUploads(page: Page) {
  const calls: { method: string; offset: number | null }[] = [];
  page.on('request', (r: Request) => {
    if (!/\/api\/uploads/.test(r.url())) return;
    const h = r.headers()['upload-offset'];
    calls.push({ method: r.method(), offset: h === undefined ? null : Number(h) });
  });
  return calls;
}

test('PHN-2.1, PHN-2.3, PHN-2.4, PHN-2.6, PHN-2.7, PHN-2.8, PHN-2.10, PHN-2.12, PHN-2.15: uploads with progress, survives a dropped connection and a lost answer, and lands in New', async ({
  page,
}, info) => {
  const name = unique(`Upload jam ${info.project.name} `);
  const file = info.outputPath(`${name}.mp4`);
  const size = await testVideo(file, `${info.project.name}-${Date.now()}`);
  const chunks = Math.ceil(size / CHUNK);
  expect(chunks).toBeGreaterThanOrEqual(5);

  const calls = watchUploads(page);
  let patches = 0;
  await page.route('**/api/uploads/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    patches++;
    // Chunk 2 never reaches the Mac (Wi-Fi dropped while sending).
    if (patches === 2) return route.abort('connectionreset');
    // Chunk 4 reaches the Mac, but its answer is lost on the way back. (The test sends the chunk itself:
    // WebKit doesn't hand Playwright the XHR's Blob body, so `route.fetch()` can't forward it.)
    if (patches === 5) {
      const req = route.request();
      const offset = Number(req.headers()['upload-offset']);
      const res = await page.request.patch(req.url(), {
        headers: {
          'upload-offset': String(offset),
          'content-type': 'application/offset+octet-stream',
        },
        data: readFileSync(file).subarray(offset, offset + CHUNK),
      });
      expect(res.status()).toBe(200);
      return route.abort('connectionreset');
    }
    return route.continue();
  });

  await page.goto('/#/upload');
  await page.getByTestId('upload-input').setInputFiles(file);
  const item = page.getByTestId('upload-item').first();
  await expect(item).toHaveAttribute('data-name', `${name}.mp4`);
  await expect(item).toHaveAttribute('data-state', 'added', { timeout: 60_000 });
  await expect(page.getByTestId('upload-overall')).toContainText('1 of 1');
  await expect(item.getByTestId('upload-video')).toHaveText(name);

  // Each failure was followed by asking the Mac how much it had; only the lost chunk was sent twice.
  const offsets = calls.filter((c) => c.method === 'PATCH').map((c) => c.offset);
  expect(offsets.slice(0, 6)).toEqual([0, CHUNK, CHUNK, 2 * CHUNK, 3 * CHUNK, 4 * CHUNK]);
  expect(offsets).toHaveLength(chunks + 1);
  expect(new Set(offsets).size).toBe(chunks);
  expect(calls.filter((c) => c.method === 'GET').length).toBeGreaterThanOrEqual(2);

  // The video is imported like an Inbox file: it shows up in New.
  await page.getByTestId('upload-video').click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
  await page.goto('/#/new');
  await expect(page.getByText(name).first()).toBeVisible();

  // ADD-7: the same file again is recognized before anything is sent. The list still shows the first upload.
  const before = calls.length;
  await page.goto('/#/upload');
  await page.getByTestId('upload-input').setInputFiles(file);
  const again = page.getByTestId('upload-item').nth(1);
  await expect(again).toHaveAttribute('data-state', 'duplicate');
  await expect(again.getByTestId('upload-state')).toHaveText('Already in library');
  await expect(again.getByTestId('upload-video')).toHaveText(name);
  await expect(again).toContainText("It's safe to delete it from your phone.");
  await expect(page.getByTestId('upload-overall')).toContainText('2 of 2');
  expect(calls.slice(before).filter((c) => c.method === 'PATCH')).toEqual([]);
});

test('PHN-2.3, PHN-2.8, PHN-2.9, PHN-2.10, PHN-2.11: after the page is reloaded, choosing the same file again continues where it stopped', async ({
  page,
  request,
}, info) => {
  const name = unique(`Resume jam ${info.project.name} `);
  const file = info.outputPath(`${name}.mp4`);
  await testVideo(file, `${info.project.name}-resume-${Date.now()}`);

  // The connection is lost for good after two chunks: the page keeps reconnecting.
  let patches = 0;
  await page.route('**/api/uploads/*', (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    patches++;
    return patches <= 2 ? route.continue() : route.abort('connectionreset');
  });
  await page.goto('/#/upload');
  await page.getByTestId('upload-input').setInputFiles(file);
  const item = page.getByTestId('upload-item');
  await expect(item).toHaveAttribute('data-state', 'reconnecting');
  await expect(item.getByTestId('upload-state')).toHaveText('Reconnecting…');
  await expect(page.getByTestId('upload-keep-open')).toBeVisible();

  // Close the page (reload), connection back, pick the file again: the upload goes on from 128 KiB.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.reload();
  await expect(page.getByTestId('upload-item')).toHaveCount(0);
  const calls = watchUploads(page);
  await page.getByTestId('upload-input').setInputFiles(file);
  await expect(item).toHaveAttribute('data-state', 'added', { timeout: 60_000 });
  expect(calls.find((c) => c.method === 'PATCH')?.offset).toBe(2 * CHUNK);

  const found = (await (
    await request.get(`/api/videos?q=${encodeURIComponent(name)}`)
  ).json()) as VideoPage;
  expect(found.items.map((v) => v.title)).toEqual([name]);
});

test('PHN-2.5, PHN-2.19: Cancel stops an upload and a failed one can be retried', async ({
  page,
}, info) => {
  const name = unique(`Cancel jam ${info.project.name} `);
  const file = info.outputPath(`${name}.mp4`);
  await testVideo(file, `${info.project.name}-cancel-${Date.now()}`);

  let hold = true;
  await page.route('**/api/uploads/*', async (route) => {
    if (route.request().method() === 'PATCH' && hold) return route.abort('connectionreset');
    return route.continue();
  });
  // The Mac refuses the first try (e.g. not enough space); Retry starts again.
  let refused = false;
  await page.route('**/api/uploads', (route) => {
    if (route.request().method() === 'POST' && !refused) {
      refused = true;
      return route.fulfill({
        status: 507,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no_space', message: 'Not enough space on the Mac' }),
      });
    }
    return route.continue();
  });

  await page.goto('/#/upload');
  await page.getByTestId('upload-input').setInputFiles(file);
  const item = page.getByTestId('upload-item');
  await expect(item).toHaveAttribute('data-state', 'failed');
  await expect(item.getByTestId('upload-error')).toHaveText('Not enough space on the Mac');
  await item.getByTestId('upload-retry').click();
  await expect(item).toHaveAttribute('data-state', 'reconnecting');
  await item.getByTestId('upload-cancel').click();
  await expect(item).toHaveAttribute('data-state', 'cancelled');
  await expect(item.getByTestId('upload-state')).toHaveText('Cancelled');
  hold = false;

  // The cancelled upload is gone on the Mac: the same file starts from zero.
  const calls = watchUploads(page);
  await page.getByTestId('upload-input').setInputFiles(file);
  await expect(page.getByTestId('upload-item').nth(1)).toHaveAttribute('data-state', 'added', {
    timeout: 60_000,
  });
  expect(calls.find((c) => c.method === 'PATCH')?.offset).toBe(0);
});

test('ADD-5, ADD-6, PHN-2.27: an original whose video has no file is kept, can be used again, and is uploaded from a phone', async ({
  page,
  request,
}, info) => {
  // Not a video, so its shrinking fails and its video stays without a file.
  const name = unique('nofile');
  const file = info.outputPath(`${name}.mp4`);
  writeFileSync(file, `${name} is not a video`);
  await page.goto('/#/upload');
  await page.getByTestId('upload-input').setInputFiles(file);
  const item = page.getByTestId('upload-item');
  await expect(item).toHaveAttribute('data-state', 'added');
  const href = await item.getByTestId('upload-video').getAttribute('href');
  await waitForQueue(request);

  await page.goto('/#/inbox');
  const row = page.getByTestId('original').filter({ hasText: `${name}.mp4` });
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('kept-no-file')).toHaveText('Kept: its video has no file');
  await expect(row.getByRole('link', { name })).toHaveAttribute('href', href!);
  await expect(row).toContainText('Error');
  await expect(row.getByTestId('confirm-one')).toHaveCount(0);
  await expectNoHorizontalScroll(page);
  const used = page.waitForResponse((r) => /\/api\/originals\/\d+\/use$/.test(r.url()));
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/originals/*/use', async (route) => {
    await held;
    await route.continue();
  });
  await row.getByTestId('use-file').click();
  // The Mac reads the whole file first: a second click would only show an error.
  await expect(row.getByTestId('use-file')).toHaveText('Checking the file…');
  await expect(row.getByTestId('use-file')).toBeDisabled();
  release();
  expect((await used).status()).toBe(200);
  await waitForQueue(request);
  await expect(row.getByTestId('use-file')).toBeVisible();

  // From the phone again: not "Already in library", because the video still has no file. It goes into the same one.
  await page.goto('/#/upload');
  await page.getByTestId('upload-input').setInputFiles(file);
  const again = page.getByTestId('upload-item').last();
  await expect(again).toHaveAttribute('data-state', 'added');
  await expect(again.getByTestId('upload-video')).toHaveAttribute('href', href!);
  await waitForQueue(request);

  // In the trash, the Inbox page says so.
  await request.delete(`/api/videos/${href!.split('/').at(-1)}`);
  await page.goto('/#/inbox');
  await expect(row).toHaveCount(2);
  await expect(row.first()).toContainText('In the trash');
});
