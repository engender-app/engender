<script lang="ts">
  /* The photo library and journey export share these filters. Journal content
     determines how many chips appear. Accent marks selection. The tile names
     the photo's source in text (ADR-0012). */
  import { slide } from 'svelte/transition';
  import { m } from '#lib/paraglide/messages.js';
  import type { PhotoChip } from '#lib/data/photos/library.ts';
  import { photoChipLabel } from '#lib/data/vocabulary/photoLibraryLabels.ts';
  import { crossfadeDuration, fadeOnly, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';

  let {
    chips,
    chip,
    onPick
  }: {
    /** Which chips this library has anything behind. Empty draws nothing:
        a library with one source and no starred photos has nothing to narrow
        (library.ts). */
    chips: PhotoChip[];
    chip: PhotoChip;
    onPick: (next: PhotoChip) => void;
  } = $props();

  /* A chip appears or goes when the library gains its first starred photograph or loses its
     last, which the library's own selection bar can now do in front of the person. It fades,
     and under reduced motion keeps the same short crossfade. */
  /* The whole row arrives when the library first has something to filter by: it grows from
     nothing so the count and the grid below it are pushed down continuously, rather than the
     row drawing itself over tiles that have not moved yet. Reduced motion fades it in place. */
  function rowGrow(node: Element) {
    if (isReducedMotion()) return fadeOnly(crossfadeDuration());
    const grow = slide(node, { duration: motionDuration('--dur-med') });
    return { ...grow, css: (t: number, u: number) => `${grow.css?.(t, u) ?? ''}; opacity: ${t}` };
  }

  function chipFade(_node: Element) {
    return fadeOnly(isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-med'));
  }
</script>

{#if chips.length}
  <div class="photo-chips" role="group" aria-label={m.ph_chips_label()} data-photo-chips transition:rowGrow>
    {#each chips as one (one)}
      <button
        class="tag-chip press"
        class:is-selected={one === chip}
        aria-pressed={one === chip}
        data-photo-chip={one}
        onclick={() => onPick(one)}
        in:chipFade
        out:chipFade
      >
        {photoChipLabel(one)}
      </button>
    {/each}
  </div>
{/if}

<style>
  /* Wraps, the way `.search-chips` does (screens.css). One scrolling line
     was the first shape, taken from the reference, and at 390px it put
     Surgery and Video off the right edge with nothing saying they were
     there - six chips in English are already wider than the screen and the
     Polish spellings are wider again. A second line costs one row of
     height once; a chip nobody can see is a filter nobody can reach. */
  .photo-chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    /* The pill's own 6px hit-area overhang (.tag-chip::after,
       components.css) needs room above and below, or two wrapped rows'
       targets meet. */
    padding: 6px 0;
    margin-bottom: var(--space-2);
  }
</style>
