/* The app's languages. The list is `locales` in project.inlang/settings.json, compiled by
   Paraglide into the runtime this reads, so a language added there is a language here
   with no edit in this file. Where a language has content of its own (a manifest, a set of
   release notes, a spoken-rate figure), the English entry is the rule's fallback. */
import { baseLocale, locales, type Locale } from '../paraglide/runtime';

export { baseLocale, locales };
export type { Locale };

/** Paraglide's runtime types the base language as a plain string, so the type spells it out;
    tests/node/i18n/locales.test.ts holds it to project.inlang/settings.json. */
export type BaseLocale = 'en';

/** What a person can pick as the app's language: one of `locales`, or follow the device. */
export type LanguageChoice = 'system' | Locale;

/** Content a language may have of its own: English is required, the rest is optional. */
export type Localized<T> = Record<BaseLocale, T> & Partial<Record<Locale, T>>;

/** A language's own entry, or the base language's. */
export function localized<T>(by: Localized<T>, locale: Locale): T {
  return by[locale] ?? by[baseLocale as BaseLocale];
}

/** The app language a language tag asks for: "pl-PL" is "pl". Null when the app has none. */
export function localeOfTag(tag: unknown): Locale | null {
  if (typeof tag !== 'string') return null;
  const lower = tag.toLowerCase();
  const find = (code: string) => locales.find((locale) => locale.toLowerCase() === code);
  return find(lower) ?? find(lower.split('-')[0]) ?? null;
}

/** The language's name in itself, capitalised: "English", "Polski". A tag the runtime
    does not know stays the tag. */
export function endonym(locale: Locale): string {
  const name = new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale;
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

/** The tag numbers and dates are formatted with. English follows the UK day-month order the
    app has always used; every other language formats as itself. */
const REGIONAL_TAGS: Partial<Record<Locale, string>> = { en: 'en-GB', pl: 'pl-PL' };
export function formattingTag(locale: Locale): string {
  return REGIONAL_TAGS[locale] ?? locale;
}
