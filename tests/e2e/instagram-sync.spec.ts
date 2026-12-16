import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type {
  CollectionsOverview,
  InstagramSyncRequest,
  InstagramSyncResult,
} from '../../src/shared/types.ts';

// The sync skill's collector (COL-12) runs here against a synthetic Saved page served by the test itself, on a host
// that never resolves (.test). Every request to it is answered by the route below, so nothing reaches Instagram.

const COLLECTOR = readFileSync(
  '.claude/skills/sync-instagram-collections/collect-saved.js',
  'utf8',
);
const FIXTURE = readFileSync('tests/fixtures/instagram-saved/saved-page.html', 'utf8');
const ORIGIN = 'https://instagram.test';

type FixtureCollection = [slug: string, id: string, name: string];
interface Collected {
  status: 'loading' | 'done' | 'blocked' | 'wrong-page';
  reason?: string;
  username?: string;
  count?: number;
  unnamed?: string[];
  payload?: InstagramSyncRequest;
}

async function openFixture(
  page: Page,
  path: string,
  opts: { collections?: FixtureCollection[]; html?: string } = {},
): Promise<string[]> {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.route(`${ORIGIN}/**`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: opts.html ?? FIXTURE }),
  );
  await page.addInitScript((list) => {
    const w = window as unknown as Record<string, unknown>;
    if (list) w.__fixtureCollections = list;
    w.__danceLibrarySyncOptions = { waitMs: 400, stepMs: 30 };
  }, opts.collections ?? null);
  await page.goto(`${ORIGIN}${path}`);
  return requested;
}

/** Runs the collector the way the skill does: again and again until it stops loading. */
async function collect(page: Page): Promise<Collected> {
  for (let i = 0; i < 40; i++) {
    const r = JSON.parse(await page.evaluate<string>(COLLECTOR)) as Collected;
    if (r.status !== 'loading') return r;
  }
  throw new Error('the collector never finished loading');
}

const FEW: FixtureCollection[] = [
  ['lindy-moves', '17900000000000001', 'Lindy moves'],
  ['shim-sham', '17900000000000002', 'Shim Sham!'],
  ['blues-soul', '17900000000000003', 'Blues & Soul'],
  ['tecnica', '17900000000000004', 'Técnica'],
];

test('COL-12: the skill collector reads every saved collection from a lazily loaded, virtualised Saved page', async ({
  page,
}) => {
  const requested = await openFixture(page, '/fake_me/saved/');
  // The fixture keeps only the rows near the screen in the page, like Instagram.
  expect(await page.locator('a[href*="/saved/"]').count()).toBeLessThan(30);
  const r = await collect(page);
  expect(r.status).toBe('done');
  expect(r.username).toBe('fake_me');
  expect(r.count).toBe(30);
  expect(r.unnamed).toEqual([]);
  expect(r.payload!.complete).toBe(true);
  const names = r.payload!.collections.map((c) => c.name);
  expect(names.slice(0, 6)).toEqual([
    'Drills to try',
    'Lindy moves',
    'Shim Sham!',
    'Big Apple',
    'Blues & Soul',
    'Técnica',
  ]);
  expect(new Set(names).size).toBe(30);
  for (const c of r.payload!.collections) {
    expect(c.url).toMatch(/^https:\/\/www\.instagram\.com\/fake_me\/saved\/[a-z0-9-]+\/\d{17}\/$/);
  }
  expect(r.payload!.collections).not.toContainEqual(
    expect.objectContaining({ url: expect.stringContaining('all-posts') }),
  );
  // Read only: it loaded nothing but the page itself.
  expect(new Set(requested)).toEqual(new Set([`${ORIGIN}/fake_me/saved/`]));
});

test('COL-12: the collector stops on a verification check, a rate-limit message or a login page, and refuses other pages', async ({
  page,
}) => {
  const html = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
  await openFixture(page, '/challenge/action/', { html: html('<h1>Confirm it’s you</h1>') });
  expect(await collect(page)).toMatchObject({
    status: 'blocked',
    reason: 'page /challenge/action/',
  });

  await page.goto(`${ORIGIN}/fake_me/saved/`);
  expect(await collect(page)).toMatchObject({
    status: 'blocked',
    reason: 'message "Confirm it’s you"',
  });

  await page.goto(`${ORIGIN}/fake_me/saved/`);
  await page.setContent(html('<p>Please wait a few minutes before you try again.</p>'));
  expect(await collect(page)).toMatchObject({ status: 'blocked' });

  await page.setContent(
    html('<form><input name="username"><input name="password" type="password"></form>'),
  );
  expect(await collect(page)).toMatchObject({ status: 'blocked', reason: 'login form' });

  await page.goto(`${ORIGIN}/fake_me/`);
  await page.setContent(html('<h2>fake_me</h2><p>Posts</p>'));
  expect(await collect(page)).toMatchObject({ status: 'wrong-page', path: '/fake_me/' });
});

test('COL-12: synced collections show their Instagram names; one deleted on Instagram is marked gone on both pages', async ({
  page,
  request,
}) => {
  const sync = async (collections: FixtureCollection[]) => {
    const p = await page.context().newPage();
    await openFixture(p, '/fake_me/saved/', { collections });
    const r = await collect(p);
    await p.close();
    expect(r.status).toBe('done');
    const res = await request.post('/api/collections/instagram-sync', { data: r.payload });
    expect(res.status()).toBe(200);
    return (await res.json()) as InstagramSyncResult;
  };

  expect((await sync(FEW)).added).toEqual(['Lindy moves', 'Shim Sham!', 'Blues & Soul', 'Técnica']);
  await page.goto('/#/collections');
  const instagram = page.getByTestId('collections-instagram');
  for (const [, , name] of FEW) await expect(instagram).toContainText(name);
  await expect(instagram.getByTestId('collection-gone')).toHaveCount(0);

  // "Lindy moves" was deleted on Instagram.
  expect((await sync(FEW.slice(1))).gone).toEqual(['Lindy moves']);
  await page.reload();
  const row = instagram.getByTestId('collection-row').filter({ hasText: 'Lindy moves' });
  await expect(row.getByTestId('collection-gone')).toHaveText('Gone from Instagram');
  await expect(instagram.getByTestId('collection-gone')).toHaveCount(1);

  await row.locator('a').click();
  await expect(page.getByTestId('collection-title')).toHaveText('Lindy moves');
  await expect(page.getByTestId('collection-gone')).toBeVisible();
  await expect(page.getByTestId('collection-gone-help')).toContainText('Nothing was deleted');
  // Its items are still listed (the fake world has this one collection).
  await expect(page.getByTestId('collection-item')).toHaveCount(3);

  const overview = (await (await request.get('/api/collections')).json()) as CollectionsOverview;
  expect(overview.collections.filter((c) => c.kind === 'collection')).toHaveLength(4);
});
