// Shared helpers for the Playwright specs. The E2E server uses a temp library (see server.ts).
import { join } from 'node:path';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import type { AddResultItem, QueueState, VideoPage } from '../../src/shared/types.ts';

/** Waits until no job is queued or running. */
export async function waitForQueue(request: APIRequestContext, timeoutMs = 30_000): Promise<void> {
  await expect
    .poll(
      async () => {
        const s = (await (await request.get('/api/jobs')).json()) as QueueState;
        return s.jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;
      },
      { timeout: timeoutMs },
    )
    .toBe(0);
}

/** Adds links through the API and waits for the queue. Returns the created video IDs (newest first). */
export async function addLinks(
  request: APIRequestContext,
  urls: string[],
  mode: 'download' | 'link',
): Promise<string[]> {
  const res = await request.post('/api/add', { data: { text: urls.join('\n'), mode } });
  const { results } = (await res.json()) as { results: AddResultItem[] };
  expect(results.every((r) => r.status === 'queued')).toBe(true);
  await waitForQueue(request);
  const ids: string[] = [];
  for (const url of urls) {
    const v = url.match(/v=([\w-]{11})|youtu\.be\/([\w-]{11})/);
    const q = v ? (v[1] ?? v[2])! : url;
    const page = (await (
      await request.get(`/api/videos?q=${encodeURIComponent(q)}`)
    ).json()) as VideoPage;
    ids.push(page.items[0]!.id);
  }
  return ids;
}

/** Drops a generated video into the Inbox and waits for it to be imported and shrunk. */
export async function importIntoInbox(
  request: APIRequestContext,
  name: string,
  seconds = 3,
): Promise<string> {
  const { inboxPath } = (await (await request.get('/api/originals')).json()) as {
    inboxPath: string;
  };
  await makeTestVideo(join(inboxPath, `${name}.mp4`), {
    seconds,
    width: 640,
    height: 360,
    tag: name,
  });
  await expect
    .poll(
      async () =>
        (
          (await (
            await request.get(`/api/videos?q=${encodeURIComponent(name)}`)
          ).json()) as VideoPage
        ).items[0]?.status,
      { timeout: 30_000 },
    )
    .toBe('ready');
  const page = (await (
    await request.get(`/api/videos?q=${encodeURIComponent(name)}`)
  ).json()) as VideoPage;
  return page.items[0]!.id;
}

/**
 * How far the playhead must be past its last jump before a test pauses the video, in seconds. WebKit on Linux
 * (GStreamer) plays on by itself when a pause arrives while a jump is finishing: it reports the end of the jump as
 * "playing", and the video element starts again without any `play()` from the page. A bare `<video>` does it too;
 * WebKit on the Mac doesn't (issue 107). The jump can be one nobody asked for: there, the first play after a speed
 * change starts with one.
 */
export const PAST_JUMP = 0.25;

/**
 * Waits until a video really plays: not paused, and its playhead `PAST_JUMP` past where it started or last jumped
 * back to. `paused` turns false as soon as `play()` is called, while the browser may still be starting playback.
 * A test that pauses right after playing waits for this first, then pauses once: a pause that gets lost must fail.
 */
export async function expectPlaying(video: Locator): Promise<void> {
  await expect(video).toHaveJSProperty('paused', false);
  const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);
  let last = await time();
  let from = last;
  await expect
    .poll(
      async () => {
        const now = await time();
        if (now < last) from = now; // an A/B loop sent it back
        last = now;
        return now - from;
      },
      { intervals: [50] },
    )
    .toBeGreaterThanOrEqual(PAST_JUMP);
}

/** Fails the test if the page scrolls sideways (narrow screens). */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const { overflow, culprits } = await page.evaluate(() => {
    const w = window.innerWidth;
    const wide = [...document.querySelectorAll('body *')]
      .filter((el) => {
        if (el.getBoundingClientRect().right <= w + 1) return false;
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(p).overflowX)) return false;
        }
        return true;
      })
      .slice(0, 5)
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}.${el.className}[${el.getAttribute('data-testid') ?? ''}]`,
      );
    return { overflow: document.documentElement.scrollWidth - w, culprits: wide };
  });
  expect(overflow, `${page.url()} too wide: ${culprits.join(', ')}`).toBeLessThanOrEqual(1);
}

export const unique = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
