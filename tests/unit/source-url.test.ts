import { describe, expect, it } from 'vitest';
import {
  parseSourceUrl,
  siteFromExtractor,
  sourceKeyFromInfo,
  sourceUrlAt,
  splitPastedLinks,
} from '../../src/shared/source-url.ts';

describe('source links', () => {
  it('ADD-1.3, LNK-6.1: every YouTube video URL form gives the same source key', () => {
    const forms = [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s&list=PL123',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?si=abc',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube.com/live/dQw4w9WgXcQ',
      'youtube.com/watch?v=dQw4w9WgXcQ',
    ];
    for (const f of forms) {
      expect(parseSourceUrl(f), f).toMatchObject({
        site: 'youtube',
        key: 'youtube:dQw4w9WgXcQ',
        kind: 'video',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      });
    }
  });

  it('ADD-1.1: playlist URLs are recognized as playlists', () => {
    expect(parseSourceUrl('https://www.youtube.com/playlist?list=PLabc_123')).toMatchObject({
      kind: 'playlist',
      key: null,
      url: 'https://www.youtube.com/playlist?list=PLabc_123',
    });
  });

  it('ADD-1.1: text that is not a link is invalid', () => {
    for (const bad of ['', 'hello', 'ftp://example.com/x', 'javascript:alert(1)', 'localhost']) {
      expect(parseSourceUrl(bad), bad).toBeNull();
    }
  });

  it('ADD-1.1: pasted text gives one candidate per line, or per link when a line has several', () => {
    expect(splitPastedLinks(' https://a.com/1\nhttps://b.com/2  https://c.com/3,\n\n')).toEqual([
      'https://a.com/1',
      'https://b.com/2',
      'https://c.com/3',
    ]);
    expect(
      splitPastedLinks('not a link\r\nGreat class: https://youtu.be/x youtube.com/watch?v=y'),
    ).toEqual(['not a link', 'https://youtu.be/x', 'youtube.com/watch?v=y']);
  });

  it('ADD-2.1, LNK-6.1: Instagram, TikTok and Facebook links are accepted', () => {
    expect(parseSourceUrl('https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=xyz')).toMatchObject({
      site: 'instagram',
      key: 'instagram:C1a2B3c4D5e',
      url: 'https://www.instagram.com/reel/C1a2B3c4D5e/',
    });
    expect(parseSourceUrl('https://instagram.com/p/AbC123/')).toMatchObject({
      key: 'instagram:AbC123',
      url: 'https://www.instagram.com/p/AbC123/',
    });
    expect(parseSourceUrl('https://www.instagram.com/reels/AbC123/')?.key).toBe('instagram:AbC123');
    expect(
      parseSourceUrl('https://www.tiktok.com/@dancer/video/7234567890123456789'),
    ).toMatchObject({
      site: 'tiktok',
      key: 'tiktok:7234567890123456789',
    });
    expect(parseSourceUrl('https://www.facebook.com/watch/?v=123')).toMatchObject({
      site: 'facebook',
      key: null,
    });
    expect(parseSourceUrl('https://vimeo.com/123456')).toMatchObject({ site: 'other', key: null });
  });

  it('LNK-6.1: source keys from the downloader: youtube, instagram, tiktok, otherwise extractor:id', () => {
    expect(sourceKeyFromInfo('Youtube', 'abc')).toBe('youtube:abc');
    expect(sourceKeyFromInfo('YoutubeTab', 'abc')).toBe('youtube:abc');
    expect(sourceKeyFromInfo('Instagram', 'C1')).toBe('instagram:C1');
    expect(sourceKeyFromInfo('TikTok', '1')).toBe('tiktok:1');
    expect(sourceKeyFromInfo('FacebookReel', '9')).toBe('facebook:9');
    expect(sourceKeyFromInfo('Vimeo', '42')).toBe('vimeo:42');
    expect(siteFromExtractor('Instagram')).toBe('instagram');
    expect(siteFromExtractor('Vimeo')).toBe('other');
  });

  it('LNK-3.2, LNK-3.3: a marker on a YouTube video opens YouTube at that time; other sites open the post', () => {
    expect(
      sourceUrlAt(
        { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', key: 'youtube:dQw4w9WgXcQ' },
        83.7,
      ),
    ).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=83s');
    expect(sourceUrlAt({ url: 'https://www.instagram.com/reel/X/', key: 'instagram:X' }, 10)).toBe(
      'https://www.instagram.com/reel/X/',
    );
  });

  it('LNK-3.3: on TikTok, other sites and links without a known key, a marker opens the source link', () => {
    for (const source of [
      {
        url: 'https://www.tiktok.com/@dancer/video/7234567890123456789',
        key: 'tiktok:7234567890123456789',
      },
      { url: 'https://vimeo.com/42', key: 'vimeo:42' },
      { url: 'https://www.facebook.com/watch/?v=9', key: null },
    ])
      expect(sourceUrlAt(source, 10)).toBe(source.url);
  });
});
