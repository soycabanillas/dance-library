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
 * Whether a copy still has the time of its file (BAK-2.4). Only a copy on a FAT32 drive gets FAT32's allowances: on other
 * drives the copy's time is exact, and a file changed a little later must be copied.
 */
function sameTime(src: number, copy: number, fat32: boolean): boolean {
  const apart = Math.abs(src - copy);
  if (!fat32) return apart <= 1000;
  return apart <= FAT32_STEP || Math.abs(apart - CLOCK_CHANGE) <= FAT32_STEP;
}

/** Copy a file only when it's missing, or its size or time isn't the same (BAK-2). `fat32`: the drive's format. */
export function needsCopy(
  src: { size: number; mtimeMs: number },
  dest: { size: number; mtimeMs: number } | null,
  fat32 = false,
): boolean {
  if (!dest) return true;
  return src.size !== dest.size || !sameTime(src.mtimeMs, dest.mtimeMs, fat32);
}

/** Files of a video folder that belong in the backup (no temp files, no thumbnail candidates). */
export function isBackedUpFile(name: string): boolean {
  return (
    !name.includes('.part') && !name.endsWith('.tmp') && !name.startsWith('.') && name !== 'frames'
  );
}

/**
 * The files of a video that stay in the backup: the library's own (`files`), and the ones it's only missing, such as one
 * that a restore couldn't read (BAK-6.14). `givenUp`: the video was kept as a link, and its file and preview have left the
 * trash (BAK-6.3). `missing`: what else a restore couldn't read.
 */
export function filesToKeep(
  files: readonly string[],
  givenUp: boolean,
  missing: readonly string[] = [],
): Set<string> {
  const keep = new Set([...files, ...missing, 'thumb.jpg']);
  if (!givenUp) keep.add('video.mp4').add('preview.mp4');
  return keep;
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

/** In `restoredFrom`: a backup without a library ID, made before 1.3.0. */
export const NO_ID = '';

export interface LibraryIdentity {
  id: string;
  /** The IDs whose backups are its own too: the ones it was restored from, or had before its database went back. */
  formerIds: string[];
  /**
   * It may have had an ID it doesn't know, so one shared video is enough (BAK-6.8): it got its ID when it already had
   * videos, or it was rebuilt from the video.json files or from a backup without an ID, which don't say the earlier ones.
   */
  mayAdopt: boolean;
  /** It was restored from a backup, which its own backups say (BAK-4.7). */
  restored: boolean;
  /**
   * The date of the backup it was restored from, for each library it comes from (null: that backup had none). A newer
   * backup of that library has what this one doesn't (BAK-6.12). 1.3.0 and 1.3.1 didn't keep it.
   */
  restoredFrom: Record<string, string | null>;
}

/**
 * The date that a backup this library may go on with must not be newer than; undefined when there's no such limit, null
 * when it isn't known (BAK-6.12).
 */
export function restoredFromDate(
  libraryId: string | null,
  library: LibraryIdentity,
): string | null | undefined {
  const from = library.restoredFrom;
  if (libraryId !== null && [library.id, ...library.formerIds].includes(libraryId))
    return from[libraryId];
  // Accepted for its videos, so it isn't known whose it was: one without an ID, or else the oldest of them all.
  if (NO_ID in from) return from[NO_ID];
  const dates = Object.values(from);
  if (dates.includes(null)) return null;
  return (dates as string[]).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}

/**
 * `restoredFrom` after a restore (BAK-6.12). What the library has now is what the restored backup had, so no ID it goes by
 * (`ids`) or knows a date for (`known`) keeps a later date than that backup's. The backup's own ID gets exactly its date:
 * the library must go on with it (BAK-4.7).
 */
export function datesAfterRestore(
  ids: readonly string[],
  known: LibraryIdentity['restoredFrom'],
  backup: { libraryId: string | null; createdAt: string | null },
): LibraryIdentity['restoredFrom'] {
  const at = backup.createdAt;
  const out: LibraryIdentity['restoredFrom'] = {};
  for (const id of [...ids, ...Object.keys(known)]) {
    const date = known[id] === undefined ? at : known[id];
    // A date that isn't known stays so: nothing is known to be older.
    out[id] = date === null || at === null ? null : Date.parse(date) < Date.parse(at) ? date : at;
  }
  out[backup.libraryId ?? NO_ID] = at;
  return out;
}

/** An earlier version's backup of a library that was still empty: no ID, and nothing to lose (BAK-6.8). */
export function isFreeBackup(existing: ExistingBackup): boolean {
  const holdsNothing = existing.videoIds.length === 0 && existing.videoCount === 0;
  return existing.libraryId === null && existing.restorable && holdsNothing;
}

/** Whether that backup has, or may have, what the one this library was restored from didn't (BAK-6.12). */
function isNewer(existing: ExistingBackup, library: LibraryIdentity): boolean {
  const from = restoredFromDate(existing.libraryId, library);
  if (from === undefined) return false;
  return (
    from === null ||
    existing.createdAt === null ||
    Date.parse(existing.createdAt) > Date.parse(from)
  );
}

/** Whether a backup that's already there is this library's to go on with (BAK-6.7, BAK-6.8). */
function isOwn(
  existing: ExistingBackup,
  library: LibraryIdentity,
  videos: ReadonlySet<string>,
  purged: ReadonlySet<string>,
): boolean {
  const { libraryId } = existing;
  if (libraryId !== null && [library.id, ...library.formerIds].includes(libraryId)) return true;
  const sharedDecides = libraryId === null || (library.mayAdopt && !existing.restored);
  return sharedDecides && existing.videoIds.some((id) => videos.has(id) || purged.has(id));
}

/**
 * Why this library may not back up over the backup that's already there; null when it may (BAK-6.7, BAK-6.8, BAK-6.12).
 * `videos` are the library's videos, the ones in its trash included; `purged`, the ones it deleted for good.
 */
export function backupRefusal(
  existing: ExistingBackup | null,
  library: LibraryIdentity,
  videos: ReadonlySet<string>,
  purged: ReadonlySet<string> = new Set(),
): BackupRefusal['reason'] | null {
  if (!existing) return null;
  if (isFreeBackup(existing)) return null;
  const own = isOwn(existing, library, videos, purged);
  if (own && !isNewer(existing, library)) return null;
  if (videos.size > 0) return own ? 'newer-backup' : 'other-library';
  return existing.restorable ? 'restore-first' : 'cannot-restore';
}
