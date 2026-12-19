// The phone upload queue (PHN-2) against a fake Mac: chunking, resume after drops, offsets the Mac reports,
// duplicates before and after the upload, backoff, cancel and expired uploads.
import { describe, expect, it } from 'vitest';
import type { UploadInfo } from '../../src/shared/types.ts';
import {
  RETRY_DELAYS,
  TransferError,
  UploadQueue,
  type ItemState,
  type UploadTransport,
} from '../../src/client/upload/queue.ts';

interface FakeUpload {
  id: string;
  name: string;
  size: number;
  data: Uint8Array;
  status: UploadInfo['status'];
}

/** An in-memory Mac that follows the protocol, with switches to make calls fail. */
class FakeMac implements UploadTransport {
  uploads = new Map<string, FakeUpload>();
  sends: { id: string; offset: number; length: number }[] = [];
  creates = 0;
  gets = 0;
  cancelled: string[] = [];
  /** Called before each send; may throw to simulate a failure. `stored` says whether the chunk is kept first. */
  failSend: ((n: number) => { error: TransferError; stored: boolean } | null) | null = null;
  failCreate: ((n: number) => TransferError | null) | null = null;
  failGet: ((n: number) => TransferError | null) | null = null;
  duplicateBefore: { videoId: string; title: string } | null = null;
  duplicateAfter: { videoId: string; title: string } | null = null;
  resumeOffset = 0;
  private next = 1;

  info(u: FakeUpload): UploadInfo {
    return {
      id: u.id,
      name: u.name,
      size: u.size,
      offset: u.data.length,
      status: u.status,
      videoId: u.status === 'imported' ? `vid-${u.id}` : null,
      videoTitle: u.status === 'imported' ? u.name.replace(/\.\w+$/, '') : null,
      duplicateOf: u.status === 'duplicate' ? this.duplicateAfter : null,
      error: null,
      chunkSize: 10,
    };
  }

  create(p: { name: string; size: number; quickHash: string }): Promise<UploadInfo> {
    const n = ++this.creates;
    const err = this.failCreate?.(n);
    if (err) return Promise.reject(err);
    expect(p.quickHash).toMatch(/^[0-9a-f]{64}$/);
    if (this.duplicateBefore) {
      return Promise.resolve({
        id: 'dup',
        name: p.name,
        size: p.size,
        offset: 0,
        status: 'duplicate',
        videoId: null,
        videoTitle: null,
        duplicateOf: this.duplicateBefore,
        error: null,
        chunkSize: 10,
      });
    }
    const existing = [...this.uploads.values()].find(
      (u) => u.size === p.size && u.status === 'uploading',
    );
    if (existing) return Promise.resolve(this.info(existing));
    const u: FakeUpload = {
      id: `u${this.next++}`,
      name: p.name,
      size: p.size,
      data: new Uint8Array(this.resumeOffset),
      status: 'uploading',
    };
    this.uploads.set(u.id, u);
    return Promise.resolve(this.info(u));
  }

  get(id: string): Promise<UploadInfo> {
    const n = ++this.gets;
    const err = this.failGet?.(n);
    if (err) return Promise.reject(err);
    const u = this.uploads.get(id);
    if (!u) return Promise.reject(new TransferError(404, 'Not found', 'not_found'));
    return Promise.resolve(this.info(u));
  }

  async send(
    id: string,
    offset: number,
    chunk: Blob,
    onProgress: (sent: number) => void,
  ): Promise<UploadInfo> {
    this.sends.push({ id, offset, length: chunk.size });
    const fail = this.failSend?.(this.sends.length);
    const u = this.uploads.get(id);
    if (!u) throw new TransferError(404, 'Not found', 'not_found');
    const bytes = new Uint8Array(await chunk.arrayBuffer());
    if (fail?.stored) this.store(u, offset, bytes);
    if (fail) throw fail.error;
    if (u.status !== 'uploading')
      throw new TransferError(409, 'Finished', 'offset_mismatch', u.size);
    if (offset !== u.data.length)
      throw new TransferError(409, 'Wrong offset', 'offset_mismatch', u.data.length);
    onProgress(bytes.length);
    this.store(u, offset, bytes);
    return this.info(u);
  }

  private store(u: FakeUpload, offset: number, bytes: Uint8Array): void {
    if (offset !== u.data.length) return;
    const next = new Uint8Array(u.data.length + bytes.length);
    next.set(u.data);
    next.set(bytes, u.data.length);
    u.data = next;
    if (u.data.length === u.size) u.status = this.duplicateAfter ? 'duplicate' : 'imported';
  }

  cancel(id: string): Promise<void> {
    this.cancelled.push(id);
    this.uploads.delete(id);
    return Promise.resolve();
  }
}

function file(size: number, name = 'Lindy class.mov') {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 7 + 3) % 251;
  return { name, size, type: 'video/quicktime', blob: new Blob([bytes]), bytes };
}

function setup(mac = new FakeMac()) {
  const sleeps: number[] = [];
  const states: ItemState[] = [];
  const q = new UploadQueue(mac, {
    sleep: (s) => {
      sleeps.push(s);
      return Promise.resolve();
    },
  });
  q.subscribe((items) => {
    const s = items[0]?.state;
    if (s && states[states.length - 1] !== s) states.push(s);
  });
  return { mac, q, sleeps, states };
}

describe('upload queue', () => {
  it('PHN-2.3, PHN-2.7: sends one file at a time in chunks and ends Added with the new video', async () => {
    const { mac, q, states } = setup();
    const a = file(25, 'One.mov');
    const b = file(12, 'Two.mp4');
    q.add([a, b]);
    await q.idle();
    const items = q.items();
    expect(items.map((i) => i.state)).toEqual(['added', 'added']);
    expect(items[0]).toMatchObject({ videoId: 'vid-u1', videoTitle: 'One', sent: 25 });
    expect(mac.sends.map((s) => [s.id, s.offset, s.length])).toEqual([
      ['u1', 0, 10],
      ['u1', 10, 10],
      ['u1', 20, 5],
      ['u2', 0, 10],
      ['u2', 10, 2],
    ]);
    expect(mac.uploads.get('u1')!.data).toEqual(a.bytes);
    expect(states).toEqual(['waiting', 'checking', 'uploading', 'finishing', 'added']);
  });

  it('PHN-2.10: after a dropped connection it asks the Mac how much it has and continues from there', async () => {
    const { mac, q, sleeps, states } = setup();
    // Chunk 2 never arrives; chunk 3 arrives but its answer is lost.
    mac.failSend = (n) =>
      n === 2
        ? { error: new TransferError(0, 'No connection'), stored: false }
        : n === 4
          ? { error: new TransferError(0, 'No connection'), stored: true }
          : null;
    const f = file(40);
    q.add([f]);
    await q.idle();
    expect(q.items()[0]!.state).toBe('added');
    expect(mac.sends.map((s) => s.offset)).toEqual([0, 10, 10, 20, 30]);
    expect(mac.gets).toBe(2);
    expect(sleeps).toEqual([1, 1]);
    expect(states).toContain('reconnecting');
    expect(mac.uploads.get('u1')!.data).toEqual(f.bytes);
  });

  it('PHN-2.10: waits 1, 2, 4, 8, 16 and then every 30 seconds while the Mac stays unreachable', async () => {
    const { mac, q, sleeps } = setup();
    mac.failSend = (n) => (n === 1 ? { error: new TransferError(0, 'down'), stored: false } : null);
    mac.failGet = (n) => (n <= 7 ? new TransferError(0, 'down') : null);
    q.add([file(5)]);
    await q.idle();
    expect(sleeps).toEqual([1, 2, 4, 8, 16, 30, 30, 30]);
    expect(RETRY_DELAYS).toEqual([1, 2, 4, 8, 16, 30]);
    expect(q.items()[0]!.state).toBe('added');
  });

  it('PHN-2.10: a 502 from the Mac or the proxy is retried like a dropped connection', async () => {
    const { mac, q, sleeps } = setup();
    mac.failCreate = (n) => (n === 1 ? new TransferError(502, 'Bad gateway') : null);
    q.add([file(5)]);
    await q.idle();
    expect(sleeps).toEqual([1]);
    expect(q.items()[0]!.state).toBe('added');
  });

  it('PHN-2.10, PHN-2.11: follows the offset of a 409 instead of resending what the Mac already has', async () => {
    const { mac, q } = setup();
    // The Mac already has 20 bytes from an earlier page (resume by fingerprint), and one answer says busy.
    mac.resumeOffset = 20;
    mac.failSend = (n) =>
      n === 1 ? { error: new TransferError(409, 'busy', 'busy', 20), stored: false } : null;
    q.add([file(30)]);
    await q.idle();
    expect(mac.sends.map((s) => s.offset)).toEqual([20, 20]);
    expect(q.items()[0]!.state).toBe('added');
  });

  it('PHN-2.10: a wrong offset is corrected from the 409 the Mac sends', async () => {
    const mac = new FakeMac();
    const { q } = setup(mac);
    // The answer to chunk 1 is lost after the Mac stored it; the client is told to go on at 10 by the 409.
    mac.failSend = (n) =>
      n === 1
        ? { error: new TransferError(409, 'Wrong offset', 'offset_mismatch', 10), stored: true }
        : null;
    q.add([file(15)]);
    await q.idle();
    expect(mac.sends.map((s) => s.offset)).toEqual([0, 10]);
    expect(q.items()[0]!.state).toBe('added');
  });

  it('PHN-2.12, ADD-7: a file already in the library is not uploaded at all', async () => {
    const { mac, q } = setup();
    mac.duplicateBefore = { videoId: 'v1', title: 'Shim sham' };
    q.add([file(30)]);
    await q.idle();
    expect(mac.sends).toEqual([]);
    expect(q.items()[0]).toMatchObject({
      state: 'duplicate',
      duplicateOf: { videoId: 'v1', title: 'Shim sham' },
    });
  });

  it('PHN-2.13, ADD-7: a duplicate found by the full hash after the upload shows Already in library', async () => {
    const { mac, q } = setup();
    mac.duplicateAfter = { videoId: 'v9', title: 'Tranky doo' };
    q.add([file(12)]);
    await q.idle();
    expect(q.items()[0]).toMatchObject({ state: 'duplicate', duplicateOf: { videoId: 'v9' } });
  });

  it('PHN-2.5: a refusal ends Failed with the reason, and Retry starts it again', async () => {
    const { mac, q } = setup();
    mac.failCreate = (n) =>
      n === 1 ? new TransferError(507, 'Not enough space on the Mac') : null;
    q.add([file(12)]);
    await q.idle();
    expect(q.items()[0]).toMatchObject({ state: 'failed', error: 'Not enough space on the Mac' });
    q.retry(q.items()[0]!.key);
    await q.idle();
    expect(q.items()[0]!.state).toBe('added');
  });

  it('PHN-2.10: an upload that expired on the Mac is started again once', async () => {
    const { mac, q } = setup();
    mac.failSend = (n) => {
      if (n === 2) mac.uploads.delete('u1');
      return null;
    };
    q.add([file(25)]);
    await q.idle();
    expect(mac.sends.map((s) => [s.id, s.offset])).toEqual([
      ['u1', 0],
      ['u1', 10],
      ['u2', 0],
      ['u2', 10],
      ['u2', 20],
    ]);
    expect(q.items()[0]!.state).toBe('added');
  });

  it('PHN-2.5, PHN-2.7: Cancel stops the upload and deletes it on the Mac; the next file goes on', async () => {
    const mac = new FakeMac();
    const sleeps: number[] = [];
    const q = new UploadQueue(mac, {
      sleep: (s) => {
        sleeps.push(s);
        return Promise.resolve();
      },
    });
    mac.failSend = (n) => {
      if (n === 2) void q.cancel(q.items()[0]!.key);
      return null;
    };
    q.add([file(40, 'Cancel me.mov'), file(5, 'Keep me.mov')]);
    await q.idle();
    expect(q.items().map((i) => i.state)).toEqual(['cancelled', 'added']);
    expect(mac.cancelled).toEqual(['u1']);
    expect(mac.sends.filter((s) => s.id === 'u1').length).toBeLessThanOrEqual(2);
  });

  it('PHN-2.10: nudge() cuts a backoff wait short when the network comes back', async () => {
    const mac = new FakeMac();
    let woken = 0;
    const q = new UploadQueue(mac, {
      sleep: (_s, wake) =>
        new Promise((resolve) => {
          wake.addEventListener('abort', () => {
            woken++;
            resolve();
          });
        }),
    });
    mac.failSend = (n) => (n === 1 ? { error: new TransferError(0, 'down'), stored: false } : null);
    q.add([file(5)]);
    while (q.items()[0]!.state !== 'reconnecting') await new Promise((r) => setTimeout(r, 1));
    q.nudge();
    await q.idle();
    expect(woken).toBe(1);
    expect(q.items()[0]!.state).toBe('added');
  });

  it('PHN-2.5: Cancel on a file still waiting takes it out before anything is sent', async () => {
    const { mac, q } = setup();
    mac.failSend = (n) => {
      if (n === 1) void q.cancel(q.items()[1]!.key);
      return null;
    };
    q.add([file(5, 'First.mov'), file(5, 'Waiting.mov')]);
    await q.idle();
    expect(q.items().map((i) => i.state)).toEqual(['added', 'cancelled']);
    expect(mac.creates).toBe(1);
    expect(mac.sends.every((x) => x.id === 'u1')).toBe(true);
  });
});
