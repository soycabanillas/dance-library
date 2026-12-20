import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import pkg from '../../package.json' with { type: 'json' };
import { healthProblems } from '../../scripts/lib/ops.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

const open: Harness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function appWithClient(buildInfo: string | null) {
  const client = mkdtempSync(join(tmpdir(), 'dl-client-'));
  dirs.push(client);
  writeFileSync(join(client, 'index.html'), '<!doctype html><title>Dance Library</title>');
  if (buildInfo !== null) writeFileSync(join(client, 'build-info.json'), buildInfo);
  const h = await createHarness({ config: { clientDir: client } });
  open.push(h);
  return h.app();
}

const get = (host = 'localhost:4747') => ({
  method: 'GET' as const,
  url: '/api/version',
  headers: { host },
});

describe('GET /api/version', () => {
  it("MAC-3.3, MAC-3.4, MAC-3.5, MAC-3.6: answers the server's version and the commit and time of the build it serves", async () => {
    const app = await appWithClient(
      JSON.stringify({
        version: pkg.version,
        commit: 'abc1234',
        builtAt: '2026-12-16T18:40:00.000Z',
      }),
    );
    const res = await app.inject(get());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      version: pkg.version,
      commit: 'abc1234',
      builtAt: '2026-12-16T18:40:00.000Z',
    });
  });

  it('MAC-3.4, MAC-3.5: without a build, or with an unreadable build-info.json, commit and time are null', async () => {
    for (const info of [null, '{ not json', JSON.stringify({ commit: 'not-a-commit' })]) {
      const app = await appWithClient(info);
      expect((await app.inject(get())).json()).toEqual({
        version: pkg.version,
        commit: null,
        builtAt: null,
      });
    }
  });

  it('MAC-3.6: follows the same access rules as other reads', async () => {
    const app = await appWithClient(null);
    expect((await app.inject(get('127.0.0.1:4747'))).statusCode).toBe(200);
    expect((await app.inject(get('evil.example.com'))).statusCode).toBe(403);
  });

  it("MAC-3.4: the version is the server's own, even when the build it serves says another", async () => {
    const app = await appWithClient(
      JSON.stringify({ version: '0.0.1', commit: 'abc1234', builtAt: '2026-12-16T18:40:00.000Z' }),
    );
    expect((await app.inject(get())).json()).toEqual({
      version: pkg.version,
      commit: 'abc1234',
      builtAt: '2026-12-16T18:40:00.000Z',
    });
  });

  it('MAC-3.6: a phone reads it through Tailscale only while phone access is on, like any other read', async () => {
    const app = await appWithClient(null);
    const h = open.at(-1)!;
    const fromPhone = (host: string) => ({
      method: 'GET' as const,
      url: '/api/version',
      headers: {
        host,
        'x-forwarded-for': '100.101.102.103',
        'tailscale-user-login': 'dancer@example.test',
      },
    });
    const d = await h.api<{ host: string; login: string }>('POST', '/api/phones/detect');
    expect((await app.inject(fromPhone(d.host))).statusCode).toBe(403);
    await h.api('PUT', '/api/phones', { enabled: true, host: d.host, login: d.login });
    expect((await app.inject(fromPhone(d.host))).statusCode).toBe(200);
  });

  it('MAC-3.11: the deploy check fails unless /api/version answers the version and commit just deployed', async () => {
    const app = await appWithClient(
      JSON.stringify({
        version: pkg.version,
        commit: 'abc1234',
        builtAt: '2026-12-16T18:40:00.000Z',
      }),
    );
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    // Only the version problems: this client folder has no sw.js or manifest, and there's no app log.
    const versionProblems = async (version: string, commit: string) =>
      (
        await healthProblems({
          port,
          appLog: join(dirs.at(-1)!, 'app.log'),
          since: new Date(),
          expect: { version, commit },
        })
      ).filter((p) => p.includes('/api/version'));
    expect(await versionProblems(pkg.version, 'abc1234')).toEqual([]);
    expect(await versionProblems('9.9.9', 'abc1234')).toEqual([
      `/api/version says ${pkg.version}, expected 9.9.9.`,
    ]);
    expect(await versionProblems(pkg.version, 'def5678')).toEqual([
      '/api/version says commit abc1234, expected def5678.',
    ]);
    // npm run deploy runs this check after the restart with what it deployed, and stops on any problem.
    expect(readFileSync('scripts/deploy.ts', 'utf8')).toContain(
      'expect: { version, commit: short },',
    );
  });
});
