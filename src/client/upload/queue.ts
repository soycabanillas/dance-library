// Upload queue for phone uploads (PHN-2, ADR 0011). One file at a time, 8 MiB chunks, resume after any failure
// from the offset the Mac reports, with backoff. No DOM here: the transport is given (XHR in the app, a fake in
// unit tests), so the protocol logic is tested in Node.
import { blobFingerprint } from '../../shared/fingerprint.ts';
import type { UploadInfo } from '../../shared/types.ts';

/** Used when the Mac's answer doesn't say (it sends `chunkSize`, 8 MiB). */
export const CHUNK_BYTES = 8 * 1024 * 1024;
/** Seconds to wait before each retry; the last value repeats. */
export const RETRY_DELAYS = [1, 2, 4, 8, 16, 30];

/** An HTTP failure of a chunk or call. `status` 0 = no answer (network down, timeout). */
export class TransferError extends Error {
  readonly status: number;
  /** The server's error code, e.g. `offset_mismatch` or `busy` for a 409. */
  readonly code: string | null;
  readonly offset: number | null;
  constructor(
    status: number,
    message: string,
    code: string | null = null,
    offset: number | null = null,
  ) {
    super(message);
    this.name = 'TransferError';
    this.status = status;
    this.code = code;
    this.offset = offset;
  }
}

export interface UploadTransport {
  create(p: { name: string; size: number; quickHash: string; type: string }): Promise<UploadInfo>;
  get(id: string): Promise<UploadInfo>;
  /** Sends one chunk at `offset`; `onProgress` gets the bytes of this chunk sent so far. */
  send(
    id: string,
    offset: number,
    chunk: Blob,
    onProgress: (sent: number) => void,
    signal: AbortSignal,
  ): Promise<UploadInfo>;
  cancel(id: string): Promise<void>;
}

export type ItemState =
  | 'checking'
  | 'waiting'
  | 'uploading'
  | 'reconnecting'
  | 'finishing'
  | 'added'
  | 'duplicate'
  | 'failed'
  | 'cancelled';

export interface UploadItem {
  key: number;
  name: string;
  size: number;
  state: ItemState;
  /** Bytes the Mac has, plus the part of the current chunk sent so far. */
  sent: number;
  uploadId: string | null;
  videoId: string | null;
  videoTitle: string | null;
  duplicateOf: { videoId: string | null; title: string | null } | null;
  error: string | null;
  /** Seconds until the next try while reconnecting. */
  retryIn: number | null;
}

export interface QueueOptions {
  delays?: number[];
  /** Waits `seconds`; resolves early when `wake` is called (the network came back). */
  sleep?: (seconds: number, wake: AbortSignal) => Promise<void>;
  fingerprint?: (file: Blob) => Promise<string>;
}

interface Entry {
  item: UploadItem;
  file: Blob;
  type: string;
  controller: AbortController | null;
}

const isFinal = (s: ItemState) => ['added', 'duplicate', 'failed', 'cancelled'].includes(s);
/** Answers that mean "try again later" (no answer, timeouts, the Mac or the proxy briefly down), not "this can't work". */
const RETRY_STATUSES = new Set([0, 408, 429, 500, 502, 503, 504]);
const retryable = (e: unknown) => e instanceof TransferError && RETRY_STATUSES.has(e.status);

function defaultSleep(seconds: number, wake: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, seconds * 1000);
    wake.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

export class UploadQueue {
  private readonly entries: Entry[] = [];
  private readonly listeners = new Set<(items: UploadItem[]) => void>();
  private running = false;
  private nextKey = 1;
  private wake = new AbortController();
  private readonly delays: number[];
  private readonly sleep: NonNullable<QueueOptions['sleep']>;
  private readonly fingerprint: NonNullable<QueueOptions['fingerprint']>;
  private readonly transport: UploadTransport;

  constructor(transport: UploadTransport, opts: QueueOptions = {}) {
    this.transport = transport;
    this.delays = opts.delays ?? RETRY_DELAYS;
    this.sleep = opts.sleep ?? defaultSleep;
    this.fingerprint = opts.fingerprint ?? blobFingerprint;
  }

  items(): UploadItem[] {
    return this.entries.map((e) => ({ ...e.item }));
  }

  subscribe(cb: (items: UploadItem[]) => void): () => void {
    this.listeners.add(cb);
    cb(this.items());
    return () => this.listeners.delete(cb);
  }

  /** True while a file is being checked or sent (keep the screen on). */
  busy(): boolean {
    return this.entries.some((e) => !isFinal(e.item.state) && e.item.state !== 'waiting');
  }

  add(files: { name: string; size: number; type: string; blob: Blob }[]): void {
    for (const f of files) {
      this.entries.push({
        file: f.blob,
        type: f.type,
        controller: null,
        item: {
          key: this.nextKey++,
          name: f.name,
          size: f.size,
          state: 'waiting',
          sent: 0,
          uploadId: null,
          videoId: null,
          videoTitle: null,
          duplicateOf: null,
          error: null,
          retryIn: null,
        },
      });
    }
    this.emit();
    void this.run();
  }

  /** The network is back (or the page is visible again): stop waiting and retry now. */
  nudge(): void {
    this.wake.abort();
    this.wake = new AbortController();
  }

  retry(key: number): void {
    const e = this.entries.find((x) => x.item.key === key);
    if (!e || (e.item.state !== 'failed' && e.item.state !== 'cancelled')) return;
    Object.assign(e.item, { state: 'waiting', error: null, retryIn: null });
    this.emit();
    void this.run();
  }

  async cancel(key: number): Promise<void> {
    const e = this.entries.find((x) => x.item.key === key);
    if (!e || isFinal(e.item.state)) return;
    e.item.state = 'cancelled';
    e.controller?.abort();
    this.emit();
    this.nudge();
    if (e.item.uploadId) await this.transport.cancel(e.item.uploadId).catch(() => undefined);
  }

  /** Resolves when nothing is left to do (for tests). */
  async idle(): Promise<void> {
    while (this.running || this.entries.some((e) => !isFinal(e.item.state)))
      await new Promise((r) => setTimeout(r, 5));
  }

  private emit(): void {
    const items = this.items();
    for (const l of this.listeners) l(items);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const next = this.entries.find((e) => e.item.state === 'waiting');
        if (!next) break;
        await this.upload(next);
      }
    } finally {
      this.running = false;
    }
  }

  private cancelled(e: Entry): boolean {
    return e.item.state === 'cancelled';
  }

  /** Calls `fn` until it works, waiting between failures that may pass (no network, the Mac busy or asleep). */
  private async patiently<T>(e: Entry, fn: () => Promise<T>, firstAttempt = 0): Promise<T | null> {
    for (let attempt = firstAttempt; ; attempt++) {
      if (this.cancelled(e)) return null;
      try {
        const r = await fn();
        e.item.retryIn = null;
        return r;
      } catch (err) {
        if (this.cancelled(e)) return null;
        if (!retryable(err)) throw err;
        const wait = this.delays[Math.min(attempt, this.delays.length - 1)]!;
        Object.assign(e.item, { state: 'reconnecting', retryIn: wait });
        this.emit();
        await this.sleep(wait, this.wake.signal);
      }
    }
  }

  private async upload(e: Entry): Promise<void> {
    const it = e.item;
    try {
      it.state = 'checking';
      this.emit();
      const quickHash = await this.fingerprint(e.file);
      let info = await this.patiently(e, () =>
        this.transport.create({ name: it.name, size: it.size, quickHash, type: e.type }),
      );
      if (!info) return;
      if (this.cancelled(e)) {
        if (info.status === 'uploading')
          await this.transport.cancel(info.id).catch(() => undefined);
        return;
      }
      let recreated = false;
      let failures = 0;
      it.uploadId = info.id;
      while (info.status === 'uploading') {
        if (this.cancelled(e)) return;
        const offset: number = info.offset;
        it.sent = offset;
        if (offset >= it.size) {
          // Everything is on the Mac but the last answer was lost: ask how it ended.
          const got: UploadInfo | null = await this.patiently(e, () =>
            this.transport.get(it.uploadId!),
          );
          if (!got) return;
          info = got;
          if (info.status === 'uploading') await this.sleep(1, this.wake.signal);
          continue;
        }
        const end = Math.min(offset + (info.chunkSize > 0 ? info.chunkSize : CHUNK_BYTES), it.size);
        it.state = 'uploading';
        this.emit();
        e.controller = new AbortController();
        try {
          info = await this.transport.send(
            it.uploadId,
            offset,
            e.file.slice(offset, end),
            (sent) => {
              it.sent = offset + sent;
              if (end === it.size && sent >= end - offset) it.state = 'finishing';
              this.emit();
            },
            e.controller.signal,
          );
          it.retryIn = null;
          failures = 0;
        } catch (err) {
          if (this.cancelled(e)) return;
          if (err instanceof TransferError && err.status === 409 && err.offset !== null) {
            // The Mac has a different amount (a lost answer, or a retry racing the first try): go on from there.
            if (err.code === 'busy') await this.sleep(1, this.wake.signal);
            info = { ...info, offset: err.offset };
            continue;
          }
          if (err instanceof TransferError && err.status === 404 && !recreated) {
            // The unfinished upload expired on the Mac: start it again.
            recreated = true;
            const fresh = await this.patiently(e, () =>
              this.transport.create({ name: it.name, size: it.size, quickHash, type: e.type }),
            );
            if (!fresh) return;
            info = fresh;
            it.uploadId = fresh.id;
            continue;
          }
          if (!retryable(err)) throw err;
          // Lost connection: wait, then ask the Mac how much arrived and go on from there.
          const wait = this.delays[Math.min(failures, this.delays.length - 1)]!;
          failures++;
          Object.assign(it, { state: 'reconnecting', retryIn: wait });
          this.emit();
          await this.sleep(wait, this.wake.signal);
          const now = await this.patiently(e, () => this.transport.get(it.uploadId!), failures);
          if (!now) return;
          info = now;
          continue;
        } finally {
          e.controller = null;
        }
      }
      if (info.status === 'imported') {
        Object.assign(it, {
          state: 'added',
          sent: it.size,
          videoId: info.videoId,
          videoTitle: info.videoTitle,
        });
      } else if (info.status === 'duplicate') {
        Object.assign(it, { state: 'duplicate', duplicateOf: info.duplicateOf });
      } else {
        Object.assign(it, { state: 'failed', error: info.error ?? 'Failed' });
      }
    } catch (err) {
      if (!this.cancelled(e))
        Object.assign(it, {
          state: 'failed',
          error: err instanceof Error ? err.message : String(err),
          retryIn: null,
        });
    } finally {
      this.emit();
    }
  }
}
