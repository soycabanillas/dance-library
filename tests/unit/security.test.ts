import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hostName, isCrossSite } from '../../src/server/app.ts';

const req = (method: string, headers: Record<string, string>) => ({ method, headers });

describe('local-only checks', () => {
  it('MAC-2.2: host names are read without the port', () => {
    expect(hostName('localhost:4747')).toBe('localhost');
    expect(hostName('127.0.0.1:4747')).toBe('127.0.0.1');
    expect(hostName('[::1]:4747')).toBe('[::1]');
    expect(hostName('Example.com')).toBe('example.com');
    expect(hostName(undefined)).toBe('');
  });

  it('MAC-2.3, PHN-1.12: changes from other sites are refused; reads and same-site requests are fine', () => {
    expect(isCrossSite(req('POST', { origin: 'https://evil.example' }))).toBe(true);
    expect(isCrossSite(req('DELETE', { 'sec-fetch-site': 'cross-site' }))).toBe(true);
    expect(isCrossSite(req('POST', { origin: 'null' }))).toBe(true);
    expect(isCrossSite(req('POST', { origin: 'http://localhost:4747' }))).toBe(false);
    expect(isCrossSite(req('PATCH', { origin: 'http://127.0.0.1:5173' }))).toBe(false);
    expect(isCrossSite(req('POST', {}))).toBe(false);
    expect(isCrossSite(req('GET', { origin: 'https://evil.example' }))).toBe(false);
  });

  it('MAC-2.1: the real server listens on the configured host (127.0.0.1), not on every interface', () => {
    // main.ts isn't run by tests (it uses the real adapters); the configured host is tested in mac-language.test.ts.
    expect(readFileSync('src/server/main.ts', 'utf8')).toContain(
      'await app.listen({ host: config.host, port: config.port });',
    );
  });
});
