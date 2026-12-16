// Backup rules (BAK-1, BAK-2, BAK-5). Pure.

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
