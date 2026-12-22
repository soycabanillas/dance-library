import { expect, test, type Page } from '@playwright/test';
import type {
  CollectionItemsPage,
  CollectionsOverview,
  VideoDetail,
} from '../../src/shared/types.ts';
import { expectNoHorizontalScroll, waitForQueue } from './helpers.ts';

// The E2E server uses fake listing and download tools over a synthetic world (src/server/adapters/fakes/world.ts).
// The YouTube preview embed is intercepted, so no test talks to a real site.

const LINDY_PLAYLIST = 'https://www.youtube.com/playlist?list=PLfakelindybasics000000000000000';

const item = (page: Page, key: string) =>
  page.locator(`[data-testid="collection-item"][data-key="${key}"]`);

async function openCollection(page: Page, kind: string): Promise<void> {
  await page.goto('/#/collections');
  await page.locator(`[data-testid="collection-row"][data-kind="${kind}"] a`).first().click();
  await expect(page.getByTestId('collection-page')).toBeVisible();
}

async function collectionId(page: Page): Promise<number> {
  return Number(await page.getByTestId('collection-page').getAttribute('data-id'));
}

test('COL-2.2, COL-4.5, COL-4.6, COL-6.1, COL-6.4, COL-9.5, COL-11.1, COL-11.4, COL-11.5, COL-11.9, COL-11.10: open Liked videos, filter to Not in library, download some and add others as links', async ({
  page,
  request,
}) => {
  await page.goto('/#/collections');
  await expect(page.getByTestId('signin-panel')).toBeVisible();
  await expect(page.getByTestId('collections-youtube')).toContainText('Liked videos');
  await openCollection(page, 'liked');
  // First visit lists the collection (COL-9).
  await expect(page.getByTestId('collection-item')).toHaveCount(4);
  await expect(page.getByTestId('refresh-status')).toHaveAttribute('data-status', 'ok');
  for (const s of await page.getByTestId('item-status').allTextContents())
    expect(s).toBe('Not in library');

  await item(page, 'youtube:likedvid001').getByTestId('item-download').click();
  await item(page, 'youtube:likedvid002').getByTestId('item-link').click();
  await expect(item(page, 'youtube:likedvid001')).toHaveAttribute('data-status', 'downloaded', {
    timeout: 30_000,
  });
  await expect(item(page, 'youtube:likedvid002')).toHaveAttribute('data-status', 'linked');

  // Filter: only what is not in the library yet.
  await page.getByTestId('filter-not-in-library').click();
  await expect(page.getByTestId('collection-item')).toHaveCount(2);
  await expect(page.getByTestId('filter-not-in-library')).toHaveText('Not in library (2)');
  await page.getByTestId('select-mode').check();
  await item(page, 'youtube:chaplikes01').locator('.select-box').check();
  await page.getByTestId('link-selected').click();
  await expect(page.getByTestId('toast')).toContainText('Queued 1');
  await expect(page.getByTestId('filter-not-in-library')).toHaveText('Not in library (1)', {
    timeout: 30_000,
  });
  await expect(page.getByTestId('collection-item')).toHaveCount(1);

  // Download on a linked item upgrades it (no duplicate).
  await page.getByTestId('filter-all').click();
  await page.getByTestId('select-mode').uncheck();
  await item(page, 'youtube:likedvid002').getByTestId('item-download').click();
  await expect(item(page, 'youtube:likedvid002')).toHaveAttribute('data-status', 'downloaded', {
    timeout: 30_000,
  });
  await expect(item(page, 'youtube:chaplikes01')).toHaveAttribute('data-status', 'linked');
  await waitForQueue(request);
  const id = await collectionId(page);
  const items = (await (
    await request.get(`/api/collections/${id}/items`)
  ).json()) as CollectionItemsPage;
  const videoIds = items.items.map((i) => i.videoId).filter(Boolean);
  expect(new Set(videoIds).size).toBe(3);
  // Opening the item's video goes to the library video page.
  await item(page, 'youtube:likedvid001').getByTestId('item-video').click();
  await expect(page.getByTestId('player')).toBeVisible();
});

test('COL-2.4, COL-2.7, COL-6.1, COL-7.1, COL-7.2, COL-7.5: tag and categories are pre-filled on new videos and remembered for the collection', async ({
  page,
  request,
}) => {
  await page.goto('/#/collections');
  await page.getByTestId('collection-url').fill(LINDY_PLAYLIST);
  await page.getByTestId('collection-add').click();
  await expect(page.getByTestId('collection-title')).toHaveText('Lindy basics');
  await expect(page.getByTestId('collection-item')).toHaveCount(3);
  const prefill = page.getByTestId('prefill');
  await prefill.locator('summary').click();
  await page.getByTestId('prefill-tag').check();
  await prefill.getByTestId('category-picker').getByRole('button', { name: 'Lindy Hop' }).click();
  await page.getByTestId('prefill-remember').check();
  await page.getByTestId('download-all').click();
  await expect(page.getByTestId('toast')).toContainText('Queued 3');
  await expect(
    page.locator('[data-testid="collection-item"][data-status="downloaded"]'),
  ).toHaveCount(3, {
    timeout: 45_000,
  });
  const id = await collectionId(page);
  const items = (await (
    await request.get(`/api/collections/${id}/items`)
  ).json()) as CollectionItemsPage;
  for (const i of items.items) {
    const v = (await (await request.get(`/api/videos/${i.videoId}`)).json()) as VideoDetail;
    expect(v.tags).toEqual(['Lindy basics']);
    expect(v.categories.map((c) => c.path)).toContain('Swing › Lindy Hop');
  }
  // Remembered: the next visit starts with the same choices.
  await page.reload();
  await expect(page.getByTestId('prefill-tag')).toBeChecked();
  await expect(page.getByTestId('prefill-remember')).toBeChecked();
  await expect(
    page
      .getByTestId('prefill')
      .getByTestId('category-picker')
      .getByRole('button', { name: 'Lindy Hop' }),
  ).toHaveAttribute('aria-pressed', 'true');
  // Pasting the same playlist again opens the same collection.
  await page.goto('/#/collections');
  await page.getByTestId('collection-url').fill(`${LINDY_PLAYLIST}&si=again`);
  await page.getByTestId('collection-add').click();
  await expect(page.getByTestId('collection-page')).toHaveAttribute('data-id', String(id));
});

test('COL-8.1, COL-8.2, COL-8.3, COL-8.4, COL-8.10: link a channel to a teacher; existing and new videos from it get the teacher', async ({
  page,
  request,
}) => {
  await openCollection(page, 'playlist');
  await expect(page.getByTestId('collection-title')).toHaveText('Lindy basics');
  const panel = page.getByTestId('accounts-panel');
  await panel.locator('summary').click();
  const row = panel.getByTestId('account-row').filter({ hasText: 'Swing Teacher One' });
  await row.getByTestId('account-link').click();
  await row.getByTestId('account-teacher-name').fill('Teacher E2E');
  await expect(row.getByTestId('account-apply-existing')).toBeChecked();
  await expect(row).toContainText('Also add to 5 videos already in the library');
  await row.getByTestId('account-save').click();
  await expect(page.getByTestId('toast')).toContainText('Added to 5 videos');
  await expect(row.getByTestId('account-teacher')).toHaveText('Teacher: Teacher E2E');
  const id = await collectionId(page);
  const items = (await (
    await request.get(`/api/collections/${id}/items`)
  ).json()) as CollectionItemsPage;
  const v = (await (
    await request.get(`/api/videos/${items.items[0]!.videoId}`)
  ).json()) as VideoDetail;
  expect(v.categories.map((c) => c.path)).toContain('Teacher E2E');
  // New videos from the channel get it too, also from the Add page.
  await request.post('/api/add', {
    data: { text: 'https://www.youtube.com/watch?v=chanvideo01', mode: 'link' },
  });
  await waitForQueue(request);
  const found = (await (await request.get('/api/videos?q=Channel%20video%201')).json()) as {
    items: { id: string }[];
  };
  const nv = (await (await request.get(`/api/videos/${found.items[0]!.id}`)).json()) as VideoDetail;
  expect(nv.categories.map((c) => c.path)).toEqual(['Teacher E2E']);
  // Settings › Collections lists the link.
  await page.goto('/#/settings');
  await expect(page.getByTestId('account-links')).toContainText('Swing Teacher One → Teacher E2E');
});

test('COL-3.1, COL-3.10, COL-3.12, COL-3.14, COL-4.4, COL-5.2: Instagram Saved lists each video of a post on its own; posts open on Instagram', async ({
  page,
}) => {
  await openCollection(page, 'saved');
  await expect(page.getByTestId('collection-item')).toHaveCount(4);
  const slide = item(page, 'instagram:IgSlideCAR3');
  await expect(slide).toContainText('3/3');
  await expect(slide.getByTestId('item-open')).toHaveAttribute(
    'href',
    'https://www.instagram.com/p/IgPostCAR01/?img_index=3',
  );
  await expect(slide.getByTestId('item-open')).toHaveAttribute('target', '_blank');
  await expect(item(page, 'instagram:IgReelBBB02')).toContainText('Video by @social_dancer');
  await slide.getByTestId('item-download').click();
  await expect(slide).toHaveAttribute('data-status', 'downloaded', { timeout: 30_000 });
  await expect(item(page, 'instagram:IgSlideCAR1')).toHaveAttribute(
    'data-status',
    'not-in-library',
  );
});

test('COL-9.7, COL-10.5, COL-10.10, COL-10.11, COL-10.12, COL-10.14: a verification challenge stops all Instagram work, with a banner on Collections and Queue', async ({
  page,
  request,
}) => {
  await page.goto('/#/collections');
  await page.getByTestId('collection-url').fill('https://www.instagram.com/challenge_me/');
  await page.getByTestId('collection-add').click();
  await expect(page.getByTestId('collection-page')).toBeVisible();
  await expect(page.getByTestId('refresh-status')).toHaveAttribute('data-status', 'challenge', {
    timeout: 15_000,
  });
  await expect(page.getByTestId('ig-stop')).toBeVisible();
  await expect(page.getByTestId('ig-stop')).toHaveAttribute('data-kind', 'challenge');
  await expect(page.getByTestId('collection-refresh')).toBeDisabled();
  // What was listed before the stop is kept.
  await expect(page.getByTestId('collection-item')).toHaveCount(1);
  await page.goto('/#/queue');
  await expect(page.getByTestId('ig-stop')).toContainText('verify your account');
  await page.goto('/#/collections');
  await expect(page.getByTestId('ig-stop')).toBeVisible();
  // Instagram refreshes are refused while stopped; YouTube is not affected.
  const overview = (await (await request.get('/api/collections')).json()) as CollectionsOverview;
  const saved = overview.collections.find((c) => c.kind === 'saved')!;
  expect((await request.post(`/api/collections/${saved.id}/refresh`)).status()).toBe(409);
  const liked = overview.collections.find((c) => c.kind === 'liked')!;
  expect((await request.post(`/api/collections/${liked.id}/refresh`)).ok()).toBe(true);
  await page.getByTestId('ig-resume').click();
  await expect(page.getByTestId('ig-stop')).toHaveCount(0);
  await waitForQueue(request);
});

test('COL-4, COL-5.1: phone width: collection pages fit; a YouTube preview plays in the app', async ({
  page,
}) => {
  await page.route('https://www.youtube-nocookie.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html><body>preview</body></html>' }),
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/#/collections');
  await expect(page.getByTestId('collections-youtube')).toBeVisible();
  await expectNoHorizontalScroll(page);
  await openCollection(page, 'liked');
  await expect(page.getByTestId('collection-item')).toHaveCount(4);
  await page.getByTestId('prefill').locator('summary').click();
  await page.getByTestId('accounts-panel').locator('summary').click();
  await page.getByTestId('select-mode').check();
  await item(page, 'youtube:likedvid003').locator('.select-box').check();
  await expect(page.getByTestId('collection-bulk')).toBeVisible();
  await page.waitForTimeout(150);
  await expectNoHorizontalScroll(page);
  await page.getByTestId('select-mode').uncheck();
  await item(page, 'youtube:likedvid003').getByTestId('item-preview').click();
  await expect(page.getByTestId('preview-frame')).toHaveAttribute(
    'src',
    'https://www.youtube-nocookie.com/embed/likedvid003?autoplay=1',
  );
  const box = await page.getByTestId('preview-frame').boundingBox();
  expect(box!.width).toBeLessThanOrEqual(375);
  await page.getByTestId('preview-close').click();
  await expect(page.getByTestId('preview-dialog')).toHaveCount(0);
  for (const path of ['/#/queue', '/#/settings']) {
    await page.goto(path);
    await page.waitForTimeout(150);
    await expectNoHorizontalScroll(page);
  }
});
