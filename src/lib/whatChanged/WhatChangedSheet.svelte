<script lang="ts">
  /* The notes of the releases this installation updated past (releaseNotes.ts), newest
     first. Titled for the newest one. With more than one, each release gets its own
     heading. One button, and closing it any other way means the same: read.

     Mounted closed and opened once mounted, as InstallSheet is: the sheet's entrance is a
     local transition and would not play on a block created already open. It waits for the
     screen to stop moving, so arriving at Today from another screen finishes before the
     sheet rises rather than both moving at once. A gate unmounts
     it with the rest of the journal; that is not a close, so nothing is marked read and it
     comes back after the unlock. */
  import { screenStill } from '$lib/stores/ui.svelte';
  import { m } from '$lib/paraglide/messages';
  import Sheet from '$lib/components/Sheet.svelte';
  import { markCaughtUp } from './bundledNotes';
  import type { DueNotes } from './releaseNotes';

  let {
    notes,
    onClosed
  }: {
    notes: DueNotes[];
    /** It has finished leaving, so the coming-back screen can follow it. */
    onClosed: () => void;
  } = $props();

  let open = $state(false);
  let closedByPerson = false;
  $effect(() => {
    if (!open && !closedByPerson && screenStill()) open = true;
  });

  function close() {
    if (closedByPerson) return;
    closedByPerson = true;
    open = false;
    markCaughtUp();
  }

  let title = $derived(m.what_changed_title({ version: notes[0]?.version ?? '' }));
</script>

<Sheet {open} {title} onClose={close} onClosed={() => { if (closedByPerson) onClosed(); }}>
  <h3>{title}</h3>
  <div class="what-changed" data-what-changed>
    {#each notes as release (release.version)}
      <section>
        {#if notes.length > 1}<h4>{m.what_changed_version({ version: release.version })}</h4>{/if}
        {#each release.paragraphs as paragraph, i (i)}<p>{paragraph}</p>{/each}
      </section>
    {/each}
  </div>
  <button class="btn btn-primary press" data-what-changed-close onclick={close}>
    <span>{m.close()}</span>
  </button>
</Sheet>

<style>
  .what-changed {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    margin-bottom: var(--space-5);
  }

  section {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  h4,
  p {
    margin: 0;
  }
</style>
