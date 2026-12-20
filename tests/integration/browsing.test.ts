import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VideoPage } from '../../src/shared/types.ts';
import { newVideoId } from '../../src/server/paths.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { G, makeVideo, V } from '../helpers/fixtures.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const list = (qs: string) => h.api<VideoPage>('GET', `/api/videos?${qs}`);
const titles = async (qs: string) => (await list(qs)).items.map((v) => v.title);
const sorted = async (qs: string) => (await titles(qs)).sort();
const cats = (id: string, valueIds: number[]) => h.ctx.services.videos.setCategories(id, valueIds);
const tags = (id: string, names: string[]) => h.ctx.services.videos.setTags(id, names);

describe('grid', () => {
  it('BRW-1.1, BRW-1.2: cards carry thumbnail, title, length, status, practice position and link kind; pages of results', async () => {
    const a = makeVideo(h, 'Linked one', { duration_ms: 65_000, thumb_version: 1 });
    makeVideo(h, 'Processing', { kind: 'local', status: 'processing' });
    h.ctx.services.practice.add([a]);
    const page = await list('sort=title&dir=asc');
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      title: 'Linked one',
      kind: 'linked',
      status: 'linked',
      durationMs: 65_000,
      practicePosition: 1,
    });
    expect(page.items[0]!.thumbUrl).toMatch(new RegExp(`^/media/${a}/thumb\\.jpg\\?v=1$`));
    expect(page.items[1]).toMatchObject({
      title: 'Processing',
      status: 'processing',
      thumbUrl: null,
    });
    for (let i = 0; i < 5; i++) makeVideo(h, `Extra ${i}`);
    const p1 = await list('limit=3&sort=title');
    const p2 = await list('limit=3&offset=3&sort=title');
    expect(p1.items).toHaveLength(3);
    expect(p2.items).toHaveLength(3);
    expect(p1.total).toBe(7);
    expect(new Set([...p1.items, ...p2.items].map((v) => v.id)).size).toBe(6);
  });
});

describe('filters', () => {
  it('BRW-2.1, BRW-2.2, BRW-2.3, BRW-2.4: AND across groups, OR within a group (Uncategorized included), tags as one more group', async () => {
    const a = makeVideo(h, 'Lindy class');
    const b = makeVideo(h, 'Balboa social');
    const c = makeVideo(h, 'Lindy social');
    const d = makeVideo(h, 'Social no style');
    cats(a, [V.lindy, V.class]);
    cats(b, [V.balboa, V.social]);
    cats(c, [V.lindy, V.social]);
    cats(d, [V.social]);
    tags(a, ['swingout']);
    tags(b, ['footwork']);
    expect(await sorted(`values=${V.lindy},${V.social}`)).toEqual(['Lindy social']);
    expect(await sorted(`values=${V.lindy},${V.balboa}`)).toEqual([
      'Balboa social',
      'Lindy class',
      'Lindy social',
    ]);
    expect(await sorted(`values=${V.lindy},${V.balboa},${V.social}`)).toEqual([
      'Balboa social',
      'Lindy social',
    ]);
    expect(await sorted(`values=${V.lindy},${V.social}&uncategorized=${G.style}`)).toEqual([
      'Lindy social',
      'Social no style',
    ]);
    expect(await sorted('tags=swingout,footwork')).toEqual(['Balboa social', 'Lindy class']);
    expect(await sorted(`tags=SWINGOUT&values=${V.class}`)).toEqual(['Lindy class']);
    expect(await sorted(`tags=swingout&values=${V.social}`)).toEqual([]);
  });

  it('BRW-2.5, BRW-2.6, CLP-4.5: views All and New; trashed videos never appear; type filter', async () => {
    const a = makeVideo(h, 'Categorized');
    makeVideo(h, 'New one');
    const t = makeVideo(h, 'Trashed');
    makeVideo(h, 'Local', { kind: 'local', status: 'ready' });
    cats(a, [V.solo]);
    h.ctx.services.trash.trashVideo(t, 'deleted');
    expect(await sorted('')).toEqual(['Categorized', 'Local', 'New one']);
    expect(await sorted('view=new')).toEqual(['Local', 'New one']);
    expect(await sorted('kind=linked')).toEqual(['Categorized', 'New one']);
    expect(await sorted('kind=local')).toEqual(['Local']);
    expect(await sorted('q=trashed')).toEqual([]);
  });
});

describe('search', () => {
  it('BRW-3.1: matches title, notes, song, tags, teacher values, source title and channel, ignoring case and accents', async () => {
    const t = h.ctx.services.categories.createValue(G.teacher, 'Frida Segerdahl');
    const vids = {
      title: makeVideo(h, 'Clase de Balboa en Málaga'),
      notes: makeVideo(h, 'N', { notes: 'Remember the lollies' }),
      song: makeVideo(h, 'S', { song_title: 'Shiny Stockings', song_artist: 'Count Basie' }),
      tag: makeVideo(h, 'T'),
      teacher: makeVideo(h, 'Teacher'),
      source: makeVideo(h, 'Renamed', {
        source_title: 'Original Upload Title',
        source_channel: 'Swing Channel Ñ',
      }),
    };
    tags(vids.tag, ['texas tommy']);
    cats(vids.teacher, [t]);
    expect(await titles('q=MALAGA')).toEqual(['Clase de Balboa en Málaga']);
    expect(await titles('q=lollies')).toEqual(['N']);
    expect(await titles('q=basie')).toEqual(['S']);
    expect(await titles('q=tommy')).toEqual(['T']);
    expect(await titles('q=segerdahl')).toEqual(['Teacher']);
    expect(await titles('q=upload')).toEqual(['Renamed']);
    expect(await titles('q=channel%20n')).toEqual(['Renamed']);
    expect(await titles('q=100%25')).toEqual([]);
  });

  it('BRW-3.2: several words must all match, in any field', async () => {
    const a = makeVideo(h, 'Lindy class', { notes: 'swingout variations' });
    makeVideo(h, 'Lindy social');
    tags(a, ['beginner']);
    expect(await titles('q=lindy%20swingout%20BEGINNER')).toEqual(['Lindy class']);
    expect(await sorted('q=lindy')).toEqual(['Lindy class', 'Lindy social']);
    expect(await titles('q=lindy%20zzz')).toEqual([]);
  });
});

describe('sort', () => {
  it('BRW-4.1, BRW-4.2, BRW-4.3: by date added (default newest first), recorded date (missing last), title and length, reversible', async () => {
    const mk = (title: string, recorded: string | null, duration: number) => {
      const id = makeVideo(h, title, { recorded_at: recorded, duration_ms: duration });
      return id;
    };
    mk('b', '2024-01-01', 30_000);
    await new Promise((r) => setTimeout(r, 5));
    mk('A', null, 10_000);
    await new Promise((r) => setTimeout(r, 5));
    mk('c', '2025-06-01', 20_000);
    expect(await titles('')).toEqual(['c', 'A', 'b']);
    expect(await titles('sort=added&dir=asc')).toEqual(['b', 'A', 'c']);
    expect(await titles('sort=recorded')).toEqual(['c', 'b', 'A']);
    expect(await titles('sort=recorded&dir=asc')).toEqual(['b', 'c', 'A']);
    expect(await titles('sort=title&dir=asc')).toEqual(['A', 'b', 'c']);
    expect(await titles('sort=title&dir=desc')).toEqual(['c', 'b', 'A']);
    expect(await titles('sort=length&dir=asc')).toEqual(['A', 'c', 'b']);
    expect(await titles('sort=length')).toEqual(['b', 'c', 'A']);
  });

  it('BRW-4.1: sorting by title without a direction gives A to Z', async () => {
    makeVideo(h, 'b');
    makeVideo(h, 'c');
    makeVideo(h, 'A');
    expect(await titles('sort=title')).toEqual(['A', 'b', 'c']);
  });
});

describe('performance', () => {
  it('BRW-5.1: a filtered, searched, sorted page from 5,000 videos comes back in under 300 ms', async () => {
    const db = h.ctx.db;
    const words = [
      'lindy',
      'balboa',
      'shag',
      'social',
      'class',
      'swingout',
      'tuck',
      'circle',
      'charleston',
      'jam',
    ];
    const tagIds = h.ctx.services.categories.ensureTags(words);
    const ts = new Date().toISOString();
    const ids: string[] = [];
    db.tx(() => {
      for (let i = 0; i < 5000; i++) {
        const id = newVideoId();
        ids.push(id);
        db.run(
          `INSERT INTO videos (id, kind, status, title, notes, duration_ms, recorded_at, created_at, updated_at)
           VALUES (?, 'local', 'ready', ?, ?, ?, ?, ?, ?)`,
          id,
          `Video ${i} ${words[i % 10]} ${words[(i * 7) % 10]}`,
          `notes ${words[(i * 3) % 10]}`,
          (i % 600) * 1000,
          i % 5 === 0 ? null : `20${10 + (i % 15)}-01-01`,
          ts,
          ts,
        );
        db.run(
          'INSERT INTO video_categories (video_id, value_id) VALUES (?, ?)',
          id,
          [V.lindy, V.balboa, V.shag][i % 3]!,
        );
        if (i % 2)
          db.run(
            'INSERT INTO video_categories (video_id, value_id) VALUES (?, ?)',
            id,
            [V.class, V.social][i % 4 === 1 ? 0 : 1]!,
          );
        db.run('INSERT INTO video_tags (video_id, tag_id) VALUES (?, ?)', id, tagIds[i % 10]!);
        db.run(
          'INSERT INTO video_tags (video_id, tag_id) VALUES (?, ?)',
          id,
          tagIds[(i + 3) % 10]!,
        );
      }
    });
    h.ctx.services.videos.refreshSearch(ids);
    const app = await h.app();
    const url = `/api/videos?values=${V.swing},${V.class}&uncategorized=${G.soloCouple}&tags=swingout,tuck&q=video%20NOTES&sort=title&dir=asc&limit=120`;
    await app.inject({ url, headers: { host: 'localhost' } }); // warm-up
    const times: number[] = [];
    let body: VideoPage | null = null;
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const res = await app.inject({ url, headers: { host: 'localhost' } });
      times.push(performance.now() - t0);
      body = JSON.parse(res.body) as VideoPage;
    }
    times.sort((a, b) => a - b);
    expect(body!.total).toBeGreaterThan(0);
    expect(times[2]).toBeLessThan(300);
    const t0 = performance.now();
    await app.inject({
      url: '/api/videos?sort=recorded&limit=120',
      headers: { host: 'localhost' },
    });
    expect(performance.now() - t0).toBeLessThan(300);
  }, 60_000);
});
