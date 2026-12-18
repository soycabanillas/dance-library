// The library the screenshot tests show (playwright.visual.config.ts): synthetic videos from the fake world,
// added once through the API before the screens are taken. The server's clock stays at VISUAL_TIME, so every date
// the pages show is the same on every run.
import { expect, test as setup, type APIRequestContext } from '@playwright/test';
import type { CategoryGroup, VideoPage } from '../../src/shared/types.ts';
import { waitForQueue } from '../e2e/helpers.ts';

const yt = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** Adds links through the API, one request each so they keep this order, and waits for the queue. */
async function add(request: APIRequestContext, ids: string[], mode: 'download' | 'link') {
  for (const id of ids) {
    const res = await request.post('/api/add', { data: { text: yt(id), mode } });
    expect(res.ok()).toBe(true);
  }
  await waitForQueue(request);
}

/** The ID of the seeded video with this title. */
async function idOf(request: APIRequestContext, title: string): Promise<string> {
  const res = await request.get(`/api/videos?q=${encodeURIComponent(title)}`);
  const id = ((await res.json()) as VideoPage).items.find((v) => v.title === title)?.id;
  if (!id) throw new Error(`The seed has no video called ${title}`);
  return id;
}

setup('seed the library the screens show', async ({ request }) => {
  setup.setTimeout(180_000);
  // Downloaded (the fake downloader makes tiny videos with ffmpeg), then one saved as a link only. The server's
  // clock stands still, so they all have the same date added, and newest first falls back to the order they were
  // added in (domain/filters.ts sorts by created_at, then rowid): the link first, the first download last.
  const downloads = ['likedvid001', 'likedvid003', 'chaplikes01', 'wlatervid01', 'likedvid002'];
  await add(request, [...downloads, 'wlatervid02'], 'download');
  await add(request, ['lindybas001'], 'link');
  const swingout = await idOf(request, 'Swingout variations');
  const charleston = await idOf(request, 'Charleston basics');
  const recap = await idOf(request, 'Class recap with chapters');
  const balboa = await idOf(request, 'Balboa pull back');
  const social = await idOf(request, 'Social at the ballroom');
  const shag = await idOf(request, 'Shag footwork');

  // A YouTube playlist followed as a collection.
  const col = await request.post('/api/collections', {
    data: { url: 'https://www.youtube.com/playlist?list=PLfakelindybasics000000000000000' },
  });
  expect(col.ok()).toBe(true);
  await waitForQueue(request);

  // Categories and tags.
  const groups = (await (await request.get('/api/categories')).json()) as CategoryGroup[];
  const values = groups.flatMap((g) => g.values.slice(0, 1).map((v) => v.id));
  if (values.length > 0) {
    const res = await request.post('/api/videos/bulk', {
      data: { ids: [swingout, charleston, recap], addValues: values },
    });
    expect(res.ok()).toBe(true);
  }
  for (const [id, tags] of [
    [swingout, ['swingout', 'lead']],
    [charleston, ['charleston']],
    [balboa, ['balboa', 'footwork']],
  ] as const) {
    expect((await request.put(`/api/videos/${id}/tags`, { data: { tags } })).ok()).toBe(true);
  }

  // Two videos to practice, one in the Trash.
  expect((await request.post('/api/practice', { data: { ids: [recap, social] } })).ok()).toBe(true);
  const trash = await request.post('/api/videos/bulk', { data: { ids: [shag], trash: true } });
  expect(trash.ok()).toBe(true);
  await waitForQueue(request);
});
