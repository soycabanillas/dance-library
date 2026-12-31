// Backup to an external drive (BAK-1…BAK-3, BAK-5, BAK-6) and restore (BAK-4). Whose backup it is: ADR 0016.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../context.ts';
import { assertSafeLibraryRoot } from '../config.ts';
import { openDatabase } from '../context.ts';
import {
  BACKUP_DIR_NAME,
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  backupRefusal,
  backupWarning,
  datesAfterRestore,
  filesToKeep,
  isBackedUpFile,
  isFreeBackup,
  needsCopy,
  readManifest,
  restoredFromDate,
  shouldAutoBackup,
  type ExistingBackup,
  type LibraryIdentity,
  type ManifestInfo,
} from '../domain/backup.ts';
import { badRequest, conflict, errorMessage } from '../errors.ts';
import { VIDEO_ID } from '../paths.ts';
import {
  FILE_NOT_RESTORED,
  type BackupRefusal,
  type BackupStatus,
  type NotCopiedFile,
  type RestoreResult,
  type Volume,
} from '../../shared/types.ts';
import { compare, copyFromDrive, sameContent } from './drive-copy.ts';
import type { PreviewPayload } from './processing.ts';
import type { SidecarV1 } from './sidecars.ts';
import pkg from '../../../package.json' with { type: 'json' };

interface RunRow {
  id: number;
  trigger: string;
  target: string;
  status: 'running' | 'ok' | 'error';
  copied: number;
  skipped: number;
  removed: number;
  bytes: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface BackupResult {
  copied: number;
  skipped: number;
  removed: number;
  bytes: number;
}

const README = `Dance Library backup
====================

This folder is a backup of a Dance Library. You can read it without the app:

- videos/<id>/video.mp4   the video (absent for videos kept as links only)
- videos/<id>/video.json  everything about it: title, categories, tags, notes, song, markers, loops,
                          practice list position and source link
- videos/<id>/thumb.jpg   thumbnail; preview.mp4 is the short hover preview
- library.sqlite          a copy of the app's database
- backup-manifest.json    backup format version and date

To restore on a new Mac: install the app, then use Settings › Restore from a backup, or run
  node scripts/restore.ts --from "<this folder>" --to "<new library folder>"
`;

/** Shown by the API; Settings has its own words for each (BAK-4.5, BAK-4.6, BAK-6.9, BAK-6.13). */
const REFUSED: Record<BackupRefusal['reason'], string> = {
  'restore-first': 'This drive already has a backup and this library is empty: restore it first',
  'cannot-restore':
    'This drive already has a backup, which this app can’t restore: choose another drive or folder',
  'other-library': 'This drive has another library’s backup: choose another drive or folder',
  'newer-backup':
    'This drive has a newer backup of this library than the one it was restored from: choose another drive or folder',
};

/**
 * Puts a file in place in one step (BAK-3.3): `write` makes it under another name, it reaches the drive, and only then
 * takes the name. A drive unplugged at any moment has the previous file or the new one.
 */
function replaceFile(dest: string, write: (tmp: string) => void): void {
  const tmp = `${dest}.partial`;
  rmSync(tmp, { force: true });
  write(tmp);
  const fd = openSync(tmp, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, dest);
}

export function createBackupService(ctx: AppContext) {
  let running = false;
  let restoring = false;
  let watcher: NodeJS.Timeout | null = null;
  let wasConnected = false;
  /** The refusal already in the log, so that it's written once and not at every check. */
  let loggedRefusal: string | null = null;
  const settings = () => ctx.services.settings;
  const now = () => ctx.adapters.clock.now();

  function target(): string | null {
    return settings().get('backupPath');
  }

  function identity(): LibraryIdentity {
    return {
      id: settings().get('library.id') ?? '',
      formerIds: settings().get('library.formerIds'),
      mayAdopt: settings().get('library.mayAdopt'),
      restored: settings().get('library.restored'),
      restoredFrom: settings().get('library.restoredFrom'),
    };
  }

  function saveIdentity(i: LibraryIdentity): void {
    ctx.db.tx(() => {
      settings().set('library.id', i.id);
      settings().set('library.formerIds', [...new Set(i.formerIds)]);
      settings().set('library.mayAdopt', i.mayAdopt);
      settings().set('library.restored', i.restored);
      settings().set('library.restoredFrom', i.restoredFrom);
    });
  }

  /**
   * The ID a backup had when this library went on with it becomes one of its own. It keeps the date it was accepted with,
   * so that a newer backup with the same ID on another drive isn't (BAK-6.12).
   */
  function learnId(id: string): void {
    const library = identity();
    if (id === library.id || library.formerIds.includes(id)) return;
    const from = restoredFromDate(id, library);
    saveIdentity({
      ...library,
      formerIds: [...library.formerIds, id],
      restoredFrom:
        from === undefined ? library.restoredFrom : { ...library.restoredFrom, [id]: from },
    });
  }

  function videoIds(): Set<string> {
    return new Set(ctx.db.all<{ id: string }>('SELECT id FROM videos').map((r) => r.id));
  }

  function purgedIds(): Set<string> {
    const rows = ctx.db.all<{ video_id: string }>('SELECT video_id FROM purged_videos');
    return new Set(rows.map((r) => r.video_id));
  }

  /** What the manifest of a backup says; null when there's none. Throws when the drive can't be read. */
  function manifestOf(root: string): ManifestInfo | null {
    const file = join(root, 'backup-manifest.json');
    return existsSync(file) ? readManifest(readFileSync(file, 'utf8')) : null;
  }

  /** The backup in a `Dance Library Backup` folder, also one that's damaged or was cut short; null when none. */
  function existingBackup(root: string): ExistingBackup | null {
    const manifest = manifestOf(root);
    const videosDir = join(root, 'videos');
    const ids = existsSync(videosDir) ? readdirSync(videosDir).filter((d) => VIDEO_ID.test(d)) : [];
    if (!manifest && ids.length === 0 && !existsSync(join(root, 'library.sqlite'))) return null;
    return {
      libraryId: manifest?.libraryId ?? null,
      restorable: manifest?.restorable ?? false,
      videoCount: manifest?.videoCount ?? ids.length,
      createdAt: manifest?.createdAt ?? null,
      restored: manifest?.restored ?? false,
      videoIds: ids,
    };
  }

  /** Why no backup may run on this drive or folder; null when it may (BAK-6.7, BAK-6.8, BAK-6.12). */
  function refusal(path: string): BackupRefusal | null {
    const existing = existingBackup(join(path, BACKUP_DIR_NAME));
    const library = identity();
    const reason = backupRefusal(existing, library, videoIds(), purgedIds());
    if (!existing || !reason) return null;
    const { videoCount, createdAt } = existing;
    if (reason !== 'newer-backup') return { reason, videoCount, createdAt };
    const restoredFrom = restoredFromDate(existing.libraryId, library) ?? null;
    return { reason, videoCount, createdAt, restoredFrom };
  }

  /** The same for what only reads: a drive that can't be read isn't refused, its next backup fails and says why. */
  function refusalOrNull(path: string): BackupRefusal | null {
    try {
      return refusal(path);
    } catch {
      return null;
    }
  }

  function lastRun(): RunRow | undefined {
    return ctx.db.get<RunRow>('SELECT * FROM backup_runs ORDER BY id DESC LIMIT 1');
  }

  function lastSuccess(): RunRow | undefined {
    return ctx.db.get<RunRow>(
      "SELECT * FROM backup_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1",
    );
  }

  /** `again`: the drive can't read the copy it has, which may look the same (BAK-4.13). */
  function copyIfChanged(
    src: string,
    dest: string,
    fat32: boolean,
    result: BackupResult,
    again = false,
  ): void {
    const s = statSync(src);
    const d = existsSync(dest) ? statSync(dest) : null;
    if (!again && !needsCopy(s, d, fat32)) {
      result.skipped++;
      return;
    }
    replaceFile(dest, (tmp) => {
      copyFileSync(src, tmp);
      utimesSync(tmp, s.atime, s.mtime);
    });
    result.copied++;
    result.bytes += s.size;
  }

  /** Whether a file of the backup says this. One that can't be read doesn't: it's written again (BAK-4.19). */
  function says(file: string, content: string): boolean {
    try {
      return readFileSync(file, 'utf8') === content;
    } catch {
      return false;
    }
  }

  function writeIfChanged(dest: string, content: string, result: BackupResult): void {
    if (says(dest, content)) {
      result.skipped++;
      return;
    }
    replaceFile(dest, (tmp) => writeFileSync(tmp, content));
    result.copied++;
  }

  /**
   * A backup as `library.badCopies` names it: by what its manifest says, which no other drive's backup says (its date)
   * and which stays the same until its next backup, wherever the drive is mounted and whatever its name.
   */
  function backupKey(manifestText: string): string {
    return createHash('sha256').update(manifestText).digest('hex');
  }

  /** The key of the backup that is in a folder now; null when it has none or its manifest can't be read. */
  function backupKeyOf(root: string): string | null {
    try {
      return backupKey(readFileSync(join(root, 'backup-manifest.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  /** Files the app doesn't make, such as one I put in a video's folder: their name is all that says they're missing. */
  function rememberMissing(notCopied: Omit<NotCopiedFile, 'title'>[]): void {
    const all = { ...settings().get('library.missingFiles') };
    for (const { id, file } of notCopied)
      if (!['video.mp4', 'preview.mp4', 'thumb.jpg'].includes(file))
        all[id] = [...new Set([...(all[id] ?? []), file])];
    settings().set('library.missingFiles', all);
  }

  /**
   * The names a video.json gives of such files (BAK-6.14): a library rebuilt from a drive that never had them would
   * otherwise take them for deleted, and its next backup would remove them from the drive that has them.
   */
  function missingIn(sc: SidecarV1): Omit<NotCopiedFile, 'title'>[] {
    const names: unknown = sc.missingFiles;
    if (!Array.isArray(names)) return [];
    return names
      .filter(
        (f): f is string =>
          typeof f === 'string' && f !== 'video.json' && !/[/\\]/.test(f) && isBackedUpFile(f),
      )
      .filter((f) => !existsSync(join(ctx.paths.videoDir(sc.id), f)))
      .map((file) => ({ id: sc.id, file }));
  }

  /** The files of `rememberMissing` that the library still hasn't got. */
  function stillMissing(): Record<string, string[]> {
    const before = settings().get('library.missingFiles');
    const now: Record<string, string[]> = {};
    for (const [id, files] of Object.entries(before)) {
      const left = files.filter((f) => !existsSync(join(ctx.paths.videoDir(id), f)));
      if (left.length > 0) now[id] = left;
    }
    if (JSON.stringify(now) !== JSON.stringify(before)) {
      settings().set('library.missingFiles', now);
      // Their video.json names them, for a rebuild.
      for (const id of Object.keys(before))
        if (before[id]!.length !== (now[id]?.length ?? 0) && videoIds().has(id))
          ctx.services.sidecars.write(id);
    }
    return now;
  }

  function syncVideos(
    root: string,
    fat32: boolean,
    result: BackupResult,
    key: string | null,
  ): void {
    const videosDir = join(root, 'videos');
    mkdirSync(videosDir, { recursive: true });
    const ids = ctx.db.all<{ id: string }>('SELECT id FROM videos').map((r) => r.id);
    const known = new Set(ids);
    const givenUp = new Set(
      ctx.db.all<{ video_id: string }>('SELECT video_id FROM purged_files').map((r) => r.video_id),
    );
    const missing = stillMissing();
    const inTrash = new Set(
      ctx.db
        .all<{ video_id: string }>("SELECT video_id FROM trash_items WHERE kind = 'file'")
        .map((r) => r.video_id),
    );
    // A file in the own folder of a video kept as a link only, with its file in the trash, is one that a restore couldn't
    // move there, or a copy that one before 1.15.0 left. The drive may have the only copy of another file of the video,
    // so that one isn't written over (BAK-6.3, BAK-6.14).
    const trashedOnly = new Set(
      ctx.db
        .all<{ id: string }>(
          `SELECT id FROM videos WHERE kind = 'linked' AND has_file = 0
             AND id IN (SELECT video_id FROM trash_items WHERE kind = 'file')`,
        )
        .map((r) => r.id),
    );
    // Copies that this drive can't read, of files whose time says nothing (BAK-4.13). Written again once the file is
    // in its video's folder; forgotten when the library has given the file up (BAK-6.3), or its video.
    const bad = new Set(key === null ? [] : (settings().get('library.badCopies')[key] ?? []));
    const badBefore = bad.size;
    for (const name of bad) {
      const [id, file] = name.split('/') as [string, string];
      const gone = givenUp.has(id) && (file === 'video.mp4' || file === 'preview.mp4');
      if (!known.has(id) || gone) bad.delete(name);
    }
    const saysAll = (id: string) => {
      const has = ctx.services.sidecars.read(ctx.paths.videoDir(id), id);
      const wants = ctx.services.sidecars.build(id);
      const part = (sc: SidecarV1 | null) => JSON.stringify([sc?.missingFiles, sc?.trashedFile]);
      return part(has) === part(wants);
    };
    for (const id of ids) {
      const src = ctx.paths.videoDir(id);
      // Also one written before 1.6.3, which doesn't say what a rebuild needs: the files this video is missing, and
      // that its file is in the trash.
      if (!existsSync(ctx.paths.sidecar(id)) || ((missing[id] || inTrash.has(id)) && !saysAll(id)))
        ctx.services.sidecars.write(id);
      const dest = join(videosDir, id);
      mkdirSync(dest, { recursive: true });
      const files = existsSync(src) ? readdirSync(src).filter(isBackedUpFile) : [];
      // Asked once, before anything is copied: the video and its preview go together.
      const leaveDrives = trashedOnly.has(id) && existsSync(join(dest, 'video.mp4'));
      for (const f of files) {
        const s = join(src, f);
        if (!statSync(s).isFile()) continue;
        // Except over this same file's bad copy, which a restore from this drive found (BAK-4.13).
        if (leaveDrives && (f === 'video.mp4' || f === 'preview.mp4') && !bad.has(`${id}/${f}`))
          continue;
        if (f.endsWith('.json')) writeIfChanged(join(dest, f), readFileSync(s, 'utf8'), result);
        else {
          copyIfChanged(s, join(dest, f), fat32, result, bad.has(`${id}/${f}`));
          bad.delete(`${id}/${f}`);
        }
      }
      // Files the library gave up leave the backup, not the ones it's only missing (BAK-6.3, BAK-6.14).
      const keep = filesToKeep(files, givenUp.has(id), missing[id]);
      for (const f of readdirSync(dest)) {
        if (keep.has(f)) continue;
        rmSync(join(dest, f), { recursive: true, force: true });
        // Only what the backup had counts, not the hidden `._` file macOS makes next to each copy on FAT32 and exFAT.
        if (isBackedUpFile(f)) result.removed++;
      }
    }
    // Videos purged from the app trash leave the backup (BAK-6). Trashed videos are still in the DB, so they stay, and
    // so does a folder this library knows nothing about (BAK-6.4).
    const purged = purgedIds();
    for (const d of readdirSync(videosDir)) {
      if (!known.has(d) && purged.has(d)) {
        rmSync(join(videosDir, d), { recursive: true, force: true });
        result.removed++;
      }
    }
    if (key !== null && bad.size !== badBefore) {
      const { [key]: _, ...others } = settings().get('library.badCopies');
      settings().set('library.badCopies', bad.size > 0 ? { ...others, [key]: [...bad] } : others);
    }
  }

  /** Since when the file of a video kept as a link only was in the trash, by its video.json; null when it wasn't. */
  function trashedSince(sc: SidecarV1): string | null {
    const since: unknown = sc.trashedFile?.trashedAt;
    return sc.kind === 'linked' &&
      sc.file === null &&
      sc.fileMissing !== true &&
      typeof since === 'string'
      ? since
      : null;
  }

  /**
   * Fills the database from the video.json files of these videos, already in the library's folder (BAK-4.2). `lost`: the
   * ones whose video.mp4 couldn't be copied. `newer`: the ones whose folder has a file downloaded after the backup, not the
   * backup's (BAK-4.21). `sizeInBackup`: of a video.mp4 that didn't reach the library's folder.
   */
  function rebuildFromSidecars(
    ids: string[],
    lost: ReadonlySet<string>,
    newer: ReadonlySet<string>,
    sizeInBackup: (id: string) => number,
  ): void {
    const db = ctx.db;
    const groupId = (name: string): number => {
      const g = db.get<{ id: number }>('SELECT id FROM category_groups WHERE name = ?', name);
      if (g) return g.id;
      const pos =
        (db.get<{ p: number | null }>('SELECT MAX(position) AS p FROM category_groups')?.p ?? 0) +
        1;
      return db.run('INSERT INTO category_groups (name, position) VALUES (?, ?)', name, pos)
        .lastInsertRowid;
    };
    const valueId = (gid: number, path: string[]): number => {
      let parent: number | null = null;
      let id = 0;
      for (const name of path) {
        const found: { id: number } | undefined = db.get<{ id: number }>(
          'SELECT id FROM category_values WHERE group_id = ? AND parent_id IS ? AND name = ?',
          gid,
          parent,
          name,
        );
        id =
          found?.id ??
          db.run(
            'INSERT INTO category_values (group_id, parent_id, name, position) VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM category_values WHERE group_id = ? AND parent_id IS ?))',
            gid,
            parent,
            name,
            gid,
            parent,
          ).lastInsertRowid;
        parent = id;
      }
      return id;
    };
    const practice: { id: string; pos: number }[] = [];
    const alsoMissing: Omit<NotCopiedFile, 'title'>[] = [];
    for (const id of ids) {
      const dir = ctx.paths.videoDir(id);
      const sc: SidecarV1 | null = ctx.services.sidecars.read(dir, id);
      if (!sc) throw new Error(`The copy of videos/${id}/video.json can't be read`);
      const inFolder = !newer.has(id) && existsSync(join(dir, 'video.mp4'));
      // Kept as a link only, and its video.json says that the file was in the trash when the backup was made (BAK-6.3).
      // A file next to a link's video.json isn't enough: the video may only have been missing it (BAK-4.18). The entry
      // is made without the file too, when the drive can't read it or never had it: emptying it is what gives the file
      // up, on this drive and on the others, and without it the file would stay in the backups for good.
      const since = trashedSince(sc);
      const trashed = since !== null;
      const hasFile = inFolder && !trashed;
      alsoMissing.push(...missingIn(sc));
      const missing =
        !hasFile && (sc.fileMissing === true || (lost.has(id) && sc.kind === 'local'));
      db.tx(() => {
        // This database may have given it up before the restore. With its entry back in the trash, it isn't yet.
        if (inFolder || trashed) db.run('DELETE FROM purged_files WHERE video_id = ?', id);
        db.run(
          `INSERT INTO videos (id, kind, status, title, notes, song_title, song_artist, source_url, source_site, source_key,
            source_title, source_channel, source_upload_date, source_description, recorded_at, duration_ms, width, height, fps,
            file_size, has_file, thumb_version, thumb_time_ms, preview_version, preview_start_ms, preview_duration_ms,
            parent_id, created_at, updated_at, deleted_at, file_missing)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          sc.id,
          hasFile || (missing && sc.kind === 'local') ? 'local' : 'linked',
          hasFile ? 'ready' : sc.source.url ? 'linked' : 'error',
          sc.title,
          sc.notes,
          sc.song.title,
          sc.song.artist,
          sc.source.url,
          sc.source.site,
          sc.source.key,
          sc.source.title,
          sc.source.channel,
          sc.source.uploadDate,
          sc.source.description,
          sc.recordedAt,
          sc.durationMs,
          sc.width,
          sc.height,
          sc.fps,
          hasFile ? statSync(join(dir, 'video.mp4')).size : null,
          hasFile ? 1 : 0,
          existsSync(join(dir, 'thumb.jpg')) ? 1 : 0,
          sc.thumbnailTimeMs,
          existsSync(join(dir, 'preview.mp4')) && !trashed ? 1 : 0,
          sc.preview.startMs,
          sc.preview.durationMs,
          sc.parentId,
          sc.createdAt,
          sc.updatedAt,
          sc.deletedAt,
          missing ? 1 : 0,
        );
        for (const c of sc.categories) {
          db.run(
            'INSERT OR IGNORE INTO video_categories (video_id, value_id) VALUES (?, ?)',
            sc.id,
            valueId(groupId(c.group), c.path),
          );
        }
        for (const tagId of ctx.services.categories.ensureTags(sc.tags)) {
          db.run('INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)', sc.id, tagId);
        }
        for (const m of sc.markers) {
          db.run(
            'INSERT INTO markers (video_id, time_ms, label, kind, created_at) VALUES (?, ?, ?, ?, ?)',
            sc.id,
            m.timeMs,
            m.label,
            m.kind,
            sc.updatedAt,
          );
        }
        for (const l of sc.loops) {
          db.run(
            'INSERT INTO loops (video_id, name, start_ms, end_ms, created_at) VALUES (?, ?, ?, ?, ?)',
            sc.id,
            l.name,
            l.startMs,
            l.endMs,
            sc.updatedAt,
          );
        }
        if (sc.deletedAt) {
          db.run(
            "INSERT INTO trash_items (kind, video_id, title, reason, size, trashed_at) VALUES ('video', ?, ?, 'deleted', 0, ?)",
            sc.id,
            sc.title,
            sc.deletedAt,
          );
        }
        // The restore moves the file there once it has succeeded (`backToTrash`), if it has it.
        if (trashed) {
          db.run(
            "INSERT INTO trash_items (id, kind, video_id, title, reason, size, trashed_at) VALUES (?, 'file', ?, ?, 'link-only', ?, ?)",
            ctx.services.trash.freeItemId(),
            sc.id,
            sc.title,
            inFolder ? statSync(join(dir, 'video.mp4')).size : sizeInBackup(id),
            Number.isNaN(Date.parse(since)) ? now().toISOString() : since,
          );
        }
      });
      if (sc.practicePosition !== null && !sc.deletedAt)
        practice.push({ id: sc.id, pos: sc.practicePosition });
      ctx.services.videos.refreshSearch([sc.id]);
    }
    ctx.services.practice.write(practice.sort((a, b) => a.pos - b.pos).map((p) => p.id));
    rememberMissing(alsoMissing);
  }

  /**
   * Where the trash keeps the file of a video kept as a link only, by the restored database; null if it has none there. The
   * newest one, or the one of `item`.
   */
  function trashedFile(
    id: string,
    item?: number,
  ): { id: number; dir: string; size: number; missing: boolean } | null {
    const row = ctx.db.get<{
      id: number;
      size: number;
      file_missing: number;
    }>(
      `SELECT t.id, t.size, v.file_missing FROM trash_items t JOIN videos v ON v.id = t.video_id
       WHERE t.video_id = ? AND t.kind = 'file' AND v.kind = 'linked' AND v.has_file = 0 AND t.id = COALESCE(?, t.id)
       ORDER BY t.trashed_at DESC, t.id DESC LIMIT 1`,
      id,
      item ?? null,
    );
    return row
      ? {
          id: row.id,
          dir: ctx.paths.trashItemDir(row.id),
          size: row.size,
          missing: row.file_missing === 1,
        }
      : null;
  }

  /**
   * The file of a video kept as a link only was in the trash when the backup was made, and goes back there: from the
   * video's own folder it would never leave the library nor its backups (BAK-6.3). Only once the restore has succeeded: the
   * file may be one that was here before, which a restore that fails leaves alone (BAK-4.13).
   */
  function backToTrash(id: string): void {
    if (!trashedFile(id)) return;
    ctx.services.trash.takeFromVideoFolder(id);
    ctx.services.trash.dropCopyInVideoFolder(id);
  }

  /**
   * Makes the restored rows say what the library's folder has, after a drive that couldn't read some files: a video without
   * its file (BAK-4.16), one that has it back since an earlier restore (BAK-4.18), and the pictures to make again
   * (BAK-4.17).
   */
  function settleFiles(
    ids: string[],
    notCopied: Omit<NotCopiedFile, 'title'>[],
    newer: ReadonlySet<string> = new Set(),
  ): void {
    const missing = (file: string) =>
      new Set(notCopied.filter((f) => f.file === file).map((f) => f.id));
    const lost = missing('video.mp4');
    const noThumb = missing('thumb.jpg');
    const noPreview = missing('preview.mp4');
    rememberMissing(notCopied);
    for (const id of lost)
      ctx.db.run(
        "UPDATE videos SET file_missing = 1, has_file = 0 WHERE id = ? AND kind = 'local'",
        id,
      );
    // Whatever was being tried when the backup was made, a missing file is missing, unless its download goes on after the
    // restore. Nobody gave it up (BAK-6.14).
    ctx.db.run(
      `UPDATE videos SET status = 'error', error = ?, file_size = NULL WHERE file_missing = 1 AND kind = 'local'
         AND NOT (status IN ('pending', 'downloading') AND source_url IS NOT NULL)`,
      FILE_NOT_RESTORED,
    );
    ctx.db.run(
      'DELETE FROM purged_files WHERE video_id IN (SELECT id FROM videos WHERE file_missing = 1)',
    );
    for (const id of ids) {
      let makePictures = noThumb.has(id) || noPreview.has(id) || newer.has(id);
      if (!lost.has(id) && existsSync(ctx.paths.videoFile(id))) {
        const back = ctx.db.run(
          `UPDATE videos SET kind = 'local', status = 'ready', error = NULL, has_file = 1, file_size = ?
           WHERE id = ? AND has_file = 0 AND duration_ms IS NOT NULL AND (kind = 'local' OR file_missing = 1)`,
          statSync(ctx.paths.videoFile(id)).size,
          id,
        ).changes;
        if (back) makePictures = true;
      }
      // A picture that's there shows, also one that an earlier restore couldn't read; one that couldn't be read doesn't.
      const thumb = existsSync(ctx.paths.thumb(id));
      const preview = existsSync(ctx.paths.preview(id));
      const v = ctx.services.videos.require(id);
      const version = (old: number, there: boolean, unread: boolean) =>
        there && old === 0 ? ctx.services.videos.nextPictureVersion(0) : unread ? 0 : old;
      ctx.db.run(
        'UPDATE videos SET thumb_version = ?, preview_version = ? WHERE id = ?',
        version(v.thumb_version, thumb, noThumb.has(id)),
        version(v.preview_version, preview, noPreview.has(id)),
        id,
      );
      if (!makePictures || (thumb && preview)) continue;
      const canMake = ctx.db.get(
        "SELECT 1 FROM videos WHERE id = ? AND kind = 'local' AND has_file = 1 AND duration_ms IS NOT NULL",
        id,
      );
      if (canMake)
        ctx.services.queue.enqueue('preview', id, {
          thumb: !thumb,
          preview: !preview,
        } satisfies PreviewPayload);
    }
  }

  /** The IDs of the videos in a backup's database; null if it's missing or unreadable (BAK-4.2). */
  function videosInDatabase(file: string): Set<string> | null {
    if (!existsSync(file)) return null;
    try {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const ok =
          (db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined)
            ?.quick_check === 'ok';
        const hasVideos = !!db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'videos'")
          .get();
        if (!ok || !hasVideos) return null;
        const rows = db.prepare('SELECT id FROM videos').all() as { id: string }[];
        return new Set(rows.map((r) => r.id));
      } finally {
        db.close();
      }
    } catch {
      return null;
    }
  }

  /**
   * The videos that a backup's database has as a link only with their file in the trash, and the size of the newest one.
   * Not one that is missing a newer file (BAK-6.14). Read before the restore changes anything (BAK-4.21).
   */
  function trashedInDatabase(file: string): Map<string, { item: number; size: number }> {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      // Before 1.5.0 a library didn't know that a file is missing.
      const knows = db
        .prepare("SELECT 1 FROM pragma_table_info('videos') WHERE name = 'file_missing'")
        .get();
      const rows = db
        .prepare(
          `SELECT v.id, t.id AS item, t.size FROM trash_items t JOIN videos v ON v.id = t.video_id
           WHERE t.kind = 'file' AND v.kind = 'linked' AND v.has_file = 0 ${knows ? 'AND v.file_missing = 0' : ''}
           ORDER BY t.trashed_at, t.id`,
        )
        .all() as { id: string; item: number; size: number }[];
      return new Map(rows.map(({ id, item, size }) => [id, { item, size }]));
    } finally {
      db.close();
    }
  }

  /** The restore itself. When it fails, the library is as empty as before, without the files it had copied (BAK-4.11). */
  function restoreFrom(root: string, manifest: ManifestInfo, fat32: boolean): RestoreResult {
    // The drive chosen here stays chosen, whatever the restored settings say (BAK-4.8), unless the restore can't read an
    // older file (BAK-4.21).
    const chosen = target();
    const before = identity();
    const videosDir = join(root, 'videos');
    const dbFile = join(root, 'library.sqlite');
    const inDatabase = videosInDatabase(dbFile);
    const folders = existsSync(videosDir)
      ? readdirSync(videosDir)
          .filter((d) => VIDEO_ID.test(d))
          .sort()
      : [];
    // A folder the backup's database doesn't know (BAK-6.4), or whose video.json can't be read when that's all there is
    // (BAK-4.12), would only be lost files in the library.
    const ids = folders.filter((id) =>
      inDatabase
        ? inDatabase.has(id)
        : ctx.services.sidecars.read(join(videosDir, id), id) !== null,
    );
    if (!inDatabase && ids.length === 0)
      throw badRequest('None of the videos in this backup can be read');
    const leftOut = inDatabase ? [] : folders.filter((id) => !ids.includes(id));

    /** What the restore adds to the library's folder. What was there before isn't the restore's to remove. */
    const added: string[] = [];
    const adds = (path: string) => {
      if (!existsSync(path)) added.push(path);
    };

    /** The files that were there before, kept until the restore has worked (BAK-4.11). */
    const beforeFiles: { path: string; kept: string | null; ino: number; was: Stats }[] = [];
    // A folder of its own: one left by a restore that was killed may have the only copy of a file.
    const keptDir = join(ctx.paths.work, `before-restore-${randomUUID()}`);
    const keep = (path: string) => {
      // Not what the restore put there itself.
      if (added.some((a) => path === a || path.startsWith(`${a}/`))) return;
      if (beforeFiles.some((f) => f.path === path)) return;
      const was = statSync(path, { throwIfNoEntry: false });
      if (!was?.isFile()) return;
      mkdirSync(keptDir, { recursive: true });
      const kept = join(keptDir, randomUUID());
      // Under a second name, so that the file never leaves its place: whatever replaces it takes only the first name.
      try {
        linkSync(path, kept);
      } catch {
        // a disk without links, or a file locked in Finder
        copyFileSync(path, kept);
        utimesSync(kept, was.atime, was.mtime);
      }
      beforeFiles.push({ path, kept, ino: was.ino, was });
    };
    /**
     * The drive's copy has the same content, so only one is kept: a library whose folder is still complete would otherwise
     * need its whole size again until the restore ends. The size and time aren't enough: the drive's may be damaged. Not
     * for a video.json, which the restore writes again.
     */
    const dropIfSame = (path: string, src: string, was: Stats) => {
      const file = beforeFiles.find((f) => f.path === path);
      if (!file?.kept || !sameContent(path, file.kept)) return;
      rmSync(file.kept);
      file.kept = null;
      // Otherwise it has the drive's time from now on, and gets its own back if the restore fails.
      if (!needsCopy(was, statSync(src), fat32)) utimesSync(path, was.atime, was.mtime);
    };

    /** A library of its own from now on, which goes on with the backup it came from (BAK-4.7). */
    const becomeNewLibrary = () => {
      const restored = identity();
      const formerIds = [
        ...before.formerIds,
        before.id,
        ...restored.formerIds,
        restored.id,
        manifest.libraryId ?? '',
      ].filter((id) => id !== '');
      saveIdentity({
        id: randomUUID(),
        formerIds,
        // Its other drives may still have an ID the library had before that. The video.json files and a backup without an
        // ID don't say which (BAK-6.8).
        mayAdopt: restored.mayAdopt || !inDatabase || manifest.libraryId === null,
        restored: true,
        restoredFrom: datesAfterRestore(
          formerIds,
          { ...before.restoredFrom, ...restored.restoredFrom },
          manifest,
        ),
      });
      settings().set('backupPath', chosen);
      settings().set('library.olderNotCopied', []);
    };
    const manifestFile = join(root, 'backup-manifest.json');
    const said = readFileSync(manifestFile, 'utf8');
    /** Whether the drive is still there, after it failed to read a file (BAK-4.14). */
    const answers = () => says(manifestFile, said);
    const notCopied: Omit<NotCopiedFile, 'title'>[] = [];
    /** The library's own files of which the drive has a bad copy, and where each one is now. */
    const badOnDrive: { id: string; file: string; path: string }[] = [];
    let videoFiles = 0;
    /**
     * Kept as a link only when the backup was made, and downloaded again after it: the file in the library's folder is
     * another one than the older file, here in the trash or else on the drive (BAK-4.21). When neither can be read, the size
     * that the backup's database has of the older one says it.
     */
    const newer = new Set<string>();
    /** 0 when the drive never had the file, or can't even say what it is. */
    const sizeOnDrive = (id: string): number => {
      try {
        return statSync(join(videosDir, id, 'video.mp4')).size;
      } catch {
        return 0;
      }
    };
    if (inDatabase)
      for (const [id, { item, size }] of trashedInDatabase(dbFile)) {
        const mine = ctx.paths.videoFile(id);
        const file = statSync(mine, { throwIfNoEntry: false });
        if (!ids.includes(id) || !file?.isFile()) continue;
        const inTrash = join(ctx.paths.trashItemDir(item), 'video.mp4');
        // Its size is all the database says of it (`leaveOthersFolders`).
        const own = statSync(inTrash, { throwIfNoEntry: false })?.size === size;
        const same =
          (own ? compare(mine, inTrash) : null) ??
          compare(mine, join(videosDir, id, 'video.mp4')) ??
          file.size === size;
        if (!same) newer.add(id);
      }
    else
      for (const id of ids) {
        const mine = ctx.paths.videoFile(id);
        const file = statSync(mine, { throwIfNoEntry: false });
        const sc = file?.isFile() ? ctx.services.sidecars.read(join(videosDir, id), id) : null;
        if (!sc || trashedSince(sc) === null) continue;
        // A video.json doesn't say the older one's size. Without a copy on the drive, nothing tells which one this is.
        const size = sizeOnDrive(id);
        const same =
          compare(mine, join(videosDir, id, 'video.mp4')) ?? (!size || file!.size === size);
        if (!same) newer.add(id);
      }
    /** The older files that the drive can't read. Their videos aren't missing a file, but the restore says it (BAK-4.21). */
    const olderNotCopied: Omit<NotCopiedFile, 'title'>[] = [];
    const named = (files: Omit<NotCopiedFile, 'title'>[]) =>
      files.map((f) => ({ ...f, title: ctx.services.videos.require(f.id).title }));
    /** The older file of those goes to its item, if it isn't there. */
    const olderToTrash = () => {
      for (const id of newer) {
        const newest = trashedFile(id);
        if (!newest) continue;
        const size = sizeOnDrive(id);
        // A backup that was cut short had copied the newer one already.
        if (compare(ctx.paths.videoFile(id), join(videosDir, id, 'video.mp4')) === true) continue;
        const item = size
          ? ctx.services.trash.itemForFile(id, join(videosDir, id, 'video.mp4'), size)
          : { id: newest.id, created: false };
        const dir = ctx.paths.trashItemDir(item.id);
        if (existsSync(join(dir, 'video.mp4'))) continue;
        const hadFolder = existsSync(dir);
        adds(dir);
        mkdirSync(dir, { recursive: true });
        for (const f of ['video.mp4', 'preview.mp4']) {
          const src = join(videosDir, id, f);
          if (!existsSync(src)) continue;
          if (copyFromDrive(src, join(dir, f), answers)) continue;
          ctx.log.warn(
            { file: `videos/${id}/${f}`, trashItem: item.id },
            "restore: the drive can't read this file of the trash; the video has a newer one",
          );
          // A new preview is made when the older file is put back, so losing it is no reason to stop the backups.
          if (f !== 'video.mp4') continue;
          // Its item has no file on this Mac, and says so (CLP-4.6), unless `findTrashFolders` finds it.
          olderNotCopied.push({ id, file: f });
          if (!hadFolder) rmSync(dir, { recursive: true, force: true });
          if (item.created) ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
          break;
        }
      }
    };
    /** And the newer one is the video's. */
    const useNewer = () => {
      for (const id of newer)
        ctx.db.run(
          "UPDATE videos SET kind = 'local', status = 'ready', error = NULL, has_file = 1, file_size = ? WHERE id = ?",
          statSync(ctx.paths.videoFile(id)).size,
          id,
        );
    };
    /** Copies what the drive can read of a video's folder (BAK-4.13). */
    const copyFolder = (id: string) => {
      const src = join(videosDir, id);
      const dest = ctx.paths.videoDir(id);
      adds(dest);
      mkdirSync(dest, { recursive: true });
      for (const f of readdirSync(src)) {
        // With the database, the video.json files are written from it (BAK-4.19).
        if (!isBackedUpFile(f) || (inDatabase && f === 'video.json')) continue;
        if (newer.has(id) && (f === 'video.mp4' || f === 'preview.mp4')) {
          if (f === 'video.mp4') videoFiles++;
          continue;
        }
        const s = join(src, f);
        let isFile = true;
        try {
          isFile = statSync(s).isFile();
        } catch {
          // not even that can be read: the copy says why
        }
        if (!isFile) continue;
        adds(join(dest, f));
        const was = statSync(join(dest, f), { throwIfNoEntry: false });
        keep(join(dest, f));
        const copied = copyFromDrive(s, join(dest, f), answers);
        if (copied && was && f !== 'video.json') dropIfSame(join(dest, f), s, was);
        if (f === 'video.mp4' && existsSync(join(dest, f))) videoFiles++;
        if (copied) continue;
        // One that was already here, from before this library's database was lost, does as well.
        if (existsSync(join(dest, f))) {
          badOnDrive.push({ id, file: f, path: join(dest, f) });
          ctx.log.warn(
            { file: `videos/${id}/${f}` },
            "restore: the drive can't read this file; the library already had it",
          );
          continue;
        }
        // Its details would be lost, and a later try may read them (BAK-4.12).
        if (f === 'video.json') throw new Error(`The drive can't read videos/${id}/video.json`);
        notCopied.push({ id, file: f });
      }
    };
    /**
     * Only the library's database was lost, and folders of its trash are still here. Their numbers are used again: after
     * the backup, an item's number may have gone to another video's file. Putting the item back would give that file to its
     * video, and purging it would delete it. So the item gets a free number, and the folder stays as it is. Its size is all
     * the database says of the file. (A rebuild from the video.json files takes free numbers from the start.)
     */
    const leaveOthersFolders = () => {
      const items = ctx.db.all<{ id: number; size: number }>(
        "SELECT id, size FROM trash_items WHERE kind = 'file' ORDER BY id",
      );
      for (const { id, size } of items) {
        const dir = ctx.paths.trashItemDir(id);
        if (!existsSync(dir)) continue;
        let own = false;
        try {
          const file = statSync(join(dir, 'video.mp4'));
          own = file.isFile() && file.size === size;
        } catch {
          // There's no file, or the folder can't be opened.
        }
        if (own) continue;
        const free = ctx.services.trash.freeItemId();
        ctx.db.run('UPDATE trash_items SET id = ? WHERE id = ?', free, id);
        ctx.log.warn(
          { folder: id, trashItem: free },
          "restore: a folder of the trash isn't its item's, so it stays as it is and the item gets another number",
        );
      }
    };
    /** By video, the item of the folder that `findTrashFolders` found. */
    const foundItem = new Map<string, number>();
    /**
     * Only the library's database was lost, and the file that the drive can't read is still in a folder of its trash, whose
     * number the restored item doesn't have: a video.json doesn't say it, and after the backup it may have changed. The
     * folder is the item's when its file is the drive's copy, by size and time (`sameOnDrive`), and only when nothing else
     * fits: one folder, and no other video of the backup (BAK-4.13). `usesTrash` then uses it.
     */
    const findTrashFolders = () => {
      const unread = ids.filter((id) =>
        [...notCopied, ...olderNotCopied].some((n) => n.id === id && n.file === 'video.mp4'),
      );
      const taken = new Set(
        ctx.db
          .all<{ id: number }>("SELECT id FROM trash_items WHERE kind = 'file'")
          .map((t) => t.id),
      );
      const left: { folder: number; file: Stats }[] = [];
      for (const folder of unread.length > 0 ? ctx.services.trash.folders() : []) {
        if (taken.has(folder)) continue;
        try {
          const file = statSync(join(ctx.paths.trashItemDir(folder), 'video.mp4'));
          if (file.isFile()) left.push({ folder, file });
        } catch {
          // There's no file, or the folder can't be opened.
        }
      }
      for (const id of unread) {
        if (!trashedFile(id)) continue;
        const fits = left.filter(({ file }) => sameOnDrive(id, 'video.mp4', file));
        const [found] = fits;
        if (!found || fits.length > 1) continue;
        if (ids.some((other) => other !== id && sameOnDrive(other, 'video.mp4', found.file)))
          continue;
        // Not one that waits for another file of its video (BAK-4.22).
        const path = join(ctx.paths.trashItemDir(found.folder), 'video.mp4');
        const item = ctx.services.trash.itemForFile(id, path, found.file.size);
        if (existsSync(ctx.paths.trashItemDir(item.id))) continue;
        foundItem.set(id, found.folder);
        // A deleted video's item has no folder, so any number does for it.
        const free = ctx.services.trash.freeItemId();
        ctx.db.run('UPDATE trash_items SET id = ? WHERE id = ?', free, found.folder);
        ctx.db.run('UPDATE trash_items SET id = ? WHERE id = ?', found.folder, item.id);
        const older = olderNotCopied.findIndex((n) => n.id === id);
        if (older >= 0) olderNotCopied.splice(older, 1);
      }
    };
    /**
     * Only the library's database was lost, and its trash still has the file of which the drive has a bad copy
     * (BAK-4.13): it isn't missing, and once it's put back the next backup writes the drive's copy again.
     */
    const usesTrash = () => {
      /**
       * Of the files of a video, the one that the drive has a copy of, by its size (BAK-4.13): null when none has it. The
       * newest (undefined) only when the drive can't say the size.
       */
      const itemOnDrive = (id: string): number | null | undefined => {
        const size = sizeOnDrive(id);
        if (size === 0) return undefined;
        const items = ctx.db.all<{ id: number }>(
          "SELECT id FROM trash_items WHERE video_id = ? AND kind = 'file' AND size = ? ORDER BY trashed_at DESC, id DESC",
          id,
          size,
        );
        const here = items.find((t) => existsSync(join(ctx.paths.trashItemDir(t.id), 'video.mp4')));
        return (here ?? items[0])?.id ?? null;
      };
      /** Without one, the drive's preview may still be a file's here, by its size and time: its video's copy is damaged. */
      const itemWithPreview = (id: string): number | undefined =>
        ctx.db
          .all<{ id: number }>(
            "SELECT id FROM trash_items WHERE video_id = ? AND kind = 'file' ORDER BY trashed_at DESC, id DESC",
            id,
          )
          .find((t) => {
            const preview = join(ctx.paths.trashItemDir(t.id), 'preview.mp4');
            const file = statSync(preview, { throwIfNoEntry: false });
            return file?.isFile() && sameOnDrive(id, 'preview.mp4', file);
          })?.id;
      for (const id of ids) {
        const own = foundItem.get(id) ?? itemOnDrive(id);
        const withPreview = own === null ? itemWithPreview(id) : undefined;
        if (own === null && withPreview === undefined) continue;
        const item = trashedFile(id, own ?? withPreview);
        if (!item) continue;
        const { dir } = item;
        // Its size is all the database says of it (`leaveOthersFolders`).
        const video = statSync(join(dir, 'video.mp4'), { throwIfNoEntry: false });
        if (!video?.isFile() || video.size !== item.size) continue;
        // A video that is missing its file may have a newer one in the backup than the one in its trash (BAK-6.14):
        // the file I asked back. Or the same one, when the file it is missing was an older one. Only the drive's copy
        // says which, by its size and time, as for any backup (BAK-2.1); if the drive can't say, it isn't used.
        if (item.missing && !sameOnDrive(id, 'video.mp4', video)) continue;
        for (const f of own === null ? ['preview.mp4'] : ['video.mp4', 'preview.mp4']) {
          if (!existsSync(join(dir, f))) continue;
          const unread = notCopied.findIndex((n) => n.id === id && n.file === f);
          if (unread < 0 && !badOnDrive.some((b) => b.id === id && b.file === f)) continue;
          if (unread >= 0) {
            notCopied.splice(unread, 1);
            ctx.log.warn(
              { file: `videos/${id}/${f}` },
              "restore: the drive can't read this file; the library already had it, in its trash",
            );
          }
          badOnDrive.push({ id, file: f, path: join(dir, f) });
        }
      }
    };
    /** Every file of the trash that the drive had has an item with its size (BAK-4.22). It goes there with `backToTrash`. */
    const findItems = () => {
      for (const id of ids) {
        const path = ctx.paths.videoFile(id);
        const file = statSync(path, { throwIfNoEntry: false });
        if (file?.isFile() && trashedFile(id)) ctx.services.trash.itemForFile(id, path, file.size);
      }
    };
    /** The next backup replaces the older files on the drive, so none starts until I choose a drive again (BAK-4.21). */
    const keepOlderOnDrive = () => {
      if (olderNotCopied.length === 0) return;
      settings().set('backupPath', null);
      settings().set('library.olderNotCopied', named(olderNotCopied));
    };
    /** Whether the drive's copy of a file is this one, as far as a backup can tell (BAK-2.1, BAK-2.4). */
    const sameOnDrive = (id: string, f: string, mine: { size: number; mtimeMs: number }) => {
      try {
        return !needsCopy(mine, statSync(join(videosDir, id, f)), fat32);
      } catch {
        return false;
      }
    };
    const writeSidecars = () => {
      for (const id of videoIds()) {
        adds(ctx.paths.videoDir(id));
        adds(ctx.paths.sidecar(id));
        keep(ctx.paths.sidecar(id));
        ctx.services.sidecars.write(id);
      }
    };

    try {
      // Before anything can write them: a rebuild does when it restores the practice list.
      for (const id of ids) keep(ctx.paths.sidecar(id));
      for (const id of ids) copyFolder(id);
      const lost = new Set(notCopied.filter((f) => f.file === 'video.mp4').map((f) => f.id));
      // More likely the drive than every one of its files (BAK-4.14).
      if (lost.size > 0 && videoFiles === 0)
        throw badRequest('None of the videos in this backup can be read');
      if (inDatabase) {
        replaceDatabase(dbFile, () => {
          becomeNewLibrary();
          // Work that was in flight when the backup was taken can't continue: re-queue downloads.
          ctx.db.run("DELETE FROM jobs WHERE status <> 'done'");
          leaveOthersFolders();
          olderToTrash();
          findTrashFolders();
          keepOlderOnDrive();
          useNewer();
          usesTrash();
          settleFiles(ids, notCopied, newer);
          findItems();
          for (const v of ctx.db.all<{ id: string }>(
            "SELECT id FROM videos WHERE status IN ('pending', 'downloading') AND source_url IS NOT NULL",
          )) {
            ctx.services.queue.enqueue('download', v.id);
          }
          ctx.db.run(
            "UPDATE videos SET status = 'error', error = 'Interrupted by restore' WHERE status = 'processing' AND has_file = 0",
          );
          writeSidecars();
        });
      } else {
        // All or nothing: a library rebuilt in part by an error would pass for the backup's own, and its next backup would
        // replace the good one.
        ctx.db.tx(() => {
          becomeNewLibrary();
          rebuildFromSidecars(ids, lost, newer, sizeOnDrive);
          olderToTrash();
          findTrashFolders();
          keepOlderOnDrive();
          useNewer();
          usesTrash();
          settleFiles(ids, notCopied, newer);
          // This database may be the one that deleted them for good, before the restore. Now they stay in the backup.
          for (const id of leftOut) ctx.db.run('DELETE FROM purged_videos WHERE video_id = ?', id);
          // Or that gave up a file which this backup still has (BAK-6.14). Only the two files that giving up removes.
          for (const { id, file } of notCopied)
            if (file === 'video.mp4' || file === 'preview.mp4')
              ctx.db.run('DELETE FROM purged_files WHERE video_id = ?', id);
          writeSidecars();
        });
      }
    } catch (e) {
      let allBack = true;
      for (const path of added) {
        try {
          rmSync(path, { recursive: true, force: true });
        } catch (err) {
          ctx.log.error(
            { err: errorMessage(err), path },
            'restore: could not delete a copied file',
          );
        }
      }
      for (const { path, kept, ino, was } of beforeFiles) {
        try {
          // Not one that was never replaced: a file locked in Finder can't be, not even by its own copy.
          if (kept && statSync(path, { throwIfNoEntry: false })?.ino !== ino)
            renameSync(kept, path);
          if (statSync(path).mtimeMs !== was.mtimeMs) utimesSync(path, was.atime, was.mtime);
        } catch (err) {
          allBack = false;
          ctx.log.error({ err: errorMessage(err), path, kept }, 'restore: could not put back');
        }
      }
      if (allBack) rmSync(keptDir, { recursive: true, force: true });
      throw e;
    }
    try {
      rmSync(keptDir, { recursive: true, force: true });
    } catch (err) {
      ctx.log.warn({ err: errorMessage(err) }, 'restore: could not delete the replaced files');
    }
    // The next backup writes them again: the bad one may have the same size and time. A file of the trash, or that goes
    // back there, keeps its time and the library remembers it: by its time the next restore finds it (`findTrashFolders`).
    const sameTime: string[] = [];
    for (const { id, file, path } of badOnDrive) {
      if ((file === 'video.mp4' || file === 'preview.mp4') && trashedFile(id)) {
        sameTime.push(`${id}/${file}`);
        continue;
      }
      try {
        if (existsSync(path)) utimesSync(path, now(), now());
      } catch (err) {
        // The library is restored (BAK-4.15). A file locked in Finder refuses this: the library remembers it instead.
        sameTime.push(`${id}/${file}`);
        ctx.log.warn(
          { err: errorMessage(err), file: path },
          'restore: this file could not be given a new time; the next backup to this drive writes it again all the same',
        );
      }
    }
    if (sameTime.length > 0) {
      try {
        const all = settings().get('library.badCopies');
        const key = backupKey(said);
        settings().set('library.badCopies', {
          ...all,
          [key]: [...new Set([...(all[key] ?? []), ...sameTime])],
        });
      } catch (err) {
        ctx.log.warn(
          { err: errorMessage(err), files: sameTime },
          'restore: these files could not be remembered for the next backup, which may leave the drive’s bad copies as they are',
        );
      }
    }
    for (const id of ids) {
      try {
        backToTrash(id);
      } catch (err) {
        // The library is restored. The file stays in the video's folder, where the Trash finds it too.
        ctx.log.warn(
          { err, videoId: id },
          "restore: a trashed file couldn't be put back in the trash",
        );
      }
    }
    // Before the purge that ends the restore.
    ctx.services.trash.restartDays();
    return {
      count: videoIds().size,
      method: inDatabase ? 'database' : 'sidecars',
      ...(leftOut.length > 0 ? { leftOut } : {}),
      ...(notCopied.length > 0 ? { notCopied: named(notCopied) } : {}),
      ...(olderNotCopied.length > 0 ? { olderNotCopied: named(olderNotCopied) } : {}),
    };
  }

  /** Puts a copy of `file` in the place of the library's database and runs `then` on it; if that fails, puts it back. */
  function replaceDatabase(file: string, then: () => void): void {
    const next = join(ctx.paths.work, 'restored.sqlite');
    const previous = join(ctx.paths.work, 'before-restore.sqlite');
    const parts = ['', '-wal', '-shm'];
    const remove = (db: string) => {
      for (const part of parts) rmSync(db + part, { force: true });
    };
    /** Only tidies up: a problem here must not undo a restore that worked. */
    const tidy = (db: string) => {
      try {
        remove(db);
      } catch (e) {
        ctx.log.warn({ err: errorMessage(e) }, 'could not delete a temporary database');
      }
    };
    const move = (from: string, to: string) => {
      remove(to);
      for (const part of parts) if (existsSync(from + part)) renameSync(from + part, to + part);
    };
    mkdirSync(ctx.paths.work, { recursive: true });
    remove(next);
    try {
      copyFileSync(file, next);
      ctx.db.close();
      try {
        move(ctx.paths.db, previous);
        move(next, ctx.paths.db);
        ctx.db = openDatabase(ctx.paths);
        then();
      } catch (e) {
        try {
          ctx.db.close();
        } catch {
          // it was never opened
        }
        if (existsSync(previous)) move(previous, ctx.paths.db);
        ctx.db = openDatabase(ctx.paths);
        throw e;
      }
    } finally {
      tidy(next);
    }
    tidy(previous);
  }

  const service = {
    /** Gives the library its ID the first time it opens (BAK-6.6). */
    ensureLibraryId(): void {
      if (settings().get('library.id')) return;
      saveIdentity({
        id: randomUUID(),
        formerIds: [],
        mayAdopt: videoIds().size > 0,
        restored: false,
        restoredFrom: {},
      });
    },

    status(): BackupStatus {
      const path = target();
      const run = lastRun();
      const ok = lastSuccess();
      const videoCount =
        ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM videos WHERE deleted_at IS NULL')?.n ??
        0;
      const driveConnected = !!path && existsSync(path);
      const olderNotCopied = settings().get('library.olderNotCopied');
      return {
        backupPath: path,
        driveConnected,
        running,
        lastSuccessAt: ok?.finished_at ?? null,
        lastRun: run
          ? {
              status: run.status,
              startedAt: run.started_at,
              finishedAt: run.finished_at,
              copied: run.copied,
              skipped: run.skipped,
              removed: run.removed,
              error: run.error,
              trigger: run.trigger,
            }
          : null,
        warning: backupWarning(ok?.finished_at ?? null, videoCount, now()),
        refused: path && driveConnected && !running ? refusalOrNull(path) : null,
        ...(olderNotCopied.length > 0 ? { olderNotCopied } : {}),
      };
    },

    volumes(): Promise<Volume[]> {
      return ctx.adapters.system.volumes();
    },

    setTarget(path: string | null): void {
      if (path !== null) {
        assertSafeLibraryRoot(path);
        if (!existsSync(path)) throw badRequest('That folder or drive does not exist');
      }
      settings().set('backupPath', path);
      if (path !== null) settings().set('library.olderNotCopied', []);
      wasConnected = false;
    },

    /** Backs up now (BAK-1 "Back up now", BAK-2 incremental, BAK-3 readable, BAK-6). */
    async run(trigger: 'manual' | 'auto' = 'manual'): Promise<BackupResult> {
      const path = target();
      if (!path) throw badRequest('Choose a backup drive first');
      if (!existsSync(path)) throw badRequest('The backup drive is not connected');
      if (running) throw conflict('A backup is already running');
      if (restoring) throw conflict('A restore is running');
      const refused = refusalOrNull(path);
      if (refused) throw conflict(REFUSED[refused.reason]);
      running = true;
      const root = join(path, BACKUP_DIR_NAME);
      const runId = ctx.db.run(
        "INSERT INTO backup_runs (trigger, target, status, started_at) VALUES (?, ?, 'running', ?)",
        trigger,
        root,
        now().toISOString(),
      ).lastInsertRowid;
      const result: BackupResult = { copied: 0, skipped: 0, removed: 0, bytes: 0 };
      try {
        // Not known counts as no (BAK-2.4).
        const fat32 = await ctx.adapters.system.isFat32(path).catch(() => false);
        // Read again here, so that a drive that can't be read is a failed run, not a backup over what's there.
        const stillRefused = refusal(path);
        if (stillRefused) throw conflict(REFUSED[stillRefused.reason]);
        // An ID this backup had before (the database went back to an older copy, BAK-6.8) is this library's too, on its
        // other drives. Saved before the database is copied, so a library restored from here knows it as well.
        const previousId = manifestOf(root)?.libraryId;
        if (previousId) learnId(previousId);
        const library = identity();
        const owner = { libraryId: library.id, ...(library.restored ? { restored: true } : {}) };
        const manifestText = (m: Record<string, unknown>) => JSON.stringify(m, null, 2) + '\n';
        const writeManifest = (text: string) =>
          replaceFile(join(root, 'backup-manifest.json'), (tmp) => writeFileSync(tmp, text));
        // As a restore from this backup knew it (`library.badCopies`), before anything here changes.
        const key = backupKeyOf(root);
        const existing = existingBackup(root);
        const first = existing === null || isFreeBackup(existing);
        mkdirSync(root, { recursive: true });
        // Whose it is comes first, so that a first backup cut short is still known as this library's (BAK-6.6). Without a
        // format it can't be restored until it's finished (BAK-4.6).
        if (first) writeManifest(manifestText(owner));
        syncVideos(root, fat32, result, key);
        const finished = manifestText({
          format: BACKUP_FORMAT,
          formatVersion: BACKUP_FORMAT_VERSION,
          appVersion: pkg.version,
          createdAt: now().toISOString(),
          videoCount: ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM videos')?.n ?? 0,
          ...owner,
        });
        // The bad copies still to write here (their files are in the trash) go by the manifest this backup ends with.
        // Under both until it's written, so that a drive unplugged in between is known by the one it has.
        const left = key === null ? undefined : settings().get('library.badCopies')[key];
        if (left)
          settings().set('library.badCopies', {
            ...settings().get('library.badCopies'),
            [backupKey(finished)]: left,
          });
        // The database's copy says so too, for a restore from this backup.
        replaceFile(join(root, 'library.sqlite'), (tmp) => ctx.db.snapshotTo(tmp));
        writeManifest(finished);
        if (key !== null && left) {
          const { [key]: _, ...others } = settings().get('library.badCopies');
          settings().set('library.badCopies', others);
        }
        replaceFile(join(root, 'README.txt'), (tmp) => writeFileSync(tmp, README));
        ctx.db.run(
          "UPDATE backup_runs SET status = 'ok', copied = ?, skipped = ?, removed = ?, bytes = ?, finished_at = ? WHERE id = ?",
          result.copied,
          result.skipped,
          result.removed,
          result.bytes,
          now().toISOString(),
          runId,
        );
        ctx.log.info({ ...result, trigger }, 'backup finished');
        return result;
      } catch (e) {
        ctx.db.run(
          "UPDATE backup_runs SET status = 'error', error = ?, finished_at = ? WHERE id = ?",
          errorMessage(e),
          now().toISOString(),
          runId,
        );
        ctx.log.error({ err: errorMessage(e) }, 'backup failed');
        throw e;
      } finally {
        running = false;
      }
    },

    /** One watcher check (BAK-1). Exposed for tests. */
    async tick(): Promise<boolean> {
      const path = target();
      const connected = !!path && existsSync(path);
      const run = lastRun();
      const start = shouldAutoBackup({
        connected,
        wasConnected,
        running: running || restoring,
        lastAttempt: run?.finished_at ? { at: run.finished_at, ok: run.status === 'ok' } : null,
        now: now(),
      });
      wasConnected = connected;
      if (!start || !path) return false;
      const refused = refusalOrNull(path);
      if (refused) {
        const seen = `${path} ${refused.reason}`;
        if (seen !== loggedRefusal) ctx.log.warn({ reason: refused.reason }, 'backup not started');
        loggedRefusal = seen;
        return false;
      }
      loggedRefusal = null;
      try {
        await service.run('auto');
      } catch {
        // logged in run()
      }
      return true;
    },

    startWatcher(intervalMs: number): void {
      if (watcher) return;
      const t = () => {
        service
          .tick()
          .catch((e: unknown) => ctx.log.error({ err: errorMessage(e) }, 'backup watcher failed'));
      };
      watcher = setInterval(t, intervalMs);
      setTimeout(t, 3000).unref();
    },

    stopWatcher(): void {
      if (watcher) clearInterval(watcher);
      watcher = null;
    },

    /** Rebuilds an empty library from a backup folder (BAK-4). */
    async restore(from: string): Promise<RestoreResult> {
      assertSafeLibraryRoot(from);
      const root = existsSync(join(from, 'backup-manifest.json'))
        ? from
        : join(from, BACKUP_DIR_NAME);
      const manifest = manifestOf(root);
      if (!manifest) throw badRequest('No Dance Library backup found in that folder');
      if (!manifest.restorable)
        throw badRequest(`Unsupported backup format (version ${manifest.formatVersion ?? '?'})`);
      if (videoIds().size > 0) throw conflict('Restore only works on an empty library');
      if (running) throw conflict('A backup is running');
      if (restoring) throw conflict('A restore is already running');

      restoring = true;
      const wasRunning = ctx.backgroundRunning();
      try {
        // Not known counts as no (BAK-2.4). Asked here: nothing may wait between the check below and the restore.
        const fat32 = await ctx.adapters.system.isFat32(root).catch(() => false);
        await ctx.stopBackground();
        // A job may have finished in the meantime, or an upload.
        if (videoIds().size > 0) throw conflict('Restore only works on an empty library');
        const result = restoreFrom(root, manifest, fat32);
        wasConnected = false;
        ctx.log.info(
          { from: root, count: result.count, method: result.method },
          'library restored',
        );
        if (result.leftOut)
          ctx.log.warn(
            { folders: result.leftOut.map((id) => `videos/${id}`) },
            'videos left out of the restore: their video.json is missing or damaged',
          );
        if (result.notCopied)
          ctx.log.warn(
            { files: result.notCopied.map((f) => `videos/${f.id}/${f.file}`) },
            'files that the backup drive could not read, not restored',
          );
        return result;
      } finally {
        restoring = false;
        if (wasRunning) ctx.startBackground();
      }
    },
  };
  return service;
}

export type BackupService = ReturnType<typeof createBackupService>;
