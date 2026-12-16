// Resumable phone uploads (PHN-2, ADR 0011): create or resume, append chunks at a checked offset, import the
// finished file through the Inbox code (originals, duplicate by full hash, transcode, New view).
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { appendFile, rm, writeFile } from 'node:fs/promises';
import type { AppContext } from '../context.ts';
import { AppError, badRequest, errorMessage, notFound } from '../errors.ts';
import {
  checkChunk,
  MAX_CHUNK_BYTES,
  MAX_UPLOAD_BYTES,
  UPLOAD_EXPIRY_MS,
  UPLOAD_FORGET_MS,
  UPLOAD_ID,
  UPLOAD_SPACE_MARGIN,
  uploadFileName,
} from '../domain/uploads.ts';
import { FINGERPRINT } from '../../shared/fingerprint.ts';
import type { UploadInfo, UploadStatus } from '../../shared/types.ts';
import { quickHashFile, VIDEO_EXTENSIONS } from './inbox.ts';

interface UploadRow {
  id: string;
  file_name: string;
  size: number;
  quick_hash: string;
  status: UploadStatus;
  video_id: string | null;
  duplicate_of: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** A chunk that doesn't fit: the response carries the offset the Mac has (409). */
export class UploadConflict extends AppError {
  readonly offset: number;
  constructor(code: 'offset_mismatch' | 'busy', message: string, offset: number) {
    super(409, code, message);
    this.offset = offset;
  }
}

function newUploadId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

export function createUploadsService(ctx: AppContext) {
  /** Uploads with a chunk being written right now: a second request for one of them gets 409 busy. */
  const busy = new Set<string>();
  const now = () => ctx.adapters.clock.now();

  const row = (id: string) =>
    UPLOAD_ID.test(id)
      ? ctx.db.get<UploadRow>('SELECT * FROM uploads WHERE id = ?', id)
      : undefined;

  const stored = (r: UploadRow): number => {
    if (r.status !== 'uploading') return r.size;
    try {
      return statSync(ctx.paths.uploadPart(r.id)).size;
    } catch {
      return 0;
    }
  };

  const title = (videoId: string | null) =>
    videoId
      ? (ctx.db.get<{ title: string }>('SELECT title FROM videos WHERE id = ?', videoId)?.title ??
        null)
      : null;

  const info = (r: UploadRow): UploadInfo => ({
    id: r.id,
    name: r.file_name,
    size: r.size,
    offset: stored(r),
    status: r.status,
    videoId: r.video_id,
    videoTitle: title(r.video_id),
    duplicateOf:
      r.status === 'duplicate' ? { videoId: r.duplicate_of, title: title(r.duplicate_of) } : null,
    error: r.error,
    chunkSize: Math.min(ctx.config.uploadChunkBytes, MAX_CHUNK_BYTES),
  });

  function setStatus(
    id: string,
    p: Partial<Pick<UploadRow, 'status' | 'video_id' | 'duplicate_of' | 'error'>>,
  ) {
    const fields = Object.keys(p) as (keyof typeof p)[];
    ctx.db.run(
      `UPDATE uploads SET ${fields.map((f) => `${f} = ?, `).join('')}updated_at = ? WHERE id = ?`,
      ...fields.map((f) => p[f] ?? null),
      now().toISOString(),
      id,
    );
  }

  async function finish(r: UploadRow): Promise<void> {
    const part = ctx.paths.uploadPart(r.id);
    try {
      const quick = await quickHashFile(part);
      if (quick !== r.quick_hash)
        ctx.log.warn({ upload: r.id }, 'upload: fingerprint differs from the one the phone sent');
      const result = await ctx.services.inbox.importFileAs(part, {
        name: r.file_name,
        quickHash: quick,
      });
      if (result.kind === 'imported')
        setStatus(r.id, { status: 'imported', video_id: result.videoId });
      else setStatus(r.id, { status: 'duplicate', duplicate_of: result.duplicateOf });
      ctx.log.info({ upload: r.id, result: result.kind }, 'upload: finished');
    } catch (e) {
      setStatus(r.id, { status: 'failed', error: errorMessage(e) });
      await rm(part, { force: true });
      ctx.log.error({ upload: r.id, err: errorMessage(e) }, 'upload: import failed');
    }
  }

  const service = {
    /**
     * Starts an upload, or returns the unfinished one with the same size and fingerprint (resume after a reload).
     * A file whose fingerprint matches an earlier import isn't uploaded at all: it comes back as a duplicate.
     */
    async create(p: {
      name: string;
      size: number;
      quickHash: string;
      type?: string;
    }): Promise<UploadInfo> {
      if (!Number.isInteger(p.size) || p.size < 1) throw badRequest('The file is empty');
      if (p.size > MAX_UPLOAD_BYTES) throw badRequest('Files of up to 20 GB can be uploaded');
      if (!FINGERPRINT.test(p.quickHash)) throw badRequest('Invalid fingerprint');
      const name = uploadFileName(p.name, p.type, VIDEO_EXTENSIONS);
      const ts = now().toISOString();

      const dup = ctx.db.get<{ video_id: string | null; duplicate_of: string | null }>(
        'SELECT video_id, duplicate_of FROM originals WHERE quick_hash = ? AND size = ? ORDER BY id LIMIT 1',
        p.quickHash,
        p.size,
      );
      if (dup) {
        const id = newUploadId();
        ctx.db.run(
          "INSERT INTO uploads (id, file_name, size, quick_hash, status, duplicate_of, created_at, updated_at) VALUES (?, ?, ?, ?, 'duplicate', ?, ?, ?)",
          id,
          name,
          p.size,
          p.quickHash,
          dup.video_id ?? dup.duplicate_of,
          ts,
          ts,
        );
        return info(row(id)!);
      }

      const existing = ctx.db.get<UploadRow>(
        "SELECT * FROM uploads WHERE quick_hash = ? AND size = ? AND status = 'uploading' ORDER BY created_at DESC LIMIT 1",
        p.quickHash,
        p.size,
      );
      if (existing) {
        setStatus(existing.id, {}); // counts as progress for the 7-day expiry
        return info(row(existing.id)!);
      }

      mkdirSync(ctx.paths.uploads, { recursive: true });
      const free = await ctx.adapters.system.freeBytes(ctx.paths.uploads);
      if (free < p.size + UPLOAD_SPACE_MARGIN)
        throw new AppError(507, 'no_space', 'Not enough space on the Mac');
      const id = newUploadId();
      await writeFile(ctx.paths.uploadPart(id), new Uint8Array(0));
      ctx.db.run(
        "INSERT INTO uploads (id, file_name, size, quick_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'uploading', ?, ?)",
        id,
        name,
        p.size,
        p.quickHash,
        ts,
        ts,
      );
      ctx.log.info({ upload: id, size: p.size }, 'upload: started');
      return info(row(id)!);
    },

    get(id: string): UploadInfo {
      const r = row(id);
      if (!r) throw notFound('Upload');
      return info(r);
    },

    /** Appends one chunk at `offset`. The chunk is in memory, so it's stored whole or not at all. */
    async append(id: string, offset: number, chunk: Uint8Array): Promise<UploadInfo> {
      const r = row(id);
      if (!r) throw notFound('Upload');
      if (busy.has(id))
        throw new UploadConflict('busy', 'Another chunk of this upload is being stored', stored(r));
      const have = stored(r);
      if (r.status !== 'uploading')
        throw new UploadConflict('offset_mismatch', 'This upload is finished', have);
      const check = checkChunk(r.size, have, offset, chunk.byteLength);
      if (!check.ok) {
        if (check.error === 'offset_mismatch')
          throw new UploadConflict(
            'offset_mismatch',
            `The Mac has ${have} bytes of this file`,
            have,
          );
        throw badRequest(
          check.error === 'empty' ? 'Empty chunk' : 'The chunk goes past the end of the file',
        );
      }
      busy.add(id);
      try {
        await appendFile(ctx.paths.uploadPart(id), chunk);
        setStatus(id, {});
        if (check.complete) await finish(r);
      } finally {
        busy.delete(id);
      }
      return info(row(id)!);
    },

    async cancel(id: string): Promise<void> {
      const r = row(id);
      if (!r) throw notFound('Upload');
      if (busy.has(id)) throw new UploadConflict('busy', 'A chunk is being stored', stored(r));
      if (r.status === 'uploading') {
        await rm(ctx.paths.uploadPart(id), { force: true });
        ctx.db.run('DELETE FROM uploads WHERE id = ?', id);
      }
    },

    /** Deletes unfinished uploads idle for 7 days, forgets finished ones after 30, and removes stray part files. */
    async purgeStale(): Promise<number> {
      const t = now().getTime();
      const stale = ctx.db.all<UploadRow>(
        "SELECT * FROM uploads WHERE status = 'uploading' AND updated_at < ?",
        new Date(t - UPLOAD_EXPIRY_MS).toISOString(),
      );
      for (const r of stale) {
        if (busy.has(r.id)) continue;
        await rm(ctx.paths.uploadPart(r.id), { force: true });
        ctx.db.run('DELETE FROM uploads WHERE id = ?', r.id);
      }
      ctx.db.run(
        "DELETE FROM uploads WHERE status <> 'uploading' AND updated_at < ?",
        new Date(t - UPLOAD_FORGET_MS).toISOString(),
      );
      if (existsSync(ctx.paths.uploads)) {
        for (const f of readdirSync(ctx.paths.uploads)) {
          const m = /^([a-z0-9]{20})\.part$/.exec(f);
          const r = m ? row(m[1]!) : undefined;
          if (!r || r.status !== 'uploading')
            await rm(`${ctx.paths.uploads}/${f}`, { force: true });
        }
      }
      if (stale.length) ctx.log.info({ count: stale.length }, 'upload: expired unfinished uploads');
      return stale.length;
    },
  };
  return service;
}
