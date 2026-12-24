// Screenshot tests: each main screen at a desktop and a phone size, compared with the pictures in __screenshots__
// (Linux Chromium with Linux fonts, made by the CI job "Screenshots (Linux)"; docs/testing.md › Screenshots).
// The library comes from seed.setup.ts; the browser's clock, time zone and language are fixed in the config.
// Video frames change on every run, so they are masked; on Diagnostics, the values the build and CI's machine
// decide are hidden.
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CollectionsOverview, VideoPage } from '../../src/shared/types.ts';
import { VISUAL_TIME } from './time.ts';

async function videoId(page: Page, title: string): Promise<string> {
  const res = await page.request.get(`/api/videos?q=${encodeURIComponent(title)}`);
  const id = ((await res.json()) as VideoPage).items.find((v) => v.title === title)?.id;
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
  /** What changes from run to run, drawn as solid boxes: video frames. */
  mask?: (page: Page) => Locator[];
  /**
   * Table rows whose values change from run to run (the build, what CI's machine has): their values are hidden and
   * take no room, and their labels stay in the picture. A box over them wouldn't do: the values' width would still
   * set the table's column widths (a build at 12:41 PM is wider than one at 1:25 PM) and move the other rows.
   */
  hideValues?: (page: Page) => Locator[];
  /**
   * The page shows the size of a seeded video, once. ffmpeg makes the video on each run, and its size depends on how many
   * processor cores the machine has, so the page is given a fixed one.
   */
  videoSize?: true;
}

const VIDEO_SIZE = '184 KB';

/** Puts VIDEO_SIZE where the page shows a size in KB. Returns how many places had one. */
function fixVideoSize(page: Page): Promise<number> {
  return page.evaluate((size) => {
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let found = 0;
    while (texts.nextNode()) {
      const node = texts.currentNode;
      node.nodeValue = (node.nodeValue ?? '').replace(/\d+(\.\d+)? KB/g, () => {
        found++;
        return size;
      });
    }
    return found;
  }, VIDEO_SIZE);
}

/** Waits until the screen has everything it shows: no request for half a second, every image drawn, the fonts. */
async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    const images = [...document.images];
    for (const img of images) img.loading = 'eager';
    await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
    await document.fonts.ready;
  });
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
    videoSize: true,
    mask: (p) => [p.locator('video')],
  },
  {
    name: 'clips',
    path: async (p) => `/#/video/${await videoId(p, 'Class recap with chapters')}/clips`,
    ready: (p) => p.getByTestId('clip-editor'),
    mask: (p) => [p.locator('video')],
  },
  { name: 'practice', path: '/#/practice', ready: (p) => p.getByTestId('practice-page') },
  { name: 'add', path: '/#/add', ready: (p) => p.getByTestId('add-page') },
  { name: 'upload', path: '/#/upload', ready: (p) => p.getByTestId('upload-page') },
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
    videoSize: true,
  },
  { name: 'categories', path: '/#/categories', ready: (p) => p.getByTestId('categories-page') },
  { name: 'settings', path: '/#/settings', ready: (p) => p.getByTestId('settings-page') },
  {
    name: 'diagnostics',
    path: '/#/diagnostics',
    ready: (p) => p.getByTestId('diagnostics-page'),
    // The build (version, commit, time) and what CI's machine decides: Node, SQLite, ffmpeg, free disk space. Its
    // warnings and errors show "None": one logged while seeding fails the picture, as it should.
    hideValues: (p) => [
      p.getByTestId('version-mac'),
      p.getByTestId('version-device'),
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
    await settled(page);
    for (const rows of screen.hideValues?.(page) ?? []) {
      await expect(rows).toHaveCount(1);
      await rows.evaluate((row) => {
        for (const cell of (row as HTMLTableRowElement).cells)
          if (cell.tagName === 'TD') cell.style.display = 'none';
      });
    }
    if (screen.videoSize) expect(await fixVideoSize(page)).toBe(1);
    await expect(page).toHaveScreenshot(`${screen.name}.png`, {
      fullPage: true,
      mask: screen.mask?.(page) ?? [],
    });
  });
}
