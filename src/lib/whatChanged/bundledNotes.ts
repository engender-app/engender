/* The notes files bundled with this build, and the installation's record of having read
   them. Each file is its own chunk, fetched only when the What changed sheet opens; the
   list of versions is known without fetching any, so the unread dot costs no request. */

import { getLocale } from '$lib/paraglide/runtime';
import { prefs } from '$lib/data/prefs/store.svelte';
import { announcement, listedVersions, nextSeenVersion, noteVersion, unread, type DueNotes, type ReleaseNotes } from './releaseNotes';

const files = import.meta.glob<ReleaseNotes>('./notes/*.json', { import: 'default' });
const byVersion = new Map(Object.entries(files).map(([path, load]) => [noteVersion(path), load]));
const listed = listedVersions([...byVersion.keys()], __APP_VERSION__);

/** About shows the row only once a release has notes. */
export const hasNotes = listed.length > 0;

/** A release newer than the last notes opened has its own: the dot is up. Reads prefs, so
    a template that calls it follows the record. */
export function whatChangedUnread(): boolean {
  return unread(listed, prefs.whatChangedSeenVersion, __APP_VERSION__);
}

/** The version Today's toast announces, or null. */
export function updateToAnnounce(): string | null {
  return announcement(listed, prefs.whatChangedSeenVersion, prefs.whatChangedAnnouncedVersion, __APP_VERSION__);
}

/** Every release's notes, newest first, in the app's language. */
export function loadListedNotes(): Promise<DueNotes[]> {
  const locale = getLocale();
  return Promise.all(listed.map(async (version) => ({ version, paragraphs: (await byVersion.get(version)!())[locale] })));
}

/** The notes were opened: the dot goes and stays down until a newer release. */
export function markCaughtUp(): void {
  const next = nextSeenVersion(prefs.whatChangedSeenVersion, __APP_VERSION__);
  if (next !== prefs.whatChangedSeenVersion) prefs.whatChangedSeenVersion = next;
}
