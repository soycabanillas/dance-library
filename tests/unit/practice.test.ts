import { describe, expect, it } from 'vitest';
import {
  addToEnd,
  moveTo,
  moveToTop,
  neighbours,
  remove,
  reorder,
  replaceWith,
} from '../../src/server/domain/practice.ts';

describe('practice list ordering', () => {
  it('PRC-1.1, PRC-1.2: adding appends at the end and never duplicates', () => {
    expect(addToEnd(['a', 'b'], ['c', 'a', 'd', 'c'])).toEqual(['a', 'b', 'c', 'd']);
  });

  it('PRC-1.3: move to top, move to a position, remove', () => {
    expect(moveToTop(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
    expect(moveToTop(['a', 'b'], 'z')).toEqual(['a', 'b']);
    expect(moveTo(['a', 'b', 'c', 'd'], 'a', 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveTo(['a', 'b', 'c'], 'a', 99)).toEqual(['b', 'c', 'a']);
    expect(remove(['a', 'b', 'c'], ['b', 'z'])).toEqual(['a', 'c']);
  });

  it('PRC-1.3: a full reorder from the client keeps only known IDs and appends the missing ones', () => {
    expect(reorder(['a', 'b', 'c'], ['c', 'x', 'a', 'c'])).toEqual(['c', 'a', 'b']);
  });

  it('PRC-2.1, PRC-2.2: previous and next follow the list order', () => {
    expect(neighbours(['a', 'b', 'c'], 'b')).toEqual({ prev: 'a', next: 'c', index: 1 });
    expect(neighbours(['a', 'b', 'c'], 'a')).toEqual({ prev: null, next: 'b', index: 0 });
    expect(neighbours(['a', 'b', 'c'], 'c')).toEqual({ prev: 'b', next: null, index: 2 });
    expect(neighbours(['a'], 'z')).toEqual({ prev: null, next: null, index: -1 });
  });

  it('CLP-3.2: clips take the original place in the practice list, in order', () => {
    expect(replaceWith(['a', 'orig', 'b'], 'orig', ['c1', 'c2'])).toEqual(['a', 'c1', 'c2', 'b']);
    expect(replaceWith(['a', 'b'], 'orig', ['c1'])).toEqual(['a', 'b']);
  });
});
