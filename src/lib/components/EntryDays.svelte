<script lang="ts">
  /* Search and Starred use this list to format dates and times, resolve tags
     and media marks, and link to entries. Their filtered results cannot give
     the total entries for a day. Home and Day keep their own count-bearing
     DayCard wrappers.

     Local height transitions let days and entries appear or disappear as
     the query changes while the caller animates the whole list's arrival.
     Keep kit-entry-row wrappers for the rail's first and last marks. 

     Journal, Search and Starred place this list. Where a caller passes `selection`, its rows
     can be picked for the bar over the screen (EntrySelectBar). */
  import { fmtDayBar, fmtMonthYear, fmtTime } from '#lib/data/dates.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { HOME_AREA_ROLE, roleAt } from '#lib/theme/roles.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { disclose, discloseOrFade } from '#lib/motion/reveal.ts';
  import { entryMarks, recentDayMonths, type EntryDayGroup } from '#lib/data/recentEntries.ts';
  import { entryTags } from '#lib/data/vocabulary/entryTags.ts';
  import { entryPresentation } from '#lib/data/vocabulary/entryPresentation.ts';
  import type { MarginNote } from '#lib/data/types.ts';
  import { noteExcerpt } from '#lib/data/searchQuery.ts';
  import type { Role } from '#lib/theme/roles.ts';
  import MarginNotes from './MarginNotes.svelte';
  import DayCard from './kit/DayCard.svelte';
  import DayEntry from './kit/DayEntry.svelte';
  import type { HoldSelection } from './kit/holdSelect.svelte';

  let {
    groups,
    role: givenRole,
    marginNotesByEntry,
    arrive = false,
    level,
    query,
    selection,
    leadMonth = true
  }: {
    groups: EntryDayGroup[];
    role?: Role;
    /** Batched by the caller, one read for the whole page rather than one per entry
        (marginNotes.ts's own reasoning). Omitted, every entry reads as carrying none - the
        starred shelf (starred/+page.svelte) draws no margin-note affordance for exactly
        that reason: it is not one of the four surfaces the ticket names. */
    marginNotesByEntry?: Map<number, MarginNote[]>;
    /** Set where the whole run is disclosed at once by a control: each day clips open from
        its own left edge, one --stagger-step behind the one above, the way every block in
        the app arrives. Without it a run mounts as it stands, and only a day added later
        opens. */
    arrive?: boolean;
    /** Each day's heading level, handed to DayCard: the placing screen's
        to say. */
    level?: 2 | 3;
    /** What was searched for, where this list is a search's answer: each note then shows the
        stretch round the words that matched, those words marked. Omitted, notes read as
        they always did. */
    query?: string;
    /** The screen's picking, handed to every row. */
    selection?: HoldSelection;
    /** Off where the screen's own heading already names the first month. */
    leadMonth?: boolean;
  } = $props();

  /* A day heads its card the way the day screen heads itself: weekday, day and month, and
     the year only when it is not this one. The year on every heading brought a comma with
     it in English ("Thursday, 1 October 2026") that no other day heading in the app
     carries. */
  const today = $derived(currentDay());

  /* The gutter gives a day its weekday and number only, so each month's first day carries
     the month over it, the first day of the list too: these lists have no heading of
     their own that names one, and a search runs back across months and years. */
  /* Where rows can be picked, trashing them removes rows, and under reduced motion they still
     crossfade away. Other lists keep their cut. */
  const leave = (node: Element) => (selection ? discloseOrFade(node) : disclose(node));
  const months = $derived(recentDayMonths(groups));

  /* Entries take the days' stripe unless the screen names another, the same stripe Calendar
     gives its days. Good moments named none, so its tags fell back to the accent and read
     magenta beside every other screen's cyan. */
  const role = $derived(givenRole ?? roleAt(activeFlag.roles, HOME_AREA_ROLE.days));
</script>

<div class="entry-days" class:is-arriving={arrive}>
  {#each months.groups as group, i (group.epochDay)}
    {@const month = i === 0 ? (leadMonth ? months.month : null) : group.monthDivider}
    <div class="entry-days-day" transition:leave>
    {#if month}
      <svelte:element this={`h${level ?? 3}`} class="kit-month-divider">{fmtMonthYear(month.year, month.month)}</svelte:element>
    {/if}
    <DayCard
      key={String(group.epochDay)}
      {role}
      {level}
      day={group.epochDay}
      heading={fmtDayBar(group.epochDay, today)}
    >
      {#each group.entries as entry (entry.id)}
        {@const presentation = entryPresentation(entry)}
        <div class="kit-entry-row" transition:leave>
        <DayEntry
          key={String(entry.id)}
          href={`/entry/${entry.id}`}
          time={fmtTime(entry.timestamp)}
          mood={entry.mood}
          note={entry.note ?? undefined}
          excerpt={entry.note && query ? (noteExcerpt(entry.note, query) ?? undefined) : undefined}
          swapNote={query !== undefined}
          tags={entryTags(entry)}
          marks={entryMarks(entry)}
          {presentation}
          {selection}
        >
          {#snippet marginNotes()}
            {#if marginNotesByEntry}
              <MarginNotes entryId={entry.id} notes={marginNotesByEntry.get(entry.id) ?? []} addable={false} />
            {/if}
          {/snippet}
        </DayEntry>
        </div>
      {/each}
    </DayCard>
    </div>
  {/each}
</div>

<style>
  /* A day opening or closing clips its height with overflow hidden, which makes it a scroll
     container, so the date's sticky offset (16px) is taken from the day's own top and the date
     sits 16px low until the animation ends, then jumps back. Clip is not a scroll container. */
  .entry-days-day:global([style*='overflow']) {
    overflow: clip !important;
  }
  /* The stagger is written out and capped the way kit.css writes the tile
     grid's: a fourteenth day counting its own way up would wait most of a
     second for a turn nobody is watching for, so everything past the sixth
     arrives with the sixth. */
  .is-arriving > .entry-days-day {
    animation: kit-block-in var(--dur-slow) var(--ease-out) both;
    animation-delay: calc(var(--row-index, 0) * var(--stagger-step));
  }
  .is-arriving > .entry-days-day:nth-child(2) { --row-index: 1; }
  .is-arriving > .entry-days-day:nth-child(3) { --row-index: 2; }
  .is-arriving > .entry-days-day:nth-child(4) { --row-index: 3; }
  .is-arriving > .entry-days-day:nth-child(5) { --row-index: 4; }
  .is-arriving > .entry-days-day:nth-child(n + 6) { --row-index: 5; }
</style>
