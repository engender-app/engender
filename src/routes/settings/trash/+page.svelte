<script lang="ts">
  import { focusAfterRemoval } from '#lib/navigation/arrivalFocus.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { journal, liveList } from '#lib/data/live/journal.svelte.ts';
  import { TRASH_WINDOW_DAYS } from '#lib/data/journal/entries.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { emptiedLine } from './emptiedLine';
  import { writer } from '#lib/stores/attempt.svelte.ts';
  import { collapse } from '#lib/motion/reveal.ts';
  import { fmtDay } from '#lib/data/dates.ts';
  import EmptyState from '#lib/components/EmptyState.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import ConfirmDeleteSheet from '#lib/components/kit/ConfirmDeleteSheet.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import { deleter } from '#lib/stores/attempt.svelte.ts';
  import { fade } from 'svelte/transition';
  import { motionDuration } from '#lib/motion/tokens.ts';

  const DAY_MS = 24 * 60 * 60 * 1000;

  let trashQuery = liveList((j) => j.entries.trashedEntries());

  function daysLeft(trashedAt: number): number {
    const elapsedDays = Math.floor((Date.now() - trashedAt) / DAY_MS);
    return Math.max(0, TRASH_WINDOW_DAYS - elapsedDays);
  }

  /* One restore at a time across the list: a
     second tap while one is in flight writes nothing, and a restore that
     fails says so and leaves its row where it was for another try. */
  const restoring = writer();

  async function restore(id: number, control: HTMLElement) {
    const returnFocus = focusAfterRemoval(control, '[data-restore-entry]');
    let result: 'restored' | 'not-found' | undefined;
    const ok = await restoring.run(async () => {
      result = await journal.entries.restoreEntry(id);
    }, m.entry_restore_failed());
    if (!ok) return;
    returnFocus();
    toast(result === 'not-found' ? m.trash_restore_gone_toast() : m.trash_restored_toast(), { kind: 'saved' });
  }

  const dayOf = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });

  /* Delete forever. It cannot be undone, so
     the sheet asks first and the screen keeps a result line afterwards,
     focused, rather than a toast that goes away (the repo's rule for an
     action with no way back). Each purge gets its own line key so a second
     one crossfades over the first instead of swapping its words in place. */
  let purgeTarget = $state<{ id: number; epochDay: number } | null>(null);
  let purged = $state<{ key: number; text: string } | null>(null);
  let resultLine = $state<HTMLElement>();
  const purging = deleter();

  async function purge() {
    const target = purgeTarget;
    if (!target) return;
    if (!(await purging.run(() => journal.entries.purgeEntry(target.id)))) return;
    purgeTarget = null;
    purged = { key: (purged?.key ?? 0) + 1, text: m.trash_deleted_forever({ date: dayOf(target.epochDay) }) };
    focusResult = true;
  }

  /* Empty Trash: Delete forever for everything the list shows. The sheet holds the ids it
     counted, so the number in its question is the number it deletes, and an entry
     trashed or restored after the sheet opened is neither counted nor taken
     (purgeEntries re-checks inside its transaction). Nothing is written until the
     confirm button. */
  /* Raw, not a proxy: the ids go to the journal's worker, which cannot clone a state proxy. */
  let emptyIds = $state.raw<number[] | null>(null);
  const emptying = deleter();

  async function emptyTrash() {
    const ids = emptyIds;
    if (!ids) return;
    let taken = 0;
    if (!(await emptying.run(async () => { taken = await journal.entries.purgeEntries(ids); }))) return;
    emptyIds = null;
    purged = { key: (purged?.key ?? 0) + 1, text: emptiedLine(taken) };
    focusResult = true;
  }

  /* After the sheet hands focus back, or the launcher (the row's own
     button, now gone) would take it. preventScroll because the line
     arrives at the top, where the person already is. */
  let focusResult = false;
  function sheetClosed() {
    if (!focusResult) return;
    focusResult = false;
    resultLine?.focus({ preventScroll: true });
  }
</script>

<div class="screen">
  <ScreenHeader title={m.trash_title()} back="/settings" />

  {#if purged}
    <div transition:collapse>
      <p class="notice notice-info trash-result" role="status" tabindex="-1" bind:this={resultLine} data-trash-purged>
        {#key purged.key}
          <span transition:fade={{ duration: motionDuration('--dur-med') }}>{purged.text}</span>
        {/key}
      </p>
    </div>
  {/if}

  <ReadGate read={trashQuery} variant="line" count={3}>
    {#snippet rows(trashed)}
      <!-- The list closes its own height when the last row is restored and
           the gate swaps it for the empty state, which opens under it;
           without these the list went and the empty state stood at full
           size in one frame. -->
      <div transition:collapse>
        <p class="muted small" style="margin-bottom:var(--space-3)">{m.trash_intro()}</p>
        <ListCard role="chrome">
          {#each trashed as entry (entry.id)}
            <!-- Wrapped so a restored row gives its height back and the rows
                 under it close up with it, rather than leaving in
                 the frame its read answers. -->
            <div class="rows-divide" transition:collapse>
              <ListRow
                static
                title={dayOf(entry.epochDay)}
                subtitle={`${entry.note || m.entry()} · ${m.trash_days_left({ count: daysLeft(entry.trashedAt) })}`}
              >
                {#snippet trailing()}
                  <span class="managed-actions">
                    <button
                      class="btn btn-soft"
                      data-restore-entry={entry.id}
                      disabled={restoring.busy}
                      onclick={(event) => restore(entry.id, event.currentTarget)}
                    >
                      <span>{m.trash_restore()}</span>
                    </button>
                    <button
                      class="icon-btn"
                      data-purge-entry={entry.id}
                      aria-label={m.trash_delete_forever_aria({ date: dayOf(entry.epochDay) })}
                      onclick={() => (purgeTarget = { id: entry.id, epochDay: entry.epochDay })}
                    >
                      <Icon name="trash" size={18} />
                    </button>
                  </span>
                {/snippet}
              </ListRow>
            </div>
          {/each}
        </ListCard>
        <button class="btn btn-danger trash-empty-all" data-empty-trash onclick={() => (emptyIds = trashed.map((entry) => entry.id))}>
          <span>{m.trash_empty_all()}</span>
        </button>
      </div>
    {/snippet}
    {#snippet empty()}
      <!-- Only after the list has closed: arriving from above while it closed, the empty
           state came down over its last row. -->
      <div transition:collapse={{ after: motionDuration('--dur-slow') }}>
        <EmptyState title={m.trash_empty_title()} text={m.trash_empty_body()} level={2} />
      </div>
    {/snippet}
    {#snippet failed()}
      <EmptyState title={m.trash_read_failed_title()} text={m.trash_read_failed_body()} level={2} />
    {/snippet}
  </ReadGate>

  <ConfirmDeleteSheet
    open={purgeTarget !== null}
    title={m.trash_delete_forever()}
    question={purgeTarget ? m.trash_delete_forever_q({ date: dayOf(purgeTarget.epochDay) }) : ''}
    hint={m.trash_delete_forever_hint()}
    confirmLabel={m.trash_delete_forever()}
    cancelLabel={m.trash_delete_forever_keep()}
    confirmAttrs={{ 'data-confirm-purge': '' }}
    busy={purging.busy}
    failed={purging.failed}
    onConfirm={purge}
    onClosed={sheetClosed}
    onCancel={() => {
      purgeTarget = null;
      purging.dismiss();
    }}
  />

  <ConfirmDeleteSheet
    open={emptyIds !== null}
    title={m.trash_empty_all()}
    question={emptyIds ? m.trash_empty_all_q({ count: emptyIds.length }) : ''}
    hint={m.trash_empty_all_hint()}
    confirmLabel={m.trash_delete_forever()}
    cancelLabel={m.trash_delete_forever_keep()}
    confirmAttrs={{ 'data-confirm-empty-trash': '' }}
    busy={emptying.busy}
    failed={emptying.failed}
    onConfirm={emptyTrash}
    onClosed={sheetClosed}
    onCancel={() => {
      emptyIds = null;
      emptying.dismiss();
    }}
  />
</div>

<style>
  .trash-empty-all {
    margin-top: var(--space-4);
  }
  .trash-result {
    display: grid;
    margin-bottom: var(--space-3);
  }
  /* Both lines stand in one cell while one fades over the other. */
  .trash-result > span {
    grid-area: 1 / 1;
  }
</style>
