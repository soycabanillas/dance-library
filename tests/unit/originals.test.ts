import { describe, expect, it } from 'vitest';
import {
  destination,
  isRemovable,
  missingFor,
  samePlace,
  type KnownFile,
} from '../../src/server/domain/originals.ts';

interface Row {
  id: string;
  kind: 'local' | 'linked';
  has_file: number;
}
const row = (id: string, has_file: number, kind: Row['kind'] = 'local'): Row => ({
  id,
  kind,
  has_file,
});
const known = (p: Partial<KnownFile<Row>>): KnownFile<Row> => ({
  ids: ['a'],
  video: null,
  hasJob: false,
  clip: null,
  ...p,
});

describe('where an imported file belongs', () => {
  it('ADD-5.4: a file never imported is a new video; the one of a local video without file and job goes back into it', () => {
    expect(destination(known({ ids: [] }))).toEqual({ kind: 'new' });
    const video = row('a', 0);
    const to = destination(known({ video }));
    expect(to).toEqual({ kind: 'back', video });
    expect(missingFor(to)).toBe(video);
  });

  it('ADD-5.4, ADD-7.1: it is a duplicate when the video has its file, has a job or is only a link', () => {
    for (const k of [
      known({ video: row('a', 1) }),
      known({ video: row('a', 0), hasJob: true }),
      known({ video: row('a', 0, 'linked') }),
    ]) {
      const to = destination(k);
      expect(to).toEqual({ kind: 'duplicate', video: k.video, id: 'a' });
      expect(missingFor(to)).toBeNull();
    }
  });

  it('ADD-5.7, ADD-7.1: with its video deleted for good, it is a new video again only for a clip without its file', () => {
    const clip = row('c', 0);
    const to = destination(known({ clip }));
    expect(to).toEqual({ kind: 'again', clip });
    expect(missingFor(to)).toBe(clip);
    expect(destination(known({ video: row('a', 1), clip })).kind).toBe('duplicate');
    expect(destination(known({ ids: ['a', 'b'] }))).toEqual({
      kind: 'duplicate',
      video: null,
      id: 'a',
    });
  });

  it('ADD-6.2, ADD-6.3: an original can be removed once its video has its file or is gone, and no clip needs it', () => {
    const removable = (p: Partial<KnownFile<Row>>) => isRemovable(destination(known(p)));
    expect(removable({ video: row('a', 1) })).toBe(true);
    expect(removable({})).toBe(true);
    expect(removable({ video: row('a', 0) })).toBe(false);
    expect(removable({ video: row('a', 0), hasJob: true })).toBe(false);
    expect(removable({ clip: row('c', 0) })).toBe(false);
  });

  it('ADD-6.5: places that differ only in capitals or in how an accent is stored are the same one', () => {
    expect(samePlace('/o/Class.mp4', '/o/class.MP4')).toBe(true);
    expect(samePlace('/o/Cl\u00e1sico.mp4', '/o/Cla\u0301sico.mp4')).toBe(true);
    expect(samePlace('/o/Class.mp4', '/o/Class (1).mp4')).toBe(false);
    expect(samePlace('/o/Cl\u00e1sico.mp4', '/o/Clasico.mp4')).toBe(false);
  });
});
