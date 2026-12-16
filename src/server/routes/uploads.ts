// Phone uploads (PHN-2, ADR 0011): create or resume, append chunks with Upload-Offset, read, cancel.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { badRequest } from '../errors.ts';
import { MAX_CHUNK_BYTES, parseUploadOffset } from '../domain/uploads.ts';
import { UploadConflict } from '../services/uploads.ts';

const CHUNK_TYPES = ['application/offset+octet-stream', 'application/octet-stream'];

export function registerUploadRoutes(app: FastifyInstance, ctx: AppContext): void {
  const uploads = () => ctx.services.uploads;
  const idParam = z.object({ id: z.string().min(1).max(40) });

  // A chunk is read into memory first, so a request cut off mid-chunk stores nothing.
  app.addContentTypeParser(
    CHUNK_TYPES,
    { parseAs: 'buffer', bodyLimit: MAX_CHUNK_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.post('/api/uploads', (req) => {
    const b = z
      .object({
        name: z.string().max(1000),
        size: z.number().int(),
        quickHash: z.string().max(100),
        type: z.string().max(100).optional(),
      })
      .parse(req.body);
    return uploads().create(b);
  });

  app.get('/api/uploads/:id', (req) => uploads().get(idParam.parse(req.params).id));

  app.patch('/api/uploads/:id', { bodyLimit: MAX_CHUNK_BYTES }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const offset = parseUploadOffset(req.headers['upload-offset']);
    if (offset === null) throw badRequest('Upload-Offset header missing or invalid');
    if (!Buffer.isBuffer(req.body))
      throw badRequest('Send the chunk as application/offset+octet-stream');
    try {
      const info = await uploads().append(id, offset, req.body);
      return reply.header('upload-offset', String(info.offset)).send(info);
    } catch (e) {
      if (e instanceof UploadConflict) {
        return reply
          .code(409)
          .header('upload-offset', String(e.offset))
          .send({ error: e.code, message: e.message, offset: e.offset });
      }
      throw e;
    }
  });

  app.delete('/api/uploads/:id', async (req) => {
    await uploads().cancel(idParam.parse(req.params).id);
    return { ok: true };
  });
}
