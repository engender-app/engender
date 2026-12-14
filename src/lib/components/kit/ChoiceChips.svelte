<script lang="ts">
  /* Wrap choices so all labels fit at 320px. Use the tag-chip transition for selection and
     keep data-segment on each option as a stable walkthrough handle.

     The options can change while the group is on screen (an own tryout kind added from a
     sheet over it). A chip arriving lifts in and one leaving fades where it stood, the
     photo grid's tileIn and pinnedOut; the chips that stay walk to their new places
     (travelCells) and the row's height travels (resize), so a wrap onto a new line never
     moves what is under the group in one frame. */
  import { tick } from 'svelte';
  import { rovingRadio } from '$lib/components/rovingRadio';
  import { measureCells, pinnedOut, tileIn, travelCells } from '$lib/motion/narrow';
  import { resize } from '$lib/motion/reveal';
  import Icon from '../Icon.svelte';

  let {
    name,
    options,
    value,
    onChange,
    key,
    add
  }: {
    /** The group's accessible name. */
    name: string;
    options: { value: string; label: string }[];
    value: string;
    onChange: (next: string) => void;
    /** The group's own walkthrough handle. */
    key?: string;
    /** A trailing chip that makes a new option rather than picking one. */
    add?: { label: string; onclick: () => void };
  } = $props();

  let row = $state<HTMLElement>();

  $effect.pre(() => {
    void options.map((option) => option.value).join();
    const before = measureCells(row, 'data-chip');
    if (before.length) void tick().then(() => travelCells(before, row, 'data-chip'));
  });
</script>

<div use:resize class="choice-chips-box">
  <div
    bind:this={row}
    class="tag-row choice-chips"
    role="radiogroup"
    tabindex="-1"
    aria-label={name}
    use:rovingRadio
    data-choice-chips={key}
  >
    {#each options as option (option.value)}
      <button
        type="button"
        class="tag-chip press"
        class:is-selected={option.value === value}
        role="radio"
        aria-checked={option.value === value}
        data-segment={option.value}
        data-chip={option.value}
        in:tileIn={{ when: true }}
        out:pinnedOut
        onclick={() => onChange(option.value)}
      >
        {option.label}
      </button>
    {/each}
    {#if add}
      <!-- Not a radio: rovingRadio walks only the radios, so this is its own Tab stop. -->
      <button type="button" class="tag-chip tag-add-chip press" data-chip=" add" data-choice-add onclick={add.onclick}>
        <Icon name="plus" size={16} />{add.label}
      </button>
    {/if}
  </div>
</div>

<style>
  /* The chip's 6px hit-area overhang (.tag-chip::after) needs room above
     and below, or two wrapped rows' targets meet - PhotoChipRow's reason.
     Relative for a leaving chip, which pinnedOut places against the row. */
  .choice-chips {
    position: relative;
    padding: 6px 0;
  }
  /* TagPicker's add chip. */
  .tag-add-chip {
    color: var(--accent-ink);
    font-weight: var(--weight-bold);
  }
  .tag-add-chip :global(.icon) {
    flex: none;
    margin-left: -3px;
  }
</style>
