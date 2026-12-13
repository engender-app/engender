<script lang="ts">
  /* This route owns the day parameter, the header and the previous and next
     controls. DayBody draws the day and is keyed by it, so the day stepped
     away from leaves with its own reads while the next arrives.

     The day parameter accepts today, a nonnegative epoch day or a valid ISO
     date. Derive it from the route so same-route navigation updates the header.

     Stepping replaces the history entry: Back leaves the day for the screen
     the person came from, however many days they stepped over. */
  import { page } from '$app/state';
  import { m } from '$lib/paraglide/messages';
  import { replaceRoute } from '$lib/navigation/smart-back';
  import { crossesCalendarYear } from '$lib/data/epochDay';
  import { currentDay } from '$lib/stores/today.svelte';
  import { untrack } from 'svelte';
  import { fmtDay } from '$lib/data/dates';
  import { parseDayParam } from '$lib/data/dayParam';
  import { dayStepTargets } from '$lib/data/dayStep';
  import { DAY_SECTION_KEYS } from '$lib/data/journal/day';
  import { liveQuery } from '$lib/data/live/journal.svelte';
  import { stepTravel } from '$lib/motion/entryStep';
  import { announce } from '$lib/stores/announcer.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import DayBody from '$lib/components/DayBody.svelte';
  import ScreenHeader from '$lib/components/ScreenHeader.svelte';
  import Notice from '$lib/components/kit/Notice.svelte';

  let parsedDay = $derived(parseDayParam(page.params.day, untrack(currentDay)));
  let epochDay = $derived(parsedDay ?? 0);

  function titleOf(day: number): string {
    return day === currentDay()
      ? m.today()
      : fmtDay(day, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          ...(crossesCalendarYear(day, currentDay()) ? { year: 'numeric' } : {})
        });
  }

  /* Which way the last change went: later days arrive from the trailing
     edge, earlier ones from the leading edge. Read from the days themselves,
     so a link that lands on another day moves the same way a step does. The
     pre effect runs before the keyed blocks below swap, which is when their
     transitions read it. */
  let lastDay = untrack(() => epochDay);
  const travel = { back: false };
  $effect.pre(() => {
    const day = epochDay;
    if (day !== lastDay) travel.back = day < lastDay;
    lastDay = day;
  });

  /* The journal's first entry day bounds Back; nothing was written before
     it. The day after is read only from today on, where it decides whether
     Next has anywhere to go. */
  let boundsRead = liveQuery((j) => j.eras.getJournalBounds());
  let nextRead = liveQuery(async (j) => {
    const next = epochDay + 1;
    const today = currentDay();
    if (parsedDay === null || epochDay < today) return false;
    const [marks, records] = await Promise.all([j.dayAhead.getDayAhead(next, next, today), j.day.getDay(next)]);
    return marks.length > 0 || DAY_SECTION_KEYS.some((key) => (records[key] as unknown[]).length > 0);
  });
  let targets = $derived(
    dayStepTargets({
      epochDay,
      today: currentDay(),
      firstEpochDay: boundsRead.value?.firstEpochDay ?? null,
      nextHasSomething: nextRead.value ?? false
    })
  );

  /* A tap while the last step is still navigating would read the old day and
     step to the same place twice. */
  let going = false;
  async function step(target: number | null) {
    if (target === null || going) return;
    going = true;
    try {
      await replaceRoute(`/day/${target}`);
      announce(titleOf(target));
    } finally {
      going = false;
    }
  }
</script>

<div class="screen" data-screen>
  <ScreenHeader title={parsedDay === null ? m.nav_calendar() : titleOf(epochDay)} screen="day" back="/calendar" heading={parsedDay === null ? undefined : dayHeading}>
    {#snippet actions()}
      {#if parsedDay !== null}
        <!-- aria-disabled rather than disabled, so the control that has just
             taken the person to the end keeps the focus they are on. -->
        <button
          class="icon-btn press day-step-btn"
          data-day-step="prev"
          aria-label={m.day_step_previous()}
          aria-disabled={targets.previous === null}
          onclick={() => step(targets.previous)}
        >
          <Icon name="chevronLeft" size={22} />
        </button>
        <button
          class="icon-btn press day-step-btn"
          data-day-step="next"
          aria-label={m.day_step_next()}
          aria-disabled={targets.next === null}
          onclick={() => step(targets.next)}
        >
          <Icon name="chevronRight" size={22} />
        </button>
      {/if}
    {/snippet}
  </ScreenHeader>

  {#snippet dayHeading()}
    {#key epochDay}
      <span
        class="day-heading"
        in:stepTravel={{ back: travel.back }}
        out:stepTravel={{ back: travel.back }}
      >{titleOf(epochDay)}</span>
    {/key}
  {/snippet}

  {#if parsedDay === null}
    <Notice key="day-unavailable" title={m.source_record_unavailable()} />
  {:else}
    <!-- One cell for the day leaving and the day arriving, so nothing under
         the header moves while they cross. -->
    <div class="day-stage">
      {#key epochDay}
        <div
          class="day-step"
          in:stepTravel={{ back: travel.back }}
          out:stepTravel={{ back: travel.back }}
        >
          <DayBody {epochDay} />
        </div>
      {/key}
    </div>
  {/if}
</div>

<style>
  .day-stage { display: grid; margin-bottom: 0; }
  .day-step { grid-area: 1 / 1; min-width: 0; }
  /* The floor between blocks that app.css gives a screen's own children,
     one level down because the day now sits in a stage cell. Unscoped at the
     same specificity as the rules it copies, so the day's own rules still
     win where they set a margin. */
  :global(.day-step > *) { margin-bottom: var(--space-5); }
  :global(.day-step > .kit-heading) { margin-bottom: var(--space-3); }
  :global(.day-step > .screen-part > *) { margin-bottom: var(--space-5); }
  :global(.day-step > .screen-part > .kit-heading) { margin-bottom: var(--space-3); }
  :global(.day-step > .screen-part > :is(.segmented-wrap, .btn):last-child) { margin-bottom: 0; }
  /* The title stacked the same way for the length of a swap, so the field
     holds one line's height throughout. */
  :global(h1:has(> .day-heading)) { display: grid; }
  .day-heading { grid-area: 1 / 1; }
  .day-step-btn[aria-disabled='true'] { cursor: default; opacity: 0.45; }
</style>
