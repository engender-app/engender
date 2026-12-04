<script lang="ts">
  /* Every release's notes (releaseNotes.ts), newest first, each under its version.
     Opened from About or from Today's "Updated to" toast; opening it is reading it, so the
     unread dot goes as it rises.

     Mounted closed and opened once mounted, as InstallSheet is: the sheet's entrance is a
     local transition and would not play on a block created already open. It waits for the
     screen to stop moving, so a sheet asked for mid-transition rises on a settled screen. */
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
    /** It has finished leaving. */
    onClosed: () => void;
  } = $props();

  let open = $state(false);
  let closedByPerson = false;
  $effect(() => {
    if (!open && !closedByPerson && screenStill()) {
      open = true;
      markCaughtUp();
    }
  });

  function close() {
    if (closedByPerson) return;
    closedByPerson = true;
    open = false;
  }
</script>

<Sheet {open} title={m.what_changed()} onClose={close} onClosed={() => { if (closedByPerson) onClosed(); }}>
  <h3>{m.what_changed()}</h3>
  <div class="what-changed" data-what-changed>
    {#each notes as release (release.version)}
      <section>
        <h4>{m.what_changed_version({ version: release.version })}</h4>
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
