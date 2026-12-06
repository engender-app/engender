<script lang="ts">
  /* Where HRT began, said and set in one row: the date the person set, else
     the earliest HRT episode. Changes you've noticed count from it, so both
     Regimen (beside the episodes it is read from) and the changes screen
     (beside the months it counts) carry this row, and its sheet, rather than
     one of them sending the person to the other. The caller puts it in a
     card. */
  import { m } from '$lib/paraglide/messages';
  import DatePicker from '$lib/components/DatePicker.svelte';
  import Sheet from '$lib/components/Sheet.svelte';
  import Field from '$lib/components/kit/Field.svelte';
  import ListRow from '$lib/components/kit/ListRow.svelte';
  import { hrtAnchor } from '$lib/data/personalEffectWindow';
  import { prefs } from '$lib/data/prefs/store.svelte';
  import { fmtDay } from '$lib/data/dates';
  import { epochDayFromDateInputValue, dateInputValueFromEpochDay } from '$lib/data/epochDay';
  import { toast } from '$lib/stores/toasts.svelte';
  import type { RegimenEpisode } from '$lib/data/types';

  let { episodes }: { episodes: readonly RegimenEpisode[] } = $props();

  const longDay = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });

  let hrt = $derived(hrtAnchor(episodes, prefs.hrtStartEpochDay));
  let subtitle = $derived(
    prefs.hrtStartEpochDay !== null
      ? m.regimen_hrt_start_set({ date: longDay(prefs.hrtStartEpochDay) })
      : hrt
        ? m.regimen_hrt_start_from_episode({ date: longDay(hrt.startEpochDay) })
        : m.regimen_hrt_start_none()
  );
  let editor = $state<string | null>(null);
  /* What the sheet opened on. Save stays dead until the date moves off it,
     so opening the sheet and pressing Save cannot turn the date read off an
     episode, or an empty field, into one "set by you". */
  let openedOn = $state('');

  export function open() {
    openedOn = hrt ? dateInputValueFromEpochDay(hrt.startEpochDay) : '';
    editor = openedOn;
  }

  function save() {
    if (editor === null) return;
    // A cleared field reads as null, the preference's own "not set".
    prefs.hrtStartEpochDay = epochDayFromDateInputValue(editor);
    editor = null;
    toast(m.saved(), { kind: 'record-saved' });
  }

  function clear() {
    prefs.hrtStartEpochDay = null;
    editor = null;
    toast(m.saved(), { kind: 'record-saved' });
  }
</script>

<ListRow key="hrt-start" data-hrt-start icon="calendar" title={m.regimen_hrt_start_title()} {subtitle} fadeSwap onclick={open} />

<Sheet open={editor !== null} title={m.regimen_hrt_start_title()} onClose={() => (editor = null)}>
  {#if editor !== null}
    <h3>{m.regimen_hrt_start_title()}</h3>
    <p class="muted small" style="margin-bottom:var(--space-4)">{m.regimen_hrt_start_hint()}</p>
    <Field label={m.date_label()} id="hrt-start-date">
      {#snippet children(id)}
        <DatePicker name="hrt-start-date" bind:value={editor!} {id} />
      {/snippet}
    </Field>
    <div class="stack-3">
      <button class="btn btn-primary" data-save-hrt-start disabled={editor === openedOn} onclick={save}><span>{m.save()}</span></button>
      {#if prefs.hrtStartEpochDay !== null}
        <button class="btn btn-ghost" data-clear-hrt-start onclick={clear}><span>{m.clear()}</span></button>
      {/if}
    </div>
  {/if}
</Sheet>
