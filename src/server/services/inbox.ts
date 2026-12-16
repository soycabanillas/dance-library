// Inbox folder import (ADD-5), originals kept until confirmed (ADD-6), duplicate warning by content hash (ADD-7).
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { copyFile, open, rename, unlink } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { AppContext } from '../context.ts';
import { errorMessage } from '../errors.ts';
import { fileStem } from '../domain/text.ts';
import type { Original, VideoStatus } from '../../shared/types.ts';
import type { TranscodePayload } from './processing.ts';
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

/** Result of one import: a new video, or a duplicate of an earlier import (ADD-7). */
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
  let scanning = false;
  let timer: NodeJS.Timeout | null = null;

  function uniquePath(dir: string, name: string): string {
    let p = join(dir, name);
    let i = 1;
    while (existsSync(p)) {
      const ext = extname(name);
      p = join(dir, `${fileStem(name)} (${i++})${ext}`);
    }
    return p;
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
    const dup = ctx.db.get<{ video_id: string | null; duplicate_of: string | null }>(
      'SELECT video_id, duplicate_of FROM originals WHERE hash = ? ORDER BY id LIMIT 1',
      hash,
    );
    const dest = uniquePath(ctx.paths.originals, name);
    await moveFile(path, dest);
    if (dup) {
      const duplicateOf = dup.video_id ?? dup.duplicate_of;
      ctx.db.run(
        'INSERT INTO originals (path, file_name, size, hash, quick_hash, video_id, duplicate_of, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
        dest,
        name,
        size,
        hash,
        quick,
        duplicateOf,
        ts,
      );
      ctx.log.info({ file: name }, 'inbox: duplicate file');
      return { kind: 'duplicate', duplicateOf };
    }
    const id = ctx.services.videos.create({
      kind: 'local',
      status: 'processing',
      title: fileStem(name),
      source_site: 'file',
    });
    ctx.db.run(
      'INSERT INTO originals (path, file_name, size, hash, quick_hash, video_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      dest,
      name,
      size,
      hash,
      quick,
      id,
      ts,
    );
    ctx.services.queue.enqueue('transcode', id, {
      input: dest,
      deleteInput: false,
    } satisfies TranscodePayload);
    ctx.log.info({ file: name, videoId: id }, 'inbox: imported');
    return { kind: 'imported', videoId: id };
  }

  /** Imports one file; returns the new video ID, or null when it is a duplicate (ADD-7). */
  async function importFile(path: string): Promise<string | null> {
    const r = await importFileAs(path);
    return r.kind === 'imported' ? r.videoId : null;
  }

  const service = {
    importFile,
    importFileAs,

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
          const prev = lastSizes.get(p);
          if (size > 0 && prev === size) {
            lastSizes.delete(p);
            try {
              await importFile(p);
              imported++;
            } catch (e) {
              ctx.log.error({ file: name, err: errorMessage(e) }, 'inbox: import failed');
            }
          } else {
            lastSizes.set(p, size);
          }
        }
        for (const p of lastSizes.keys()) if (!present.has(p)) lastSizes.delete(p);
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

    originals(): Original[] {
      const rows = ctx.db.all<
        OriginalRow & {
          v_title: string | null;
          v_status: VideoStatus | null;
          v_has_file: number | null;
          d_title: string | null;
        }
      >(
        `SELECT o.*, v.title AS v_title, v.status AS v_status, v.has_file AS v_has_file, d.title AS d_title
         FROM originals o LEFT JOIN videos v ON v.id = o.video_id LEFT JOIN videos d ON d.id = o.duplicate_of
         WHERE o.removed_at IS NULL ORDER BY o.id DESC`,
      );
      return rows.map((r) => ({
        id: r.id,
        fileName: r.file_name,
        size: r.size,
        videoId: r.video_id,
        videoTitle: r.v_title,
        videoStatus: r.v_status,
        duplicateOf: r.duplicate_of,
        duplicateTitle: r.d_title,
        createdAt: r.created_at,
        removable:
          r.video_id === null ||
          r.v_status === null ||
          r.v_has_file === 1 ||
          r.v_status === 'ready',
      }));
    },

    /** "Confirm & remove originals" (ADD-6): ready or duplicate originals go to the Mac Trash. */
    async removeOriginals(ids: number[] | 'all'): Promise<number> {
      const candidates = service
        .originals()
        .filter((o) => o.removable && (ids === 'all' || ids.includes(o.id)));
      let removed = 0;
      for (const o of candidates) {
        const row = ctx.db.get<OriginalRow>('SELECT * FROM originals WHERE id = ?', o.id);
        if (!row) continue;
        if (existsSync(row.path)) await ctx.adapters.trash.trash([row.path]);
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
