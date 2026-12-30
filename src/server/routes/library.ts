// Categories, tags, practice list and trash routes.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { VIDEO_ID } from '../paths.ts';

const numId = z.object({ id: z.coerce.number().int().positive() });
const videoId = z.string().regex(VIDEO_ID);

export function registerLibraryRoutes(app: FastifyInstance, ctx: AppContext): void {
  const s = () => ctx.services;

  // Category groups and values (ORG-1…ORG-4)
  app.get('/api/categories', () => s().categories.groups());
  app.post('/api/groups', (req) => {
    const { name } = z.object({ name: z.string().min(1).max(100) }).parse(req.body);
    return { id: s().categories.createGroup(name) };
  });
  app.patch('/api/groups/:id', (req) => {
    const { id } = numId.parse(req.params);
    const { name } = z.object({ name: z.string().min(1).max(100) }).parse(req.body);
    s().categories.renameGroup(id, name);
    return { ok: true };
  });
  app.put('/api/groups/order', (req) => {
    const { ids } = z.object({ ids: z.array(z.number().int().positive()) }).parse(req.body);
    s().categories.reorderGroups(ids);
    return { ok: true };
  });
  app.delete('/api/groups/:id', (req) => {
    const { id } = numId.parse(req.params);
    s().categories.deleteGroup(id);
    return { ok: true };
  });
  app.post('/api/values', (req) => {
    const b = z
      .object({
        groupId: z.number().int().positive(),
        name: z.string().min(1).max(100),
        parentId: z.number().int().positive().nullable().optional(),
      })
      .parse(req.body);
    return { id: s().categories.createValue(b.groupId, b.name, b.parentId ?? null) };
  });
  app.patch('/api/values/:id', (req) => {
    const { id } = numId.parse(req.params);
    const b = z
      .object({
        name: z.string().min(1).max(100).optional(),
        parentId: z.number().int().positive().nullable().optional(),
      })
      .parse(req.body);
    s().categories.updateValue(id, {
      ...(b.name !== undefined ? { name: b.name } : {}),
      ...(b.parentId !== undefined ? { parentId: b.parentId } : {}),
    });
    return { ok: true };
  });
  app.put('/api/values/order', (req) => {
    const { ids } = z.object({ ids: z.array(z.number().int().positive()) }).parse(req.body);
    s().categories.reorderValues(ids);
    return { ok: true };
  });
  app.post('/api/values/:id/merge', (req) => {
    const { id } = numId.parse(req.params);
    const { intoId } = z.object({ intoId: z.number().int().positive() }).parse(req.body);
    s().categories.mergeValue(id, intoId);
    return { ok: true };
  });
  app.delete('/api/values/:id', (req) => {
    const { id } = numId.parse(req.params);
    s().categories.deleteValue(id);
    return { ok: true };
  });

  // Tags (ORG-5)
  app.get('/api/tags', (req) => {
    const { q } = z.object({ q: z.string().max(100).optional() }).parse(req.query);
    return q !== undefined ? s().categories.suggestTags(q) : s().categories.tags();
  });
  app.patch('/api/tags/:id', (req) => {
    const { id } = numId.parse(req.params);
    const { name } = z.object({ name: z.string().min(1).max(100) }).parse(req.body);
    s().categories.renameTag(id, name);
    return { ok: true };
  });
  app.post('/api/tags/merge', (req) => {
    const b = z
      .object({
        ids: z.array(z.number().int().positive()).min(1),
        into: z.string().min(1).max(100),
      })
      .parse(req.body);
    s().categories.mergeTags(b.ids, b.into);
    return { ok: true };
  });
  app.delete('/api/tags/:id', (req) => {
    const { id } = numId.parse(req.params);
    s().categories.deleteTag(id);
    return { ok: true };
  });

  // Practice list (PRC)
  app.get('/api/practice', () => s().practice.list());
  app.post('/api/practice', (req) => {
    const { ids } = z.object({ ids: z.array(videoId).min(1) }).parse(req.body);
    s().practice.add(ids);
    return s().practice.list();
  });
  app.put('/api/practice', (req) => {
    const { ids } = z.object({ ids: z.array(videoId) }).parse(req.body);
    s().practice.reorder(ids);
    return s().practice.list();
  });
  app.post('/api/practice/:id/top', (req) => {
    const { id } = z.object({ id: videoId }).parse(req.params);
    s().practice.moveToTop(id);
    return s().practice.list();
  });
  app.delete('/api/practice/:id', (req) => {
    const { id } = z.object({ id: videoId }).parse(req.params);
    s().practice.remove([id]);
    return s().practice.list();
  });
  app.get('/api/practice/:id/neighbours', (req) => {
    const { id } = z.object({ id: videoId }).parse(req.params);
    return s().practice.neighbours(id);
  });

  // Trash (CLP-4)
  app.get('/api/trash', () => s().trash.list());
  app.post('/api/trash/:id/restore', (req) => {
    const { id } = numId.parse(req.params);
    s().trash.restore(id);
    return { ok: true };
  });
  // The files that no item has (CLP-4.12). Apart from the items, which the previous phone app offers to restore.
  app.get('/api/trash/files', () => ({
    files: s().trash.leftFiles(),
    libraryEmpty: s().trash.libraryEmpty(),
  }));
  app.post('/api/trash/files/:id/add', async (req) => {
    const { id } = numId.parse(req.params);
    const { title } = z.object({ title: z.string().trim().min(1).max(500) }).parse(req.body);
    return { videoId: await s().trash.addLeftFile(id, title) };
  });
  app.post('/api/trash/empty', (req) => {
    // Without them, as from the previous phone app, those files stay (CLP-4.14).
    const body = z
      .object({ files: z.array(z.number().int().positive()).optional() })
      .nullish()
      .parse(req.body);
    return { purged: s().trash.emptyNow(body?.files) };
  });
}
