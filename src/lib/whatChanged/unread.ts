/* The part of What changed every screen needs at once: which releases have notes and
   whether any are unread, for the dot. The notes themselves and the toast's logic load
   on demand from bundledNotes.ts. The list of versions is known without fetching any
   notes, so the dot costs no request. */

import { prefs } from '#lib/data/prefs/store.svelte.ts';
import { listedVersions, noteVersion, unread, type ReleaseNotes } from './releaseNotes';

const files = import.meta.glob<ReleaseNotes>('./notes/*.json', { import: 'default' });
export const notesByVersion = new Map(Object.entries(files).map(([path, load]) => [noteVersion(path), load]));
export const listed = listedVersions([...notesByVersion.keys()], __APP_VERSION__);

/** About shows the row only once a release has notes. */
export const hasNotes = listed.length > 0;

/** A release newer than the last notes opened has its own: the dot is up. Reads prefs, so
    a template that calls it follows the record. */
export function whatChangedUnread(): boolean {
  return unread(listed, prefs.whatChangedSeenVersion, __APP_VERSION__);
}
