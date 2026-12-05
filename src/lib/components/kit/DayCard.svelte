<script lang="ts">
  /* Entries grouped under their day (kit.css). The role still goes on the section, where
     the entries' tags and marks inherit it; the heading carries no colour of its own.

     A card that is for a day hands over `day`, and the date goes in a gutter beside the
     entries: the short weekday over the day of the month, the full date kept as the
     heading's accessible name. A day's own screen hands no day and a count for its heading,
     since its header already names the day (DayRecords.svelte); that card keeps a bar.

     The words arrive written or come from $lib/data/dates - a component that formatted a
     date itself would be a second place that decides how this app writes one. */
  import type { Snippet } from 'svelte';
  import { roleAttrs } from './role';
  import type { Role } from '$lib/theme/roles';
  import { fmtDayGutter } from '$lib/data/dates';
  import { currentDay } from '$lib/stores/today.svelte';

  let {
    heading,
    day,
    role,
    key,
    level = 3,
    children
  }: {
    /** The heading's words: the full date where `day` is set, else the bar's text (on a
        day's own screen, the count). */
    heading: string;
    /** The epoch day this card is for. Set, the date sits in the gutter. */
    day?: number;
    role?: Role;
    /** The day this card is for, for the walkthrough's handle: an epoch day rather than the
        date as written. */
    key?: string;
    /** The heading level, which is the placing screen's to say (ChartCard's rule): 2 where
        the card sits straight under the screen's h1, so a screen reader walking the
        headings finds no skipped level. */
    level?: 2 | 3;
    children: Snippet;
  } = $props();

  const gutter = $derived(day === undefined ? null : fmtDayGutter(day));
</script>

<section
  class="kit-day"
  class:is-gutter={gutter !== null}
  class:is-today={day !== undefined && day === currentDay()}
  data-kit-surface
  data-day-card={key}
  {...roleAttrs(role)}
>
  <svelte:element this={`h${level}`} class="kit-day-bar">
    {#if gutter}
      <span class="visually-hidden">{heading}</span>
      <span class="kit-day-weekday" aria-hidden="true">{gutter.weekday}</span>
      <span class="kit-day-number" aria-hidden="true">{gutter.day}</span>
    {:else}
      {heading}
    {/if}
  </svelte:element>
  <div class="kit-day-body">{@render children()}</div>
</section>

<style>
  /* The gutter's two lines. Here rather than in kit.css: this component is
     their one reader (check-screens-classes). */
  /* The weekday sits on the row's line and pull (kit.css, .kit-day), so its capitals
     share a top with the first entry's face and hour. */
  .kit-day-weekday {
    margin-top: var(--row-pull);
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    line-height: var(--row-line);
    color: var(--text-2);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .kit-day-number {
    font-family: var(--font-display);
    font-weight: var(--weight-display);
    letter-spacing: var(--display-track);
    /* The section heading's size (rule 2), so the day reads before anything
       beside it. */
    font-size: var(--text-2xl);
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
  }
  /* Today, said without a word: its number on a small block of ink, the size
     rule 4 keeps ink for. */
  .is-today .kit-day-number {
    min-width: 40px;
    margin-top: 2px;
    padding: 2px 4px 3px;
    border-radius: var(--r-block);
    background: var(--text);
    color: var(--bg);
    text-align: center;
  }
</style>
