<script lang="ts">
  /* Four readings share the span, header and entry floor. Read from/to
     from the tile's query (lookBackReadings.ts). Report a missing span
     or unsupported reading key. Derive page.params.reading because
     SvelteKit reuses this component across reading keys. */
  import { page } from '$app/state';
  import { replaceRoute } from '#lib/navigation/smart-back.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { liveList, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { isReading, readingHref, spanFromSearch, type Reading } from '#lib/data/lookBackReadings.ts';
  import { historyStart, setLastLookBackSpan, type Span } from '#lib/data/lookBackSpan.ts';
  import { spanLabel } from '#lib/data/spanLabel.ts';
  import { WRAPPED_ENTRY_FLOOR } from '#lib/data/wrapped.ts';
  import { crossfade, disclose, resize } from '#lib/motion/reveal.ts';
  import { EASE_OUT_CSS, NIL_OPACITY, motionDuration } from '#lib/motion/tokens.ts';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import SpanPresets from '#lib/components/SpanPresets.svelte';
  import Skeleton from '#lib/components/Skeleton.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import ReadGroup from '#lib/components/kit/ReadGroup.svelte';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import DayByDayReading from '#lib/components/readings/DayByDayReading.svelte';
  import PlaneReading from '#lib/components/readings/PlaneReading.svelte';
  import TagsReading from '#lib/components/readings/TagsReading.svelte';
  import CostReading from '#lib/components/readings/CostReading.svelte';

  const TITLE: Record<Reading, () => string> = {
    'day-by-day': () => m.stats_day_by_day(),
    plane: () => m.stats_constellation(),
    tags: () => m.stats_tags_moved(),
    cost: () => m.stats_cost()
  };

  let today = $derived(currentDay());
  let key = $derived(page.params.reading);
  let reading = $derived<Reading | null>(isReading(key) ? key : null);
  let span = $derived(spanFromSearch(page.url.searchParams, today));
  let label = $derived(spanLabel(span, today));

  /* The one floor every summary panel shares, read once here and handed
     down (WRAPPED_ENTRY_FLOOR, the bar a retrospective clears). */
  let recapQuery = liveQuery((j) => j.stats.recap(span.start, span.end));

  /* Where the door's rail begins, for "Everything": the same dated things the door reads
     (historyStart in lookBackSpan.ts). */
  let erasQuery = liveList((j) => j.eras.getEras());
  let boundsQuery = liveQuery((j) => j.eras.getJournalBounds());
  let railStart = $derived(
    erasQuery.loading || boundsQuery.loading
      ? null
      : historyStart(
          { bounds: boundsQuery.value ?? null, milestones: vocabulary.milestones, eras: erasQuery.rows },
          today
        )
  );

  /* A new stretch replaces this screen's address rather than adding to the history, and is
     the stretch the door shows on the way back (setLastLookBackSpan). */
  function pickSpan(next: Span) {
    if (!reading) return;
    setLastLookBackSpan(next);
    void replaceRoute(readingHref(reading, next), { reset: false });
  }

  /* The dates fade into each other when the stretch changes; the first one is the screen's
     own arrival. */
  let labelFirstRun = true;
  const labelFadeIn = (node: Element) => {
    if (labelFirstRun) {
      labelFirstRun = false;
      return;
    }
    node.animate([{ opacity: NIL_OPACITY }, { opacity: 1 }], { duration: motionDuration('--dur-fast'), easing: EASE_OUT_CSS });
  };
  let enoughEntries = $derived((recapQuery.value?.entryCount ?? 0) >= WRAPPED_ENTRY_FLOOR);
</script>

<div class="screen">
  <ScreenHeader
    title={reading ? TITLE[reading]() : m.nav_lookback()}
    screen={reading ? `stats-${reading}` : 'stats-reading'}
    back="/stats"
  />

  {#if reading && railStart !== null}
    <div class="screen-part reading-span" transition:disclose>
      <SpanPresets {railStart} {today} {span} onPick={pickSpan} />
      <p class="reading-span-dates" data-reading-span>
        {#key label}<span out:crossfade use:labelFadeIn>{label}</span>{/key}
      </p>
    </div>
  {/if}

  <!-- One placeholder from the first frame to the card. The
       screen waits on the recap, then mounts the reading, whose own reads
       used to show through as they settled: its chart card's own skeleton,
       then "Not enough data in this range yet." at full opacity for three
       or four frames on a journal with months of data, then the chart. The
       vocabulary mirror is waited on too, since the readings pick their
       scales from it. The reading now
       mounts inside a ReadGroup whose skeleton is the same block as the
       screen's own, so the two skeletons hand over without a visible
       change and the card fades in once, whole.

       Mounting the reading at once, in parallel with the recap, was tried
       and measured slower on the phone - the card at 600-820ms against
       185-290ms - because every read shares one SQLite worker and the
       recap then queued behind the reading's own. -->
  <div class="screen-part" use:resize>
  {#if !reading}
    <Notice
      icon="info"
      key="stats-reading-unknown"
      title={m.stats_reading_unknown_title()}
      action={{ label: m.nav_lookback(), href: '/stats' }}
    />
  {:else if recapQuery.loading}
    <div out:crossfade><Skeleton variant="block" count={1} /></div>
  {:else}
  <!-- Keyed: SvelteKit reuses this page between two readings, and a group
       is one-way, so the second reading would otherwise arrive through a
       group that had already shown. -->
  {#key reading}
  <ReadGroup answered={vocabulary.ready}>
  {#if reading === 'day-by-day'}
    <DayByDayReading {span} {today} {enoughEntries} />
  {:else if reading === 'plane'}
    <PlaneReading {span} />
  {:else if reading === 'tags'}
    <TagsReading {span} spanLabel={label} {enoughEntries} />
  {:else}
    <CostReading {span} />
  {/if}
  </ReadGroup>
  {/key}
  {/if}
  </div>
</div>

<style>
  .reading-span-dates {
    margin: var(--space-2) 0 0;
    font-size: var(--text-sm);
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
  }
</style>
