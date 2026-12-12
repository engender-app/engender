<script lang="ts">
  /* Edits the person's own words about one benchmark ("after warm-up", "new mic"). The note
     is read on the compare tab's rows and beside each side of a comparison; this is the one
     place it is changed after the take. A blank note clears it. */
  import { m } from '$lib/paraglide/messages';
  import { journal } from '$lib/data/live/journal.svelte';
  import { journalTextAutocomplete } from '$lib/platform';
  import { writer } from '$lib/stores/attempt.svelte';
  import { toast } from '$lib/stores/toasts.svelte';
  import Sheet from './Sheet.svelte';
  import DiscardSheet from './kit/DiscardSheet.svelte';
  import { leaveGuard } from './kit/leaveGuard.svelte';

  let target = $state<{ id: string; note: string } | null>(null);
  let text = $state('');
  let isOpen = $state(false);

  /** Opens the sheet on one benchmark, with its note as it stands. */
  export function edit(benchmark: { id: string; note: string | null }) {
    target = { id: benchmark.id, note: benchmark.note ?? '' };
    text = benchmark.note ?? '';
    isOpen = true;
  }

  const saving = writer();
  const guard = leaveGuard({
    holding: () => isOpen && text.trim() !== (target?.note ?? ''),
    busy: () => isOpen && saving.busy,
    onDiscard: () => { isOpen = false; }
  });

  async function save() {
    const current = target;
    if (!current) return;
    const stored = await saving.run(
      () => journal.voiceBenchmarks.updateNote(current.id, text),
      m.write_failed()
    );
    if (!stored) return;
    isOpen = false;
    toast(m.saved(), { kind: 'record-saved' });
  }
</script>

<Sheet
  busy={saving.busy}
  bind:open={isOpen}
  title={m.vc_note_sheet()}
  onRequestClose={() => guard.request(() => { isOpen = false; })}
>
  <h3>{m.vc_note_sheet()}</h3>
  <label class="field" style="margin-top:var(--space-3)">
    <span class="field-label">{m.note_label()}</span>
    <textarea
      autocomplete={journalTextAutocomplete()}
      class="input"
      rows="3"
      data-benchmark-note-input
      bind:value={text}
    ></textarea>
  </label>
  <div class="stack-3" style="margin-top:var(--space-3)">
    <button
      class="btn btn-primary"
      disabled={saving.busy || text.trim() === (target?.note ?? '')}
      data-benchmark-note-save
      onclick={save}
    >
      <span>{m.save()}</span>
    </button>
  </div>
</Sheet>

<DiscardSheet {guard} />
