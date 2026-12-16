<script lang="ts">
  /* The bar over Journal and Search while entries are picked: the photo bar's own box
     (HoldSelectBar.svelte), with the three things an entry can be given in bulk. Starring
     and unstarring change the picks and say so. Trashing moves them to Trash with one
     Undo for the batch, the way a single entry's delete does (EntryEditor.svelte), so it
     asks nothing first.

     A write that fails leaves its entry picked and says so; the ones that landed are not
     undone. */
  import { m } from '#lib/paraglide/messages.js';
  import { journal } from '#lib/data/live/journal.svelte.ts';
  import { restoreEntries, writeEach } from '#lib/data/entrySelection.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { UNDO_WINDOW_MS } from '#lib/stores/undoWindow.ts';
  import Icon from './Icon.svelte';
  import HoldSelectBar from './HoldSelectBar.svelte';
  import type { HoldSelection } from './kit/holdSelect.svelte';

  let {
    selection,
    scope
  }: {
    selection: HoldSelection;
    /** The screen the rows are on: what Back closes picking on. */
    scope: HTMLElement | undefined;
  } = $props();

  let busy = $state(false);

  /** Runs one write over every pick and settles the selection: all landed, picking ends;
      otherwise only the entries that failed stay picked. */
  async function apply(write: (id: number) => Promise<unknown>, landed: (done: number[]) => void) {
    if (busy || selection.ids.length === 0) return;
    busy = true;
    try {
      const { done, failed } = await writeEach(selection.ids.map(Number), write);
      if (failed.length === 0) selection.clear();
      else selection.retain((id) => failed.includes(Number(id)));
      if (done.length > 0) landed(done);
      if (failed.length > 0) toast(m.write_failed(), { kind: 'failed' });
    } finally {
      busy = false;
    }
  }

  const star = (next: boolean) =>
    apply(
      (id) => journal.entries.setEntryStarred(id, next),
      (done) => toast(next ? m.entries_starred_toast({ count: done.length }) : m.entries_unstarred_toast({ count: done.length }), { kind: 'saved' })
    );

  const trash = () =>
    apply(
      (id) => journal.entries.deleteEntry(id),
      (done) =>
        toast(m.entries_trashed_toast({ count: done.length }), {
          kind: 'trashed',
          actionLabel: m.trash_restore(),
          duration: UNDO_WINDOW_MS,
          onAction: async () => {
            const back = await restoreEntries(done, (id) => journal.entries.restoreEntry(id));
            if (back > 0) toast(m.entries_restored_toast({ count: back }), { kind: 'saved' });
            if (back < done.length) toast(m.entry_restore_failed(), { kind: 'failed' });
          }
        })
    );
</script>

<HoldSelectBar {selection} {scope} countLabel={(count) => m.entries_selected_count({ count })} cancelIcon>
  {#snippet actions()}
    <button class="icon-btn press" data-entry-select-star aria-label={m.entries_star_selected()} disabled={busy || selection.ids.length === 0} onclick={() => star(true)}>
      <Icon name="star" size={22} />
    </button>
    <button class="icon-btn press" data-entry-select-unstar aria-label={m.entries_unstar_selected()} disabled={busy || selection.ids.length === 0} onclick={() => star(false)}>
      <Icon name="starOff" size={22} />
    </button>
    <button class="icon-btn press" data-entry-select-trash aria-label={m.entries_trash_selected()} disabled={busy || selection.ids.length === 0} onclick={trash}>
      <Icon name="trash" size={22} />
    </button>
  {/snippet}
</HoldSelectBar>
