// App trash (CLP-4, LNK-5): whole videos or just a video file. Purged after 30 days or on "Empty now".
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppContext } from '../context.ts';
import { daysLeft, isExpired } from '../domain/trash.ts';
import { AppError, badRequest, conflict, errorMessage, notFound } from '../errors.ts';
import type { TrashFile, TrashItem } from '../../shared/types.ts';
import { autoPreviewWindow, type MediaInfo } from '../domain/shrink.ts';
import { newVideoId } from '../paths.ts';
import type { PreviewPayload } from './processing.ts';
import { compare } from './drive-copy.ts';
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

/** What the tools say of a file that they could read, and that is no video. */
const NO_VIDEO = /Invalid data found|moov atom not found|No video stream found|No length found/;

export function createTrashService(ctx: AppContext) {
  /** The folders whose file is being added to the library, and by how many clicks: "Empty now" leaves them alone. */
  const adding = new Map<number, number>();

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

  /** The files of a video in the trash, the newest first. By the date: a restore may have changed the numbers. */
  function filesOf(videoId: string): TrashRow[] {
    return ctx.db.all<TrashRow>(
      "SELECT * FROM trash_items WHERE video_id = ? AND kind = 'file' ORDER BY trashed_at DESC, id DESC",
      videoId,
    );
  }

  const hasOwnFile = (item: Pick<TrashRow, 'id'>) =>
    existsSync(join(ctx.paths.trashItemDir(item.id), 'video.mp4'));

  /**
   * The item without its file whose file lies in the video's own folder: the one with its size (BAK-4.22). When no item has
   * that size, which a version before 1.7.2 could have wrong, the newest one.
   */
  function ownerInVideoFolder(videoId: string): TrashRow | undefined {
    const size = statSync(ctx.paths.videoFile(videoId), { throwIfNoEntry: false })?.size;
    if (size === undefined) return undefined;
    const items = filesOf(videoId);
    const sameSize = items.filter((t) => t.size === size);
    return (sameSize.length > 0 ? sameSize : items.slice(0, 1)).find((t) => !hasOwnFile(t));
  }

  /**
   * A restore before 1.5.0, or one that couldn't move the file, left the one of a video kept as a link only in the video's
   * own folder. Not while a shrink runs: the file there may be its new one.
   */
  function inVideoFolder(item: Pick<TrashRow, 'id' | 'video_id'>): boolean {
    const v = ctx.services.videos.get(item.video_id);
    if (!v || v.has_file || v.status === 'processing') return false;
    return ownerInVideoFolder(item.video_id)?.id === item.id;
  }

  /**
   * A restore over a trash that was still on this Mac also left a copy of an item's file in the video's own folder. Another
   * file there, by its size, isn't the item's, nor is one that an item without its file waits for.
   */
  function copyInVideoFolder(item: Pick<TrashRow, 'id' | 'video_id'>): boolean {
    const v = ctx.services.videos.get(item.video_id);
    if (!v || v.has_file || v.status === 'processing') return false;
    if (ownerInVideoFolder(item.video_id)) return false;
    const size = (path: string) => statSync(path, { throwIfNoEntry: false })?.size;
    const mine = size(join(ctx.paths.trashItemDir(item.id), 'video.mp4'));
    return mine !== undefined && mine === size(ctx.paths.videoFile(item.video_id));
  }

  /**
   * Throws when one of these files or folders, or anything inside them, can't be deleted: a file or folder locked in
   * Finder (EPERM), or a folder that nothing may be taken from. A file that is only read-only can be.
   */
  function requireDeletable(paths: string[]): void {
    for (const path of paths) {
      const s = lstatSync(path, { throwIfNoEntry: false });
      if (!s) continue;
      // Nothing can be taken from a locked folder.
      accessSync(dirname(path), constants.W_OK);
      if (s.isSymbolicLink()) continue;
      const folder = s.isDirectory();
      try {
        accessSync(path, constants.W_OK);
      } catch (e) {
        if (folder || (e as NodeJS.ErrnoException).code === 'EPERM') throw e;
      }
      if (folder) requireDeletable(readdirSync(path).map((f) => join(path, f)));
    }
  }

  /** Restoring another file would lose one of the two: the one the video has, or this one when the other arrives (CLP-4.9). */
  function hasOrGetsFile(v: VideoRow): boolean {
    return Boolean(v.has_file) || getsFile(v);
  }

  /**
   * Whether a new file of the video is on its way, also when it's there and its pictures are still being made. Its jobs
   * say it, not the video's status: that one stays as it was when a failed download waits again after a retry, and may say
   * 'processing' with no job left until the app settles it (SHR-4.4).
   */
  function getsFile(v: VideoRow): boolean {
    return !!ctx.db.get(
      "SELECT 1 FROM jobs WHERE video_id = ? AND type IN ('download','transcode') AND status IN ('queued','running','paused')",
      v.id,
    );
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

  /**
   * Deletes an item with all its files, or throws and leaves it whole (CLP-4.10): nothing is touched before every file is
   * known to be deletable. The database goes first, so that an item never stays without the files it had.
   */
  function purgeItem(item: TrashRow): void {
    const videoId = item.video_id;
    const gone: string[] = [];
    ctx.db.tx(() => {
      if (item.kind === 'video') {
        const files = ctx.db.all<TrashRow>(
          "SELECT * FROM trash_items WHERE video_id = ? AND kind = 'file'",
          videoId,
        );
        gone.push(
          ctx.paths.videoDir(videoId),
          ...files.map((f) => ctx.paths.trashItemDir(f.id)),
          ctx.paths.workDir(videoId),
        );
        ctx.db.run("DELETE FROM trash_items WHERE video_id = ? AND kind = 'file'", videoId);
        ctx.services.queue.cancelForVideo(videoId);
        ctx.db.run('DELETE FROM videos WHERE id = ?', videoId);
      } else {
        gone.push(ctx.paths.trashItemDir(item.id));
        // Otherwise it would pass for the file of the video's next item.
        if (inVideoFolder(item) || copyInVideoFolder(item))
          gone.push(ctx.paths.videoFile(videoId), ctx.paths.preview(videoId));
        // Now the file is given up, and the backups lose it too (BAK-6.3). Not while the video has another one in the trash,
        // or when it's only missing its file (BAK-6.14).
        const givenUp = ctx.db.run(
          `INSERT OR IGNORE INTO purged_files (video_id, purged_at)
           SELECT id, ? FROM videos WHERE id = ? AND kind = 'linked' AND has_file = 0 AND file_missing = 0
             AND NOT EXISTS (SELECT 1 FROM trash_items WHERE video_id = videos.id AND kind = 'file' AND id <> ?)`,
          now().toISOString(),
          videoId,
          item.id,
        ).changes;
        if (givenUp) gone.push(...givenUpCopy(videoId));
      }
      ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
      requireDeletable(gone);
    });
    for (const path of gone) {
      try {
        rmSync(path, { recursive: true, force: true });
      } catch (err) {
        ctx.log.warn({ err: errorMessage(err), path }, 'trash: could not delete a file');
      }
    }
    if (item.kind === 'file') {
      try {
        // Its video.json said that the file was in the trash.
        ctx.services.sidecars.write(videoId);
      } catch (err) {
        ctx.log.warn({ err: errorMessage(err), videoId }, 'trash: could not write video.json');
      }
    }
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
        if (item.kind === 'video') stay.add(item.video_id);
        ctx.log.error({ err: errorMessage(err), trashItem: item.id }, 'trash: could not delete');
      }
    }
    // A paused cut goes away with its original, and leaves its unfinished part (CLP-2.3).
    if (count > 0) ctx.services.processing.finishStopped();
    return count;
  }

  const service = {
    /** An item's number whose folder isn't taken by what is left of the trash of a database that was lost. */
    freeItemId(): number {
      const last =
        ctx.db.get<{ id: number | null }>('SELECT MAX(id) AS id FROM trash_items')?.id ?? 0;
      return Math.max(last, ...service.folders()) + 1;
    },

    /** The numbers that have a folder in the trash, also those of no item. */
    folders(): number[] {
      if (!existsSync(ctx.paths.trash)) return [];
      return readdirSync(ctx.paths.trash)
        .filter((d) => /^\d+$/.test(d))
        .map(Number);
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
     * The item that a file which a restore found belongs to, for a video with its file in the trash (BAK-4.22): one with its
     * size, or one whose size isn't known. An item that has its file already only if it's the same one, as far as both can be
     * read. Another file of the video gets an item of its own, from now on.
     */
    itemForFile(videoId: string, path: string, size: number): { id: number; created: boolean } {
      const items = filesOf(videoId);
      const own =
        items.find((t) => t.size === size && !hasOwnFile(t)) ??
        items.find(
          (t) =>
            t.size === size &&
            compare(path, join(ctx.paths.trashItemDir(t.id), 'video.mp4')) !== false,
        ) ??
        items.find((t) => t.size === 0 && !hasOwnFile(t));
      if (own) {
        if (own.size !== size)
          ctx.db.run('UPDATE trash_items SET size = ? WHERE id = ?', size, own.id);
        return { id: own.id, created: false };
      }
      const id = ctx.db.run(
        "INSERT INTO trash_items (id, kind, video_id, title, reason, size, trashed_at) VALUES (?, 'file', ?, ?, 'link-only', ?, ?)",
        service.freeItemId(),
        videoId,
        ctx.services.videos.require(videoId).title,
        size,
        now().toISOString(),
      ).lastInsertRowid;
      return { id, created: true };
    },

    /**
     * After a restore: the drive's copy of a file that its item has already leaves the video's own folder (BAK-4.22). The next
     * backup would write it over another file of the video, on a drive that may have the only copy.
     */
    dropCopyInVideoFolder(videoId: string): void {
      const v = ctx.services.videos.get(videoId);
      const file = ctx.paths.videoFile(videoId);
      if (!v || v.has_file || !existsSync(file)) return;
      const same = filesOf(videoId).some(
        (t) => compare(file, join(ctx.paths.trashItemDir(t.id), 'video.mp4')) === true,
      );
      if (!same) return;
      rmSync(file, { force: true });
      rmSync(ctx.paths.preview(videoId), { force: true });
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
     * After a restore: a deleted video, or a file that came back to its item, would go again at once when its 30 days are
     * over (CLP-4.7). All the files of a video start again together, so that the newest one stays the newest.
     * `filesOf`: only the files of this video, whose download failed after their 30 days (CLP-4.9).
     */
    restartDays(filesOf?: string): void {
      const n = now();
      const items = ctx.db.all<TrashRow>(
        'SELECT * FROM trash_items ORDER BY trashed_at DESC, id DESC',
      );
      const over = items.filter(
        (t) =>
          (filesOf === undefined || (t.video_id === filesOf && t.kind === 'file')) &&
          isExpired(t.trashed_at, n) &&
          !service.fileState(t).fileMissing,
      );
      const restart = (t: TrashRow, at: string) =>
        ctx.db.run('UPDATE trash_items SET trashed_at = ? WHERE id = ?', at, t.id);
      for (const id of new Set(over.map((t) => t.video_id))) {
        try {
          const video = over.find((t) => t.video_id === id && t.kind === 'video');
          if (video) {
            restart(video, n.toISOString());
            // A rebuild from the video.json files takes the date from here.
            ctx.db.run('UPDATE videos SET deleted_at = ? WHERE id = ?', n.toISOString(), id);
          }
          if (over.some((t) => t.video_id === id && t.kind === 'file'))
            for (const [i, f] of items
              .filter((t) => t.video_id === id && t.kind === 'file')
              .entries())
              restart(f, new Date(n.getTime() - i).toISOString());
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

    /** Whether a video has a file in the trash that can be restored now, and if it has none, one that isn't on this Mac. */
    fileOf(videoId: string): { hasTrashedFile: boolean; trashedFileMissing: boolean } {
      const states = ctx.db
        .all<TrashRow>("SELECT * FROM trash_items WHERE video_id = ? AND kind = 'file'", videoId)
        .map((item) => service.fileState(item));
      const here = states.some((s) => !s.fileMissing);
      const v = ctx.services.videos.get(videoId);
      return {
        hasTrashedFile: here && !(v && hasOrGetsFile(v)),
        trashedFileMissing: !here && states.some((s) => s.untilEmptied),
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
      if (ctx.services.processing.usesFile(id))
        throw new AppError(409, 'file_in_use', 'The app is still working with this video’s file');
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
          const state = service.fileState(r);
          const taken = r.kind === 'file' && !state.fileMissing && v && hasOrGetsFile(v);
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
            ...state,
            ...(taken ? { videoHasFile: true as const } : {}),
            ...(taken && getsFile(v) ? { videoGetsFile: true as const } : {}),
          };
        });
    },

    restore(itemId: number): void {
      const item = requireItem(itemId);
      if (item.kind === 'video') {
        ctx.db.run('UPDATE videos SET deleted_at = NULL WHERE id = ?', item.video_id);
        ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
        ctx.services.videos.touch([item.video_id]);
        // The work it had when it was deleted may be over.
        ctx.services.processing.finishStopped();
        return;
      }
      if (service.fileState(item).fileMissing)
        throw conflict('The file of this item isn’t on this Mac, so it can’t be restored');
      const v = ctx.services.videos.get(item.video_id);
      if (v && hasOrGetsFile(v))
        throw conflict(
          'The video has another file, or is getting one: keep it as a link only first',
        );
      if (!inVideoFolder(item)) {
        try {
          service.takeFromVideoFolder(item.video_id);
        } catch (e) {
          throw conflict(errorMessage(e));
        }
      }
      const dir = ctx.paths.trashItemDir(item.id);
      let failed = 0;
      if (v) {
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
        // A download that failed would write over the file if it was tried again.
        failed = ctx.db.run(
          "DELETE FROM jobs WHERE video_id = ? AND type IN ('download', 'transcode') AND status = 'error'",
          item.video_id,
        ).changes;
        if (!preview) ctx.services.queue.enqueue('preview', item.video_id);
      }
      rmSync(dir, { recursive: true, force: true });
      ctx.db.run('DELETE FROM trash_items WHERE id = ?', item.id);
      // What that download left for another try.
      if (failed) rmSync(ctx.paths.workDir(item.video_id), { recursive: true, force: true });
    },

    /**
     * Before a video without a file gets one: an item's own file may lie in the video's folder (`ownerInVideoFolder`),
     * where the new one would be written over it, and goes to its place in the trash. Throws when it can't be moved
     * (CLP-4.11). Whatever the video's status: a shrink asks before it writes its file.
     */
    takeFromVideoFolder(videoId: string): void {
      const v = ctx.services.videos.get(videoId);
      const file = ctx.paths.videoFile(videoId);
      if (!v || v.has_file || !existsSync(file)) return;
      const item = ownerInVideoFolder(videoId);
      if (!item) return;
      const dir = ctx.paths.trashItemDir(item.id);
      const dest = join(dir, 'video.mp4');
      try {
        mkdirSync(dir, { recursive: true });
        renameSync(file, dest);
      } catch (e) {
        throw new Error(
          `The video’s folder has a file of the Trash that can’t be moved: ${errorMessage(e)}`,
          { cause: e },
        );
      }
      // It may be another file than the item's row says, and after a restore its size is what tells it from another video's.
      const { size } = statSync(dest);
      if (size !== item.size)
        ctx.db.run('UPDATE trash_items SET size = ? WHERE id = ?', size, item.id);
      try {
        const preview = ctx.paths.preview(videoId);
        if (existsSync(preview)) renameSync(preview, join(dir, 'preview.mp4'));
      } catch (err) {
        // A new one is made when the file is restored.
        ctx.log.warn(
          { err: errorMessage(err), trashItem: item.id },
          'trash: could not move a preview',
        );
      }
    },

    /**
     * A restore may have left a copy of a given-up file in the video's own folder, from where it would never leave the
     * library nor its backups (BAK-6.3). Not while a shrink runs: that file may be the new one, just finished. If that
     * shrink fails, it calls this again.
     */
    dropGivenUpCopy(videoId: string): void {
      for (const path of givenUpCopy(videoId)) rmSync(path, { force: true });
    },

    /**
     * Deletes items older than 30 days for good, except those that only "Empty now" deletes (CLP-4.7) and the files of a
     * video whose new one is still on its way: it may never arrive (CLP-4.9). Returns how many.
     */
    purgeExpired(): number {
      const n = now();
      const expired = ctx.db.all<TrashRow>('SELECT * FROM trash_items ORDER BY id').filter((r) => {
        if (!isExpired(r.trashed_at, n) || service.fileState(r).untilEmptied) return false;
        const v = r.kind === 'file' ? ctx.services.videos.get(r.video_id) : undefined;
        return !(v && getsFile(v));
      });
      return purgeAll(expired);
    },

    /**
     * Deletes every item, and these of the files that no item has (CLP-4.14): the ones that the question counted. One left
     * there since then may be an only copy that nobody was asked about.
     */
    emptyNow(files: number[] = []): number {
      let left: TrashFile[] = [];
      try {
        if (files.length > 0)
          left = service.leftFiles().filter((f) => files.includes(f.id) && !adding.has(f.id));
      } catch (err) {
        // The trash's folder can't be read: that keeps no item, as a deleted video's files are elsewhere.
        ctx.log.error(
          { err: errorMessage(err) },
          'trash: could not list the files without an item',
        );
      }
      let count = purgeAll(ctx.db.all<TrashRow>('SELECT * FROM trash_items ORDER BY id'));
      for (const { id } of left) {
        const dir = ctx.paths.trashItemDir(id);
        try {
          requireDeletable([dir]);
          rmSync(dir, { recursive: true, force: true });
          count++;
          ctx.log.info({ folder: id }, 'purged from trash: a file without an item');
        } catch (err) {
          ctx.log.error({ err: errorMessage(err), folder: id }, 'trash: could not delete');
        }
      }
      return count;
    },

    /**
     * The video files in the trash's folder that no item has, the newest first (CLP-4.12). Read from the disk each time:
     * nothing about them is stored that could stop being true (ADR 0017).
     */
    leftFiles(): TrashFile[] {
      const taken = new Set(
        ctx.db
          .all<{ id: number }>("SELECT id FROM trash_items WHERE kind = 'file'")
          .map((t) => t.id),
      );
      const files: TrashFile[] = [];
      for (const id of service.folders()) {
        if (taken.has(id)) continue;
        try {
          const file = statSync(join(ctx.paths.trashItemDir(id), 'video.mp4'));
          if (file.isFile()) files.push({ id, size: file.size, date: file.mtime.toISOString() });
        } catch {
          // There's no file, or the folder can't be opened.
        }
      }
      return files.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    },

    /** Whether a restore would still take this library: it has no videos, also none in the trash (CLP-4.15). */
    libraryEmpty(): boolean {
      return ctx.db.all('SELECT 1 FROM videos LIMIT 1').length === 0;
    },

    /**
     * "Add to the library" (CLP-4.13): such a file becomes a new video as it is, and only its pictures are made. Returns
     * the video's ID. When it can't, the file stays where it is, and the error's code says why: the page has the words.
     */
    async addLeftFile(folder: number, title: string): Promise<string> {
      const find = () => service.leftFiles().find((f) => f.id === folder);
      if (!find()) throw notFound('File');
      const dir = ctx.paths.trashItemDir(folder);
      const from = join(dir, 'video.mp4');
      let info: MediaInfo;
      adding.set(folder, (adding.get(folder) ?? 0) + 1);
      try {
        info = await ctx.adapters.media.probe(from);
        // Its pictures couldn't be made.
        if (info.durationMs <= 0) throw new Error('No length found');
      } catch (e) {
        // Another click added it while it was read.
        if (!find()) throw notFound('File');
        const reason = errorMessage(e);
        ctx.log.warn({ err: reason, folder }, 'trash: this file could not be read as a video');
        // Any other reason, such as a tool that doesn't start, says nothing about the file, which may be an only copy.
        throw new AppError(409, NO_VIDEO.test(reason) ? 'not_a_video' : 'not_read', reason);
      } finally {
        const others = adding.get(folder)! - 1;
        if (others) adding.set(folder, others);
        else adding.delete(folder);
      }
      // Nothing waits from here on: another click may have added it meanwhile.
      const file = find();
      if (!file) throw notFound('File');
      const id = newVideoId();
      const preview = autoPreviewWindow(info.durationMs);
      try {
        // The video goes first: cut short here, the file is still in the trash, and shows there.
        ctx.services.videos.create(
          {
            kind: 'local',
            status: 'ready',
            title,
            source_site: 'file',
            has_file: 1,
            width: info.width,
            height: info.height,
            fps: info.fps,
            duration_ms: info.durationMs,
            file_size: file.size,
            preview_start_ms: preview.startMs,
            preview_duration_ms: preview.durationMs,
          },
          id,
        );
        mkdirSync(ctx.paths.videoDir(id), { recursive: true });
        renameSync(from, ctx.paths.videoFile(id));
      } catch (e) {
        ctx.db.run('DELETE FROM videos WHERE id = ?', id);
        rmSync(ctx.paths.videoDir(id), { recursive: true, force: true });
        throw new AppError(409, 'not_moved', errorMessage(e));
      }
      ctx.services.queue.enqueue('preview', id, {
        thumb: true,
        preview: true,
      } satisfies PreviewPayload);
      try {
        // Its old preview.
        rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        ctx.log.warn({ err: errorMessage(err), folder }, 'trash: could not delete a folder');
      }
      ctx.log.info({ folder, videoId: id }, 'trash: a file without an item was added');
      return id;
    },
  };
  return service;
}

export type TrashService = ReturnType<typeof createTrashService>;
