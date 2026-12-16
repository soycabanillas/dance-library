// Small image downloads (collection thumbnails, COL-4). No cookies: thumbnail links are public or pre-signed.
import { writeFile } from 'node:fs/promises';
import type { ImageFetcher } from './types.ts';

const MAX_BYTES = 5 * 1024 * 1024;

export class HttpImageFetcher implements ImageFetcher {
  async fetch(url: string, destFile: string, signal?: AbortSignal): Promise<void> {
    const u = new URL(url);
    if (u.protocol !== 'https:') throw new Error('Only https images are fetched');
    const timeout = AbortSignal.timeout(15_000);
    const res = await fetch(u, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { accept: 'image/*' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`Image request failed (${res.status})`);
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('image/')) throw new Error(`Not an image (${type || 'no type'})`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_BYTES) throw new Error('Image is too large');
    await writeFile(destFile, body);
  }
}
