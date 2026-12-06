<script lang="ts">
  /* The era editor: a sheet that writes one era, opened on top of whichever screen asked
     for it. Eras are managed in Settings (ADR-0049, ADR-0084), and the milestone rail opens
     the same sheet in place when its era is tapped, so editing one never leaves the rail.
     Each bound offers an explicit open choice or a date. eraRange shows the resolved open
     bound using the first or last entry. The clamp is derived when read (ADR-0010).

     A bound set to a day also offers the person's milestones: tapping one copies its date
     into the bound (1.3.2, a tester wanted an era between two milestones). Copied, not
     linked, so moving a milestone later never moves an era or makes two of them overlap.

     Run eraConflict while editing so a collision is visible before Save. journal/eras.ts
     checks the same invariant before writing. */
  import { journalTextAutocomplete } from '$lib/platform';
  import { undoable } from '$lib/stores/deleteUndo';
  import { m } from '$lib/paraglide/messages';
  import DatePicker from '$lib/components/DatePicker.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import Segmented from '$lib/components/Segmented.svelte';
  import Switch from '$lib/components/Switch.svelte';
  import Field from '$lib/components/kit/Field.svelte';
  import { recordEditor } from '$lib/components/kit/recordEditor.svelte';
  import RecordSheet from '$lib/components/kit/RecordSheet.svelte';
  import { journal, liveQuery } from '$lib/data/live/journal.svelte';
  import { fmtDay } from '$lib/data/dates';
  import { epochDayFromDateInputValue, dateInputValueFromEpochDay } from '$lib/data/epochDay';
  import { currentDay } from '$lib/stores/today.svelte';
  import { eraConflict, eraRange, type EraSpan } from '$lib/data/eras';
  import type { Era } from '$lib/data/types';
  import { disclose } from '$lib/motion/reveal';

  /** Every era, which a draft is checked against. */
  let { eras }: { eras: readonly Era[] } = $props();

  /** A bound in the editor: a `yyyy-mm-dd` string, or the empty string for
      the open choice. One field per bound rather than a date plus a flag -
      the empty string is already the only value a date input has for "no
      day", and a second field would let the two disagree. */
  interface EraDraft {
    id?: string;
    name: string;
    start: string;
    end: string;
  }

  const today = $derived(currentDay());
  const longDay = { day: 'numeric', month: 'short', year: 'numeric' } as const;

  let boundsQuery = liveQuery((j) => j.eras.getJournalBounds());
  let bounds = $derived(boundsQuery.value ?? null);

  // Which eras are muted, so the sheet's switch reads
  // and writes the same layer on-this-day and Wrapped honour.
  let mutedQuery = liveQuery((j) => j.eraMutes.getMutedEraUuids());
  let mutedEraUuids = $derived(mutedQuery.value ?? new Set<string>());

  let milestonesQuery = liveQuery((j) => j.milestones.getMilestones());
  let milestones = $derived([...(milestonesQuery.value ?? [])].sort((a, b) => a.epochDay - b.epochDay));

  /** The bounds `open` was handed for a new era, read by `blank` during that one call.
      Plain lets and not `$state`: each is an argument in flight for one call, and nothing
      renders them. */
  let arrivingStart = '';
  let arrivingEnd = '';

  const record = recordEditor<Era, EraDraft>({
    blank: () => ({ name: '', start: arrivingStart, end: arrivingEnd }),
    fromRecord: (era) => ({
      id: era.id,
      name: era.name,
      start: era.startEpochDay === null ? '' : dateInputValueFromEpochDay(era.startEpochDay),
      end: era.endEpochDay === null ? '' : dateInputValueFromEpochDay(era.endEpochDay)
    }),
    async upsert(draft) {
      const candidate = spanOf(draft);
      if (candidate === null || eraConflict(eras, candidate)) return false;
      await journal.eras.upsertEra(candidate);
    },
    remove: (id) => undoable((j) => j.eras.deleteEra(id)),
    findById: (id) => eras.find((era) => era.id === id)
  });

  /** The era a draft describes, or null while its name is still blank. The
      one place the two date strings become bounds, so the conflict shown in
      the sheet and the row that gets written are the same era. */
  function spanOf(draft: EraDraft): EraSpan | null {
    const name = draft.name.trim();
    if (!name) return null;
    return {
      id: draft.id,
      name,
      startEpochDay: epochDayFromDateInputValue(draft.start),
      endEpochDay: epochDayFromDateInputValue(draft.end)
    };
  }

  /** Why the open draft cannot be saved, in the person's words. */
  function conflictText(draft: EraDraft): string | null {
    const candidate = spanOf(draft);
    if (candidate === null) return null;
    const conflict = eraConflict(eras, candidate);
    if (conflict === null) return null;
    if (conflict.kind === 'inverted') return m.era_conflict_inverted();
    if (conflict.kind === 'openStart') return m.era_conflict_open_start({ name: conflict.with.name });
    if (conflict.kind === 'openEnd') return m.era_conflict_open_end({ name: conflict.with.name });
    return m.era_conflict_overlap({ name: conflict.with.name });
  }

  /** What an open bound comes to against the journal as it stands today.
      Null where nothing is open, where the name is still blank, or where the
      era holds no day the journal has an entry for - and null while the era
      collides with another, because saying what a span comes to underneath a
      line saying it cannot be saved states a fact about nothing. */
  function resolvedText(draft: EraDraft): string | null {
    if (draft.start !== '' && draft.end !== '') return null;
    const candidate = spanOf(draft);
    if (candidate === null || bounds === null) return null;
    if (eraConflict(eras, candidate)) return null;
    const range = eraRange(candidate, bounds);
    if (range === null) return null;
    return m.era_resolves_to({
      start: fmtDay(range.startEpochDay, longDay),
      end: fmtDay(range.endEpochDay, longDay)
    });
  }

  /** Opens the sheet on `era`, or on a new era when it is null; a new one may start from the
      days `seed` hands over (empty for an open bound). */
  export function open(era: Era | null, seed: { start?: string; end?: string } = {}) {
    arrivingStart = seed.start ?? '';
    arrivingEnd = seed.end ?? '';
    record.openEditor(era);
    arrivingStart = '';
    arrivingEnd = '';
  }
</script>

{#snippet fromMilestone(editor: EraDraft, bound: 'start' | 'end')}
  {#if milestones.length}
    <div class="era-milestones" role="group" aria-labelledby="era-milestones-{bound}">
      <span class="muted small" id="era-milestones-{bound}">{m.era_bound_milestone()}</span>
      <div class="tag-row">
        {#each milestones as milestone (milestone.id)}
          {@const value = dateInputValueFromEpochDay(milestone.epochDay)}
          <button
            type="button"
            class="tag-chip hit-floor press"
            class:is-selected={editor[bound] === value}
            aria-pressed={editor[bound] === value}
            aria-label={m.era_bound_milestone_aria({ name: milestone.name, day: fmtDay(milestone.epochDay, longDay) })}
            data-era-milestone={bound}
            onclick={() => (editor[bound] = value)}
          >{milestone.name}</button>
        {/each}
      </div>
    </div>
  {/if}
{/snippet}

<RecordSheet
  {record}
  handle="era"
  newTitle={m.era_new_sheet()}
  editTitle={m.era_edit_sheet()}
  saveLabel={m.era_save()}
  deleteLabel={m.era_delete()}
  canSave={(draft) => draft.name.trim().length > 0 && conflictText(draft) === null}
  confirm={{
    title: m.era_delete_sheet(),
    question: (era) => m.era_delete_q({ name: era.name }),
    confirmLabel: m.era_delete(),
    cancelLabel: m.keep_it()
  }}
>
  {#snippet fields(editor)}
    <Field label={m.name_label()} id="era-name">
      {#snippet children(id)}
        <input autocomplete={journalTextAutocomplete()}
          class="input"
          {id}
          name="era-name"
          placeholder={m.era_name_placeholder()}
          bind:value={editor.name}
        />
      {/snippet}
    </Field>

    <Field label={m.era_start_label()} legend>
      {#snippet children()}
        <div class="era-bound">
          <Segmented
            key="era-start"
            name={m.era_start_label()}
            compact
            options={[
              { value: 'day', label: m.era_bound_day() },
              { value: 'open', label: m.era_bound_no_start() }
            ]}
            value={editor.start === '' ? 'open' : 'day'}
            onChange={(v) => (editor.start = v === 'open' ? '' : dateInputValueFromEpochDay(today))}
          />
          {#if editor.start !== ''}
            <div class="era-bound-day" transition:disclose>
              <DatePicker name="era-start" bind:value={editor.start} ariaLabel={m.era_start_label()} />
              {@render fromMilestone(editor, 'start')}
            </div>
          {/if}
        </div>
      {/snippet}
    </Field>

    <Field label={m.era_end_label()} legend>
      {#snippet children()}
        <div class="era-bound">
          <Segmented
            key="era-end"
            name={m.era_end_label()}
            compact
            options={[
              { value: 'day', label: m.era_bound_day() },
              { value: 'open', label: m.era_bound_open_end() }
            ]}
            value={editor.end === '' ? 'open' : 'day'}
            onChange={(v) => (editor.end = v === 'open' ? '' : dateInputValueFromEpochDay(today))}
          />
          {#if editor.end !== ''}
            <div class="era-bound-day" transition:disclose>
              <DatePicker name="era-end" bind:value={editor.end} ariaLabel={m.era_end_label()} />
              {@render fromMilestone(editor, 'end')}
            </div>
          {/if}
        </div>
      {/snippet}
    </Field>

    {#if editor.id}
      <!-- Muting is its own write, applied the moment the switch moves
           rather than waiting for Save (ADR-0049) - the
           era already exists, so there is nothing here for a save to
           commit. Not offered while creating: an era with no id yet has
           nothing for a mute to key by. -->
      <Field label={m.era_resurfacing_label()} legend>
        {#snippet children()}
          <div class="kit-row is-static" data-era-mute={editor.id}>
            <span class="kit-row-text">
              <span class="kit-row-sub">{m.era_resurfacing_hint()}</span>
            </span>
            <span class="kit-row-trail">
              <Switch
                checked={!mutedEraUuids.has(editor.id!)}
                label={m.era_resurfacing_label()}
                onChange={(v) => journal.eraMutes.setEraMuted(editor.id!, !v)}
              />
            </span>
          </div>
        {/snippet}
      </Field>
    {/if}

    <!-- Each read once. Both functions rebuild the draft's span and rescan
         the era list, and `canSave` asks for the conflict a third time on
         every keystroke. -->
    {@const resolved = resolvedText(editor)}
    {@const conflict = conflictText(editor)}
    {#if resolved}
      <p class="muted small" data-era-resolved>{resolved}</p>
    {/if}
    {#if conflict}
      <div class="notice notice-warn" role="alert" data-era-conflict>
        <Icon name="alert" size={20} />
        <div class="notice-body">{conflict}</div>
      </div>
    {/if}
  {/snippet}
</RecordSheet>

<style>
  /* The bound's two rows: the choice, and the picker it opens. Stacked
     rather than side by side because a compact two-segment control and a
     long date already fill a 390px sheet on their own. */
  .era-bound,
  .era-bound-day,
  .era-milestones {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
</style>
