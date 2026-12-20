import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CategoryGroup, Tag, VideoDetail, VideoPage } from '../../src/shared/types.ts';
import type { SidecarV1 } from '../../src/server/services/sidecars.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { G, makeVideo, V } from '../helpers/fixtures.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const groups = () => h.api<CategoryGroup[]>('GET', '/api/categories');
const detail = (id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const ids = (p: VideoPage) => p.items.map((v) => v.title).sort();
const list = (qs: string) => h.api<VideoPage>('GET', `/api/videos?${qs}`);
const setCats = (id: string, valueIds: number[]) =>
  h.api<VideoDetail>('PUT', `/api/videos/${id}/categories`, { valueIds });
const sidecar = (id: string) =>
  JSON.parse(readFileSync(h.ctx.paths.sidecar(id), 'utf8')) as SidecarV1;

describe('categories', () => {
  it('ORG-1.1: the starting groups are listed in order with their values and paths', async () => {
    const gs = await groups();
    expect(gs.map((g) => g.name)).toEqual([
      'Solo or Couple',
      'Dance style',
      'Video type',
      'Teacher / artist',
    ]);
    expect(gs[1]!.values.map((v) => v.path)).toEqual([
      'Swing',
      'Swing › Lindy Hop',
      'Swing › Balboa',
      'Swing › Collegiate Shag',
      'Swing › Jazz Steps',
    ]);
    expect(gs[3]!.values).toEqual([]);
  });

  it('ORG-2.1, ORG-2.2, ORG-2.3: several values in one group are saved; filtering by a parent matches its children', async () => {
    const a = makeVideo(h, 'A');
    const b = makeVideo(h, 'B');
    const d = await setCats(a, [V.lindy, V.balboa, V.class]);
    expect(d.categories.map((c) => c.path)).toEqual([
      'Swing › Lindy Hop',
      'Swing › Balboa',
      'Class',
    ]);
    await setCats(b, [V.swing]);
    expect(ids(await list(`values=${V.swing}`))).toEqual(['A', 'B']);
    expect(ids(await list(`values=${V.lindy}`))).toEqual(['A']);
    expect(sidecar(a).categories).toEqual([
      { group: 'Dance style', path: ['Swing', 'Lindy Hop'] },
      { group: 'Dance style', path: ['Swing', 'Balboa'] },
      { group: 'Video type', path: ['Class'] },
    ]);
  });

  it('ORG-3.1, CLP-4.5: "Uncategorized" in a group lists videos without a value in that group only', async () => {
    const a = makeVideo(h, 'A');
    const b = makeVideo(h, 'B');
    makeVideo(h, 'C');
    const trashed = makeVideo(h, 'Trashed');
    await setCats(a, [V.lindy]);
    await setCats(b, [V.class]);
    await h.api('DELETE', `/api/videos/${trashed}`);
    expect(ids(await list(`uncategorized=${G.style}`))).toEqual(['B', 'C']);
    expect(ids(await list(`uncategorized=${G.type}`))).toEqual(['A', 'C']);
    const gs = await groups();
    expect(gs.find((g) => g.id === G.style)!.uncategorizedCount).toBe(2);
    expect(gs.find((g) => g.id === G.style)!.values.find((v) => v.id === V.lindy)!.count).toBe(1);
  });

  it('ORG-4.1, ORG-4.5: groups can be added, renamed, reordered and deleted', async () => {
    const { id } = await h.api<{ id: number }>('POST', '/api/groups', { name: 'Venue' });
    await h.api('PATCH', `/api/groups/${id}`, { name: 'Event' });
    await h.api('PUT', '/api/groups/order', {
      ids: [id, G.soloCouple, G.style, G.type, G.teacher],
    });
    expect((await groups()).map((g) => g.name)[0]).toBe('Event');
    const { id: valueId } = await h.api<{ id: number }>('POST', '/api/values', {
      groupId: id,
      name: 'Herräng',
    });
    const v = makeVideo(h, 'V');
    await setCats(v, [valueId, V.class]);
    await h.api('DELETE', `/api/groups/${id}`);
    expect((await groups()).map((g) => g.name)).not.toContain('Event');
    expect((await detail(v)).categories.map((c) => c.path)).toEqual(['Class']);
  });

  it('ORG-4.2, ORG-4.3: renaming a value updates every video and its sidecar', async () => {
    const v = makeVideo(h, 'V');
    await setCats(v, [V.lindy]);
    await h.api('PATCH', `/api/values/${V.lindy}`, { name: 'Lindy' });
    expect((await detail(v)).categories[0]!.path).toBe('Swing › Lindy');
    expect(sidecar(v).categories[0]!.path).toEqual(['Swing', 'Lindy']);
  });

  it('ORG-4.2, ORG-4.5: values can be added, moved under another parent, reordered and deleted with their children', async () => {
    const { id: blues } = await h.api<{ id: number }>('POST', '/api/values', {
      groupId: G.style,
      name: 'Blues',
    });
    const { id: fusion } = await h.api<{ id: number }>('POST', '/api/values', {
      groupId: G.style,
      name: 'Fusion',
      parentId: blues,
    });
    await h.api('PATCH', `/api/values/${V.jazz}`, { parentId: null });
    await h.api('PUT', '/api/values/order', { ids: [blues, V.swing, V.jazz] });
    const style = (await groups()).find((g) => g.id === G.style)!;
    expect(style.values.map((v) => v.path)).toEqual([
      'Blues',
      'Blues › Fusion',
      'Swing',
      'Swing › Lindy Hop',
      'Swing › Balboa',
      'Swing › Collegiate Shag',
      'Jazz Steps',
    ]);
    const v = makeVideo(h, 'V');
    await setCats(v, [fusion, V.class]);
    await h.api('DELETE', `/api/values/${blues}`);
    expect((await detail(v)).categories.map((c) => c.path)).toEqual(['Class']);
    expect((await groups()).find((g) => g.id === G.style)!.values.map((x) => x.name)).not.toContain(
      'Fusion',
    );
  });

  it('ORG-4.2: a value cannot become its own descendant', async () => {
    await h.api('PATCH', `/api/values/${V.swing}`, { parentId: V.lindy }, 400);
  });

  it('ORG-4.2, ORG-4.4: merging A into B gives B to A videos (no duplicates), moves children and deletes A', async () => {
    const { id: east } = await h.api<{ id: number }>('POST', '/api/values', {
      groupId: G.style,
      name: 'East Coast',
    });
    const { id: child } = await h.api<{ id: number }>('POST', '/api/values', {
      groupId: G.style,
      name: '6-count',
      parentId: east,
    });
    const both = makeVideo(h, 'Both');
    const onlyA = makeVideo(h, 'OnlyA');
    await setCats(both, [east, V.swing]);
    await setCats(onlyA, [east]);
    await h.api('POST', `/api/values/${east}/merge`, { intoId: V.swing });
    expect((await detail(both)).categories.map((c) => c.path)).toEqual(['Swing']);
    expect((await detail(onlyA)).categories.map((c) => c.path)).toEqual(['Swing']);
    const style = (await groups()).find((g) => g.id === G.style)!;
    expect(style.values.find((v) => v.id === child)!.path).toBe('Swing › 6-count');
    expect(style.values.find((v) => v.id === east)).toBeUndefined();
  });
});

describe('tags', () => {
  it('ORG-5.1, ORG-5.2: tags are unique ignoring case; suggestions by prefix then substring, most used first', async () => {
    const a = makeVideo(h, 'A');
    const b = makeVideo(h, 'B');
    const c = makeVideo(h, 'C');
    await h.api('PUT', `/api/videos/${a}/tags`, { tags: ['swingout', 'Tuck turn', 'Swingout'] });
    await h.api('PUT', `/api/videos/${b}/tags`, { tags: ['SWINGOUT', 'swing variation'] });
    await h.api('PUT', `/api/videos/${c}/tags`, { tags: ['swing variation', 'texas tommy'] });
    expect((await detail(a)).tags).toEqual(['swingout', 'Tuck turn']);
    expect((await detail(b)).tags).toEqual(['swing variation', 'swingout']);
    const all = await h.api<Tag[]>('GET', '/api/tags');
    expect(all.map((t) => t.name).sort()).toEqual(
      ['swing variation', 'swingout', 'texas tommy', 'Tuck turn'].sort(),
    );
    const sugg = await h.api<Tag[]>('GET', '/api/tags?q=sw');
    expect(sugg.map((t) => [t.name, t.count])).toEqual([
      ['swing variation', 2],
      ['swingout', 2],
    ]);
    const sub = await h.api<Tag[]>('GET', '/api/tags?q=tu');
    expect(sub.map((t) => t.name)).toEqual(['Tuck turn']);
    expect((await h.api<Tag[]>('GET', '/api/tags?q=om')).map((t) => t.name)).toEqual([
      'texas tommy',
    ]);
  });

  it('ORG-5.3, ORG-5.4: renaming updates every video; renaming to an existing tag merges them; merge several', async () => {
    const a = makeVideo(h, 'A');
    const b = makeVideo(h, 'B');
    await h.api('PUT', `/api/videos/${a}/tags`, { tags: ['swingot', 'circle'] });
    await h.api('PUT', `/api/videos/${b}/tags`, { tags: ['swingout', 'sugar push'] });
    const tag = async (name: string) =>
      (await h.api<Tag[]>('GET', '/api/tags')).find((t) => t.name === name)!;
    await h.api('PATCH', `/api/tags/${(await tag('swingot')).id}`, { name: 'Swingout' });
    expect((await detail(a)).tags).toEqual(['circle', 'swingout']);
    expect((await tag('swingout')).count).toBe(2);
    await h.api('POST', '/api/tags/merge', {
      ids: [(await tag('circle')).id, (await tag('sugar push')).id],
      into: 'basics',
    });
    expect((await detail(a)).tags).toEqual(['basics', 'swingout']);
    expect((await detail(b)).tags).toEqual(['basics', 'swingout']);
    expect(sidecar(b).tags).toEqual(['basics', 'swingout']);
    await h.api('DELETE', `/api/tags/${(await tag('basics')).id}`);
    expect((await detail(b)).tags).toEqual(['swingout']);
  });
});

describe('details', () => {
  it('ORG-6.1: title, notes, song and date are editable; source information is kept', async () => {
    const id = makeVideo(h, 'Original', {
      source_url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      source_site: 'youtube',
      source_key: 'youtube:aaaaaaaaaa1',
      source_title: 'Original',
      source_channel: 'Chan',
      source_upload_date: '2024-01-02',
      source_description: 'Desc',
      duration_ms: 61_000,
    });
    const d = await h.api<VideoDetail>('PATCH', `/api/videos/${id}`, {
      title: 'Mine',
      notes: 'Watch the frame at 0:30',
      songTitle: 'Shiny Stockings',
      songArtist: 'Count Basie',
      recordedAt: '2025-03-04',
    });
    expect(d).toMatchObject({
      title: 'Mine',
      notes: 'Watch the frame at 0:30',
      songTitle: 'Shiny Stockings',
      songArtist: 'Count Basie',
      recordedAt: '2025-03-04',
      sourceTitle: 'Original',
      sourceChannel: 'Chan',
      sourceUploadDate: '2024-01-02',
      sourceDescription: 'Desc',
      sourceUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      durationMs: 61_000,
    });
    expect(sidecar(id)).toMatchObject({
      title: 'Mine',
      song: { title: 'Shiny Stockings', artist: 'Count Basie' },
    });
    await h.api('PATCH', `/api/videos/${id}`, { title: '' }, 400);
    await h.api('PATCH', `/api/videos/${id}`, { recordedAt: 'yesterday' }, 400);
  });
});

describe('bulk edit', () => {
  it('ORG-7.1, CLP-4.5: add/remove values and tags, add to practice and delete for many videos at once', async () => {
    const a = makeVideo(h, 'A');
    const b = makeVideo(h, 'B');
    const c = makeVideo(h, 'C');
    await setCats(a, [V.social]);
    const r = await h.api<{ updated: number }>('POST', '/api/videos/bulk', {
      ids: [a, b],
      addValues: [V.lindy, V.class],
      removeValues: [V.social],
      addTags: ['herrang', 'Herrang'],
    });
    expect(r.updated).toBe(2);
    for (const id of [a, b]) {
      expect((await detail(id)).categories.map((x) => x.path)).toEqual([
        'Swing › Lindy Hop',
        'Class',
      ]);
      expect((await detail(id)).tags).toEqual(['herrang']);
    }
    await h.api('POST', '/api/videos/bulk', {
      ids: [a, b, c],
      removeTags: ['herrang'],
      addToPractice: true,
    });
    expect((await detail(a)).tags).toEqual([]);
    expect((await h.api<{ id: string }[]>('GET', '/api/practice')).map((v) => v.id)).toEqual([
      a,
      b,
      c,
    ]);
    await h.api('POST', '/api/videos/bulk', { ids: [a, c], trash: true });
    expect(ids(await list(''))).toEqual(['B']);
    expect((await h.api<unknown[]>('GET', '/api/trash')).length).toBe(2);
  });
});
