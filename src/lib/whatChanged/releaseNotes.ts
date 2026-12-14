/* What changed: a short changelog in About, one entry per release from 1.3.0 on.

   Every release ships notes in `notes/<version>.json`, in English and Polish. About lists
   the two newest bundled releases up to the running build, newest first. The installation remembers
   the newest version whose notes it has opened in the device-local
   `whatChangedSeenVersion`: while a newer release's notes are unread, a quiet dot marks the
   way to them, and Today raises one toast per version, remembered in
   `whatChangedAnnouncedVersion`. What the reads write is in readRecord.ts, kept apart so the
   first paint, which only asks whether anything is unread, does not carry it.

   Free of Vite and paraglide so it runs on the Node tier; bundledNotes.ts loads the files. */

import type { Localized } from '../i18n/locales';

/** One release's notes: short paragraphs a person reads, one list per app language, English always and any other
    language that has one; a language without a list reads the English. */
export interface ReleaseNotes extends Localized<string[]> {
  /** false for a release too small to interrupt anyone with: About still lists its notes,
      but Today raises no toast for it. */
  announce?: false;
}

/** One release the sheet shows, already in the app's language. */
export interface ListedNotes {
  version: string;
  paragraphs: string[];
}

/** 1.2.0 kept no record of what it had shown. A journal that has finished onboarding and
    holds none was last opened by 1.2.0 or older: onboarding stamps a new one with the
    version that set it up. */
const BEFORE_THE_RECORD = '1.2.0';

/** major.minor.patch as numbers. A pre-release or build suffix is ignored, so a release
    candidate shows the notes of the release it becomes and the release does not show them
    a second time. */
export function releaseOf(version: string): string {
  return version.split(/[-+]/, 1)[0];
}

function parts(version: string): number[] {
  return releaseOf(version).split('.').map((part) => Number(part) || 0);
}

export function compareVersions(a: string, b: string): number {
  const [left, right] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function lastSeenVersion(stored: string | null): string {
  return stored ?? BEFORE_THE_RECORD;
}

/** `./notes/1.3.0.json` to `1.3.0`. */
export function noteVersion(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.json$/, '');
}

/** How many releases About lists. Older notes still ship but are not shown. */
const LISTED_RELEASES = 2;

/** The newest bundled releases up to the build, newest first: what About lists. */
export function listedVersions(bundled: readonly string[], current: string): string[] {
  return bundled.filter((version) => compareVersions(version, current) <= 0).sort((a, b) => compareVersions(b, a))
    .slice(0, LISTED_RELEASES);
}

/** Whether a release newer than the last one read has notes: the dot is up. */
export function unread(bundled: readonly string[], seen: string | null, current: string): boolean {
  const read = lastSeenVersion(seen);
  return listedVersions(bundled, current).some((version) => compareVersions(version, read) > 0);
}
