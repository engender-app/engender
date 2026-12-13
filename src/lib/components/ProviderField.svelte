<script lang="ts">
  /* A provider written as text (a lab, a hair removal clinic), suggesting the people the
     appointments already keep. What is stored is whatever is in the input, so nothing links
     and the Archive is unchanged. The suggestions are chips under the field that fill it, the
     way the appointment kinds do, and appear only once two letters match. */
  import { collapse } from '$lib/motion/reveal';
  import { fadeOnly, isReducedMotion, motionDuration } from '$lib/motion/tokens';
  import { flip } from 'svelte/animate';
  import { journalTextAutocomplete } from '$lib/platform';
  import { liveList } from '$lib/data/live/journal.svelte';
  import { suggestProviders } from '$lib/data/providerSuggest';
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

  const chipTravel = (_distance?: number) => (isReducedMotion() ? 0 : motionDuration('--dur-fast'));
  const chipFade = (_node: Element) =>
    isReducedMotion() ? { duration: 0 } : fadeOnly(motionDuration('--dur-fast'));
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
    />
  {/snippet}
</Field>
{#if offered.length}
  <div class="pf-offered" transition:collapse data-provider-suggestions={name}>
    <div class="tag-row" role="group" aria-label={label}>
      {#each offered as suggestion (suggestion)}
        <button
          class="tag-chip"
          type="button"
          data-provider-suggestion={suggestion}
          onclick={() => (value = suggestion)}
          animate:flip={{ duration: chipTravel }}
          in:chipFade
          out:chipFade
        >
          {suggestion}
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  /* Pulled up under the field it belongs to, as the appointment kinds are. */
  .pf-offered {
    margin-top: calc(var(--space-2) * -1);
    margin-bottom: var(--space-4);
  }
</style>
