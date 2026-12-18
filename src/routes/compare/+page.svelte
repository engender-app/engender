<script lang="ts">
  /* Report signed change in each scale's units without ranking
     direction by colour (ADR-0012). Side A starts at the Look back
     span or the last 30 days. Side B defaults to the preceding
     period. Each row opens PeriodSheet.

     Keep result marks and rows mounted through changes so values can
     travel and lists reorder. With reduced motion, crossfade the
     whole result over --dur-crossfade. */
  import { untrack } from 'svelte';
  import { replaceRoute } from '#lib/navigation/smart-back.ts';
  import { page } from '$app/state';
  import { m } from '#lib/paraglide/messages.js';
  import { intlLocale } from '#lib/data/dates.ts';
  import { followingWindow, precedingWindow, type EpochRange } from '#lib/data/compareStretch.ts';
  import { customInclusiveRange, epochDayFromDateInputValue, isStorableEpochDay } from '#lib/data/epochDay.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { eraRangeOrNull } from '#lib/data/eras.ts';
  import { liveList, liveListIn, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { readSide, scaleSides, type SideReading } from '#lib/data/compareSides.ts';
  import {
    biggestChange,
    changeBetween,
    defaultSideA,
    orderScales,
    tagPairs,
    yearEarlier
  } from '#lib/data/periodComparison.ts';
  import { moodDistribution } from '#lib/data/statsCharts.ts';
  import { moodName } from '#lib/data/vocabulary/labels.ts';
  import { nativeValue, signedValue } from '#lib/data/wrappedDisplay.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import { roleAttrs } from '#lib/components/kit/role.ts';
  import { EASE_OUT, isReducedMotion, motionDuration, crossfadeDuration, NIL_OPACITY } from '#lib/motion/tokens.ts';
  import { fade } from 'svelte/transition';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import ChartCard from '#lib/components/kit/ChartCard.svelte';
  import ChartEmpty from '#lib/components/kit/ChartEmpty.svelte';
  import PairedDots from '#lib/components/kit/PairedDots.svelte';
  import OrderedStrip from '#lib/components/kit/OrderedStrip.svelte';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import type { PairedRow } from '#lib/components/kit/pairedRow.ts';
  import PeriodSheet, { rangeLabel, type PeriodChoice, type PresetOption } from '#lib/components/compare/PeriodSheet.svelte';
  import RollingNumber from '#lib/components/compare/RollingNumber.svelte';
  import TagEntriesSheet, { type TagEntriesTarget } from '#lib/components/TagEntriesSheet.svelte';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';

  let today = $derived(currentDay());
  let erasQuery = liveList((j) => j.eras.getEras());
  let boundsQuery = liveQuery((j) => j.eras.getJournalBounds());

  /* A day from the URL, or null when it is empty or outside what the journal stores. */
  const paramDay = (raw: string | null) => {
    const day = epochDayFromDateInputValue(raw ?? '');
    return isStorableEpochDay(day) ? day : null;
  };

  /* The span Look back handed over (`from`, `to`), or null on a visit
     without one. */
  let originSpan = $derived.by(() => {
    const fromParam = page.url.searchParams.get('from');
    const toParam = page.url.searchParams.get('to');
    if (!fromParam || !toParam) return null;
    const start = paramDay(fromParam);
    const end = paramDay(toParam);
    if (start === null || end === null || start > end || end > today) return null;
    return { start, end };
  });

  const arrivalA = (span: EpochRange | null): PeriodChoice =>
    span ? { kind: 'range', start: span.start, end: span.end, origin: 'span' } : { kind: 'last30' };

  let aChoice = $state<PeriodChoice>(untrack(() => arrivalA(originSpan)));
  let bChoice = $state<PeriodChoice>({ kind: 'preceding' });

  /* A new span on the same mounted screen (SvelteKit reuses the component
     across query strings) starts over from it. */
  let arrivedWith = untrack(() => (originSpan ? `${originSpan.start}:${originSpan.end}` : ''));
  $effect.pre(() => {
    const key = originSpan ? `${originSpan.start}:${originSpan.end}` : '';
    if (key === arrivedWith) return;
    arrivedWith = key;
    aChoice = arrivalA(originSpan);
    bChoice = { kind: 'preceding' };
  });

  /* A tryout or a procedure's "compare this stretch" link hands both sides
     over as query parameters (compareStretchQuery). Consumed once on
     arrival and then stripped from the URL, so navigating back into this
     screen later does not reopen the same two sides every time. */
  $effect(() => {
    const params = page.url.searchParams;
    const a = customInclusiveRange(paramDay(params.get('aStart')), paramDay(params.get('aEnd')));
    const b = customInclusiveRange(paramDay(params.get('bStart')), paramDay(params.get('bEnd')));
    if (!a || !b) return;
    aChoice = { kind: 'range', start: a.start, end: a.end, origin: 'custom' };
    bChoice = { kind: 'range', start: b.start, end: b.end, origin: 'custom' };
    void replaceRoute('/compare', { reset: false });
  });

  /* An era as two dates: an open bound takes the journal's edge (ADR-0049),
     and an era holding no day of the journal has no range at all. */
  const eraRanges = $derived(
    erasQuery.rows
      .map((era) => {
        const range = eraRangeOrNull(era, boundsQuery.value ?? null);
        return range ? { id: era.id, name: era.name, range: { start: range.startEpochDay, end: range.endEpochDay } } : null;
      })
      .filter((era) => era !== null)
  );

  function resolve(choice: PeriodChoice, other: EpochRange | null): EpochRange | null {
    switch (choice.kind) {
      case 'range':
        return { start: choice.start, end: choice.end };
      case 'last30':
        return defaultSideA(today);
      case 'preceding':
        return other ? precedingWindow(other) : null;
      case 'following': {
        /* Never into days that have not happened: past today there is no stretch after. */
        const after = other ? followingWindow(other) : null;
        return after && after.end <= today ? after : null;
      }
      case 'year':
        return other ? yearEarlier(other) : null;
      case 'era':
        return eraRanges.find((era) => era.id === choice.id)?.range ?? null;
    }
  }

  /* A side pointing at an era that has since been deleted falls back to
     its default, the resting state every era-adopting surface gives a stale
     reference (ADR-0049). Waits on the read, since its rows are empty both
     before it lands and after a real deletion. */
  $effect(() => {
    if (erasQuery.loading || boundsQuery.loading) return;
    if (aChoice.kind === 'era' && !resolve(aChoice, null)) aChoice = arrivalA(originSpan);
    if (bChoice.kind === 'era' && !resolve(bChoice, null)) bChoice = { kind: 'preceding' };
  });

  let rangeA = $derived(resolve(aChoice, null));
  let rangeB = $derived(resolve(bChoice, rangeA));

  /* Side A moved so that the stretch after it reaches past today: side B falls back to the
     period before, as it does for a deleted era. */
  $effect.pre(() => {
    if (bChoice.kind === 'following' && rangeA && !rangeB) bChoice = { kind: 'preceding' };
  });

  function choiceLabel(choice: PeriodChoice, range: EpochRange | null): string {
    switch (choice.kind) {
      case 'range':
        return range ? rangeLabel(range) : '';
      case 'last30':
        return m.doses_window({ days: '30' });
      case 'preceding':
        return m.compare_preset_preceding();
      case 'following':
        return m.compare_preset_following();
      case 'year':
        return m.compare_preset_year();
      case 'era':
        return eraRanges.find((era) => era.id === choice.id)?.name ?? '';
    }
  }

  let pickingSide = $state<'a' | 'b' | null>(null);
  /* The side the sheet was last opened for. Everything the sheet shows
     reads this rather than `pickingSide`, so a closing sheet keeps its
     contents while it leaves instead of swapping to the other side's. */
  let sheetSide = $state<'a' | 'b'>('a');
  const openSheet = (side: 'a' | 'b') => {
    sheetSide = side;
    pickingSide = side;
  };

  let presets = $derived.by<PresetOption[]>(() => {
    if (sheetSide === 'a') return [{ choice: { kind: 'last30' }, label: choiceLabel({ kind: 'last30' }, null), range: defaultSideA(today) }];
    if (!rangeA) return [];
    const after = followingWindow(rangeA);
    return [
      { choice: { kind: 'preceding' }, label: m.compare_preset_preceding(), range: precedingWindow(rangeA) },
      ...(after.end <= today ? [{ choice: { kind: 'following' as const }, label: m.compare_preset_following(), range: after }] : []),
      { choice: { kind: 'year' }, label: m.compare_preset_year(), range: yearEarlier(rangeA) }
    ];
  });

  let journalSpan = $derived(
    boundsQuery.value ? { start: boundsQuery.value.firstEpochDay, end: Math.max(boundsQuery.value.lastEpochDay, today) } : null
  );

  /* The two sides trade places. A side that is read against the other (the period before, a
     year earlier, the period after) would point at itself once moved, so it travels as the
     dates it holds; the other kinds keep their own meaning on the far side. Both choices change
     in one go, so the one read that follows moves every figure once. */
  function swap() {
    if (!rangeA || !rangeB) return;
    const dependent = bChoice.kind === 'preceding' || bChoice.kind === 'following' || bChoice.kind === 'year';
    const toA: PeriodChoice = dependent ? { kind: 'range', start: rangeB.start, end: rangeB.end, origin: 'custom' } : bChoice;
    bChoice = aChoice;
    aChoice = toA;
  }

  function pick(choice: PeriodChoice) {
    if (pickingSide === 'a') aChoice = choice;
    else if (pickingSide === 'b') bChoice = choice;
    pickingSide = null;
  }

  /* Both sides in one read, so the two land in the same frame and every
     figure moves once. Every journal call starts before readSide's first
     await (compareSides.ts), so the query settles in one run. */
  interface Comparison {
    a: SideReading;
    b: SideReading;
    ranges: { a: EpochRange; b: EpochRange };
  }
  let comparisonQuery = liveQuery((j): Promise<Comparison | null> => {
    const a = rangeA;
    const b = rangeB;
    const keys = vocabulary.activeDimensions.map((d) => d.key);
    if (!a || !b) return Promise.resolve(null);
    return Promise.all([readSide(j, a, keys), readSide(j, b, keys)]).then(([sideA, sideB]) => ({
      a: sideA,
      b: sideB,
      ranges: { a, b }
    }));
  });
  let comparisonRead = liveListIn(comparisonQuery, (answer) => (answer ? [answer] : []));

  /* What the figures draw. Follows the read directly, so a change of
     period moves the figures the frame the answer lands. Under reduced
     motion it holds the old answer while the result fades out, then takes
     the new one and fades back in. */
  let held = $state<Comparison | null>(null);
  let shown = $derived(held ?? comparisonQuery.value ?? null);
  let resultEl = $state<HTMLElement>();
  let lastAnswer: Comparison | null | undefined;
  $effect.pre(() => {
    const answer = comparisonQuery.value;
    const before = lastAnswer;
    lastAnswer = answer;
    /* A swap already fading keeps going: when it lets go of `held` the
       figures take whatever the read holds by then. */
    if (!before || !answer || before === answer || held || !isReducedMotion() || !resultEl) return;
    const node = resultEl;
    held = before;
    const half = crossfadeDuration() / 2;
    const out = node.animate([{ opacity: 1 }, { opacity: NIL_OPACITY }], { duration: half, fill: 'forwards' });
    void out.finished.then(() => {
      held = null;
      const back = node.animate([{ opacity: NIL_OPACITY }, { opacity: 1 }], { duration: half, fill: 'forwards' });
      void back.finished.then(() => {
        out.cancel();
        back.cancel();
      });
    }, () => (held = null));
  });

  /* A tag's bar opens that tag's entries over the side the bar is of. The
     range is taken when the bar is pressed, so a sheet left open keeps the
     stretch it was opened for if a side changes behind it. */
  let tagSheet = $state<TagEntriesTarget | null>(null);
  const openTag = (id: string, side: 'a' | 'b') => {
    const range = shown?.ranges[side];
    if (!range) return;
    tagSheet = { id, label: tagLabel(id), start: range.start, end: range.end, rangeLabel: rangeLabel(range) };
  };

  const tagEntriesName = (id: string, side: 'a' | 'b') => {
    const range = shown?.ranges[side];
    return range ? m.compare_tag_entries({ tag: tagLabel(id), range: rangeLabel(range) }) : '';
  };

  const dimensionOf = (key: string) => vocabulary.activeDimensions.find((d) => d.key === key);
  const scaleName = (key: string) => (key === 'mood' ? m.mood() : (dimensionOf(key)?.name ?? key));

  let model = $derived.by(() => {
    if (!shown) return null;
    const { a, b, ranges } = shown;
    const scales = scaleSides(a, b, vocabulary.activeDimensions, m.mood());
    /* Alphabetical rather than by count, so a change of period never
       reorders the rows that stay: a re-sort would need a flip, and a flip
       beside rows that leave pulls the leaving ones out of flow in one
       frame. Rows only come and go, each opening or closing its height. */
    const collator = new Intl.Collator(intlLocale());
    const tags = tagPairs(a.tags, b.tags).sort((x, y) => collator.compare(tagLabel(x.id), tagLabel(y.id)));
    return {
      a,
      b,
      scales,
      rank: new Map(orderScales(scales).map((scale, i) => [scale.key, i])),
      headline: biggestChange(scales),
      tags,
      tagMax: Math.max(1, ...tags.map((t) => Math.max(t.a, t.b))),
      stripA: moodDistribution(a.moodDays).map((s) => ({ ...s, name: moodName(s.step) })),
      stripB: moodDistribution(b.moodDays).map((s) => ({ ...s, name: moodName(s.step) })),
      anyMoodDays: a.moodDays.length + b.moodDays.length > 0,
      emptyPeriods: [
        ...(a.entryCount === 0 ? [m.compare_period_a_label()] : []),
        ...(b.entryCount === 0 ? [m.compare_period_b_label()] : [])
      ]
    };
  });

  /* The headline reads from side B (the reference) to side A, so a swap turns every figure
     round: the two values trade places and each change takes the opposite sign. */

  let headline = $derived.by(() => {
    if (!model) return null;
    const { headline: scale } = model;
    if (scale && scale.a !== null && scale.b !== null) {
      const values = { a: scale.a, b: scale.b };
      return {
        key: scale.key,
        label: m.wrapped_scale_arc(),
        name: scale.name,
        metric: scale.key,
        from: values.b,
        to: values.a
      };
    }
    const counts = { a: model.a.entryCount, b: model.b.entryCount };
    return {
      key: 'entries',
      label: m.compare_entries_label(),
      name: null,
      metric: 'entries',
      from: counts.b,
      to: counts.a
    };
  });

  const fmtMetric = (metric: string) => (n: number) =>
    metric === 'entries' ? fmtCount(n) : nativeValue(metric, n);
  const fmtCount = (n: number) => String(Math.round(n));
  const fmtChange = (metric: string) => (n: number) => signedValue(n, fmtMetric(metric));

  let scaleRows = $derived<PairedRow[]>(
    (model?.scales ?? []).map((scale) => ({
      key: scale.key,
      name: scale.name,
      with: scale.a,
      without: scale.b,
      min: scale.min,
      max: scale.max,
      gap: '',
      note:
        scale.a === null && scale.b === null
          ? m.compare_scale_missing({ period: `${m.compare_period_a_label()}, ${m.compare_period_b_label()}` })
          : scale.a === null
            ? m.compare_scale_missing({ period: m.compare_period_a_label() })
            : scale.b === null
              ? m.compare_scale_missing({ period: m.compare_period_b_label() })
              : m.compare_scale_values({ a: nativeValue(scale.key, scale.a), b: nativeValue(scale.key, scale.b) })
    }))
  );

  /* Where each scale's slot sits: its rank by the size of the change, each
     slot as tall as it measures, with the kit's row gap between. */
  const SCALE_GAP = 16;
  let slotHeights = $state<Record<string, number>>({});
  let scaleTops = $derived.by(() => {
    const tops: Record<string, number> = {};
    if (!model) return tops;
    let y = 0;
    for (const scale of [...model.scales].sort((x, z) => (model.rank.get(x.key) ?? 0) - (model.rank.get(z.key) ?? 0))) {
      tops[scale.key] = y;
      y += (slotHeights[scale.key] ?? 0) + SCALE_GAP;
    }
    return tops;
  });
  let scalesHeight = $derived(
    Math.max(0, Object.values(slotHeights).reduce((sum, h) => sum + h + SCALE_GAP, 0) - SCALE_GAP)
  );
  /* Transitions only once every slot has been measured, so the first
     placement is not itself animated from the top. */
  let scalesPlaced = $state(false);
  $effect(() => {
    if (model && model.scales.every((scale) => slotHeights[scale.key])) {
      requestAnimationFrame(() => (scalesPlaced = true));
    }
  });

  /* A scale's change, side A minus side B, for the figure beside its name. */
  const scaleChange = (row: PairedRow) =>
    model
      ? changeBetween(row.with, row.without, { a: model.a.entryCount, b: model.b.entryCount })
      : null;


  /* A tag row joining or leaving the union, the tag list giving way to its
     empty line, or the days-by-mood card for a period with no mood, opens
     or closes its height and fades with it, so the rows under it move with the height rather than
     jumping when a row is inserted or taken out of flow. Height, a layout
     property, so it is listed in tests/node/ui/motion-system.test.ts's
     LAYOUT_EXEMPT with its bound and its measurement. Under reduced motion
     the duration is 0 and the result's own fade covers the swap. */
  function rowFold(node: Element) {
    const row = node as HTMLElement;
    const height = row.offsetHeight;
    const set = (property: string, value: string) => row.style.setProperty(property, value);
    return {
      duration: motionDuration('--dur-slow'),
      easing: EASE_OUT,
      tick: (t: number) => {
        if (t === 1) {
          row.style.removeProperty('height');
          row.style.removeProperty('opacity');
          row.style.removeProperty('overflow');
          return;
        }
        set('height', `${t * height}px`);
        set('opacity', String(t));
        set('overflow', 'clip');
      }
    };
  }
  const tagLabel = (id: string) => vocabulary.tag(id)?.label ?? id;
  const role = $derived(roleAt(activeFlag.roles, 0));
</script>

<div class="screen">
  <ScreenHeader title={m.compare_title()} screen="compare" back="/stats" />

  <!-- The two sides, and the key to every figure below: A is the filled
       mark, B the ring, on every chart on this screen. -->
  <ListCard {role}>
    {#each [{ side: 'a' as const, choice: aChoice, range: rangeA, period: m.compare_period_a_label() }, { side: 'b' as const, choice: bChoice, range: rangeB, period: m.compare_period_b_label() }] as row (row.side)}
      {#if row.side === 'b'}
        <ListRow key="compare-swap" data-compare-swap title={m.compare_swap()} icon="swap" chevron={false} onclick={swap} />
      {/if}
      <ListRow
        key={`compare-pick-${row.side}`}
        data-compare-pick={row.side}
        title={m.compare_side_row({ period: row.period, choice: choiceLabel(row.choice, row.range) })}
        subtitle={row.choice.kind !== 'range' && row.range ? rangeLabel(row.range) : null}
        fadeSwap
        onclick={() => openSheet(row.side)}
      >
        {#snippet leading()}
          <span class="compare-mark-disc"><span class="compare-mark" class:is-b={row.side === 'b'}></span></span>
        {/snippet}
      </ListRow>
    {/each}
  </ListCard>

  <ReadGate read={comparisonRead} variant="card" count={2}>
    {#snippet rows()}
      {#if model && headline}
        <div class="compare-result" bind:this={resultEl} data-compare-result>
          <!-- The answer first: the scale that moved furthest for its range,
               side B to side A. -->
          <section class="compare-headline" data-compare-headline>
            {#key headline.key}
              <div class="compare-headline-body" in:fade={{ duration: motionDuration('--dur-med') }} out:fade={{ duration: motionDuration('--dur-med') }}>
                <p class="compare-headline-label">{headline.label}</p>
                {#if headline.name}<p class="compare-headline-name">{headline.name}</p>{/if}
                <p class="compare-headline-figure">
                  <span aria-hidden="true">
                    <RollingNumber value={headline.from} format={fmtMetric(headline.metric)} />
                    <span class="compare-headline-arrow">→</span>
                    <RollingNumber value={headline.to} format={fmtMetric(headline.metric)} />
                  </span>
                  {#if model.emptyPeriods.length === 0}
                    <span class="compare-headline-change" aria-hidden="true" transition:fade={{ duration: motionDuration('--dur-med') }}>
                      <RollingNumber value={headline.to - headline.from} format={fmtChange(headline.metric)} />
                    </span>
                  {/if}
                  <span class="visually-hidden">
                    {m.wrapped_scale_arc_body({
                      name: headline.name ?? headline.label,
                      from: fmtMetric(headline.metric)(headline.from),
                      to: fmtMetric(headline.metric)(headline.to)
                    })}
                  </span>
                </p>
              </div>
            {/key}
          </section>

          <ChartCard level={2} heading={m.compare_scales_heading()} kind="compare-scales" {role}>
            <!-- One slot per scale, in a fixed order in the DOM, moved to
                 its rank by a transform. Sorting the rows in the DOM moved
                 the nodes, and a moved node drops its running transitions,
                 so its dots landed in one frame. -->
            <div class="compare-scales" data-compare-figure="scales" style={`height: ${scalesHeight}px`}>
              {#each scaleRows as row (row.key)}
                <div
                  class="compare-scale-slot"
                  class:is-placed={scalesPlaced}
                  bind:offsetHeight={slotHeights[row.key]}
                  style={`transform: translateY(${scaleTops[row.key] ?? 0}px)`}
                >
                  <PairedDots rows={[row]}>
                    {#snippet figure(row)}
                      {@const change = scaleChange(row)}
                      <span class="compare-scale-change" class:is-none={change === null} data-compare-scale={row.key}>
                        {#if change !== null}
                          <RollingNumber value={change} format={fmtChange(row.key)} />
                        {/if}
                      </span>
                    {/snippet}
                  </PairedDots>
                </div>
              {/each}
            </div>
          </ChartCard>

          <ChartCard level={2} heading={m.recap_tags_title()} kind="compare-tags" {role}>
            {#if model.tags.length}
              <div class="compare-tags" data-compare-figure="tags" transition:rowFold>
                {#each model.tags as tag (tag.id)}
                  <div class="compare-tag" data-compare-tag={tag.id} transition:rowFold>
                    <span class="compare-tag-name">{tagLabel(tag.id)}</span>
                    {#each [{ side: 'a', count: tag.a }, { side: 'b', count: tag.b }] as bar (bar.side)}
                      <button
                        type="button"
                        class="compare-tag-line"
                        data-compare-tag-bar={bar.side}
                        data-no-press
                        onclick={() => openTag(tag.id, bar.side as 'a' | 'b')}
                      >
                        <span class="kit-run-track" aria-hidden="true">
                          <span class="kit-run-zero compare-tag-zero"></span>
                          <span class="compare-tag-run">
                            <span
                              class="kit-run-bar compare-tag-bar"
                              class:is-ring={bar.side === 'b'}
                              class:is-zero={bar.count === 0}
                              style={`--share: ${bar.count / model.tagMax}`}
                            ></span>
                          </span>
                        </span>
                        <span class="compare-tag-count"><RollingNumber value={bar.count} format={fmtCount} /></span>
                        <span class="visually-hidden">{tagEntriesName(tag.id, bar.side as 'a' | 'b')}</span>
                      </button>
                    {/each}
                    <span class="visually-hidden">{m.compare_scale_values({ a: String(tag.a), b: String(tag.b) })}</span>
                  </div>
                {/each}
              </div>
            {:else}
              <div transition:rowFold><ChartEmpty>{m.recap_tags_none_range()}</ChartEmpty></div>
            {/if}
          </ChartCard>

          {#if model.anyMoodDays}
            <div class="compare-fold-block" transition:rowFold>
            <ChartCard level={2} heading={m.stats_mood_days()} kind="compare-mood-days">
              <div class="compare-strips" data-compare-figure="mood-days">
                {#each [{ side: 'a', steps: model.stripA, label: m.compare_period_a_label() }, { side: 'b', steps: model.stripB, label: m.compare_period_b_label() }] as strip (strip.side)}
                  <div class="compare-strip" data-compare-strip={strip.side}>
                    <span class="compare-strip-label" {...roleAttrs(role)}>
                      <span class="compare-mark" class:is-b={strip.side === 'b'}></span>{strip.label}
                    </span>
                    <OrderedStrip
                      steps={strip.steps}
                      countShort={(n) => m.strip_days_short({ n })}
                      countFull={(n) => m.n_days({ count: n })}
                    />
                  </div>
                {/each}
              </div>
            </ChartCard>
            </div>
          {/if}

          <div class="compare-entries" data-compare-entries {...roleAttrs(role)}>
            <span class="compare-entries-name">{m.compare_entries_label()}</span>
            <span class="compare-entries-values">
              <span class="compare-mark"></span><RollingNumber value={model.a.entryCount} format={fmtCount} />
              <span aria-hidden="true">·</span>
              <span class="compare-mark is-b"></span><RollingNumber value={model.b.entryCount} format={fmtCount} />
            </span>
          </div>
          {#each model.emptyPeriods as period (period)}
            <p class="compare-empty-note" transition:fade={{ duration: motionDuration('--dur-med') }}>{m.compare_period_no_entries({ period })}</p>
          {/each}
        </div>
      {/if}
    {/snippet}
    {#snippet empty()}
      <ChartEmpty>{m.not_enough_data()}</ChartEmpty>
    {/snippet}
  </ReadGate>
</div>

<TagEntriesSheet target={tagSheet} onClose={() => (tagSheet = null)} />

<PeriodSheet
  side={pickingSide}
  title={sheetSide === 'b' ? m.compare_period_b_label() : m.compare_period_a_label()}
  current={sheetSide === 'a' ? aChoice : bChoice}
  currentRange={sheetSide === 'a' ? rangeA : rangeB}
  {presets}
  eras={eraRanges}
  journal={journalSpan}
  {today}
  {role}
  onPick={pick}
  onClose={() => (pickingSide = null)}
/>

<style>
  /* The A/B marks: filled for A, a ring for B, in the role's own ink. The
     same pair PairedDots draws, so the key and the figures agree. */
  .compare-mark {
    display: inline-block;
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--role-draw, var(--text));
  }
  .compare-mark.is-b {
    background: var(--surface);
    border: 2px solid var(--role-draw, var(--text));
  }
  .compare-mark-disc {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
  }

  /* Spacing by margin rather than gap, and inside a block that folds rather
     than around it: a gap stays put while the block between closes to
     nothing, and the rows under it would move by that gap in one frame. */
  .compare-result {
    display: flex;
    flex-direction: column;
  }
  .compare-result > * + :not(.compare-fold-block) {
    margin-top: var(--space-4);
  }
  .compare-fold-block {
    padding-top: var(--space-4);
  }

  .compare-headline {
    display: grid;
    padding: var(--space-2) 0;
  }
  .compare-headline-body {
    grid-area: 1 / 1;
  }
  .compare-headline-label {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-2);
  }
  .compare-headline-name {
    margin: var(--space-1) 0 0;
    font-size: var(--text-md);
    font-weight: var(--weight-bold);
  }
  .compare-headline-figure {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-3);
    margin: var(--space-1) 0 0;
    font-family: var(--font-display);
    font-weight: var(--weight-display);
    font-size: var(--text-xl);
    font-variant-numeric: tabular-nums;
  }
  .compare-headline-arrow {
    color: var(--text-2);
  }
  .compare-headline-change {
    font-size: var(--text-md);
    color: var(--text-2);
  }

  .compare-scales {
    position: relative;
  }
  .compare-scale-slot {
    position: absolute;
    inset: 0 0 auto 0;
  }
  .compare-scale-slot.is-placed {
    transition: transform var(--dur-slow) var(--ease-out);
  }

  .compare-scale-change {
    transition: opacity var(--dur-slow) var(--ease-out);
  }
  .compare-scale-change.is-none {
    opacity: 0;
  }

  /* Paired bars per tag: A filled, B a ring, each with its count. The
     track, the line the bars start from and the bar's thickness, ends and
     ink are the kit's `kit-run-*`, the same as the tag card's diverging
     bars. What differs is the geometry: these grow one way out
     of a line at the start, not both ways out of one in the middle. */
  /* The space between rows is each row's own last line, inside the height a row folds over
     (not padding, which a folding height cannot go below): a grid gap appears whole beside a
     row that is still at height 0, so a period whose tags differ moved the rows under it by
     the gap in one frame. The last row's is taken back so the card's end stays where it was. */
  .compare-tags {
    display: grid;
    margin-bottom: calc(-1 * var(--space-3));
  }
  .compare-tag::after {
    content: '';
    grid-column: 1 / -1;
    height: var(--space-3);
  }
  .compare-tag {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: var(--space-2);
  }
  .compare-tag-name {
    grid-column: 1 / -1;
    margin-bottom: 2px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* One side's bar and count, pressable: the same reset and wash as the
     diverging bars' open row, spanning both columns of the tag's grid. */
  .compare-tag-line {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: var(--space-2);
    width: calc(100% + var(--space-2) * 2);
    margin: 0 calc(var(--space-2) * -1);
    padding: 2px var(--space-2);
    /* WCAG 2.5.8: the two sides' bars sit flush, so each is its own 24px target. */
    min-height: 24px;
    border: 0;
    border-radius: var(--r-block);
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition-property: background-color;
    transition-duration: var(--dur-fast);
  }
  .compare-tag-line:active {
    background: var(--role-wash);
    transition-duration: 0s;
  }
  .compare-tag-line:focus-visible {
    outline: 3px solid var(--accent);
    outline-offset: 2px;
  }
  .compare-tag-zero {
    left: 1px;
  }
  /* How far a bar may run: 88% of the track, the share the diverging bars
     take of their half (44 of 50), so the longest bar stops short of the
     edge rather than reading as progress. A bar is that run's full width
     slid left out of it, so a new count is a transform and a ring keeps
     both its ends drawn. */
  .compare-tag-run {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 88%;
    overflow: hidden;
  }
  .compare-tag-bar {
    left: 0;
    width: 100%;
    transform: translateX(calc((var(--share) - 1) * 100%));
    transition:
      transform var(--dur-slow) var(--ease-out),
      opacity var(--dur-slow) var(--ease-out);
  }
  /* B as a ring in the same ink, the key every figure here uses: which
     set, never which way (ADR-0012). */
  .compare-tag-bar.is-ring {
    background: var(--surface);
    border: 2px solid var(--role-draw);
  }
  /* A count of none draws no bar: the end of a bar slid fully out of its
     run still left a sliver at the start. */
  .compare-tag-bar.is-zero {
    opacity: 0;
  }
  .compare-tag-count {
    min-width: 2ch;
    font-size: var(--text-xs);
    color: var(--text-2);
    text-align: right;
  }

  .compare-strips {
    display: grid;
    gap: var(--space-2);
  }
  .compare-strip-label {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm);
    color: var(--text-2);
  }
  /* The strip keeps clearance above itself for its own tooltip; the label
     sits in it rather than above it, so A and B stay close. */
  .compare-strip :global(.kit-ordered) {
    margin-top: var(--space-2);
  }

  .compare-entries {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--outline);
    border-radius: var(--r-block);
    background: var(--surface);
  }
  .compare-entries-name {
    font-size: var(--text-sm);
  }
  .compare-empty-note {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-2);
  }
  .compare-entries-values {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
  }
</style>
