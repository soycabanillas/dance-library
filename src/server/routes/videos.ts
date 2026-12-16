// Video routes: list, details, categories/tags per video, bulk edit, markers, loops, thumbnails, previews,
// clips, link ↔ download.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { notFound } from '../errors.ts';
import { VIDEO_ID } from '../paths.ts';

const idParam = z.object({ id: z.string().regex(VIDEO_ID) });
const numId = z.object({ id: z.coerce.number().int().positive() });
const csvNumbers = z
  .string()
  .optional()
  .transform((s) =>
    s
      ? s
          .split(',')
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0)
      : undefined,
  );
const csvStrings = z
  .string()
  .optional()
  .transform((s) =>
    s
      ? s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
      : undefined,
  );

const listQuery = z.object({
  view: z.enum(['all', 'new']).optional(),
  q: z.string().max(500).optional(),
  values: csvNumbers,
  uncategorized: csvNumbers,
  tags: csvStrings,
  kind: z.enum(['local', 'linked']).optional(),
  sort: z.enum(['added', 'recorded', 'title', 'length']).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export function registerVideoRoutes(app: FastifyInstance, ctx: AppContext): void {
  const s = () => ctx.services;

  app.get('/api/videos', (req) => {
    const q = listQuery.parse(req.query);
    return s().videos.list({
      ...(q.view ? { view: q.view } : {}),
      ...(q.q ? { q: q.q } : {}),
      ...(q.values ? { values: q.values } : {}),
      ...(q.uncategorized ? { uncategorized: q.uncategorized } : {}),
      ...(q.tags ? { tags: q.tags } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.sort ? { sort: q.sort } : {}),
      ...(q.dir ? { dir: q.dir } : {}),
      ...(q.offset !== undefined ? { offset: q.offset } : {}),
      ...(q.limit !== undefined ? { limit: q.limit } : {}),
    });
  });

  app.get('/api/videos/:id', (req) => {
    const { id } = idParam.parse(req.params);
    const v = s().videos.get(id);
    if (!v) throw notFound('Video');
    return s().videos.detail(id);
  });

  app.patch('/api/videos/:id', (req) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        title: z.string().max(500).optional(),
        notes: z.string().max(50_000).optional(),
        songTitle: z.string().max(500).optional(),
        songArtist: z.string().max(500).optional(),
        recordedAt: z
          .string()
          .regex(/^(\d{4}-\d{2}-\d{2})?$/)
          .nullable()
          .optional(),
      })
      .parse(req.body);
    return s().videos.updateDetails(id, {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
      ...(body.songTitle !== undefined ? { songTitle: body.songTitle } : {}),
      ...(body.songArtist !== undefined ? { songArtist: body.songArtist } : {}),
      ...(body.recordedAt !== undefined ? { recordedAt: body.recordedAt } : {}),
    });
  });

  app.put('/api/videos/:id/categories', (req) => {
    const { id } = idParam.parse(req.params);
    const { valueIds } = z
      .object({ valueIds: z.array(z.number().int().positive()) })
      .parse(req.body);
    s().videos.setCategories(id, valueIds);
    return s().videos.detail(id);
  });

  app.put('/api/videos/:id/tags', (req) => {
    const { id } = idParam.parse(req.params);
    const { tags } = z.object({ tags: z.array(z.string().max(100)) }).parse(req.body);
    s().videos.setTags(id, tags);
    return s().videos.detail(id);
  });

  app.post('/api/videos/bulk', (req) => {
    const body = z
      .object({
        ids: z.array(z.string().regex(VIDEO_ID)).min(1).max(5000),
        addValues: z.array(z.number().int().positive()).optional(),
        removeValues: z.array(z.number().int().positive()).optional(),
        addTags: z.array(z.string().max(100)).optional(),
        removeTags: z.array(z.string().max(100)).optional(),
        addToPractice: z.boolean().optional(),
        keepOffline: z.boolean().optional(),
        trash: z.boolean().optional(),
      })
      .parse(req.body);
    return s().videos.bulk({
      ids: body.ids,
      ...(body.addValues ? { addValues: body.addValues } : {}),
      ...(body.removeValues ? { removeValues: body.removeValues } : {}),
      ...(body.addTags ? { addTags: body.addTags } : {}),
      ...(body.removeTags ? { removeTags: body.removeTags } : {}),
      ...(body.addToPractice ? { addToPractice: true } : {}),
      ...(body.keepOffline !== undefined ? { keepOffline: body.keepOffline } : {}),
      ...(body.trash ? { trash: true } : {}),
    });
  });

  // Keep offline on phones (OFF-2).
  app.put('/api/videos/:id/offline', (req) => {
    const { id } = idParam.parse(req.params);
    const { keep } = z.object({ keep: z.boolean() }).parse(req.body);
    s().offline.setKeep([id], keep, { strict: true });
    return s().videos.detail(id);
  });
  app.get('/api/offline', () => s().offline.list());

  app.delete('/api/videos/:id', (req) => {
    const { id } = idParam.parse(req.params);
    s().trash.trashVideo(id, 'deleted');
    return { ok: true };
  });

  // Markers (PLY-4) and loops (PLY-3)
  app.post('/api/videos/:id/markers', (req) => {
    const { id } = idParam.parse(req.params);
    const b = z
      .object({ timeMs: z.number().min(0), label: z.string().max(200).default('') })
      .parse(req.body);
    return s().annotations.addMarker(id, b.timeMs, b.label);
  });
  app.patch('/api/markers/:id', (req) => {
    const { id } = numId.parse(req.params);
    const b = z
      .object({ timeMs: z.number().min(0).optional(), label: z.string().max(200).optional() })
      .parse(req.body);
    return s().annotations.updateMarker(id, {
      ...(b.timeMs !== undefined ? { timeMs: b.timeMs } : {}),
      ...(b.label !== undefined ? { label: b.label } : {}),
    });
  });
  app.delete('/api/markers/:id', (req) => {
    const { id } = numId.parse(req.params);
    s().annotations.deleteMarker(id);
    return { ok: true };
  });
  app.post('/api/videos/:id/loops', (req) => {
    const { id } = idParam.parse(req.params);
    const b = z
      .object({
        name: z.string().max(200).default(''),
        startMs: z.number().min(0),
        endMs: z.number().min(0),
      })
      .parse(req.body);
    return s().annotations.addLoop(id, b.name, b.startMs, b.endMs);
  });
  app.patch('/api/loops/:id', (req) => {
    const { id } = numId.parse(req.params);
    const b = z
      .object({
        name: z.string().max(200).optional(),
        startMs: z.number().min(0).optional(),
        endMs: z.number().min(0).optional(),
      })
      .parse(req.body);
    return s().annotations.updateLoop(id, {
      ...(b.name !== undefined ? { name: b.name } : {}),
      ...(b.startMs !== undefined ? { startMs: b.startMs } : {}),
      ...(b.endMs !== undefined ? { endMs: b.endMs } : {}),
    });
  });
  app.delete('/api/loops/:id', (req) => {
    const { id } = numId.parse(req.params);
    s().annotations.deleteLoop(id);
    return { ok: true };
  });

  // Thumbnails and previews (THM)
  app.post('/api/videos/:id/thumbnail', async (req) => {
    const { id } = idParam.parse(req.params);
    const { timeMs } = z.object({ timeMs: z.number().min(0) }).parse(req.body);
    await s().processing.thumbnailAt(id, timeMs);
    return s().videos.detail(id);
  });
  app.post('/api/videos/:id/frames', async (req) => {
    const { id } = idParam.parse(req.params);
    return { frames: await s().processing.frames(id) };
  });
  app.post('/api/videos/:id/preview', (req) => {
    const { id } = idParam.parse(req.params);
    const b = z.object({ startMs: z.number().min(0), durationMs: z.number() }).parse(req.body);
    return { jobId: s().processing.setPreview(id, b.startMs, b.durationMs) };
  });

  // Clips (CLP-1)
  app.post('/api/videos/:id/clips', (req) => {
    const { id } = idParam.parse(req.params);
    const { parts } = z
      .object({
        parts: z
          .array(
            z.object({
              startMs: z.number(),
              endMs: z.number(),
              title: z.string().max(500).optional(),
            }),
          )
          .min(1)
          .max(50),
      })
      .parse(req.body);
    return {
      jobId: s().processing.cutClips(
        id,
        parts.map((p) => ({
          startMs: p.startMs,
          endMs: p.endMs,
          ...(p.title ? { title: p.title } : {}),
        })),
      ),
    };
  });

  // Link ↔ download (LNK-5)
  app.post('/api/videos/:id/download', (req) => {
    const { id } = idParam.parse(req.params);
    return { jobId: s().processing.startDownload(id) };
  });
  app.post('/api/videos/:id/keep-link-only', (req) => {
    const { id } = idParam.parse(req.params);
    s().trash.trashFile(id);
    return s().videos.detail(id);
  });
}
