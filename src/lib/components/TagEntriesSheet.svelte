<script lang="ts">
  /* The entries behind one tag over one stretch of days, newest first. It
     lists the first INSIGHT_ENTRIES and, past them, says so and offers the
     rest in Search, carrying the tag and the stretch (searchReturn.ts).
     The tag reading, Wrapped and Compare all open this one sheet. */
  import { m } from '$lib/paraglide/messages';
  import { liveList } from '$lib/data/live/journal.svelte';
  import { entryDayGroups } from '$lib/data/recentEntries';
  import { handOverFilters } from '$lib/navigation/searchReturn';
  import EntryDays from './EntryDays.svelte';
  import Sheet from './Sheet.svelte';
  import { crossfadeDuration, fadeOnly } from '$lib/motion/tokens';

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
    <h3>{target.label}</h3>
    <p class="reading-note" data-insight-sheet-range>{target.rangeLabel}</p>
    {#if capped}
      <!-- The cap is known in the frame the list arrives, so the row takes its room
           then and only fades; nothing below it moves afterwards. The line and the
           way on to the rest sit in one row, the line wrapping in its own column. -->
      <div class="capped-row" data-insight-sheet-capped-row in:figureIn>
        <p class="reading-note" data-insight-sheet-capped>
          {m.insight_sheet_capped({ shown: String(INSIGHT_ENTRIES) })}
        </p>
        <a class="btn btn-soft" href="/search" data-insight-sheet-search onclick={handOff}>
          <span>{m.insight_sheet_see_all()}</span>
        </a>
      </div>
    {/if}
    <!-- Days of entries, the drawing every list of entries uses (release). -->
    <EntryDays groups={entryDayGroups(entries)} />
    <button class="btn btn-ghost" onclick={onClose}>
      <span>{m.done()}</span>
    </button>
  {/if}
</Sheet>

<style>
  .capped-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin: var(--space-3) 0;
  }
  .capped-row .reading-note {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
  }
  .capped-row .btn {
    flex: none;
    width: auto;
    padding: var(--space-2) var(--space-4);
    /* A long label wraps inside the button rather than squeezing the line beside it to a sliver. */
    max-width: 58%;
    text-align: center;
  }
</style>
