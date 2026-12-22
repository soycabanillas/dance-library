import { describe, expect, it } from 'vitest';
import {
  SAME_VISIT_MS,
  accountKeyFor,
  classifyToolError,
  instagramSpacingMs,
  isNewItem,
  itemStatus,
  needsYouTubeSignIn,
  nextVisit,
  refreshStatusFor,
  sleepRange,
  type LibraryMatch,
} from '../../src/server/domain/collections.ts';
import { parseCollectionUrl, nameFromSlug } from '../../src/shared/collection-url.ts';
import {
  instagramItemUrl,
  parseSourceUrl,
  splitInstagramSlide,
} from '../../src/shared/source-url.ts';
import { parseSlideInfo, parseYtInfo, toolArgs } from '../../src/server/adapters/ytdlp.ts';

const video = (over: Partial<LibraryMatch> = {}): LibraryMatch => ({
  hasFile: false,
  kind: 'local',
  status: 'ready',
  deleted: false,
  ...over,
});

describe('item status (COL-11)', () => {
  it('COL-4.5, COL-11.4, COL-11.5, COL-11.6, COL-11.7: Downloaded, Linked, In queue or Not in library, matched against the library', () => {
    const none = { resolveActive: false, videoJobActive: false };
    expect(itemStatus({ video: null, ...none })).toBe('not-in-library');
    expect(itemStatus({ video: video({ hasFile: true }), ...none })).toBe('downloaded');
    expect(itemStatus({ video: video({ kind: 'linked', status: 'linked' }), ...none })).toBe(
      'linked',
    );
    // In queue: a resolve for the key, a download/shrink job, or a video still on its way.
    expect(itemStatus({ video: null, resolveActive: true, videoJobActive: false })).toBe('queued');
    expect(
      itemStatus({ video: video({ kind: 'linked' }), resolveActive: false, videoJobActive: true }),
    ).toBe('queued');
    for (const status of ['pending', 'downloading', 'processing']) {
      expect(itemStatus({ video: video({ status }), ...none })).toBe('queued');
    }
    // In the app trash, or a download that failed: not in the library.
    expect(itemStatus({ video: video({ hasFile: true, deleted: true }), ...none })).toBe(
      'not-in-library',
    );
    expect(itemStatus({ video: video({ status: 'error' }), ...none })).toBe('not-in-library');
  });
});

describe('new since last visit (COL-4)', () => {
  it('COL-4.8: a visit becomes the "previous visit" only after a 30-minute gap', () => {
    const t0 = new Date('2026-03-01T10:00:00.000Z');
    const first = nextVisit({ lastVisitAt: null, previousVisitAt: null }, t0);
    expect(first).toEqual({ lastVisitAt: t0.toISOString(), previousVisitAt: null });
    // Reopening soon after continues the same visit: the badges stay.
    const t1 = new Date(t0.getTime() + SAME_VISIT_MS - 1000);
    expect(nextVisit(first, t1)).toEqual({ lastVisitAt: t1.toISOString(), previousVisitAt: null });
    // A new visit later: the last one becomes the previous one.
    const t2 = new Date(t1.getTime() + SAME_VISIT_MS);
    expect(nextVisit({ lastVisitAt: t1.toISOString(), previousVisitAt: null }, t2)).toEqual({
      lastVisitAt: t2.toISOString(),
      previousVisitAt: t1.toISOString(),
    });
  });

  it('COL-4.7, COL-4.9: new = first seen after the previous visit; nothing is new on the first visit', () => {
    expect(isNewItem('2026-03-01T10:00:00.000Z', null)).toBe(false);
    expect(isNewItem('2026-03-02T10:00:00.000Z', '2026-03-01T10:00:00.000Z')).toBe(true);
    expect(isNewItem('2026-02-28T10:00:00.000Z', '2026-03-01T10:00:00.000Z')).toBe(false);
  });
});

describe('tool errors (COL-1, COL-10)', () => {
  it('COL-10.5, COL-10.6, COL-10.7: challenges, rate limits and login redirects are recognised', () => {
    const cases: [string, string][] = [
      [
        '[instagram][error] HTTP redirect to challenge page (https://www.instagram.com/challenge/)',
        'challenge',
      ],
      ['checkpoint_required', 'challenge'],
      ['ERROR: [Instagram] feedback_required', 'challenge'],
      ['HTTP Error 429: Too Many Requests', 'rate-limited'],
      ['Please wait a few minutes before you try again.', 'rate-limited'],
      [
        '[instagram][error] HTTP redirect to login page (https://www.instagram.com/accounts/login/)',
        'signed-out',
      ],
      ['ERROR: [Instagram] login required', 'signed-out'],
      ['ERROR: [youtube] fakeLiked01: Video unavailable', 'not-found'],
      ['ERROR: something else broke', 'other'],
    ];
    for (const [message, cls] of cases) expect(classifyToolError(message), message).toBe(cls);
    expect(refreshStatusFor('challenge')).toBe('challenge');
    expect(refreshStatusFor('not-found')).toBe('error');
  });

  it('COL-1.22, COL-1.24: only private, age-restricted and members-only YouTube videos are retried with the sign-in', () => {
    expect(
      needsYouTubeSignIn(
        "ERROR: [youtube] x: Private video. Sign in if you've been granted access",
      ),
    ).toBe(true);
    expect(needsYouTubeSignIn('Sign in to confirm your age. This video may be inappropriate')).toBe(
      true,
    );
    expect(needsYouTubeSignIn('Join this channel to get access to members-only content')).toBe(
      true,
    );
    expect(needsYouTubeSignIn("Sign in to confirm you're not a bot")).toBe(false);
    expect(needsYouTubeSignIn('Video unavailable')).toBe(false);
  });
});

describe('accounts and pacing', () => {
  it('COL-8.8, COL-8.9: account keys are the YouTube channel ID or the lower-case Instagram username', () => {
    expect(accountKeyFor('youtube', 'UCfakeswingteacher000001')).toBe(
      'youtube:channel:UCfakeswingteacher000001',
    );
    expect(accountKeyFor('youtube', 'Swing Teacher One')).toBeNull();
    expect(accountKeyFor('instagram', 'Fake_Teacher')).toBe('instagram:fake_teacher');
    expect(accountKeyFor('instagram', 'not a user!')).toBeNull();
    expect(accountKeyFor('tiktok', 'someone')).toBeNull();
    expect(accountKeyFor('youtube', null)).toBeNull();
  });

  it('COL-10.1, COL-10.3: Instagram jobs are spaced by the setting times 1 to 1.5; listing waits at least 3 s', () => {
    expect(instagramSpacingMs(45, 0)).toBe(45_000);
    expect(instagramSpacingMs(45, 1)).toBe(67_500);
    expect(instagramSpacingMs(45, 7)).toBe(67_500);
    expect(instagramSpacingMs(0, 0.5)).toBe(0);
    expect(sleepRange(8, 15)).toEqual([8, 15]);
    expect(sleepRange(1, 2)).toEqual([3, 3]);
    expect(sleepRange(20, 10)).toEqual([20, 20]);
    expect(sleepRange(Number.NaN, Number.NaN)).toEqual([8, 15]);
  });
});

describe('collection links (COL-2, COL-3)', () => {
  it('COL-2.4, COL-2.5: YouTube playlists, Liked, Watch later and channels', () => {
    expect(
      parseCollectionUrl('https://www.youtube.com/playlist?list=PLfakelindybasics000000000000000'),
    ).toEqual({
      site: 'youtube',
      kind: 'playlist',
      externalId: 'PLfakelindybasics000000000000000',
      url: 'https://www.youtube.com/playlist?list=PLfakelindybasics000000000000000',
      name: null,
      webUrl: 'https://www.youtube.com/playlist?list=PLfakelindybasics000000000000000',
    });
    expect(parseCollectionUrl('youtube.com/watch?v=fakeLiked01&list=LL')).toMatchObject({
      kind: 'liked',
    });
    expect(parseCollectionUrl('https://m.youtube.com/playlist?list=WL')).toMatchObject({
      kind: 'watchlater',
    });
    expect(parseCollectionUrl('https://www.youtube.com/@FakeSwingChannel/videos')).toMatchObject({
      kind: 'channel',
      externalId: '@fakeswingchannel',
      url: 'https://www.youtube.com/@FakeSwingChannel',
    });
    expect(
      parseCollectionUrl('https://www.youtube.com/channel/UCfakeswingteacher000001'),
    ).toMatchObject({
      kind: 'channel',
      externalId: 'UCfakeswingteacher000001',
    });
    expect(parseCollectionUrl('https://www.youtube.com/c/FakeName/shorts')).toMatchObject({
      externalId: 'c/fakename',
    });
    // A single video, an unknown tab or another site is not a collection.
    expect(parseCollectionUrl('https://www.youtube.com/watch?v=fakeLiked01')).toBeNull();
    expect(parseCollectionUrl('https://www.youtube.com/@x/community')).toBeNull();
    expect(parseCollectionUrl('https://example.com/playlist?list=PL1')).toBeNull();
    expect(parseCollectionUrl('javascript:alert(1)')).toBeNull();
    expect(parseCollectionUrl('')).toBeNull();
  });

  it('COL-3.2, COL-3.7: Instagram Saved, a saved collection (named from its link) and an account', () => {
    expect(parseCollectionUrl('https://www.instagram.com/fake_me/saved/')).toMatchObject({
      kind: 'saved',
      externalId: 'saved',
      url: 'https://www.instagram.com/me/saved/all-posts/',
    });
    expect(
      parseCollectionUrl('https://www.instagram.com/fake_me/saved/lindy-moves/17900000000000001/'),
    ).toEqual({
      site: 'instagram',
      kind: 'collection',
      externalId: '17900000000000001',
      url: 'https://www.instagram.com/me/saved/lindy-moves/17900000000000001/',
      name: 'lindy moves',
      webUrl: 'https://www.instagram.com/fake_me/saved/lindy-moves/17900000000000001/',
    });
    expect(parseCollectionUrl('instagram.com/Fake_Teacher/reels/')).toEqual({
      site: 'instagram',
      kind: 'account',
      externalId: 'fake_teacher',
      url: 'https://www.instagram.com/fake_teacher/posts/',
      name: '@fake_teacher',
      webUrl: 'https://www.instagram.com/fake_teacher/',
    });
    expect(parseCollectionUrl('https://www.instagram.com/p/FakePostCAR1/')).toBeNull();
    expect(parseCollectionUrl('https://www.instagram.com/explore/')).toBeNull();
    expect(parseCollectionUrl('https://www.instagram.com/x/saved/name/notanid/')).toBeNull();
    expect(nameFromSlug('lindy-hop_moves%20two')).toBe('lindy hop moves two');
  });

  it('COL-3.12, COL-3.13, COL-3.14: a slide of a multi-video post has its own link, and the tools get the post plus the slide', () => {
    expect(
      instagramItemUrl({ postShortcode: 'FakePostCAR1', slide: 3, slideCount: 3, reel: false }),
    ).toBe('https://www.instagram.com/p/FakePostCAR1/?img_index=3');
    expect(
      instagramItemUrl({ postShortcode: 'FakeReel0001', slide: 1, slideCount: 1, reel: true }),
    ).toBe('https://www.instagram.com/reel/FakeReel0001/');
    expect(parseSourceUrl('https://www.instagram.com/p/FakePostCAR1/?img_index=2&igsh=x')).toEqual({
      url: 'https://www.instagram.com/p/FakePostCAR1/?img_index=2',
      site: 'instagram',
      key: null,
      kind: 'video',
    });
    expect(splitInstagramSlide('https://www.instagram.com/p/FakePostCAR1/?img_index=2')).toEqual({
      url: 'https://www.instagram.com/p/FakePostCAR1/',
      slide: 2,
    });
    expect(splitInstagramSlide('https://www.youtube.com/watch?v=x&img_index=2').slide).toBeNull();
    expect(
      toolArgs('https://www.instagram.com/p/FakePostCAR1/?img_index=2', { sleepRequests: 3 }),
    ).toEqual({
      url: 'https://www.instagram.com/p/FakePostCAR1/',
      args: ['--playlist-items', '2', '--sleep-requests', '3'],
    });
    expect(
      toolArgs('https://www.youtube.com/watch?v=fakeLiked01', {
        cookies: { kind: 'file', path: '/t/c.txt' },
      }),
    ).toEqual({
      url: 'https://www.youtube.com/watch?v=fakeLiked01',
      args: ['--no-playlist', '--cookies', '/t/c.txt'],
    });
  });

  it('COL-3.11, COL-8.8, COL-8.9: a resolved slide keeps its own key, the post caption and the account', () => {
    const r = parseSlideInfo(
      {
        _type: 'playlist',
        id: 'FakePostCAR1',
        extractor_key: 'Instagram',
        description: 'Three ways to end a swingout',
        channel: 'social_dancer',
        timestamp: 1_767_465_000,
        entries: [{ id: 'FakeSlide003', title: 'Video 3 by Social Dancer', duration: 12 }],
      },
      'https://www.instagram.com/p/FakePostCAR1/?img_index=3',
    );
    expect(r).toMatchObject({
      kind: 'video',
      id: 'FakeSlide003',
      extractorKey: 'Instagram',
      url: 'https://www.instagram.com/p/FakePostCAR1/?img_index=3',
      channel: 'social_dancer',
      channelId: 'social_dancer',
      description: 'Three ways to end a swingout',
      durationMs: 12_000,
      uploadDate: '2026-01-03',
    });
    expect(
      parseYtInfo(
        {
          id: 'fakeLiked01',
          extractor_key: 'Youtube',
          channel: 'Swing Teacher One',
          channel_id: 'UCfakeswingteacher000001',
        },
        'https://youtu.be/fakeLiked01',
      ),
    ).toMatchObject({ channelId: 'UCfakeswingteacher000001' });
  });
});
