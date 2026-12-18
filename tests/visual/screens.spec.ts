// Screenshot tests: each main screen at a desktop and a phone size, compared with the pictures in __screenshots__
// (Linux Chromium with Linux fonts, made by the CI job "Screenshots (Linux)"; docs/testing.md › Screenshots).
// The library comes from seed.setup.ts; the browser's clock, time zone and language are fixed in the config.
// Video frames and build info change on every run, so they are masked; a masked table row's values also take no
// room, so they can't move the columns beside them.
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CollectionsOverview, VideoPage } from '../../src/shared/types.ts';
import { VISUAL_TIME } from './time.ts';

async function videoId(page: Page, title: string): Promise<string> {
  const res = await page.request.get(`/api/videos?q=${encodeURIComponent(title)}`);
  const id = ((await res.json()) as VideoPage).items[0]?.id;
  if (!id) throw new Error(`No seeded video called ${title}`);
  return id;
}

async function collectionId(page: Page): Promise<number> {
  const res = await page.request.get('/api/collections');
  const found = ((await res.json()) as CollectionsOverview).collections.find(
    (c) => c.name === 'Lindy basics',
  );
  if (!found) throw new Error('No seeded collection called Lindy basics');
  return found.id;
}

interface Screen {
  name: string;
  path: string | ((page: Page) => Promise<string>);
  /** Visible once the page shows its data. */
  ready: (page: Page) => Locator;
  /**
   * What changes from run to run: video frames, build info, log times, what CI's machine has. Drawn as solid boxes;
   * in a masked table row (`tr`) the values are hidden as well, because their width would still set the table's
   * column widths (a build at 12:41 PM is wider than one at 1:25 PM) and move the text in the other rows.
   */
  mask?: (page: Page) => Locator[];
}

const SCREENS: Screen[] = [
  {
    name: 'library',
    path: '/#/',
    ready: (p) => p.getByTestId('video-card').filter({ hasText: 'Balboa pull back' }),
  },
  {
    name: 'video',
    path: async (p) => `/#/video/${await videoId(p, 'Class recap with chapters')}`,
    ready: (p) => p.getByTestId('video-page'),
    mask: (p) => [p.locator('video')],
  },
  { name: 'practice', path: '/#/practice', ready: (p) => p.getByTestId('practice-page') },
  { name: 'add', path: '/#/add', ready: (p) => p.getByTestId('add-page') },
  {
    name: 'collections',
    path: '/#/collections',
    ready: (p) => p.getByTestId('collections-page').getByText('Lindy basics'),
  },
  {
    name: 'collection',
    path: async (p) => `/#/collections/${await collectionId(p)}`,
    ready: (p) => p.getByTestId('collection-page').getByText('Lindy basics 2'),
  },
  { name: 'queue', path: '/#/queue', ready: (p) => p.getByTestId('queue-page') },
  { name: 'inbox', path: '/#/inbox', ready: (p) => p.getByTestId('inbox-page') },
  {
    name: 'trash',
    path: '/#/trash',
    ready: (p) => p.getByTestId('trash-page').getByText('Shag footwork'),
  },
  { name: 'categories', path: '/#/categories', ready: (p) => p.getByTestId('categories-page') },
  { name: 'settings', path: '/#/settings', ready: (p) => p.getByTestId('settings-page') },
  {
    name: 'diagnostics',
    path: '/#/diagnostics',
    ready: (p) => p.getByTestId('diagnostics-page'),
    // Also what CI's machine decides: the free disk space, and Node, SQLite and ffmpeg's versions.
    mask: (p) => [
      p.getByTestId('version-mac'),
      p.getByTestId('version-device'),
      p.getByTestId('diag-log'),
      ...['Node.js', 'SQLite', 'ffmpeg', 'ffprobe', 'Free disk space'].map((label) =>
        p.locator('tr', { has: p.getByText(label, { exact: true }) }),
      ),
    ],
  },
];

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(VISUAL_TIME));
});

for (const screen of SCREENS) {
  test(`${screen.name} looks as in its picture`, async ({ page }) => {
    await page.goto(typeof screen.path === 'string' ? screen.path : await screen.path(page));
    await expect(screen.ready(page).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const mask = screen.mask?.(page) ?? [];
    for (const part of mask) {
      await part.evaluateAll((elements) => {
        for (const row of elements)
          if (row instanceof HTMLTableRowElement)
            for (const cell of row.cells) if (cell.tagName === 'TD') cell.style.display = 'none';
      });
    }
    await expect(page).toHaveScreenshot(`${screen.name}.png`, { fullPage: true, mask });
  });
}
