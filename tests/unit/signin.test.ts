import { createCipheriv, createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ChromiumSignInReader,
  chromiumKey,
  cookieDbPath,
  cookiesFromRows,
  decryptChromiumValue,
  domainMatches,
  toNetscape,
  type CookieRow,
} from '../../src/server/adapters/signin.ts';
import { SignInError } from '../../src/server/adapters/types.ts';
import { isSignedIn, SignedOutError } from '../../src/server/services/signin.ts';
import { FAKE_COOKIES } from '../../src/server/adapters/fakes/index.ts';
import { classifyToolError } from '../../src/server/domain/collections.ts';

// A made-up Keychain password; the encrypted values below are built here, not taken from a browser.
const PASSWORD = 'fake-safe-storage-password';

function encrypt(
  plain: string,
  host: string,
  metaVersion: number,
  password = PASSWORD,
): Uint8Array {
  const c = createCipheriv('aes-128-cbc', chromiumKey(password), Buffer.alloc(16, 0x20));
  const prefix = metaVersion >= 24 ? createHash('sha256').update(host).digest() : Buffer.alloc(0);
  return Buffer.concat([
    Buffer.from('v10'),
    c.update(Buffer.concat([prefix, Buffer.from(plain)])),
    c.final(),
  ]);
}

function row(
  host: string,
  name: string,
  enc: Uint8Array,
  extra: Partial<CookieRow> = {},
): CookieRow {
  return {
    host_key: host,
    name,
    value: '',
    encrypted_value: enc,
    path: '/',
    expires_utc: '0',
    is_secure: 1,
    ...extra,
  };
}

describe('reading the browser sign-in', () => {
  const temp: string[] = [];
  afterAll(() => {
    for (const d of temp) rmSync(d, { recursive: true, force: true });
  });

  it('COL-1.2: decrypts Chromium cookie values, with and without the host hash of newer databases', () => {
    const key = chromiumKey(PASSWORD);
    expect(decryptChromiumValue(encrypt('abc123', '.youtube.com', 24), key, 24)).toBe('abc123');
    expect(decryptChromiumValue(encrypt('old-style', '.youtube.com', 23), key, 23)).toBe(
      'old-style',
    );
    // Wrong key, other prefixes and garbage are rejected, not thrown.
    expect(decryptChromiumValue(encrypt('x', 'h', 24, 'other'), key, 24)).toBeNull();
    expect(decryptChromiumValue(Buffer.from('v11abcdefabcdefabcdef'), key, 24)).toBeNull();
    expect(decryptChromiumValue(Buffer.from('v10'), key, 24)).toBeNull();
  });

  it('COL-1.7: keeps only YouTube, Google and Instagram cookies and skips values that cannot be decrypted', () => {
    const rows = [
      row('.youtube.com', 'SAPISID', encrypt('yt-value', '.youtube.com', 24), {
        expires_utc: '13416451200123456', // larger than a JS safe integer in microseconds: read as text
      }),
      row('accounts.google.com', 'SID', encrypt('g-value', 'accounts.google.com', 24)),
      row('.instagram.com', 'sessionid', encrypt('ig-value', '.instagram.com', 24), {
        is_secure: 0,
      }),
      row('.example.org', 'tracker', encrypt('nope', '.example.org', 24)),
      row('.notyoutube.com', 'x', encrypt('nope', '.notyoutube.com', 24)),
      row('.youtube.com', 'BROKEN', encrypt('bad', '.youtube.com', 24, 'wrong-password')),
      row('.youtube.com', 'PLAIN', new Uint8Array(), { value: 'plain-value', path: '' }),
    ];
    const cookies = cookiesFromRows(rows, PASSWORD, 24, [
      'youtube.com',
      'google.com',
      'instagram.com',
    ]);
    expect(cookies.map((c) => [c.domain, c.name, c.value])).toEqual([
      ['.youtube.com', 'SAPISID', 'yt-value'],
      ['accounts.google.com', 'SID', 'g-value'],
      ['.instagram.com', 'sessionid', 'ig-value'],
      ['.youtube.com', 'PLAIN', 'plain-value'],
    ]);
    expect(cookies[0]!.expires).toBe(1_771_977_600);
    expect(cookies[1]!.expires).toBe(0); // session cookie
    expect(cookies[2]!.secure).toBe(false);
    expect(cookies[3]!.path).toBe('/');
    expect(domainMatches('.m.youtube.com', ['youtube.com'])).toBe(true);
    expect(domainMatches('youtube.com.evil.example', ['youtube.com'])).toBe(false);
  });

  it('COL-1.11: writes a Netscape cookie file for the tools and drops values with tabs or line breaks', () => {
    const text = toNetscape([
      {
        domain: '.youtube.com',
        name: 'A',
        value: 'one',
        path: '/',
        secure: true,
        expires: 1700000000,
      },
      {
        domain: 'www.instagram.com',
        name: 'B',
        value: 'two',
        path: '/x',
        secure: false,
        expires: 0,
      },
      {
        domain: '.youtube.com',
        name: 'C',
        value: 'bad\tvalue',
        path: '/',
        secure: true,
        expires: 0,
      },
      {
        domain: '.youtube.com',
        name: 'D',
        value: 'bad\nvalue',
        path: '/',
        secure: true,
        expires: 0,
      },
    ]);
    const lines = text.trimEnd().split('\n');
    expect(lines[0]).toBe('# Netscape HTTP Cookie File');
    expect(lines.slice(2)).toEqual([
      '.youtube.com\tTRUE\t/\tTRUE\t1700000000\tA\tone',
      'www.instagram.com\tFALSE\t/x\tFALSE\t0\tB\ttwo',
    ]);
  });

  it('COL-1.16, COL-1.17: signed in means the site session cookies are there', () => {
    expect(isSignedIn('youtube', FAKE_COOKIES)).toBe(true);
    expect(isSignedIn('instagram', FAKE_COOKIES)).toBe(true);
    const noIg = FAKE_COOKIES.filter((c) => !c.domain.includes('instagram'));
    expect(isSignedIn('instagram', noIg)).toBe(false);
    const noLogin = FAKE_COOKIES.filter((c) => c.name !== 'LOGIN_INFO');
    expect(isSignedIn('youtube', noLogin)).toBe(false);
  });

  it('COL-1.2: finds the cookie database in a profile (Network/Cookies in newer browsers)', () => {
    const home = mkdtempSync(join(tmpdir(), 'dl-home-'));
    temp.push(home);
    const profile = join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'Default');
    expect(cookieDbPath('chrome', 'Default', home)).toBeNull();
    mkdirSync(join(profile, 'Network'), { recursive: true });
    writeFileSync(join(profile, 'Network', 'Cookies'), '');
    expect(cookieDbPath('chrome', 'Default', home)).toBe(join(profile, 'Network', 'Cookies'));
    writeFileSync(join(profile, 'Cookies'), '');
    expect(cookieDbPath('chrome', 'Default', home)).toBe(join(profile, 'Cookies'));
  });

  it('sign-in: the real reader never runs in tests (no Keychain prompt, no real browser data)', async () => {
    await expect(
      new ChromiumSignInReader().read('chrome', 'Default', ['youtube.com']),
    ).rejects.toBeInstanceOf(SignInError);
  });

  it('COL-1.18, COL-10.7: the signed-out message is not mistaken for an Instagram stop', () => {
    expect(classifyToolError(new SignedOutError('instagram', 'Chrome').message)).toBe('other');
    expect(classifyToolError(new SignedOutError('youtube', 'Chrome').message)).toBe('other');
  });
});
