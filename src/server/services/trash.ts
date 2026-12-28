// App trash (CLP-4, LNK-5): whole videos or just a video file. Purged after 30 days or on "Empty now".
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context.ts';
import { daysLeft, isExpired } from '../domain/trash.ts';
import { badRequest, errorMessage, notFound } from '../errors.ts';
import { FILE_NOT_RESTORED, type TrashItem } from '../../shared/types.ts';
import { mediaUrls, type VideoRow } from './video-rows.ts';

interface TrashRow {
  id: number;
  kind: 'video' | 'file';
  video_id: string;
  title: string;
  reason: string;
  size: number;
  trashed_at: string;
}

export function createTrashService(ctx: AppContext) {
  const now = () => ctx.adapters.clock.now();

  function requireItem(id: number): TrashRow {
    const r = ctx.db.get<TrashRow>('SELECT * FROM trash_items WHERE id = ?', id);
    if (!r) throw notFound('Trash item');
    return r;
  }

  function moveAll(fromDir: string, toDir: string): void {
    if (!existsSync(fromDir)) return;
    mkdirSync(toDir, { recursive: true });
    for (const f of readdirSync(fromDir)) renameSync(join(fromDir, f), join(toDir, f));
  }

  /** Next to an item's folder: older versions move everything inside it to the video. */
  const ownerFile = (itemId: number) => join(ctx.paths.trash, `${itemId}.owner`);

  function removeFolder(itemId: number): void {
    rmSync(ctx.paths.trashItemDir(itemId), { recursive: true, force: true });
    rmSync(ownerFile(itemId), { force: true });
  }

  function purgeItem(item: TrashRow): void {
    if (item.kind === 'video') {
      const files = ctx.db.all<TrashRow>(
        "SELECT * FROM trash_items WHERE video_id = ? AND kind = 'file'",
        item.video_id,
      );
      for (const f of files) {
        removeFolder(f.id);
        ctx.db.run('DELETE FROM trash_items WHERE id = ?', f.id);
      }
      ctx.services.queue.cancelForVideo(item.video_id);
      ctx.db.run('DELETE FROM videos WHERE id = ?', item.video_id);
      rmSync(ctx.paths.videoDir(item.video_id), { recursive: true, force: true });
      rmSync(ctx.paths.workDir(item.video_id), { recursive: true, force: true });
    } else {
      removeFolder(item.id);
      // Now the file is given up, and the backups lose it too (BAK-6.3). Not while the video has another one in the trash,
      // or when it's only missing its file (BAK-6.14).
      const givenUp = ctx.db.run(
        `INSERT OR IGNORE INTO purged_files (video_id, purged_at)
         SELECT id, ? FROM videos WHERE id = ? AND kind = 'linked' AND has_file = 0 AND file_missing = 0
           AND NOT EXISTS (SELECT 1 FROM trash_items WHERE video_id = videos.id AND kind = 'file' AND id <> ?)`,
        now().toISOString(),
        item.video_id,
        item.id,
      ).changes;
      if (givenUp) service.dropGivenUpCopy(item.video_id);
    }
    ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
    // Its video.json said that the file was in the trash.
    if (item.kind === 'file') ctx.services.sidecars.write(item.video_id);
    ctx.log.info(
      { trashItem: item.id, videoId: item.video_id, kind: item.kind },
      'purged from trash',
    );
  }

  const service = {
    /** An item's number whose folder isn't taken by what is left of the trash of a database that was lost. */
    freeItemId(): number {
      const last =
        ctx.db.get<{ id: number | null }>('SELECT MAX(id) AS id FROM trash_items')?.id ?? 0;
      const folders = existsSync(ctx.paths.trash)
        ? readdirSync(ctx.paths.trash)
            .filter((d) => /^\d+$/.test(d))
            .map(Number)
        : [];
      return Math.max(last, ...folders) + 1;
    },

    /** The video whose file a folder of the trash has, by the folder itself; null when it doesn't say (before 1.7.2). */
    ownerOf(itemId: number): string | null {
      try {
        return readFileSync(ownerFile(itemId), 'utf8').trim() || null;
      } catch {
        return null;
      }
    },

    /**
     * Each folder says whose file it has, for when only the database is lost: the numbers are used again, and a backup's
     * database may give this one to another video. At every start, for the items of older versions.
     */
    noteOwners(): void {
      for (const { id, video_id } of ctx.db.all<Pick<TrashRow, 'id' | 'video_id'>>(
        "SELECT id, video_id FROM trash_items WHERE kind = 'file'",
      )) {
        try {
          if (!existsSync(join(ctx.paths.trashItemDir(id), 'video.mp4'))) continue;
          if (service.ownerOf(id) !== video_id) writeFileSync(ownerFile(id), video_id);
        } catch (err) {
          ctx.log.warn(
            { err: errorMessage(err), trashItem: id },
            'trash: could not note the owner',
          );
        }
      }
    },

    /** Moves a video to the trash (normal delete, or "clipped"). Leaves the practice list. */
    trashVideo(id: string, reason: 'deleted' | 'clipped'): number {
      const v = ctx.services.videos.require(id);
      if (v.deleted_at) {
        return (
          ctx.db.get<{ id: number }>(
            "SELECT id FROM trash_items WHERE video_id = ? AND kind = 'video'",
            id,
          )?.id ?? 0
        );
      }
      const ts = now().toISOString();
      const itemId = ctx.db.tx(() => {
        ctx.db.run('UPDATE videos SET deleted_at = ? WHERE id = ?', ts, id);
        return ctx.db.run(
          "INSERT INTO trash_items (kind, video_id, title, reason, size, trashed_at) VALUES ('video', ?, ?, ?, ?, ?)",
          id,
          v.title,
          reason,
          v.file_size ?? 0,
          ts,
        ).lastInsertRowid;
      });
      if (v.practice_position !== null) ctx.services.practice.remove([id]);
      ctx.services.videos.touch([id]);
      return itemId;
    },

    /** "Keep as link only" (LNK-5): moves the local file and preview to the trash; the video becomes linked. */
    trashFile(id: string): number {
      const v = ctx.services.videos.require(id);
      if (!v.has_file) throw badRequest('This video has no local file');
      if (!v.source_url) throw badRequest('Only videos with a source link can be kept as links');
      const ts = now().toISOString();
      const itemId = ctx.db.run(
        "INSERT INTO trash_items (id, kind, video_id, title, reason, size, trashed_at) VALUES (?, 'file', ?, ?, 'link-only', ?, ?)",
        service.freeItemId(),
        id,
        v.title,
        // The file's own: after a restore it is what tells it from another video's.
        statSync(ctx.paths.videoFile(id), { throwIfNoEntry: false })?.size ?? v.file_size ?? 0,
        ts,
      ).lastInsertRowid;
      const dest = ctx.paths.trashItemDir(itemId);
      mkdirSync(dest, { recursive: true });
      for (const name of ['video.mp4', 'preview.mp4']) {
        const src = join(ctx.paths.videoDir(id), name);
        if (existsSync(src)) renameSync(src, join(dest, name));
      }
      service.noteOwners();
      rmSync(ctx.paths.framesDir(id), { recursive: true, force: true });
      ctx.services.videos.patch(id, { kind: 'linked', status: 'linked', has_file: 0, error: null });
      return itemId;
    },

    list(): TrashItem[] {
      const n = now();
      return ctx.db
        .all<TrashRow>('SELECT * FROM trash_items ORDER BY trashed_at DESC, id DESC')
        .map((r) => {
          const v = ctx.db.get<VideoRow>('SELECT * FROM videos WHERE id = ?', r.video_id);
          return {
            id: r.id,
            kind: r.kind,
            videoId: r.video_id,
            title: r.title,
            reason: r.reason,
            size: r.size,
            trashedAt: r.trashed_at,
            daysLeft: daysLeft(r.trashed_at, n),
            thumbUrl: v ? mediaUrls(v).thumbUrl : null,
          };
        });
    },

    restore(itemId: number): void {
      const item = requireItem(itemId);
      if (item.kind === 'video') {
        ctx.db.run('UPDATE videos SET deleted_at = NULL WHERE id = ?', item.video_id);
        ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
        ctx.services.videos.touch([item.video_id]);
        return;
      }
      const v = ctx.services.videos.get(item.video_id);
      const dir = ctx.paths.trashItemDir(item.id);
      if (v && !v.has_file) moveAll(dir, ctx.paths.videoDir(item.video_id));
      // Restores before 1.5.0 put it in the video's own folder.
      const found = existsSync(ctx.paths.videoFile(item.video_id));
      if (v && !v.has_file && found) {
        const size = statSync(ctx.paths.videoFile(item.video_id)).size;
        const preview = existsSync(ctx.paths.preview(item.video_id));
        ctx.services.videos.patch(item.video_id, {
          kind: 'local',
          status: 'ready',
          error: null,
          has_file: 1,
          file_size: size,
          preview_version: preview ? ctx.services.videos.nextPictureVersion(v.preview_version) : 0,
        });
        if (!preview) ctx.services.queue.enqueue('preview', item.video_id);
      }
      removeFolder(item.id);
      ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
      // A restore couldn't read it: the backup keeps the file I want back (BAK-6.14).
      if (v && !v.has_file && !found) {
        // An older file that is still in the trash can be put back instead: then the video stays a link for now.
        const older = ctx.db
          .all<{ id: number }>(
            "SELECT id FROM trash_items WHERE video_id = ? AND kind = 'file'",
            item.video_id,
          )
          .some((t) => existsSync(join(ctx.paths.trashItemDir(t.id), 'video.mp4')));
        const busy = ['pending', 'downloading', 'processing'].includes(v.status);
        ctx.services.videos.patch(item.video_id, {
          file_missing: 1,
          ...(older ? {} : { kind: 'local' as const }),
          ...(older || busy ? {} : { status: 'error' as const, error: FILE_NOT_RESTORED }),
        });
      }
    },

    /**
     * A restore may have left a copy of a given-up file in the video's own folder, from where it would never leave the
     * library nor its backups (BAK-6.3). Not while a shrink runs: that file may be the new one, just finished. If that
     * shrink fails, it calls this again.
     */
    dropGivenUpCopy(videoId: string): void {
      const v = ctx.db.get<{ status: string }>(
        `SELECT status FROM videos WHERE id = ? AND has_file = 0
           AND id IN (SELECT video_id FROM purged_files)`,
        videoId,
      );
      if (!v || v.status === 'processing') return;
      rmSync(ctx.paths.videoFile(videoId), { force: true });
      rmSync(ctx.paths.preview(videoId), { force: true });
    },

    /** Deletes items older than 30 days for good. Returns how many. */
    purgeExpired(): number {
      const n = now();
      const expired = ctx.db
        .all<TrashRow>('SELECT * FROM trash_items ORDER BY id')
        .filter((r) => isExpired(r.trashed_at, n));
      for (const item of expired) {
        if (ctx.db.get('SELECT 1 FROM trash_items WHERE id = ?', item.id)) purgeItem(item);
      }
      return expired.length;
    },

    emptyNow(): number {
      const all = ctx.db.all<TrashRow>(
        "SELECT * FROM trash_items ORDER BY kind = 'video' DESC, id",
      );
      let count = 0;
      for (const item of all) {
        if (ctx.db.get('SELECT 1 FROM trash_items WHERE id = ?', item.id)) {
          purgeItem(item);
          count++;
        }
      }
      return count;
    },
  };
  return service;
}

export type TrashService = ReturnType<typeof createTrashService>;
