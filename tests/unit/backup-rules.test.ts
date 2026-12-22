import { describe, expect, it } from 'vitest';
import {
  backupRefusal,
  backupWarning,
  isBackedUpFile,
  needsCopy,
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
    expect(needsCopy(at(1_750_000_001_995), at(1_750_000_000_000))).toBe(false); // rounded down
    expect(needsCopy(at(1_750_000_000_005), at(1_750_000_002_000))).toBe(false); // or up
    expect(needsCopy(at(1_750_000_002_100), at(1_750_000_000_000))).toBe(true);
    expect(needsCopy({ size: 11, mtimeMs: 1_750_000_001_995 }, at(1_750_000_000_000))).toBe(true);
  });

  it('BAK-2.4: a clock change, which moves the times on a FAT32 drive by an hour, copies nothing', () => {
    const at = (mtimeMs: number) => ({ size: 10, mtimeMs });
    const hour = 3_600_000;
    expect(needsCopy(at(1_750_000_001_995), at(1_750_000_000_000 - hour))).toBe(false);
    expect(needsCopy(at(1_750_000_001_995), at(1_750_000_000_000 + hour))).toBe(false);
    expect(needsCopy(at(1_750_000_000_000), at(1_750_000_000_000 + hour / 2))).toBe(true);
    expect(needsCopy(at(1_750_000_000_000), at(1_750_000_000_000 + 2 * hour))).toBe(true);
    expect(needsCopy({ size: 11, mtimeMs: 0 }, at(hour))).toBe(true);
  });

  it('BAK-2.1, BAK-2.4: on a drive that keeps exact times, a file changed 2 seconds or an hour later is copied', () => {
    const at = (mtimeMs: number) => ({ size: 10, mtimeMs });
    const copied = 1_750_000_000_123; // not on a step of 2 seconds, so not FAT32
    expect(needsCopy(at(copied + 900), at(copied))).toBe(false);
    expect(needsCopy(at(copied + 1500), at(copied))).toBe(true);
    expect(needsCopy(at(copied + 3_600_000), at(copied))).toBe(true);
    expect(needsCopy(at(copied + 3_601_000), at(copied))).toBe(true);
    expect(needsCopy(at(1_750_000_002_500), at(1_750_000_001_000))).toBe(true); // an odd second
  });

  it('BAK-5.2: warning after 7 days without a backup, or never backed up with videos', () => {
    expect(backupWarning(null, 0, now)).toBe(false);
    expect(backupWarning(null, 3, now)).toBe(true);
    expect(backupWarning(hoursAgo(24 * 6), 3, now)).toBe(false);
    expect(backupWarning(hoursAgo(24 * 7 + 1), 3, now)).toBe(true);
  });
});

describe('whose backup it is', () => {
  const lib: LibraryIdentity = { id: 'lib-a', formerIds: [], mayAdopt: false, restored: false };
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
