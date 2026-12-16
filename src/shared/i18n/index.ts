import { en, type MessageKey } from './en.ts';
import { es } from './es.ts';
import type { LanguageSetting, Locale } from '../types.ts';

export type { MessageKey };
export const dictionaries: Record<Locale, Record<MessageKey, string>> = { en, es };
export const LOCALES: Locale[] = ['en', 'es'];

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export function translator(locale: Locale): Translate {
  const dict = dictionaries[locale];
  return (key, params) => {
    const text = dict[key] ?? en[key] ?? key;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (m, name: string) =>
      params[name] !== undefined ? String(params[name]) : m,
    );
  };
}

/** Resolves the language setting (LNG-1): "auto" follows the Mac's first preferred language. */
export function resolveLocale(
  setting: LanguageSetting,
  systemLanguages: readonly string[],
): Locale {
  if (setting === 'en' || setting === 'es') return setting;
  const first = (systemLanguages[0] ?? 'en').toLowerCase();
  return first.startsWith('es') ? 'es' : 'en';
}
