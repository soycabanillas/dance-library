// Phone access (PHN-1, ADR 0010). Changing it is only allowed from the Mac itself.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { AppError } from '../errors.ts';
import { isLocalRequest } from '../domain/access.ts';

export function registerPhoneRoutes(app: FastifyInstance, ctx: AppContext): void {
  const phones = () => ctx.services.phones;
  const macOnly = (req: {
    method: string;
    headers: Record<string, string | string[] | undefined>;
  }) => {
    if (!isLocalRequest(req))
      throw new AppError(403, 'forbidden', 'Phone access can only be changed on the Mac');
  };

  app.get('/api/phones', () => phones().status());
  app.post('/api/phones/detect', async (req) => {
    macOnly(req);
    return phones().detect();
  });
  app.put('/api/phones', (req) => {
    macOnly(req);
    const b = z
      .object({
        enabled: z.boolean(),
        host: z.string().max(300).nullable().optional(),
        login: z.string().max(300).nullable().optional(),
      })
      .parse(req.body);
    return phones().update({
      enabled: b.enabled,
      ...(b.host !== undefined ? { host: b.host } : {}),
      ...(b.login !== undefined ? { login: b.login } : {}),
    });
  });
}
