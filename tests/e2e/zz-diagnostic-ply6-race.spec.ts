// TEMPORARY diagnostic for the flaky "PLY-4, PLY-6" WebKit test on Linux CI. Removed before the merge gate.
// Presses Space then K many times, right after a seek, and records whether the pause holds and which media
// events fired. Variants: speed 1 or 0.9 (set with "["), mirror on or off, and K at once or once the playhead moves.
import { expect, test, type Page } from '@playwright/test';
import { importIntoInbox, unique } from './helpers.ts';

const video = (page: Page) => page.getByTestId('player-video');
const state = (page: Page) =>
  video(page).evaluate((v: HTMLVideoElement) => ({
    paused: v.paused,
    t: v.currentTime,
    rs: v.readyState,
    rate: v.playbackRate,
  }));

const ROUNDS = 24;
const DELAYS_AFTER_SEEK = [0, 50, 100, 150];
const VARIANTS = [
  { slower: false, mirror: false, waitForPlayback: false },
  { slower: true, mirror: false, waitForPlayback: false },
  { slower: true, mirror: true, waitForPlayback: false },
  { slower: true, mirror: true, waitForPlayback: true },
];

for (const { slower, mirror, waitForPlayback } of VARIANTS) {
  const name = `speed ${slower ? '0.9' : '1'}, mirror ${mirror ? 'on' : 'off'}, K ${waitForPlayback ? 'once the playhead moves' : 'at once'}`;
  test(`PLY-6: diagnostic, Space then K: ${name}`, async ({ page, request }) => {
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
    if (mirror) await page.keyboard.press('m');
    if (slower) await page.keyboard.press('[');
    expect((await state(page)).rate).toBe(slower ? 0.9 : 1);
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
      `[ply6-race ${test.info().project.name} ${name}] ${failures.length}/${ROUNDS} failed\n${failures.join('\n')}`,
    );
    expect(failures).toEqual([]);
  });
}
