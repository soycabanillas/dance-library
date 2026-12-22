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

/** Copy a file only when missing or when size or modification time differ (BAK-2). */
export function needsCopy(
  src: { size: number; mtimeMs: number },
  dest: { size: number; mtimeMs: number } | null,
): boolean {
  if (!dest) return true;
  return src.size !== dest.size || Math.abs(src.mtimeMs - dest.mtimeMs) > 1000;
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
    formatVersion: version,
  };
}

/** The backup found in a chosen folder. */
export interface ExistingBackup {
  libraryId: string | null;
  restorable: boolean;
  videoCount: number;
  createdAt: string | null;
  /** The video folders it holds. */
  videoIds: string[];
}

export interface LibraryIdentity {
  id: string;
  /** The libraries this one was restored from, or was before its database went back (BAK-4.7, BAK-6.8). */
  formerIds: string[];
  /** The ID was given to a library that already had videos and isn't in a backup yet (BAK-6.8). */
  mayAdopt: boolean;
}

/**
 * Why this library may not back up over the backup that's already there; null when it may (BAK-6.7, BAK-6.8).
 * `known` are the library's videos, the ones in its trash included.
 */
export function backupRefusal(
  existing: ExistingBackup | null,
  library: LibraryIdentity,
  known: ReadonlySet<string>,
): BackupRefusal['reason'] | null {
  if (!existing) return null;
  const { libraryId } = existing;
  if (libraryId !== null && [library.id, ...library.formerIds].includes(libraryId)) return null;
  const sharedDecides = libraryId === null || library.mayAdopt;
  if (sharedDecides && existing.videoIds.some((id) => known.has(id))) return null;
  if (known.size > 0) return 'other-library';
  return existing.restorable ? 'restore-first' : 'cannot-restore';
}
