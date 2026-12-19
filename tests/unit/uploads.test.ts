import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  blobFingerprint,
  FINGERPRINT_PART,
  fingerprintRanges,
  quickFingerprint,
} from '../../src/shared/fingerprint.ts';
import { checkChunk, parseUploadOffset, uploadFileName } from '../../src/server/domain/uploads.ts';
import { quickHashFile, VIDEO_EXTENSIONS } from '../../src/server/services/inbox.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const bytes = (n: number, seed = 1) => {
  const b = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    b[i] = x >>> 24;
  }
  return b;
};

describe('quick fingerprint', () => {
  it('PHN-2.12: is SHA-256 of the size, the first MiB and the last MiB (whole file up to 2 MiB)', async () => {
    expect(fingerprintRanges(10)).toEqual([[0, 10]]);
    expect(fingerprintRanges(2 * FINGERPRINT_PART)).toEqual([[0, 2 * FINGERPRINT_PART]]);
    const big = 5 * FINGERPRINT_PART + 3;
    expect(fingerprintRanges(big)).toEqual([
      [0, FINGERPRINT_PART],
      [big - FINGERPRINT_PART, big],
    ]);

    const data = bytes(big);
    const reads: [number, number][] = [];
    const got = await quickFingerprint(big, (s, e) => {
      reads.push([s, e]);
      return Promise.resolve(data.slice(s, e));
    });
    expect(reads).toEqual(fingerprintRanges(big));
    const expected = createHash('sha256')
      .update(`dance-library-fingerprint-v1:${big}\n`)
      .update(data.slice(0, FINGERPRINT_PART))
      .update(data.slice(big - FINGERPRINT_PART))
      .digest('hex');
    expect(got).toBe(expected);
    // A change in the middle isn't seen (that's what the full hash after uploading is for)…
    const middle = data.slice();
    middle[2 * FINGERPRINT_PART] = (middle[2 * FINGERPRINT_PART]! + 1) % 256;
    expect(await blobFingerprint(new Blob([middle]))).toBe(got);
    // …but the size, the start and the end are.
    expect(await blobFingerprint(new Blob([data.slice(0, big - 1)]))).not.toBe(got);
    const start = data.slice();
    start[0] = (start[0]! + 1) % 256;
    expect(await blobFingerprint(new Blob([start]))).not.toBe(got);
  });

  it('PHN-2.12, PHN-2.14: the phone (Blob) and the Mac (file on disk) compute the same value', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-fp-'));
    dirs.push(dir);
    for (const n of [1, 1000, 2 * FINGERPRINT_PART, 2 * FINGERPRINT_PART + 1, 3_456_789]) {
      const data = bytes(n, n);
      const f = join(dir, `f${n}`);
      writeFileSync(f, data);
      expect(await quickHashFile(f), String(n)).toBe(await blobFingerprint(new Blob([data])));
    }
  });
});

describe('upload rules', () => {
  it('PHN-2.17: keeps a safe file name with a video extension', () => {
    const name = (raw: string, type?: string) => uploadFileName(raw, type, VIDEO_EXTENSIONS);
    expect(name('IMG_1234.MOV', 'video/quicktime')).toBe('IMG_1234.MOV');
    expect(name('../../etc/passwd')).toBe('passwd.mp4');
    expect(name('C:\\Users\\me\\clip.mp4')).toBe('clip.mp4');
    expect(name('trim.ABCD', 'video/quicktime')).toBe('trim.ABCD.mov');
    expect(name('', 'video/mp4')).toBe('Phone video.mp4');
    expect(name('.mov')).toBe('mov.mp4');
    expect(name('   ', 'video/quicktime')).toBe('Phone video.mov');
    expect(name('a\u0000b\nc.mp4')).toBe('abc.mp4');
    expect(name('...hidden.mp4')).toBe('hidden.mp4');
    const long = name(`${'x'.repeat(300)}.mp4`);
    expect(long.length).toBe(180);
    expect(long.endsWith('.mp4')).toBe(true);
  });

  it("PHN-2.17: a name without a video extension gets .mov for QuickTime, .mp4 for MP4 and for a type it doesn't know", () => {
    const name = (raw: string, type?: string) => uploadFileName(raw, type, VIDEO_EXTENSIONS);
    expect(name('Social', 'video/quicktime')).toBe('Social.mov');
    expect(name('Social', 'video/mp4')).toBe('Social.mp4');
    expect(name('Social', 'application/octet-stream')).toBe('Social.mp4');
    expect(name('Social', 'video/x-unknown')).toBe('Social.mp4');
    expect(name('Social.m4v', 'video/quicktime')).toBe('Social.m4v');
  });

  it('PHN-2.21, PHN-2.22, PHN-2.23: reads Upload-Offset and checks each chunk against what the Mac has', () => {
    expect(parseUploadOffset('0')).toBe(0);
    expect(parseUploadOffset(' 8388608 ')).toBe(8388608);
    for (const bad of [undefined, '', '-1', '1.5', 'abc', '1e3'])
      expect(parseUploadOffset(bad)).toBeNull();
    expect(checkChunk(100, 40, 40, 30)).toEqual({ ok: true, complete: false });
    expect(checkChunk(100, 40, 40, 60)).toEqual({ ok: true, complete: true });
    expect(checkChunk(100, 40, 0, 30)).toEqual({ ok: false, error: 'offset_mismatch' });
    expect(checkChunk(100, 40, 70, 30)).toEqual({ ok: false, error: 'offset_mismatch' });
    expect(checkChunk(100, 40, 40, 61)).toEqual({ ok: false, error: 'past_end' });
    expect(checkChunk(100, 40, 40, 0)).toEqual({ ok: false, error: 'empty' });
  });
});
