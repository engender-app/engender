<script lang="ts">
  /* A provider written as text (a lab, a hair removal clinic), suggesting the people the
     appointments already keep. What is stored is whatever is in the input, so nothing links
     and the Archive is unchanged. The suggestions are chips under the field that fill it, like the
     appointment kinds, and appear only once two letters match; unlike those, they animate in and out. */
  import { collapse } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, fadeOnly, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';
  import { flip } from 'svelte/animate';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { announce } from '#lib/stores/announcer.svelte.ts';
  import { liveList } from '#lib/data/live/journal.svelte.ts';
  import { suggestProviders } from '#lib/data/providerSuggest.ts';
  import Field from './kit/Field.svelte';

  let {
    value = $bindable(),
    label,
    id,
    name,
    placeholder
  }: { value: string; label: string; id: string; name: string; placeholder: string } = $props();

  let providersQuery = liveList((j) => j.appointments.getProviders());
  let offered = $derived(
    suggestProviders(providersQuery.rows.map((provider) => provider.name), value)
  );

  /* A screen reader is told when suggestions open or their number changes, and nothing when
     they close; focus stays in the field. */
  let announced = 0;
  $effect(() => {
    const count = offered.length;
    if (count && count !== announced) announce(m.provider_suggestions_announce({ count }));
    announced = count;
  });

  const chipTravel = (_distance?: number) => (isReducedMotion() ? 0 : motionDuration('--dur-fast'));
  /* Reduced motion keeps a crossfade rather than a cut: the row and its chips fade, nothing travels. */
  const chipFade = (_node: Element) =>
    fadeOnly(isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-fast'));
  /* Where each chip stood after the last render. A chip that leaves is pinned there before it
     fades, so the chips that arrive take their places at once instead of wrapping under it and
     jumping up when it goes. The leaving node is only removed after the new layout, so its own
     position is read from here. */
  let row: HTMLElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  const stood = new Map<string, { top: number; left: number; width: number }>();
  $effect(() => {
    void offered;
    if (!row) return;
    const within = row.getBoundingClientRect();
    stood.clear();
    for (const chip of row.querySelectorAll<HTMLElement>('[data-provider-suggestion]')) {
      const at = chip.getBoundingClientRect();
      stood.set(chip.dataset.providerSuggestion ?? '', {
        top: at.top - within.top,
        left: at.left - within.left,
        width: at.width
      });
    }
  });
  const chipOut = (node: Element) => {
    const chip = node as HTMLElement;
    const was = stood.get(chip.dataset.providerSuggestion ?? '');
    if (was) {
      chip.style.position = 'absolute';
      chip.style.top = `${was.top}px`;
      chip.style.left = `${was.left}px`;
      chip.style.width = `${was.width}px`;
      chip.style.pointerEvents = 'none';
      chip.classList.add('pf-leaving');
    }
    return chipFade(node);
  };
  const rowMotion = (
    node: Element,
    params?: { skip?: boolean; after?: number },
    options?: { direction?: 'in' | 'out' | 'both' }
  ) => (isReducedMotion() ? fadeOnly(crossfadeDuration()) : collapse(node, params, options));
</script>

<Field {label} {id}>
  {#snippet children(fieldId)}
    <input
      autocomplete={journalTextAutocomplete()}
      class="input"
      id={fieldId}
      {name}
      {placeholder}
      bind:value
      bind:this={input}
    />
  {/snippet}
</Field>
{#if offered.length}
  <div class="pf-offered" transition:rowMotion data-provider-suggestions={name}>
    <div class="tag-row pf-row" role="group" bind:this={row} aria-label={label}>
      {#each offered as suggestion (suggestion)}
        <button
          class="tag-chip"
          type="button"
          data-provider-suggestion={suggestion}
          onclick={() => {
            value = suggestion;
            input?.focus({ preventScroll: true });
          }}
          animate:flip={{ duration: chipTravel }}
          in:chipFade
          out:chipOut
        >
          {suggestion}
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  /* No pull-up margin: the row's own arrival animates the margin it rests at, and a negative
     resting margin moved the next field 8px in the first frame. */
  .pf-row {
    position: relative;
  }

  /* flip would otherwise carry the pinned chip to where it would have wrapped to. */
  .pf-row :global(.pf-leaving) {
    transform: none !important;
  }

  .pf-offered {
    margin-bottom: var(--space-4);
  }
</style>
