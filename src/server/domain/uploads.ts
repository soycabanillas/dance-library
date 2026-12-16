// Pure rules of phone uploads (PHN-2, ADR 0011).
import { extname } from 'node:path';

export const MAX_UPLOAD_BYTES = 20 * 1024 ** 3;
/** Kept free on the library's disk beyond the upload itself. */
export const UPLOAD_SPACE_MARGIN = 2 * 1024 ** 3;
export const MAX_CHUNK_BYTES = 16 * 1024 * 1024;
/** Unfinished uploads are deleted after this long without progress. */
export const UPLOAD_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
/** Finished uploads are forgotten after this long (their videos stay, of course). */
export const UPLOAD_FORGET_MS = 30 * 24 * 60 * 60 * 1000;

export const UPLOAD_ID = /^[a-z0-9]{20}$/;

const TYPE_EXTENSIONS: Record<string, string> = {
  'video/quicktime': '.mov',
  'video/mp4': '.mp4',
  'video/x-m4v': '.m4v',
  'video/3gpp': '.3gp',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
};

/**
 * The file name kept for an upload: the last path segment, without control characters, at most 180 characters,
 * ending in a video extension of the Inbox list (one from the MIME type is added when missing).
 */
export function uploadFileName(
  raw: string,
  type: string | undefined,
  videoExtensions: ReadonlySet<string>,
): string {
  let name = raw.split(/[/\\]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  name = name.replace(/^\.+/, '');
  let ext = extname(name).toLowerCase();
  if (!videoExtensions.has(ext)) {
    ext = TYPE_EXTENSIONS[(type ?? '').toLowerCase()] ?? '.mp4';
    name = `${name || 'Phone video'}${ext}`;
  }
  if (name.length > 180) {
    const stem = name.slice(0, name.length - ext.length).slice(0, 180 - ext.length);
    name = `${stem}${ext}`;
  }
  if (name === ext) name = `Phone video${ext}`;
  return name;
}

/** Parses the `Upload-Offset` header: a non-negative integer, or null. */
export function parseUploadOffset(v: string | string[] | undefined): number | null {
  const s = Array.isArray(v) ? v[0] : v;
  if (s === undefined || !/^\d{1,15}$/.test(s.trim())) return null;
  return Number(s.trim());
}

export type ChunkCheck =
  { ok: true; complete: boolean } | { ok: false; error: 'offset_mismatch' | 'past_end' | 'empty' };

/** Whether a chunk of `length` bytes at `offset` may be appended to an upload of `size` holding `stored` bytes. */
export function checkChunk(
  size: number,
  stored: number,
  offset: number,
  length: number,
): ChunkCheck {
  if (offset !== stored) return { ok: false, error: 'offset_mismatch' };
  if (length === 0) return { ok: false, error: 'empty' };
  if (stored + length > size) return { ok: false, error: 'past_end' };
  return { ok: true, complete: stored + length === size };
}
