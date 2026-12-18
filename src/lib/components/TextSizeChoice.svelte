<script lang="ts">
  /* The page's text size as one of three, in Accessibility. A radio group of rows rather than a
     Segmented, for the reason LockAfterChoice gives: three labels share a 300px sheet, and at the
     largest size a Segmented scrolled sideways and hid the last size it was there to offer. Every row
     carries its check and only the chosen one shows it, so a pick fades the mark across. */
  import { TEXT_SIZES, TEXT_SIZE_PERCENT, type TextSize } from '#lib/data/prefs/catalogue.ts';
  import { rovingRadio } from './rovingRadio';
  import ListCard from './kit/ListCard.svelte';
  import ListRow from './kit/ListRow.svelte';
  import Icon from './Icon.svelte';

  let {
    value,
    onChange,
    ...rest
  }: {
    value: TextSize;
    onChange: (next: TextSize) => void;
    /** The group's accessible name, `aria-label` or `aria-labelledby`. */
    [attribute: string]: unknown;
  } = $props();
</script>

<div role="radiogroup" data-text-size use:rovingRadio {...rest}>
  <ListCard role="chrome">
    {#each TEXT_SIZES as size (size)}
      <ListRow
        key={`text-size-${size}`}
        title={TEXT_SIZE_PERCENT[size]}
        chevron={false}
        role="radio"
        aria-checked={value === size}
        data-text-size-choice={size}
        onclick={() => onChange(size)}
      >
        {#snippet trailing()}
          <span class="text-size-mark" class:is-on={value === size} aria-hidden="true">
            <Icon name="check" size={20} />
          </span>
        {/snippet}
      </ListRow>
    {/each}
  </ListCard>
</div>

<style>
  .text-size-mark {
    display: inline-flex;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .text-size-mark.is-on {
    opacity: 1;
  }
</style>
