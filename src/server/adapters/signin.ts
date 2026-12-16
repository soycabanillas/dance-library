// Reads the YouTube/Instagram sign-in from a Chromium browser on macOS (COL-1, ADR 0006).
// One Keychain prompt per read; the key and the copied database are discarded right after.
import { copyFileSync, existsSync, mkdtempSync, rmSync, chmodSync } from 'node:fs';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  SignInError,
  type BrowserCookie,
  type ChromiumBrowser,
  type SignInReader,
} from './types.ts';
import { run, ToolError } from './process.ts';

interface BrowserInfo {
  /** Folder under ~/Library/Application Support. */
  dir: string;
  /** Keychain item: service "<x> Safe Storage", account "<x>". */
  keychain: string;
  label: string;
}

export const CHROMIUM_BROWSERS: Record<ChromiumBrowser, BrowserInfo> = {
  chrome: { dir: 'Google/Chrome', keychain: 'Chrome', label: 'Chrome' },
  brave: { dir: 'BraveSoftware/Brave-Browser', keychain: 'Brave', label: 'Brave' },
  edge: { dir: 'Microsoft Edge', keychain: 'Microsoft Edge', label: 'Edge' },
  chromium: { dir: 'Chromium', keychain: 'Chromium', label: 'Chromium' },
  vivaldi: { dir: 'Vivaldi', keychain: 'Vivaldi', label: 'Vivaldi' },
};

/** AES key from the Keychain password (Chromium on macOS: PBKDF2-SHA1, "saltysalt", 1003 rounds). */
export function chromiumKey(password: string): Buffer {
  return pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1');
}

/**
 * Decrypts one `encrypted_value` (`v10` + AES-128-CBC, IV of 16 spaces). Since cookie DB version 24 the plaintext
 * starts with SHA-256(host_key), which is dropped. Returns null when the value can't be decrypted.
 */
export function decryptChromiumValue(
  encrypted: Uint8Array,
  key: Buffer,
  metaVersion: number,
): string | null {
  const buf = Buffer.from(encrypted);
  if (buf.length <= 3 || buf.subarray(0, 3).toString('latin1') !== 'v10') return null;
  try {
    const d = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    let plain = Buffer.concat([d.update(buf.subarray(3)), d.final()]);
    if (metaVersion >= 24) plain = plain.subarray(32);
    return plain.toString('utf8');
  } catch {
    return null;
  }
}

/** True when a cookie's domain belongs to one of the wanted sites (`youtube.com` matches `.m.youtube.com`). */
export function domainMatches(cookieDomain: string, wanted: readonly string[]): boolean {
  const d = cookieDomain.replace(/^\./, '').toLowerCase();
  return wanted.some((w) => d === w || d.endsWith(`.${w}`));
}

export interface CookieRow {
  host_key: string;
  name: string;
  value: string;
  encrypted_value: Uint8Array;
  path: string;
  /** Microseconds since 1601-01-01, as text (it doesn't fit a JS number exactly). */
  expires_utc: string;
  is_secure: number;
}

/** Turns cookie rows into cookies, decrypting where needed. Rows that fail to decrypt are skipped. */
export function cookiesFromRows(
  rows: CookieRow[],
  password: string,
  metaVersion: number,
  domains: readonly string[],
): BrowserCookie[] {
  const key = chromiumKey(password);
  const out: BrowserCookie[] = [];
  for (const r of rows) {
    if (!domainMatches(r.host_key, domains)) continue;
    const value =
      r.value ||
      (r.encrypted_value?.length ? decryptChromiumValue(r.encrypted_value, key, metaVersion) : '');
    if (value === null) continue;
    const micro = Number(r.expires_utc || 0);
    out.push({
      domain: r.host_key,
      name: r.name,
      value,
      path: r.path || '/',
      secure: !!r.is_secure,
      expires: micro > 0 ? Math.max(0, Math.floor(micro / 1e6 - 11644473600)) : 0,
    });
  }
  return out;
}

/** Netscape cookie file (what yt-dlp and gallery-dl read with `--cookies`). */
export function toNetscape(cookies: readonly BrowserCookie[]): string {
  const lines = [
    '# Netscape HTTP Cookie File',
    '# Written by Dance Library for one tool run; deleted after.',
  ];
  for (const c of cookies) {
    if (/[\t\r\n]/.test(c.name + c.value + c.domain + c.path)) continue;
    lines.push(
      [
        c.domain,
        c.domain.startsWith('.') ? 'TRUE' : 'FALSE',
        c.path,
        c.secure ? 'TRUE' : 'FALSE',
        String(c.expires),
        c.name,
        c.value,
      ].join('\t'),
    );
  }
  return lines.join('\n') + '\n';
}

/** Cookie database of a profile (older Chromium: `<profile>/Cookies`; newer: `<profile>/Network/Cookies`). */
export function cookieDbPath(
  browser: ChromiumBrowser,
  profile: string,
  home = homedir(),
): string | null {
  const base = join(
    home,
    'Library',
    'Application Support',
    CHROMIUM_BROWSERS[browser].dir,
    profile,
  );
  for (const p of [join(base, 'Cookies'), join(base, 'Network', 'Cookies')]) {
    if (existsSync(p)) return p;
  }
  return null;
}

const KEYCHAIN_TIMEOUT_MS = 2 * 60 * 1000;

export class ChromiumSignInReader implements SignInReader {
  async read(
    browser: ChromiumBrowser,
    profile: string,
    domains: readonly string[],
    signal?: AbortSignal,
  ): Promise<BrowserCookie[]> {
    // Tests never read the real browser, except the opt-in live account tests (`DL_LIVE_ACCOUNTS=1`).
    if (process.env.DL_TEST === '1' && process.env.DL_LIVE_ACCOUNTS !== '1') {
      throw new SignInError('unsupported', 'Reading the browser sign-in is disabled in tests');
    }
    const info = CHROMIUM_BROWSERS[browser];
    if (!/^[\w .-]{1,100}$/.test(profile) || profile.includes('..')) {
      throw new SignInError('no-profile', `Unknown ${info.label} profile "${profile}"`);
    }
    const src = cookieDbPath(browser, profile);
    if (!src)
      throw new SignInError('no-profile', `No ${info.label} profile "${profile}" on this Mac`);

    const dir = mkdtempSync(join(tmpdir(), 'dl-cookiedb-'));
    chmodSync(dir, 0o700);
    try {
      const copy = join(dir, 'Cookies');
      copyFileSync(src, copy);
      for (const suffix of ['-wal', '-journal']) {
        if (existsSync(src + suffix)) copyFileSync(src + suffix, copy + suffix);
      }
      let password: string;
      try {
        const { stdout } = await run(
          '/usr/bin/security',
          [
            'find-generic-password',
            '-w',
            '-a',
            info.keychain,
            '-s',
            `${info.keychain} Safe Storage`,
          ],
          { timeoutMs: KEYCHAIN_TIMEOUT_MS, ...(signal ? { signal } : {}) },
        );
        password = stdout.trim();
      } catch (e) {
        if (e instanceof ToolError && e.code === null) {
          throw new SignInError(
            'timeout',
            `The Keychain prompt for ${info.label} was not answered`,
          );
        }
        throw new SignInError('not-allowed', `Access to ${info.label}'s sign-in was not allowed`);
      }
      const db = new DatabaseSync(copy, { readOnly: true });
      try {
        const meta = db.prepare("SELECT value FROM meta WHERE key = 'version'").get() as
          { value: string } | undefined;
        const rows = db
          .prepare(
            `SELECT host_key, name, value, encrypted_value, path,
                    CAST(expires_utc AS TEXT) AS expires_utc, is_secure FROM cookies`,
          )
          .all() as unknown as CookieRow[];
        return cookiesFromRows(rows, password, Number(meta?.value ?? 0), domains);
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
