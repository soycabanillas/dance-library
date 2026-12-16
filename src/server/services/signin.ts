// Sign-in from the Mac browser (COL-1, ADR 0006): read once (one Keychain prompt), kept in memory only,
// forgotten after a while; handed to each tool run as a private temp cookie file that is deleted afterwards.
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppContext } from '../context.ts';
import {
  SignInError,
  type BrowserCookie,
  type ChromiumBrowser,
  type CookieSource,
  type ToolOptions,
} from '../adapters/types.ts';
import { domainMatches, toNetscape } from '../adapters/signin.ts';
import { needsYouTubeSignIn } from '../domain/collections.ts';
import { errorMessage } from '../errors.ts';
import type { SourceSite } from '../../shared/source-url.ts';
import type {
  CollectionSite,
  SignInBrowser,
  SignInSiteStatus,
  SignInStatus,
} from '../../shared/types.ts';

export const SITE_DOMAINS: Record<CollectionSite, readonly string[]> = {
  youtube: ['youtube.com', 'google.com'],
  instagram: ['instagram.com'],
};
const ALL_DOMAINS = [...SITE_DOMAINS.youtube, ...SITE_DOMAINS.instagram];
const CHROMIUM = new Set<SignInBrowser>(['chrome', 'brave', 'edge', 'chromium', 'vivaldi']);

/** You are signed out of a site in the browser (COL-1). */
export class SignedOutError extends Error {
  readonly site: CollectionSite;
  constructor(site: CollectionSite, browser: string) {
    super(
      `You're signed out of ${site === 'youtube' ? 'YouTube' : 'Instagram'} in ${browser}. Sign in there, then try again.`,
    );
    this.name = 'SignedOutError';
    this.site = site;
  }
}

/** Signed in = the site's session cookies are present. */
export function isSignedIn(site: CollectionSite, cookies: readonly BrowserCookie[]): boolean {
  const names = new Set(
    cookies.filter((c) => domainMatches(c.domain, SITE_DOMAINS[site])).map((c) => c.name),
  );
  if (site === 'youtube') {
    return (names.has('SAPISID') || names.has('__Secure-3PAPISID')) && names.has('LOGIN_INFO');
  }
  return names.has('sessionid');
}

const BROWSER_LABEL: Record<SignInBrowser, string> = {
  chrome: 'Chrome',
  brave: 'Brave',
  edge: 'Edge',
  chromium: 'Chromium',
  vivaldi: 'Vivaldi',
  firefox: 'Firefox',
  safari: 'Safari',
};

export function createSignInService(ctx: AppContext) {
  let memory: {
    cookies: BrowserCookie[];
    browser: SignInBrowser;
    profile: string;
    lastUsedMs: number;
  } | null = null;
  let pending: Promise<BrowserCookie[]> | null = null;
  const sites: Record<CollectionSite, SignInSiteStatus> = {
    youtube: 'unknown',
    instagram: 'unknown',
  };
  /** Per-library folder for temp cookie files, outside the library (never backed up). */
  const tempRoot = join(
    tmpdir(),
    'dance-library-signin',
    createHash('sha256').update(ctx.paths.root).digest('hex').slice(0, 16),
  );

  const nowMs = () => ctx.adapters.clock.now().getTime();
  const browser = () => ctx.services.settings.get('signIn.browser');
  const profile = () => ctx.services.settings.get('signIn.profile');
  const ttlMs = () => Math.max(1, ctx.services.settings.get('signIn.memoryMinutes')) * 60_000;

  function valid(): boolean {
    if (!memory) return false;
    if (memory.browser !== browser() || memory.profile !== profile()) return false;
    return nowMs() - memory.lastUsedMs <= ttlMs();
  }

  /** All three sites' cookies, from memory or read now (one Keychain prompt). */
  async function cookies(): Promise<BrowserCookie[]> {
    if (valid()) {
      memory!.lastUsedMs = nowMs();
      return memory!.cookies;
    }
    memory = null;
    if (!pending) {
      const b = browser();
      const p = profile();
      pending = (async () => {
        try {
          const read = await ctx.adapters.signIn.read(b as ChromiumBrowser, p, ALL_DOMAINS);
          memory = { cookies: read, browser: b, profile: p, lastUsedMs: nowMs() };
          for (const site of ['youtube', 'instagram'] as const) {
            sites[site] = isSignedIn(site, read) ? 'signed-in' : 'signed-out';
          }
          ctx.log.info({ browser: b, count: read.length }, 'browser sign-in read');
          return read;
        } catch (e) {
          if (e instanceof SignInError && (e.kind === 'not-allowed' || e.kind === 'timeout')) {
            sites.youtube = 'not-allowed';
            sites.instagram = 'not-allowed';
          }
          ctx.log.warn({ browser: b, err: errorMessage(e) }, 'browser sign-in not read');
          throw e;
        } finally {
          pending = null;
        }
      })();
    }
    return pending;
  }

  function writeCookieFile(list: BrowserCookie[]): { dir: string; path: string } {
    mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
    const dir = mkdtempSync(join(tempRoot, 'run-'));
    chmodSync(dir, 0o700);
    const path = join(dir, 'cookies.txt');
    writeFileSync(path, toNetscape(list), { mode: 0o600 });
    return { dir, path };
  }

  const service = {
    /** Removes this library's temp cookie folder: at start (leftovers of a crash) and at close. */
    cleanupLeftovers(): void {
      rmSync(tempRoot, { recursive: true, force: true });
    },

    /** Folder where temp cookie files are written (tests check it is emptied). */
    tempRoot(): string {
      return tempRoot;
    },

    label(): string {
      return BROWSER_LABEL[browser()];
    },

    /**
     * Runs `fn` with the site's sign-in as a cookie source. Chromium browsers: a 0600 temp file, deleted after.
     * Firefox/Safari: the tool reads the browser itself. `requireSignedIn` throws SignedOutError when the
     * session cookies are missing.
     */
    async withCookies<T>(
      site: CollectionSite,
      fn: (src: CookieSource) => Promise<T>,
      opts: { requireSignedIn?: boolean } = {},
    ): Promise<T> {
      const b = browser();
      if (!CHROMIUM.has(b)) return fn({ kind: 'browser', spec: b });
      const all = await cookies();
      const mine = all.filter((c) => domainMatches(c.domain, SITE_DOMAINS[site]));
      if (opts.requireSignedIn && !isSignedIn(site, mine)) {
        sites[site] = 'signed-out';
        throw new SignedOutError(site, BROWSER_LABEL[b]);
      }
      const file = writeCookieFile(mine);
      try {
        return await fn({ kind: 'file', path: file.path });
      } finally {
        rmSync(file.dir, { recursive: true, force: true });
      }
    },

    /**
     * yt-dlp work on a library video with the sign-in rules (COL-1):
     * - Instagram: with the Instagram sign-in (setting, on by default) and 3 s between requests (COL-10);
     * - YouTube: without; one retry with the sign-in when the video is private, age-restricted or members-only;
     * - other sites: without.
     */
    async forSource<T>(
      site: SourceSite | 'file' | null,
      fn: (opts: ToolOptions) => Promise<T>,
    ): Promise<T> {
      if (site === 'instagram') {
        if (!ctx.services.settings.get('instagram.linksUseSignIn')) return fn({ sleepRequests: 3 });
        return service.withCookies('instagram', (cookies) => fn({ cookies, sleepRequests: 3 }));
      }
      if (site !== 'youtube') return fn({});
      try {
        return await fn({});
      } catch (e) {
        if (!needsYouTubeSignIn(errorMessage(e))) throw e;
        ctx.log.info('retrying a YouTube video with the sign-in');
        return service.withCookies('youtube', (cookies) => fn({ cookies }));
      }
    },

    status(): SignInStatus {
      const inMemory = valid();
      return {
        browser: browser(),
        profile: profile(),
        inMemory,
        forgetAt: inMemory ? new Date(memory!.lastUsedMs + ttlMs()).toISOString() : null,
        sites: { ...sites },
      };
    },

    /** "Forget sign-in now". */
    forget(): void {
      memory = null;
      sites.youtube = 'unknown';
      sites.instagram = 'unknown';
    },

    /** Marks a site signed out after a tool said so (e.g. a login redirect). */
    markSignedOut(site: CollectionSite): void {
      sites[site] = 'signed-out';
    },
  };
  return service;
}

export type SignInService = ReturnType<typeof createSignInService>;
