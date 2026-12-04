/* What opening the notes and announcing an update write to the installation's record
   (releaseNotes.ts). Its own module so the first paint does not carry it: Today's dot needs
   only unread(), and these run once the notes or the toast are on their way. */

import { compareVersions, lastSeenVersion, unread } from './releaseNotes';

/** What to store once the notes are opened: never an older version than the one stored,
    so reinstalling an older build cannot mark old notes unread again. */
export function nextSeenVersion(stored: string | null, current: string): string {
  const seen = lastSeenVersion(stored);
  return compareVersions(current, seen) > 0 ? current : seen;
}

/** The version Today's toast announces, or null. Once per version: a newer update is
    announced although an older announcement was never read. */
export function announcement(bundled: readonly string[], seen: string | null, announced: string | null, current: string): string | null {
  if (!unread(bundled, seen, current)) return null;
  return announced !== null && compareVersions(announced, current) >= 0 ? null : current;
}
