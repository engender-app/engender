/* Which release notes the What changed sheet owes this installation.

   A release that removes records, changes the Archive format or asks the person to do
   something ships short notes in `notes/<version>.json`, in English and Polish. The
   installation remembers the newest version it has caught up with in the device-local
   `whatChangedSeenVersion`, and owes every bundled release after that one up to the build
   it is running, newest first, so a skipped release still gets its notes.

   Free of Vite and paraglide so it runs on the Node tier; bundledNotes.ts loads the files. */

/** One release's notes: short paragraphs a person reads, one list per app language. */
export interface ReleaseNotes {
  en: string[];
  pl: string[];
}

export type NotesLocale = keyof ReleaseNotes;

/** One release the sheet shows, already in the app's language. */
export interface DueNotes {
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
function parts(version: string): number[] {
  return version.split(/[-+]/, 1)[0].split('.').map((part) => Number(part) || 0);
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

/** The bundled versions newer than `seen` and no newer than `current`, newest first. */
export function dueVersions(bundled: readonly string[], seen: string, current: string): string[] {
  return bundled
    .filter((version) => compareVersions(version, seen) > 0 && compareVersions(version, current) <= 0)
    .sort((a, b) => compareVersions(b, a));
}

/** What to store once the installation has caught up: never an older version than the
    one stored, so reinstalling an older build cannot set up a replay. */
export function nextSeenVersion(stored: string | null, current: string): string {
  const seen = lastSeenVersion(stored);
  return compareVersions(current, seen) > 0 ? current : seen;
}

/** `./notes/1.3.0.json` to `1.3.0`. */
export function noteVersion(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.json$/, '');
}
