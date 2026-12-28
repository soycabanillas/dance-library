// App trash (CLP-4, LNK-5): whole videos or just a video file. Purged after 30 days or on "Empty now".
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { AppContext } from '../context.ts';
import { daysLeft, isExpired } from '../domain/trash.ts';
import { badRequest, conflict, errorMessage, notFound } from '../errors.ts';
import type { TrashItem } from '../../shared/types.ts';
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

  /** Whether it's the newest file of its video in the trash. By the date: a restore may have changed the numbers. */
  function isNewest(item: Pick<TrashRow, 'id' | 'video_id'>): boolean {
    const newest = ctx.db.get<{ id: number }>(
      "SELECT id FROM trash_items WHERE video_id = ? AND kind = 'file' ORDER BY trashed_at DESC, id DESC LIMIT 1",
      item.video_id,
    );
    return newest?.id === item.id;
  }

  /**
   * A restore before 1.5.0, or one that couldn't move the file, left the newest one of a video kept as a link only in
   * the video's own folder. Not while a shrink runs: the file there may be its new one.
   */
  function inVideoFolder(item: Pick<TrashRow, 'id' | 'video_id'>): boolean {
    const v = ctx.services.videos.get(item.video_id);
    if (!v || v.has_file || v.status === 'processing') return false;
    if (existsSync(join(ctx.paths.trashItemDir(item.id), 'video.mp4'))) return false;
    return isNewest(item) && existsSync(ctx.paths.videoFile(item.video_id));
  }

  /**
   * A restore over a trash that was still on this Mac also left the newest item's file in the video's own folder. Another
   * file there, by its size, isn't the item's.
   */
  function copyInVideoFolder(item: Pick<TrashRow, 'id' | 'video_id'>): boolean {
    const v = ctx.services.videos.get(item.video_id);
    if (!v || v.has_file || v.status === 'processing' || !isNewest(item)) return false;
    const size = (path: string) => statSync(path, { throwIfNoEntry: false })?.size;
    const mine = size(join(ctx.paths.trashItemDir(item.id), 'video.mp4'));
    return mine !== undefined && mine === size(ctx.paths.videoFile(item.video_id));
  }

  /** Where the files of an item wait while it's being deleted, each under its path in the library. */
  const asideDir = (itemId: number) => join(ctx.paths.work, `purge-${itemId}`);

  /** Moves files, and those inside folders, one by one: a file locked in Finder refuses it, as it refuses to be deleted. */
  function moveAside(itemId: number, paths: string[]): void {
    for (const path of paths) {
      const s = lstatSync(path, { throwIfNoEntry: false });
      if (!s) continue;
      if (s.isDirectory()) {
        moveAside(
          itemId,
          readdirSync(path).map((f) => join(path, f)),
        );
        continue;
      }
      const to = join(asideDir(itemId), relative(ctx.paths.root, path));
      mkdirSync(dirname(to), { recursive: true });
      renameSync(path, to);
    }
  }

  function putBack(itemId: number): void {
    const aside = asideDir(itemId);
    const back = (dir: string) => {
      for (const f of readdirSync(dir, { withFileTypes: true })) {
        const from = join(dir, f.name);
        if (f.isDirectory()) {
          back(from);
          continue;
        }
        const to = join(ctx.paths.root, relative(aside, from));
        if (existsSync(to)) continue;
        mkdirSync(dirname(to), { recursive: true });
        renameSync(from, to);
      }
    };
    try {
      if (existsSync(aside)) back(aside);
      rmSync(aside, { recursive: true, force: true });
    } catch (err) {
      // The next emptying tries again (`settleAside`).
      ctx.log.error({ err: errorMessage(err), trashItem: itemId }, 'trash: could not put back');
    }
  }

  /** What an emptying cut short left: it goes back to an item that is still in the trash, and otherwise it's deleted. */
  function settleAside(): void {
    if (!existsSync(ctx.paths.work)) return;
    for (const name of readdirSync(ctx.paths.work)) {
      const id = Number(/^purge-(\d+)$/.exec(name)?.[1] ?? NaN);
      if (Number.isNaN(id)) continue;
      if (ctx.db.get('SELECT 1 FROM trash_items WHERE id = ?', id)) putBack(id);
      else removeAll([asideDir(id)]);
    }
  }

  function removeAll(dirs: string[]): void {
    for (const dir of dirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        ctx.log.warn({ err: errorMessage(err), dir }, 'trash: could not delete a folder');
      }
    }
  }

  /** The files a given-up video may still have in its own folder (`dropGivenUpCopy`). */
  function givenUpCopy(videoId: string): string[] {
    const v = ctx.db.get<{ status: string }>(
      `SELECT status FROM videos WHERE id = ? AND has_file = 0
         AND id IN (SELECT video_id FROM purged_files)`,
      videoId,
    );
    if (!v || v.status === 'processing') return [];
    return [ctx.paths.videoFile(videoId), ctx.paths.preview(videoId)];
  }

  /** Deletes an item with all its files, or throws and leaves it whole (CLP-4.10). */
  function purgeItem(item: TrashRow): void {
    const videoId = item.video_id;
    const itemDirs =
      item.kind === 'file'
        ? [ctx.paths.trashItemDir(item.id)]
        : ctx.db
            .all<TrashRow>(
              "SELECT * FROM trash_items WHERE video_id = ? AND kind = 'file'",
              videoId,
            )
            .map((f) => ctx.paths.trashItemDir(f.id));
    const dirs = item.kind === 'file' ? itemDirs : [ctx.paths.videoDir(videoId), ...itemDirs];
    try {
      ctx.db.tx(() => {
        if (item.kind === 'video') {
          moveAside(item.id, dirs);
          ctx.db.run("DELETE FROM trash_items WHERE video_id = ? AND kind = 'file'", videoId);
          ctx.services.queue.cancelForVideo(videoId);
          ctx.db.run('DELETE FROM videos WHERE id = ?', videoId);
        } else {
          // Otherwise it would pass for the file of the video's next item.
          if (inVideoFolder(item) || copyInVideoFolder(item))
            moveAside(item.id, [ctx.paths.videoFile(videoId), ctx.paths.preview(videoId)]);
          moveAside(item.id, dirs);
          // Now the file is given up, and the backups lose it too (BAK-6.3). Not while the video has another one in the
          // trash, or when it's only missing its file (BAK-6.14).
          const givenUp = ctx.db.run(
            `INSERT OR IGNORE INTO purged_files (video_id, purged_at)
             SELECT id, ? FROM videos WHERE id = ? AND kind = 'linked' AND has_file = 0 AND file_missing = 0
               AND NOT EXISTS (SELECT 1 FROM trash_items WHERE video_id = videos.id AND kind = 'file' AND id <> ?)`,
            now().toISOString(),
            videoId,
            item.id,
          ).changes;
          if (givenUp) moveAside(item.id, givenUpCopy(videoId));
        }
        ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
      });
    } catch (e) {
      putBack(item.id);
      throw e;
    }
    removeAll([
      asideDir(item.id),
      ...dirs,
      ...(item.kind === 'video' ? [ctx.paths.workDir(videoId)] : []),
    ]);
    // Its video.json said that the file was in the trash.
    if (item.kind === 'file') ctx.services.sidecars.write(item.video_id);
    ctx.log.info(
      { trashItem: item.id, videoId: item.video_id, kind: item.kind },
      'purged from trash',
    );
  }

  /**
   * One that can't be deleted, such as a file locked in Finder, stays in the trash and doesn't keep the others there. But
   * the files of a deleted video that stays do stay with it: the backups would lose them too (CLP-4.10). So the videos go
   * first.
   */
  function purgeAll(items: TrashRow[]): number {
    let count = 0;
    const stay = new Set<string>();
    for (const item of [...items].sort(
      (a, b) => Number(b.kind === 'video') - Number(a.kind === 'video'),
    )) {
      if (item.kind === 'file' && stay.has(item.video_id)) continue;
      // It may have gone with its video.
      if (!ctx.db.get('SELECT 1 FROM trash_items WHERE id = ?', item.id)) continue;
      try {
        purgeItem(item);
        count++;
      } catch (err) {
        stay.add(item.video_id);
        ctx.log.error({ err: errorMessage(err), trashItem: item.id }, 'trash: could not delete');
      }
    }
    return count;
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

    /**
     * At every start: versions before 1.7.2 could give an item another size than its file's, and after a restore the
     * size is what tells the item's folder from another video's (BAK-6.3).
     */
    correctSizes(): void {
      for (const { id, size } of ctx.db.all<Pick<TrashRow, 'id' | 'size'>>(
        "SELECT id, size FROM trash_items WHERE kind = 'file'",
      )) {
        try {
          const file = statSync(join(ctx.paths.trashItemDir(id), 'video.mp4'), {
            throwIfNoEntry: false,
          });
          if (!file?.isFile() || file.size === size) continue;
          ctx.db.run('UPDATE trash_items SET size = ? WHERE id = ?', file.size, id);
          ctx.log.info({ trashItem: id, was: size, size: file.size }, 'trash: corrected a size');
        } catch (err) {
          ctx.log.warn({ err: errorMessage(err), trashItem: id }, 'trash: could not check a size');
        }
      }
    },

    /**
     * Whether the file of an item is still on this Mac (CLP-4.6): a restore may have brought the item back without it.
     * `untilEmptied`: emptying the trash is what gives the file up in the backups, so the item doesn't go by itself
     * (CLP-4.7). Not when the video has a file, nor when it's missing a newer one, which the backups keep (BAK-6.14).
     * `withDeletedVideo`: it goes with its deleted video, also after that one's 30 days.
     */
    fileState(
      item: Pick<TrashRow, 'id' | 'kind' | 'video_id'>,
    ): Pick<TrashItem, 'fileMissing' | 'untilEmptied' | 'withDeletedVideo'> {
      if (item.kind !== 'file' || existsSync(join(ctx.paths.trashItemDir(item.id), 'video.mp4')))
        return {};
      if (inVideoFolder(item)) return {};
      const v = ctx.services.videos.get(item.video_id);
      return {
        fileMissing: true,
        ...(v && !v.has_file && !v.file_missing
          ? {
              untilEmptied: true as const,
              ...(v.deleted_at ? { withDeletedVideo: true as const } : {}),
            }
          : {}),
      };
    },

    /**
     * After a restore: a file that came back to an item whose 30 days are over would go again at once (CLP-4.7). All the
     * files of its video start again together, so that the newest one stays the newest.
     */
    restartDays(): void {
      const n = now();
      const files = ctx.db.all<TrashRow>(
        "SELECT * FROM trash_items WHERE kind = 'file' ORDER BY trashed_at DESC, id DESC",
      );
      const back = files.filter(
        (f) => isExpired(f.trashed_at, n) && !service.fileState(f).fileMissing,
      );
      for (const id of new Set(back.map((f) => f.video_id))) {
        try {
          for (const [i, f] of files.filter((x) => x.video_id === id).entries())
            ctx.db.run(
              'UPDATE trash_items SET trashed_at = ? WHERE id = ?',
              new Date(n.getTime() - i).toISOString(),
              f.id,
            );
          ctx.services.sidecars.write(id);
        } catch (err) {
          // The library is restored (BAK-4.15).
          ctx.log.warn(
            { err: errorMessage(err), videoId: id },
            'trash: could not restart the days',
          );
        }
      }
    },

    /** Whether a video has a file in the trash that can be restored, and if not, one that isn't on this Mac. */
    fileOf(videoId: string): { hasTrashedFile: boolean; trashedFileMissing: boolean } {
      const states = ctx.db
        .all<TrashRow>("SELECT * FROM trash_items WHERE video_id = ? AND kind = 'file'", videoId)
        .map((item) => service.fileState(item));
      const hasTrashedFile = states.some((s) => !s.fileMissing);
      return {
        hasTrashedFile,
        trashedFileMissing: !hasTrashedFile && states.some((s) => s.untilEmptied),
      };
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
      const moved: string[] = [];
      try {
        mkdirSync(dest, { recursive: true });
        for (const name of ['video.mp4', 'preview.mp4']) {
          const src = join(ctx.paths.videoDir(id), name);
          if (!existsSync(src)) continue;
          renameSync(src, join(dest, name));
          moved.push(name);
        }
      } catch (e) {
        // Such as a file locked in Finder. An item without its file would stay for good (CLP-4.7).
        try {
          for (const name of moved)
            renameSync(join(dest, name), join(ctx.paths.videoDir(id), name));
          rmSync(dest, { recursive: true, force: true });
          ctx.db.run('DELETE FROM trash_items WHERE id = ?', itemId);
        } catch (err) {
          ctx.log.error({ err: errorMessage(err), trashItem: itemId }, 'trash: could not undo');
        }
        throw e;
      }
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
            ...service.fileState(r),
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
      if (service.fileState(item).fileMissing)
        throw conflict('The file of this item isn’t on this Mac, so it can’t be restored');
      const v = ctx.services.videos.get(item.video_id);
      const dir = ctx.paths.trashItemDir(item.id);
      if (v && !v.has_file) {
        moveAll(dir, ctx.paths.videoDir(item.video_id));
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
      rmSync(dir, { recursive: true, force: true });
      ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
    },

    /**
     * A restore may have left a copy of a given-up file in the video's own folder, from where it would never leave the
     * library nor its backups (BAK-6.3). Not while a shrink runs: that file may be the new one, just finished. If that
     * shrink fails, it calls this again.
     */
    dropGivenUpCopy(videoId: string): void {
      for (const path of givenUpCopy(videoId)) rmSync(path, { force: true });
    },

    /** Deletes items older than 30 days for good, except those that only "Empty now" deletes (CLP-4.7). Returns how many. */
    purgeExpired(): number {
      settleAside();
      const n = now();
      const expired = ctx.db
        .all<TrashRow>('SELECT * FROM trash_items ORDER BY id')
        .filter((r) => isExpired(r.trashed_at, n) && !service.fileState(r).untilEmptied);
      return purgeAll(expired);
    },

    emptyNow(): number {
      settleAside();
      return purgeAll(ctx.db.all<TrashRow>('SELECT * FROM trash_items ORDER BY id'));
    },
  };
  return service;
}

export type TrashService = ReturnType<typeof createTrashService>;
