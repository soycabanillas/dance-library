import type { AppContext } from '../context.ts';
import type { LanguageSetting, Quality } from '../../shared/types.ts';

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
