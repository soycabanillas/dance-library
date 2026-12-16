// Collections (COL): your YouTube and Instagram lists, their items, sign-in status, teacher links and the
// Instagram stop.
import { createReadStream } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { ACCOUNT_KEY } from '../services/accounts.ts';

const numId = z.object({ id: z.coerce.number().int().positive() });
const prefill = z.object({
  addTag: z.boolean(),
  valueIds: z.array(z.number().int().positive()).max(200),
  remember: z.boolean(),
});
const site = z.enum(['youtube', 'instagram']);

/** Body of the Instagram saved-collections sync (COL-12). The skill's example payload is checked against it. */
export const instagramSyncBody = z.object({
  complete: z.boolean(),
  collections: z
    .array(
      z.object({
        url: z.string().min(1).max(2000),
        name: z.string().min(1).max(200),
      }),
    )
    .max(500),
});

export function registerCollectionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const s = () => ctx.services;

  app.get('/api/collections', () => s().collections.overview());
  app.post('/api/collections', (req) => {
    const { url } = z.object({ url: z.string().min(1).max(2000) }).parse(req.body);
    return s().collections.add(url);
  });
  app.post('/api/collections/discover-youtube', () => ({ jobId: s().collections.discover() }));
  app.post('/api/collections/instagram-sync', (req) =>
    s().collections.instagramSync(instagramSyncBody.parse(req.body)),
  );

  app.get('/api/collections/:id', (req) => s().collections.detail(numId.parse(req.params).id));
  app.patch('/api/collections/:id', (req) => {
    const b = z
      .object({ name: z.string().max(200).nullable().optional(), prefill: prefill.optional() })
      .parse(req.body);
    return s().collections.update(numId.parse(req.params).id, {
      ...(b.name !== undefined ? { name: b.name } : {}),
      ...(b.prefill ? { prefill: b.prefill } : {}),
    });
  });
  app.delete('/api/collections/:id', (req) => {
    s().collections.remove(numId.parse(req.params).id);
    return { ok: true };
  });
  app.post('/api/collections/:id/refresh', (req) => ({
    jobId: s().collections.refresh(numId.parse(req.params).id),
  }));
  app.post('/api/collections/:id/visit', (req) =>
    s().collections.visit(numId.parse(req.params).id),
  );
  app.get('/api/collections/:id/items', (req) => {
    const { filter } = z
      .object({ filter: z.enum(['all', 'not-in-library']).optional() })
      .parse(req.query);
    return s().collections.items(numId.parse(req.params).id, filter ?? 'all');
  });
  app.post('/api/collections/:id/act', (req) => {
    const b = z
      .object({
        mode: z.enum(['download', 'link']),
        itemIds: z.array(z.number().int().positive()).max(5000).optional(),
        all: z.boolean().optional(),
        prefill,
      })
      .parse(req.body);
    return s().collections.act(numId.parse(req.params).id, b);
  });
  app.get('/api/collections/:id/accounts', (req) =>
    s().collections.accounts(numId.parse(req.params).id),
  );

  app.get('/api/collection-items/:id/thumb', async (req, reply) => {
    const t = await s().collections.thumbnail(numId.parse(req.params).id);
    if (!t) return reply.code(404).send({ error: 'not_found', message: 'No thumbnail' });
    return reply
      .type(t.type)
      .header('cache-control', 'private, max-age=86400')
      .send(createReadStream(t.file));
  });

  // Teacher links (COL-8)
  const accountKey = z.string().regex(ACCOUNT_KEY);
  app.get('/api/accounts', () => s().accounts.list());
  app.get('/api/accounts/matching', (req) => {
    const q = z
      .object({ accountKey, site, accountName: z.string().min(1).max(200) })
      .parse(req.query);
    return { count: s().accounts.matchingVideos(q.accountKey, q.site, q.accountName).length };
  });
  app.post('/api/accounts', (req) => {
    const b = z
      .object({
        accountKey,
        site,
        accountName: z.string().min(1).max(200),
        valueId: z.number().int().positive().optional(),
        newTeacher: z.string().min(1).max(200).optional(),
        applyExisting: z.boolean(),
      })
      .parse(req.body);
    return s().accounts.link(b);
  });
  app.delete('/api/accounts', (req) => {
    const q = z.object({ accountKey }).parse(req.query);
    s().accounts.unlink(q.accountKey);
    return { ok: true };
  });

  // Sign-in (COL-1) and the Instagram stop (COL-10)
  app.get('/api/signin', () => s().signIn.status());
  app.post('/api/signin/forget', () => {
    s().signIn.forget();
    return s().signIn.status();
  });
  app.get('/api/instagram', () => ({
    stop: s().instagram.stop(),
    browser: s().settings.get('signIn.browser'),
  }));
  app.post('/api/instagram/resume', () => s().instagram.resume());
}
