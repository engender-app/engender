<script lang="ts">
  import { collapse } from '$lib/motion/reveal';
  /* Manage eras here as reference data shared by other screens
     (ADR-0049, ADR-0084). EraSheet edits one. */
  import { replaceRoute } from '$lib/navigation/smart-back';
  import { page } from '$app/state';
  import { m } from '$lib/paraglide/messages';
  import { liveList } from '$lib/data/live/journal.svelte';
  import { fmtDay } from '$lib/data/dates';
  import { dateInputValueFromEpochDay, epochDayFromParam } from '$lib/data/epochDay';
  import type { Era } from '$lib/data/types';
  import EraSheet from '$lib/components/EraSheet.svelte';
  import Icon from '$lib/components/Icon.svelte';
  import ScreenHeader from '$lib/components/ScreenHeader.svelte';
  import ListCard from '$lib/components/kit/ListCard.svelte';
  import ListRow from '$lib/components/kit/ListRow.svelte';
  import Notice from '$lib/components/kit/Notice.svelte';
  import ReadGate from '$lib/components/kit/ReadGate.svelte';
  import { activeFlag } from '$lib/theme/activeFlag.svelte';
  import { roleAt } from '$lib/theme/roles';

  const longDay = { day: 'numeric', month: 'short', year: 'numeric' } as const;

  let erasQuery = liveList((j) => j.eras.getEras());
  let eras = $derived(erasQuery.rows);
  let sheet = $state<EraSheet>();

  /** The era's own span, in its own terms - an absent bound is named as
      absent rather than shown as the day it happens to clamp to. */
  function spanText(era: Era): string {
    const start = era.startEpochDay === null ? null : fmtDay(era.startEpochDay, longDay);
    const end = era.endEpochDay === null ? null : fmtDay(era.endEpochDay, longDay);
    if (start !== null && end !== null) return m.era_span_both({ start, end });
    if (start === null && end !== null) return m.era_span_open_start({ end });
    if (start !== null && end === null) return m.era_span_open_end({ start });
    return m.era_span_open_both();
  }

  /* "Start an era here" hands one day over as a query parameter and this
     opens the editor on it. The span offer hands over
     two - the span's own start and end - so `end` is read the same way and
     left absent when there is no second day, which is `start` alone's
     existing case. Both parameters are dropped again on the way in, so the
     sheet does not reopen when someone comes back to this screen from the
     era they just wrote. */
  let requestedStart = $derived(page.url.searchParams.get('start'));
  let requestedEnd = $derived(page.url.searchParams.get('end'));
  $effect(() => {
    if (!sheet || requestedStart === null) return;
    const day = epochDayFromParam(requestedStart);
    const endDay = epochDayFromParam(requestedEnd);
    sheet?.open(null, {
      start: day === null ? '' : dateInputValueFromEpochDay(day),
      end: day === null || endDay === null ? '' : dateInputValueFromEpochDay(endDay)
    });
    void replaceRoute('/settings/eras', { noScroll: true, keepFocus: true });
  });
</script>

<div class="screen">
  <ScreenHeader title={m.eras_title()} back="/settings" subtitle={m.eras_intro()}>
    {#snippet actions()}
      <button class="icon-btn" data-add aria-label={m.eras_add()} onclick={() => sheet?.open(null)}>
        <Icon name="plus" size={22} />
      </button>
    {/snippet}
  </ScreenHeader>

  <ReadGate read={erasQuery} count={3}>
    {#snippet rows(list)}
      <ListCard role={roleAt(activeFlag.roles, 0)}>
        {#each list as era (era.id)}
          <div class="rows-divide" transition:collapse>
            <ListRow
              key={era.id}
              data-era={era.id}
              icon="era"
              title={era.name}
              subtitle={spanText(era)}
              chevron={false}
              onclick={() => sheet?.open(era)}
            />
          </div>
        {/each}
      </ListCard>
    {/snippet}
    {#snippet empty()}
      <Notice
        icon="era"
        key="eras-empty"
        role={roleAt(activeFlag.roles, 0)}
        title={m.eras_empty_title()}
        text={m.eras_empty_body()}
        action={{ label: m.eras_add(), primary: true, onclick: () => sheet?.open(null) }}
      />
    {/snippet}
  </ReadGate>

  <EraSheet bind:this={sheet} {eras} />
</div>
