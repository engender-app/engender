<script lang="ts">
  /* The quiet marker on the way to unread What changed notes: Today's gear, the rail's
     Settings row, Settings' About row and the What changed row itself. Drawn with the
     screen it sits on, and shrinks away once the notes are opened. The accent clears 3:1
     on every surface (kit.css). */
  import { scale } from 'svelte/transition';
  import { motionDuration } from '$lib/motion/tokens';
  import { m } from '$lib/paraglide/messages';
  import { whatChangedUnread } from './bundledNotes';

  /** Inside a row, say it as well; on a labelled icon button the label says it. */
  let { spoken = false }: { spoken?: boolean } = $props();
</script>

{#if whatChangedUnread()}
  <span class="unread-dot" aria-hidden="true" data-what-changed-dot transition:scale={{ duration: motionDuration('--dur-med'), start: 0.3 }}></span>
  {#if spoken}<span class="visually-hidden">{m.what_changed_unread()}</span>{/if}
{/if}

<style>
  .unread-dot {
    display: block;
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
  }
</style>
