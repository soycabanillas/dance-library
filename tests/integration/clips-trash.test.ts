import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import type { TrashItem, VideoCard, VideoDetail, VideoPage } from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';
import { makeVideo, V } from '../helpers/fixtures.ts';
import { streams } from '../helpers/media.ts';

let h: Harness;
afterEach(async () => {
  await h.close();
});

const detail = (id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const trash = () => h.api<TrashItem[]>('GET', '/api/trash');

/** A 6 s local video with metadata, markers and loops, ready to cut. */
async function prepared(): Promise<string> {
  const id = await importTestVideo(h, 'Social', { seconds: 6, fps: 25 });
  await h.api('PATCH', `/api/videos/${id}`, {
    title: 'Social night',
    notes: 'great dance',
    songTitle: 'Jumpin',
    songArtist: 'Chick Webb',
    recordedAt: '2025-08-01',
  });
  await h.api('PUT', `/api/videos/${id}/categories`, { valueIds: [V.lindy, V.social] });
  await h.api('PUT', `/api/videos/${id}/tags`, { tags: ['herrang'] });
  await h.api('POST', `/api/videos/${id}/markers`, { timeMs: 1500, label: 'in part 1' });
  await h.api('POST', `/api/videos/${id}/markers`, { timeMs: 3500, label: 'in part 2' });
  await h.api('POST', `/api/videos/${id}/markers`, { timeMs: 5800, label: 'after' });
  await h.api('POST', `/api/videos/${id}/loops`, { name: 'L', startMs: 3200, endMs: 3800 });
  return id;
}

describe('cutting clips', () => {
  it('CLP-1.2, CLP-1.3: parts are validated (order, range, 0.5 s minimum) and a video is cut only once at a time', async () => {
    h = await createHarness({ startQueue: true });
    const id = await importTestVideo(h, 'v', { seconds: 4 });
    await h.ctx.services.queue.stop(); // keep the clip job waiting, to check the second request
    const bad = (parts: object[]) => h.api('POST', `/api/videos/${id}/clips`, { parts }, 400);
    await bad([{ startMs: 2000, endMs: 1000 }]);
    await bad([{ startMs: 0, endMs: 9000 }]);
    await bad([{ startMs: 1000, endMs: 1200 }]);
    await bad([]);
    await h.api('POST', `/api/videos/${id}/clips`, {
      parts: [
        { startMs: 0, endMs: 1000 },
        { startMs: 500, endMs: 2000 },
      ],
    });
    await h.api('POST', `/api/videos/${id}/clips`, { parts: [{ startMs: 0, endMs: 1000 }] }, 409);
    const linked = makeVideo(h, 'linked');
    await h.api(
      'POST',
      `/api/videos/${linked}/clips`,
      { parts: [{ startMs: 0, endMs: 1000 }] },
      400,
    );
  });

  it('CLP-1.4, CLP-2.1, CLP-2.2: each part becomes a new frame-exact video with the original metadata and shifted markers', async () => {
    h = await createHarness({ startQueue: true });
    const id = await prepared();
    await h.api('POST', `/api/videos/${id}/clips`, {
      parts: [
        { startMs: 1000, endMs: 3000 },
        { startMs: 3000, endMs: 4400, title: 'The ending' },
      ],
    });
    await h.drain();
    const page = await h.api<VideoPage>('GET', '/api/videos?sort=title&dir=asc');
    expect(page.items.map((v) => v.title)).toEqual(['Social night – part 1', 'The ending']);
    const [one, two] = await Promise.all(page.items.map((v) => detail(v.id)));
    for (const c of [one!, two!]) {
      expect(c).toMatchObject({
        kind: 'local',
        status: 'ready',
        notes: 'great dance',
        songTitle: 'Jumpin',
        songArtist: 'Chick Webb',
        recordedAt: '2025-08-01',
        tags: ['herrang'],
        parentId: id,
      });
      expect(c.categories.map((x) => x.path)).toEqual(['Swing › Lindy Hop', 'Social']);
      expect(existsSync(h.ctx.paths.thumb(c.id))).toBe(true);
      expect(existsSync(h.ctx.paths.preview(c.id))).toBe(true);
    }
    expect(one!.markers.map((m) => [m.timeMs, m.label])).toEqual([[500, 'in part 1']]);
    expect(two!.markers.map((m) => [m.timeMs, m.label])).toEqual([[500, 'in part 2']]);
    expect(two!.loops.map((l) => [l.startMs, l.endMs])).toEqual([[200, 800]]);
    expect(one!.loops).toEqual([]);
    const d1 = (await streams(h.ctx.paths.videoFile(one!.id))).durationMs;
    const d2 = (await streams(h.ctx.paths.videoFile(two!.id))).durationMs;
    expect(Math.abs(d1 - 2000)).toBeLessThanOrEqual(80);
    expect(Math.abs(d2 - 1400)).toBeLessThanOrEqual(80);
    expect((await h.api<VideoPage>('GET', '/api/videos?q=herrang')).total).toBe(2);
  });

  it('CLP-3.1, CLP-3.2, PRC-1.4: the original goes to the trash (clipped) and its clips take its place in the practice list', async () => {
    h = await createHarness({ startQueue: true });
    const before = makeVideo(h, 'Before');
    const id = await prepared();
    const after = makeVideo(h, 'After');
    await h.api('POST', '/api/practice', { ids: [before, id, after] });
    await h.api('POST', `/api/videos/${id}/clips`, {
      parts: [
        { startMs: 0, endMs: 1000 },
        { startMs: 1000, endMs: 2000 },
      ],
    });
    await h.drain();
    expect((await trash()).map((t) => [t.kind, t.videoId, t.reason])).toEqual([
      ['video', id, 'clipped'],
    ]);
    const list = await h.api<VideoCard[]>('GET', '/api/practice');
    expect(list.map((v) => v.title)).toEqual([
      'Before',
      'Social night – part 1',
      'Social night – part 2',
      'After',
    ]);
    expect(list.map((v) => v.practicePosition)).toEqual([1, 2, 3, 4]);
    expect((await h.api<VideoPage>('GET', '/api/videos')).items.map((v) => v.id)).not.toContain(id);
  });
});

describe('trash', () => {
  it('CLP-4.1, CLP-4.2, CLP-4.5: deleting moves to the trash with days left; restore brings the video back', async () => {
    h = await createHarness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    const id = makeVideo(h, 'Oops', { thumb_version: 1 });
    await h.api('DELETE', `/api/videos/${id}`);
    expect((await h.api<VideoPage>('GET', '/api/videos')).total).toBe(0);
    clock.advanceDays(12);
    const [item] = await trash();
    expect(item).toMatchObject({
      kind: 'video',
      videoId: id,
      title: 'Oops',
      reason: 'deleted',
      daysLeft: 18,
    });
    expect(item!.thumbUrl).toMatch(/thumb\.jpg/);
    await h.api('POST', `/api/trash/${item!.id}/restore`);
    expect(await trash()).toEqual([]);
    expect((await detail(id)).deletedAt).toBeNull();
    expect((await h.api<VideoPage>('GET', '/api/videos')).total).toBe(1);
  });

  it('CLP-4.3: items are deleted for good after 30 days, with their files', async () => {
    h = await createHarness({ clock: 'fake', startQueue: true });
    const clock = h.clock as FakeClock;
    const id = await importTestVideo(h, 'old');
    const keep = makeVideo(h, 'Keep');
    await h.api('DELETE', `/api/videos/${id}`);
    clock.advanceDays(29);
    expect(h.ctx.services.trash.purgeExpired()).toBe(0);
    expect(existsSync(h.ctx.paths.videoDir(id))).toBe(true);
    clock.advanceDays(1);
    expect(h.ctx.services.trash.purgeExpired()).toBe(1);
    expect(await trash()).toEqual([]);
    expect(existsSync(h.ctx.paths.videoDir(id))).toBe(false);
    await h.api('GET', `/api/videos/${id}`, undefined, 404);
    expect((await detail(keep)).title).toBe('Keep');
  });

  it('CLP-4.3: the purge also runs when the app starts', async () => {
    h = await createHarness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    const id = makeVideo(h, 'Old');
    h.ctx.services.trash.trashVideo(id, 'deleted');
    clock.advanceDays(31);
    h.ctx.startBackground();
    expect(await trash()).toEqual([]);
    await h.ctx.stopBackground();
  });

  it('CLP-4.4: "Empty now" deletes everything in the trash, including kept-as-link files', async () => {
    h = await createHarness({ startQueue: true });
    h.downloader.videoSeconds = 1;
    await h.api('POST', '/api/add', {
      text: 'https://www.youtube.com/watch?v=emptytrash1',
      mode: 'download',
    });
    await h.drain();
    const [linkVideo] = (await h.api<VideoPage>('GET', '/api/videos')).items;
    await h.api('POST', `/api/videos/${linkVideo!.id}/keep-link-only`);
    const gone = makeVideo(h, 'Gone');
    await h.api('DELETE', `/api/videos/${gone}`);
    expect(await trash()).toHaveLength(2);
    expect((await h.api<{ purged: number }>('POST', '/api/trash/empty')).purged).toBe(2);
    expect(await trash()).toEqual([]);
    expect((await detail(linkVideo!.id)).kind).toBe('linked');
    await h.api('GET', `/api/videos/${gone}`, undefined, 404);
  });
});
