// Touch (PHN-3), in the iPhone (WebKit) and Pixel (Chrome) projects only. In Chrome the finger is a real touch sent
// through the DevTools protocol; Playwright's WebKit can only tap, so there a press is sent as touch pointer events.
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { expectNoHorizontalScroll, expectPlaying, importIntoInbox, unique } from './helpers.ts';

/** One finger on the screen. */
class Finger {
  private readonly page: Page;
  private readonly cdp: CDPSession | null;
  constructor(page: Page, cdp: CDPSession | null) {
    this.page = page;
    this.cdp = cdp;
  }

  static async on(page: Page, browserName: string): Promise<Finger> {
    return new Finger(
      page,
      browserName === 'chromium' ? await page.context().newCDPSession(page) : null,
    );
  }

  async down(x: number, y: number): Promise<void> {
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      return;
    }
    await this.pointer('pointerdown', x, y);
  }

  async move(x: number, y: number): Promise<void> {
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y }],
      });
      return;
    }
    await this.pointer('pointermove', x, y);
  }

  /**
   * Lifts the finger. With `thenClick` WebKit also gets the click a browser might send after a press that didn't
   * move (the worst case after a hold). Chrome decides for itself.
   */
  async up(x: number, y: number, thenClick = false): Promise<void> {
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    await this.pointer('pointerup', x, y);
    if (thenClick) await this.pointer('click', x, y);
  }

  private async pointer(type: string, x: number, y: number): Promise<void> {
    await this.page.evaluate(
      ({ type, x, y }) => {
        const w = window as unknown as { __fingerTarget?: Element | null };
        if (type === 'pointerdown') w.__fingerTarget = document.elementFromPoint(x, y);
        const el = w.__fingerTarget ?? document.elementFromPoint(x, y);
        const init = {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: x,
          clientY: y,
          pointerId: 41,
          pointerType: 'touch',
          isPrimary: true,
          buttons: type === 'pointerup' || type === 'click' ? 0 : 1,
        };
        el?.dispatchEvent(
          type === 'click' ? new MouseEvent('click', init) : new PointerEvent(type, init),
        );
      },
      { type, x, y },
    );
  }
}

async function center(l: Locator): Promise<{ x: number; y: number }> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

const video = (page: Page) => page.getByTestId('player-video');
const currentTime = (page: Page) => video(page).evaluate((v: HTMLVideoElement) => v.currentTime);
async function openReady(page: Page, id: string) {
  await page.goto(`/#/video/${id}`);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect
    .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThanOrEqual(2);
}

test('PHN-3.4, PHN-3.5, PHN-3.6, PHN-3.7: press and hold a thumbnail plays its preview; lifting stays, a tap opens the video', async ({
  page,
  request,
  browserName,
}) => {
  const name = unique('hold');
  const id = await importIntoInbox(request, name, 4);
  await page.goto('/#/');
  await page.getByTestId('search').fill(name);
  const card = page.locator(`[data-testid="video-card"][data-id="${id}"]`);
  await expect(card.locator('img')).toBeVisible();
  const preview = card.getByTestId('hover-preview');
  const p = await center(card.locator('.thumb'));
  const finger = await Finger.on(page, browserName);

  // Image dragging is off on cards. (The iPhone long-press menu, `-webkit-touch-callout`, only exists in iOS
  // Safari: it's checked in the iOS Simulator, see the manual checklist.)
  await expect(card.locator('img')).toHaveAttribute('draggable', 'false');

  // Holding plays the preview, muted and looping, until the finger lifts; lifting doesn't open the video.
  await finger.down(p.x, p.y);
  await page.waitForTimeout(150);
  await expect(preview).toHaveCount(0);
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty('muted', true);
  await expect(preview).toHaveJSProperty('loop', true);
  await finger.up(p.x, p.y, true);
  await expect(preview).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(new URL(page.url()).hash).toBe('#/');

  // Moving the finger (a scroll) before the hold drops it.
  await finger.down(p.x, p.y);
  await finger.move(p.x, p.y + 30);
  await page.waitForTimeout(700);
  await expect(preview).toHaveCount(0);
  await finger.up(p.x, p.y + 30);

  // A short tap opens the video as before.
  await card.locator('.thumb').tap();
  await expect(page).toHaveURL(new RegExp(`#/video/${id}$`));
});

test('PHN-3.1, PHN-3.2, PHN-3.3, PHN-3.9, PHN-3.10, PLY-3.3, PLY-5.2: large player controls, and every practice tool works by touch', async ({
  page,
  request,
}, info) => {
  if (info.project.name === 'iphone') {
    // iPhone Safari can't show a page element in full screen: the player fills the window instead.
    await page.addInitScript(() =>
      Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }),
    );
  }
  const id = await importIntoInbox(request, unique('touch'), 8);
  await openReady(page, id);
  const player = page.getByTestId('player');

  // Every player button and the speed menu are at least 44 × 44 px; the timeline is at least 32 px tall.
  const controls = player.locator('.controls button, .controls select');
  expect(await controls.count()).toBeGreaterThanOrEqual(12);
  for (const box of await controls.evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { w: r.width, h: r.height, what: e.textContent ?? e.tagName };
    }),
  )) {
    expect(box.w, box.what).toBeGreaterThanOrEqual(44);
    expect(box.h, box.what).toBeGreaterThanOrEqual(44);
  }
  expect((await page.getByTestId('timeline').boundingBox())!.height).toBeGreaterThanOrEqual(32);

  // Play and pause by tapping the button and the video.
  await page.getByTestId('play').tap();
  await expectPlaying(video(page));
  await video(page).tap();
  await expect(video(page)).toHaveJSProperty('paused', true);
  // It played a moment before pausing: back to the start, which the player shows, for the steps below.
  await video(page).evaluate((v: HTMLVideoElement) => (v.currentTime = 0));
  await expect(page.getByTestId('time')).toHaveText(/^0:00\.0 \//);

  // −5 s / +5 s and frame steps.
  await page.getByRole('button', { name: '+5 s' }).tap();
  await expect.poll(() => currentTime(page)).toBeGreaterThanOrEqual(4.9);
  await page.getByRole('button', { name: '−5 s' }).tap();
  await expect.poll(() => currentTime(page)).toBeLessThan(0.5);
  await page.getByTestId('frame-fwd').tap();
  await expect.poll(() => currentTime(page)).toBeGreaterThan(0);

  // Speed: Slower and Faster next to the menu.
  await page.getByTestId('slower').tap();
  await expect(page.getByTestId('speed')).toHaveValue('0.9');
  await page.getByTestId('faster').tap();
  await page.getByTestId('faster').tap();
  await expect(page.getByTestId('speed')).toHaveValue('1.1');
  expect(await video(page).evaluate((v: HTMLVideoElement) => v.playbackRate)).toBe(1.1);

  // Mirror, A and B, loop on and off.
  await page.getByTestId('mirror').tap();
  await expect(player).toHaveAttribute('data-mirrored', 'true');
  await video(page).evaluate((v: HTMLVideoElement) => (v.currentTime = 1));
  await page.getByTestId('set-a').tap();
  await video(page).evaluate((v: HTMLVideoElement) => (v.currentTime = 3));
  await page.getByTestId('set-b').tap();
  await expect(page.getByTestId('loop')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('loop').tap();
  await expect(page.getByTestId('loop')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('loop').tap();

  // A saved loop, and a marker at the current time; tapping them jumps.
  await page.getByTestId('loop-name').fill('Swing out');
  await page.getByTestId('save-loop').tap();
  await expect(page.getByTestId('loop-row')).toHaveCount(1);
  await video(page).evaluate((v: HTMLVideoElement) => (v.currentTime = 5));
  await page.getByTestId('add-marker').tap();
  await expect(page.getByTestId('marker-row')).toHaveCount(1);
  await video(page).evaluate((v: HTMLVideoElement) => (v.currentTime = 0));
  await page.getByTestId('marker-jump').tap();
  await expect.poll(() => currentTime(page)).toBeCloseTo(5, 0);
  await page.getByTestId('loop-row').getByRole('button').first().tap();
  await expect.poll(() => currentTime(page)).toBeCloseTo(1, 0);

  // Full screen, and back.
  await page.getByTestId('fullscreen').tap();
  if (info.project.name === 'iphone') {
    await expect(player).toHaveAttribute('data-fullscreen', 'window');
    const vp = page.viewportSize()!;
    const box = (await player.boundingBox())!;
    expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, vp.width, vp.height]);
    await expect(player).toHaveAttribute('data-mirrored', 'true');
    await page.getByTestId('mirror').tap();
    await expect(player).toHaveAttribute('data-mirrored', 'false');
    await page.getByRole('button', { name: 'Exit full screen' }).tap();
    await expect(player).toHaveAttribute('data-fullscreen', 'off');
    await page.getByTestId('fullscreen').tap();
    await expect(player).toHaveAttribute('data-fullscreen', 'window');
    await page.keyboard.press('Escape');
    await expect(player).toHaveAttribute('data-fullscreen', 'off');
  } else {
    await expect(player).toHaveAttribute('data-fullscreen', 'element');
    expect(await page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid'))).toBe(
      'player',
    );
    await page.getByRole('button', { name: 'Exit full screen' }).tap();
    await expect(player).toHaveAttribute('data-fullscreen', 'off');
  }
});

test('PHN-3.2: dragging the timeline with a finger seeks without scrolling the page', async ({
  page,
  request,
  browserName,
}) => {
  const id = await importIntoInbox(request, unique('drag'), 8);
  await openReady(page, id);
  const timeline = page.getByTestId('timeline');
  await timeline.scrollIntoViewIfNeeded();
  const box = (await timeline.boundingBox())!;
  const y = box.y + box.height / 2;
  const scrollBefore = await page.evaluate(() => window.scrollY);
  const finger = await Finger.on(page, browserName);
  await finger.down(box.x + box.width * 0.1, y);
  for (let i = 2; i <= 8; i++) await finger.move(box.x + box.width * (i / 10), y + i * 8);
  await finger.up(box.x + box.width * 0.8, y + 64);
  const duration = await video(page).evaluate((v: HTMLVideoElement) => v.duration);
  await expect.poll(() => currentTime(page)).toBeCloseTo(duration * 0.8, 0);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
});

test('PHN-3.11, PHN-3.12, PRC-1.3: the practice list reorders by touch, and phone screens fit 360 px', async ({
  page,
  request,
}) => {
  const ids = [
    await importIntoInbox(request, unique('prc1')),
    await importIntoInbox(request, unique('prc2')),
    await importIntoInbox(request, unique('prc3')),
  ];
  // Start from an empty practice list (other tests in this project's library may have added to it).
  for (const v of (await (await request.get('/api/practice')).json()) as { id: string }[])
    await request.delete(`/api/practice/${v.id}`);
  await request.post('/api/practice', { data: { ids } });
  await page.goto('/#/practice');
  const rows = page.getByTestId('practice-item');
  const order = () => rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  await expect.poll(order).toEqual(ids);
  await rows.nth(0).getByTestId('practice-down').tap();
  await expect.poll(order).toEqual([ids[1], ids[0], ids[2]]);
  await rows.nth(2).getByTestId('practice-top').tap();
  await expect.poll(order).toEqual([ids[2], ids[1], ids[0]]);
  await rows.nth(1).getByRole('button', { name: 'Move up' }).tap();
  await expect.poll(order).toEqual([ids[1], ids[2], ids[0]]);

  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of [
    '/#/',
    '/#/new',
    '/#/practice',
    `/#/video/${ids[0]}`,
    '/#/upload',
    '/#/settings',
  ]) {
    await page.goto(path);
    await expect(page.locator('main')).not.toBeEmpty();
    await page.waitForTimeout(150);
    await expectNoHorizontalScroll(page);
  }
});
