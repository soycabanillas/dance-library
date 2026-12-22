// What the app says and never asks for in Settings › Collections and on the Collections pages (COL-1, COL-10).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFAULTS } from '../../src/server/services/settings.ts';
import { translator } from '../../src/shared/i18n/index.ts';

const t = translator('en');

describe('sign-in and Instagram: texts, defaults and no password', () => {
  it('COL-1.18, COL-1.19: signed out and not allowed say what to do, naming the site and the browser', () => {
    expect(t('col.refresh.signed-out', { site: 'YouTube', browser: 'Chrome' })).toBe(
      "You're signed out of YouTube in Chrome. Sign in there, then press Refresh.",
    );
    expect(t('col.refresh.not-allowed', { browser: 'Brave' })).toBe(
      "Dance Library couldn't read Brave's sign-in. Allow it in the macOS prompt, then try again.",
    );
  });

  it('COL-10.11: each kind of Instagram stop says what to do: verify the account, wait, or sign in again', () => {
    const browser = 'Chrome';
    expect(t('ig.stop.challenge', { browser })).toMatch(/verify your account.*in Chrome/);
    expect(t('ig.stop.rate-limited', { browser })).toMatch(/Wait a few hours/);
    expect(t('ig.stop.signed-out', { browser })).toMatch(/Sign in to Instagram in Chrome/);
  });

  it('COL-1.1, COL-1.9, COL-1.21, COL-10.1, COL-10.3: the settings start at the values the spec gives', () => {
    expect(SETTING_DEFAULTS).toMatchObject({
      'signIn.browser': 'chrome',
      'signIn.profile': 'Default',
      'signIn.memoryMinutes': 60,
      'instagram.linksUseSignIn': true,
      'instagram.sleepMin': 8,
      'instagram.sleepMax': 15,
      'instagram.spacingSeconds': 45,
    });
  });

  it('COL-1.14: no page has a password field, and no request or setting takes a password', () => {
    const sources = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? sources(join(dir, e.name)) : [join(dir, e.name)],
      );
    const files = sources('src').filter((f) => /\.(ts|tsx|html|sql)$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    // The dictionaries say that none is asked for; the reader gets the browser's own key from the Keychain.
    const mayMention = ['src/shared/i18n/en.ts', 'src/server/adapters/signin.ts'];
    expect(files.filter((f) => /password/i.test(readFileSync(f, 'utf8')))).toEqual(
      expect.arrayContaining(mayMention),
    );
    expect(
      files.filter((f) => !mayMention.includes(f) && /password/i.test(readFileSync(f, 'utf8'))),
    ).toEqual([]);
  });
});
