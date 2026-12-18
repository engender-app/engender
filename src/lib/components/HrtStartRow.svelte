<script lang="ts">
  /* Where HRT began, said in one row, on Regimen and on the changes screen.
     The day belongs to whatever record it came from (hrtStart), so the row
     takes the person there to change it: the HRT start milestone's editor,
     or the first HRT episode's. Only a date set by hand is edited here, in
     the sheet below; and with no start at all, the sheet's date is saved as
     an HRT start milestone, so the day lives where the person would look
     for it next time. The caller puts the row in a card.

     One button whatever the source, navigating with goto rather than a link:
     ListRow draws a link and a button as different elements, so saving the
     first HRT start would have swapped the row in one frame instead of
     crossfading its words. A tap waits for `ready`, the caller's word that
     the milestones have been read, so it never opens the episode a
     milestone is about to replace, or adds a second HRT start. */
  import { m } from '#lib/paraglide/messages.js';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import { documentTargetHref } from '#lib/components/documentTargets.ts';
  import { journal } from '#lib/data/live/journal.svelte.ts';
  import { goto } from '$app/navigation';
  import type { HrtStart } from '#lib/data/personalEffectWindow.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { fmtDay } from '#lib/data/dates.ts';
  import { epochDayFromDateInputValue, dateInputValueFromEpochDay } from '#lib/data/epochDay.ts';
  import { milestoneTemplateName } from '#lib/data/vocabulary/labels.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { writer } from '#lib/stores/attempt.svelte.ts';

  let { start, ready = true }: { start: HrtStart | null; ready?: boolean } = $props();

  const longDay = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });

  let subtitle = $derived(
    start === null
      ? m.regimen_hrt_start_none()
      : start.source.kind === 'hand'
        ? m.regimen_hrt_start_set({ date: longDay(start.epochDay) })
        : start.source.kind === 'milestone'
          ? m.regimen_hrt_start_from_milestone({ date: longDay(start.epochDay) })
          : m.regimen_hrt_start_from_episode({ date: longDay(start.epochDay) })
  );
  let href = $derived(
    start?.source.kind === 'milestone' || start?.source.kind === 'episode'
      ? documentTargetHref({ kind: start.source.kind, id: start.source.id })
      : undefined
  );

  let editor = $state<string | null>(null);
  /* What the sheet opened on. Save stays dead until the date moves off it. */
  let openedOn = $state('');

  function tap() {
    if (!ready) return;
    if (href) void goto(href);
    else open();
  }

  function open() {
    openedOn = start ? dateInputValueFromEpochDay(start.epochDay) : '';
    editor = openedOn;
  }

  const write = writer();
  async function save() {
    if (editor === null) return;
    const epochDay = epochDayFromDateInputValue(editor);
    if (start?.source.kind === 'hand') {
      // A cleared field reads as null, the preference's own "not set".
      prefs.hrtStartEpochDay = epochDay;
    } else if (epochDay !== null) {
      const added = await write.run(
        () => journal.milestones.upsertMilestone({ name: milestoneTemplateName('hrt_start'), epochDay, templateKey: 'hrt_start' }),
        m.write_failed()
      );
      if (!added) return;
    }
    editor = null;
    toast(m.saved(), { kind: 'record-saved' });
  }

  function clear() {
    prefs.hrtStartEpochDay = null;
    editor = null;
    toast(m.saved(), { kind: 'record-saved' });
  }
</script>

<ListRow key="hrt-start" data-hrt-start icon="calendar" title={m.regimen_hrt_start_title()} {subtitle} fadeSwap onclick={tap} />

<Sheet open={editor !== null} title={m.regimen_hrt_start_title()} onClose={() => (editor = null)}>
  {#if editor !== null}
    <h3>{m.regimen_hrt_start_title()}</h3>
    <p class="muted small" style="margin-bottom:var(--space-4)">
      {start?.source.kind === 'hand' ? m.regimen_hrt_start_hint() : m.regimen_hrt_start_new_hint()}
    </p>
    <Field label={m.date_label()} id="hrt-start-date">
      {#snippet children(id)}
        <DatePicker name="hrt-start-date" bind:value={editor!} {id} />
      {/snippet}
    </Field>
    <div class="stack-3">
      <button class="btn btn-primary" data-save-hrt-start disabled={editor === openedOn || write.busy} onclick={save}><span>{m.save()}</span></button>
      {#if start?.source.kind === 'hand'}
        <button class="btn btn-ghost" data-clear-hrt-start onclick={clear}><span>{m.clear()}</span></button>
      {/if}
    </div>
  {/if}
</Sheet>
