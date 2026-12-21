import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import type { Settings } from '../../src/shared/types.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { makeVideo } from '../helpers/fixtures.ts';

const open: Harness[] = [];
async function harness(opts: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness(opts);
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

describe('only this Mac', () => {
  it('MAC-2.1, PHN-1.1: the server listens on 127.0.0.1 only', async () => {
    const h = await harness();
    expect(h.ctx.config.host).toBe('127.0.0.1');
    const app = await h.app();
    await app.listen({ host: h.ctx.config.host, port: 0 });
    const addr = app.server.address() as AddressInfo;
    expect(addr.address).toBe('127.0.0.1');
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/settings`);
    expect(res.status).toBe(200);
  });

  it('MAC-2.2: requests for another host name get 403, for the API and for media files', async () => {
    const h = await harness();
    const id = makeVideo(h, 'A');
    const app = await h.app();
    for (const host of ['evil.example', 'dancelibrary.local:4747', '192.168.1.20:4747']) {
      expect((await app.inject({ url: '/api/videos', headers: { host } })).statusCode).toBe(403);
      expect(
        (await app.inject({ url: `/media/${id}/thumb.jpg`, headers: { host } })).statusCode,
      ).toBe(403);
    }
    for (const host of ['localhost:4747', '127.0.0.1:4747', '[::1]:4747'])
      expect((await app.inject({ url: '/api/videos', headers: { host } })).statusCode).toBe(200);
  });

  it('MAC-2.3, PHN-1.12: data-changing requests from another site get 403 and change nothing', async () => {
    const h = await harness();
    const id = makeVideo(h, 'Keep me');
    const app = await h.app();
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/videos/${id}`,
      headers: { host: 'localhost:4747', origin: 'https://evil.example' },
    });
    expect(res.statusCode).toBe(403);
    const res2 = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${id}`,
      headers: {
        host: 'localhost:4747',
        'sec-fetch-site': 'cross-site',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ title: 'pwned' }),
    });
    expect(res2.statusCode).toBe(403);
    const v = await h.api<{ title: string; deletedAt: string | null }>('GET', `/api/videos/${id}`);
    expect(v).toMatchObject({ title: 'Keep me', deletedAt: null });
    const ok = await app.inject({
      method: 'PATCH',
      url: `/api/videos/${id}`,
      headers: {
        host: 'localhost:4747',
        origin: 'http://localhost:4747',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ title: 'Renamed here' }),
    });
    expect(ok.statusCode).toBe(200);
  });
});

describe('language', () => {
  it('LNG-1.1, LNG-1.3, LNG-1.7: Automatic follows the Mac language; English or Español can be chosen and is kept', async () => {
    const h = await harness();
    h.system.langs = ['es-ES', 'en-US'];
    expect(await h.api<Settings>('GET', '/api/settings')).toMatchObject({
      language: 'auto',
      locale: 'es',
    });
    h.system.langs = ['fr-FR', 'es-ES'];
    expect((await h.api<Settings>('GET', '/api/settings')).locale).toBe('en');
    expect(await h.api<Settings>('PATCH', '/api/settings', { language: 'es' })).toMatchObject({
      language: 'es',
      locale: 'es',
    });
    await h.api('PATCH', '/api/settings', { language: 'de' }, 400);
    // A new app on the same library keeps the choice.
    const again = await harness({ libraryRoot: h.ctx.config.libraryRoot });
    expect(await again.api<Settings>('GET', '/api/settings')).toMatchObject({
      language: 'es',
      locale: 'es',
    });
  });
});

describe('download tools', () => {
  it('the download tools are updated weekly and the result is shown in Diagnostics', async () => {
    const h = await harness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    const check = () => h.ctx.services.diagnostics.checkToolUpdate();
    expect(await check()).toBe(true);
    expect(h.updater.calls).toBe(1);
    expect(await check()).toBe(false);
    clock.advanceDays(7);
    expect(await check()).toBe(false);
    clock.advanceDays(1);
    expect(await check()).toBe(true);
    expect(h.updater.calls).toBe(2);
    const d = await h.api<{ lastToolUpdate: { at: string; ok: boolean } }>(
      'GET',
      '/api/diagnostics',
    );
    expect(d.lastToolUpdate).toMatchObject({ at: clock.now().toISOString(), ok: true });
  });
});
