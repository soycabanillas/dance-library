import { afterEach, describe, expect, it } from 'vitest';
import type { InjectOptions } from 'fastify';
import type { PhoneAccessStatus, Settings, TailscaleDetection } from '../../src/shared/types.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';
import { makeVideo } from '../helpers/fixtures.ts';

const PHONE = 'dance-mac.tailnet-example.ts.net';
const open: Harness[] = [];
async function harness(): Promise<Harness> {
  const h = await createHarness();
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** A request as `tailscale serve` forwards it from a phone of the tailnet. */
function fromPhone(
  method: InjectOptions['method'],
  url: string,
  opts: { login?: string | null; origin?: string; body?: unknown; host?: string } = {},
): InjectOptions {
  const headers: Record<string, string> = {
    host: opts.host ?? PHONE,
    'x-forwarded-for': '100.101.102.103',
    'x-forwarded-proto': 'https',
  };
  if (opts.login !== null) headers['tailscale-user-login'] = opts.login ?? 'dancer@example.test';
  if (opts.origin) headers.origin = opts.origin;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  return {
    method,
    url,
    headers,
    ...(opts.body !== undefined ? { payload: JSON.stringify(opts.body) } : {}),
  };
}

async function turnOn(h: Harness): Promise<void> {
  const d = await h.api<TailscaleDetection>('POST', '/api/phones/detect');
  await h.api('PUT', '/api/phones', { enabled: true, host: d.host, login: d.login });
}

describe('phone access through Tailscale', () => {
  it('PHN-1: the phone address is refused until phone access is turned on on the Mac', async () => {
    const h = await harness();
    h.tailscale.servePort = h.ctx.config.port;
    const app = await h.app();
    expect((await app.inject(fromPhone('GET', '/api/settings'))).statusCode).toBe(403);
    expect((await h.api<PhoneAccessStatus>('GET', '/api/phones')).enabled).toBe(false);

    const d = await h.api<TailscaleDetection>('POST', '/api/phones/detect');
    expect(d).toEqual({
      installed: true,
      running: true,
      host: PHONE,
      login: 'dancer@example.test',
      serving: true,
      funnel: false,
    });
    const on = await h.api<PhoneAccessStatus>('PUT', '/api/phones', {
      enabled: true,
      host: d.host,
      login: d.login,
    });
    expect(on).toMatchObject({ enabled: true, host: PHONE, url: `https://${PHONE}` });

    const res = await app.inject(fromPhone('GET', '/api/settings'));
    expect(res.statusCode).toBe(200);
    expect((JSON.parse(res.body) as Settings).quality).toBe(720);
    // Media and the app itself too.
    expect((await app.inject(fromPhone('GET', '/api/health'))).statusCode).toBe(200);

    await h.api('PUT', '/api/phones', { enabled: false });
    expect((await app.inject(fromPhone('GET', '/api/settings'))).statusCode).toBe(403);
    // The address is kept for next time.
    expect((await h.api<PhoneAccessStatus>('GET', '/api/phones')).host).toBe(PHONE);
  });

  it('PHN-1: without Tailscale identity, or as someone else, the phone address is refused', async () => {
    const h = await harness();
    await turnOn(h);
    const app = await h.app();
    // Funnel traffic and tagged devices carry no Tailscale-User-Login.
    const funnel = await app.inject(fromPhone('GET', '/api/videos', { login: null }));
    expect(funnel.statusCode).toBe(403);
    expect(JSON.parse(funnel.body)).toMatchObject({ error: 'forbidden' });
    expect(
      (await app.inject(fromPhone('GET', '/api/videos', { login: 'friend@example.test' })))
        .statusCode,
    ).toBe(403);
    expect((await app.inject(fromPhone('GET', '/api/videos'))).statusCode).toBe(200);
    // Another ts.net name is not this Mac.
    expect(
      (await app.inject(fromPhone('GET', '/api/videos', { host: 'other.tailnet-example.ts.net' })))
        .statusCode,
    ).toBe(403);
  });

  it('PHN-1: a phone can change data from the phone origin, but never phone access itself', async () => {
    const h = await harness();
    await turnOn(h);
    const v = makeVideo(h, 'From the phone');
    const app = await h.app();
    const ok = await app.inject(
      fromPhone('PATCH', `/api/videos/${v}`, {
        origin: `https://${PHONE}`,
        body: { notes: 'edited on the phone' },
      }),
    );
    expect(ok.statusCode).toBe(200);
    const evil = await app.inject(
      fromPhone('PATCH', `/api/videos/${v}`, {
        origin: 'https://someone.other-tailnet.ts.net',
        body: { notes: 'evil' },
      }),
    );
    expect(evil.statusCode).toBe(403);

    for (const r of [
      fromPhone('PUT', '/api/phones', { origin: `https://${PHONE}`, body: { enabled: false } }),
      fromPhone('POST', '/api/phones/detect', { origin: `https://${PHONE}` }),
    ]) {
      const res = await app.inject(r);
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body)).toMatchObject({
        message: 'Phone access can only be changed on the Mac',
      });
    }
    expect((await h.api<PhoneAccessStatus>('GET', '/api/phones')).enabled).toBe(true);
    // Reading the status from the phone is fine.
    expect((await app.inject(fromPhone('GET', '/api/phones'))).statusCode).toBe(200);
  });

  it('PHN-1: detection copes with Tailscale missing, stopped, or not serving this app', async () => {
    const h = await harness();
    h.tailscale.installed = false;
    expect(await h.api<TailscaleDetection>('POST', '/api/phones/detect')).toEqual({
      installed: false,
      running: false,
      host: null,
      login: null,
      serving: false,
      funnel: false,
    });
    h.tailscale.installed = true;
    h.tailscale.state = 'Stopped';
    h.tailscale.servePort = 9999;
    expect(await h.api<TailscaleDetection>('POST', '/api/phones/detect')).toMatchObject({
      installed: true,
      running: false,
      serving: false,
    });
    h.tailscale.servePort = h.ctx.config.port;
    h.tailscale.funnel = true;
    expect(await h.api<TailscaleDetection>('POST', '/api/phones/detect')).toMatchObject({
      serving: true,
      funnel: true,
    });
  });

  it('PHN-1: a typed address is checked; access needs an address; no account means any tailnet user', async () => {
    const h = await harness();
    await h.api('PUT', '/api/phones', { enabled: true }, 400);
    await h.api('PUT', '/api/phones', { enabled: true, host: 'not an address' }, 400);
    await h.api('PUT', '/api/phones', { enabled: true, host: 'localhost' }, 400);
    const s = await h.api<PhoneAccessStatus>('PUT', '/api/phones', {
      enabled: true,
      host: `https://${PHONE.toUpperCase()}/`,
      login: null,
    });
    expect(s).toMatchObject({ enabled: true, host: PHONE, login: null });
    const app = await h.app();
    expect(
      (await app.inject(fromPhone('GET', '/api/health', { login: 'anyone@example.test' })))
        .statusCode,
    ).toBe(200);
    expect((await app.inject(fromPhone('GET', '/api/health', { login: null }))).statusCode).toBe(
      403,
    );
  });
});
