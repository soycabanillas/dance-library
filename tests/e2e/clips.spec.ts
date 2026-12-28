import { expect, test, type Page } from '@playwright/test';
import type { TrashItem, VideoPage } from '../../src/shared/types.ts';
import { addLinks, importIntoInbox, unique, waitForQueue } from './helpers.ts';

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

test('CLP-4.9: a file in the trash whose video has another file says why it cannot be restored', async ({
  page,
  request,
}) => {
  const [id] = await addLinks(request, ['https://www.youtube.com/watch?v=trashsecond'], 'download');
  expect((await request.post(`/api/videos/${id}/keep-link-only`)).ok()).toBe(true);
  expect((await request.post(`/api/videos/${id}/download`)).ok()).toBe(true);
  await waitForQueue(request);
  await page.goto('/#/trash');
  const item = page
    .getByTestId('trash-item')
    .filter({ has: page.getByTestId('trash-video-has-file') });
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
  await request.delete('/api/trash');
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
