import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  CollectionActResult,
  CollectionDetail,
  CollectionItemsPage,
  CollectionsOverview,
  CollectionSummary,
  Diagnostics,
  Prefill,
  SignInStatus,
  VideoDetail,
} from '../../src/shared/types.ts';
import { INSTAGRAM_SAVED_URL } from '../../src/shared/collection-url.ts';
import { FAKE_CHALLENGE_MESSAGE } from '../../src/server/adapters/fakes/world.ts';
import { stoppedMarker } from '../../src/server/services/queue.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ startQueue: true });
});
afterEach(async () => {
  await h.close();
});

const NO_PREFILL: Prefill = { addTag: false, valueIds: [], remember: false };
const COLLECTION_LINK = 'https://www.instagram.com/fake_me/saved/lindy-moves/17900000000000001/';

const overview = () => h.api<CollectionsOverview>('GET', '/api/collections');
async function byKind(kind: string): Promise<CollectionSummary> {
  return (await overview()).collections.find((c) => c.kind === kind)!;
}
const items = (id: number) => h.api<CollectionItemsPage>('GET', `/api/collections/${id}/items`);
const keyed = async (id: number) =>
  Object.fromEntries((await items(id)).items.map((i) => [i.key.replace(/^instagram:/, ''), i]));
const act = (id: number, body: object) =>
  h.api<CollectionActResult>('POST', `/api/collections/${id}/act`, body);
async function saved(): Promise<number> {
  const id = (await byKind('saved')).id;
  await h.api('POST', `/api/collections/${id}/refresh`);
  await h.drain();
  return id;
}
const jobs = () =>
  h.ctx.db.all<{
    id: number;
    type: string;
    status: string;
    error: string | null;
    url: string | null;
  }>("SELECT id, type, status, error, json_extract(payload, '$.url') AS url FROM jobs ORDER BY id");

describe('Instagram collections (COL-3, COL-5)', () => {
  it('COL-1.20, COL-3.10, COL-3.12, COL-3.13, COL-4.3, COL-4.4, COL-5.2, COL-10.1: Saved is listed with the sign-in and the request wait; each video of a post is its own item', async () => {
    const id = await saved();
    expect(h.lister.calls).toEqual([
      { url: INSTAGRAM_SAVED_URL, signedIn: true, sleepRequest: [8, 15] },
    ]);
    const page = await items(id);
    expect(page.items.map((i) => i.key)).toEqual([
      'instagram:IgReelAAA01',
      'instagram:IgSlideCAR1',
      'instagram:IgSlideCAR3',
      'instagram:IgReelBBB02',
    ]);
    const k = await keyed(id);
    expect(k.IgReelAAA01).toMatchObject({
      url: 'https://www.instagram.com/reel/IgReelAAA01/',
      title: 'Swingout drill',
      author: '@fake_teacher',
      accountKey: 'instagram:fake_teacher',
      durationMs: 3000,
      part: null,
      preview: { kind: 'open', url: 'https://www.instagram.com/reel/IgReelAAA01/' },
    });
    expect(k.IgSlideCAR3).toMatchObject({
      url: 'https://www.instagram.com/p/IgPostCAR01/?img_index=3',
      part: 3,
      partCount: 3,
      preview: { kind: 'open', url: 'https://www.instagram.com/p/IgPostCAR01/?img_index=3' },
    });
    expect(k.IgReelBBB02!.title).toBe('Video by @social_dancer');
    // Thumbnails are fetched once by the app and cached in the library.
    const res = await (
      await h.app()
    ).inject({ url: k.IgReelAAA01!.thumbUrl, headers: { host: 'localhost:4747' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    await (
      await h.app()
    ).inject({ url: k.IgReelAAA01!.thumbUrl, headers: { host: 'localhost:4747' } });
    expect(h.images.fetched).toEqual(['https://scontent.example.invalid/IgReelAAA01.jpg']);
  });

  it('COL-3.2, COL-3.3, COL-3.7, COL-3.8: a pasted saved collection is named from its link; an account lists its newest 300 posts', async () => {
    const c = await h.api<{ id: number }>('POST', '/api/collections', { url: COLLECTION_LINK });
    await h.drain();
    const detail = await h.api<CollectionDetail>('GET', `/api/collections/${c.id}`);
    expect(detail).toMatchObject({
      kind: 'collection',
      name: 'lindy moves',
      refreshStatus: 'ok',
      itemCount: 3,
    });
    expect(detail.webUrl).toBe(COLLECTION_LINK);
    await h.api('PATCH', `/api/collections/${c.id}`, { name: 'Lindy moves (saved)' });
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${c.id}`)).name).toBe(
      'Lindy moves (saved)',
    );
    const a = await h.api<{ id: number }>('POST', '/api/collections', {
      url: 'https://www.instagram.com/Fake_Teacher/',
    });
    await h.drain();
    expect((await items(a.id)).items.map((i) => i.key)).toEqual([
      'instagram:IgReelAAA01',
      'instagram:IgSlideCAR1',
      'instagram:IgSlideCAR3',
    ]);
    expect(h.lister.calls.at(-1)).toMatchObject({
      url: 'https://www.instagram.com/fake_teacher/posts/',
      maxPosts: 300,
    });
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${a.id}`)).name).toBe(
      '@fake_teacher',
    );
  });

  it('COL-1.21, COL-3.11, COL-3.14, COL-10.3, COL-11.3: one video of a multi-video post is downloaded on its own, with the caption as title', async () => {
    const id = await saved();
    const k = await keyed(id);
    await act(id, { mode: 'download', itemIds: [k.IgSlideCAR3!.id], prefill: NO_PREFILL });
    await h.drain();
    const after = await keyed(id);
    expect(after.IgSlideCAR3!.status).toBe('downloaded');
    expect(after.IgSlideCAR1!.status).toBe('not-in-library');
    const v = await h.api<VideoDetail>('GET', `/api/videos/${after.IgSlideCAR3!.videoId}`);
    expect(v).toMatchObject({
      title: 'Three angles of the same move',
      sourceKey: 'instagram:IgSlideCAR3',
      sourceUrl: 'https://www.instagram.com/p/IgPostCAR01/?img_index=3',
      sourceAccount: 'instagram:fake_teacher',
    });
    // Instagram links use the Instagram sign-in and 3 s between yt-dlp requests (COL-1, COL-10).
    expect(h.downloader.calls.map((c) => [c.op, c.signedIn, c.sleep])).toEqual([
      ['probe', true, 3],
      ['download', true, 3],
    ]);
    await h.api('PATCH', '/api/settings', { collections: { instagramLinksUseSignIn: false } });
    await act(id, { mode: 'link', itemIds: [k.IgSlideCAR1!.id], prefill: NO_PREFILL });
    await h.drain();
    expect(h.downloader.calls.at(-1)).toMatchObject({ op: 'probe', signedIn: false, sleep: 3 });
  });
});

describe('careful with Instagram (COL-10)', () => {
  it('COL-10.3: Instagram jobs start at least the set number of seconds apart', async () => {
    const id = await saved();
    h.ctx.services.settings.set('instagram.spacingSeconds', 1);
    const all = (await items(id)).items;
    await act(id, { mode: 'link', itemIds: [all[0]!.id, all[3]!.id], prefill: NO_PREFILL });
    await h.drain(20_000);
    const probes = h.downloader.calls.filter((c) => c.op === 'probe');
    expect(probes).toHaveLength(2);
    const gap = probes[1]!.at - probes[0]!.at;
    expect(gap).toBeGreaterThanOrEqual(1000);
    expect(gap).toBeLessThan(3000);
  });

  it('COL-10.1, COL-10.2: gallery-dl waits between requests as set in Settings, never less than 3 s, with retries off', async () => {
    await h.api('PATCH', '/api/settings', {
      collections: { instagramSleepMin: 10, instagramSleepMax: 20 },
    });
    await saved();
    expect(h.lister.calls.at(-1)!.sleepRequest).toEqual([10, 20]);
    h.ctx.services.settings.set('instagram.sleepMin', 1);
    h.ctx.services.settings.set('instagram.sleepMax', 2);
    await saved();
    expect(h.lister.calls.at(-1)!.sleepRequest).toEqual([3, 3]);
  });

  it('COL-10.5, COL-10.8, COL-10.9, COL-10.10, COL-10.12, COL-10.13, COL-10.14: a challenge stops all Instagram work: no retry, waiting jobs paused, refresh refused, YouTube goes on', async () => {
    const igId = await saved();
    const liked = (await byKind('liked')).id;
    await h.api('POST', `/api/collections/${liked}/refresh`);
    await h.drain();
    h.ctx.services.queue.pauseQueue('network', true);
    await act(igId, { mode: 'link', all: true, prefill: NO_PREFILL });
    await act(liked, {
      mode: 'link',
      itemIds: [(await items(liked)).items[0]!.id],
      prefill: NO_PREFILL,
    });
    h.downloader.instagramError = FAKE_CHALLENGE_MESSAGE;
    h.ctx.services.queue.pauseQueue('network', false);
    await h.drain();

    const ov = await overview();
    expect(ov.instagramStop).toMatchObject({ kind: 'challenge' });
    expect(ov.instagramStop!.message).toContain('challenge page');
    const resolves = jobs().filter((j) => j.type === 'resolve');
    const ig = resolves.filter((j) => j.url?.includes('instagram.com'));
    expect(ig.map((j) => j.status)).toEqual(['error', 'paused', 'paused', 'paused']);
    expect(ig.slice(1).every((j) => j.error === stoppedMarker('instagram'))).toBe(true);
    expect(resolves.find((j) => j.url?.includes('youtube.com'))!.status).toBe('done');
    // Only the first Instagram job ran: nothing was retried.
    expect(h.downloader.calls.filter((c) => c.url.includes('instagram.com'))).toHaveLength(1);
    const statuses = Object.values(await keyed(igId)).map((i) => i.status);
    expect(statuses).toEqual(['not-in-library', 'queued', 'queued', 'queued']);
    // Refreshes are refused; new Instagram jobs wait paused.
    await h.api('POST', `/api/collections/${igId}/refresh`, undefined, 409);
    const sync = await h.api<{ id: number }>('POST', '/api/collections', { url: COLLECTION_LINK });
    await h.drain();
    expect(
      (await h.api<CollectionDetail>('GET', `/api/collections/${sync.id}`)).refreshStatus,
    ).toBe('stopped');
    await h.api('POST', '/api/add', {
      text: 'https://www.instagram.com/reel/IgNewReel01/',
      mode: 'link',
    });
    await h.drain();
    expect(jobs().find((j) => j.url?.includes('IgNewReel01'))!.status).toBe('paused');

    // Resume: the paused jobs go back to the queue; the failed one is not retried by itself.
    const r = await h.api<{ resumed: number }>('POST', '/api/instagram/resume');
    expect(r.resumed).toBe(4); // the 3 items and the pasted reel
    await h.drain();
    expect((await overview()).instagramStop).toBeNull();
    const after = Object.values(await keyed(igId)).map((i) => i.status);
    expect(after).toEqual(['not-in-library', 'linked', 'linked', 'linked']);
    expect((await keyed(igId)).IgReelAAA01!.error).toContain('challenge');
    await h.api('POST', `/api/collections/${igId}/refresh`);
    await h.drain();
    // The collection pasted while stopped is listed on its next visit.
    expect(
      (await h.api<CollectionDetail>('POST', `/api/collections/${sync.id}/visit`)).refreshStatus,
    ).toBe('queued');
    await h.drain();
    expect((await items(sync.id)).items).toHaveLength(3);
  });

  it('COL-9.7, COL-10.5, COL-10.6, COL-10.7, COL-10.14: a listing stopped by a challenge keeps what it read; rate limits and login redirects stop too', async () => {
    const c = await h.api<{ id: number }>('POST', '/api/collections', {
      url: 'https://www.instagram.com/challenge_me/',
    });
    await h.drain();
    let d = await h.api<CollectionDetail>('GET', `/api/collections/${c.id}`);
    expect(d.refreshStatus).toBe('challenge');
    expect((await items(c.id)).items.map((i) => i.key)).toEqual(['instagram:IgReelBBB02']);
    expect((await overview()).instagramStop?.kind).toBe('challenge');
    await h.api('POST', '/api/instagram/resume');

    const sid = (await byKind('saved')).id;
    h.lister.failNext(INSTAGRAM_SAVED_URL, '[instagram][error] HTTP Error 429: Too Many Requests');
    await h.api('POST', `/api/collections/${sid}/refresh`);
    await h.drain();
    d = await h.api<CollectionDetail>('GET', `/api/collections/${sid}`);
    expect(d.refreshStatus).toBe('rate-limited');
    expect((await overview()).instagramStop?.kind).toBe('rate-limited');
    await h.api('POST', '/api/instagram/resume');

    h.lister.failNext(
      INSTAGRAM_SAVED_URL,
      '[instagram][error] HTTP redirect to login page (https://www.instagram.com/accounts/login/)',
    );
    await h.api('POST', `/api/collections/${sid}/refresh`);
    await h.drain();
    expect((await overview()).instagramStop?.kind).toBe('signed-out');
    expect((await h.api<SignInStatus>('GET', '/api/signin')).sites.instagram).toBe('signed-out');
    // YouTube is not affected.
    const liked = (await byKind('liked')).id;
    await h.api('POST', `/api/collections/${liked}/refresh`);
    await h.drain();
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${liked}`)).refreshStatus).toBe(
      'ok',
    );
  });

  it('COL-10.5, COL-10.6, COL-10.7: other Instagram errors fail the job without stopping Instagram', async () => {
    const sid = (await byKind('saved')).id;
    h.lister.failNext(INSTAGRAM_SAVED_URL, '[instagram][error] Unable to parse response');
    await h.api('POST', `/api/collections/${sid}/refresh`);
    await h.drain();
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${sid}`)).refreshStatus).toBe(
      'error',
    );
    expect((await overview()).instagramStop).toBeNull();
  });

  it('diagnostics: Diagnostics show the gallery-dl version', async () => {
    const d = await h.api<Diagnostics>('GET', '/api/diagnostics');
    expect(d.tools.find((t) => t.name === 'gallery-dl')).toEqual({
      name: 'gallery-dl',
      version: 'fake-gallery-dl 1.0',
      error: null,
    });
  });
});
