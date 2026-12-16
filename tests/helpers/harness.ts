// Test harness: a real app context on a temp library, with fake yt-dlp, Trash, drives and tool updater,
// and real ffmpeg (tiny generated videos). Never touches real user folders.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp } from '../../src/server/app.ts';
import { loadConfig, type AppConfig } from '../../src/server/config.ts';
import { createContext, type AppContext } from '../../src/server/context.ts';
import { FfmpegMediaTool } from '../../src/server/adapters/ffmpeg.ts';
import {
  FakeClock,
  FakeCollectionLister,
  FakeDownloader,
  FakeImageFetcher,
  FakeSignInReader,
  FakeSystemInfo,
  FakeTailscale,
  FakeToolUpdater,
  FakeTrash,
} from '../../src/server/adapters/fakes/index.ts';
import {
  systemClock,
  type Adapters,
  type Clock,
  type Downloader,
  type MediaTool,
} from '../../src/server/adapters/types.ts';
import {
  makeTestVideo,
  type TestVideoOptions,
} from '../../src/server/adapters/fakes/test-media.ts';

export interface Harness {
  base: string;
  ctx: AppContext;
  downloader: FakeDownloader;
  trash: FakeTrash;
  system: FakeSystemInfo;
  updater: FakeToolUpdater;
  signIn: FakeSignInReader;
  lister: FakeCollectionLister;
  images: FakeImageFetcher;
  tailscale: FakeTailscale;
  clock: Clock;
  /** Lazily built Fastify app for HTTP-level tests. */
  app(): Promise<FastifyInstance>;
  /** `app.inject` with JSON in and out; throws on non-2xx unless `expectStatus` is given. */
  api<T = unknown>(
    method: InjectOptions['method'],
    url: string,
    body?: unknown,
    expectStatus?: number,
  ): Promise<T>;
  /** Starts the queues (not the inbox/backup timers). */
  startQueue(): void;
  drain(timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export function createHarness(
  opts: {
    clock?: Clock | 'fake';
    media?: MediaTool;
    /** Real downloader for live tests; the fake otherwise (exposed as `h.downloader` only when fake). */
    downloader?: Downloader;
    /** Real sign-in reader, lister and image fetcher for the live account tests (phase 2). */
    live?: Partial<Pick<Adapters, 'signIn' | 'lister' | 'images'>>;
    config?: Partial<AppConfig>;
    libraryRoot?: string;
    startQueue?: boolean;
  } = {},
): Promise<Harness> {
  const base = mkdtempSync(join(tmpdir(), 'dl-test-'));
  const libraryRoot = opts.libraryRoot ?? join(base, 'library');
  const config: AppConfig = {
    ...loadConfig({ DL_TEST: '1', DL_LIBRARY_ROOT: libraryRoot }),
    inboxScanMs: 50,
    driveCheckMs: 60 * 60 * 1000,
    ...opts.config,
  };
  const downloader = new FakeDownloader();
  const trash = new FakeTrash(join(base, 'mac-trash'));
  const system = new FakeSystemInfo();
  const updater = new FakeToolUpdater();
  const signIn = new FakeSignInReader();
  const lister = new FakeCollectionLister();
  const images = new FakeImageFetcher();
  const tailscale = new FakeTailscale();
  const clock = opts.clock === 'fake' ? new FakeClock() : (opts.clock ?? systemClock);
  mkdirSync(join(base, 'volumes'), { recursive: true });
  const ctx = createContext({
    config,
    adapters: {
      downloader: opts.downloader ?? downloader,
      media: opts.media ?? new FfmpegMediaTool(),
      trash,
      system,
      updater,
      clock,
      signIn,
      lister,
      images,
      tailscale,
      ...opts.live,
    },
  });
  ctx.services.settings.set('downloadSpacingSeconds', 0);
  ctx.services.settings.set('instagram.spacingSeconds', 0);
  let app: FastifyInstance | null = null;
  const h: Harness = {
    base,
    ctx,
    downloader,
    trash,
    system,
    updater,
    signIn,
    lister,
    images,
    tailscale,
    clock,
    async app() {
      app ??= await buildApp(ctx);
      return app;
    },
    async api<T>(
      method: InjectOptions['method'],
      url: string,
      body?: unknown,
      expectStatus?: number,
    ) {
      const a = await h.app();
      const res = await a.inject({
        method,
        url,
        headers: {
          host: 'localhost:4747',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
      });
      const data: unknown = res.body ? JSON.parse(res.body) : null;
      if (expectStatus !== undefined) {
        if (res.statusCode !== expectStatus)
          throw new Error(
            `${method} ${url}: expected ${expectStatus}, got ${res.statusCode} ${res.body}`,
          );
      } else if (res.statusCode >= 300) {
        throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
      }
      return data as T;
    },
    startQueue() {
      ctx.services.queue.start();
    },
    drain(timeoutMs) {
      return ctx.services.queue.drain(timeoutMs);
    },
    async close() {
      if (app) await app.close();
      await ctx.close();
      rmSync(base, { recursive: true, force: true });
    },
  };
  if (opts.startQueue) h.startQueue();
  return Promise.resolve(h);
}

/** Creates a ready-to-use local video by importing a generated file through the Inbox. */
export async function importTestVideo(
  h: Harness,
  name: string,
  video: TestVideoOptions = {},
): Promise<string> {
  const inbox = h.ctx.services.settings.inboxPath();
  mkdirSync(inbox, { recursive: true });
  const file = join(h.base, `${name}.mp4`);
  await makeTestVideo(file, { seconds: 2, width: 640, height: 360, tag: name, ...video });
  const id = await h.ctx.services.inbox.importFile(file);
  if (!id) throw new Error('import returned no video (duplicate?)');
  await h.drain();
  return id;
}
