<script lang="ts">
  /* Draw the mood distribution on Look back in mood's own ramp.
     Leave it out below the entry floor or when no day
     in the span has a mood. Look back already explains sparse spans. */
  import { m } from '#lib/paraglide/messages.js';
  import { liveList, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { moodDistribution } from '#lib/data/statsCharts.ts';
  import type { Entry } from '#lib/data/types.ts';
  import { moodStep } from '#lib/data/metricRange.ts';
  import { todayEpochDay } from '#lib/data/epochDay.ts';
  import { spanLabel } from '#lib/data/spanLabel.ts';
  import { entryDayGroups } from '#lib/data/recentEntries.ts';
  import EntryDays from '#lib/components/EntryDays.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import { moodName } from '#lib/data/vocabulary/labels.ts';
  import type { Span } from '#lib/data/lookBackSpan.ts';
  import ChartCard from '#lib/components/kit/ChartCard.svelte';
  import OrderedStrip from '#lib/components/kit/OrderedStrip.svelte';
  import { joinReadGroup } from '#lib/components/kit/readGroup.svelte.ts';

  let { span, enoughEntries = true }: { span: Span; enoughEntries?: boolean } = $props();

  let from = $derived(span.start);
  let to = $derived(span.end);

  let moodQuery = liveList((j) => j.stats.dayAverages('mood', from, to));
  let distribution = $derived(moodDistribution(moodQuery.rows));
  let moodSteps = $derived(distribution.map((step) => ({ ...step, name: moodName(step.step) })));
  let anyDays = $derived(distribution.some((step) => step.count > 0));

  /* A segment opens the entries behind it, in a sheet over the door: the entries on the days in
     the stretch whose mood landed at that step (moodDistribution's own rounding), the twenty
     most recent as the tag sheet shows. The sheet opens once they are read, so it rises with its
     list in it and does not grow in one frame when they arrive; a closing sheet keeps its
     heading and list until it has left. */
  const SHEET_ENTRIES = 20;
  let wantedStep = $state<number | null>(null);
  let sheetOpen = $state(false);
  let shownStep = $state(3);
  let shownEntries = $state<Entry[]>([]);
  let entriesQuery = liveQuery(async (j) => {
    const step = wantedStep;
    if (step === null) return { step, rows: [] as Entry[] };
    const days = new Set(moodQuery.rows.filter((day) => moodStep(day.value) === step).map((day) => day.day));
    return { step, rows: (await j.entries.entriesBetween(from, to)).filter((entry) => days.has(entry.epochDay)) };
  });
  $effect(() => {
    const answer = entriesQuery.value;
    if (wantedStep !== null && answer?.step === wantedStep) {
      shownStep = wantedStep;
      shownEntries = answer.rows;
      sheetOpen = true;
    }
  });
  const closeSheet = () => {
    sheetOpen = false;
    wantedStep = null;
  };
  let sheetEntries = $derived(shownEntries.slice(0, SHEET_ENTRIES));
  let sheetCapped = $derived(shownEntries.length > SHEET_ENTRIES);

  /* Whether there is a card is settled once the mood read answers
     (ReadGroup), so it arrives with the tiles under it, never after. */
  joinReadGroup(() => !moodQuery.loading);
</script>

{#if !moodQuery.loading && enoughEntries && anyDays}
  <ChartCard level={2} heading={m.stats_mood_days()} kind="mood-days">
    <OrderedStrip
      steps={moodSteps}
      countShort={(n) => m.strip_days_short({ n })}
      countFull={(n) => m.n_days({ count: n })}
      pickLabel={m.strip_open()}
      onPick={(step) => (wantedStep = step)}
    />
  </ChartCard>
  <Sheet open={sheetOpen} title={moodName(shownStep)} onClose={closeSheet}>
    <h3>{moodName(shownStep)}</h3>
    <p class="reading-note" data-mood-sheet-range>{spanLabel(span, todayEpochDay())}</p>
    {#if sheetCapped}
      <p class="reading-note">{m.insight_sheet_capped({ shown: String(SHEET_ENTRIES) })}</p>
    {/if}
    <div data-mood-sheet>
      <EntryDays groups={entryDayGroups(sheetEntries)} />
    </div>
    <button class="btn btn-ghost" onclick={closeSheet}>
      <span>{m.done()}</span>
    </button>
  </Sheet>
{/if}
