// Quick fingerprint of a video file (PHN-2, ADD-7, ADR 0011): SHA-256 of the size, the first MiB and the last MiB
// (the whole file when it's 2 MiB or less). The phone computes it before uploading and the Mac for every import,
// with this same code (Web Crypto exists in browsers and in Node). Reading 2 MiB is fast even for a 4 GB file.

export const FINGERPRINT_PART = 1024 * 1024;

/** Byte ranges [start, end) that the fingerprint reads, in order. */
export function fingerprintRanges(size: number): [number, number][] {
  if (size <= 2 * FINGERPRINT_PART) return [[0, size]];
  return [
    [0, FINGERPRINT_PART],
    [size - FINGERPRINT_PART, size],
  ];
}

/** Reads `end - start` bytes at `start`. */
export type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

export async function quickFingerprint(size: number, read: ReadRange): Promise<string> {
  const head = new TextEncoder().encode(`dance-library-fingerprint-v1:${size}\n`);
  const parts: Uint8Array[] = [head];
  let total = head.byteLength;
  for (const [start, end] of fingerprintRanges(size)) {
    const bytes = await read(start, end);
    if (bytes.byteLength !== end - start) throw new Error('Could not read the whole file');
    parts.push(bytes);
    total += bytes.byteLength;
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  const digest = await crypto.subtle.digest('SHA-256', all);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Fingerprint of a browser `Blob`/`File` (also works in Node, where Blob exists too). */
export function blobFingerprint(blob: Blob): Promise<string> {
  return quickFingerprint(
    blob.size,
    async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()),
  );
}

export const FINGERPRINT = /^[0-9a-f]{64}$/;
