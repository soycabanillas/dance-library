// Inbox folder import (ADD-5), originals kept until confirmed (ADD-6), duplicate warning by content hash (ADD-7).
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { copyFile, open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { AppContext } from '../context.ts';
import { conflict, errorMessage, notFound } from '../errors.ts';
import { newVideoId } from '../paths.ts';
import {
  destination,
  isRemovable,
  missingFor,
  samePlace,
  type Destination,
} from '../domain/originals.ts';
import { fileStem } from '../domain/text.ts';
import type { Original } from '../../shared/types.ts';
import type { TranscodePayload } from './processing.ts';
import type { VideoRow } from './video-rows.ts';
import { quickFingerprint } from '../../shared/fingerprint.ts';

export const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.m4v',
  '.3gp',
  '.mkv',
  '.webm',
  '.avi',
  '.mts',
  '.hevc',
]);
/** How long a file that couldn't be taken in waits for its next try (ADD-5.8): every try reads it whole. */
const RETRY_MS = 5 * 60_000;
const PARTIAL = /\.(part|crdownload|download|tmp)$/i;

export function isImportable(name: string): boolean {
  if (name.startsWith('.') || PARTIAL.test(name)) return false;
  return VIDEO_EXTENSIONS.has(extname(name).toLowerCase());
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

/** Quick fingerprint of a file on disk (PHN-2): the same value the phone computes before uploading. */
export async function quickHashFile(path: string): Promise<string> {
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    return await quickFingerprint(size, async (start, end) => {
      const buf = Buffer.alloc(end - start);
      let at = 0;
      while (at < buf.length) {
        const { bytesRead } = await fh.read(buf, at, buf.length - at, start + at);
        if (bytesRead === 0) break;
        at += bytesRead;
      }
      return new Uint8Array(buf.buffer, buf.byteOffset, at);
    });
  } finally {
    await fh.close();
  }
}

/** Result of one import: the video it went into (new, or one without its file), or a duplicate (ADD-5.4, ADD-7). */
export type ImportResult =
  { kind: 'imported'; videoId: string } | { kind: 'duplicate'; duplicateOf: string | null };

async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    await copyFile(from, to);
    await unlink(from);
  }
}

/** Whether both paths lead to one file. Names that look like the same place aren't on a disk that tells capitals apart. */
function isSameFile(a: string, b: string): boolean {
  try {
    const [x, y] = [statSync(a), statSync(b)];
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

interface OriginalRow {
  id: number;
  path: string;
  file_name: string;
  size: number;
  hash: string;
  video_id: string | null;
  duplicate_of: string | null;
  created_at: string;
  removed_at: string | null;
}

export function createInboxService(ctx: AppContext) {
  /** Sizes seen on the previous scan; a file is imported once its size is stable across two scans. */
  const lastSizes = new Map<string, number>();
  /** Files that couldn't be taken in: their size then, and when that was. */
  const failures = new Map<string, { size: number; at: number }>();
  let scanning = false;
  let timer: NodeJS.Timeout | null = null;

  /** `dir/name`, or with a number when there's already a file, or the place is `taken` in another way. */
  function uniquePath(dir: string, name: string, taken = (_path: string) => false): string {
    let p = join(dir, name);
    let i = 1;
    while (existsSync(p) || taken(p)) {
      const ext = extname(name);
      p = join(dir, `${fileStem(name)} (${i++})${ext}`);
    }
    return p;
  }

  /** The originals that weren't removed and have this place, also one whose file isn't there, as after a restore (ADD-6.5). */
  function listedAt(path: string): Pick<OriginalRow, 'id' | 'path'>[] {
    return ctx.db
      .all<Pick<OriginalRow, 'id' | 'path'>>(
        'SELECT id, path FROM originals WHERE removed_at IS NULL',
      )
      .filter((o) => samePlace(o.path, path));
  }

  /** Where the file with this content belongs, going by every time it was imported. */
  function destinationOf(hash: string): Destination<VideoRow> {
    const ids = [
      ...new Set(
        ctx.db
          .all<Pick<OriginalRow, 'video_id' | 'duplicate_of'>>(
            'SELECT video_id, duplicate_of FROM originals WHERE hash = ? ORDER BY id',
            hash,
          )
          .flatMap((r) => [r.video_id, r.duplicate_of]),
      ),
    ].filter((id) => id !== null);
    const videos = ids
      .map((id) => ctx.services.videos.get(id))
      .filter((v) => v !== undefined)
      .map((video) => ({
        video,
        hasJob: !!ctx.db.get(
          "SELECT 1 FROM jobs WHERE video_id = ? AND status IN ('queued', 'running', 'paused')",
          video.id,
        ),
      }));
    // Not every local video without its file has lost it: a cut that failed leaves one that never had any.
    const clip = videos.length
      ? null
      : (ids
          .map((id) =>
            ctx.db.get<VideoRow>(
              "SELECT * FROM videos WHERE parent_id = ? AND kind = 'local' AND has_file = 0 AND file_missing = 1",
              id,
            ),
          )
          .find((v) => v !== undefined) ?? null);
    return destination({ ids, videos, clip });
  }

  /** Whether a file of the original's size is where it should be. Its content is only read before it's used. */
  function sameSize(o: Pick<OriginalRow, 'path' | 'size'>): boolean {
    try {
      return statSync(o.path).size === o.size;
    } catch {
      return false; // not there, or in a folder the app can't enter
    }
  }

  /**
   * Shrinks an original into the video it belongs to, or into a new one, and returns that video's ID. `record` writes the
   * original's row. All of it happens or nothing does (ADD-5.8, ADD-6.6). A video that lost its file keeps everything
   * else (ADD-5.4).
   */
  function shrinkInto(
    to: Destination<VideoRow>,
    file: { name: string; path: string },
    record: (videoId: string) => void,
  ): string {
    const back = to.kind === 'back' ? to.video.id : null;
    const videoId = back ?? newVideoId();
    try {
      ctx.db.tx(() => {
        if (!back)
          ctx.services.videos.create(
            {
              kind: 'local',
              status: 'processing',
              title: fileStem(file.name),
              source_site: 'file',
            },
            videoId,
          );
        record(videoId);
        // The file takes the place of a job that failed, which can't be retried any more.
        if (back) ctx.db.run("DELETE FROM jobs WHERE video_id = ? AND status = 'error'", back);
        ctx.services.queue.enqueue('transcode', videoId, {
          input: file.path,
          deleteInput: false,
        } satisfies TranscodePayload);
        // Not `patch`: a rollback wouldn't undo the video.json that it writes, which doesn't have the status anyway.
        if (back)
          ctx.db.run("UPDATE videos SET status = 'processing', error = NULL WHERE id = ?", back);
      });
    } catch (e) {
      // The new video's folder, with only its video.json.
      if (!back) rmSync(ctx.paths.videoDir(videoId), { recursive: true, force: true });
      throw e;
    }
    return videoId;
  }

  /**
   * Imports one file into the library (ADD-5…7), or records it as a duplicate. `name` is the file name to keep
   * (an upload's part file has its own name); `quickHash` skips recomputing the fingerprint (PHN-2).
   */
  async function importFileAs(
    path: string,
    opts: { name?: string; quickHash?: string } = {},
  ): Promise<ImportResult> {
    const name = opts.name ?? basename(path);
    const size = statSync(path).size;
    const hash = await sha256File(path);
    const quick = opts.quickHash ?? (await quickHashFile(path));
    const ts = ctx.adapters.clock.now().toISOString();
    mkdirSync(ctx.paths.originals, { recursive: true });
    const dest = uniquePath(ctx.paths.originals, name, (p) => listedAt(p).length > 0);
    await moveFile(path, dest);
    try {
      // Nothing waits from here on, so two copies that arrive together can't both go into the same video.
      const to = destinationOf(hash);
      const record = (videoId: string | null, duplicateOf: string | null) =>
        ctx.db.run(
          'INSERT INTO originals (path, file_name, size, hash, quick_hash, video_id, duplicate_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          dest,
          name,
          size,
          hash,
          quick,
          videoId,
          duplicateOf,
          ts,
        );
      if (to.kind === 'duplicate') {
        record(null, to.id);
        ctx.log.info({ file: name }, 'inbox: duplicate file');
        return { kind: 'duplicate', duplicateOf: to.id };
      }
      const videoId = shrinkInto(to, { name, path: dest }, (id) => record(id, null));
      ctx.log.info(
        { file: name, videoId },
        to.kind === 'back' ? 'inbox: a video gets its file back' : 'inbox: imported',
      );
      return { kind: 'imported', videoId };
    } catch (e) {
      // It may be the only copy: it goes back where it was, to be tried again (ADD-5.8). Nothing here needs the database,
      // which may be what failed.
      await moveFile(dest, uniquePath(dirname(path), basename(path))).catch((err: unknown) =>
        ctx.log.error(
          { file: name, err: errorMessage(err) },
          'inbox: the file is still in Originals',
        ),
      );
      throw e;
    }
  }

  /** Imports one file; returns the ID of its video, or null when it is a duplicate (ADD-7). */
  async function importFile(path: string): Promise<string | null> {
    const r = await importFileAs(path);
    return r.kind === 'imported' ? r.videoId : null;
  }

  const service = {
    importFile,
    importFileAs,

    /**
     * The video that a file on a phone is a duplicate of, by its quick fingerprint; null when the file has to be
     * uploaded: it's new, or a video is missing it (PHN-2.12, PHN-2.27).
     */
    duplicateByQuickHash(quickHash: string, size: number): { videoId: string | null } | null {
      const found = ctx.db
        .all<{ hash: string }>(
          'SELECT hash FROM originals WHERE quick_hash = ? AND size = ? GROUP BY hash ORDER BY MIN(id)',
          quickHash,
          size,
        )
        .map((r) => destinationOf(r.hash));
      const [first] = found;
      if (first?.kind !== 'duplicate' || found.some((d) => d.kind !== 'duplicate')) return null;
      return { videoId: first.id };
    },

    /** "Use this file" (ADD-6.4): what putting this original in the Inbox again would do. Returns its video's ID. */
    async useOriginal(id: number): Promise<string> {
      const find = () =>
        ctx.db.get<OriginalRow>('SELECT * FROM originals WHERE id = ? AND removed_at IS NULL', id);
      const row = find();
      if (!row) throw notFound('Original');
      // Another file may have taken its place in Originals, which a backup doesn't have.
      if (!sameSize(row) || (await sha256File(row.path)) !== row.hash)
        throw conflict('This original is no longer in the Originals folder');
      // Nothing waits from here on, so a second click finds the video busy.
      const to = destinationOf(row.hash);
      if (!find() || !missingFor(to)) throw conflict('No video is missing this file any more');
      const videoId = shrinkInto(to, { name: row.file_name, path: row.path }, (videoId) => {
        if (row.video_id === videoId) return;
        // The videos it had before stay on record, as an original already removed: a clip cut from one of them may
        // still need this file (ADD-6.3).
        ctx.db.run(
          `INSERT INTO originals (path, file_name, size, hash, quick_hash, video_id, duplicate_of, created_at, removed_at)
           SELECT path, file_name, size, hash, quick_hash, video_id, duplicate_of, created_at, ? FROM originals WHERE id = ?`,
          ctx.adapters.clock.now().toISOString(),
          id,
        );
        ctx.db.run(
          'UPDATE originals SET video_id = ?, duplicate_of = NULL WHERE id = ?',
          videoId,
          id,
        );
      });
      ctx.log.info({ file: row.file_name, videoId }, 'inbox: original used for its video');
      return videoId;
    },

    /**
     * Fills in the quick fingerprint of originals imported before phase 3 whose file is still in Originals
     * (PHN-2), so the phone's duplicate check finds them. Returns how many were filled in.
     */
    async backfillQuickHashes(): Promise<number> {
      const rows = ctx.db.all<{ id: number; path: string }>(
        'SELECT id, path FROM originals WHERE quick_hash IS NULL AND removed_at IS NULL ORDER BY id',
      );
      let n = 0;
      for (const r of rows) {
        if (!existsSync(r.path)) continue;
        try {
          ctx.db.run(
            'UPDATE originals SET quick_hash = ? WHERE id = ?',
            await quickHashFile(r.path),
            r.id,
          );
          n++;
        } catch (e) {
          ctx.log.warn({ err: errorMessage(e) }, 'inbox: fingerprint failed');
        }
      }
      return n;
    },

    /** One scan of the Inbox folder. Call twice (stable size) to import a file. */
    async scanOnce(): Promise<number> {
      if (scanning) return 0;
      scanning = true;
      let imported = 0;
      try {
        const dir = ctx.services.settings.inboxPath();
        if (dir === ctx.paths.defaultInbox) mkdirSync(dir, { recursive: true });
        if (!existsSync(dir)) return 0;
        const present = new Set<string>();
        for (const name of readdirSync(dir)) {
          if (!isImportable(name)) continue;
          const p = join(dir, name);
          let size: number;
          try {
            const st = statSync(p);
            if (!st.isFile()) continue;
            size = st.size;
          } catch {
            continue;
          }
          present.add(p);
          const failed = failures.get(p);
          if (failed?.size === size) {
            const waited = ctx.adapters.clock.now().getTime() - failed.at;
            if (waited >= 0 && waited < RETRY_MS) continue;
          }
          const prev = lastSizes.get(p);
          if (size > 0 && prev === size) {
            lastSizes.delete(p);
            try {
              await importFile(p);
              failures.delete(p);
              imported++;
            } catch (e) {
              failures.set(p, { size, at: ctx.adapters.clock.now().getTime() });
              ctx.log.error({ file: name, err: errorMessage(e) }, 'inbox: import failed');
            }
          } else {
            lastSizes.set(p, size);
          }
        }
        for (const seen of [lastSizes, failures])
          for (const p of seen.keys()) if (!present.has(p)) seen.delete(p);
      } finally {
        scanning = false;
      }
      return imported;
    },

    start(intervalMs: number): void {
      if (timer) return;
      const tick = () => {
        service
          .scanOnce()
          .catch((e: unknown) => ctx.log.error({ err: errorMessage(e) }, 'inbox scan failed'));
      };
      timer = setInterval(tick, intervalMs);
      tick();
    },

    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
    },

    /**
     * The originals that weren't removed, newest first. One can be removed when its video has its file or was deleted
     * for good, unless a clip cut from that one has no file (ADD-6.2, ADD-6.3).
     */
    originals(): Original[] {
      const rows = ctx.db.all<OriginalRow>(
        'SELECT * FROM originals WHERE removed_at IS NULL ORDER BY id DESC',
      );
      return rows.map((r) => {
        const to = destinationOf(r.hash);
        const missing = missingFor(to);
        let video = to.kind === 'back' || to.kind === 'duplicate' ? to.video : null;
        // Of several videos with their file, its own.
        if (to.kind === 'duplicate' && video?.has_file && r.video_id)
          video = ctx.services.videos.get(r.video_id) ?? video;
        const own = r.video_id !== null && (video === null || video.id === r.video_id);
        const duplicateOf = own ? null : (video?.id ?? r.duplicate_of ?? r.video_id);
        return {
          id: r.id,
          fileName: r.file_name,
          size: r.size,
          videoId: own ? r.video_id : null,
          videoTitle: own ? (video?.title ?? null) : null,
          videoStatus: (missing ?? video)?.status ?? null,
          duplicateOf,
          duplicateTitle: own ? null : (video?.title ?? null),
          createdAt: r.created_at,
          removable: isRemovable(to),
          missing: missing && { videoId: missing.id, title: missing.title },
          usable: missing !== null && sameSize(r),
          inTrash: !!(missing ?? video)?.deleted_at,
        };
      });
    },

    /** "Confirm & remove originals" (ADD-6): the removable ones go to the Mac Trash. */
    async removeOriginals(ids: number[] | 'all'): Promise<number> {
      const candidates = service
        .originals()
        .filter((o) => o.removable && (ids === 'all' || ids.includes(o.id)));
      let removed = 0;
      for (const o of candidates) {
        const row = ctx.db.get<OriginalRow>('SELECT * FROM originals WHERE id = ?', o.id);
        if (!row) continue;
        // Versions before 1.6.0 could give two originals the same place: the file goes with the last one.
        const shared = listedAt(row.path).some(
          (o) => o.id !== row.id && isSameFile(o.path, row.path),
        );
        if (!shared && existsSync(row.path)) await ctx.adapters.trash.trash([row.path]);
        ctx.db.run(
          'UPDATE originals SET removed_at = ? WHERE id = ?',
          ctx.adapters.clock.now().toISOString(),
          o.id,
        );
        removed++;
      }
      return removed;
    },
  };
  return service;
}

export type InboxService = ReturnType<typeof createInboxService>;
