/* Which languages install under a manifest of their own. `vite.config.ts` writes the list
   from the files in static/ (`manifest-<language>.webmanifest`), so a translator adds a
   manifest by adding the file, and a language without one installs under the English one. */
import type { Locale } from './locales';

/** The other build configs do not define the list: `manifest.webmanifest` stays as it is there.
    Otherwise `manifest.webmanifest` in the language's own file when it has one. */
export function manifestFor(file: string, locale: Locale): string {
  const own = typeof __BOOT_LANGUAGES__ !== 'undefined' && __BOOT_LANGUAGES__.manifests.includes(locale);
  return own ? file.replace('.webmanifest', `-${locale}.webmanifest`) : file;
}
