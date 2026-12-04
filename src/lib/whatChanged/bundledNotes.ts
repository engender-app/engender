/* The notes files bundled with this build, and the installation's record of having read
   them. Each file is its own chunk, fetched only when an installation owes it; the list
   of versions is known without fetching any. Loaded on demand by the layout, so none of
   this is on the first load. */

import { getLocale } from '$lib/paraglide/runtime';
import { prefs } from '$lib/data/prefs/store.svelte';
import { dueVersions, lastSeenVersion, nextSeenVersion, noteVersion, type DueNotes, type ReleaseNotes } from './releaseNotes';

const files = import.meta.glob<ReleaseNotes>('./notes/*.json', { import: 'default' });
const byVersion = new Map(Object.entries(files).map(([path, load]) => [noteVersion(path), load]));

/** The notes this installation owes, newest first, in the app's language. */
export async function loadDueNotes(): Promise<DueNotes[]> {
  const versions = dueVersions([...byVersion.keys()], lastSeenVersion(prefs.whatChangedSeenVersion), __APP_VERSION__);
  const locale = getLocale();
  return Promise.all(versions.map(async (version) => ({ version, paragraphs: (await byVersion.get(version)!())[locale] })));
}

/** Caught up with the running version: the notes were read, or there were none. */
export function markCaughtUp(): void {
  const next = nextSeenVersion(prefs.whatChangedSeenVersion, __APP_VERSION__);
  if (next !== prefs.whatChangedSeenVersion) prefs.whatChangedSeenVersion = next;
}
