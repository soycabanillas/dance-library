// Live account tests (phase 2): your Chrome sign-in, YouTube Liked videos and the first page of Instagram Saved.
// Run only on purpose: `DL_LIVE_ACCOUNTS=1 npm run test:live`. macOS shows one Keychain prompt for Chrome's key.
// Minimal and slow on purpose (COL-10): one listing per site, at most 12 Instagram posts, one download. Everything
// goes into a temp library that is deleted afterwards. Assertions avoid printing titles or captions.
import { existsSync, readdirSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { YtDlpDownloader } from '../../src/server/adapters/ytdlp.ts';
import { ChromiumSignInReader } from '../../src/server/adapters/signin.ts';
import { ToolCollectionLister } from '../../src/server/adapters/listing.ts';
import { HttpImageFetcher } from '../../src/server/adapters/images.ts';
import type { ListedItem } from '../../src/server/adapters/types.ts';
import { INSTAGRAM_SAVED_URL } from '../../src/shared/collection-url.ts';
import type {
  CollectionDetail,
  CollectionItemsPage,
  CollectionsOverview,
  SignInStatus,
  VideoDetail,
  VideoPage,
} from '../../src/shared/types.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

const live = process.env.DL_LIVE_TESTS === '1' && process.env.DL_LIVE_ACCOUNTS === '1';

describe.runIf(live)('live: your collections with the Chrome sign-in', () => {
  let h: Harness | null = null;
  const lister = new ToolCollectionLister();
  const harness = async () => {
    if (h) return h;
    h = await createHarness({
      downloader: new YtDlpDownloader(),
      live: { signIn: new ChromiumSignInReader(), lister, images: new HttpImageFetcher() },
      startQueue: true,
    });
    // The real pacing, not the test harness's zero (COL-10).
    h.ctx.services.settings.set('instagram.spacingSeconds', 45);
    return h;
  };
  afterAll(async () => {
    const root = h?.ctx.config.libraryRoot;
    const temp = h?.ctx.services.signIn.tempRoot();
    await h?.close();
    if (root) expect(existsSync(root)).toBe(false); // temp library removed
    if (temp && existsSync(temp)) expect(readdirSync(temp)).toEqual([]); // no cookie file left behind
  });

  it('COL-1, COL-2: lists Liked videos with one read of the Chrome sign-in', async () => {
    const t = await harness();
    const liked = (await t.api<CollectionsOverview>('GET', '/api/collections')).collections.find(
      (c) => c.kind === 'liked',
    )!;
    await t.api('POST', `/api/collections/${liked.id}/refresh`);
    await t.drain(300_000); // includes the Keychain prompt (up to 2 minutes)
    const d = await t.api<CollectionDetail>('GET', `/api/collections/${liked.id}`);
    expect(d.refreshStatus, d.refreshError ?? '').toBe('ok');
    const page = await t.api<CollectionItemsPage>('GET', `/api/collections/${liked.id}/items`);
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((i) => /^youtube:[\w-]{11}$/.test(i.key))).toBe(true);
    const st = await t.api<SignInStatus>('GET', '/api/signin');
    expect(st.sites.youtube).toBe('signed-in');
    expect(st.inMemory).toBe(true);
  });

  it('COL-3, COL-10: lists the first page of Instagram Saved slowly and downloads one video', async () => {
    const t = await harness();
    const items: ListedItem[] = [];
    await t.ctx.services.signIn.withCookies(
      'instagram',
      (cookies) =>
        lister.instagram(INSTAGRAM_SAVED_URL, {
          cookies,
          sleepRequest: [8, 15],
          maxPosts: 12,
          onItem: (i) => items.push(i),
        }),
      { requireSignedIn: true },
    );
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => /^instagram:[\w-]+$/.test(i.key))).toBe(true);
    const first = items[0]!;
    await t.api('POST', '/api/add', { text: first.url, mode: 'download' });
    await t.drain(300_000);
    expect((await t.api<CollectionsOverview>('GET', '/api/collections')).instagramStop).toBeNull();
    const { items: videos } = await t.api<VideoPage>('GET', '/api/videos');
    expect(videos).toHaveLength(1);
    const v = await t.api<VideoDetail>('GET', `/api/videos/${videos[0]!.id}`);
    expect(v.status, v.error ?? '').toBe('ready');
    expect(v.sourceKey).toBe(first.key);
    expect(v.sourceAccount).toMatch(/^instagram:/);
  });
});
