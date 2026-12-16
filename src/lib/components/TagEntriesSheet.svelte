<script lang="ts">
  /* The entries behind one tag over one stretch of days, newest first. It
     lists the first INSIGHT_ENTRIES and, past them, says so and offers the
     rest in Search, carrying the tag and the stretch (searchReturn.ts).
     The tag reading, Wrapped and Compare all open this one sheet. */
  import { m } from '#lib/paraglide/messages.js';
  import { liveList } from '#lib/data/live/journal.svelte.ts';
  import { entryDayGroups } from '#lib/data/recentEntries.ts';
  import { handOverFilters } from '#lib/navigation/searchReturn.ts';
  import EntryDays from './EntryDays.svelte';
  import Sheet from './Sheet.svelte';
  import { crossfadeDuration, fadeOnly } from '#lib/motion/tokens.ts';

  export interface TagEntriesTarget {
    id: string;
    label: string;
    /** Both ends inclusive. */
    start: number;
    end: number;
    /** The stretch written out, for the sheet's own line. */
    rangeLabel: string;
  }

  /** How many entries the sheet lists. */
  const INSIGHT_ENTRIES = 20;

  let { target, onClose }: { target: TagEntriesTarget | null; onClose: () => void } = $props();

  /* Fetched one past the cap so a full page can say it is one. */
  let entriesQuery = liveList((j) => {
    const t = target;
    if (!t) return Promise.resolve([]);
    return j.entries.entriesWithTag(t.id, t.start, t.end, INSIGHT_ENTRIES + 1);
  });
  let capped = $derived(entriesQuery.rows.length > INSIGHT_ENTRIES);
  let entries = $derived(entriesQuery.rows.slice(0, INSIGHT_ENTRIES));

  /* Only a plain press hands the filters over: a modified press opens
     another tab, which would never take them, and a later Search here would
     open on a tag nobody chose. */
  const figureIn = (_node: Element) => fadeOnly(crossfadeDuration());

  const handOff = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (target) handOverFilters({ tagId: target.id, startEpochDay: target.start, endEpochDay: target.end });
  };
</script>

<Sheet open={target !== null} title={target?.label ?? ''} {onClose}>
  {#if target}
    <!-- The way on to the rest is an action on the heading's line, so the stretch and
         the cap read as one group under the title and keep the full width. It is never
         taller than the title, so its arrival moves nothing. -->
    <div class="head-row">
      <h3>{target.label}</h3>
      {#if capped}
        <a class="btn-ghost head-action" href="/search" data-insight-sheet-search in:figureIn onclick={handOff}>
          {m.insight_sheet_see_all()}
        </a>
      {/if}
    </div>
    <p class="reading-note" data-insight-sheet-range>{target.rangeLabel}</p>
    {#if capped}
      <p class="reading-note capped-line" data-insight-sheet-capped in:figureIn>
        {m.insight_sheet_capped({ shown: String(INSIGHT_ENTRIES) })}
      </p>
    {/if}
    <!-- Days of entries, the drawing every list of entries uses (release). -->
    <EntryDays groups={entryDayGroups(entries)} />
    <button class="btn btn-ghost" onclick={onClose}>
      <span>{m.done()}</span>
    </button>
  {/if}
</Sheet>

<style>
  /* The title, the stretch and the cap are one group of lines about one tag, so they sit
     close; the sheet's own gap under a heading (--space-4) is for what follows a group. */
  .head-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-1);
  }
  .head-row :global(h3) {
    margin: 0;
    min-width: 0;
  }
  /* A text action (DIRECTION, "A text action is accent ink"). Its hit area is padding
     cancelled in the margin, so the row keeps the title's height while the target
     reaches the touch size. */
  .head-action {
    flex: none;
    white-space: nowrap;
    padding: calc((var(--touch-target) - 1lh) / 2) var(--space-2);
    margin: calc((var(--touch-target) - 1lh) / -2) calc(var(--space-2) * -1);
    font-size: var(--text-sm);
  }
  .capped-line {
    margin: var(--space-1) 0 var(--space-4);
  }
</style>
