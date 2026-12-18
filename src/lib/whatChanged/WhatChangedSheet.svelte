<script lang="ts">
  /* The last two releases' notes (releaseNotes.ts), newest first, each under its version.
     Opened from About or from Today's "Updated to" toast; opening it is reading it, so the
     unread dot goes as it rises.

     Mounted closed and opened once its notes have loaded, so it arrives whole; the
     entrance is a local transition and would not play on a block created already open.
     It also waits for the screen to stop moving. Notes that fail to load (a lost chunk)
     close the request rather than leave it to open later by surprise. */
  import { screenStill } from '#lib/stores/ui.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import Sheet from '#lib/components/Sheet.svelte';
  import { onMount } from 'svelte';
  import { loadListedNotes, markCaughtUp } from './bundledNotes';
  import type { ListedNotes } from './releaseNotes';

  let {
    onClosed
  }: {
    /** It has finished leaving, or its notes could not load. */
    onClosed: () => void;
  } = $props();

  let notes = $state<ListedNotes[] | null>(null);
  onMount(() => {
    loadListedNotes().then((loaded) => (notes = loaded), onClosed);
  });

  let open = $state(false);
  let closedByPerson = false;
  $effect(() => {
    if (notes && !open && !closedByPerson && screenStill()) {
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
  <!-- Spacing inline rather than in a <style>: a component the layout imports lazily
       still has its stylesheet linked on every first load. -->
  <div style="display: grid; gap: var(--space-5); margin-bottom: var(--space-5)" data-what-changed>
    {#each notes ?? [] as release (release.version)}
      <section style="display: grid; gap: var(--space-3)">
        <h4 style="margin: 0">{m.what_changed_version({ version: release.version })}</h4>
        {#each release.paragraphs as paragraph, i (i)}<p style="margin: 0">{paragraph}</p>{/each}
      </section>
    {/each}
  </div>
  <button class="btn btn-primary press" data-what-changed-close onclick={close}>
    <span>{m.close()}</span>
  </button>
</Sheet>
