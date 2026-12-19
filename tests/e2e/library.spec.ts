import { expect, test } from '@playwright/test';
import {
  addLinks,
  expectNoHorizontalScroll,
  importIntoInbox,
  unique,
  waitForQueue,
} from './helpers.ts';

test('ADD-1, LNK-1, LNK-2.4, LNK-3.1, LNK-3.2: add a link only from the Add page; it shows a link badge and opens in the browser', async ({
  page,
  request,
}) => {
  await page.goto('/#/add');
  await page
    .getByTestId('add-links')
    .fill('https://www.youtube.com/watch?v=chape2e0001\nnot a link');
  await page.getByTestId('mode-link').check();
  await page.getByTestId('add-submit').click();
  const results = page.getByTestId('add-results');
  await expect(results.locator('li[data-status="queued"]')).toHaveCount(1);
  await expect(results.locator('li[data-status="invalid"]')).toHaveCount(1);
  await waitForQueue(request);
  await page.goto('/#/');
  await page.getByTestId('search').fill('chape2e0001');
  const card = page.getByTestId('video-card').filter({ hasText: 'Fake video chape2e0001' });
  await expect(card).toBeVisible();
  await expect(card.locator('.badge.link')).toBeVisible();
  await card.click();
  await expect(page.getByTestId('linked-panel')).toBeVisible();
  await expect(page.getByTestId('open-in-browser')).toHaveAttribute(
    'href',
    'https://www.youtube.com/watch?v=chape2e0001',
  );
  await expect(
    page.getByTestId('marker-row').filter({ hasText: 'Outro' }).getByTestId('marker-link'),
  ).toHaveAttribute('href', 'https://www.youtube.com/watch?v=chape2e0001&t=1s');
  // Pasting the same video again reports it as already in the library.
  await page.goto('/#/add');
  await page.getByTestId('add-links').fill('https://youtu.be/chape2e0001');
  await page.getByTestId('add-submit').click();
  await expect(
    page.getByTestId('add-results').locator('li[data-status="duplicate"]'),
  ).toContainText('Fake video chape2e0001');
});

test('ADD-5, ADD-6: a phone video dropped in the Inbox is imported, then its original is confirmed and removed', async ({
  page,
  request,
}) => {
  const name = unique('phone');
  await importIntoInbox(request, name);
  await page.goto('/#/');
  await page.getByTestId('search').fill(name);
  await expect(page.getByTestId('video-card').filter({ hasText: name })).toBeVisible();
  await page.goto('/#/inbox');
  const row = page.getByTestId('original').filter({ hasText: `${name}.mp4` });
  await expect(row).toBeVisible();
  await row.getByTestId('confirm-one').click();
  await expect(row).toHaveCount(0);
});

test('ORG-2, BRW-2, BRW-3: categorize a video, then find it with filters and search', async ({
  page,
  request,
}) => {
  const [a, b] = await addLinks(
    request,
    ['https://www.youtube.com/watch?v=orge2e00001', 'https://www.youtube.com/watch?v=orge2e00002'],
    'link',
  );
  await page.goto(`/#/video/${a}`);
  const picker = page.getByTestId('category-picker');
  await picker.getByRole('button', { name: 'Balboa', exact: true }).click();
  await expect(picker.getByRole('button', { name: 'Balboa', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await picker.getByRole('button', { name: 'Performance', exact: true }).click();
  await expect(picker.getByRole('button', { name: 'Performance', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByTestId('tag-input').getByRole('textbox').fill('e2e-bal');
  await page.getByTestId('tag-input').getByRole('textbox').press('Enter');
  await expect(page.getByTestId('tag-input')).toContainText('e2e-bal');

  await page.goto('/#/');
  await page.getByTestId('search').fill('orge2e0000');
  await expect(page.getByTestId('video-card')).toHaveCount(2);
  // The filter panel starts open on wide screens and closed on narrow ones.
  if ((await page.getByTestId('toggle-filters').getAttribute('aria-pressed')) !== 'true')
    await page.getByTestId('toggle-filters').click();
  await page
    .getByTestId('filters')
    .getByRole('button', { name: /^Balboa/ })
    .click();
  await expect(page.getByTestId('video-card')).toHaveCount(1);
  await expect(page.locator(`[data-testid="video-card"][data-id="${a}"]`)).toBeVisible();
  // Within a group: Balboa OR Uncategorized.
  await page
    .getByTestId('filter-group-2')
    .getByRole('button', { name: /^Uncategorized/ })
    .click();
  await expect(page.getByTestId('video-card')).toHaveCount(2);
  await page.getByRole('button', { name: /Clear filters/ }).click();
  await page
    .getByTestId('filters')
    .getByRole('button', { name: /^e2e-bal/ })
    .click();
  await expect(page.getByTestId('video-card')).toHaveCount(1);
  await expect(page.locator(`[data-testid="video-card"][data-id="${b}"]`)).toHaveCount(0);
});

test('ORG-7: bulk edit several videos at once', async ({ page, request }) => {
  const ids = await addLinks(
    request,
    ['https://www.youtube.com/watch?v=bulke2e0001', 'https://www.youtube.com/watch?v=bulke2e0002'],
    'link',
  );
  await page.goto('/#/');
  await page.getByTestId('search').fill('bulke2e000');
  await expect(page.getByTestId('video-card')).toHaveCount(2);
  await page.getByTestId('select-mode').click();
  for (const id of ids)
    await page.locator(`[data-testid="video-card"][data-id="${id}"] .select-box`).check();
  await expect(page.getByTestId('bulk-bar')).toBeVisible();
  await page.getByTestId('bulk-tags').fill('bulk-e2e');
  await page.getByTestId('bulk-add-tags').click();
  await expect
    .poll(async () => {
      const r = await request.get(`/api/videos/${ids[1]}`);
      return ((await r.json()) as { tags: string[] }).tags;
    })
    .toEqual(['bulk-e2e']);
});

test('BRW-1: narrow phone-width screen: library, video page and menus fit without sideways scrolling', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const name = unique('narrow');
  const id = await importIntoInbox(request, name);
  for (const path of [
    '/#/',
    '/#/add',
    '/#/practice',
    '/#/queue',
    '/#/inbox',
    '/#/settings',
    '/#/categories',
    `/#/video/${id}`,
  ]) {
    await page.goto(path);
    await expect(page.locator('main')).not.toBeEmpty();
    await page.waitForTimeout(150);
    await expectNoHorizontalScroll(page);
  }
  await page.goto(`/#/video/${id}`);
  await expect(page.getByTestId('player')).toBeVisible();
  const box = await page.getByTestId('player-video').boundingBox();
  expect(box!.width).toBeLessThanOrEqual(375);
});
