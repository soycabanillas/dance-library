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
 * Waits until a video really plays: not paused, and its playhead moving forward, also after an A/B loop sent it back.
 * `paused` turns false as soon as `play()` is called, while the browser may still be starting playback. WebKit on
 * Linux (GStreamer) can lose a pause sent in that moment and play on, so a test that pauses right after playing
 * waits for this first.
 */
export async function expectPlaying(video: Locator): Promise<void> {
  await expect(video).toHaveJSProperty('paused', false);
  // Forward between two looks: a lone jump back (a seek) isn't playing, and after one it moves forward again.
  let last = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect
    .poll(async () => {
      const now = await video.evaluate((v: HTMLVideoElement) => v.currentTime);
      const forward = now > last;
      last = now;
      return forward;
    })
    .toBe(true);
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
