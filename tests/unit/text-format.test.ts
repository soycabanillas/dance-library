import { describe, expect, it } from 'vitest';
import {
  buildSearchText,
  escapeLike,
  fileStem,
  normalizeText,
  searchTerms,
} from '../../src/server/domain/text.ts';
import { withDescendants } from '../../src/server/domain/filters.ts';
import { formatBytes, formatDuration, parseDuration } from '../../src/shared/format.ts';

describe('search text', () => {
  it('BRW-3.1: matching ignores case and accents', () => {
    expect(normalizeText('  Peña  ÁLVAREZ\tSwing ')).toBe('pena alvarez swing');
    expect(searchTerms('Lindy  lindy Ñandú')).toEqual(['lindy', 'nandu']);
    expect(searchTerms('')).toEqual([]);
    expect(buildSearchText(['Título', null, 'Música', undefined])).toContain('titulo');
  });

  it('search: LIKE wildcards in the query are escaped', () => {
    expect(escapeLike('100%_a\\b')).toBe('100\\%\\_a\\\\b');
  });

  it('ADD-5.1: the title of an imported file is its name without extension', () => {
    expect(fileStem('IMG_1234.MOV')).toBe('IMG_1234');
    expect(fileStem('social.night.mp4')).toBe('social.night');
  });

  it('ORG-2.3: a parent value also matches all its descendants', () => {
    const values = [
      { id: 3, groupId: 2, parentId: null },
      { id: 4, groupId: 2, parentId: 3 },
      { id: 5, groupId: 2, parentId: 3 },
      { id: 20, groupId: 2, parentId: 4 },
      { id: 8, groupId: 3, parentId: null },
    ];
    expect(withDescendants(3, values).sort((a, b) => a - b)).toEqual([3, 4, 5, 20]);
    expect(withDescendants(8, values)).toEqual([8]);
  });
});

describe('formatting', () => {
  it('formats and parses durations', () => {
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_723_000)).toBe('1:02:03');
    expect(formatDuration(1500, true)).toBe('0:01.5');
    expect(formatDuration(null)).toBe('');
    expect(parseDuration('1:23.5')).toBe(83_500);
    expect(parseDuration('83')).toBe(83_000);
    expect(parseDuration('1:02:03')).toBe(3_723_000);
    expect(parseDuration('abc')).toBeNull();
  });

  it('formats byte sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB');
  });
});
