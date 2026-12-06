/* The notes themselves, Today's once-per-version toast and the record of having read
   them. Loaded on demand; unread.ts holds what the first paint needs. Each notes file is
   its own chunk, fetched only when the What changed sheet opens. */

import { getLocale } from '$lib/paraglide/runtime';
import { m } from '$lib/paraglide/messages';
import { prefs } from '$lib/data/prefs/store.svelte';
import { toast } from '$lib/stores/toasts.svelte';
import { ui } from '$lib/stores/ui.svelte';
import type { ListedNotes } from './releaseNotes';
import { announcement, nextSeenVersion } from './readRecord';
import { listed, notesByVersion } from './unread';

/** "Updated to <version>" with a way into the sheet, once per version, unless that
    release's notes say `announce: false`. Only then is its notes chunk fetched. */
export async function announceUpdate(): Promise<void> {
  const version = announcement(listed, prefs.whatChangedSeenVersion, prefs.whatChangedAnnouncedVersion, __APP_VERSION__);
  if (!version) return;
  prefs.whatChangedAnnouncedVersion = version;
  const notes = await notesByVersion.get(version.split(/[-+]/, 1)[0])?.();
  if (notes?.announce === false) return;
  toast(m.what_changed_updated({ version }), {
    actionLabel: m.what_changed(),
    onAction: () => (ui.whatChangedOpen = true),
    kind: 'what-changed'
  });
}

/** Every release's notes, newest first, in the app's language. */
export function loadListedNotes(): Promise<ListedNotes[]> {
  const locale = getLocale();
  return Promise.all(listed.map(async (version) => ({ version, paragraphs: (await notesByVersion.get(version)!())[locale] })));
}

/** The notes were opened: the dot goes and stays down until a newer release. */
export function markCaughtUp(): void {
  const next = nextSeenVersion(prefs.whatChangedSeenVersion, __APP_VERSION__);
  if (next !== prefs.whatChangedSeenVersion) prefs.whatChangedSeenVersion = next;
}
