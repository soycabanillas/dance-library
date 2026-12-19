import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import type { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import { blobFingerprint } from '../../src/shared/fingerprint.ts';
import type { Original, UploadInfo, VideoDetail, VideoPage } from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';

const open: Harness[] = [];
async function harness(opts: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness({ startQueue: true, ...opts });
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** A generated phone video, as the phone's picker would hand it over. */
async function phoneVideo(h: Harness, name: string, seconds = 2) {
  const path = join(h.base, name);
  await makeTestVideo(path, { seconds, width: 640, height: 360, tag: name });
  return phoneCopy(path);
}

/** The bytes of a file already on the Mac, as if the same video were picked on the phone. */
async function phoneCopy(path: string) {
  const data = new Uint8Array(readFileSync(path));
  return { path, data, quickHash: await blobFingerprint(new Blob([data])) };
}

const original = (h: Harness, name: string) => join(h.ctx.paths.originals, name);

async function patch(h: Harness, id: string, offset: number | string, chunk: Uint8Array) {
  const app = await h.app();
  const res = await app.inject({
    method: 'PATCH',
    url: `/api/uploads/${id}`,
    headers: {
      host: 'localhost:4747',
      'content-type': 'application/offset+octet-stream',
      'upload-offset': String(offset),
    },
    payload: Buffer.from(chunk),
  });
  return { status: res.statusCode, body: JSON.parse(res.body) as UploadInfo & { error?: string } };
}

async function sendAll(h: Harness, id: string, data: Uint8Array, from = 0, chunk = 64 * 1024) {
  let last: UploadInfo | null = null;
  for (let at = from; at < data.length; at += chunk) {
    const r = await patch(h, id, at, data.subarray(at, Math.min(at + chunk, data.length)));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    last = r.body;
  }
  return last!;
}

describe('phone upload', () => {
  it('PHN-2.7, PHN-2.15, PHN-2.20, PHN-2.24, PHN-2.25: a chunked upload is imported like an Inbox file: original kept, shrunk, in the New view', async () => {
    const h = await harness();
    const v = await phoneVideo(h, 'IMG_0420.MOV');
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'IMG_0420.MOV',
      size: v.data.length,
      quickHash: v.quickHash,
      type: 'video/quicktime',
    });
    expect(up).toMatchObject({
      status: 'uploading',
      offset: 0,
      size: v.data.length,
      name: 'IMG_0420.MOV',
      chunkSize: 8 * 1024 * 1024,
    });
    const done = await sendAll(h, up.id, v.data);
    expect(done).toMatchObject({
      status: 'imported',
      offset: v.data.length,
      videoTitle: 'IMG_0420',
    });
    expect(await h.api<UploadInfo>('GET', `/api/uploads/${up.id}`)).toEqual(done);

    await h.drain();
    const video = await h.api<VideoDetail>('GET', `/api/videos/${done.videoId}`);
    expect(video).toMatchObject({ title: 'IMG_0420', status: 'ready', sourceSite: 'file' });
    const fresh = await h.api<VideoPage>('GET', '/api/videos?view=new');
    expect(fresh.items.map((i) => i.id)).toContain(done.videoId);
    const { originals } = await h.api<{ originals: Original[] }>('GET', '/api/originals');
    expect(originals).toHaveLength(1);
    expect(originals[0]).toMatchObject({ fileName: 'IMG_0420.MOV', videoId: done.videoId });
    expect(readdirSync(h.ctx.paths.originals)).toEqual(['IMG_0420.MOV']);
    expect(readFileSync(join(h.ctx.paths.originals, 'IMG_0420.MOV'))).toEqual(Buffer.from(v.data));
    expect(readdirSync(h.ctx.paths.uploads)).toEqual([]);
  });

  it('PHN-2.11, PHN-2.20, PHN-2.21: a connection cut mid-chunk stores nothing of that chunk; the upload continues from the Mac’s offset', async () => {
    const h = await harness();
    const v = await phoneVideo(h, 'cut.mp4');
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'cut.mp4',
      size: v.data.length,
      quickHash: v.quickHash,
    });
    const first = 40_000;
    expect((await patch(h, up.id, 0, v.data.subarray(0, first))).status).toBe(200);

    // The Wi-Fi drops halfway through the next chunk: a real socket sends half the body, then closes.
    const app = await h.app();
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const chunk = v.data.subarray(first, first + 50_000);
    await new Promise<void>((resolve) => {
      const s = connect(port, '127.0.0.1', () => {
        s.write(
          `PATCH /api/uploads/${up.id} HTTP/1.1\r\nHost: localhost:${port}\r\n` +
            `Content-Type: application/offset+octet-stream\r\nUpload-Offset: ${first}\r\n` +
            `Content-Length: ${chunk.length}\r\n\r\n`,
        );
        s.write(chunk.subarray(0, 20_000), () => setTimeout(() => s.destroy(), 50));
      });
      s.on('close', () => resolve());
      s.on('error', () => resolve());
    });
    await new Promise((r) => setTimeout(r, 100));

    const after = await h.api<UploadInfo>('GET', `/api/uploads/${up.id}`);
    expect(after).toMatchObject({ status: 'uploading', offset: first });
    // Picking the same file again after a reload finds the same upload.
    const again = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'cut.mp4',
      size: v.data.length,
      quickHash: v.quickHash,
    });
    expect(again).toMatchObject({ id: up.id, offset: first });
    const done = await sendAll(h, up.id, v.data, first);
    expect(done.status).toBe('imported');
    expect(readFileSync(join(h.ctx.paths.originals, 'cut.mp4'))).toEqual(Buffer.from(v.data));
  });

  it('PHN-2.21, PHN-2.22, PHN-2.23, PHN-2.26: wrong offsets, chunks past the end and unknown uploads are refused, telling the offset', async () => {
    const h = await harness();
    const v = await phoneVideo(h, 'offsets.mp4');
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'offsets.mp4',
      size: v.data.length,
      quickHash: v.quickHash,
    });
    expect((await patch(h, up.id, 0, v.data.subarray(0, 1000))).status).toBe(200);
    // A retry of the chunk the Mac already has, and a chunk that skips ahead.
    for (const off of [0, 500, 2000]) {
      const r = await patch(h, up.id, off, v.data.subarray(off, off + 1000));
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({ error: 'offset_mismatch', offset: 1000 });
    }
    const past = await patch(h, up.id, 1000, new Uint8Array(v.data.length));
    expect(past.status).toBe(400);
    expect((await patch(h, up.id, 1000, new Uint8Array(0))).status).toBe(400);
    expect((await patch(h, up.id, 'x', v.data.subarray(1000, 2000))).status).toBe(400);
    expect((await patch(h, 'aaaaaaaaaaaaaaaaaaaa', 0, v.data.subarray(0, 10))).status).toBe(404);
    expect((await patch(h, '..%2F..%2Fetc', 0, v.data.subarray(0, 10))).status).toBe(404);

    // Two copies of the same chunk at once (a retry racing the original): one is stored, the other is refused.
    const chunk = v.data.subarray(
      1000,
      1000 + 2 * 1024 * 1024 > v.data.length ? v.data.length - 1 : 3000,
    );
    const [a, b] = await Promise.all([patch(h, up.id, 1000, chunk), patch(h, up.id, 1000, chunk)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a.body, b.body].find((x) => x.error)?.error).toMatch(/^(busy|offset_mismatch)$/);
    const now = await h.api<UploadInfo>('GET', `/api/uploads/${up.id}`);
    expect(now.offset).toBe(1000 + chunk.length);
    const done = await sendAll(h, up.id, v.data, now.offset);
    expect(done.status).toBe('imported');
    // A finished upload takes no more chunks.
    const late = await patch(h, up.id, 0, v.data.subarray(0, 10));
    expect(late).toMatchObject({ status: 409, body: { offset: v.data.length } });
  });

  it('PHN-2.12, PHN-2.14, PHN-2.20, PHN-2.25, ADD-7: a video already in the library is reported before uploading, with its title', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Already here');
    const copy = await phoneCopy(original(h, 'Already here.mp4'));
    const dup = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'IMG_9999.MOV',
      size: copy.data.length,
      quickHash: copy.quickHash,
    });
    expect(dup).toMatchObject({
      status: 'duplicate',
      duplicateOf: { videoId: id, title: 'Already here' },
    });
    expect(existsSync(h.ctx.paths.uploadPart(dup.id))).toBe(false);
    expect(await h.api<UploadInfo>('GET', `/api/uploads/${dup.id}`)).toEqual(dup);
  });

  it('PHN-2.13, PHN-2.14, PHN-2.24, ADD-7: without a fingerprint match, the full hash after uploading still finds the duplicate', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Old import');
    // An original imported before phase 3 whose file was already removed: no quick fingerprint on record.
    h.ctx.db.run("UPDATE originals SET quick_hash = NULL, removed_at = '2026-01-01T00:00:00.000Z'");
    expect(await h.ctx.services.inbox.backfillQuickHashes()).toBe(0);
    const copy = await phoneCopy(original(h, 'Old import.mp4'));
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'copy.mp4',
      size: copy.data.length,
      quickHash: copy.quickHash,
    });
    expect(up.status).toBe('uploading');
    const done = await sendAll(h, up.id, copy.data);
    expect(done).toMatchObject({
      status: 'duplicate',
      duplicateOf: { videoId: id, title: 'Old import' },
    });
    await h.drain();
    expect((await h.api<VideoPage>('GET', '/api/videos')).total).toBe(1);
  });

  it('PHN-2.14: originals imported before phase 3 get their fingerprint when the app starts', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Before phase 3');
    h.ctx.db.run('UPDATE originals SET quick_hash = NULL');
    expect(await h.ctx.services.inbox.backfillQuickHashes()).toBe(1);
    const copy = await phoneCopy(original(h, 'Before phase 3.mp4'));
    const dup = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'x.mov',
      size: copy.data.length,
      quickHash: copy.quickHash,
    });
    expect(dup.duplicateOf?.videoId).toBe(id);
  });

  it('PHN-2.16, PHN-2.18: refuses empty, huge or badly fingerprinted files, and uploads that would fill the Mac', async () => {
    const h = await harness();
    const q = 'a'.repeat(64);
    await h.api('POST', '/api/uploads', { name: 'a.mp4', size: 0, quickHash: q }, 400);
    await h.api('POST', '/api/uploads', { name: 'a.mp4', size: 21 * 1024 ** 3, quickHash: q }, 400);
    await h.api('POST', '/api/uploads', { name: 'a.mp4', size: 10, quickHash: 'nope' }, 400);
    h.system.free = 3 * 1024 ** 3;
    const full = await h.api<{ message: string }>(
      'POST',
      '/api/uploads',
      { name: 'big.mov', size: 2 * 1024 ** 3, quickHash: q },
      507,
    );
    expect(full.message).toBe('Not enough space on the Mac');
    const ok = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'small.mov',
      size: 512 * 1024 ** 2,
      quickHash: q,
    });
    expect(ok.status).toBe('uploading');
  });

  it('PHN-2.19, PHN-2.25, PHN-2.26: cancel deletes the partial file; unfinished uploads expire after 7 days without progress', async () => {
    const h = await harness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    const v = await phoneVideo(h, 'expire.mp4');
    const mk = (name: string, quickHash: string) =>
      h.api<UploadInfo>('POST', '/api/uploads', { name, size: v.data.length, quickHash });
    const a = await mk('a.mp4', v.quickHash);
    await patch(h, a.id, 0, v.data.subarray(0, 1000));
    const b = await mk('b.mp4', 'b'.repeat(64));
    await h.api('DELETE', `/api/uploads/${b.id}`);
    expect(existsSync(h.ctx.paths.uploadPart(b.id))).toBe(false);
    await h.api('GET', `/api/uploads/${b.id}`, undefined, 404);

    clock.advanceMs(6 * 24 * 3600 * 1000);
    await patch(h, a.id, 1000, v.data.subarray(1000, 2000)); // progress resets the 7 days
    clock.advanceMs(6 * 24 * 3600 * 1000);
    expect(await h.ctx.services.uploads.purgeStale()).toBe(0);
    expect((await h.api<UploadInfo>('GET', `/api/uploads/${a.id}`)).offset).toBe(2000);
    clock.advanceMs(2 * 24 * 3600 * 1000);
    expect(await h.ctx.services.uploads.purgeStale()).toBe(1);
    await h.api('GET', `/api/uploads/${a.id}`, undefined, 404);
    expect(readdirSync(h.ctx.paths.uploads)).toEqual([]);
  });

  it('PHN-2.13: an upload the full hash finds in the library is recorded as a duplicate original, as for the Inbox', async () => {
    const h = await harness();
    const id = await importTestVideo(h, 'Old import');
    h.ctx.db.run("UPDATE originals SET quick_hash = NULL, removed_at = '2026-01-01T00:00:00.000Z'");
    const copy = await phoneCopy(original(h, 'Old import.mp4'));
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'copy.mp4',
      size: copy.data.length,
      quickHash: copy.quickHash,
    });
    await sendAll(h, up.id, copy.data);
    const list = (await h.api<{ originals: Original[] }>('GET', '/api/originals')).originals;
    expect(list.filter((o) => o.duplicateOf === id)).toEqual([
      expect.objectContaining({ videoId: null, duplicateOf: id, duplicateTitle: 'Old import' }),
    ]);
  });

  it('PHN-2.14: when the app starts, it fingerprints older originals still in Originals/ by itself', async () => {
    const h = await harness();
    await importTestVideo(h, 'Before phase 3');
    h.ctx.db.run('UPDATE originals SET quick_hash = NULL');
    h.ctx.startBackground();
    await vi.waitFor(
      () =>
        expect(
          h.ctx.db.get<{ n: number }>(
            'SELECT COUNT(*) AS n FROM originals WHERE quick_hash IS NULL',
          )?.n,
        ).toBe(0),
      { timeout: 5000 },
    );
  });

  it('PHN-2.19: the app deletes uploads left 7 days without progress by itself, when it starts', async () => {
    const h = await harness({ clock: 'fake' });
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'left.mp4',
      size: 10,
      quickHash: 'd'.repeat(64),
    });
    await patch(h, up.id, 0, new Uint8Array(5));
    (h.clock as FakeClock).advanceMs(8 * 24 * 3600 * 1000);
    h.ctx.startBackground();
    // The purge deletes the file, then the row: wait for both, or the 404 below could see the row.
    const left = () =>
      existsSync(h.ctx.paths.uploadPart(up.id)) ||
      h.ctx.db.get('SELECT id FROM uploads WHERE id = ?', up.id) !== undefined;
    await vi.waitFor(() => expect(left()).toBe(false), { timeout: 5000 });
    await h.api('GET', `/api/uploads/${up.id}`, undefined, 404);
  });

  it('PHN-2.21: a chunk over 16 MiB, or of another content type, is refused and nothing is stored', async () => {
    const h = await harness();
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'big.mp4',
      size: 20 * 1024 ** 2,
      quickHash: 'e'.repeat(64),
    });
    const tooBig = await (
      await h.app()
    ).inject({
      method: 'PATCH',
      url: `/api/uploads/${up.id}`,
      headers: {
        host: 'localhost:4747',
        'content-type': 'application/offset+octet-stream',
        'upload-offset': '0',
      },
      payload: Buffer.alloc(16 * 1024 ** 2 + 1),
    });
    expect(tooBig.statusCode).toBe(413);
    const asJson = await (
      await h.app()
    ).inject({
      method: 'PATCH',
      url: `/api/uploads/${up.id}`,
      headers: { host: 'localhost:4747', 'content-type': 'application/json', 'upload-offset': '0' },
      payload: '{}',
    });
    expect(asJson.statusCode).toBe(400);
    expect((await h.api<UploadInfo>('GET', `/api/uploads/${up.id}`)).offset).toBe(0);
    const exactly = await patch(h, up.id, 0, new Uint8Array(16 * 1024 ** 2));
    expect(exactly.status).toBe(200);
  });

  it('PHN-2.23: a chunk that arrives while another of the same upload is being stored gets busy with the offset', async () => {
    const h = await harness();
    const up = await h.api<UploadInfo>('POST', '/api/uploads', {
      name: 'twice.mp4',
      size: 10,
      quickHash: 'f'.repeat(64),
    });
    const uploads = h.ctx.services.uploads;
    const first = uploads.append(up.id, 0, new Uint8Array(5));
    await expect(uploads.append(up.id, 0, new Uint8Array(5))).rejects.toMatchObject({
      status: 409,
      code: 'busy',
      offset: 0,
    });
    expect((await first).offset).toBe(5);
  });
});
