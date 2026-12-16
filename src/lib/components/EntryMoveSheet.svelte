<script lang="ts">
  /* The entry editor's change of day and time for a saved entry. It only collects the two
     values; the editor writes them, so the sheet stays open and inert while that write is
     out (Sheet's `busy`) and a failure leaves what was typed in place. */
  import { m } from '#lib/paraglide/messages.js';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import TimePicker from '#lib/components/TimePicker.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import Sheet from '#lib/components/Sheet.svelte';

  let {
    open = $bindable(false),
    day = $bindable(''),
    time = $bindable(''),
    max,
    unchanged,
    busy = false,
    onSave
  }: {
    open?: boolean;
    /** yyyy-mm-dd, the shape every DatePicker trades in. */
    day: string;
    /** HH:MM on a 24-hour clock. */
    time: string;
    /** The latest day it may take, yyyy-mm-dd: today. */
    max: string;
    /** Nothing differs from what is stored, so there is nothing to save. */
    unchanged: boolean;
    busy?: boolean;
    onSave: () => void;
  } = $props();
</script>

<Sheet bind:open title={m.entry_move_title()} {busy}>
  {#if open}
    <h3>{m.entry_move_title()}</h3>
    <Field label={m.day_label()} id="entry-move-day">
      {#snippet children(id)}
        <DatePicker name="entry-move-day" bind:value={day} {id} {max} />
      {/snippet}
    </Field>
    <Field label={m.time_label()} id="entry-move-time">
      {#snippet children(id)}
        <TimePicker name="entry-move-time" bind:value={time} {id} required />
      {/snippet}
    </Field>
    <div class="stack-3">
      <button class="btn btn-primary btn-block press" data-entry-move-save disabled={unchanged || !day || !time} onclick={onSave}>
        <span>{m.save()}</span>
      </button>
    </div>
  {/if}
</Sheet>
