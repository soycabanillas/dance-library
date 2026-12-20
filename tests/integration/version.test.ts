import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import pkg from '../../package.json' with { type: 'json' };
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
});
