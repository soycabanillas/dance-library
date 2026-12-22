import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  assembleSlices,
  parseSliceLines,
  sha256Groups,
  type SyncPayload,
} from '../../scripts/lib/instagram-sync.ts';
import type { CollectionsOverview, InstagramSyncResult } from '../../src/shared/types.ts';
import { javascriptTool, OUTPUT_LIMIT, TRUNCATED, type JavascriptTool } from './javascript-tool.ts';

// The sync skill's collector (COL-12) runs here against a synthetic Saved page served by the test itself, on a host
// that never resolves (.test). Every request to it is answered by the route below, so nothing reaches Instagram.
// The skill's snippets go through a stand-in for Claude in Chrome's javascript_tool (./javascript-tool.ts): it doesn't
// wait for Promises and cuts output at 1,000 characters, as the real tool did on the first real sync.

const COLLECTOR = readFileSync(
  '.claude/skills/dl-sync-instagram-collections/collect-saved.js',
  'utf8',
);
const FIXTURE = readFileSync('tests/fixtures/instagram-saved/saved-page.html', 'utf8');
const ORIGIN = 'https://instagram.test';
const SLICE_BYTES = 800;

// The one-line snippets that SKILL.md tells Claude to run (checked by the last test in this file).
const STATUS = "window.__danceLibrarySync?.status() ?? 'no result on this page'";
const SLICE = (i: number) => `window.__danceLibrarySync.slice(${i})`;
const RESLICE = 'window.__danceLibrarySync.reslice(500)';
const UNNAMED = 'window.__danceLibrarySync.unnamed()';
const FORGET = 'window.__danceLibrarySync.forget()';
const ASSEMBLE = 'node scripts/instagram-sync-assemble.ts --slices';

type FixtureCollection = [slug: string, id: string, name: string];
interface Status {
  status: 'collecting' | 'done' | 'blocked' | 'wrong-page' | 'error';
  round: number;
  reason?: string;
  path?: string;
  error?: string;
  username?: string;
  count?: number;
  complete?: boolean;
  unnamed?: number;
  slices?: number;
  sliceChars?: number;
  sha256?: string;
  next?: string;
}

async function openFixture(
  page: Page,
  path: string,
  opts: { collections?: FixtureCollection[]; html?: string } = {},
): Promise<{ requested: string[]; run: JavascriptTool }> {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.route(`${ORIGIN}/**`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: opts.html ?? FIXTURE }),
  );
  await page.addInitScript((list) => {
    const w = window as unknown as Record<string, unknown>;
    if (list) w.__fixtureCollections = list;
    w.__danceLibrarySyncOptions = { waitMs: 400, stepMs: 30 };
    // Counts the collector's scrolling, to show that reading the result again never scrolls.
    const scrollTo = window.scrollTo.bind(window) as (x: number, y: number) => void;
    w.__scrollCalls = 0;
    window.scrollTo = ((x: number, y: number) => {
      w.__scrollCalls = (w.__scrollCalls as number) + 1;
      scrollTo(x, y);
    }) as typeof window.scrollTo;
  }, opts.collections ?? null);
  await page.goto(`${ORIGIN}${path}`);
  return { requested, run: await javascriptTool(page) };
}

const scrollCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __scrollCalls: number }).__scrollCalls);

/** Parses one status as the tool printed it. */
function status(out: string): Status {
  expect(out).not.toContain(TRUNCATED);
  return JSON.parse(out) as Status;
}

/** The skill's step 4: run the collector file once, then ask for its status (every 5 s for real) while it collects. */
async function collect(page: Page, run: JavascriptTool): Promise<Status> {
  let s = status(await run(COLLECTOR));
  for (let i = 0; s.status === 'collecting' && i < 100; i++) {
    await page.waitForTimeout(150);
    s = status(await run(STATUS));
  }
  return s;
}

/** The skill's step 5: one tool call per slice; each output is a line of the slices file. */
async function readSlices(run: JavascriptTool, s: Status): Promise<string[]> {
  const lines: string[] = [];
  for (let i = 0; i < s.slices!; i++) lines.push(await run(SLICE(i)));
  return lines;
}

const assemble = (lines: string[], s: Status) =>
  assembleSlices(parseSliceLines(lines.join('\n')).slices, s.sha256!);

const FEW: FixtureCollection[] = [
  ['lindy-moves', '17900000000000001', 'Lindy moves'],
  ['shim-sham', '17900000000000002', 'Shim Sham!'],
  ['blues-soul', '17900000000000003', 'Blues & Soul'],
  ['tecnica', '17900000000000004', 'Técnica'],
];

// Long names with characters that JSON escapes or that take more than one byte. The tile of number 7 has no text.
const LONG: FixtureCollection[] = Array.from({ length: 45 }, (_, i) => [
  `routine-${i}`,
  `1790000000003${String(1000 + i)}`,
  i === 7
    ? ''
    : [
        `Routine ${i}: "Shim Sham" variations`,
        `Técnica ${i} 💃 paso básico`,
        `Back\\slash ${i} and ${'very '.repeat(i % 9)}long notes`,
      ][i % 3]!,
]);

test('COL-12: the test harness behaves like javascript_tool: a Promise prints {} and long output is cut', async ({
  page,
}) => {
  await page.setContent('<p>harness</p>');
  const run = await javascriptTool(page);
  // What the first collector, an async function, printed for real.
  expect(await run('(async () => ({ status: "done" }))()')).toBe('{}');
  expect(await run('"x".repeat(1500)')).toBe(`${'x'.repeat(OUTPUT_LIMIT)}… ${TRUNCATED}`);
  expect(await run('({ a: 1 })')).toBe('{"a":1}');
  expect(await run('"plain"')).toBe('plain');
  // Playwright's own evaluate waits and returns everything: that is how the first collector passed its tests.
  expect(await page.evaluate<string>('(async () => "x".repeat(1500))()')).toHaveLength(1500);
});

test('COL-12.5, COL-12.6, COL-12.7, COL-12.8, COL-12.9, COL-12.10, COL-12.11, COL-12.15: the collector answers at once, makes one pass however often it is run, and hands out 30 collections in checked slices', async ({
  page,
}) => {
  // How much one pass scrolls on this page, when the collector is run once.
  const once = await openFixture(page, '/fake_me/saved/');
  expect(status(await once.run(COLLECTOR)).status).toBe('collecting');
  await page.waitForFunction(
    () =>
      (window as unknown as { __danceLibrarySync?: { phase: string } }).__danceLibrarySync
        ?.phase === 'done',
  );
  const onePass = await scrollCalls(page);
  expect(onePass).toBeGreaterThan(5);

  await page.reload();
  const { requested, run } = once;
  // The fixture keeps only the rows near the screen in the page, like Instagram.
  expect(await page.locator('a[href*="/saved/"]').count()).toBeLessThan(30);
  // Every run answers at once with a short status, and a run while collecting doesn't start a second pass.
  const first = status(await run(COLLECTOR));
  expect(first).toEqual({ status: 'collecting', round: 1 });
  let runs = 1;
  let s = first;
  while (s.status === 'collecting' && runs < 100) {
    await page.waitForTimeout(100);
    s = status(await run(COLLECTOR));
    runs++;
  }
  expect(runs).toBeGreaterThan(3);
  expect(await scrollCalls(page)).toBe(onePass);

  expect(s).toMatchObject({
    status: 'done',
    username: 'fake_me',
    count: 30,
    complete: true,
    unnamed: 0,
    sliceChars: SLICE_BYTES,
    next: 'window.__danceLibrarySync.slice(0)',
  });
  expect(s.sha256).toMatch(/^[0-9a-f]{8}( [0-9a-f]{8}){7}$/);
  // The whole list in one output would be cut off: that was the second bug.
  expect(await run('JSON.stringify(window.__danceLibrarySync.collections)')).toContain(TRUNCATED);

  const lines = await readSlices(run, s);
  expect(lines.length).toBeGreaterThanOrEqual(3);
  for (const line of lines) {
    expect(line).not.toContain(TRUNCATED);
    expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(SLICE_BYTES);
  }
  const r = assemble(lines, s);
  expect(r.problems).toEqual([]);
  expect(r.ok).toBe(true);
  const payload = r.payload!;
  expect(payload.complete).toBe(true);
  const names = payload.collections.map((c) => c.name);
  expect(names.slice(0, 6)).toEqual([
    'Drills to try',
    'Lindy moves',
    'Shim Sham!',
    'Big Apple',
    'Blues & Soul',
    'Técnica',
  ]);
  expect(new Set(names).size).toBe(30);
  for (const c of payload.collections) {
    expect(c.url).toMatch(/^https:\/\/www\.instagram\.com\/fake_me\/saved\/[a-z0-9-]+\/\d{17}\/$/);
  }
  expect(payload.collections).not.toContainEqual(
    expect.objectContaining({ url: expect.stringContaining('all-posts') }),
  );
  // Reading the slices scrolled nothing, and the result stays until forget().
  expect(await scrollCalls(page)).toBe(onePass);
  expect(await run(FORGET)).toBe('forgotten');
  expect(await run(STATUS)).toBe('no result on this page');
  // Read only: it loaded nothing but the page itself (twice, with the reload above).
  expect(new Set(requested)).toEqual(new Set([`${ORIGIN}/fake_me/saved/`]));
});

test('COL-12.8, COL-12.11, COL-12.12, COL-12.13, COL-12.14: a slice changed or cut off on the way is caught by its check value and read again from the page, without scrolling again', async ({
  page,
}) => {
  const { run } = await openFixture(page, '/fake_me/saved/', { collections: LONG });
  const s = await collect(page, run);
  expect(s).toMatchObject({ status: 'done', count: 45, complete: true, unnamed: 1 });
  expect(await run(UNNAMED)).toBe('["routine 7"]');
  const scrolled = await scrollCalls(page);
  const lines = await readSlices(run, s);
  expect(lines.length).toBeGreaterThanOrEqual(6);
  for (const line of lines) {
    expect(line).not.toContain(TRUNCATED);
    expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(SLICE_BYTES);
  }

  // What can go wrong between the tool's output and the slices file: a character changed in slice 1, slice 2 cut.
  const copied = [...lines];
  copied[1] = lines[1]!.replace(
    /"name":"(.)/,
    (_, c: string) => `"name":"${c === 'X' ? 'Y' : 'X'}`,
  );
  expect(copied[1]).not.toBe(lines[1]);
  copied[2] = `${lines[2]!.slice(0, 400)}… ${TRUNCATED}`;

  const dir = mkdtempSync(join(tmpdir(), 'dl-ig-sync-e2e-'));
  try {
    const file = join(dir, 'instagram-slices.jsonl');
    const out = join(dir, 'instagram-sync.json');
    const assembleScript = () =>
      spawnSync(
        process.execPath,
        ['scripts/instagram-sync-assemble.ts', '--slices', file, '--sha', s.sha256!, '--out', out],
        { encoding: 'utf8' },
      );
    writeFileSync(file, `${copied.join('\n')}\n`);
    const bad = assembleScript();
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain('Line 3 is not a complete slice');
    expect(bad.stdout).toContain("Slice 1 doesn't match its check value.");
    expect(bad.stdout).toContain('Slice 2 is missing.');
    expect(bad.stdout).toContain(
      'Read again from the page: window.__danceLibrarySync.slice(1), window.__danceLibrarySync.slice(2)',
    );

    // The retry: running the collector again only reports the same result; then only the named slices are read.
    expect(status(await run(COLLECTOR))).toEqual(s);
    for (const i of [1, 2]) {
      appendFileSync(file, `${await run(SLICE(i))}\n`);
    }
    const good = assembleScript();
    expect(good.stdout).toContain(`OK: 45 collections from ${s.slices} slices, complete: true.`);
    expect(good.status).toBe(0);
    const posted = readFileSync(out, 'utf8');
    expect(sha256Groups(posted)).toBe(s.sha256);
    const payload = JSON.parse(posted) as SyncPayload;
    expect(payload.collections.map((c) => c.name)).toEqual(
      LONG.map(([slug, , name]) => name || slug.replace(/-/g, ' ')),
    );
    expect(payload.collections[44]!.url).toBe(
      `https://www.instagram.com/fake_me/saved/routine-44/${LONG[44]![1]}/`,
    );

    // Smaller slices, for a tool with a lower limit: the same list and SHA-256, cut differently.
    const smaller = status(await run(RESLICE));
    expect(smaller.sha256).toBe(s.sha256);
    expect(smaller.slices).toBeGreaterThan(s.slices!);
    const small = await readSlices(run, smaller);
    for (const line of small) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(500);
    expect(assemble(small, smaller).json).toBe(posted);
    // Slices from before and after reslice don't mix.
    expect(assemble([lines[0]!, ...small.slice(1)], smaller).ok).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // None of the reading scrolled the page again.
  expect(await scrollCalls(page)).toBe(scrolled);
});

test('COL-12.21: a pass that ends before the page does gives a list marked as not complete', async ({
  page,
}) => {
  const { run } = await openFixture(page, '/fake_me/saved/');
  // One scroll only: the page still grows, so the collector can't know that it saw the end.
  await page.evaluate(() => {
    const w = window as unknown as { __danceLibrarySyncOptions: Record<string, number> };
    w.__danceLibrarySyncOptions.maxRounds = 1;
  });
  const s = await collect(page, run);
  expect(s).toMatchObject({ status: 'done', round: 1, complete: false });
  expect(s.count).toBeGreaterThan(0);
  const r = assemble(await readSlices(run, s), s);
  expect(r.ok).toBe(true);
  expect(r.payload!.complete).toBe(false);
});

test('COL-12.16: the collector stops on a verification check, a rate-limit message or a login page, also mid-pass, and refuses other pages', async ({
  page,
}) => {
  const html = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
  const { run } = await openFixture(page, '/challenge/action/', {
    html: html('<h1>Confirm it’s you</h1>'),
  });
  // Each answer comes at once, before anything scrolls.
  expect(status(await run(COLLECTOR))).toMatchObject({
    status: 'blocked',
    reason: 'page /challenge/action/',
  });

  await page.goto(`${ORIGIN}/fake_me/saved/`);
  expect(status(await run(COLLECTOR))).toMatchObject({
    status: 'blocked',
    reason: 'message "Confirm it’s you"',
  });
  expect(await scrollCalls(page)).toBe(0);

  await page.goto(`${ORIGIN}/fake_me/saved/`);
  await page.setContent(html('<p>Please wait a few minutes before you try again.</p>'));
  expect(status(await run(COLLECTOR))).toMatchObject({ status: 'blocked' });

  await page.setContent(
    html('<form><input name="username"><input name="password" type="password"></form>'),
  );
  expect(status(await run(COLLECTOR))).toMatchObject({ status: 'blocked', reason: 'login form' });

  await page.goto(`${ORIGIN}/fake_me/`);
  await page.setContent(html('<h2>fake_me</h2><p>Posts</p>'));
  expect(status(await run(COLLECTOR))).toMatchObject({ status: 'wrong-page', path: '/fake_me/' });

  // A rate-limit message that shows up while the pass is running stops it.
  const other = await page.context().newPage();
  const second = await openFixture(other, '/fake_me/saved/');
  expect(status(await second.run(COLLECTOR)).status).toBe('collecting');
  await other.evaluate(() =>
    document.body.insertAdjacentHTML('beforeend', '<p>Try again later.</p>'),
  );
  expect(await collect(other, second.run)).toMatchObject({
    status: 'blocked',
    reason: 'message "Try again later"',
  });
  const scrolled = await scrollCalls(other);
  await other.waitForTimeout(800);
  expect(status(await second.run(COLLECTOR)).status).toBe('blocked');
  expect(await scrollCalls(other)).toBe(scrolled);
  expect(await second.run(SLICE(0))).toContain('not done');
  await other.close();
});

test('COL-12.25, COL-12.29, COL-12.30: synced collections show their Instagram names; one deleted on Instagram is marked gone on both pages', async ({
  page,
  request,
}) => {
  // The whole skill path: collect, read the slices, check them, post the checked payload.
  const sync = async (collections: FixtureCollection[]) => {
    const p = await page.context().newPage();
    const { run } = await openFixture(p, '/fake_me/saved/', { collections });
    const s = await collect(p, run);
    expect(s.status).toBe('done');
    const r = assemble(await readSlices(run, s), s);
    expect(r.ok).toBe(true);
    // Checked: clear it from the page and close the tab before posting.
    expect(await run(FORGET)).toBe('forgotten');
    await p.close();
    const res = await request.post('/api/collections/instagram-sync', {
      headers: { 'content-type': 'application/json' },
      data: r.json,
    });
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

test('COL-12: SKILL.md gives exactly the snippets these tests run', () => {
  const skill = readFileSync('.claude/skills/dl-sync-instagram-collections/SKILL.md', 'utf8');
  for (const snippet of [STATUS, SLICE(0), RESLICE, UNNAMED, FORGET, ASSEMBLE]) {
    expect(skill).toContain(snippet);
  }
});
