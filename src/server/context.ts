// Builds the whole app from config + adapters. Production, dev, tests and the E2E server all use this.
import { mkdirSync } from 'node:fs';
import type { AppConfig } from './config.ts';
import { assertSafeLibraryRoot } from './config.ts';
import { Db } from './db/database.ts';
import { migrate } from './db/migrate.ts';
import type { Adapters } from './adapters/types.ts';
import { createLogger, type Logger } from './logger.ts';
import { libraryPaths, type LibraryPaths } from './paths.ts';
import { createSettingsService } from './services/settings.ts';
import { createVideosService } from './services/videos.ts';
import { createCategoriesService } from './services/categories.ts';
import { createAnnotationsService } from './services/annotations.ts';
import { createPracticeService } from './services/practice.ts';
import { createSidecarService } from './services/sidecars.ts';
import { createQueueService } from './services/queue.ts';
import { createTrashService } from './services/trash.ts';
import { createProcessingService } from './services/processing.ts';
import { createAddingService } from './services/adding.ts';
import { createInboxService } from './services/inbox.ts';
import { createBackupService } from './services/backup.ts';
import { createDiagnosticsService } from './services/diagnostics.ts';
import { createSignInService } from './services/signin.ts';
import { createAccountsService } from './services/accounts.ts';
import { createInstagramService } from './services/instagram.ts';
import { createCollectionsService } from './services/collections.ts';
import { createOfflineService } from './services/offline.ts';
import { createPhonesService } from './services/phones.ts';
import { createUploadsService } from './services/uploads.ts';
import { errorMessage } from './errors.ts';

export interface Services {
  settings: ReturnType<typeof createSettingsService>;
  videos: ReturnType<typeof createVideosService>;
  categories: ReturnType<typeof createCategoriesService>;
  annotations: ReturnType<typeof createAnnotationsService>;
  practice: ReturnType<typeof createPracticeService>;
  sidecars: ReturnType<typeof createSidecarService>;
  queue: ReturnType<typeof createQueueService>;
  trash: ReturnType<typeof createTrashService>;
  processing: ReturnType<typeof createProcessingService>;
  adding: ReturnType<typeof createAddingService>;
  inbox: ReturnType<typeof createInboxService>;
  backup: ReturnType<typeof createBackupService>;
  diagnostics: ReturnType<typeof createDiagnosticsService>;
  signIn: ReturnType<typeof createSignInService>;
  accounts: ReturnType<typeof createAccountsService>;
  instagram: ReturnType<typeof createInstagramService>;
  collections: ReturnType<typeof createCollectionsService>;
  offline: ReturnType<typeof createOfflineService>;
  phones: ReturnType<typeof createPhonesService>;
  uploads: ReturnType<typeof createUploadsService>;
}

export interface AppContext {
  config: AppConfig;
  paths: LibraryPaths;
  /** Swapped on restore; always read it through ctx.db. */
  db: Db;
  adapters: Adapters;
  log: Logger;
  services: Services;
  /** Stops timers and queues. */
  stopBackground(): Promise<void>;
  backgroundRunning(): boolean;
  startBackground(): void;
  close(): Promise<void>;
}

export function ensureLibraryFolders(paths: LibraryPaths): void {
  for (const d of [
    paths.root,
    paths.videos,
    paths.originals,
    paths.trash,
    paths.work,
    paths.logs,
  ]) {
    mkdirSync(d, { recursive: true });
  }
}

export function openDatabase(paths: LibraryPaths): Db {
  const db = new Db(paths.db);
  migrate(db);
  return db;
}

export function createContext(opts: {
  config: AppConfig;
  adapters: Adapters;
  logger?: Logger;
  logToStdout?: boolean;
}): AppContext {
  const { config, adapters } = opts;
  assertSafeLibraryRoot(config.libraryRoot);
  const paths = libraryPaths(config.libraryRoot);
  ensureLibraryFolders(paths);
  const log =
    opts.logger ??
    createLogger(paths.logFile, {
      stdout: opts.logToStdout ?? config.env === 'development',
      level: config.env === 'test' ? 'warn' : 'info',
    });
  const timers: NodeJS.Timeout[] = [];
  let background = false;

  const ctx: AppContext = {
    config,
    paths,
    db: openDatabase(paths),
    adapters,
    log,
    services: {} as Services,
    backgroundRunning: () => background,
    startBackground() {
      if (background) return;
      background = true;
      // Before the queue starts. A restore ends here too (SHR-4.4).
      ctx.services.processing.finishStopped();
      ctx.services.queue.start();
      ctx.services.inbox.start(config.inboxScanMs);
      const purge = () => {
        try {
          ctx.services.trash.purgeExpired();
        } catch (e) {
          log.error({ err: errorMessage(e) }, 'trash purge failed');
        }
        ctx.services.uploads
          .purgeStale()
          .catch((e: unknown) => log.error({ err: errorMessage(e) }, 'upload purge failed'));
      };
      // Quick fingerprints of originals imported before phase 3 (PHN-2), once per start, in the background.
      ctx.services.inbox
        .backfillQuickHashes()
        .catch((e: unknown) => log.error({ err: errorMessage(e) }, 'fingerprint backfill failed'));
      ctx.services.trash.correctSizes();
      purge();
      timers.push(setInterval(purge, config.purgeCheckMs));
      ctx.services.backup.startWatcher(config.driveCheckMs);
      if (config.autoUpdateTools) ctx.services.diagnostics.startWeeklyToolUpdate();
    },
    async stopBackground() {
      background = false;
      for (const t of timers.splice(0)) clearInterval(t);
      ctx.services.inbox.stop();
      ctx.services.backup.stopWatcher();
      ctx.services.diagnostics.stopWeeklyToolUpdate();
      await ctx.services.queue.stop();
    },
    async close() {
      await ctx.stopBackground();
      // No tool runs any more: remove this library's temp cookie folder (COL-1).
      ctx.services.signIn.cleanupLeftovers();
      ctx.db.close();
    },
  };

  Object.assign(ctx.services, {
    settings: createSettingsService(ctx),
    videos: createVideosService(ctx),
    categories: createCategoriesService(ctx),
    annotations: createAnnotationsService(ctx),
    practice: createPracticeService(ctx),
    sidecars: createSidecarService(ctx),
    queue: createQueueService(ctx),
    trash: createTrashService(ctx),
    processing: createProcessingService(ctx),
    adding: createAddingService(ctx),
    inbox: createInboxService(ctx),
    backup: createBackupService(ctx),
    diagnostics: createDiagnosticsService(ctx),
    signIn: createSignInService(ctx),
    accounts: createAccountsService(ctx),
    instagram: createInstagramService(ctx),
    collections: createCollectionsService(ctx),
    offline: createOfflineService(ctx),
    phones: createPhonesService(ctx),
    uploads: createUploadsService(ctx),
  } satisfies Services);

  ctx.services.processing.registerJobs();
  ctx.services.adding.registerJobs();
  ctx.services.collections.registerJobs();
  ctx.services.queue.setPolicy(ctx.services.instagram.policy());
  ctx.services.signIn.cleanupLeftovers();
  ctx.services.backup.ensureLibraryId();
  return ctx;
}
