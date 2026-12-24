import { describe, expect, it } from 'vitest';
import {
  backupRefusal,
  backupWarning,
  isBackedUpFile,
  datesAfterRestore,
  filesToKeep,
  needsCopy,
  NO_ID,
  readManifest,
  shouldAutoBackup,
  type ExistingBackup,
  type LibraryIdentity,
} from '../../src/server/domain/backup.ts';

const now = new Date('2026-02-01T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();

describe('backup rules', () => {
  it('BAK-1.2: a backup starts by itself when the drive is plugged in', () => {
    const base = { connected: true, wasConnected: false, running: false, now };
    expect(shouldAutoBackup({ ...base, lastAttempt: { at: hoursAgo(1), ok: true } })).toBe(true);
    expect(shouldAutoBackup({ ...base, connected: false, lastAttempt: null })).toBe(false);
    expect(shouldAutoBackup({ ...base, running: true, lastAttempt: null })).toBe(false);
  });

  it('BAK-1.3: while connected, again after a day (or an hour after a failure)', () => {
    const base = { connected: true, wasConnected: true, running: false, now };
    expect(shouldAutoBackup({ ...base, lastAttempt: { at: hoursAgo(2), ok: true } })).toBe(false);
    expect(shouldAutoBackup({ ...base, lastAttempt: { at: hoursAgo(25), ok: true } })).toBe(true);
    expect(shouldAutoBackup({ ...base, lastAttempt: { at: hoursAgo(0.5), ok: false } })).toBe(
      false,
    );
    expect(shouldAutoBackup({ ...base, lastAttempt: { at: hoursAgo(2), ok: false } })).toBe(true);
  });

  it('BAK-2.1: only new or changed files are copied', () => {
    expect(needsCopy({ size: 10, mtimeMs: 1000 }, null)).toBe(true);
    expect(needsCopy({ size: 10, mtimeMs: 1000 }, { size: 10, mtimeMs: 1500 })).toBe(false);
    expect(needsCopy({ size: 10, mtimeMs: 1000 }, { size: 11, mtimeMs: 1000 })).toBe(true);
    expect(needsCopy({ size: 10, mtimeMs: 5000 }, { size: 10, mtimeMs: 1000 })).toBe(true);
    expect(isBackedUpFile('video.mp4')).toBe(true);
    expect(isBackedUpFile('video.json')).toBe(true);
    expect(isBackedUpFile('video.part.mp4')).toBe(false);
    expect(isBackedUpFile('frames')).toBe(false);
    expect(isBackedUpFile('.DS_Store')).toBe(false);
  });

  it('BAK-2.4: a copy on FAT32, which keeps times in steps of 2 seconds, is not copied again', () => {
    const at = (mtimeMs: number) => ({ size: 10, mtimeMs });
    const copied = 1_750_000_000_000;
    expect(needsCopy(at(copied + 1995), at(copied), true)).toBe(false); // rounded down
    expect(needsCopy(at(copied + 5), at(copied + 2000), true)).toBe(false); // or up
    expect(needsCopy(at(copied + 2000), at(copied), true)).toBe(false);
    expect(needsCopy(at(copied + 2001), at(copied), true)).toBe(true);
    expect(needsCopy({ size: 11, mtimeMs: copied + 1995 }, at(copied), true)).toBe(true);
    expect(needsCopy(at(copied), null, true)).toBe(true);
  });

  it('BAK-2.4: a clock change, which moves the times on a FAT32 drive by an hour, copies nothing', () => {
    const at = (mtimeMs: number) => ({ size: 10, mtimeMs });
    const copied = 1_750_000_000_000;
    const hour = 3_600_000;
    for (const way of [1, -1]) {
      // Give or take 2 seconds, to the millisecond, whichever way the clocks went.
      for (const apart of [hour - 2000, hour, hour + 2000])
        expect(needsCopy(at(copied + way * apart), at(copied), true)).toBe(false);
      for (const apart of [hour / 2, hour - 2001, hour + 2001, 2 * hour])
        expect(needsCopy(at(copied + way * apart), at(copied), true)).toBe(true);
    }
    expect(needsCopy({ size: 11, mtimeMs: 0 }, at(hour), true)).toBe(true);
  });

  it('BAK-2.1, BAK-2.4: on any other drive, a file changed 2 seconds or an hour later is copied, also when its copy has an even second', () => {
    const at = (mtimeMs: number) => ({ size: 10, mtimeMs });
    for (const copied of [1_750_000_000_123, 1_750_000_001_000, 1_750_000_000_000]) {
      expect(needsCopy(at(copied + 1000), at(copied))).toBe(false);
      for (const later of [1001, 2000, 3_600_000, 3_601_000])
        expect(needsCopy(at(copied + later), at(copied))).toBe(true);
    }
  });

  it('BAK-6.14, BAK-6.3: only keeping a video as a link gives up its file and preview, once they left the trash', () => {
    const kept = (givenUp: boolean) => [...filesToKeep(['video.json'], givenUp)].sort();
    expect(kept(false)).toEqual(['preview.mp4', 'thumb.jpg', 'video.json', 'video.mp4']);
    expect(kept(true)).toEqual(['thumb.jpg', 'video.json']);
  });

  it('BAK-6.14: any other file that a restore could not read stays too', () => {
    expect([...filesToKeep(['video.json'], true, ['notes.pdf'])].sort()).toEqual([
      'notes.pdf',
      'thumb.jpg',
      'video.json',
    ]);
  });

  it('BAK-5.2: warning after 7 days without a backup, or never backed up with videos', () => {
    expect(backupWarning(null, 0, now)).toBe(false);
    expect(backupWarning(null, 3, now)).toBe(true);
    expect(backupWarning(hoursAgo(24 * 6), 3, now)).toBe(false);
    expect(backupWarning(hoursAgo(24 * 7 + 1), 3, now)).toBe(true);
  });
});

describe('whose backup it is', () => {
  const lib: LibraryIdentity = {
    id: 'lib-a',
    formerIds: [],
    mayAdopt: false,
    restored: false,
    restoredFrom: {},
  };
  const known = new Set(['aaaaaaaaaaaa', 'bbbbbbbbbbbb']);
  const none = new Set<string>();
  const purged = new Set(['dddddddddddd']);
  const backup = (b: Partial<ExistingBackup>): ExistingBackup => ({
    libraryId: null,
    restorable: true,
    videoCount: 1,
    createdAt: null,
    restored: false,
    videoIds: ['aaaaaaaaaaaa'],
    ...b,
  });
  const strangers = { videoIds: ['cccccccccccc'] };

  it('BAK-6.7, BAK-4.7: its own ID, or one it was restored from, goes on; another ID is refused', () => {
    expect(backupRefusal(null, lib, known)).toBeNull(); // no backup there
    expect(backupRefusal(backup({ libraryId: 'lib-a', ...strangers }), lib, known)).toBeNull();
    expect(backupRefusal(backup({ libraryId: 'lib-b' }), lib, known)).toBe('other-library');
    expect(backupRefusal(backup({ libraryId: 'lib-b', videoIds: [] }), lib, known)).toBe(
      'other-library',
    );
    const restored = { ...lib, formerIds: ['lib-b'] };
    expect(backupRefusal(backup({ libraryId: 'lib-b' }), restored, known)).toBeNull();
  });

  it('BAK-6.8: without an ID on one side, one shared video decides', () => {
    expect(backupRefusal(backup({}), lib, known)).toBeNull();
    expect(backupRefusal(backup(strangers), lib, known)).toBe('other-library');
    const updated = { ...lib, mayAdopt: true };
    expect(backupRefusal(backup({ libraryId: 'lib-b' }), updated, known)).toBeNull();
    expect(backupRefusal(backup({ libraryId: 'lib-b', ...strangers }), updated, known)).toBe(
      'other-library',
    );
    // A restored library took it over: the old one can't take it back (BAK-4.7).
    expect(backupRefusal(backup({ libraryId: 'lib-b', restored: true }), updated, known)).toBe(
      'other-library',
    );
  });

  it('BAK-6.8: a video it deleted counts as shared, and a backup with no ID and no videos is free', () => {
    const old = backup({ videoIds: ['dddddddddddd'] });
    expect(backupRefusal(old, lib, known, purged)).toBeNull();
    expect(backupRefusal(old, lib, none, purged)).toBeNull(); // everything was deleted
    expect(backupRefusal(backup(strangers), lib, none, purged)).toBe('restore-first');
    const empty = backup({ videoIds: [], videoCount: 0 });
    expect(backupRefusal(empty, lib, known)).toBeNull();
    expect(backupRefusal(empty, lib, none)).toBeNull();
    expect(backupRefusal({ ...empty, libraryId: 'lib-b' }, lib, known)).toBe('other-library');
    // Its folders are gone or its manifest is damaged: not known to be empty.
    expect(backupRefusal({ ...empty, videoCount: 4 }, lib, known)).toBe('other-library');
    expect(backupRefusal({ ...empty, restorable: false }, lib, known)).toBe('other-library');
  });

  it('BAK-4.5, BAK-4.6, BAK-6.5: an empty library is offered a restore if there can be one; its own backup goes on', () => {
    expect(backupRefusal(backup({ libraryId: 'lib-b' }), lib, none)).toBe('restore-first');
    expect(backupRefusal(backup({}), lib, none)).toBe('restore-first');
    expect(backupRefusal(backup({ restorable: false }), lib, none)).toBe('cannot-restore');
    expect(backupRefusal(backup({ libraryId: 'lib-a' }), lib, none)).toBeNull();
  });

  describe('a restored library', () => {
    const [before, from, after] = ['2026-01-04', '2026-01-05', '2026-01-06'].map(
      (d) => `${d}T09:00:00.000Z`,
    ) as [string, string, string];
    const restored: LibraryIdentity = {
      ...lib,
      formerIds: ['lib-b'],
      restored: true,
      restoredFrom: { 'lib-b': from },
    };
    const theirs = (createdAt: string | null, b: Partial<ExistingBackup> = {}) =>
      backup({ libraryId: 'lib-b', createdAt, ...b });

    it('BAK-6.12, BAK-4.7: goes on with the backup it came from and older ones, not with a newer one or one without a date', () => {
      expect(backupRefusal(theirs(from), restored, known)).toBeNull();
      expect(backupRefusal(theirs(before), restored, known)).toBeNull();
      expect(backupRefusal(theirs(after), restored, known)).toBe('newer-backup');
      expect(backupRefusal(theirs(null), restored, known)).toBe('newer-backup');
      // Its own backups, whatever the Mac's clock said, and the ones of a library it isn't.
      expect(
        backupRefusal(backup({ libraryId: 'lib-a', createdAt: after }), restored, known),
      ).toBeNull();
      expect(backupRefusal(theirs(before, { libraryId: 'lib-c' }), restored, known)).toBe(
        'other-library',
      );
      // Restored from one without a date: nothing is known to be older.
      const undated = { ...restored, restoredFrom: { 'lib-b': null } };
      expect(backupRefusal(theirs(before), undated, known)).toBe('newer-backup');
    });

    it('BAK-6.12: an ID from before it was restored by 1.3 has no known date, so it goes on', () => {
      expect(backupRefusal(theirs(after), { ...restored, restoredFrom: {} }, known)).toBeNull();
    });

    it('BAK-6.12: each library it comes from has its own date', () => {
      const twice = {
        ...restored,
        formerIds: ['lib-b', 'lib-c'],
        restoredFrom: { 'lib-b': before, 'lib-c': after },
      };
      expect(backupRefusal(theirs(from), twice, known)).toBe('newer-backup');
      expect(backupRefusal(theirs(from, { libraryId: 'lib-c' }), twice, known)).toBeNull();
      // Of a backup accepted for its videos it isn't known whose it was: it must be older than all of them.
      expect(backupRefusal(theirs(from, { libraryId: null }), twice, known)).toBe('newer-backup');
      expect(backupRefusal(theirs(before, { libraryId: null }), twice, known)).toBeNull();
    });

    it('BAK-6.8, BAK-6.12: a backup accepted for a shared video must not be newer either', () => {
      const adopts = { ...restored, mayAdopt: true, restoredFrom: { [NO_ID]: from } };
      for (const libraryId of [null, 'lib-c']) {
        expect(backupRefusal(theirs(before, { libraryId }), adopts, known)).toBeNull();
        expect(backupRefusal(theirs(from, { libraryId }), adopts, known)).toBeNull();
        expect(backupRefusal(theirs(after, { libraryId }), adopts, known)).toBe('newer-backup');
      }
    });

    it('BAK-6.12: after a restore, no ID keeps a later date than the backup restored, and that backup keeps its own', () => {
      const ids = ['lib-b', 'lib-c', 'lib-d'];
      const known = { 'lib-c': before, 'lib-d': after, [NO_ID]: after };
      expect(datesAfterRestore(ids, known, { libraryId: 'lib-b', createdAt: from })).toEqual({
        'lib-b': from,
        'lib-c': before,
        'lib-d': from,
        [NO_ID]: from,
      });
      // The backup restored is newer than the one its ID was known by: it's the one that counts now.
      expect(
        datesAfterRestore(ids, { 'lib-b': before }, { libraryId: 'lib-b', createdAt: from }),
      ).toEqual({ 'lib-b': from, 'lib-c': from, 'lib-d': from });
      // Without an ID, and without a date: then nothing is known to be older.
      expect(datesAfterRestore(['lib-c'], {}, { libraryId: null, createdAt: from })).toEqual({
        'lib-c': from,
        [NO_ID]: from,
      });
      expect(datesAfterRestore(ids, known, { libraryId: 'lib-b', createdAt: null })).toEqual({
        'lib-b': null,
        'lib-c': null,
        'lib-d': null,
        [NO_ID]: null,
      });
      expect(
        datesAfterRestore(
          ['lib-b', 'lib-c'],
          { 'lib-c': null },
          {
            libraryId: 'lib-b',
            createdAt: from,
          },
        ),
      ).toEqual({ 'lib-b': from, 'lib-c': null });
    });

    it('BAK-4.5, BAK-6.12: once it is empty, it is offered the newer backup', () => {
      expect(backupRefusal(theirs(after), restored, none)).toBe('restore-first');
      expect(backupRefusal(theirs(after, { restorable: false }), restored, none)).toBe(
        'cannot-restore',
      );
    });
  });

  it('BAK-4.6, BAK-4.9: a damaged manifest or a newer format cannot be restored; one without an ID can', () => {
    const good = { format: 'dance-library/backup', formatVersion: 1, videoCount: 3 };
    expect(readManifest(JSON.stringify(good))).toEqual({
      restorable: true,
      libraryId: null,
      videoCount: 3,
      createdAt: null,
      restored: false,
      formatVersion: 1,
    });
    const at = '2026-01-05T09:00:00.000Z';
    expect(
      readManifest(JSON.stringify({ ...good, libraryId: 'lib-a', createdAt: at })),
    ).toMatchObject({ restorable: true, libraryId: 'lib-a', createdAt: at });
    expect(readManifest(JSON.stringify({ ...good, restored: true })).restored).toBe(true);
    expect(readManifest(JSON.stringify({ ...good, formatVersion: 2 })).restorable).toBe(false);
    for (const text of ['', '{"format":', 'null', '[]', '{}', '"x"'])
      expect(readManifest(text)).toMatchObject({ restorable: false, libraryId: null });
    expect(readManifest(JSON.stringify({ ...good, createdAt: 'soon' })).createdAt).toBeNull();
  });
});
