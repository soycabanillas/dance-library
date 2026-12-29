import { expect, test, type Page } from '@playwright/test';
import { addLinks, expectPlaying, importIntoInbox, PAST_JUMP, unique } from './helpers.ts';

const video = (page: Page) => page.getByTestId('player-video');
const currentTime = (page: Page) => video(page).evaluate((v: HTMLVideoElement) => v.currentTime);
const setTime = (page: Page, t: number) =>
  video(page).evaluate((v: HTMLVideoElement, to) => {
    v.currentTime = to;
  }, t);
async function openReady(page: Page, id: string) {
  await page.goto(`/#/video/${id}`);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2);
}
/** Moves focus out of text fields so shortcuts apply. */
const blur = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test('PLY-1.1, PLY-2.2, PLY-5: mirror, speed with pitch kept, and frame step', async ({
  page,
  request,
}) => {
  const id = await importIntoInbox(request, unique('tools'), 4);
  await openReady(page, id);
  await page.getByTestId('mirror').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-mirrored', 'true');
  const transform = await video(page).evaluate((v) => getComputedStyle(v).transform);
  expect(transform).toMatch(/^matrix\(-1, 0, 0, 1/);
  await page.getByTestId('mirror').click();
  await expect(page.getByTestId('player')).toHaveAttribute('data-mirrored', 'false');

  await page.getByTestId('speed').selectOption('0.5');
  expect(
    await video(page).evaluate((v: HTMLVideoElement) => [v.playbackRate, v.preservesPitch]),
  ).toEqual([0.5, true]);

  await setTime(page, 1);
  await page.getByTestId('frame-fwd').click();
  await expect.poll(() => currentTime(page)).toBeCloseTo(1.04, 2);
  await page.getByTestId('frame-back').click();
  await page.getByTestId('frame-back').click();
  await expect.poll(() => currentTime(page)).toBeCloseTo(0.96, 2);
  await expect(video(page)).toHaveJSProperty('paused', true);
  await expect(
    page.getByTestId('player').getByRole('button', { name: /Full screen/ }),
  ).toBeVisible();
});

test('PLY-3: an A/B loop jumps back to A and can be saved', async ({ page, request }) => {
  const id = await importIntoInbox(request, unique('loop'), 6);
  await openReady(page, id);
  await setTime(page, 1);
  await page.getByTestId('set-a').click();
  await setTime(page, 2);
  await page.getByTestId('set-b').click();
  await expect(page.getByTestId('loop')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('loop-range')).toBeVisible();
  await setTime(page, 1.6);
  await page.getByTestId('play').click();
  const seen: number[] = [];
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(150);
    seen.push(await currentTime(page));
  }
  expect(Math.max(...seen)).toBeLessThan(2.3);
  expect(Math.min(...seen.slice(3))).toBeLessThan(1.6); // went back to A at least once
  // Pause in the middle of the loop, away from the jump back to A (PAST_JUMP says why).
  await expect
    .poll(
      async () => {
        const t = await currentTime(page);
        return t >= 1 + PAST_JUMP && t <= 1.5;
      },
      { intervals: [50] },
    )
    .toBe(true);
  await page.getByTestId('play').click();
  await expect(video(page)).toHaveJSProperty('paused', true);
  await page.getByTestId('loop-name').fill('Swingout');
  await page.getByTestId('save-loop').click();
  await expect(page.getByTestId('loop-row')).toContainText('Swingout');
});

test('PLY-4.1, PLY-4.2, PLY-6.1, PLY-6.2: markers on the timeline and keyboard shortcuts', async ({
  page,
  request,
}) => {
  const id = await importIntoInbox(request, unique('marks'), 6);
  await openReady(page, id);
  await setTime(page, 2);
  await page.getByTestId('marker-label').fill('step-step');
  await page.getByTestId('add-marker').click();
  const row = page.getByTestId('marker-row').filter({ hasText: 'step-step' });
  await expect(row).toContainText('0:02.0');
  await expect(page.getByTestId('marker-tick')).toHaveCount(1);
  await setTime(page, 4.5);
  await row.getByTestId('marker-jump').click();
  await expect.poll(() => currentTime(page)).toBeCloseTo(2, 1);

  await blur(page);
  await page.keyboard.press('m');
  await expect(page.getByTestId('player')).toHaveAttribute('data-mirrored', 'true');
  await page.keyboard.press(']');
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.playbackRate)).toBe(1.1);
  await page.keyboard.press('[');
  await page.keyboard.press('[');
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.playbackRate)).toBe(0.9);
  await setTime(page, 0.5);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => currentTime(page)).toBeCloseTo(5.5, 1);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => currentTime(page)).toBeCloseTo(0.5, 1);
  await page.keyboard.press('.');
  await expect.poll(() => currentTime(page)).toBeCloseTo(0.54, 2);
  await page.keyboard.press('a');
  await setTime(page, 1.5);
  await page.keyboard.press('b');
  await expect(page.getByTestId('loop')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('l');
  await expect(page.getByTestId('loop')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press(' ');
  await expectPlaying(video(page));
  await page.keyboard.press('k');
  await expect(video(page)).toHaveJSProperty('paused', true);
  // Typing in a text field does not trigger shortcuts.
  await page.getByTestId('marker-label').fill('');
  await page.getByTestId('marker-label').press('m');
  await expect(page.getByTestId('player')).toHaveAttribute('data-mirrored', 'true');
  await expect(page.getByTestId('marker-label')).toHaveValue('m');
});

test('THM-1.2, THM-1.3, THM-2.1, THM-2.2, PHN-3.8: use a frame or one of 12 as thumbnail; cards play the preview on hover', async ({
  page,
  request,
}) => {
  const name = unique('thumbs');
  const id = await importIntoInbox(request, name, 4);
  await openReady(page, id);
  await setTime(page, 3);
  await page.getByTestId('use-frame').click();
  await expect(page.locator('.toast')).toContainText('Thumbnail updated');
  await expect
    .poll(
      async () =>
        ((await (await request.get(`/api/videos/${id}`)).json()) as { thumbTimeMs: number })
          .thumbTimeMs,
    )
    .toBe(3000);
  await page.getByTestId('choose-frames').click();
  await expect(page.getByTestId('frames').locator('img')).toHaveCount(12);
  await page.getByTestId('frames').locator('button').nth(2).click();
  await expect(page.getByTestId('frames')).toHaveCount(0);

  await page.goto('/#/');
  await page.getByTestId('search').fill(name);
  const card = page.locator(`[data-testid="video-card"][data-id="${id}"]`);
  await expect(card.locator('img')).toBeVisible();
  await card.hover();
  const preview = card.getByTestId('hover-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty('muted', true);
  await expect(preview).toHaveJSProperty('loop', true);
});

test('PRC-1.1, PRC-1.3, PRC-2.1, PRC-2.2, PRC-2.3: build the practice list, reorder it and play through it', async ({
  page,
  request,
}) => {
  const a = await importIntoInbox(request, unique('prcA'));
  const b = await importIntoInbox(request, unique('prcB'));
  const [c] = await addLinks(
    request,
    [`https://www.youtube.com/watch?v=prce2e${Date.now().toString().slice(-5)}`],
    'link',
  );
  // Start from an empty list.
  for (const v of (await (await request.get('/api/practice')).json()) as { id: string }[])
    await request.delete(`/api/practice/${v.id}`);

  await page.goto(`/#/video/${a}`);
  await page.getByTestId('practice-add').click();
  await expect(page.getByTestId('practice-remove')).toBeVisible();
  await request.post('/api/practice', { data: { ids: [b, c] } });

  await page.goto('/#/practice');
  const items = page.getByTestId('practice-item');
  await expect(items).toHaveCount(3);
  const order = () => items.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  expect(await order()).toEqual([a, b, c]);
  await items.nth(2).getByTestId('practice-top').click();
  await expect.poll(order).toEqual([c, a, b]);
  await items.nth(0).getByTestId('practice-down').click();
  await expect.poll(order).toEqual([a, c, b]);
  await items.nth(2).dragTo(items.nth(0));
  await expect.poll(order).toEqual([b, a, c]);

  await page.getByTestId('practice-play').click();
  await expect(page).toHaveURL(new RegExp(`#/video/${b}\\?practice=1$`));
  await expect(page.getByTestId('practice-prev')).toBeDisabled();
  await expect(page.getByTestId('player')).toBeVisible();
  await page.getByTestId('practice-next').click();
  await expect(page).toHaveURL(new RegExp(`#/video/${a}\\?practice=1$`));
  await page.getByTestId('practice-next').click();
  await expect(page).toHaveURL(new RegExp(`#/video/${c}\\?practice=1$`));
  await expect(page.getByTestId('linked-panel')).toBeVisible();
  await expect(page.getByTestId('practice-next')).toBeDisabled();
  await page.getByTestId('practice-prev').click();
  await expect(page).toHaveURL(new RegExp(`#/video/${a}\\?practice=1$`));
});
