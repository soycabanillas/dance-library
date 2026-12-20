import { describe, expect, it } from 'vitest';
import { en } from '../../src/shared/i18n/en.ts';
import { es } from '../../src/shared/i18n/es.ts';
import { dictionaries, LOCALES, resolveLocale, translator } from '../../src/shared/i18n/index.ts';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('interface language', () => {
  it('LNG-1.5: English and Spanish have exactly the same keys', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    expect(LOCALES).toEqual(['en', 'es']);
  });

  it('LNG-1.4: every translation has the same placeholders and is not empty', () => {
    for (const locale of LOCALES) {
      const dict = dictionaries[locale];
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        expect(dict[key].trim(), `${locale} ${key}`).not.toBe('');
        expect(placeholders(dict[key]), `${locale} ${key}`).toEqual(placeholders(en[key]));
      }
    }
  });

  it('LNG-1.3: "automatic" follows the Mac language; Spanish variants map to Spanish', () => {
    expect(resolveLocale('auto', ['es-ES', 'en-US'])).toBe('es');
    expect(resolveLocale('auto', ['es-419'])).toBe('es');
    expect(resolveLocale('auto', ['en-US', 'es-ES'])).toBe('en');
    expect(resolveLocale('auto', ['fr-FR'])).toBe('en');
    expect(resolveLocale('auto', [])).toBe('en');
    expect(resolveLocale('es', ['en-US'])).toBe('es');
    expect(resolveLocale('en', ['es-ES'])).toBe('en');
  });

  it('LNG-1.4: the translator fills placeholders', () => {
    expect(translator('es')('library.count', { count: 3 })).toBe(
      es['library.count'].replace('{count}', '3'),
    );
    expect(translator('en')('trash.daysLeft', { days: 5 })).toBe('5 days left');
  });

  it('LNG-1.4: every Spanish string is translated, except names that are the same in both languages', () => {
    const sameInBoth = new Set([
      'app.name',
      'status.error',
      'add.placeholder',
      'player.back5',
      'player.fwd5',
      'settings.lang.en',
      'settings.lang.es',
      'col.youtube',
      'col.instagram',
    ]);
    for (const key of Object.keys(en) as (keyof typeof en)[])
      if (!sameInBoth.has(key)) expect(es[key], key).not.toBe(en[key]);
  });

  it('MAC-3.10: the running version, the notice and its Reload button are in English and Spanish', () => {
    for (const key of [
      'diag.onMac',
      'diag.onDevice',
      'diag.builtAt',
      'diag.versionDiffers',
      'diag.reload',
    ] as const) {
      expect(en[key].trim(), key).not.toBe('');
      expect(es[key], key).not.toBe(en[key]);
    }
  });
});
