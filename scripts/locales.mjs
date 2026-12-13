/* The one list of app languages for the scripts. It is `locales` in
   project.inlang/settings.json, the file Paraglide and Weblate already read;
   the app reads the same list through the compiled runtime
   (src/lib/i18n/locales.ts). The default root is this checkout, wherever the script
   is run from; `root` is for another one. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = join(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} [root] @returns {{ locales: string[], baseLocale: string }} */
export function readLocales(root = HERE) {
  const settings = JSON.parse(readFileSync(join(root, 'project.inlang', 'settings.json'), 'utf8'));
  return { locales: settings.locales, baseLocale: settings.baseLocale };
}

export const { locales: LOCALES, baseLocale: BASE_LOCALE } = readLocales();

/** The languages other than the base one, in list order. */
export const OTHER_LOCALES = LOCALES.filter((locale) => locale !== BASE_LOCALE);

/** The languages with their own web manifest (`static/manifest-<language>.webmanifest`); the
    others install under the English one. @param {string} [root] */
export function manifestLocales(root = HERE) {
  const { locales } = readLocales(root);
  return readdirSync(join(root, 'static')).flatMap((file) => {
    const locale = file.match(/^manifest-([\w-]+)\.webmanifest$/)?.[1];
    return locale && locales.includes(locale) ? [locale] : [];
  });
}

/** What the document's pre-paint script needs to pick a language and name a disguised tab:
    the list, the languages with a manifest of their own, and the disguise name in each
    language (a language without one reads the base language's). @param {string} [root] */
export function bootLanguages(root = HERE) {
  const { locales, baseLocale } = readLocales(root);
  /** @type {Record<string, string>} */
  const disguised = {};
  for (const locale of locales) {
    const name = JSON.parse(readFileSync(join(root, 'messages', `${locale}.json`), 'utf8')).disguise_name;
    if (name) disguised[locale] = name;
  }
  return { locales, baseLocale, manifests: manifestLocales(root), disguised };
}
