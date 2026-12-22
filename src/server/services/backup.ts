// Backup to an external drive (BAK-1…BAK-3, BAK-5, BAK-6) and restore (BAK-4). Whose backup it is: ADR 0016.
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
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
  isBackedUpFile,
  needsCopy,
  readManifest,
  shouldAutoBackup,
  type ExistingBackup,
  type LibraryIdentity,
  type ManifestInfo,
} from '../domain/backup.ts';
import { badRequest, conflict, errorMessage } from '../errors.ts';
import { VIDEO_ID } from '../paths.ts';
import type { BackupRefusal, BackupStatus, Volume } from '../../shared/types.ts';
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

/** Shown by the API; Settings has its own words for each (BAK-4.5, BAK-4.6, BAK-6.9). */
const REFUSED: Record<BackupRefusal['reason'], string> = {
  'restore-first': 'This drive already has a backup and this library is empty: restore it first',
  'cannot-restore':
    'This drive already has a backup, which this app can’t restore: choose another drive or folder',
  'other-library': 'This drive has another library’s backup: choose another drive or folder',
};

export function createBackupService(ctx: AppContext) {
  let running = false;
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
    };
  }

  function saveIdentity(i: LibraryIdentity): void {
    ctx.db.tx(() => {
      settings().set('library.id', i.id);
      settings().set('library.formerIds', [...new Set(i.formerIds)]);
      settings().set('library.mayAdopt', i.mayAdopt);
      settings().set('library.restored', i.restored);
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

  /** Why no backup may run on this drive or folder; null when it may (BAK-6.7, BAK-6.8). */
  function refusal(path: string): BackupRefusal | null {
    const existing = existingBackup(join(path, BACKUP_DIR_NAME));
    const reason = backupRefusal(existing, identity(), videoIds(), purgedIds());
    return existing && reason
      ? { reason, videoCount: existing.videoCount, createdAt: existing.createdAt }
      : null;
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

  function copyIfChanged(src: string, dest: string, result: BackupResult): void {
    const s = statSync(src);
    const d = existsSync(dest) ? statSync(dest) : null;
    if (!needsCopy(s, d)) {
      result.skipped++;
      return;
    }
    const tmp = `${dest}.partial`;
    copyFileSync(src, tmp);
    utimesSync(tmp, s.atime, s.mtime);
    renameSync(tmp, dest);
    result.copied++;
    result.bytes += s.size;
  }

  function writeIfChanged(dest: string, content: string, result: BackupResult): void {
    if (existsSync(dest) && readFileSync(dest, 'utf8') === content) {
      result.skipped++;
      return;
    }
    writeFileSync(dest, content);
    result.copied++;
  }

  function syncVideos(root: string, result: BackupResult): void {
    const videosDir = join(root, 'videos');
    mkdirSync(videosDir, { recursive: true });
    const ids = ctx.db.all<{ id: string }>('SELECT id FROM videos').map((r) => r.id);
    const known = new Set(ids);
    const fileInTrash = new Set(
      ctx.db
        .all<{ video_id: string }>("SELECT video_id FROM trash_items WHERE kind = 'file'")
        .map((r) => r.video_id),
    );
    for (const id of ids) {
      if (!existsSync(ctx.paths.sidecar(id))) ctx.services.sidecars.write(id);
      const src = ctx.paths.videoDir(id);
      const dest = join(videosDir, id);
      mkdirSync(dest, { recursive: true });
      const files = existsSync(src) ? readdirSync(src).filter(isBackedUpFile) : [];
      for (const f of files) {
        const s = join(src, f);
        if (!statSync(s).isFile()) continue;
        if (f.endsWith('.json')) writeIfChanged(join(dest, f), readFileSync(s, 'utf8'), result);
        else copyIfChanged(s, join(dest, f), result);
      }
      // Files no longer in the library: removed from the backup, except a file still in the app trash (BAK-6).
      const keep = new Set(files);
      if (fileInTrash.has(id)) keep.add('video.mp4').add('preview.mp4');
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
  }

  function rebuildFromSidecars(videosDir: string): number {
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
    let count = 0;
    const practice: { id: string; pos: number }[] = [];
    for (const id of readdirSync(videosDir)) {
      if (!VIDEO_ID.test(id)) continue;
      const dir = join(ctx.paths.videos, id);
      const sc: SidecarV1 | null = ctx.services.sidecars.read(dir);
      if (!sc) continue;
      const hasFile = existsSync(join(dir, 'video.mp4'));
      db.tx(() => {
        db.run(
          `INSERT INTO videos (id, kind, status, title, notes, song_title, song_artist, source_url, source_site, source_key,
            source_title, source_channel, source_upload_date, source_description, recorded_at, duration_ms, width, height, fps,
            file_size, has_file, thumb_version, thumb_time_ms, preview_version, preview_start_ms, preview_duration_ms,
            parent_id, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          sc.id,
          hasFile ? 'local' : 'linked',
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
          existsSync(join(dir, 'preview.mp4')) ? 1 : 0,
          sc.preview.startMs,
          sc.preview.durationMs,
          sc.parentId,
          sc.createdAt,
          sc.updatedAt,
          sc.deletedAt,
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
      });
      if (sc.practicePosition !== null && !sc.deletedAt)
        practice.push({ id: sc.id, pos: sc.practicePosition });
      ctx.services.videos.refreshSearch([sc.id]);
      count++;
    }
    ctx.services.practice.write(practice.sort((a, b) => a.pos - b.pos).map((p) => p.id));
    return count;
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

  const service = {
    /** Gives the library its ID the first time it opens (BAK-6.6). */
    ensureLibraryId(): void {
      if (settings().get('library.id')) return;
      saveIdentity({
        id: randomUUID(),
        formerIds: [],
        mayAdopt: videoIds().size > 0,
        restored: false,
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
      wasConnected = false;
    },

    /** Backs up now (BAK-1 "Back up now", BAK-2 incremental, BAK-3 readable, BAK-6). */
    async run(trigger: 'manual' | 'auto' = 'manual'): Promise<BackupResult> {
      const path = target();
      if (!path) throw badRequest('Choose a backup drive first');
      if (!existsSync(path)) throw badRequest('The backup drive is not connected');
      if (running) throw conflict('A backup is already running');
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
        await Promise.resolve();
        // Read again here, so that a drive that can't be read is a failed run, not a backup over what's there.
        const stillRefused = refusal(path);
        if (stillRefused) throw conflict(REFUSED[stillRefused.reason]);
        // An ID this backup had before (the database went back to an older copy, BAK-6.8) is this library's too, on its
        // other drives. Saved before the database is copied, so a library restored from here knows it as well.
        const previousId = manifestOf(root)?.libraryId;
        if (previousId && previousId !== identity().id)
          saveIdentity({ ...identity(), formerIds: [...identity().formerIds, previousId] });
        const library = identity();
        mkdirSync(root, { recursive: true });
        syncVideos(root, result);
        const dbTmp = join(root, 'library.sqlite.partial');
        rmSync(dbTmp, { force: true });
        ctx.db.snapshotTo(dbTmp);
        renameSync(dbTmp, join(root, 'library.sqlite'));
        const videoCount = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM videos')?.n ?? 0;
        writeFileSync(
          join(root, 'backup-manifest.json'),
          JSON.stringify(
            {
              format: BACKUP_FORMAT,
              formatVersion: BACKUP_FORMAT_VERSION,
              appVersion: pkg.version,
              createdAt: now().toISOString(),
              videoCount,
              libraryId: library.id,
              ...(library.restored ? { restored: true } : {}),
            },
            null,
            2,
          ) + '\n',
        );
        writeFileSync(join(root, 'README.txt'), README);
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
        running,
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
    async restore(from: string): Promise<{ count: number; method: 'database' | 'sidecars' }> {
      assertSafeLibraryRoot(from);
      const root = existsSync(join(from, 'backup-manifest.json'))
        ? from
        : join(from, BACKUP_DIR_NAME);
      const manifest = manifestOf(root);
      if (!manifest) throw badRequest('No Dance Library backup found in that folder');
      if (!manifest.restorable)
        throw badRequest(`Unsupported backup format (version ${manifest.formatVersion ?? '?'})`);
      const existing = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM videos')?.n ?? 0;
      if (existing > 0) throw conflict('Restore only works on an empty library');

      // The drive chosen here stays chosen, whatever the restored settings say (BAK-4.8).
      const chosen = target();
      const before = identity();
      const wasRunning = ctx.backgroundRunning();
      await ctx.stopBackground();
      try {
        const videosDir = join(root, 'videos');
        const dbFile = join(root, 'library.sqlite');
        const inDatabase = videosInDatabase(dbFile);
        if (existsSync(videosDir)) {
          for (const id of readdirSync(videosDir)) {
            // A folder the backup's database doesn't know (BAK-6.4) would only be lost files in the library.
            if (!VIDEO_ID.test(id) || (inDatabase && !inDatabase.has(id))) continue;
            const src = join(videosDir, id);
            const dest = ctx.paths.videoDir(id);
            mkdirSync(dest, { recursive: true });
            for (const f of readdirSync(src)) {
              const s = join(src, f);
              if (statSync(s).isFile() && isBackedUpFile(f)) copyFileSync(s, join(dest, f));
            }
          }
        }
        // Done as soon as the database is in place, so that a restore that stops half-way can't leave this library with
        // the backup's own ID and drive.
        const becomeNewLibrary = () => {
          // A library of its own from now on, which goes on with the backup it came from (BAK-4.7).
          const restored = identity();
          saveIdentity({
            id: randomUUID(),
            formerIds: [
              ...before.formerIds,
              before.id,
              ...restored.formerIds,
              restored.id,
              ...(manifest.libraryId ? [manifest.libraryId] : []),
            ].filter((id) => id !== ''),
            // Its other drives may still have an ID the library had before that, and the video.json files know none (BAK-6.8).
            mayAdopt: restored.mayAdopt || !inDatabase,
            restored: true,
          });
          settings().set('backupPath', chosen);
        };
        let method: 'database' | 'sidecars';
        if (inDatabase) {
          ctx.db.close();
          for (const suffix of ['', '-wal', '-shm']) rmSync(ctx.paths.db + suffix, { force: true });
          copyFileSync(dbFile, ctx.paths.db);
          ctx.db = openDatabase(ctx.paths);
          becomeNewLibrary();
          method = 'database';
          // Work that was in flight when the backup was taken can't continue: re-queue downloads.
          ctx.db.run("DELETE FROM jobs WHERE status <> 'done'");
          for (const v of ctx.db.all<{ id: string }>(
            "SELECT id FROM videos WHERE status IN ('pending', 'downloading') AND source_url IS NOT NULL",
          )) {
            ctx.services.queue.enqueue('download', v.id);
          }
          ctx.db.run(
            "UPDATE videos SET status = 'error', error = 'Interrupted by restore' WHERE status = 'processing' AND has_file = 0",
          );
        } else {
          // All or nothing: a library rebuilt in part would pass for the backup's own, and its next backup would replace
          // the good one.
          ctx.db.tx(() => {
            becomeNewLibrary();
            rebuildFromSidecars(videosDir);
          });
          method = 'sidecars';
        }
        wasConnected = false;
        const count = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM videos')?.n ?? 0;
        for (const { id } of ctx.db.all<{ id: string }>('SELECT id FROM videos'))
          ctx.services.sidecars.write(id);
        ctx.log.info({ from: root, count, method }, 'library restored');
        return { count, method };
      } finally {
        if (wasRunning) ctx.startBackground();
      }
    },
  };
  return service;
}

export type BackupService = ReturnType<typeof createBackupService>;
