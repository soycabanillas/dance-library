import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  CollectionActResult,
  CollectionDetail,
  CollectionItemsPage,
  CollectionsOverview,
  CollectionSummary,
  InstagramSyncRequest,
  InstagramSyncResult,
  Prefill,
} from '../../src/shared/types.ts';
import { FAKE_IG_COLLECTION } from '../../src/server/adapters/fakes/world.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

// Synthetic account and collections only (the fake world has one listable saved collection, "lindy-moves").
let h: Harness;
beforeEach(async () => {
  h = await createHarness({ startQueue: true });
});
afterEach(async () => {
  await h.close();
});

const LINDY_ID = FAKE_IG_COLLECTION.id;
const SHIM_ID = '17900000000000002';
const BIG_APPLE_ID = '17900000000000003';
const link = (slug: string, id: string) => `https://www.instagram.com/fake_me/saved/${slug}/${id}/`;
const LINDY = { url: link('lindy-moves', LINDY_ID), name: 'Lindy moves' };
const SHIM = { url: link('shim-sham', SHIM_ID), name: 'Shim Sham!' };
const BIG_APPLE = { url: link('big-apple', BIG_APPLE_ID), name: 'Big Apple' };

const sync = (body: InstagramSyncRequest, expectStatus?: number) =>
  h.api<InstagramSyncResult>('POST', '/api/collections/instagram-sync', body, expectStatus);
const overview = () => h.api<CollectionsOverview>('GET', '/api/collections');
const savedCollections = async (): Promise<CollectionSummary[]> =>
  (await overview()).collections.filter((c) => c.kind === 'collection');
const byExternal = async (id: string): Promise<CollectionSummary | undefined> =>
  (await savedCollections()).find((c) => c.url.endsWith(`/${id}/`));
const jobs = () => h.ctx.db.all<{ type: string }>('SELECT type FROM jobs ORDER BY id');
const NO_PREFILL: Prefill = { addTag: false, valueIds: [], remember: false };

describe('Sync your Instagram saved collections (COL-12)', () => {
  it('COL-9.6, COL-12.18, COL-12.25, COL-12.26, COL-12.35: a sync adds your saved collections with their Instagram names and lists none; opening one lists it', async () => {
    const r = await sync({ complete: true, collections: [LINDY, SHIM] });
    expect(r).toEqual({
      added: ['Lindy moves', 'Shim Sham!'],
      renamed: [],
      gone: [],
      back: [],
      unchanged: 0,
    });
    await h.drain();
    expect(h.lister.calls).toEqual([]);
    expect(jobs().filter((j) => j.type === 'collection-refresh')).toEqual([]);

    const list = await savedCollections();
    expect(list.map((c) => [c.name, c.origin, c.refreshStatus, c.goneAt])).toEqual([
      ['Lindy moves', 'account', 'never', null],
      ['Shim Sham!', 'account', 'never', null],
    ]);
    const lindy = list[0]!;
    expect(lindy).toMatchObject({
      owner: 'fake_me',
      url: `https://www.instagram.com/me/saved/lindy-moves/${LINDY_ID}/`,
      webUrl: LINDY.url,
    });

    // First open lists it (COL-9), with the usual pacing and sign-in.
    await h.api('POST', `/api/collections/${lindy.id}/visit`);
    await h.drain();
    expect(h.lister.calls).toEqual([{ url: lindy.url, signedIn: true, sleepRequest: [8, 15] }]);
    const page = await h.api<CollectionItemsPage>('GET', `/api/collections/${lindy.id}/items`);
    expect(page.counts.all).toBe(3);
  });

  it('COL-12.24, COL-12.27, COL-12.29, COL-12.30, COL-12.31, COL-12.32, COL-12.35: a second sync renames by ID and marks missing ones gone, keeping items, choices, visits and library videos', async () => {
    await sync({ complete: true, collections: [LINDY, SHIM] });
    const lindy = (await byExternal(LINDY_ID))!;
    await h.api('POST', `/api/collections/${lindy.id}/visit`);
    await h.drain();
    const items = await h.api<CollectionItemsPage>('GET', `/api/collections/${lindy.id}/items`);
    const act = await h.api<CollectionActResult>('POST', `/api/collections/${lindy.id}/act`, {
      mode: 'link',
      itemIds: [items.items[0]!.id],
      prefill: { ...NO_PREFILL, addTag: true, remember: true },
    });
    expect(act.queued).toBe(1);
    await h.drain();
    const before = await h.api<CollectionDetail>('GET', `/api/collections/${lindy.id}`);
    const videosBefore = h.ctx.db.all<{ id: string }>('SELECT id FROM videos');
    expect(videosBefore).toHaveLength(1);

    // Lindy renamed on Instagram, Shim Sham deleted there, Big Apple new.
    const renamed = { url: link('lindy-hop-moves', LINDY_ID), name: 'Lindy Hop moves' };
    const r = await sync({ complete: true, collections: [renamed, BIG_APPLE] });
    expect(r).toEqual({
      added: ['Big Apple'],
      renamed: [{ from: 'Lindy moves', to: 'Lindy Hop moves' }],
      gone: ['Shim Sham!'],
      back: [],
      unchanged: 0,
    });

    const after = await h.api<CollectionDetail>('GET', `/api/collections/${lindy.id}`);
    expect(after).toMatchObject({
      id: lindy.id,
      name: 'Lindy Hop moves',
      webUrl: renamed.url,
      url: `https://www.instagram.com/me/saved/lindy-hop-moves/${LINDY_ID}/`,
      itemCount: before.itemCount,
      lastRefreshedAt: before.lastRefreshedAt,
      refreshStatus: 'ok',
      previousVisitAt: before.previousVisitAt,
      prefill: before.prefill,
      goneAt: null,
    });
    expect(after.prefill.remember).toBe(true);

    const shim = (await byExternal(SHIM_ID))!;
    expect(shim.goneAt).not.toBeNull();
    expect(shim.name).toBe('Shim Sham!');
    const shimDetail = await h.api<CollectionDetail>('GET', `/api/collections/${shim.id}`);
    expect(shimDetail.goneAt).toBe(shim.goneAt);
    expect(h.ctx.db.all<{ id: string }>('SELECT id FROM videos')).toEqual(videosBefore);
    expect(await savedCollections()).toHaveLength(3);

    // Shim Sham is back on Instagram: the mark goes; running the same sync again changes nothing.
    const again = { complete: true, collections: [renamed, BIG_APPLE, SHIM] };
    expect(await sync(again)).toEqual({
      added: [],
      renamed: [],
      gone: [],
      back: ['Shim Sham!'],
      unchanged: 2,
    });
    expect((await byExternal(SHIM_ID))!.goneAt).toBeNull();
    expect(await sync(again)).toEqual({
      added: [],
      renamed: [],
      gone: [],
      back: [],
      unchanged: 3,
    });
    expect(await savedCollections()).toHaveLength(3);
    await h.drain();
    expect(h.lister.calls).toHaveLength(1); // only the one visit listed anything
  });

  it('COL-3.4, COL-3.5, COL-12.24, COL-12.28, COL-12.33: a pasted collection is matched by ID; a name you gave it wins; removing one hides it, so the next sync does not bring it back', async () => {
    const pasted = await h.api<{ id: number }>('POST', '/api/collections', { url: LINDY.url });
    await h.drain();
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${pasted.id}`)).name).toBe(
      'lindy moves',
    );
    await sync({ complete: true, collections: [LINDY, SHIM] });
    const lindy = (await byExternal(LINDY_ID))!;
    expect(lindy).toMatchObject({ id: pasted.id, name: 'Lindy moves', origin: 'pasted' });

    await h.api('PATCH', `/api/collections/${pasted.id}`, { name: 'My Lindy' });
    await sync({ complete: true, collections: [{ ...LINDY, name: 'Lindy!' }, SHIM] });
    expect((await byExternal(LINDY_ID))!.name).toBe('My Lindy');

    // Removing a saved collection hides it, pasted or synced; a sync doesn't show it again.
    const shim = (await byExternal(SHIM_ID))!;
    await h.api('DELETE', `/api/collections/${pasted.id}`);
    await h.api('DELETE', `/api/collections/${shim.id}`);
    expect(await savedCollections()).toEqual([]);
    const r = await sync({ complete: true, collections: [LINDY, SHIM] });
    expect(r).toEqual({ added: [], renamed: [], gone: [], back: [], unchanged: 0 });
    expect(await savedCollections()).toEqual([]);

    // Pasting its link shows it again, with its items.
    const back = await h.api<{ id: number; created: boolean }>('POST', '/api/collections', {
      url: LINDY.url,
    });
    expect(back).toEqual({ id: pasted.id, created: false });
    await h.drain();
    expect((await byExternal(LINDY_ID))!.itemCount).toBe(3);
  });

  it('COL-12.27: a rename by a sync while the collection is being listed is kept', async () => {
    await sync({ complete: true, collections: [LINDY] });
    const lindy = (await byExternal(LINDY_ID))!;
    const list = h.lister.instagram.bind(h.lister);
    h.lister.instagram = async (url, opts) => {
      await sync({ complete: true, collections: [{ ...LINDY, name: 'Lindy Hop moves' }] });
      return list(url, opts);
    };
    await h.api('POST', `/api/collections/${lindy.id}/visit`);
    await h.drain();
    expect(await h.api<CollectionDetail>('GET', `/api/collections/${lindy.id}`)).toMatchObject({
      name: 'Lindy Hop moves',
      refreshStatus: 'ok',
      itemCount: 3,
    });
  });

  it('COL-12.19, COL-12.20, COL-12.22: a partial list marks nothing gone; bad links, an ID twice or an empty complete list are refused and change nothing', async () => {
    await sync({ complete: true, collections: [LINDY, SHIM] });
    expect(await sync({ complete: false, collections: [BIG_APPLE] })).toEqual({
      added: ['Big Apple'],
      renamed: [],
      gone: [],
      back: [],
      unchanged: 0,
    });
    expect((await savedCollections()).map((c) => c.goneAt)).toEqual([null, null, null]);

    const snapshot = JSON.stringify(h.ctx.db.all('SELECT * FROM collections ORDER BY id'));
    for (const bad of [
      { complete: true, collections: [] },
      { complete: true, collections: [LINDY, { ...LINDY, name: 'Twice' }] },
      {
        complete: true,
        collections: [LINDY, { url: 'https://www.instagram.com/fake_teacher/', name: 'x' }],
      },
      {
        complete: true,
        collections: [{ url: 'https://www.youtube.com/playlist?list=PLx', name: 'x' }],
      },
      { complete: true, collections: [{ ...LINDY, name: '   ' }] },
      { complete: true, collections: [{ ...LINDY, name: 'x'.repeat(201) }] },
      { collections: [LINDY] },
    ]) {
      await sync(bad as InstagramSyncRequest, 400);
    }
    expect(JSON.stringify(h.ctx.db.all('SELECT * FROM collections ORDER BY id'))).toBe(snapshot);
  });

  it('COL-12.23: a sync works while Instagram work is stopped and never calls Instagram or reads the sign-in', async () => {
    h.ctx.services.instagram.trigger('challenge', 'checkpoint_required');
    const r = await sync({ complete: true, collections: [LINDY, SHIM, BIG_APPLE] });
    expect(r.added).toHaveLength(3);
    await h.drain();
    expect(h.lister.calls).toEqual([]);
    expect(h.signIn.reads).toBe(0);
    expect(jobs()).toEqual([]);
    // Saved (all posts) is untouched and still there.
    expect((await overview()).collections.filter((c) => c.kind === 'saved')).toHaveLength(1);
  });

  it('COL-12.19: takes up to 500 collections and names of 1 to 200 characters; one more is refused and changes nothing', async () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        url: link(`list-${i}`, `1790000000002${String(1000 + i)}`),
        name: i === 0 ? 'x'.repeat(200) : 'x',
      }));
    await sync({ complete: true, collections: many(501) }, 400);
    await sync({ complete: true, collections: [{ ...LINDY, name: '' }] }, 400);
    await sync({ complete: true, collections: [{ ...LINDY, name: 'x'.repeat(201) }] }, 400);
    expect(await savedCollections()).toEqual([]);
    expect((await sync({ complete: true, collections: many(500) })).added).toHaveLength(500);
    // An empty list is fine when it isn't the whole page.
    expect((await sync({ complete: false, collections: [] })).gone).toEqual([]);
  });

  it('COL-12.34: a sync leaves Saved (all posts) and Instagram accounts as they are', async () => {
    const saved = (await overview()).collections.find((c) => c.kind === 'saved')!;
    await h.api('POST', '/api/collections', { url: 'https://www.instagram.com/fake_teacher/' });
    await h.api('POST', `/api/collections/${saved.id}/visit`);
    await h.drain();
    const others = () =>
      h.ctx.db.all("SELECT * FROM collections WHERE kind IN ('saved', 'account') ORDER BY id");
    const before = others();
    expect(before).toHaveLength(2);
    await sync({ complete: true, collections: [LINDY] });
    await sync({ complete: true, collections: [SHIM] });
    expect(others()).toEqual(before);
  });
});
