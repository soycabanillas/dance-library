import { describe, expect, it } from 'vitest';
import {
  backupWarning,
  isBackedUpFile,
  needsCopy,
  shouldAutoBackup,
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

  it('BAK-5.2: warning after 7 days without a backup, or never backed up with videos', () => {
    expect(backupWarning(null, 0, now)).toBe(false);
    expect(backupWarning(null, 3, now)).toBe(true);
    expect(backupWarning(hoursAgo(24 * 6), 3, now)).toBe(false);
    expect(backupWarning(hoursAgo(24 * 7 + 1), 3, now)).toBe(true);
  });
});
