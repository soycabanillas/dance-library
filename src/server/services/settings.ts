import type { AppContext } from '../context.ts';
import type { InstagramStop, LanguageSetting, Quality, SignInBrowser } from '../../shared/types.ts';

export interface StoredSettings {
  quality: Quality;
  language: LanguageSetting;
  /** null = <library>/Inbox */
  inboxPath: string | null;
  backupPath: string | null;
  downloadSpacingSeconds: number;
  'queue.network.paused': boolean;
  'queue.process.paused': boolean;
  lastToolUpdate: { at: string; ok: boolean; output: string } | null;
  /** Phase 2: where the sign-in is read from, and how long it is kept in memory (COL-1). */
  'signIn.browser': SignInBrowser;
  'signIn.profile': string;
  'signIn.memoryMinutes': number;
  /** Use the Instagram sign-in for Instagram links (resolve, download). */
  'instagram.linksUseSignIn': boolean;
  /** gallery-dl seconds between requests, and seconds between Instagram jobs (COL-10). */
  'instagram.sleepMin': number;
  'instagram.sleepMax': number;
  'instagram.spacingSeconds': number;
  /** Set when Instagram asked to verify / slow down / sign in: all Instagram work is stopped (COL-10). */
  'instagram.stop': InstagramStop | null;
  /** Phase 3: phone access through `tailscale serve` (PHN-1, ADR 0010). */
  'phones.enabled': boolean;
  'phones.host': string | null;
  'phones.login': string | null;
  /** Phase 3: the first N of the practice list are kept offline (OFF-2); 0 = off. */
  'offline.practiceTopN': number;
  /** Which library this is, to know its own backups (BAK-6.6 to BAK-6.8); see `LibraryIdentity`. */
  'library.id': string | null;
  'library.formerIds': string[];
  'library.mayAdopt': boolean;
  'library.restored': boolean;
  'library.restoredFrom': Record<string, string | null>;
  /** By video ID, the files a restore couldn't read that no column tells about (BAK-6.14). */
  'library.missingFiles': Record<string, string[]>;
  /**
   * By backup (`backupKey` of its manifest), the files (`<video ID>/<name>`) of which that drive has a copy it can't
   * read and whose time in the library couldn't be changed, so nothing else tells its next backup to write them again
   * (BAK-4.13).
   */
  'library.badCopies': Record<string, string[]>;
  /**
   * The backup (`backupKey` of its manifest) that no backup replaces by itself before `until`: a restore couldn't read an
   * older file there, which the next one replaces (BAK-4.21). `path`: the chosen drive, once it was seen to have it.
   */
  'library.backupWaits': { backup: string; until: string; path: string | null } | null;
}

export const SETTING_DEFAULTS: StoredSettings = {
  quality: 720,
  language: 'auto',
  inboxPath: null,
  backupPath: null,
  downloadSpacingSeconds: 15,
  'queue.network.paused': false,
  'queue.process.paused': false,
  lastToolUpdate: null,
  'signIn.browser': 'chrome',
  'signIn.profile': 'Default',
  'signIn.memoryMinutes': 60,
  'instagram.linksUseSignIn': true,
  'instagram.sleepMin': 8,
  'instagram.sleepMax': 15,
  'instagram.spacingSeconds': 45,
  'instagram.stop': null,
  'phones.enabled': false,
  'phones.host': null,
  'phones.login': null,
  'offline.practiceTopN': 10,
  'library.id': null,
  'library.formerIds': [],
  'library.mayAdopt': false,
  'library.restored': false,
  'library.restoredFrom': {},
  'library.missingFiles': {},
  'library.badCopies': {},
  'library.backupWaits': null,
};

export function createSettingsService(ctx: AppContext) {
  return {
    get<K extends keyof StoredSettings>(key: K): StoredSettings[K] {
      const row = ctx.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
      if (!row) return SETTING_DEFAULTS[key];
      try {
        return JSON.parse(row.value) as StoredSettings[K];
      } catch {
        return SETTING_DEFAULTS[key];
      }
    },
    set<K extends keyof StoredSettings>(key: K, value: StoredSettings[K]): void {
      ctx.db.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        key,
        JSON.stringify(value),
      );
    },
    inboxPath(): string {
      return this.get('inboxPath') ?? ctx.paths.defaultInbox;
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
