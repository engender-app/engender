/* The notes themselves, Today's once-per-version toast and the record of having read
   them. Loaded on demand; unread.ts holds what the first paint needs. Each notes file is
   its own chunk, fetched only when the What changed sheet opens. */

import { getLocale } from '#lib/paraglide/runtime.js';
import { localized } from '../i18n/locales';
import { m } from '#lib/paraglide/messages.js';
import { prefs } from '#lib/data/prefs/store.svelte.ts';
import { toast } from '#lib/stores/toasts.svelte.ts';
import { ui } from '#lib/stores/ui.svelte.ts';
import { releaseOf, type ListedNotes } from './releaseNotes';
import { announcement, nextSeenVersion } from './readRecord';
import { listed, notesByVersion } from './unread';

/** "Updated to <version>" with a way into the sheet, once per version, unless that
    release's notes say `announce: false`. Its notes chunk is fetched only when an
    announcement is due. Nothing is recorded until the fetch is over: a person who left
    Today meanwhile gets the toast on the next arrival, and notes that fail to load
    announce as usual rather than lose the toast. */
export async function announceUpdate(stillOnToday: () => boolean): Promise<void> {
  const due = () => announcement(listed, prefs.whatChangedSeenVersion, prefs.whatChangedAnnouncedVersion, __APP_VERSION__);
  const version = due();
  if (!version) return;
  const notes = await notesByVersion.get(releaseOf(version))?.().catch(() => undefined);
  if (!stillOnToday() || due() !== version) return;
  prefs.whatChangedAnnouncedVersion = version;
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
  return Promise.all(listed.map(async (version) => ({ version, paragraphs: localized(await notesByVersion.get(version)!(), locale) })));
}

/** The notes were opened: the dot goes and stays down until a newer release. */
export function markCaughtUp(): void {
  const next = nextSeenVersion(prefs.whatChangedSeenVersion, __APP_VERSION__);
  if (next !== prefs.whatChangedSeenVersion) prefs.whatChangedSeenVersion = next;
}
