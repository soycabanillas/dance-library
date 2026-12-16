// Fastify app: localhost-only guards (MAC-2, ADR 0005), JSON API, media files, built client.
import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { AppContext } from './context.ts';
import { AppError } from './errors.ts';
import { registerVideoRoutes } from './routes/videos.ts';
import { registerLibraryRoutes } from './routes/library.ts';
import { registerSystemRoutes } from './routes/system.ts';
import { registerCollectionRoutes } from './routes/collections.ts';
import { registerPhoneRoutes } from './routes/phones.ts';
import { registerUploadRoutes } from './routes/uploads.ts';
import { checkAccess, type AccessRefusal } from './domain/access.ts';

// The access rules live in domain/access.ts (pure, unit-tested); these re-exports keep the MAC-2 tests' imports.
export { hostName, isCrossSite } from './domain/access.ts';

const REFUSALS: Record<AccessRefusal, string> = {
  host: 'Only your own devices can use Dance Library',
  identity: 'Only your own devices can use Dance Library',
  'cross-site': 'Cross-site requests are not allowed',
};

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  // Typed as the base logger so route plugins accept the instance (FastifyInstance is generic over it).
  const logger: FastifyBaseLogger = ctx.log;
  const app = Fastify({
    loggerInstance: logger,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 1024 * 1024,
  });

  // Local requests (MAC-2, ADR 0005) and, while phone access is on, the phone address through
  // `tailscale serve` with Tailscale's identity header (PHN-1, ADR 0010).
  app.addHook('onRequest', async (req, reply) => {
    const decision = checkAccess(req, ctx.services.phones.access());
    if (!decision.ok) {
      if (decision.reason !== 'host') req.log.warn({ reason: decision.reason }, 'request refused');
      return reply.code(403).send({ error: 'forbidden', message: REFUSALS[decision.reason] });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'bad_request',
        message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }
    if (err instanceof AppError)
      return reply.code(err.status).send({ error: err.code, message: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: (err as Error).message });
    }
    req.log.error({ err }, 'request failed');
    return reply
      .code(500)
      .send({ error: 'internal', message: (err as Error).message ?? 'Internal error' });
  });

  await app.register(fastifyStatic, {
    root: ctx.paths.videos,
    prefix: '/media/',
    decorateReply: false,
    maxAge: '1y',
    immutable: true,
    index: false,
    dotfiles: 'deny',
  });

  registerVideoRoutes(app, ctx);
  registerLibraryRoutes(app, ctx);
  registerSystemRoutes(app, ctx);
  registerCollectionRoutes(app, ctx);
  registerPhoneRoutes(app, ctx);
  registerUploadRoutes(app, ctx);

  if (existsSync(ctx.config.clientDir)) {
    await app.register(fastifyStatic, {
      root: ctx.config.clientDir,
      prefix: '/',
      wildcard: false,
      index: ['index.html'],
    });
    app.setNotFoundHandler((req, reply) => {
      // A missing file of the app (say, while it's being rebuilt) is 404, never the page: a phone's service worker
      // must not store the page in place of the app's code (OFF-1).
      const path = req.url.split('?')[0]!;
      if (path.startsWith('/api/') || path.startsWith('/media/') || /\.[a-z0-9]+$/i.test(path)) {
        return reply.code(404).send({ error: 'not_found', message: 'Not found' });
      }
      return reply.sendFile('index.html', ctx.config.clientDir);
    });
  }
  return app;
}
