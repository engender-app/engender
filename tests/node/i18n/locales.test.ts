import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bootLanguages, manifestLocales, readLocales } from '../../../scripts/locales.mjs';
import { baseLocale, endonym, formattingTag, localeOfTag, locales, localized } from '../../../src/lib/i18n/locales';
import { manifestFor } from '../../../src/lib/i18n/manifests';

describe('the one list of languages', () => {
  it('is the list in project.inlang/settings.json, for the app and for the scripts', () => {
    const settings = JSON.parse(readFileSync('project.inlang/settings.json', 'utf8'));
    expect([...locales]).toEqual(settings.locales);
    expect(readLocales().locales).toEqual(settings.locales);
    expect(baseLocale).toBe(settings.baseLocale);
    // BaseLocale in locales.ts spells the base language out.
    expect(baseLocale).toBe('en');
  });

  it('has a catalogue file for every listed language', () => {
    for (const locale of locales) expect(() => readFileSync(`messages/${locale}.json`)).not.toThrow();
  });

  it('names each language in itself', () => {
    expect(endonym('en')).toBe('English');
    expect(endonym('pl')).toBe('Polski');
  });

  it('reads a language tag as the listed language it equals or starts with', () => {
    expect(localeOfTag('pl')).toBe('pl');
    expect(localeOfTag('PL-pl')).toBe('pl');
    expect(localeOfTag('en-GB')).toBe('en');
    expect(localeOfTag('de-DE')).toBeNull();
    expect(localeOfTag(null)).toBeNull();
  });

  it('falls back to English where a language has no content of its own', () => {
    const rates = { en: 1, pl: 2 };
    expect(localized(rates, 'pl')).toBe(2);
    expect(localized(rates, 'xx' as never)).toBe(1);
    expect(localized({ en: 'base' }, 'pl')).toBe('base');
  });

  it('formats dates and numbers as the language itself unless the app names a region', () => {
    expect(formattingTag('en')).toBe('en-GB');
    expect(formattingTag('pl')).toBe('pl-PL');
    expect(formattingTag('xx' as never)).toBe('xx');
  });

  it('gives the pre-paint script the list, the manifests and the disguised name of each language', () => {
    const boot = bootLanguages();
    expect(boot.locales).toEqual([...locales]);
    expect(boot.baseLocale).toBe(baseLocale);
    expect(boot.manifests).toEqual(manifestLocales());
    expect(boot.manifests).toContain('pl');
    expect(boot.disguised.en).toBe('Notes');
    expect(boot.disguised.pl).toBe('Notatki');
  });

  it('points a language at its own manifest when the file exists, and at the English one otherwise', () => {
    expect(manifestFor('manifest.webmanifest', 'pl')).toBe('manifest-pl.webmanifest');
    expect(manifestFor('manifest-notes.webmanifest', 'pl')).toBe('manifest-notes-pl.webmanifest');
    expect(manifestFor('manifest.webmanifest', 'en')).toBe('manifest.webmanifest');
  });
});
