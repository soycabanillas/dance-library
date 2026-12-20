import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Loop, Marker, TrashItem, VideoCard, VideoDetail } from '../../src/shared/types.ts';
import type { SidecarV1 } from '../../src/server/services/sidecars.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { makeVideo } from '../helpers/fixtures.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const detail = (id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const sidecar = (id: string) =>
  JSON.parse(readFileSync(h.ctx.paths.sidecar(id), 'utf8')) as SidecarV1;
const practice = async () => (await h.api<VideoCard[]>('GET', '/api/practice')).map((v) => v.title);

describe('markers and loops', () => {
  it('PLY-4.1, PLY-4.3: markers are added with a label, listed by time, edited and deleted; the sidecar follows', async () => {
    const id = makeVideo(h, 'V', { duration_ms: 60_000 });
    const late = await h.api<Marker>('POST', `/api/videos/${id}/markers`, {
      timeMs: 30_500,
      label: ' swingout ',
    });
    await h.api<Marker>('POST', `/api/videos/${id}/markers`, { timeMs: 1000, label: 'start' });
    expect((await detail(id)).markers.map((m) => [m.timeMs, m.label, m.kind])).toEqual([
      [1000, 'start', 'user'],
      [30_500, 'swingout', 'user'],
    ]);
    await h.api('PATCH', `/api/markers/${late.id}`, { timeMs: 500, label: 'first' });
    expect((await detail(id)).markers.map((m) => m.label)).toEqual(['first', 'start']);
    expect(sidecar(id).markers).toEqual([
      { timeMs: 500, time: '0:00.5', label: 'first', kind: 'user' },
      { timeMs: 1000, time: '0:01.0', label: 'start', kind: 'user' },
    ]);
    await h.api('DELETE', `/api/markers/${late.id}`);
    expect((await detail(id)).markers.map((m) => m.label)).toEqual(['start']);
    await h.api('POST', `/api/videos/${id}/markers`, { timeMs: -5, label: 'x' }, 400);
  });

  it('PLY-3.2, PLY-3.3: loops are saved with a name (A/B swapped if reversed), renamed and deleted', async () => {
    const id = makeVideo(h, 'V', { duration_ms: 60_000 });
    const loop = await h.api<Loop>('POST', `/api/videos/${id}/loops`, {
      name: 'Swingout',
      startMs: 9000,
      endMs: 4000,
    });
    expect(loop).toMatchObject({ name: 'Swingout', startMs: 4000, endMs: 9000 });
    await h.api(
      'POST',
      `/api/videos/${id}/loops`,
      { name: 'Same', startMs: 4000, endMs: 4000 },
      400,
    );
    await h.api('PATCH', `/api/loops/${loop.id}`, { name: 'Swingout slow', endMs: 8000 });
    expect((await detail(id)).loops).toEqual([
      { id: loop.id, videoId: id, name: 'Swingout slow', startMs: 4000, endMs: 8000 },
    ]);
    await h.api('PATCH', `/api/loops/${loop.id}`, { endMs: 4000 }, 400);
    expect(sidecar(id).loops).toEqual([{ name: 'Swingout slow', startMs: 4000, endMs: 8000 }]);
    await h.api('DELETE', `/api/loops/${loop.id}`);
    expect((await detail(id)).loops).toEqual([]);
  });
});

describe('practice list', () => {
  it('PRC-1.1, PRC-1.2, PRC-1.4: videos are added at the end, never twice, and positions stay 1..N', async () => {
    const [a, b, c] = ['A', 'B', 'C'].map((t) => makeVideo(h, t));
    await h.api('POST', '/api/practice', { ids: [b] });
    await h.api('POST', '/api/practice', { ids: [a, c, b] });
    expect(await practice()).toEqual(['B', 'A', 'C']);
    const cards = await h.api<VideoCard[]>('GET', '/api/practice');
    expect(cards.map((v) => v.practicePosition)).toEqual([1, 2, 3]);
    expect((await detail(c!)).practicePosition).toBe(3);
    expect(sidecar(c!).practicePosition).toBe(3);
  });

  it('PRC-1.3, PRC-1.4: reorder, move to top and remove keep a gapless order', async () => {
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((t) => makeVideo(h, t));
    await h.api('POST', '/api/practice', { ids: [a, b, c, d] });
    await h.api('PUT', '/api/practice', { ids: [d, c, b, a] });
    expect(await practice()).toEqual(['D', 'C', 'B', 'A']);
    await h.api('POST', `/api/practice/${a}/top`);
    expect(await practice()).toEqual(['A', 'D', 'C', 'B']);
    const after = await h.api<VideoCard[]>('DELETE', `/api/practice/${d}`);
    expect(after.map((v) => [v.title, v.practicePosition])).toEqual([
      ['A', 1],
      ['C', 2],
      ['B', 3],
    ]);
    expect((await detail(d!)).practicePosition).toBeNull();
  });

  it('PRC-1.4, PRC-1.5, PRC-1.6, CLP-4.5: trashed videos leave the list and restoring does not put them back', async () => {
    const [a, b] = ['A', 'B'].map((t) => makeVideo(h, t));
    await h.api('POST', '/api/practice', { ids: [a, b] });
    await h.api('DELETE', `/api/videos/${a}`);
    expect(await practice()).toEqual(['B']);
    const [item] = await h.api<TrashItem[]>('GET', '/api/trash');
    await h.api('POST', `/api/trash/${item!.id}/restore`);
    expect(await practice()).toEqual(['B']);
    expect((await h.api<VideoCard[]>('GET', '/api/practice'))[0]!.practicePosition).toBe(1);
  });

  it('PRC-2.1, PRC-2.2, LNK-2.2: previous and next follow the list; linked videos are part of it', async () => {
    const a = makeVideo(h, 'A', { kind: 'local', status: 'ready' });
    const b = makeVideo(h, 'B');
    const c = makeVideo(h, 'C', { kind: 'local', status: 'ready' });
    await h.api('POST', '/api/practice', { ids: [a, b, c] });
    const n = (id: string) =>
      h.api<{ prev: string | null; next: string | null; index: number; total: number }>(
        'GET',
        `/api/practice/${id}/neighbours`,
      );
    expect(await n(a)).toEqual({ prev: null, next: b, index: 0, total: 3 });
    expect(await n(b)).toEqual({ prev: a, next: c, index: 1, total: 3 });
    expect(await n(c)).toEqual({ prev: b, next: null, index: 2, total: 3 });
  });

  it('PRC-1.1, PRC-1.2: adding in bulk puts the new videos at the end and leaves those already in the list in place', async () => {
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((t) => makeVideo(h, t));
    await h.api('POST', '/api/practice', { ids: [a, b] });
    await h.api('POST', '/api/videos/bulk', { ids: [d, a, c], addToPractice: true });
    expect(await practice()).toEqual(['A', 'B', 'D', 'C']);
  });
});
