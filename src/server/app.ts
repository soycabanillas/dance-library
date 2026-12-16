// Fastify app: localhost-only guards (MAC-2, ADR 0005), JSON API, media files, built client.
import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import { ZodError } from 'zod';
import type { AppContext } from './context.ts';
import { AppError } from './errors.ts';
import { registerVideoRoutes } from './routes/videos.ts';
import { registerLibraryRoutes } from './routes/library.ts';
import { registerSystemRoutes } from './routes/system.ts';
import { registerCollectionRoutes } from './routes/collections.ts';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Host header without port. */
export function hostName(host: string | undefined): string {
  if (!host) return '';
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0]!.toLowerCase();
}

/** True for requests that may change data and come from another site (MAC-2). */
export function isCrossSite(req: Pick<FastifyRequest, 'method' | 'headers'>): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return true;
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return origin === 'null';
  try {
    return !LOCAL_HOSTS.has(hostName(new URL(origin).host));
  } catch {
    return true;
  }
}

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  // Typed as the base logger so route plugins accept the instance (FastifyInstance is generic over it).
  const logger: FastifyBaseLogger = ctx.log;
  const app = Fastify({
    loggerInstance: logger,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 1024 * 1024,
  });

  app.addHook('onRequest', async (req, reply) => {
    if (!LOCAL_HOSTS.has(hostName(req.headers.host))) {
      return reply
        .code(403)
        .send({ error: 'forbidden', message: 'Only this Mac can use Dance Library' });
    }
    if (isCrossSite(req)) {
      return reply
        .code(403)
        .send({ error: 'forbidden', message: 'Cross-site requests are not allowed' });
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

  if (existsSync(ctx.config.clientDir)) {
    await app.register(fastifyStatic, {
      root: ctx.config.clientDir,
      prefix: '/',
      wildcard: false,
      index: ['index.html'],
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/media/')) {
        return reply.code(404).send({ error: 'not_found', message: 'Not found' });
      }
      return reply.sendFile('index.html', ctx.config.clientDir);
    });
  }
  return app;
}
