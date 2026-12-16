// A small, synthetic YouTube + Instagram "world" shared by the fake lister and the fake downloader, so that
// listing an item and then resolving or downloading it agree (same IDs, channels, accounts). No real data.

export interface FakeVideo {
  id: string;
  title: string;
  channel: string;
  /** YouTube channel ID or Instagram username. */
  channelId: string;
  seconds: number;
  description?: string;
}

export interface FakeIgSlide {
  /** Shortcode of this slide's media (what yt-dlp calls the entry ID). */
  shortcode: string;
  video: boolean;
}

export interface FakeIgPost {
  post: string;
  username: string;
  caption: string;
  reel: boolean;
  slides: FakeIgSlide[];
  seconds: number;
}

export const FAKE_TEACHER_CHANNEL = { name: 'Swing Teacher One', id: 'UCfakeswingteacher000001' };
export const FAKE_OTHER_CHANNEL = { name: 'Social Dance Clips', id: 'UCfakesocialdance0000002' };

const yt = (
  id: string,
  title: string,
  ch: { name: string; id: string } = FAKE_OTHER_CHANNEL,
  seconds = 2,
): FakeVideo => ({ id, title, channel: ch.name, channelId: ch.id, seconds });

export const FAKE_YT_VIDEOS: FakeVideo[] = [
  yt('likedvid001', 'Swingout variations', FAKE_TEACHER_CHANNEL),
  yt('likedvid002', 'Social at the ballroom'),
  yt('likedvid003', 'Charleston basics', FAKE_TEACHER_CHANNEL),
  yt('chaplikes01', 'Class recap with chapters', FAKE_TEACHER_CHANNEL),
  yt('wlatervid01', 'Balboa pull back'),
  yt('wlatervid02', 'Shag footwork'),
  yt('lindybas001', 'Lindy basics 1', FAKE_TEACHER_CHANNEL),
  yt('lindybas002', 'Lindy basics 2', FAKE_TEACHER_CHANNEL),
  yt('lindybas003', 'Lindy basics 3', FAKE_TEACHER_CHANNEL),
  yt('chanvideo01', 'Channel video 1', FAKE_TEACHER_CHANNEL),
  yt('chanvideo02', 'Channel video 2', FAKE_TEACHER_CHANNEL),
  yt('chanshort01', 'Channel short', FAKE_TEACHER_CHANNEL),
  yt('privvideo01', 'My private practice video', FAKE_OTHER_CHANNEL),
];

export const FAKE_PLAYLISTS = [
  {
    id: 'PLfakelindybasics000000000000000',
    title: 'Lindy basics',
    owner: 'You',
    videos: ['lindybas001', 'lindybas002', 'lindybas003'],
  },
  {
    id: 'PLfakeprivatepractice0000000000',
    title: 'Private practice',
    owner: 'You',
    videos: ['privvideo01', 'likedvid002'],
  },
];

export const FAKE_LIKED = ['likedvid001', 'likedvid002', 'likedvid003', 'chaplikes01'];
export const FAKE_WATCH_LATER = ['wlatervid01', 'wlatervid02'];
export const FAKE_CHANNEL = {
  handle: '@fakeswingchannel',
  videos: ['chanvideo01', 'chanvideo02'],
  shorts: ['chanshort01'],
};

export const FAKE_IG_POSTS: FakeIgPost[] = [
  {
    post: 'IgReelAAA01',
    username: 'fake_teacher',
    caption: 'Swingout drill\nPractice slowly first',
    reel: true,
    slides: [{ shortcode: 'IgReelAAA01', video: true }],
    seconds: 3,
  },
  {
    post: 'IgPostCAR01',
    username: 'fake_teacher',
    caption: 'Three angles of the same move',
    reel: false,
    slides: [
      { shortcode: 'IgSlideCAR1', video: true },
      { shortcode: 'IgSlideCAR2', video: false },
      { shortcode: 'IgSlideCAR3', video: true },
    ],
    seconds: 2,
  },
  {
    post: 'IgPhotoOnly',
    username: 'someone_else',
    caption: 'Just a photo',
    reel: false,
    slides: [{ shortcode: 'IgPhotoOnly', video: false }],
    seconds: 0,
  },
  {
    post: 'IgReelBBB02',
    username: 'social_dancer',
    caption: '',
    reel: true,
    slides: [{ shortcode: 'IgReelBBB02', video: true }],
    seconds: 4,
  },
];

/** Instagram collections of the fake world: Saved, one saved collection, accounts. */
export const FAKE_IG_SAVED = ['IgReelAAA01', 'IgPostCAR01', 'IgPhotoOnly', 'IgReelBBB02'];
export const FAKE_IG_COLLECTION = {
  id: '17900000000000001',
  slug: 'lindy-moves',
  posts: ['IgPostCAR01', 'IgReelBBB02'],
};
export const FAKE_IG_ACCOUNTS: Record<string, string[]> = {
  fake_teacher: ['IgReelAAA01', 'IgPostCAR01'],
  /** Listing this account hits a verification challenge after the first post (COL-10 tests). */
  challenge_me: ['IgReelBBB02', 'IgReelAAA01'],
};
export const FAKE_CHALLENGE_ACCOUNT = 'challenge_me';
export const FAKE_CHALLENGE_MESSAGE =
  '[instagram][error] HTTP redirect to challenge page (https://www.instagram.com/challenge/)';

export function fakeYtVideo(id: string): FakeVideo | undefined {
  return FAKE_YT_VIDEOS.find((v) => v.id === id);
}

/** Finds the post and slide of an Instagram shortcode (a post code or a slide's own code). */
export function fakeIgSlide(
  code: string,
  slide?: number | null,
): { post: FakeIgPost; slide: number; media: FakeIgSlide } | undefined {
  for (const post of FAKE_IG_POSTS) {
    if (post.post === code) {
      const n = slide ?? 1;
      const media = post.slides[n - 1];
      return media ? { post, slide: n, media } : undefined;
    }
    const i = post.slides.findIndex((s) => s.shortcode === code);
    if (i >= 0) return { post, slide: i + 1, media: post.slides[i]! };
  }
  return undefined;
}
