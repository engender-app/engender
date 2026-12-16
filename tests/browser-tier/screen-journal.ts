import type { Journal } from '#lib/data/journal/journal.ts';
import { attachJournal, journalIsOpen } from '#lib/data/live/journal.svelte.ts';
import { hydrateReference } from '#lib/data/live/reference.svelte.ts';

/** Attaches an already-open journal without creating, resetting or closing it. */
export async function prepareScreenJournal(raw: Journal): Promise<void> {
  const journal = attachJournal(raw);
  await hydrateReference(journal);
  journalIsOpen();
}
