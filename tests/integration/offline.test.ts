// Keep offline marks and the list phones sync from (OFF-2).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OfflineList } from '../../src/shared/offline.ts';
import type { Settings, VideoDetail } from '../../src/shared/types.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { makeVideo } from '../helpers/fixtures.ts';

const open: Harness[] = [];
async function harness(): Promise<Harness> {
  const h = await createHarness();
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** A downloaded, ready video with a file, thumbnail and preview. */
const local = (h: Harness, title: string, size = 1000) =>
  makeVideo(h, title, {
    kind: 'local',
    status: 'ready',
    has_file: 1,
    file_size: size,
    thumb_version: 1,
    preview_version: 2,
  });

describe('offline marks', () => {
  it('OFF-2.1, OFF-2.2, OFF-2.3: Keep offline is saved on the Mac; linked videos are refused alone and skipped in bulk', async () => {
    const h = await harness();
    const a = local(h, 'Swing out');
    const b = local(h, 'Tuck turn');
    const linked = makeVideo(h, 'A link');
    expect((await h.api<VideoDetail>('GET', `/api/videos/${a}`)).keepOffline).toBe(false);
    const d = await h.api<VideoDetail>('PUT', `/api/videos/${a}/offline`, { keep: true });
    expect(d.keepOffline).toBe(true);
    await h.api('PUT', `/api/videos/${linked}/offline`, { keep: true }, 400);
    // The linked video is skipped, so it isn't counted either (#44).
    const bulk = { ids: [b, linked], keepOffline: true };
    expect((await h.api<{ updated: number }>('POST', '/api/videos/bulk', bulk)).updated).toBe(1);
    expect((await h.api<VideoDetail>('GET', `/api/videos/${b}`)).keepOffline).toBe(true);
    expect((await h.api<VideoDetail>('GET', `/api/videos/${linked}`)).keepOffline).toBe(false);
    await h.api('POST', '/api/videos/bulk', { ids: [a, b], keepOffline: false });
    expect((await h.api<OfflineList>('GET', '/api/offline')).items).toEqual([]);
  });

  it('OFF-2.3, OFF-2.6, OFF-2.7, OFF-2.8, OFF-2.9: GET /api/offline lists marked videos and the first N of the practice list, with reason, size and URLs', async () => {
    const h = await harness();
    const p1 = local(h, 'Practice one', 111);
    const link = makeVideo(h, 'Practice link');
    const p3 = local(h, 'Practice three', 333);
    const p4 = local(h, 'Practice four', 444);
    const marked = local(h, 'Marked', 555);
    const notReady = local(h, 'Still shrinking');
    h.ctx.db.run("UPDATE videos SET status = 'processing' WHERE id = ?", notReady);
    await h.api('POST', '/api/practice', { ids: [p1, link, p3, p4] });
    await h.api('POST', '/api/videos/bulk', { ids: [marked, p3, notReady], keepOffline: true });
    await h.api('PATCH', '/api/settings', { offlinePracticeTopN: 3 });

    const list = await h.api<OfflineList>('GET', '/api/offline');
    expect(list.practiceTopN).toBe(3);
    expect(list.items.map((i) => [i.title, i.reason, i.practicePosition, i.size])).toEqual([
      ['Practice one', 'practice', 1, 111],
      ['Practice three', 'both', 3, 333],
      ['Marked', 'marked', null, 555],
    ]);
    expect(list.items[0]).toMatchObject({
      videoUrl: `/media/${p1}/video.mp4?v=111`,
      thumbUrl: `/media/${p1}/thumb.jpg?v=1`,
      previewUrl: `/media/${p1}/preview.mp4?v=2`,
    });

    // Moving a video to the top brings it into the automatic set and pushes "Practice three" out of it (it stays,
    // as a marked video, sorted by title); trashing removes a video.
    await h.api('POST', `/api/practice/${p4}/top`);
    expect(
      (await h.api<OfflineList>('GET', '/api/offline')).items.map((i) => [i.title, i.reason]),
    ).toEqual([
      ['Practice four', 'practice'],
      ['Practice one', 'practice'],
      ['Marked', 'marked'],
      ['Practice three', 'marked'],
    ]);
    await h.api('DELETE', `/api/videos/${marked}`);
    await h.api('PATCH', '/api/settings', { offlinePracticeTopN: 0 });
    expect((await h.api<OfflineList>('GET', '/api/offline')).items.map((i) => i.title)).toEqual([
      'Practice three',
    ]);
    const s = await h.api<Settings>('GET', '/api/settings');
    expect(s.offlinePracticeTopN).toBe(0);
    await h.api('PATCH', '/api/settings', { offlinePracticeTopN: 101 }, 400);
  });

  it('OFF-2.5: a marked video that is still being processed is kept once it is ready', async () => {
    const h = await harness();
    const v = local(h, 'Still shrinking');
    h.ctx.db.run("UPDATE videos SET status = 'processing' WHERE id = ?", v);
    const d = await h.api<VideoDetail>('PUT', `/api/videos/${v}/offline`, { keep: true });
    expect(d.keepOffline).toBe(true);
    expect((await h.api<OfflineList>('GET', '/api/offline')).items).toEqual([]);
    h.ctx.db.run("UPDATE videos SET status = 'ready' WHERE id = ?", v);
    expect(
      (await h.api<OfflineList>('GET', '/api/offline')).items.map((i) => [i.title, i.reason]),
    ).toEqual([['Still shrinking', 'marked']]);
  });

  it('OFF-2.7: N is 10 until it is changed: the first 10 of the practice list are kept', async () => {
    const h = await harness();
    const ids = Array.from({ length: 11 }, (_, i) => local(h, `Practice ${i + 1}`));
    await h.api('POST', '/api/practice', { ids });
    expect((await h.api<Settings>('GET', '/api/settings')).offlinePracticeTopN).toBe(10);
    const list = await h.api<OfflineList>('GET', '/api/offline');
    expect(list.practiceTopN).toBe(10);
    expect(list.items.map((i) => [i.practicePosition, i.reason])).toEqual(
      Array.from({ length: 10 }, (_, i) => [i + 1, 'practice']),
    );
  });
});

describe("the app's files", () => {
  it('OFF-1.13, OFF-1.14: a missing app file is 404, never the page, so a phone never stores a broken app', async () => {
    const client = mkdtempSync(join(tmpdir(), 'dl-client-'));
    mkdirSync(join(client, 'assets'));
    writeFileSync(
      join(client, 'index.html'),
      '<!doctype html><script src="/assets/a.js"></script>',
    );
    writeFileSync(join(client, 'assets', 'a.js'), 'console.log(1)');
    try {
      const h = await createHarness({ config: { clientDir: client } });
      open.push(h);
      const app = await h.app();
      const get = (url: string) =>
        app.inject({ method: 'GET', url, headers: { host: 'localhost:4747' } });
      expect((await get('/')).body).toContain('/assets/a.js');
      expect((await get('/assets/a.js')).headers['content-type']).toMatch(/javascript/);
      // Rebuilt while running: the new file isn't known yet, and an old one is gone.
      writeFileSync(join(client, 'assets', 'b.js'), 'console.log(2)');
      for (const url of ['/assets/b.js', '/assets/old-123.css', '/icons/gone.png', '/sw.js?v=2']) {
        const res = await get(url);
        expect(res.statusCode, url).toBe(404);
        expect(res.body, url).not.toContain('<script');
      }
      // Anything else still opens the app.
      const page = await get('/settings');
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('/assets/a.js');
    } finally {
      rmSync(client, { recursive: true, force: true });
    }
  });
});
