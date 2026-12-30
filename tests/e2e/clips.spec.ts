import { cpSync, existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { TrashItem, VideoPage, Volume } from '../../src/shared/types.ts';
import {
  addLinks,
  expectNoHorizontalScroll,
  importIntoInbox,
  unique,
  waitForQueue,
} from './helpers.ts';

const setTime = (page: Page, t: number) =>
  page.getByTestId('player-video').evaluate((v: HTMLVideoElement, to) => {
    v.currentTime = to;
  }, t);

test('CLP-1.1, CLP-2, CLP-3: cut two clips in the editor; the original goes to the trash', async ({
  page,
  request,
}) => {
  const name = unique('cut');
  const id = await importIntoInbox(request, name, 6);
  await page.goto(`/#/video/${id}`);
  await page.getByTestId('cut-clips').click();
  await expect(page.getByTestId('clip-editor')).toBeVisible();
  await expect
    .poll(() => page.getByTestId('player-video').evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2);

  await setTime(page, 0.5);
  await page.getByTestId('add-part').click();
  await setTime(page, 2);
  await page.getByTestId('part-0-set-end').click();
  await expect(page.getByTestId('part-0-start')).toHaveValue('0:00.5');
  await expect(page.getByTestId('part-0-end')).toHaveValue('0:02.0');
  await page
    .getByTestId('clip-part')
    .nth(0)
    .getByRole('button', { name: '+1 frame' })
    .first()
    .click();
  await expect(page.getByTestId('part-0-start')).toHaveValue('0:00.5'); // 0.54 s shows as 0:00.5
  await setTime(page, 3);
  await page.getByTestId('add-part').click();
  await page.getByTestId('part-1-end').fill('4.5');
  await page.getByTestId('part-1-end').blur();
  await expect(page.getByTestId('part-1-end')).toHaveValue('0:04.5');
  await page.getByTestId('clip-part').nth(1).getByRole('textbox').first().fill('Second half');
  // Previewing a part plays from its start and stops at its end.
  await page.getByTestId('clip-part').nth(1).getByRole('button', { name: 'Preview' }).click();
  await expect
    .poll(() => page.getByTestId('player-video').evaluate((v: HTMLVideoElement) => v.paused), {
      timeout: 5000,
    })
    .toBe(true);
  const stoppedAt = await page
    .getByTestId('player-video')
    .evaluate((v: HTMLVideoElement) => v.currentTime);
  expect(stoppedAt).toBeGreaterThanOrEqual(4.4);
  expect(stoppedAt).toBeLessThan(4.8);

  await page.getByTestId('cut').click();
  await expect(page.locator('.ok')).toBeVisible();
  await waitForQueue(request);
  await expect(page).toHaveURL(/#\/$/);
  // Part 1 keeps the original title; part 2 was renamed before cutting.
  await page.getByTestId('search').fill(name);
  await expect(page.getByTestId('video-card')).toHaveCount(1);
  await expect(page.getByTestId('video-card')).toContainText(`${name} – part 1`);
  await page.getByTestId('search').fill('second half');
  await expect(page.getByTestId('video-card').filter({ hasText: 'Second half' })).toHaveCount(1);
  const found = (await (await request.get(`/api/videos?q=${name}`)).json()) as VideoPage;
  const second = (await (await request.get('/api/videos?q=second%20half')).json()) as VideoPage;
  for (const v of [found.items[0]!, second.items[0]!]) {
    const d = (await (await request.get(`/api/videos/${v.id}`)).json()) as { parentId: string };
    expect(d.parentId).toBe(id);
  }

  await page.goto('/#/trash');
  const item = page.getByTestId('trash-item').filter({ hasText: name });
  await expect(item).toContainText('Cut into clips');
  await expect(item.getByTestId('days-left')).toHaveText('30 days left');
});

test('CLP-4: delete a video, find it in the trash, restore it; empty the trash', async ({
  page,
  request,
}) => {
  const name = unique('trash');
  const id = await importIntoInbox(request, name);
  page.on('dialog', (d) => void d.accept());
  await page.goto(`/#/video/${id}`);
  await page.getByTestId('delete-video').click();
  await expect(page).toHaveURL(/#\/$/);
  await page.getByTestId('search').fill(name);
  await expect(page.getByTestId('video-card')).toHaveCount(0);

  await page.goto('/#/trash');
  const item = page.getByTestId('trash-item').filter({ hasText: name });
  await expect(item).toContainText('Deleted');
  await item.getByTestId('restore').click();
  await expect(item).toHaveCount(0);
  await page.goto('/#/');
  await page.getByTestId('search').fill(name);
  await expect(page.getByTestId('video-card')).toHaveCount(1);

  await request.delete(`/api/videos/${id}`);
  await page.goto('/#/trash');
  await expect(page.getByTestId('trash-item').filter({ hasText: name })).toHaveCount(1);
  await page.getByTestId('empty-trash').click();
  await expect(page.getByTestId('trash-item')).toHaveCount(0);
  expect(((await (await request.get('/api/trash')).json()) as TrashItem[]).length).toBe(0);
  expect((await request.get(`/api/videos/${id}`)).status()).toBe(404);
});

test('CLP-4.11: a restore that fails says why, and the item stays', async ({ page, request }) => {
  const name = unique('refused');
  const id = await importIntoInbox(request, name);
  await request.delete(`/api/videos/${id}`);
  await page.route('**/api/trash/*/restore', (route) =>
    route.fulfill({ status: 409, json: { error: 'conflict', message: 'It can’t be moved' } }),
  );
  await page.goto('/#/trash');
  const item = page.getByTestId('trash-item').filter({ hasText: name });
  await item.getByTestId('restore').click();
  await expect(page.locator('.toast')).toHaveText('It can’t be moved');
  await expect(item).toHaveCount(1);
  // The next tests count the items of the trash.
  expect((await request.post('/api/trash/empty')).ok()).toBe(true);
});

test('CLP-4.4, CLP-4.6, CLP-4.7, CLP-4.8: a file in the trash that is not on this Mac says so, cannot be restored, and is named before emptying', async ({
  page,
  request,
}) => {
  const [id] = await addLinks(request, ['https://www.youtube.com/watch?v=trashnofile'], 'download');
  expect((await request.post(`/api/videos/${id}/keep-link-only`)).ok()).toBe(true);
  const listed = async () =>
    ((await (await request.get('/api/trash')).json()) as TrashItem[]).find((t) => t.videoId === id);
  // As a restore from a drive that never had the file leaves it (this server's temp library).
  const [vol] = (await (await request.get('/api/backup/volumes')).json()) as Volume[];
  const library = join(vol!.path, '..', '..', 'library');
  rmSync(join(library, '.trash', String((await listed())!.id), 'video.mp4'));

  await page.goto(`/#/video/${id}`);
  await expect(page.getByTestId('trashed-file-missing')).toContainText('isn’t on this Mac');
  await expect(page.getByTestId('trashed-file-missing')).toContainText(
    'the next backup then replaces the old file',
  );
  await expect(page.getByTestId('download')).toBeVisible();

  await page.goto('/#/trash');
  const item = page
    .getByTestId('trash-item')
    .filter({ has: page.getByTestId('trash-file-missing') });
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(
    'it stays there until you empty the trash or the video has a file again',
  );
  await expect(item.getByTestId('restore')).toHaveCount(0);
  await expect(item.getByTestId('days-left')).toHaveCount(0);

  // While its video is in the trash too, the item says when it goes.
  await request.delete(`/api/videos/${id}`);
  await page.reload();
  await expect(item).toContainText('it stays there until the deleted video leaves the trash');
  await page.goto(`/#/video/${id}`);
  await expect(page.getByTestId('trashed-file-missing')).toContainText(
    'it stays there until the deleted video leaves the trash',
  );
  await page.goto('/#/trash');
  await page
    .getByTestId('trash-item')
    .filter({ hasNot: page.getByTestId('trash-file-missing') })
    .getByTestId('restore')
    .click();
  await expect(item).toContainText('until you empty the trash');

  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    void (asked.length === 1 ? d.dismiss() : d.accept());
  });
  await page.getByTestId('empty-trash').click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('Files that aren’t on this Mac: 1. The next backups delete them');
  await expect(item).toHaveCount(1);
  await page.getByTestId('empty-trash').click();
  await expect(page.getByTestId('trash-item')).toHaveCount(0);
  await page.goto(`/#/video/${id}`);
  await expect(page.getByTestId('video-page')).toBeVisible();
  await expect(page.getByTestId('trashed-file-missing')).toHaveCount(0);
});

test('CLP-4.9: a file in the trash whose video has another file says why it cannot be restored', async ({
  page,
  request,
}) => {
  const [id] = await addLinks(request, ['https://www.youtube.com/watch?v=trashsecond'], 'download');
  expect((await request.post(`/api/videos/${id}/keep-link-only`)).ok()).toBe(true);
  const network = (action: 'pause' | 'resume') => request.post(`/api/queues/network/${action}`);
  const item = page
    .getByTestId('trash-item')
    .filter({ has: page.getByTestId('trash-video-has-file') });
  // While the download waits, "Keep as link only" can't be chosen yet.
  expect((await network('pause')).ok()).toBe(true);
  try {
    expect((await request.post(`/api/videos/${id}/download`)).ok()).toBe(true);
    await page.goto('/#/trash');
    await expect(item).toContainText('Once it has it, choose “Keep as link only” on the video');
    await expect(item.getByTestId('restore')).toHaveCount(0);
  } finally {
    await network('resume');
  }
  await waitForQueue(request);
  await page.reload();
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('first choose “Keep as link only” on the video');
  await expect(item.getByTestId('days-left')).toBeVisible();
  await expect(item.getByTestId('restore')).toHaveCount(0);
  // Kept as a link only again, both can be restored.
  expect((await request.post(`/api/videos/${id}/keep-link-only`)).ok()).toBe(true);
  await page.reload();
  await expect(page.getByTestId('trash-item')).toHaveCount(2);
  await expect(item).toHaveCount(0);
  await expect(page.getByTestId('restore')).toHaveCount(2);
  expect((await request.post('/api/trash/empty')).ok()).toBe(true);
});

test('CLP-4.12, CLP-4.13, CLP-4.14: files without a video show in the trash, and are added to the library or deleted', async ({
  page,
  request,
}) => {
  const id = await importIntoInbox(request, unique('left'));
  const [vol] = (await (await request.get('/api/backup/volumes')).json()) as Volume[];
  const library = join(vol!.path, '..', '..', 'library');
  const folder = (n: number) => join(library, '.trash', String(n));
  // As a restore can leave them.
  const leave = (n: number, date: string) => {
    mkdirSync(folder(n), { recursive: true });
    const file = join(folder(n), 'video.mp4');
    if (n === 9003) writeFileSync(file, 'not a video');
    else cpSync(join(library, 'videos', id, 'video.mp4'), file);
    utimesSync(file, new Date(date), new Date(date));
  };
  await page.goto('/#/trash');
  await expect(page.getByTestId('empty-trash')).toBeDisabled();
  await expect(page.getByTestId('trash-files')).toHaveCount(0);

  leave(9001, '2026-11-03T12:00:00Z');
  leave(9002, '2026-10-18T12:00:00Z');
  leave(9003, '2026-10-01T12:00:00Z');
  await page.reload();
  const files = page.getByTestId('trash-file');
  await expect(files).toHaveCount(3);
  await expect(page.getByTestId('trash-page')).not.toContainText('The trash is empty');
  await expect(page.getByTestId('trash-files')).toContainText('It may be the only copy');
  await expect(files.first()).toContainText('Video file from Nov 3, 2026');
  await expect(files.first()).toContainText(/\d (KB|MB)/);
  // Below the items, which have their days left.
  await request.delete(`/api/videos/${id}`);
  await page.reload();
  await expect(page.getByTestId('days-left')).toHaveCount(1);
  await expect(page.getByTestId('trash-files').getByTestId('days-left')).toHaveCount(0);
  const [items, below] = await Promise.all(
    ['trash-list', 'trash-files'].map((part) => page.getByTestId(part).boundingBox()),
  );
  expect(below!.y).toBeGreaterThanOrEqual(items!.y + items!.height);
  await page.setViewportSize({ width: 375, height: 700 });
  await expectNoHorizontalScroll(page);

  await files.first().getByTestId('add-trash-file').click();
  const title = 'Video from the trash, Nov 3, 2026';
  await expect(page.locator('.toast')).toHaveText(`Added to the library: ${title}`);
  await expect(files).toHaveCount(2);
  await waitForQueue(request);
  const found = (await (
    await request.get(`/api/videos?q=${encodeURIComponent(title)}`)
  ).json()) as VideoPage;
  expect(found.items).toMatchObject([{ title, status: 'ready' }]);

  await files.last().getByTestId('add-trash-file').click();
  await expect(page.locator('.toast')).toHaveText('This file can’t be read as a video.');
  await expect(files).toHaveCount(2);

  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    void (asked.length === 1 ? d.dismiss() : d.accept());
  });
  await page.getByTestId('empty-trash').click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('Files without a video: 2. Each may be the only copy.');
  await expect(files).toHaveCount(2);
  await page.getByTestId('empty-trash').click();
  await expect(files).toHaveCount(0);
  await expect(page.getByTestId('empty-trash')).toBeDisabled();
  expect([9001, 9002, 9003].some((n) => existsSync(folder(n)))).toBe(false);
  await request.delete(`/api/videos/${found.items[0]!.id}`);
  expect((await request.post('/api/trash/empty')).ok()).toBe(true);
});

test('CLP-4.15: in an empty library, the trash says to restore the backup first, and asks before adding a file', async ({
  page,
}) => {
  // The tests share a library that has videos, so this server's answers are made up.
  let libraryEmpty = true;
  let added = 0;
  await page.route('**/api/trash/files', (route) =>
    route.fulfill({
      json: { files: [{ id: 9001, size: 2_000_000, date: '2026-11-03T12:00:00Z' }], libraryEmpty },
    }),
  );
  await page.route('**/api/trash/files/9001/add', (route) => {
    added++;
    return route.fulfill({ json: { videoId: 'x' } });
  });
  const asked: string[] = [];
  let answer = false;
  page.on('dialog', (d) => {
    asked.push(d.message());
    void (answer ? d.accept() : d.dismiss());
  });
  const warning =
    'This library is empty. If you have a backup, restore it first: it may know which videos these files are from. After adding one here, you can’t restore until the library is empty again.';
  await page.goto('/#/trash');
  await expect(page.getByTestId('trash-library-empty')).toHaveText(warning);
  await page.getByTestId('empty-trash').click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain(warning);
  await page.getByTestId('add-trash-file').click();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked[1]).toContain(warning);
  await expect(page.getByTestId('add-trash-file')).toBeEnabled();
  expect(added).toBe(0);
  answer = true;
  await page.getByTestId('add-trash-file').click();
  await expect(page.locator('.toast')).toContainText('Added to the library');
  expect([asked.length, added]).toEqual([3, 1]);

  // With videos, there's nothing to warn of, and nothing to ask.
  libraryEmpty = false;
  await page.reload();
  await expect(page.getByTestId('trash-file')).toHaveCount(1);
  await expect(page.getByTestId('trash-library-empty')).toHaveCount(0);
  await page.getByTestId('add-trash-file').click();
  await expect.poll(() => added).toBe(2);
  expect(asked).toHaveLength(3);
});

test('CLP-4.12: when the files without a video cannot be listed, the page says so and still shows the items', async ({
  page,
  request,
}) => {
  const id = await importIntoInbox(request, unique('listed'));
  await request.delete(`/api/videos/${id}`);
  await page.route('**/api/trash/files', (route) =>
    route.fulfill({ status: 500, json: { error: 'internal', message: 'EACCES' } }),
  );
  await page.goto('/#/trash');
  await expect(page.getByTestId('trash-item')).toHaveCount(1);
  await expect(page.getByTestId('trash-files-failed')).toContainText('couldn’t check');
  page.on('dialog', (d) => void d.accept());
  await page.getByTestId('empty-trash').click();
  await expect(page.getByTestId('trash-item')).toHaveCount(0);
  // The app doesn't know that it is.
  await expect(page.getByTestId('trash-page')).not.toContainText('The trash is empty');
});

test('CLP-4.13: the page says why a file could not be added, also when the file may be fine', async ({
  page,
}) => {
  await page.route('**/api/trash/files', (route) =>
    route.fulfill({
      json: {
        files: [{ id: 9001, size: 2_000_000, date: '2026-11-03T12:00:00Z' }],
        libraryEmpty: false,
      },
    }),
  );
  let answer = { status: 409, error: 'not_read', message: 'ffprobe ENOENT' };
  await page.route('**/api/trash/files/9001/add', (route) =>
    route.fulfill({ status: answer.status, json: answer }),
  );
  await page.goto('/#/trash');
  const toast = page.locator('.toast');
  for (const [error, text] of [
    ['not_read', 'The app couldn’t check this file, which may be fine: ffprobe ENOENT'],
    ['not_moved', 'This file can’t be moved: ffprobe ENOENT'],
    ['not_found', 'This file is no longer in the trash.'],
  ] as const) {
    answer = { ...answer, status: error === 'not_found' ? 404 : 409, error };
    await page.getByTestId('add-trash-file').click();
    await expect(toast).toHaveText(text);
  }
});

test('CLP-4.12: after a rollback, with a server that does not know such files, the trash is as before', async ({
  page,
}) => {
  await page.route('**/api/trash/files', (route) =>
    route.fulfill({ status: 404, json: { error: 'not_found', message: 'Not found' } }),
  );
  await page.goto('/#/trash');
  await expect(page.getByTestId('trash-page')).toContainText('The trash is empty');
  await expect(page.getByTestId('trash-files')).toHaveCount(0);
});

test('LNK-5.8: "Keep as link only" waits until the app has finished working with the file', async ({
  page,
  request,
}) => {
  const [id] = await addLinks(request, ['https://www.youtube.com/watch?v=stillinuse1'], 'download');
  const button = page.getByTestId('keep-link-only');
  // The server's answer while a new download has its file but not yet its pictures.
  let answer: object = { status: 'processing', fileInUse: true };
  await page.route(`**/api/videos/${id}`, async (route) => {
    const response = await route.fetch();
    const video = (await response.json()) as object;
    await route.fulfill({ json: { ...video, ...answer } });
  });
  await page.goto(`/#/video/${id}`);
  await expect(button).toBeDisabled();
  // The page looks again by itself. No work is left, as a restore can leave a video.
  answer = { status: 'processing', fileInUse: false };
  await expect(button).toBeEnabled();
  answer = {};
  await page.reload();
  await expect(page.getByTestId('video-page')).toHaveAttribute('data-status', 'ready');

  page.on('dialog', (d) => void d.accept());
  expect((await request.post('/api/queues/process/pause')).ok()).toBe(true);
  try {
    const preview = { startMs: 0, durationMs: 2000 };
    expect((await request.post(`/api/videos/${id}/preview`, { data: preview })).ok()).toBe(true);
    await button.click();
    await expect(page.locator('.toast')).toContainText('still working with this video’s file');
    await expect(page.getByTestId('video-page')).toHaveAttribute('data-kind', 'local');
  } finally {
    await request.post('/api/queues/process/resume');
  }
  await waitForQueue(request);
  await button.click();
  await expect(page.getByTestId('video-page')).toHaveAttribute('data-kind', 'linked');
  // The next tests count the items of the trash.
  expect((await request.post('/api/trash/empty')).ok()).toBe(true);
});

test('SHR-4.5: the grid and the video page show the pictures of a ready video once they are made', async ({
  page,
  request,
}) => {
  // It waits for several rounds of the pages' own refresh.
  test.setTimeout(90_000);
  const name = unique('pictures');
  const id = await importIntoInbox(request, name, 2);
  // The server's answer while a ready video still waits for its pictures; `down`: it answers with an error.
  let coming = true;
  let down = false;
  let asked = 0;
  const waiting = { thumbUrl: null, previewUrl: null, picturesComing: true };
  await page.route(`**/api/videos/${id}`, async (route) => {
    asked++;
    if (down) return route.fulfill({ status: 500, json: { error: 'internal' } });
    const response = await route.fetch();
    const video = (await response.json()) as object;
    await route.fulfill({ json: { ...video, ...(coming ? waiting : {}) } });
  });
  // A library of 130 videos: the last one, on the second page of the grid, is this one.
  let others = 129;
  await page.route('**/api/videos?**', async (route) => {
    asked++;
    if (down) return route.fulfill({ status: 500, json: { error: 'internal' } });
    const response = await request.get(`/api/videos?q=${name}`);
    const [video] = ((await response.json()) as VideoPage).items;
    const all = Array.from({ length: others + 1 }, (_, i) =>
      i < others ? { ...video!, id: `other${i}` } : { ...video!, ...(coming ? waiting : {}) },
    );
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    const items = all.slice(offset, offset + 120);
    await route.fulfill({ json: { items, total: all.length, offset, limit: 120 } });
  });
  /** Waits until the page has asked again, and got an error. */
  const looksAgain = async () => {
    down = true;
    const before = asked;
    await expect.poll(() => asked).toBeGreaterThan(before + 1);
    down = false;
  };

  await page.goto('/#/');
  await page.getByTestId('video-card').nth(119).scrollIntoViewIfNeeded();
  const card = page.locator(`[data-testid="video-card"][data-id="${id}"]`);
  await card.scrollIntoViewIfNeeded();
  await expect(card.locator('.thumb img')).toHaveCount(0);
  await looksAgain();
  coming = false;
  await expect(card.locator('.thumb img')).toBeVisible();
  // The grid is where it was, with all it had loaded.
  await expect(page.getByTestId('video-card')).toHaveCount(130);
  await expect(card).toBeInViewport();

  // The last of a full page, which a new video then moves to the next one.
  others = 119;
  coming = true;
  await page.reload();
  await expect(page.getByTestId('video-card')).toHaveCount(120);
  await expect(card.locator('.thumb img')).toHaveCount(0);
  others = 120;
  const full = asked;
  await expect.poll(() => asked).toBeGreaterThan(full + 1);
  coming = false;
  await expect(card.locator('.thumb img')).toBeVisible();

  coming = true;
  await page.goto(`/#/video/${id}`);
  // It plays meanwhile, and what I'm doing there stays.
  await expect(page.getByTestId('player-video')).toBeVisible();
  await page.getByTestId('player-video').evaluate((v) => (v.dataset.same = 'yes'));
  const preview = page.locator(`video[src*="/media/${id}/preview"]`);
  await expect(preview).toHaveCount(0);
  await looksAgain();
  await expect(preview).toHaveCount(0);
  coming = false;
  await expect(preview).toBeVisible();
  await expect(page.getByTestId('player-video')).toHaveAttribute('data-same', 'yes');
  await expect(page.getByTestId('video-error')).toHaveCount(0);
});

test('CLP-4: the video page keeps still while the video loads, so "Move to trash" is not missed', async ({
  page,
  request,
}) => {
  const id = await importIntoInbox(request, unique('steady'));
  // Hold the video and its preview back, so the page is measured before the browser knows their size.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/media\/[^/]+\/(video|preview)\.mp4/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/#/video/${id}`);
  const player = page.getByTestId('player-video');
  const preview = page.locator('video[src*="/preview.mp4"]');
  const del = page.getByTestId('delete-video');
  await del.scrollIntoViewIfNeeded();
  const loaded = (v: typeof player) => v.evaluate((el: HTMLVideoElement) => el.readyState);
  expect(await loaded(player)).toBe(0);
  const measure = async () => ({
    player: (await player.boundingBox())!.height,
    preview: (await preview.boundingBox())!.height,
    del: (await del.boundingBox())!.y,
  });
  const before = await measure();

  release();
  await expect.poll(() => loaded(player)).toBeGreaterThanOrEqual(1);
  await expect.poll(() => loaded(preview)).toBeGreaterThanOrEqual(1);
  const after = await measure();
  expect(Math.abs(after.player - before.player)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.preview - before.preview)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.del - before.del)).toBeLessThanOrEqual(1);
});
