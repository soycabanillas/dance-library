import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AccountLink,
  CollectionAccount,
  CollectionActResult,
  CollectionDetail,
  CollectionItemsPage,
  CollectionsOverview,
  CollectionSummary,
  Prefill,
  SignInStatus,
  VideoDetail,
  VideoPage,
} from '../../src/shared/types.ts';
import type { ListOptions } from '../../src/server/adapters/types.ts';
import { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import {
  FAKE_CHANNEL,
  FAKE_OTHER_CHANNEL,
  FAKE_TEACHER_CHANNEL,
} from '../../src/server/adapters/fakes/world.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { G, V } from '../helpers/fixtures.ts';

let h: Harness;
let clock: FakeClock;
beforeEach(async () => {
  clock = new FakeClock('2026-03-01T10:00:00.000Z');
  h = await createHarness({ clock, startQueue: true });
});
afterEach(async () => {
  await h.close();
});

const NO_PREFILL: Prefill = { addTag: false, valueIds: [], remember: false };
const LINDY_PLAYLIST = 'https://www.youtube.com/playlist?list=PLfakelindybasics000000000000000';

const overview = () => h.api<CollectionsOverview>('GET', '/api/collections');
async function collection(name: string): Promise<CollectionSummary> {
  const c = (await overview()).collections.find((x) => x.name === name);
  if (!c) throw new Error(`no collection ${name}`);
  return c;
}
const items = (id: number, filter: 'all' | 'not-in-library' = 'all') =>
  h.api<CollectionItemsPage>('GET', `/api/collections/${id}/items?filter=${filter}`);
const statuses = async (id: number) =>
  Object.fromEntries((await items(id)).items.map((i) => [i.key.replace(/^\w+:/, ''), i.status]));
const act = (id: number, body: object) =>
  h.api<CollectionActResult>('POST', `/api/collections/${id}/act`, body);
const refresh = async (id: number) => {
  await h.api('POST', `/api/collections/${id}/refresh`);
  await h.drain();
};
const videos = async () => (await h.api<VideoPage>('GET', '/api/videos?sort=added')).items;
const detail = (id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
async function liked(): Promise<number> {
  const c = await collection('Liked videos');
  await refresh(c.id);
  return c.id;
}

describe('sign-in from the browser (COL-1)', () => {
  it('COL-1: one read of the browser sign-in serves many runs and is forgotten after the memory time', async () => {
    await h.api('POST', '/api/collections/discover-youtube');
    await h.drain();
    expect(h.signIn.reads).toBe(1);
    const st = await h.api<SignInStatus>('GET', '/api/signin');
    expect(st).toMatchObject({
      browser: 'chrome',
      profile: 'Default',
      inMemory: true,
      sites: { youtube: 'signed-in', instagram: 'signed-in' },
    });
    expect(st.forgetAt).toBe('2026-03-01T11:00:00.000Z');
    for (const name of ['Liked videos', 'Watch later', 'Lindy basics']) {
      await refresh((await collection(name)).id);
    }
    expect(h.signIn.reads).toBe(1);
    // Used a minute ago: still in memory. Unused for over an hour: read again (a new Keychain prompt).
    clock.advanceMs(59 * 60_000);
    await refresh((await collection('Liked videos')).id);
    expect(h.signIn.reads).toBe(1);
    clock.advanceMs(61 * 60_000);
    expect((await h.api<SignInStatus>('GET', '/api/signin')).inMemory).toBe(false);
    await refresh((await collection('Liked videos')).id);
    expect(h.signIn.reads).toBe(2);
    // "Forget sign-in now".
    expect((await h.api<SignInStatus>('POST', '/api/signin/forget')).inMemory).toBe(false);
    await refresh((await collection('Liked videos')).id);
    expect(h.signIn.reads).toBe(3);
    // Changing the browser forgets it too.
    await h.api('PATCH', '/api/settings', { collections: { signInProfile: 'Profile 1' } });
    expect((await h.api<SignInStatus>('GET', '/api/signin')).inMemory).toBe(false);
  });

  it('COL-1: each run gets a private cookie file with one site, deleted after the run, also when it fails', async () => {
    const seen: { path: string; mode: number; dirMode: number; text: string }[] = [];
    const original = h.lister.youtube.bind(h.lister);
    h.lister.youtube = async (url: string, opts: ListOptions) => {
      if (opts.cookies?.kind === 'file') {
        const p = opts.cookies.path;
        seen.push({
          path: p,
          mode: statSync(p).mode & 0o777,
          dirMode: statSync(dirname(p)).mode & 0o777,
          text: readFileSync(p, 'utf8'),
        });
      }
      return original(url, opts);
    };
    const id = (await collection('Liked videos')).id;
    await refresh(id);
    h.lister.failNext('https://www.youtube.com/playlist?list=LL', 'ERROR: something broke');
    await refresh(id);
    expect(seen).toHaveLength(2);
    for (const s of seen) {
      expect(s.mode).toBe(0o600);
      expect(s.dirMode).toBe(0o700);
      expect(s.text).toContain('fake-sapisid-value');
      expect(s.text).not.toContain('fake-ig-session'); // only the site that is listed
      expect(existsSync(s.path)).toBe(false);
      expect(s.path.startsWith(h.ctx.services.signIn.tempRoot())).toBe(true);
      expect(s.path.startsWith(h.ctx.paths.root)).toBe(false); // never inside the library (or its backup)
    }
    expect(readdirSync(h.ctx.services.signIn.tempRoot())).toEqual([]);
    // Leftovers of a crash are removed at start.
    const leftover = join(h.ctx.services.signIn.tempRoot(), 'run-crash', 'cookies.txt');
    mkdirSync(dirname(leftover), { recursive: true });
    writeFileSync(leftover, 'x');
    h.ctx.services.signIn.cleanupLeftovers();
    expect(existsSync(leftover)).toBe(false);
    // Closing the app removes this library's temp folder too.
    await refresh(id);
    const temp = h.ctx.services.signIn.tempRoot();
    expect(existsSync(temp)).toBe(true);
    await h.close();
    expect(existsSync(temp)).toBe(false);
    h = await createHarness({ startQueue: true }); // for afterEach
  });

  it('COL-1: cookies never reach the database, job payloads, errors or logs', async () => {
    await h.api('POST', '/api/collections/discover-youtube');
    await h.drain();
    const id = await liked();
    await act(id, { mode: 'download', all: true, prefill: NO_PREFILL });
    await h.drain();
    // A private video is retried with the sign-in.
    const priv = await collection('Private practice');
    await refresh(priv.id);
    await act(priv.id, { mode: 'link', all: true, prefill: NO_PREFILL });
    await h.drain();
    h.ctx.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const secrets = [
      'fake-sapisid-value',
      'fake-login-info',
      'fake-google-sid',
      'fake-ig-session',
      'fake-csrf',
    ];
    const files = [
      h.ctx.paths.db,
      h.ctx.paths.logFile,
      ...readdirSync(h.ctx.paths.videos).map((v) => join(h.ctx.paths.videos, v, 'video.json')),
    ];
    for (const f of files.filter((x) => existsSync(x))) {
      const bytes = readFileSync(f).toString('latin1');
      for (const s of secrets) expect(bytes.includes(s), `${s} in ${f}`).toBe(false);
    }
  });

  it('COL-1: only private, age-restricted or members-only YouTube videos use the sign-in, on a retry', async () => {
    const priv = (await collection('Liked videos')).id;
    await refresh(priv);
    await act(priv, {
      mode: 'link',
      itemIds: [(await items(priv)).items[0]!.id],
      prefill: NO_PREFILL,
    });
    await h.drain();
    expect(h.downloader.calls.filter((c) => c.op === 'probe').map((c) => c.signedIn)).toEqual([
      false,
    ]);
    await h.api('POST', '/api/collections', {
      url: 'https://www.youtube.com/playlist?list=PLfakeprivatepractice0000000000',
    });
    await h.drain();
    const pp = await collection('Private practice');
    const privItem = (await items(pp.id)).items.find((i) => i.key === 'youtube:privvideo01')!;
    await act(pp.id, { mode: 'download', itemIds: [privItem.id], prefill: NO_PREFILL });
    await h.drain();
    const privCalls = h.downloader.calls.filter((c) => c.url.includes('privvideo01'));
    expect(privCalls.map((c) => [c.op, c.signedIn])).toEqual([
      ['probe', false],
      ['probe', true],
      ['download', false],
      ['download', true],
    ]);
    expect((await statuses(pp.id)).privvideo01).toBe('downloaded');
  });

  it('COL-1: signed out or not allowed stops the listing with a clear status', async () => {
    const id = (await collection('Liked videos')).id;
    h.signIn.signOut('youtube');
    await refresh(id);
    let c = await h.api<CollectionDetail>('GET', `/api/collections/${id}`);
    expect(c.refreshStatus).toBe('signed-out');
    expect(c.refreshError).toMatch(/signed out of YouTube in Chrome/);
    expect((await h.api<SignInStatus>('GET', '/api/signin')).sites).toEqual({
      youtube: 'signed-out',
      instagram: 'signed-in',
    });
    await h.api('POST', '/api/signin/forget');
    h.signIn.mode = 'not-allowed';
    await refresh(id);
    c = await h.api<CollectionDetail>('GET', `/api/collections/${id}`);
    expect(c.refreshStatus).toBe('not-allowed');
    expect((await h.api<SignInStatus>('GET', '/api/signin')).sites.youtube).toBe('not-allowed');
    expect(h.lister.calls).toHaveLength(0); // the tool never ran
  });
});

describe('YouTube collections (COL-2, COL-9)', () => {
  it('COL-2: Liked, Watch later and Instagram Saved are there from the start; "Find my playlists" adds yours', async () => {
    let names = (await overview()).collections.map((c) => [c.site, c.kind, c.name]);
    expect(names).toEqual([
      ['instagram', 'saved', 'Saved'],
      ['youtube', 'liked', 'Liked videos'],
      ['youtube', 'watchlater', 'Watch later'],
    ]);
    const { jobId } = await h.api<{ jobId: number }>('POST', '/api/collections/discover-youtube');
    expect(jobId).toBeGreaterThan(0);
    await h.drain();
    names = (await overview()).collections
      .filter((c) => c.site === 'youtube')
      .map((c) => [c.kind, c.name]);
    expect(names).toEqual([
      ['liked', 'Liked videos'],
      ['watchlater', 'Watch later'],
      ['playlist', 'Lindy basics'],
      ['playlist', 'Private practice'],
    ]);
    expect(h.lister.calls.at(-1)).toEqual({
      url: 'https://www.youtube.com/feed/playlists',
      signedIn: true,
    });
  });

  it('COL-2, COL-9: a pasted playlist or channel is listed right away; pasting it again finds the same one', async () => {
    const a = await h.api<{ id: number; created: boolean }>('POST', '/api/collections', {
      url: LINDY_PLAYLIST,
    });
    expect(a.created).toBe(true);
    await h.drain();
    const c = await h.api<CollectionDetail>('GET', `/api/collections/${a.id}`);
    expect(c).toMatchObject({
      name: 'Lindy basics',
      origin: 'pasted',
      refreshStatus: 'ok',
      itemCount: 3,
    });
    expect(c.lastRefreshedAt).toBe('2026-03-01T10:00:00.000Z');
    expect(
      await h.api<{ id: number; created: boolean }>('POST', '/api/collections', {
        url: `${LINDY_PLAYLIST}&si=x`,
      }),
    ).toEqual({ id: a.id, created: false });
    // A channel lists its videos and its Shorts.
    const ch = await h.api<{ id: number }>('POST', '/api/collections', {
      url: `https://www.youtube.com/${FAKE_CHANNEL.handle}/videos`,
    });
    await h.drain();
    expect((await items(ch.id)).items.map((i) => i.key)).toEqual([
      'youtube:chanvideo01',
      'youtube:chanvideo02',
      'youtube:chanshort01',
    ]);
    expect(h.lister.calls.slice(-2).map((x) => x.url)).toEqual([
      `https://www.youtube.com/${FAKE_CHANNEL.handle}/videos`,
      `https://www.youtube.com/${FAKE_CHANNEL.handle}/shorts`,
    ]);
    await h.api(
      'POST',
      '/api/collections',
      { url: 'https://www.youtube.com/watch?v=likedvid001' },
      400,
    );
  });

  it('COL-9: lists are stored; opening shows them without asking the site; Refresh picks up changes', async () => {
    const id = await liked();
    const calls = h.lister.calls.length;
    const first = await items(id);
    expect(first.items.map((i) => i.title)).toEqual([
      'Swingout variations',
      'Social at the ballroom',
      'Charleston basics',
      'Class recap with chapters',
    ]);
    expect(first.items[0]).toMatchObject({
      author: FAKE_TEACHER_CHANNEL.name,
      accountKey: `youtube:channel:${FAKE_TEACHER_CHANNEL.id}`,
      durationMs: 2000,
      preview: {
        kind: 'embed',
        url: 'https://www.youtube-nocookie.com/embed/likedvid001?autoplay=1',
      },
    });
    await h.api('POST', `/api/collections/${id}/visit`);
    await items(id);
    expect(h.lister.calls.length).toBe(calls);
    // On the site: one removed, one added.
    h.lister.removed.set(
      'https://www.youtube.com/playlist?list=LL',
      new Set(['youtube:likedvid002']),
    );
    h.lister.extra.set('https://www.youtube.com/playlist?list=LL', [
      {
        ...first.items[0]!,
        key: 'youtube:wlatervid01',
        url: 'https://www.youtube.com/watch?v=wlatervid01',
        title: 'Balboa pull back',
        thumbnailUrl: null,
        description: null,
        accountId: FAKE_OTHER_CHANNEL.id,
        part: null,
        partCount: null,
      },
    ]);
    await refresh(id);
    expect((await items(id)).items.map((i) => i.key)).toEqual([
      'youtube:likedvid001',
      'youtube:likedvid003',
      'youtube:chaplikes01',
      'youtube:wlatervid01',
    ]);
    // A failed refresh keeps the stored list.
    h.lister.failNext('https://www.youtube.com/playlist?list=LL', 'ERROR: network down');
    await refresh(id);
    const after = await items(id);
    expect(after.refreshStatus).toBe('error');
    expect(after.refreshError).toContain('network down');
    expect(after.items).toHaveLength(4);
  });

  it('COL-9: a collection never listed is listed the first time it is opened', async () => {
    const id = (await collection('Watch later')).id;
    expect((await collection('Watch later')).refreshStatus).toBe('never');
    const d = await h.api<CollectionDetail>('POST', `/api/collections/${id}/visit`);
    expect(d.refreshStatus).toBe('queued');
    await h.drain();
    expect((await items(id)).items.map((i) => i.key)).toEqual([
      'youtube:wlatervid01',
      'youtube:wlatervid02',
    ]);
    await h.api('POST', `/api/collections/${id}/visit`);
    await h.drain();
    expect(h.lister.calls.filter((c) => c.url.includes('list=WL'))).toHaveLength(1);
  });

  it('COL-2: removing a pasted list deletes it; a list from your account is hidden', async () => {
    const a = await h.api<{ id: number }>('POST', '/api/collections', { url: LINDY_PLAYLIST });
    await h.drain();
    await h.api('DELETE', `/api/collections/${a.id}`);
    await h.api('GET', `/api/collections/${a.id}`, undefined, 404);
    const wl = await collection('Watch later');
    await h.api('DELETE', `/api/collections/${wl.id}`);
    expect((await overview()).collections.map((c) => c.name)).not.toContain('Watch later');
    await h.api('PATCH', `/api/collections/${(await collection('Liked videos')).id}`, {
      name: 'My likes',
    });
    expect((await overview()).collections.map((c) => c.name)).toContain('My likes');
  });
});

describe('items against the library (COL-4, COL-6, COL-11)', () => {
  it('COL-4, COL-11: each item shows Downloaded, Linked, In queue or Not in library, and can be filtered', async () => {
    const id = await liked();
    const page = await items(id);
    const [a, b] = page.items;
    h.ctx.services.queue.pauseQueue('network', true);
    await act(id, { mode: 'download', itemIds: [a!.id], prefill: NO_PREFILL });
    await act(id, { mode: 'link', itemIds: [b!.id], prefill: NO_PREFILL });
    expect(await statuses(id)).toEqual({
      likedvid001: 'queued',
      likedvid002: 'queued',
      likedvid003: 'not-in-library',
      chaplikes01: 'not-in-library',
    });
    h.ctx.services.queue.pauseQueue('network', false);
    await h.drain();
    expect(await statuses(id)).toEqual({
      likedvid001: 'downloaded',
      likedvid002: 'linked',
      likedvid003: 'not-in-library',
      chaplikes01: 'not-in-library',
    });
    const filtered = await items(id, 'not-in-library');
    expect(filtered.items.map((i) => i.key)).toEqual([
      'youtube:likedvid003',
      'youtube:chaplikes01',
    ]);
    expect(filtered.counts).toEqual({ all: 4, notInLibrary: 2, new: 0 });
    const lib = await videos();
    expect(page.items.find((i) => i.key === 'youtube:likedvid001')!.videoId).toBeNull();
    expect((await items(id)).items[0]!.videoId).toBe(
      lib.find((v) => v.title === 'Swingout variations')!.id,
    );
    expect((await collection('Liked videos')).notInLibraryCount).toBe(2);
  });

  it('COL-4: items first seen after your previous visit are marked new', async () => {
    const id = await liked();
    await h.api('POST', `/api/collections/${id}/visit`);
    expect((await items(id)).counts.new).toBe(0); // first visit: nothing is new
    clock.advanceMs(2 * 60 * 60_000);
    h.lister.extra.set('https://www.youtube.com/playlist?list=LL', [
      {
        key: 'youtube:wlatervid02',
        url: 'https://www.youtube.com/watch?v=wlatervid02',
        title: 'Shag footwork',
        author: null,
        accountId: null,
        durationMs: null,
        thumbnailUrl: null,
        description: null,
        part: null,
        partCount: null,
      },
    ]);
    await refresh(id);
    clock.advanceMs(60 * 60_000);
    const d = await h.api<CollectionDetail>('POST', `/api/collections/${id}/visit`);
    expect(d.previousVisitAt).toBe('2026-03-01T10:00:00.000Z');
    let page = await items(id);
    expect(page.items.filter((i) => i.isNew).map((i) => i.key)).toEqual(['youtube:wlatervid02']);
    expect((await collection('Liked videos')).newCount).toBe(1);
    // Reopening within 30 minutes is the same visit: the badge stays.
    clock.advanceMs(10 * 60_000);
    await h.api('POST', `/api/collections/${id}/visit`);
    page = await items(id);
    expect(page.counts.new).toBe(1);
    // A later visit: no longer new.
    clock.advanceMs(60 * 60_000);
    await h.api('POST', `/api/collections/${id}/visit`);
    expect((await items(id)).counts.new).toBe(0);
  });

  it('COL-6: download one, a selection, or all not in library; downloaded and queued items are skipped', async () => {
    const id = await liked();
    const all = (await items(id)).items;
    expect(await act(id, { mode: 'download', itemIds: [all[0]!.id], prefill: NO_PREFILL })).toEqual(
      {
        queued: 1,
        upgraded: 0,
        restored: 0,
        skipped: 0,
      },
    );
    await h.drain();
    expect(
      await act(id, { mode: 'download', itemIds: [all[0]!.id, all[1]!.id], prefill: NO_PREFILL }),
    ).toEqual({ queued: 1, upgraded: 0, restored: 0, skipped: 1 });
    h.ctx.services.queue.pauseQueue('network', true);
    expect(await act(id, { mode: 'download', all: true, prefill: NO_PREFILL })).toEqual({
      queued: 2,
      upgraded: 0,
      restored: 0,
      skipped: 0,
    });
    // Already in the queue: skipped, not queued twice.
    expect(
      await act(id, { mode: 'download', itemIds: all.map((i) => i.id), prefill: NO_PREFILL }),
    ).toMatchObject({
      queued: 0,
      skipped: 4,
    });
    h.ctx.services.queue.pauseQueue('network', false);
    await h.drain();
    expect(Object.values(await statuses(id))).toEqual([
      'downloaded',
      'downloaded',
      'downloaded',
      'downloaded',
    ]);
    expect(await videos()).toHaveLength(4);
    const v = (await videos()).find((x) => x.title === 'Class recap with chapters')!;
    expect((await detail(v.id)).status).toBe('ready');
    await h.api(
      'POST',
      `/api/collections/${id}/act`,
      { mode: 'download', prefill: NO_PREFILL },
      400,
    );
  });

  it('COL-11: "Add as link" keeps the metadata and turns YouTube chapters into markers', async () => {
    const id = await liked();
    expect(await act(id, { mode: 'link', all: true, prefill: NO_PREFILL })).toMatchObject({
      queued: 4,
    });
    await h.drain();
    expect(Object.values(await statuses(id))).toEqual(['linked', 'linked', 'linked', 'linked']);
    const v = (await videos()).find((x) => x.title === 'Class recap with chapters')!;
    const d = await detail(v.id);
    expect(d).toMatchObject({
      kind: 'linked',
      sourceUrl: 'https://www.youtube.com/watch?v=chaplikes01',
      sourceKey: 'youtube:chaplikes01',
      sourceChannel: FAKE_TEACHER_CHANNEL.name,
      sourceAccount: `youtube:channel:${FAKE_TEACHER_CHANNEL.id}`,
    });
    expect(d.markers.map((m) => [m.label, m.kind])).toEqual([
      ['Intro', 'chapter'],
      ['Swingout', 'chapter'],
      ['Outro', 'chapter'],
    ]);
  });

  it('COL-11: Download on a linked item upgrades the same video; nothing is duplicated', async () => {
    const id = await liked();
    const item = (await items(id)).items[3]!; // chaplikes01
    await act(id, { mode: 'link', itemIds: [item.id], prefill: NO_PREFILL });
    await h.drain();
    const [linked] = await videos();
    await h.api('POST', `/api/videos/${linked!.id}/markers`, { timeMs: 900, label: 'mine' });
    expect(await act(id, { mode: 'download', itemIds: [item.id], prefill: NO_PREFILL })).toEqual({
      queued: 0,
      upgraded: 1,
      restored: 0,
      skipped: 0,
    });
    await h.drain();
    const all = await videos();
    expect(all).toHaveLength(1);
    const d = await detail(linked!.id);
    expect(d).toMatchObject({ kind: 'local', status: 'ready' });
    expect(d.videoUrl).not.toBeNull();
    expect(d.markers.map((m) => m.label)).toContain('mine');
    expect((await statuses(id)).chaplikes01).toBe('downloaded');
    // "Add as link" on a downloaded item changes nothing.
    expect(await act(id, { mode: 'link', itemIds: [item.id], prefill: NO_PREFILL })).toMatchObject({
      skipped: 1,
    });
  });

  it('COL-11: items whose video is in the app trash show Not in library; acting restores the video first', async () => {
    const id = await liked();
    const item = (await items(id)).items[0]!;
    await act(id, { mode: 'link', itemIds: [item.id], prefill: NO_PREFILL });
    await h.drain();
    const [v] = await videos();
    await h.api('DELETE', `/api/videos/${v!.id}`);
    expect((await statuses(id)).likedvid001).toBe('not-in-library');
    expect(await act(id, { mode: 'download', itemIds: [item.id], prefill: NO_PREFILL })).toEqual({
      queued: 0,
      upgraded: 1,
      restored: 1,
      skipped: 0,
    });
    await h.drain();
    expect((await videos()).map((x) => x.id)).toEqual([v!.id]);
    expect((await detail(v!.id)).videoUrl).not.toBeNull();
    expect((await statuses(id)).likedvid001).toBe('downloaded');
  });

  it('COL-11: a failed download shows its error and stays Not in library; Add as link keeps it as a link', async () => {
    const id = await liked();
    const item = (await items(id)).items[0]!;
    h.downloader.failNextDownload('https://www.youtube.com/watch?v=likedvid001');
    await act(id, { mode: 'download', itemIds: [item.id], prefill: NO_PREFILL });
    await h.drain();
    const failed = (await items(id)).items[0]!;
    expect(failed.status).toBe('not-in-library');
    expect(failed.error).toContain('fake download failure');
    expect(await act(id, { mode: 'link', itemIds: [item.id], prefill: NO_PREFILL })).toMatchObject({
      upgraded: 1,
    });
    await h.drain();
    expect((await statuses(id)).likedvid001).toBe('linked');
    expect(await videos()).toHaveLength(1);
  });
});

describe('pre-fill and teachers (COL-7, COL-8)', () => {
  it('COL-7: the collection tag and chosen values go to created and upgraded videos, not to skipped ones', async () => {
    const id = await liked();
    const [a, b, c] = (await items(id)).items;
    await act(id, { mode: 'link', itemIds: [a!.id], prefill: NO_PREFILL });
    await h.drain();
    await act(id, { mode: 'download', itemIds: [b!.id], prefill: NO_PREFILL });
    await h.drain();
    const prefill: Prefill = { addTag: true, valueIds: [V.lindy, V.class], remember: false };
    expect(await act(id, { mode: 'download', itemIds: [a!.id, b!.id, c!.id], prefill })).toEqual({
      queued: 1,
      upgraded: 1,
      restored: 0,
      skipped: 1,
    });
    await h.drain();
    const byKey = new Map((await items(id)).items.map((i) => [i.key, i.videoId!]));
    for (const key of ['youtube:likedvid001', 'youtube:likedvid003']) {
      const d = await detail(byKey.get(key)!);
      expect(d.tags, key).toEqual(['Liked videos']);
      expect(d.categories.map((x) => x.valueId).sort(), key).toEqual([V.lindy, V.class].sort());
    }
    const skipped = await detail(byKey.get('youtube:likedvid002')!);
    expect(skipped.tags).toEqual([]);
    expect(skipped.categories).toEqual([]);
    await h.api(
      'POST',
      `/api/collections/${id}/act`,
      { mode: 'link', all: true, prefill: { addTag: false, valueIds: [99999], remember: false } },
      400,
    );
  });

  it('COL-7: "Remember for this collection" keeps the choices; unticking it forgets them', async () => {
    const id = await liked();
    const [a, b] = (await items(id)).items;
    const prefill: Prefill = { addTag: true, valueIds: [V.balboa], remember: true };
    await act(id, { mode: 'link', itemIds: [a!.id], prefill });
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${id}`)).prefill).toEqual(
      prefill,
    );
    await act(id, { mode: 'link', itemIds: [b!.id], prefill: { ...prefill, remember: false } });
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${id}`)).prefill).toEqual(
      NO_PREFILL,
    );
    await h.api('PATCH', `/api/collections/${id}`, {
      prefill: { addTag: false, valueIds: [V.shag], remember: true },
    });
    expect((await h.api<CollectionDetail>('GET', `/api/collections/${id}`)).prefill).toEqual({
      addTag: false,
      valueIds: [V.shag],
      remember: true,
    });
  });

  it('COL-8: a channel linked to a teacher tags its new videos from any route, and optionally existing ones', async () => {
    const id = await liked();
    // One existing video from the teacher's channel, added before the link (Add page).
    await h.api('POST', '/api/add', {
      text: 'https://www.youtube.com/watch?v=lindybas001',
      mode: 'link',
    });
    await h.drain();
    const accounts = await h.api<CollectionAccount[]>('GET', `/api/collections/${id}/accounts`);
    expect(accounts.map((a) => [a.accountKey, a.name, a.itemCount, a.link])).toEqual([
      [`youtube:channel:${FAKE_TEACHER_CHANNEL.id}`, FAKE_TEACHER_CHANNEL.name, 3, null],
      [`youtube:channel:${FAKE_OTHER_CHANNEL.id}`, FAKE_OTHER_CHANNEL.name, 1, null],
    ]);
    const key = `youtube:channel:${FAKE_TEACHER_CHANNEL.id}`;
    const q = new URLSearchParams({
      accountKey: key,
      site: 'youtube',
      accountName: FAKE_TEACHER_CHANNEL.name,
    });
    expect(await h.api('GET', `/api/accounts/matching?${q.toString()}`)).toEqual({ count: 1 });
    const r = await h.api<{ valueId: number; applied: number }>('POST', '/api/accounts', {
      accountKey: key,
      site: 'youtube',
      accountName: FAKE_TEACHER_CHANNEL.name,
      newTeacher: 'Teacher One',
      applyExisting: true,
    });
    expect(r.applied).toBe(1);
    const existing = (await videos())[0]!;
    expect((await detail(existing.id)).categories.map((c) => c.valueId)).toEqual([r.valueId]);
    // New videos from the channel get the teacher, from collections and from the Add page.
    await act(id, { mode: 'link', all: true, prefill: NO_PREFILL });
    await h.api('POST', '/api/add', {
      text: 'https://www.youtube.com/watch?v=lindybas002',
      mode: 'link',
    });
    await h.drain();
    const teacherOf = async (title: string) =>
      (await detail((await videos()).find((v) => v.title === title)!.id)).categories.map(
        (c) => c.path,
      );
    expect(await teacherOf('Swingout variations')).toEqual(['Teacher One']);
    expect(await teacherOf('Lindy basics 2')).toEqual(['Teacher One']);
    expect(await teacherOf('Social at the ballroom')).toEqual([]);
    const links = await h.api<AccountLink[]>('GET', '/api/accounts');
    expect(links).toEqual([
      {
        accountKey: key,
        site: 'youtube',
        accountName: FAKE_TEACHER_CHANNEL.name,
        valueId: r.valueId,
        valuePath: 'Teacher One',
      },
    ]);
    expect(
      (await h.api<CollectionAccount[]>('GET', `/api/collections/${id}/accounts`))[0]!.link
        ?.valueId,
    ).toBe(r.valueId);
    // Unlinking stops future tagging; existing videos keep the value.
    await h.api('DELETE', `/api/accounts?${new URLSearchParams({ accountKey: key }).toString()}`);
    await h.api('POST', '/api/add', {
      text: 'https://www.youtube.com/watch?v=lindybas003',
      mode: 'link',
    });
    await h.drain();
    expect(await teacherOf('Lindy basics 3')).toEqual([]);
    expect(await teacherOf('Lindy basics 2')).toEqual(['Teacher One']);
  });

  it('COL-8: an account can be linked to an existing teacher, not to other kinds of values', async () => {
    const teacher = h.ctx.services.categories.createValue(G.teacher, 'Existing Teacher');
    const key = `youtube:channel:${FAKE_OTHER_CHANNEL.id}`;
    const base = {
      accountKey: key,
      site: 'youtube',
      accountName: FAKE_OTHER_CHANNEL.name,
      applyExisting: false,
    };
    expect(await h.api('POST', '/api/accounts', { ...base, valueId: teacher })).toEqual({
      valueId: teacher,
      applied: 0,
    });
    await h.api('POST', '/api/accounts', { ...base, valueId: V.lindy }, 400);
    await h.api('POST', '/api/accounts', { ...base, accountKey: 'youtube:channel:nope' }, 400);
    await h.api('POST', '/api/accounts', { ...base, site: 'instagram' }, 400);
  });
});

describe('settings (COL-1, COL-10)', () => {
  it('COL-1, COL-10: browser, profile, memory and Instagram pacing are settings, with safe limits', async () => {
    const s = await h.api<{ collections: object }>('PATCH', '/api/settings', {
      collections: { signInBrowser: 'brave', instagramSleepMin: 10, instagramSleepMax: 20 },
    });
    expect(s.collections).toEqual({
      signInBrowser: 'brave',
      signInProfile: 'Default',
      signInMemoryMinutes: 60,
      instagramLinksUseSignIn: true,
      instagramSleepMin: 10,
      instagramSleepMax: 20,
      instagramSpacingSeconds: 0, // the test harness sets 0; the default is 45
    });
    for (const bad of [
      { signInProfile: '../../etc' },
      { signInProfile: 'Default/../x' },
      { instagramSleepMin: 1 },
      { instagramSleepMin: 30, instagramSleepMax: 20 },
      { instagramSpacingSeconds: 2 },
      { signInBrowser: 'netscape' },
    ]) {
      await h.api('PATCH', '/api/settings', { collections: bad }, 400);
    }
  });
});
