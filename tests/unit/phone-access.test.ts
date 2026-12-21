import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TailscaleCommand } from '../../src/server/adapters/tailscale.ts';
import {
  checkAccess,
  isCrossSite,
  isLocalRequest,
  normalizePhoneHost,
  PHONE_ACCESS_OFF,
  type PhoneAccess,
} from '../../src/server/domain/access.ts';
import {
  parseServeStatus,
  parseTailscaleStatus,
  proxiesTo,
} from '../../src/server/domain/tailscale.ts';

const HOST = 'dance-mac.tail1234.ts.net';
const ON: PhoneAccess = { enabled: true, host: HOST, login: 'me@example.test' };
const ANY_USER: PhoneAccess = { enabled: true, host: HOST, login: null };
const req = (method: string, headers: Record<string, string>) => ({ method, headers });
const phone = (extra: Record<string, string> = {}) => ({
  host: HOST,
  'x-forwarded-for': '100.64.0.2',
  'tailscale-user-login': 'me@example.test',
  ...extra,
});

describe('phone access (ADR 0010)', () => {
  it('PHN-1.4: reads a phone address however it is typed or detected', () => {
    expect(normalizePhoneHost('dance-mac.tail1234.ts.net')).toBe(HOST);
    expect(normalizePhoneHost('  https://Dance-Mac.Tail1234.ts.net/ ')).toBe(HOST);
    expect(normalizePhoneHost('dance-mac.tail1234.ts.net.')).toBe(HOST);
    expect(normalizePhoneHost('dance-mac.tail1234.ts.net:443')).toBe(HOST);
    for (const bad of [
      '',
      'localhost',
      '127.0.0.1',
      'mac',
      'a b.ts.net',
      'x.ts.net:8443',
      '-x.ts.net',
    ])
      expect(normalizePhoneHost(bad), bad).toBeNull();
  });

  it('PHN-1.9, PHN-1.10, PHN-1.11: local requests work as before; the phone address only while phone access is on', () => {
    expect(checkAccess(req('GET', { host: 'localhost:4747' }), PHONE_ACCESS_OFF)).toEqual({
      ok: true,
      via: 'local',
    });
    expect(checkAccess(req('GET', phone()), PHONE_ACCESS_OFF)).toEqual({
      ok: false,
      reason: 'host',
    });
    expect(checkAccess(req('GET', phone()), { ...ON, enabled: false })).toEqual({
      ok: false,
      reason: 'host',
    });
    expect(checkAccess(req('GET', phone()), ON)).toEqual({ ok: true, via: 'phone' });
    expect(checkAccess(req('GET', phone({ host: `${HOST}:443` })), ON).ok).toBe(true);
    expect(checkAccess(req('GET', phone({ host: `${HOST}:8443` })), ON).ok).toBe(false);
    expect(checkAccess(req('GET', phone({ host: 'other-mac.tail1234.ts.net' })), ON)).toEqual({
      ok: false,
      reason: 'host',
    });
    expect(checkAccess(req('GET', phone({ host: 'evil.example' })), ON).ok).toBe(false);
  });

  it("PHN-1.10: the phone address needs Tailscale's identity header, matching your account when saved", () => {
    const noLogin = phone();
    delete (noLogin as Record<string, string>)['tailscale-user-login'];
    // Funnel (public internet) traffic and tagged devices have no identity header.
    expect(checkAccess(req('GET', noLogin), ON)).toEqual({ ok: false, reason: 'identity' });
    expect(checkAccess(req('GET', phone({ 'tailscale-user-login': '  ' })), ON).ok).toBe(false);
    // A device shared with someone else's account.
    expect(
      checkAccess(req('GET', phone({ 'tailscale-user-login': 'friend@example.test' })), ON),
    ).toEqual({
      ok: false,
      reason: 'identity',
    });
    expect(
      checkAccess(req('GET', phone({ 'tailscale-user-login': 'Me@Example.TEST' })), ON).ok,
    ).toBe(true);
    // No saved account: any user of the tailnet, but the header is still required.
    expect(
      checkAccess(req('GET', phone({ 'tailscale-user-login': 'friend@example.test' })), ANY_USER)
        .ok,
    ).toBe(true);
    expect(checkAccess(req('GET', noLogin), ANY_USER).ok).toBe(false);
  });

  it('PHN-1.6, PHN-1.10: a proxied request with a local Host is held to the phone rules too', () => {
    // If `tailscale serve` passed Host 127.0.0.1, its X-Forwarded-For still marks it as proxied.
    const proxied = { host: '127.0.0.1:4747', 'x-forwarded-for': '100.64.0.2' };
    expect(checkAccess(req('GET', proxied), PHONE_ACCESS_OFF)).toEqual({
      ok: false,
      reason: 'host',
    });
    expect(checkAccess(req('GET', proxied), ON)).toEqual({ ok: false, reason: 'identity' });
    expect(
      checkAccess(req('GET', { ...proxied, 'tailscale-user-login': 'me@example.test' }), ON),
    ).toEqual({ ok: true, via: 'phone' });
    expect(isLocalRequest(req('GET', proxied))).toBe(false);
    expect(isLocalRequest(req('GET', { host: 'localhost:4747' }))).toBe(true);
    expect(isLocalRequest(req('GET', phone()))).toBe(false);
  });

  it('PHN-1.12: changes are accepted from the phone origin only while phone access is on', () => {
    const post = (origin: string, a: PhoneAccess) => isCrossSite(req('POST', { origin }), a);
    expect(post(`https://${HOST}`, ON)).toBe(false);
    expect(post(`https://${HOST}:443`, ON)).toBe(false);
    expect(post(`https://${HOST}`, PHONE_ACCESS_OFF)).toBe(true);
    expect(post(`http://${HOST}`, ON)).toBe(true);
    // Someone else's ts.net page (for example a Funnel site) must not drive the API.
    expect(post('https://evil-node.other-tailnet.ts.net', ON)).toBe(true);
    expect(post('http://localhost:4747', ON)).toBe(false);
    expect(
      checkAccess(req('POST', phone({ origin: 'https://evil-node.other-tailnet.ts.net' })), ON),
    ).toEqual({ ok: false, reason: 'cross-site' });
    expect(checkAccess(req('DELETE', phone({ origin: `https://${HOST}` })), ON).ok).toBe(true);
    expect(checkAccess(req('POST', phone({ 'sec-fetch-site': 'cross-site' })), ON).ok).toBe(false);
  });

  it('PHN-1.10: the phone address is matched in any letter case', () => {
    expect(checkAccess(req('GET', phone({ host: HOST.toUpperCase() })), ON)).toEqual({
      ok: true,
      via: 'phone',
    });
    expect(checkAccess(req('GET', phone({ host: 'Dance-Mac.Tail1234.TS.net:443' })), ON).ok).toBe(
      true,
    );
  });

  it('MAC-2.3, PHN-1.12: POST, PUT, PATCH and DELETE are checked, a null Origin is refused, local origins on any port pass, reads are not checked', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(isCrossSite(req(method, { origin: 'https://evil.example' }), ON)).toBe(true);
      expect(isCrossSite(req(method, { origin: 'null' }), ON)).toBe(true);
      expect(isCrossSite(req(method, { origin: 'http://127.0.0.1:5173' }), ON)).toBe(false);
      expect(isCrossSite(req(method, { origin: 'http://localhost:4748' }), ON)).toBe(false);
    }
    expect(isCrossSite(req('GET', { origin: 'https://evil.example' }), ON)).toBe(false);
  });

  it('PHN-1.4, PHN-1.7, PHN-1.8: reads the Tailscale CLI JSON defensively', () => {
    expect(
      parseTailscaleStatus({
        BackendState: 'Running',
        Self: { DNSName: 'Dance-Mac.tail1234.ts.net.', UserID: 42 },
        User: { '42': { LoginName: 'me@example.test' } },
      }),
    ).toEqual({ state: 'Running', dnsName: HOST, login: 'me@example.test' });
    for (const junk of [null, 'text', 42, [], {}, { Self: 'x', User: [] }, { Self: { UserID: 1 } }])
      expect(parseTailscaleStatus(junk)).toEqual({ state: null, dnsName: null, login: null });

    const serve = {
      TCP: { '443': { HTTPS: true } },
      Web: {
        [`${HOST}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:4747' } } },
        'other.tail1234.ts.net:8443': { Handlers: { '/files': { Path: '/tmp' } } },
        garbage: 7,
      },
      AllowFunnel: { [`${HOST}:443`]: true },
    };
    expect(parseServeStatus(serve)).toEqual([
      { host: HOST, port: 443, proxy: 'http://127.0.0.1:4747', funnel: true },
      { host: 'other.tail1234.ts.net', port: 8443, proxy: null, funnel: false },
    ]);
    expect(parseServeStatus(null)).toEqual([]);
    expect(proxiesTo('http://127.0.0.1:4747', 4747)).toBe(true);
    expect(proxiesTo('http://localhost:4747/', 4747)).toBe(true);
    expect(proxiesTo('4747', 4747)).toBe(true);
    expect(proxiesTo('http://127.0.0.1:4748', 4747)).toBe(false);
    expect(proxiesTo('http://192.168.1.5:4747', 4747)).toBe(false);
    expect(proxiesTo(null, 4747)).toBe(false);
  });
});

describe('Tailscale CLI adapter', () => {
  it('PHN-1.4, PHN-1.7, PHN-1.8: runs `status --json` and `serve status --json` read only, and copes with a missing CLI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-tailscale-'));
    const bin = join(dir, 'tailscale');
    const log = join(dir, 'calls.log');
    writeFileSync(
      bin,
      `#!/bin/sh
echo "$@" >> "${log}"
if [ "$1" = "status" ]; then echo '{"BackendState":"Running","Self":{"DNSName":"${HOST}.","UserID":1},"User":{"1":{"LoginName":"me@example.test"}}}'; exit 0; fi
if [ "$1" = "serve" ]; then echo 'not json'; exit 0; fi
exit 1
`,
    );
    chmodSync(bin, 0o755);
    const raw = await new TailscaleCommand({ paths: [bin] }).status();
    expect(parseTailscaleStatus(raw?.status)).toEqual({
      state: 'Running',
      dnsName: HOST,
      login: 'me@example.test',
    });
    expect(raw?.serve).toBeNull();
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      'status --json',
      'serve status --json',
    ]);
    expect(await new TailscaleCommand({ paths: [join(dir, 'missing')] }).status()).toBeNull();
  });
});
