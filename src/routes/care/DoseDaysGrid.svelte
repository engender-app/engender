<script lang="ts">
  /* Care's dose days grid: every running regimen
     on the same fifteen days, a week either side of today, drawn in the
     calendar's own grammar (HeatMap.svelte) so a day here looks like a day
     there. One header names the days for every row, so drugs compare down a
     column.

     A square opens what its day holds: a logged day the dose log on that day,
     a passed day the Schedule tab on it, and today or a day ahead Log a dose.
     A past day that held nothing is not a link. The squares are a pointer's
     shortcut, the way the calendar's compact strip is: they are about 19px on
     a phone, under the touch floor, so the grid stays hidden from assistive
     technology and out of the tab order, and every fact and every
     destination it offers is in the words of the regimen's block below. */
  import { fmtDay } from '#lib/data/dates.ts';
  import type { DoseDays } from '#lib/data/doseDays.ts';
  import { roleAttrs } from '#lib/components/kit/role.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';

  let {
    rows,
    today,
    href
  }: {
    /** `role` is the regimen's index among Care's blocks, so a row and its block share a stripe. */
    rows: { id: string; drug: string; days: DoseDays; role: number }[];
    today: number;
    /** Where a square opens, or null for a square that is not a link. */
    href: (rowId: string, day: DoseDays['days'][number]) => string | null;
  } = $props();

  let columns = $derived(rows[0]?.days.days.map((day) => day.epochDay) ?? []);
</script>

<div class="dose-days" data-care-dose-days aria-hidden="true" style={`--columns: ${columns.length}`}>
  <div class="dose-days-head">
    {#each columns as epochDay (epochDay)}
      <span class="dose-days-col" class:is-today={epochDay === today}>
        <span>{fmtDay(epochDay, { weekday: 'narrow' })}</span>
        <span class="dose-days-num">{fmtDay(epochDay, { day: 'numeric' })}</span>
      </span>
    {/each}
  </div>
  {#each rows as row (row.id)}
    <div class="dose-days-row" data-care-dose-row={row.drug} {...roleAttrs(roleAt(activeFlag.roles, row.role))}>
      <span class="dose-days-drug">{row.drug}</span>
      <div class="dose-days-cells">
        {#each row.days.days as day, index (day.epochDay)}
          {@const to = href(row.id, day)}
          <!-- Three layers per cell, so a change of kind crossfades instead
               of repainting the cell in one frame. -->
          <svelte:element
            this={to === null ? 'span' : 'a'}
            class="dose-day"
            style={`--i: ${index}`}
            href={to ?? undefined}
            tabindex={to === null ? undefined : -1}
            data-care-dose-day={day.epochDay}
            data-kind={day.kind ?? 'none'}
          >
            <span class="dose-day-cell">
              <span class="dose-day-layer is-logged" class:on={day.kind === 'logged'}></span>
              <span class="dose-day-layer is-passed" class:on={day.kind === 'passed'}></span>
              <span class="dose-day-layer is-next" class:on={day.kind === 'next'}></span>
            </span>
            {#if day.epochDay === today}
              <!-- Outside the cell's arrival clip on purpose: inside it the
                   ring was cut to its four corners and then appeared whole
                   in one frame when the clip let go. -->
              <span class="dose-day-today" data-care-today-ring></span>
            {/if}
          </svelte:element>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  .dose-days {
    padding: var(--space-2) 0 var(--space-3);
  }
  /* Columns up to 32px, spread across the width with at least 5px between
     them. The 5px is today's ring (2px, 1px out from its cell) plus 2px clear
     of the next square: at 3px the ring touched both neighbours. The cap is
     for the desktop column, where a fifteenth of 680px drew 42px squares. */
  .dose-days-head,
  .dose-days-cells {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 32px));
    justify-content: space-between;
    column-gap: 5px;
  }
  .dose-days-col {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 2px 0;
    border-radius: 3px;
    font-size: var(--text-xs);
    line-height: 1.25;
    color: var(--text-2);
  }
  .dose-days-num {
    font-weight: var(--weight-medium);
    color: var(--text);
  }
  /* Today's column in ink, the way a day card's gutter states today. */
  .dose-days-col.is-today,
  .dose-days-col.is-today .dose-days-num {
    background: var(--text);
    color: var(--bg);
  }
  .dose-days-row {
    margin-top: var(--space-2);
  }
  .dose-days-drug {
    display: block;
    margin-bottom: var(--space-1);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    color: var(--role-ink);
  }

  .dose-day {
    position: relative;
    display: grid;
    color: inherit;
    text-decoration: none;
  }
  /* The calendar's empty day: a cell of the page's second surface. */
  .dose-day-cell {
    position: relative;
    aspect-ratio: 1;
    border-radius: var(--r-block);
    background: var(--heat-0);
    animation: dose-day-in var(--dur-med) var(--ease-out) backwards;
    animation-delay: calc(var(--i) * 14ms);
  }
  .dose-day-layer {
    position: absolute;
    inset: 0;
    border-radius: var(--r-block);
    opacity: 0;
    scale: 0.5;
    transition:
      opacity var(--dur-med) var(--ease-out),
      scale var(--dur-med) var(--ease-out);
  }
  .dose-day-layer.on {
    opacity: 1;
    scale: 1;
  }
  .dose-day-layer.is-logged {
    background: var(--role-mark);
  }
  .dose-day-layer.is-passed {
    border: 2px solid var(--role-mark);
  }
  /* The next dose is the calendar's coming-day mark: a disc, so it differs
     from a logged day by shape and not only by colour - the trans flag's
     white stripe is the ink in dark theme. */
  .dose-day-layer.is-next::after {
    content: '';
    position: absolute;
    inset: 50% auto auto 50%;
    width: 8px;
    height: 8px;
    margin: -4px 0 0 -4px;
    border-radius: 50%;
    background: var(--role-mark);
  }
  .dose-day-today {
    position: absolute;
    inset: -3px;
    border: 2px solid var(--role-mark);
    border-radius: calc(var(--r-block) + 3px);
    scale: 1;
    pointer-events: none;
    /* Keeps the ring on its own layer after the arrival ends. Without it the
       layer is dropped and the ring's edge is rasterized again a pixel off,
       one frame after it looked finished. */
    will-change: opacity, scale;
    animation: dose-day-ring-in var(--dur-med) var(--ease-out) backwards;
    animation-delay: calc(var(--i) * 14ms + var(--dur-med));
  }

  @keyframes dose-day-in {
    from { clip-path: inset(0 0 100% 0); }
    to { clip-path: inset(0 0 0 0); }
  }
  @keyframes dose-day-ring-in {
    from { opacity: 0; scale: 0.8; }
    to { opacity: 1; scale: 1; }
  }
  @keyframes dose-day-ring-fade {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  /* Reduced motion gives up the clip and the scales and keeps a crossfade
     over --dur-crossfade, which base.css's 1ms clamp does not reach. */
  @media (prefers-reduced-motion: reduce) {
    .dose-day-cell { animation-name: none; }
    .dose-day-layer {
      scale: 1;
      transition: opacity var(--dur-crossfade) linear !important;
    }
    .dose-day-today {
      animation-name: dose-day-ring-fade;
      animation-duration: var(--dur-crossfade) !important;
      animation-delay: 0ms !important;
    }
  }
  :global(html[data-a11y-motion='reduce']) .dose-day-cell { animation-name: none; }
  :global(html[data-a11y-motion='reduce']) .dose-day-layer {
    scale: 1;
    transition: opacity var(--dur-crossfade) linear !important;
  }
  :global(html[data-a11y-motion='reduce']) .dose-day-today {
    animation-name: dose-day-ring-fade;
    animation-duration: var(--dur-crossfade) !important;
    animation-delay: 0ms !important;
  }
</style>
