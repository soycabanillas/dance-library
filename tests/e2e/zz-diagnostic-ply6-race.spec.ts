// TEMPORARY diagnostic for the flaky "PLY-4, PLY-6" WebKit test on Linux CI. Removed before the merge gate.
// Presses Space then K many times, right after a seek, and records whether the pause holds and which media
// events fired. Variant "at once" does what player.spec.ts did; "once the playhead moves" waits for real playback.
import { expect, test, type Page } from '@playwright/test';
import { importIntoInbox, unique } from './helpers.ts';

const video = (page: Page) => page.getByTestId('player-video');
const state = (page: Page) =>
  video(page).evaluate((v: HTMLVideoElement) => ({
    paused: v.paused,
    t: v.currentTime,
    rs: v.readyState,
  }));

const ROUNDS = 24;
const DELAYS_AFTER_SEEK = [0, 50, 100, 150];

for (const waitForPlayback of [false, true]) {
  test(`PLY-6: diagnostic, K right after Space ${waitForPlayback ? 'once the playhead moves' : 'at once'}`, async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const id = await importIntoInbox(request, unique('race'), 6);
    await page.goto(`/#/video/${id}`);
    await expect
      .poll(() => video(page).evaluate((v: HTMLVideoElement) => v.readyState))
      .toBeGreaterThanOrEqual(2);
    await video(page).evaluate((v: HTMLVideoElement) => {
      const w = window as unknown as { ev: string[]; t0: number };
      w.ev = [];
      w.t0 = performance.now();
      for (const type of ['play', 'playing', 'pause', 'seeking', 'seeked', 'waiting', 'ended'])
        v.addEventListener(type, () =>
          w.ev.push(
            `${type}@${Math.round(performance.now() - w.t0)}ms t=${v.currentTime.toFixed(3)}`,
          ),
        );
    });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const failures: string[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      await video(page).evaluate((v: HTMLVideoElement) => {
        v.pause();
        v.currentTime = 1.5;
      });
      const delay = DELAYS_AFTER_SEEK[i % DELAYS_AFTER_SEEK.length]!;
      if (delay) await page.waitForTimeout(delay);
      await page.evaluate(() => {
        const w = window as unknown as { ev: string[]; t0: number };
        w.ev = [];
        w.t0 = performance.now();
      });
      await page.keyboard.press(' ');
      await expect(video(page)).toHaveJSProperty('paused', false);
      const atSpace = await state(page);
      if (waitForPlayback)
        await expect.poll(async () => (await state(page)).t).toBeGreaterThan(atSpace.t);
      const atK = await state(page);
      await page.keyboard.press('k');
      const held = await expect(video(page))
        .toHaveJSProperty('paused', true, { timeout: 2000 })
        .then(
          () => true,
          () => false,
        );
      const after = await state(page);
      const events = await page.evaluate(() => (window as unknown as { ev: string[] }).ev);
      if (!held)
        failures.push(
          `round ${i} (seek +${delay}ms): at K t=${atK.t.toFixed(4)} rs=${atK.rs}; 2 s later paused=${after.paused} t=${after.t.toFixed(3)}; events ${events.join(', ')}`,
        );
    }
    console.log(
      `[ply6-race ${test.info().project.name} wait=${waitForPlayback}] ${failures.length}/${ROUNDS} failed\n${failures.join('\n')}`,
    );
    expect(failures).toEqual([]);
  });
}
