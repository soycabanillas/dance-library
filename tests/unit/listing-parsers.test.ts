import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GALLERY_DL_MARKER,
  GALLERY_DL_TEMPLATE,
  cookieArgs,
  galleryDlArgs,
  instagramTitle,
  isoDurationMs,
  parseGalleryDlLine,
  parseYtListing,
  parseYtPlaylists,
} from '../../src/server/adapters/listing.ts';
import type { ListedItem } from '../../src/server/adapters/types.ts';

type YtJson = Parameters<typeof parseYtListing>[0];

// Synthetic fixtures only (tests/fixtures/listings/README.md).
const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, '../fixtures/listings', name), 'utf8');

describe('YouTube listings (yt-dlp --flat-playlist)', () => {
  it('COL-2.9: lists the videos of a playlist and skips private, deleted, duplicate and non-video entries', () => {
    const r = parseYtListing(JSON.parse(fixture('youtube-liked.json')) as YtJson);
    expect(r.title).toBe('Liked videos');
    expect(r.items.map((i) => i.key)).toEqual(['youtube:fakeLiked01', 'youtube:fakeShort01']);
    expect(r.items[0]).toEqual({
      key: 'youtube:fakeLiked01',
      url: 'https://www.youtube.com/watch?v=fakeLiked01',
      title: 'Lindy Hop swingout drill',
      author: 'Swing Teacher One',
      accountId: 'UCfakeswingteacher000001',
      durationMs: 95_000,
      thumbnailUrl: 'https://i.ytimg.com/vi/fakeLiked01/mqdefault.jpg',
      description: null,
      part: null,
      partCount: null,
    } satisfies ListedItem);
    // Shorts get the normal watch URL; the uploader stands in for a missing channel name.
    expect(r.items[1]).toMatchObject({
      url: 'https://www.youtube.com/watch?v=fakeShort01',
      title: 'Charleston kicks',
      author: 'Social Dance Clips',
      accountId: 'UCfakesocialdance0000002',
      durationMs: 30_000,
    });
  });

  it('COL-2.1, COL-2.2: "Find my playlists" reads your playlists and leaves out Liked, Watch later and videos', () => {
    const r = parseYtPlaylists(JSON.parse(fixture('youtube-playlists.json')) as YtJson);
    expect(r).toEqual([
      { id: 'PLfakelindybasics000000000000000', title: 'Lindy basics', owner: 'Fake Me' },
      { id: 'PLfakeprivatepractice0000000000', title: 'Private practice', owner: null },
    ]);
  });

  it('COL-2.1, COL-2.9: an empty or odd listing gives no items', () => {
    expect(parseYtListing({})).toEqual({ title: null, items: [] });
    expect(parseYtPlaylists({ entries: [null] })).toEqual([]);
  });
});

describe('Instagram listings (gallery-dl -N)', () => {
  const lines = fixture('gallery-dl-saved.txt').split('\n');
  const items = lines.map(parseGalleryDlLine).filter((i): i is ListedItem => i !== null);

  it('COL-3.9, COL-3.10: one item per video; photos, log lines and broken lines are skipped', () => {
    expect(items.map((i) => i.key)).toEqual([
      'instagram:FakeReel0001',
      'instagram:FakeSlide001',
      'instagram:FakeSlide003',
      'instagram:FakeReel0002',
    ]);
  });

  it('COL-3.13, COL-4.2, COL-4.4: a reel keeps caption, account, duration and thumbnail', () => {
    expect(items[0]).toEqual({
      key: 'instagram:FakeReel0001',
      url: 'https://www.instagram.com/reel/FakeReel0001/',
      title: 'Swingout variation from class',
      author: '@Fake_Teacher',
      accountId: 'fake_teacher',
      durationMs: 35_627,
      thumbnailUrl: 'https://scontent.example.invalid/reel1.jpg',
      description: 'Swingout variation from class\nPractice slowly #lindyhop',
      part: null,
      partCount: null,
    } satisfies ListedItem);
  });

  it('COL-3.10, COL-3.11, COL-3.12: each video of a multi-video post is its own item, with its slide number and link', () => {
    expect(items[1]).toMatchObject({
      key: 'instagram:FakeSlide001',
      url: 'https://www.instagram.com/p/FakePostCAR1/?img_index=1',
      part: 1,
      partCount: 3,
      durationMs: 65_250,
      title: 'Three ways to end a swingout',
    });
    expect(items[2]).toMatchObject({
      key: 'instagram:FakeSlide003',
      url: 'https://www.instagram.com/p/FakePostCAR1/?img_index=3',
      part: 3,
      partCount: 3,
      durationMs: 12_000,
    });
  });

  it('COL-4.2, COL-4.4: a video without caption is called "Video by @user"; an unknown duration stays empty', () => {
    expect(items[3]).toMatchObject({
      title: 'Video by @social_dancer',
      durationMs: null,
      description: null,
    });
    expect(instagramTitle('\n\n  First line  \nsecond', 'x')).toBe('First line');
    expect(instagramTitle('a'.repeat(150), 'x')).toHaveLength(100);
    expect(instagramTitle(null, null)).toBe('Instagram video');
    expect(isoDurationMs('PT1H2M3.5S')).toBe(3_723_500);
    expect(isoDurationMs('P1D')).toBeNull();
  });

  it('COL-3.8, COL-10.1, COL-10.4: gallery-dl runs with retries off, the request wait, the post cap and the sign-in file', () => {
    const args = galleryDlArgs('https://www.instagram.com/fake_teacher/posts/', {
      cookies: { kind: 'file', path: '/tmp/x/cookies.txt' },
      sleepRequest: [8, 15],
      maxPosts: 300,
    });
    expect(args).toEqual([
      '--cookies',
      '/tmp/x/cookies.txt',
      '--retries',
      '0',
      '--sleep-request',
      '8.0-15.0',
      '--post-range',
      '1-300',
      '--no-colors',
      '-N',
      GALLERY_DL_TEMPLATE,
      'https://www.instagram.com/fake_teacher/posts/',
    ]);
    expect(GALLERY_DL_TEMPLATE.startsWith(`prepare:${GALLERY_DL_MARKER}\t`)).toBe(true);
    expect(GALLERY_DL_TEMPLATE.split('\t')).toHaveLength(13);
  });

  it('COL-1.3: Firefox and Safari pass the browser to the tool instead of a cookie file', () => {
    expect(cookieArgs({ kind: 'browser', spec: 'firefox' })).toEqual([
      '--cookies-from-browser',
      'firefox',
    ]);
    expect(cookieArgs(undefined)).toEqual([]);
  });
});
