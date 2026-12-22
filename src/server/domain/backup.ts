// Backup rules (BAK-1, BAK-2, BAK-4 to BAK-6). Pure.
import type { BackupRefusal } from '../../shared/types.ts';

export const BACKUP_DIR_NAME = 'Dance Library Backup';
export const BACKUP_FORMAT = 'dance-library/backup';
export const BACKUP_FORMAT_VERSION = 1;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface AutoBackupInput {
  connected: boolean;
  wasConnected: boolean;
  running: boolean;
  lastAttempt: { at: string; ok: boolean } | null;
  now: Date;
}

/**
 * Start a backup by itself when the drive appears (BAK-1). While it stays connected, back up again once the
 * last success is over a day old; after a failure, retry after an hour.
 */
export function shouldAutoBackup(i: AutoBackupInput): boolean {
  if (!i.connected || i.running) return false;
  if (!i.wasConnected) return true;
  if (!i.lastAttempt) return true;
  const age = i.now.getTime() - new Date(i.lastAttempt.at).getTime();
  return i.lastAttempt.ok ? age > DAY : age > HOUR;
}

/** Warn when there has been no successful backup for 7 days (or never, once there are videos) (BAK-5). */
export function backupWarning(
  lastSuccessAt: string | null,
  videoCount: number,
  now: Date,
): boolean {
  if (videoCount === 0) return false;
  if (!lastSuccessAt) return true;
  return now.getTime() - new Date(lastSuccessAt).getTime() > 7 * DAY;
}

/** FAT32 keeps times in steps of 2 seconds. */
const FAT32_STEP = 2000;
/** It also keeps them in local time, so they all seem to move by an hour when the clocks change. */
const CLOCK_CHANGE = 60 * 60 * 1000;

/**
 * Whether a copy still has the time of its file (BAK-2.4). Only a copy whose time is on FAT32's step gets FAT32's
 * allowances: on other drives the copy's time is exact, and a file changed a little later must be copied.
 */
function sameTime(src: number, copy: number): boolean {
  const apart = Math.abs(src - copy);
  if (apart <= 1000) return true;
  if (copy % FAT32_STEP !== 0) return false;
  return apart <= FAT32_STEP || Math.abs(apart - CLOCK_CHANGE) <= FAT32_STEP;
}

/** Copy a file only when it's missing, or its size or time isn't the same (BAK-2). */
export function needsCopy(
  src: { size: number; mtimeMs: number },
  dest: { size: number; mtimeMs: number } | null,
): boolean {
  if (!dest) return true;
  return src.size !== dest.size || !sameTime(src.mtimeMs, dest.mtimeMs);
}

/** Files of a video folder that belong in the backup (no temp files, no thumbnail candidates). */
export function isBackedUpFile(name: string): boolean {
  return (
    !name.includes('.part') && !name.endsWith('.tmp') && !name.startsWith('.') && name !== 'frames'
  );
}

/** What a backup's manifest says. A damaged one says nothing, and can't be restored (BAK-4.6). */
export interface ManifestInfo {
  libraryId: string | null;
  /** This release can restore it. */
  restorable: boolean;
  videoCount: number | null;
  createdAt: string | null;
  /** The library that made it had been restored from a backup (BAK-4.7). */
  restored: boolean;
  formatVersion: number | null;
}

export function readManifest(text: string): ManifestInfo {
  let m: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null) m = parsed as Record<string, unknown>;
  } catch {
    // damaged: nothing is known
  }
  const version = typeof m.formatVersion === 'number' ? m.formatVersion : null;
  return {
    libraryId: typeof m.libraryId === 'string' && m.libraryId ? m.libraryId : null,
    restorable:
      m.format === BACKUP_FORMAT &&
      version !== null &&
      version >= 1 &&
      version <= BACKUP_FORMAT_VERSION,
    videoCount: typeof m.videoCount === 'number' ? m.videoCount : null,
    createdAt:
      typeof m.createdAt === 'string' && !Number.isNaN(Date.parse(m.createdAt))
        ? m.createdAt
        : null,
    restored: m.restored === true,
    formatVersion: version,
  };
}

/** The backup found in a chosen folder. */
export interface ExistingBackup {
  libraryId: string | null;
  restorable: boolean;
  videoCount: number;
  createdAt: string | null;
  restored: boolean;
  /** The video folders it holds. */
  videoIds: string[];
}

export interface LibraryIdentity {
  id: string;
  /** The IDs whose backups are its own too: the ones it was restored from, or had before its database went back. */
  formerIds: string[];
  /** It got its ID when it already had videos, so it may have had another one before (BAK-6.8). */
  mayAdopt: boolean;
  /** It was restored from a backup, which its own backups say (BAK-4.7). */
  restored: boolean;
}

/**
 * Why this library may not back up over the backup that's already there; null when it may (BAK-6.7, BAK-6.8).
 * `videos` are the library's videos, the ones in its trash included; `purged`, the ones it deleted for good.
 */
export function backupRefusal(
  existing: ExistingBackup | null,
  library: LibraryIdentity,
  videos: ReadonlySet<string>,
  purged: ReadonlySet<string> = new Set(),
): BackupRefusal['reason'] | null {
  if (!existing) return null;
  const { libraryId } = existing;
  if (libraryId !== null && [library.id, ...library.formerIds].includes(libraryId)) return null;
  // The previous release's backup of a library that was still empty: no ID, and nothing to lose.
  const holdsNothing = existing.videoIds.length === 0 && existing.videoCount === 0;
  if (libraryId === null && existing.restorable && holdsNothing) return null;
  const sharedDecides = libraryId === null || (library.mayAdopt && !existing.restored);
  if (sharedDecides && existing.videoIds.some((id) => videos.has(id) || purged.has(id)))
    return null;
  if (videos.size > 0) return 'other-library';
  return existing.restorable ? 'restore-first' : 'cannot-restore';
}
