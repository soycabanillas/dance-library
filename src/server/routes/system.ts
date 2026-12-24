// Adding, queue, inbox, settings, backup and diagnostics routes.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { AppContext } from '../context.ts';
import { assertSafeLibraryRoot } from '../config.ts';
import { badRequest } from '../errors.ts';
import { resolveLocale } from '../../shared/i18n/index.ts';
import type { Settings } from '../../shared/types.ts';

const numId = z.object({ id: z.coerce.number().int().positive() });

export function registerSystemRoutes(app: FastifyInstance, ctx: AppContext): void {
  const s = () => ctx.services;

  app.get('/api/health', () => ({ ok: true }));

  // Running version (MAC-3)
  app.get('/api/version', () => s().diagnostics.version());

  // Adding by link (ADD-1, ADD-2, LNK-1)
  app.post('/api/add', (req) => {
    const b = z
      .object({ text: z.string().min(1).max(200_000), mode: z.enum(['download', 'link']) })
      .parse(req.body);
    return { results: s().adding.addUrls(b.text, b.mode) };
  });

  // Queue (ADD-4, SHR-4)
  app.get('/api/jobs', (req) => {
    const { done } = z.object({ done: z.enum(['0', '1']).optional() }).parse(req.query);
    return s().queue.state({ includeDone: done === '1' });
  });
  app.post('/api/jobs/:id/retry', (req) => {
    s().queue.retry(numId.parse(req.params).id);
    return { ok: true };
  });
  app.post('/api/jobs/:id/pause', (req) => {
    s().queue.pauseJob(numId.parse(req.params).id);
    return { ok: true };
  });
  app.post('/api/jobs/:id/resume', (req) => {
    s().queue.resumeJob(numId.parse(req.params).id);
    return { ok: true };
  });
  app.post('/api/jobs/clear-done', () => ({ cleared: s().queue.clearDone() }));
  app.post('/api/queues/:name/:action', (req) => {
    const p = z
      .object({ name: z.enum(['network', 'process']), action: z.enum(['pause', 'resume']) })
      .parse(req.params);
    s().queue.pauseQueue(p.name, p.action === 'pause');
    return s().queue.state();
  });

  // Inbox originals (ADD-5, ADD-6, ADD-7)
  app.get('/api/originals', () => ({
    inboxPath: s().settings.inboxPath(),
    originals: s().inbox.originals(),
  }));
  app.post('/api/originals/remove', async (req) => {
    const b = z
      .object({ ids: z.array(z.number().int().positive()).optional(), all: z.boolean().optional() })
      .parse(req.body);
    if (!b.all && !b.ids?.length) throw badRequest('Choose originals to remove');
    return { removed: await s().inbox.removeOriginals(b.all ? 'all' : (b.ids ?? [])) };
  });
  app.post('/api/originals/:id/use', async (req) => ({
    videoId: await s().inbox.useOriginal(numId.parse(req.params).id),
  }));
  app.post('/api/inbox/scan', async () => ({ imported: await s().inbox.scanOnce() }));

  // Settings (SHR-5, LNG-1, ADD-5)
  const settings = async (): Promise<Settings> => {
    const language = s().settings.get('language');
    return {
      quality: s().settings.get('quality'),
      language,
      locale: resolveLocale(language, await ctx.adapters.system.languages()),
      inboxPath: s().settings.inboxPath(),
      defaultInboxPath: ctx.paths.defaultInbox,
      backupPath: s().settings.get('backupPath'),
      downloadSpacingSeconds: s().settings.get('downloadSpacingSeconds'),
      libraryRoot: ctx.paths.root,
      collections: {
        signInBrowser: s().settings.get('signIn.browser'),
        signInProfile: s().settings.get('signIn.profile'),
        signInMemoryMinutes: s().settings.get('signIn.memoryMinutes'),
        instagramLinksUseSignIn: s().settings.get('instagram.linksUseSignIn'),
        instagramSleepMin: s().settings.get('instagram.sleepMin'),
        instagramSleepMax: s().settings.get('instagram.sleepMax'),
        instagramSpacingSeconds: s().settings.get('instagram.spacingSeconds'),
      },
      offlinePracticeTopN: s().settings.get('offline.practiceTopN'),
    };
  };
  app.get('/api/settings', settings);
  app.patch('/api/settings', async (req) => {
    const b = z
      .object({
        quality: z.union([z.literal(480), z.literal(720), z.literal(1080)]).optional(),
        language: z.enum(['auto', 'en', 'es']).optional(),
        inboxPath: z.string().max(1000).nullable().optional(),
        downloadSpacingSeconds: z.number().int().min(0).max(3600).optional(),
        offlinePracticeTopN: z.number().int().min(0).max(100).optional(),
        collections: z
          .object({
            signInBrowser: z
              .enum(['chrome', 'brave', 'edge', 'chromium', 'vivaldi', 'firefox', 'safari'])
              .optional(),
            // A profile folder name such as "Default" or "Profile 1" (never a path).
            signInProfile: z
              .string()
              .regex(/^[\w][\w .-]{0,59}$/)
              .refine((p) => !p.includes('..'))
              .optional(),
            signInMemoryMinutes: z
              .number()
              .int()
              .min(5)
              .max(24 * 60)
              .optional(),
            instagramLinksUseSignIn: z.boolean().optional(),
            instagramSleepMin: z.number().min(3).max(300).optional(),
            instagramSleepMax: z.number().min(3).max(600).optional(),
            instagramSpacingSeconds: z.number().int().min(10).max(3600).optional(),
          })
          .optional(),
      })
      .parse(req.body);
    const c = b.collections;
    if (c) {
      const signInChanged =
        (c.signInBrowser !== undefined && c.signInBrowser !== s().settings.get('signIn.browser')) ||
        (c.signInProfile !== undefined && c.signInProfile !== s().settings.get('signIn.profile'));
      if (c.signInBrowser !== undefined) s().settings.set('signIn.browser', c.signInBrowser);
      if (c.signInProfile !== undefined) s().settings.set('signIn.profile', c.signInProfile);
      if (c.signInMemoryMinutes !== undefined)
        s().settings.set('signIn.memoryMinutes', c.signInMemoryMinutes);
      if (c.instagramLinksUseSignIn !== undefined)
        s().settings.set('instagram.linksUseSignIn', c.instagramLinksUseSignIn);
      const min = c.instagramSleepMin ?? s().settings.get('instagram.sleepMin');
      const max = c.instagramSleepMax ?? s().settings.get('instagram.sleepMax');
      if (max < min) throw badRequest('The longest wait must not be shorter than the shortest');
      s().settings.set('instagram.sleepMin', min);
      s().settings.set('instagram.sleepMax', max);
      if (c.instagramSpacingSeconds !== undefined)
        s().settings.set('instagram.spacingSeconds', c.instagramSpacingSeconds);
      if (signInChanged) s().signIn.forget();
    }
    if (b.quality !== undefined) s().settings.set('quality', b.quality);
    if (b.language !== undefined) s().settings.set('language', b.language);
    if (b.downloadSpacingSeconds !== undefined)
      s().settings.set('downloadSpacingSeconds', b.downloadSpacingSeconds);
    if (b.offlinePracticeTopN !== undefined)
      s().settings.set('offline.practiceTopN', b.offlinePracticeTopN);
    if (b.inboxPath !== undefined) {
      if (b.inboxPath === null || b.inboxPath === '' || b.inboxPath === ctx.paths.defaultInbox) {
        s().settings.set('inboxPath', null);
      } else {
        if (!isAbsolute(b.inboxPath) || !existsSync(b.inboxPath))
          throw badRequest('That folder does not exist');
        assertSafeLibraryRoot(b.inboxPath);
        s().settings.set('inboxPath', b.inboxPath);
      }
    }
    return settings();
  });

  // Backup (BAK)
  app.get('/api/backup', () => s().backup.status());
  app.get('/api/backup/volumes', () => s().backup.volumes());
  app.put('/api/backup/target', (req) => {
    const { path } = z.object({ path: z.string().min(1).max(1000).nullable() }).parse(req.body);
    s().backup.setTarget(path);
    return s().backup.status();
  });
  app.post('/api/backup/run', async () => {
    const result = await s().backup.run('manual');
    return { result, status: s().backup.status() };
  });
  app.post('/api/backup/restore', async (req) => {
    const { from } = z.object({ from: z.string().min(1).max(1000) }).parse(req.body);
    return s().backup.restore(from);
  });

  // Diagnostics
  app.get('/api/diagnostics', () => s().diagnostics.get());
  app.post('/api/diagnostics/update-tools', () => s().diagnostics.updateTools());
}
