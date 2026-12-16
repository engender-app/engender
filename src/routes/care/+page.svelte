<script lang="ts">
  import { parseDecimal } from '#lib/data/numbers.ts';
  import { offerUndo, undoable } from '#lib/stores/deleteUndo.ts';
  import type { UndoableDelete } from '#lib/data/journal/undoableDelete.ts';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import { rememberSourceLane, takeSourceLane } from '#lib/navigation/sourceLane.ts';
  import { careEpisodeId } from '#lib/navigation/sourceRecord.ts';
  import { takeLegacyCareDrug } from '#lib/navigation/journalTextParams.ts';
  import { replaceRoute } from '#lib/navigation/smart-back.ts';
  import { navigating, page } from '$app/state';
  /* Care is a feature surface in the More hub. Read draw timing, exposure and stock from
     their existing modules. doseDays.ts says what each running drug's days held.

     The dose days grid puts every running drug on the same fifteen days, and each
     regimen's block says its last and next dose in words. Stripes distinguish drugs
     without ranking them (ADR-0012). Report dates and projections without judging
     schedules or interpreting lab values. */
  import { m } from '#lib/paraglide/messages.js';
  import { collapse, disclose, maskHeight } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, fadeOnly, isReducedMotion, motionDuration, EASE_OUT_SOFT_CSS } from '#lib/motion/tokens.ts';
  import { flushSync, onDestroy } from 'svelte';
  import { deleter } from '#lib/stores/attempt.svelte.ts';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import ConfirmDeleteSheet from '#lib/components/kit/ConfirmDeleteSheet.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import HostedRows from '#lib/components/HostedRows.svelte';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Segmented from '#lib/components/Segmented.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import RegimenEditorSheet from '#lib/components/RegimenEditorSheet.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { journal, liveList, liveListIn, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import DoseDaysGrid from './DoseDaysGrid.svelte';
  import { gapTo } from '#lib/data/vocabulary/hubLabels.ts';
  import {
    dateInputValueFromEpochDay,
    epochDayFromDateInputValue,
    epochDayFromDateInputValueOrToday,
    ongoingWindowRange
  } from '#lib/data/epochDay.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { readCare, CARE_DOSE_TOTAL_WINDOW_DAYS } from '#lib/data/careReads.ts';
  import { fmtAmountText, fmtDay, intlLocale } from '#lib/data/dates.ts';
  import { cycleTrackingVisible } from '#lib/data/cycleTracking.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { matchDoseRoute } from '#lib/data/doseSchedule.ts';
  import type { RegimenEpisode } from '#lib/data/types.ts';
  import { sameDrug } from '#lib/data/regimenEpisode.ts';
  import { ROUTE_OPTIONS, routeLabel } from '#lib/data/vocabulary/doseLabels.ts';
  import { stockRemainingLabel, stockRunOutLabel, stockOpenedWindowLine, stockSupplyLine } from '#lib/data/vocabulary/stockLabel.ts';
  import { costLine } from '#lib/data/vocabulary/costLabel.ts';
  import { cycleEventKindName } from '#lib/data/vocabulary/labels.ts';
  import CostField from '#lib/components/CostField.svelte';
  import { blankCostDraft, costDraftFrom, costDraftOk, costFromDraft, type CostDraft } from '#lib/components/costDraft.ts';
  import { deviceDefaultCurrency } from '#lib/data/cost.ts';
  import type { StockProjectionRow } from '#lib/data/journal/stock.ts';
  import { CLINICIAN_SUMMARY_SECTION_KEYS } from '#lib/data/journal/clinicianSummary.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';

  /* The readings that do not belong to one regimen (labs, stock, the summary) take
     role 1; the dose days grid gives each regimen its own stripe by index. */
  const AREA_ROLE = { readings: 1 };

  const today = $derived(currentDay());
  const dayLabel = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'short' });
  /* A day in the words line: its weekday too, because a dose day is a day somebody
     recognises as a day of their week, and short so last and next fit one line at 390. */
  const doseDay = (epochDay: number) => fmtDay(epochDay, { weekday: 'short', day: 'numeric', month: 'short' });
  /* How far a day is from today, in words, through `gapTo` (ADR-0067 allows a gap on an
     area's own screen). Never a grade: "3 days ago", not "3 days late". */
  const gapWords = (epochDay: number): string => {
    if (epochDay === today) return m.care_gap_today();
    if (epochDay === today - 1) return m.care_gap_yesterday();
    if (epochDay === today + 1) return m.care_gap_tomorrow();
    return epochDay < today ? m.care_gap_ago({ gap: gapTo(today, epochDay) }) : m.care_gap_in({ gap: gapTo(epochDay, today) });
  };
  const doseWhen = (epochDay: number) =>
    epochDay === today ? m.care_gap_today() : m.care_dose_when({ day: doseDay(epochDay), gap: gapWords(epochDay) });
  /* When a course began, with its year: it can be years back, and a weekday
     says nothing about a day that long ago. */
  const longDay = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });

  /* The link to cycle events is gated here: an active testosterone regimen or the explicit
     opt-in. The card waits for the episodes, so the row never arrives after the rows around
     it. */
  let episodesQuery = liveList((j) => j.regimen.getEpisodes());
  let cycleShown = $derived(cycleTrackingVisible(episodesQuery.rows, Date.now(), prefs.cycleTrackingChoice));
  /* The three most recent cycle events, drawn at the head of that link's card. */
  let cycleEventsQuery = liveList((j) => j.cycleEvents.getCycleEvents());
  let recentCycleEvents = $derived([...cycleEventsQuery.rows].sort((a, b) => b.epochDay - a.epochDay).slice(0, 3));

  let careQuery = liveQuery((j) => readCare(j, today));
  // A successful answer exists even when no medication has been recorded.
  let careRead = liveListIn(careQuery, (care) => [care]);
  let lanes = $derived(careQuery.value?.lanes ?? []);
  let latestLab = $derived(careQuery.value?.latestLab ?? null);
  let stock = $derived(careQuery.value?.stock ?? []);
  let stockExcludedDoses = $derived(careQuery.value?.stockExcludedDoses ?? 0);
  /* A regimen with nothing to draw (no schedule and no dose in the window) gets no row. */
  let doseRows = $derived(
    lanes
      .map((lane, role) => ({ id: lane.episode.id, drug: lane.episode.drug, days: lane.days, role }))
      .filter((row, i) => row.days.days.some((day) => day.kind !== null) || lanes[i].nextDoseEpochDay !== null)
  );
  const runOutFor = (drug: string) => lanes.find((lane) => sameDrug(lane.episode.drug, drug))?.runOut ?? null;

  /* The stock editor (Recorded, Opened, window), off Care rather than its
     own screen (ADR-0084) - the same shape the dose panel's own Log sheet
     has: one sheet, opened from a line that already states the fact it
     edits. Two ways in, both landing here: a lane's own stock line seeds the
     editor with the drug it is already naming, and the stock row below opens
     on the plain list so stock can still be tracked and added to with no
     regimen naming it. */
  const stockSwap = (_node: Element) => fadeOnly(crossfadeDuration());
  let stockBody: HTMLDivElement;

  function retireStockContent(node: HTMLElement) {
    if (node.classList.contains('is-leaving')) return;
    const scroll = node.closest<HTMLElement>('[data-sheet]')!.scrollTop;
    node.inert = true;
    node.classList.add('is-leaving');
    if (scroll) node.style.transform = `translateY(${-scroll}px)`;
  }

  let stockResize: AbortController | undefined;
  onDestroy(() => stockResize?.abort());

  // The sheet is bottom anchored and capped. Animate its visible height,
  // not the form's full height, while both bodies share its moving origin.
  async function editStock(editor: typeof stockEditor) {
    if (!stockSheetOpen || stockEditor === editor) {
      stockEditor = editor;
      return;
    }
    const sheet = stockBody.closest<HTMLElement>('[data-sheet]')!;
    const from = sheet.getBoundingClientRect().height;
    stockResize?.abort();
    sheet.style.height = '';
    // Exclude the old body before measuring; outrostart follows this flush.
    retireStockContent(stockBody.querySelector<HTMLElement>('.stock-content:not(.is-leaving)')!);
    stockEditor = editor;
    flushSync();
    if (isReducedMotion()) {
      sheet.focus({ preventScroll: true });
      return;
    }
    const controller = new AbortController();
    stockResize = controller;
    const travel = maskHeight(sheet, from, motionDuration('--dur-slow'), {
      signal: controller.signal,
      easing: EASE_OUT_SOFT_CSS
    });
    sheet.style.height = `${from}px`;
    sheet.focus({ preventScroll: true });
    await travel;
    if (stockResize === controller) {
      sheet.style.height = '';
      stockResize = undefined;
    }
  }

  let stockSavedId = $state<string | null>(null);
  // Measure the saved list after the live read, rather than its empty notice.
  $effect(() => {
    if (stockSavedId && !careQuery.running && !careQuery.failed && stock.some((row) => row.entry.id === stockSavedId)) {
      stockSavedId = null;
      queueMicrotask(() => { void editStock(null); });
    }
  });

  let stockSheetOpen = $state(false);
  let stockEditor = $state<{
    id?: string;
    drug: string;
    quantity: string;
    unit: string;
    dosesPerUnit: string;
    leadTimeDays: string;
    recordedDate: string;
    openedDate: string;
    windowMode: 'days' | 'end';
    windowDays: string;
    windowEndDate: string;
    expiryDate: string;
    pharmacyNote: string;
    cost: CostDraft;
  } | null>(null);

  const STOCK_WINDOW_MODES = [
    { value: 'days', label: m.stock_window_mode_days() },
    { value: 'end', label: m.stock_window_mode_end() }
  ];

  /* Structural rather than `StockProjectionRow` itself: a `depletingStocks`
     row carries the same `entry` but not that type's own
     `reorderByEpochDay` - and nothing here reads that field anyway, only the
     entry it is editing. */
  function stockEditorFromRow(row: { entry: StockProjectionRow['entry'] }): typeof stockEditor {
    return {
      id: row.entry.id,
      drug: row.entry.drug,
      quantity: fmtAmountText(row.entry.quantity),
      unit: row.entry.unit,
      dosesPerUnit: row.entry.dosesPerUnit === null ? '' : fmtAmountText(row.entry.dosesPerUnit),
      leadTimeDays: row.entry.leadTimeDays === null ? '' : String(row.entry.leadTimeDays),
      recordedDate: dateInputValueFromEpochDay(row.entry.recordedEpochDay),
      openedDate: row.entry.openedEpochDay === null ? '' : dateInputValueFromEpochDay(row.entry.openedEpochDay),
      windowMode: row.entry.inUseEndEpochDay !== null ? 'end' : 'days',
      windowDays: row.entry.inUseWindowDays === null ? '' : String(row.entry.inUseWindowDays),
      windowEndDate: row.entry.inUseEndEpochDay === null ? '' : dateInputValueFromEpochDay(row.entry.inUseEndEpochDay),
      expiryDate: row.entry.expiryEpochDay === null ? '' : dateInputValueFromEpochDay(row.entry.expiryEpochDay),
      pharmacyNote: row.entry.pharmacyNote ?? '',
      cost: costDraftFrom(row.entry.cost, deviceDefaultCurrency(), intlLocale())
    };
  }

  function newStockEditor(drug = ''): typeof stockEditor {
    return {
      drug,
      quantity: '',
      unit: '',
      dosesPerUnit: '',
      leadTimeDays: '',
      recordedDate: dateInputValueFromEpochDay(today),
      openedDate: '',
      windowMode: 'days',
      windowDays: '',
      windowEndDate: '',
      expiryDate: '',
      pharmacyNote: '',
      cost: blankCostDraft(deviceDefaultCurrency())
    };
  }

  /** Opened from a lane's own stock line or its run-out mark: goes straight
      to that drug's entry, or to a blank one seeded with its name, rather
      than through the list - the line already named the one thing to edit. */
  function openStockLine(drug: string) {
    const row = runOutFor(drug);
    stockEditor = row ? stockEditorFromRow(row) : newStockEditor(drug);
    stockSheetOpen = true;
  }

  /** Opened from the stock row below: the plain list, since that entry point
      names no drug of its own to jump straight to. */
  function openStockList() {
    stockEditor = null;
    stockSheetOpen = true;
  }

  function closeStockSheet() {
    stockSavedId = null;
    stockSheetOpen = false;
    stockEditor = null;
  }

  async function saveStockEntry() {
    if (!stockEditor) return;
    const editor = stockEditor;
    const quantity = parseDecimal(stockEditor.quantity);
    const drug = stockEditor.drug.trim();
    const unit = stockEditor.unit.trim();
    const perUnit = parseDecimal(stockEditor.dosesPerUnit);
    const perUnitTyped = stockEditor.dosesPerUnit.trim() !== '';
    if (isNaN(quantity) || !drug || !unit || !costDraftOk(stockEditor.cost) || (perUnitTyped && isNaN(perUnit))) return;

    /* Blank, or anything not above zero, is read as nothing typed, one dose
       per unit. A fraction is allowed: 0.5 is two pills to a dose. */
    const dosesPerUnit = perUnitTyped && perUnit > 0 ? perUnit : null;
    const leadTime = parseInt(stockEditor.leadTimeDays, 10);
    const leadTimeDays = isNaN(leadTime) ? null : leadTime;
    const openedEpochDay = stockEditor.openedDate ? epochDayFromDateInputValue(stockEditor.openedDate) : null;
    const days = parseInt(stockEditor.windowDays, 10);
    const inUseWindowDays = openedEpochDay !== null && stockEditor.windowMode === 'days' && !isNaN(days) ? days : null;
    const inUseEndEpochDay =
      openedEpochDay !== null && stockEditor.windowMode === 'end' && stockEditor.windowEndDate
        ? epochDayFromDateInputValue(stockEditor.windowEndDate)
        : null;

    const id = await journal.stock.upsertEntry({
      id: stockEditor.id,
      drug,
      quantity,
      unit,
      dosesPerUnit,
      recordedEpochDay: epochDayFromDateInputValueOrToday(stockEditor.recordedDate),
      leadTimeDays,
      openedEpochDay,
      inUseWindowDays,
      inUseEndEpochDay,
      expiryEpochDay: stockEditor.expiryDate ? epochDayFromDateInputValue(stockEditor.expiryDate) : null,
      pharmacyNote: stockEditor.pharmacyNote,
      cost: costFromDraft(stockEditor.cost)
    });
    if (stockEditor === editor) stockSavedId = id;
  }

  /* Stopping tracking takes the automatic run-out reminder with it, so it asks first, over
     the editor, and says it happened. Named by the saved drug rather than the draft, which
     may already have been retyped. */
  let stockDeleteTarget = $state<{ id: string; drug: string } | null>(null);

  function askToDeleteStock() {
    if (!stockEditor?.id) return;
    const id = stockEditor.id;
    stockDeleteTarget = { id, drug: stock.find((row) => row.entry.id === id)?.entry.drug ?? stockEditor.drug };
  }

  const stockRemoving = deleter();
  async function deleteStockEntry() {
    const target = stockDeleteTarget;
    if (!target) return;
    let deletion: UndoableDelete | undefined;
    if (!(await stockRemoving.run(async () => { deletion = await undoable((j) => j.stock.deleteEntry(target.id)); }))) return;
    stockDeleteTarget = null;
    /* The whole sheet goes, rather than swapping the editor for the list
       inside it: that swap resized the open sheet in one frame. The editor
       stays as it was while the sheet slides away; the next opening sets
       its own. */
    stockSheetOpen = false;
    offerUndo(deletion!, m.stock_deleted({ drug: target.drug }));
  }

  /* The lane a spine mark was tapped from, for one return: written as a
       mark leaves, read once here - and, when the trip came in through a
       link rather than history-back, from the episode UUID the dose and lab
       screens' own back hrefs carry. The highlight answers "which lane did
       I come back to" and is gone the next time Care opens for another
       reason; the scroll position itself is scroll-region.ts's, which is
       what puts that lane in view. */
  let sourceLane = $state(takeSourceLane() ?? careEpisodeId(page.url));
  /* An address from before Care carried episode ids named the lane by its
     drug; it reached here in memory (journalTextParams.ts) and becomes the
     episode it names, in the highlight and in the address. The address is
     read first: an in-app arrival is cleaned after this screen has mounted,
     and that replacement is what brings the name here. */
  $effect(() => {
    const url = new URL(page.url.href);
    if (sourceLane !== null || careQuery.value === undefined) return;
    const legacyDrug = takeLegacyCareDrug();
    const lane = legacyDrug === null ? undefined : lanes.find((lane) => sameDrug(lane.episode.drug, legacyDrug));
    if (!lane) return;
    sourceLane = lane.episode.id;
    url.searchParams.set('episode', lane.episode.id);
    void replaceRoute(url, { reset: false });
  });

  /** A medication block's own address on this screen. The episode's id rather than its
      drug: a drug name is free text and a fragment is not. */
  const blockAnchor = (episodeId: string) => `care-med-${episodeId}`;

  let regimenSheet: ReturnType<typeof RegimenEditorSheet>;

  /** Where to log this lane's next dose: the same sheet the dose panel on
      Today opens (`/care/doses?add=1`), seeded with the drug whose block the
      button sits in, so a person on three regimens does not land in a picker
      to say what the button already knew. */
  const logHref = (episodeId: string) => `/care/doses?add=1&episode=${encodeURIComponent(episodeId)}`;

  /** The last dose itself, on the dose log. The record id travels twice, as `?dose=` and as
      the hash, which the dose log's scroll consumes once it has scrolled. */
  const lastDoseHref = (episodeId: string, epochDay: number, doseId: string | null) => {
    const params = new URLSearchParams({ date: String(epochDay), episode: episodeId });
    if (doseId) params.set('dose', doseId);
    return `/care/doses?${params.toString()}${doseId ? `#${doseId}` : ''}`;
  };
  /** The Schedule tab on the first of the days that passed with nothing logged, where each
      such day is a row that opens the dose editor. */
  const passedHref = (episodeId: string, epochDay: number) =>
    `/care/doses?${new URLSearchParams({ view: 'schedule', episode: episodeId, date: String(epochDay) }).toString()}`;
  /** The days in the grid's window whose slot passed with nothing logged, said as days and
      never as missed doses. Two are named; from three on they are counted. */
  const nothingLogged = (days: readonly number[]): string => {
    const dayMonth = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'short' });
    if (days.length === 1) return m.care_nothing_logged_on({ days: dayMonth(days[0]) });
    if (days.length === 2) {
      return m.care_nothing_logged_on({ days: m.care_two_days({ first: fmtDay(days[0], { day: 'numeric' }), second: dayMonth(days[1]) }) });
    }
    return m.care_nothing_logged_since({ count: m.n_days({ count: days.length }), day: doseDay(days[0]) });
  };
  /* The words crossfade in place when a dose changes them. Both halves start together on one
     duration and one curve, so the old and the new always add up to the whole line and it
     is never empty for a frame. */
  const wordsFade = (_node: Element) => fadeOnly(isReducedMotion() ? crossfadeDuration() : 180);

  /** The drug and its ester, unless the drug's own name already carries it -
      "Estradiol valerate · valerate" is what naming both unconditionally
      produces, and the fixture's own drug names are written that way. Both
      fields are free text, so this is a comparison of what the person wrote
      rather than of two vocabularies. */
  const blockName = (episode: RegimenEpisode) => {
    const ester = episode.ester?.trim();
    if (!ester || episode.drug.toLowerCase().includes(ester.toLowerCase())) return episode.drug;
    return `${episode.drug} · ${ester}`;
  };

  /* The route as one of the six keys, off the episode's own free-text words
     (doseSchedule.ts's matchDoseRoute, the same read the dose editor makes
     of the same field). Null where the words name no route or two, in which
     case the block states the dose and leaves the route unsaid rather than
     guessing at one. */
  const blockRoute = (episode: RegimenEpisode) => {
    const route = matchDoseRoute(episode.route, ROUTE_OPTIONS);
    return route === null ? null : routeLabel(route);
  };

  /* What the clinician summary would print if it were opened now: its own
     default range and the sections it has (the screen's own
     `ongoingWindowRange(today, 90)` and every registered section, which is
     what `EVERY_CLINICIAN_SUMMARY_SECTION` turns them all on for). Read from
     the same two modules the summary screen reads, so the row cannot drift
     from what tapping it opens. */
  let summaryRange = $derived(ongoingWindowRange(today, 90));
  let summaryReading = $derived(
    m.care_row_summary({
      start: fmtDay(summaryRange.start, { day: 'numeric', month: 'long' }),
      sections: m.clinician_summary_settings_sections({ count: CLINICIAN_SUMMARY_SECTION_KEYS.length })
    })
  );

  /** The stock the lanes above do not already name, soonest first.

      The stock row exists for the one entry point that asks for no regimen
      to be running first (ADR-0084): a drawer with a drug in it nobody has
      a regimen row for, and the only way to add a first count at all. A
      lane states its own stock on its block, so this row would otherwise be
      the same sentence a second time - it draws only what no lane covers,
      and the list behind it is still the whole drawer. */
  let unlanedStock = $derived(
    stock.filter((row) => !lanes.some((lane) => sameDrug(lane.episode.drug, row.entry.drug)))
  );

</script>

<div class="screen">
  <ScreenHeader title={m.care_title()} back="/more" screen="care">
    <!-- The way to a new regimen from Care whatever is running: with none,
         nothing else on this screen leads there. -->
    {#snippet actions()}
      <button class="icon-btn press" data-care-add-regimen aria-label={m.add_a_regimen_episode()} onclick={() => regimenSheet.open(null)}>
        <Icon name="plus" size={22} />
      </button>
    {/snippet}
  </ScreenHeader>

  <ReadGate read={careRead} variant="block" count={1}>
    {#snippet empty()}{/snippet}
    {#snippet rows()}
  {#if doseRows.length > 0}
    <div transition:disclose={{ skip: !!navigating.to }}>
      <DoseDaysGrid rows={doseRows} {today} />
    </div>
  {/if}

  <!-- Show running regimens even when the grid has no row for them. Wait for
       all of Care's reads before drawing the blocks so they do not displace the skeleton. -->
    {#each lanes as lane (lane.episode.id)}
      {@const route = blockRoute(lane.episode)}
      <!-- `tabindex="-1"` so a fragment naming this block lands focus here and not
           only the scroll: a fragment lands on a focusable target or on nothing.
           The block a dose or schedule link was followed from is highlighted on the
           way back. -->
      <div
        class="care-regimen-block"
        class:is-source-lane={sourceLane !== null && lane.episode.id === sourceLane}
        id={blockAnchor(lane.episode.id)}
        tabindex="-1"
        data-care-regimen-block={lane.episode.drug}
      >
        <!-- Opens this episode's own editor over Care: the same sheet the regimen screen
             opens, without the trip to that screen to tap the episode a second time. -->
        <button type="button" class="care-regimen" data-care-regimen={lane.episode.drug} onclick={() => regimenSheet.open(lane.episode)}>
          <span class="care-regimen-lines">
            <span class="care-regimen-drug">{blockName(lane.episode)}</span>
            <span class="care-regimen-detail"
              >{route === null
                ? m.care_regimen_dose({ dose: fmtAmountText(lane.episode.dose), unit: lane.episode.doseUnit })
                : m.care_regimen_dose_route({
                    dose: fmtAmountText(lane.episode.dose),
                    unit: lane.episode.doseUnit,
                    route: route.charAt(0).toLowerCase() + route.slice(1)
                  })}</span
            >
            <span class="care-regimen-detail" data-care-regimen-since>{m.care_regimen_since({ date: longDay(lane.takingSinceEpochDay) })}</span>
          </span>
          <Icon name="chevronRight" size={22} cls="care-regimen-go" />
        </button>
        <!-- The two days, in words: the grid above shows where they fall and this says
             which days they are. Each one is the way to its record: the last dose opens
             that dose, the next one logs it. The words crossfade in fixed boxes, so a dose
             logged while Care is open moves nothing below. -->
        {#if lane.lastDoseEpochDay !== null || lane.nextDoseEpochDay !== null}
          {@const lastWhen = lane.lastDoseEpochDay === null ? null : doseWhen(lane.lastDoseEpochDay)}
          {@const nextWhen = lane.nextDoseEpochDay === null ? null : doseWhen(lane.nextDoseEpochDay)}
          <p class="care-regimen-days" data-care-regimen-days>
            {#if lane.lastDoseEpochDay !== null && lastWhen !== null}
              <a
                class="care-day"
                data-care-last-dose
                href={lastDoseHref(lane.episode.id, lane.lastDoseEpochDay, lane.lastDoseId)}
                onclick={() => rememberSourceLane(lane.episode.id)}
              >
                <span class="care-day-what">{m.care_mark_last_dose()}</span>
                <span class="care-day-when">{#key lastWhen}<span transition:wordsFade>{lastWhen}</span>{/key}</span>
              </a>
            {/if}
            {#if nextWhen !== null}
              <a class="care-day" data-care-next-dose href={logHref(lane.episode.id)} onclick={() => rememberSourceLane(lane.episode.id)}>
                <span class="care-day-what">{m.care_mark_next_dose()}</span>
                <span class="care-day-when">{#key nextWhen}<span transition:wordsFade>{nextWhen}</span>{/key}</span>
              </a>
            {/if}
          </p>
        {/if}
        {#if lane.days.passedDays.length > 0}
          <div transition:collapse>
            <a
              class="care-regimen-nothing"
              data-care-nothing-logged
              href={passedHref(lane.episode.id, lane.days.passedDays[0])}
              onclick={() => rememberSourceLane(lane.episode.id)}
            >{nothingLogged(lane.days.passedDays)}</a>
          </div>
        {/if}
        <!-- The whole of /settings/exposure's one useful row, (ADR-0084): a fact with its
             unit and window, no comparison, no picker. -->
        {#each lane.doseTotals as total (`${total.drug}-${total.route}-${total.doseUnit}`)}
          {@const label = routeLabel(total.route)}
          <p class="care-regimen-total" data-care-regimen-total>
            {m.care_regimen_dose_total({
              total: String(total.total),
              unit: total.doseUnit,
              /* RouteLabel() is capitalised everywhere else it's used - a standalone label
                 or table cell - but this is the one place it sits mid-sentence. */
              route: label.charAt(0).toLowerCase() + label.slice(1),
              days: String(CARE_DOSE_TOTAL_WINDOW_DAYS)
            })}
          </p>
        {/each}
        {#if lane.runOut}
          {@const runOutReading = stockRunOutLabel(lane.runOut.projection, today)}
          <!-- The stock editor's whole screen, folded into a sheet off this
               line (ADR-0084) - the same fact the lane's runOut mark states
               as a date on the axis, stated here as a sentence. -->
          <button
            type="button"
            class="care-regimen-stock"
            data-care-regimen-stock
            onclick={() => openStockLine(lane.episode.drug)}
          >
            <span class="care-regimen-stock-text">
              {stockRemainingLabel(lane.runOut.projection.remaining, lane.runOut.entry.unit)} · {runOutReading.text}{#if lane.runOut.actionableEpochDay !== lane.runOut.projection.runOutEpochDay}
                · {m.care_mark_reorder_by()} {dayLabel(lane.runOut.actionableEpochDay)}{/if}
            </span>
            <Icon name="chevronRight" size={20} cls="care-regimen-go" />
          </button>
        {/if}
        <!-- The same sheet Today's dose panel opens, seeded with this
             block's own drug: a person on three regimens has already said
             which one by pressing this button rather than the one two
             blocks down. -->
        <a class="btn btn-soft btn-block press care-regimen-log" data-care-log={lane.episode.drug} href={logHref(lane.episode.id)} onclick={() => rememberSourceLane(lane.episode.id)}>
          <Icon name="plus" size={18} /> <span>{m.log_a_dose()}</span>
        </a>
      </div>
    {/each}

  <SectionHeading text={m.care_group_labs_stock()} />
  <ListCard role={roleAt(activeFlag.roles, AREA_ROLE.readings)}>
    <!-- Each row gives the analyte, result in its recorded unit (ADR-0026)
         and the day it was drawn. The rail marks that day with a guide. -->
    <ListRow
      key="labs"
      icon="flask"
      title={m.lab_results()}
      subtitle={latestLab &&
        `${m.care_row_labs({
          analyte: latestLab.analyte,
          value: String(latestLab.value),
          unit: latestLab.unit,
          when: dayLabel(latestLab.epochDay)
        })} · ${gapWords(latestLab.epochDay)}`}
      href="/care/labs"
    />
    {#if unlanedStock.length > 0}
      <!-- Only what no lane above already states (ADR-0084 kept this row for
           the entry point that asks for no regimen to be running first: a
           drug in the drawer with no regimen row, and the only way to add a
           first count at all). -->
      <ListRow
        key="stock"
        icon="package"
        title={m.stock_title()}
        subtitle={m.care_row_stock({
          drug: unlanedStock[0].entry.drug,
          left: stockRemainingLabel(unlanedStock[0].projection.remaining, unlanedStock[0].entry.unit)
        })}
        onclick={openStockList}
      />
    {:else if stock.length === 0}
      <ListRow key="stock" icon="package" title={m.stock_title()} subtitle={m.care_row_stock_none()} onclick={openStockList} />
    {/if}
    <!-- The summary is an export over these readings, not one of its own, so it joins the
         card that already reads them. Written by hand rather than through HostedRows - that
         registry is for an *area* moved off the hub, and the summary fronts no area
         (`hubRows.ts` never gave it one). It states the range and the section count it
         would print by default, read off the same two modules its own screen reads them
         from. -->
    <ListRow
      key="clinician-summary"
      icon="share"
      title={m.clinician_summary_title()}
      subtitle={summaryReading}
      href="/health/clinician-summary"
    />
  </ListCard>

  <!-- A link to the cycle log, only behind `cycleTrackingVisible`, with the last three
       events under it. The module itself is on the More hub, in Health. The events are
       static rows (the shape regimen's pause rows use): they name nothing to press, and the
       link row heading them is the way in. No icon disc on them, since a disc is what marks
       a row as one to press, and the cycle screen has no address for one event to link them
       to. They sit in the link's own reserve, so the card waits for their read and arrives
       whole. -->
  <HostedRows
    host="care"
    keys={cycleShown ? ['cycle-events'] : []}
    ready={!episodesQuery.loading && (!cycleShown || !cycleEventsQuery.loading)}
    card
    role={roleAt(activeFlag.roles, AREA_ROLE.readings)}
  >
    {#snippet after()}
      {#each recentCycleEvents as event (event.id)}
        <div class="kit-row is-static" data-cycle-event={event.id}>
          <span class="kit-row-text">
            <span class="kit-row-title">{cycleEventKindName(event.kind)}</span>
            <span class="kit-row-sub">{longDay(event.epochDay)}</span>
          </span>
        </div>
      {/each}
    {/snippet}
  </HostedRows>
    {/snippet}
  </ReadGate>

  <!-- The stock editor, off Care rather than its own screen (ADR-0084): one
       sheet, two shapes inside it depending on how it was opened. Landing
       on `stockEditor` (a lane's own line, or a row tapped below) goes
       straight to that drug's fields, the dose panel's own Log sheet's
       shape; landing on the plain list (the stock row) is what
       /settings/stock's whole screen used to be, moved in whole rather than
       thinned out, since deleting a screen cannot also delete the only way
       to track a second drug's stock or add a first one. -->
  <Sheet
    open={stockSheetOpen}
    title={stockEditor ? (stockEditor.id ? m.stock_edit_sheet() : m.stock_new_sheet()) : m.stock_title()}
    onClose={closeStockSheet}
  >
    <div class="stock-body" bind:this={stockBody}>
    {#if stockEditor}
      <div class="stock-content" transition:stockSwap onoutrostart={(event) => retireStockContent(event.currentTarget)}>
      <Field label={m.drug_label()} id="care-stock-drug">
        {#snippet children(id)}
          <input autocomplete={journalTextAutocomplete()} class="input" {id} name="stock-drug" placeholder={m.stock_drug_placeholder()} bind:value={stockEditor!.drug} />
        {/snippet}
      </Field>
      <div class="cd-endpoints">
        <Field label={m.stock_quantity_label()} id="care-stock-quantity">
          {#snippet children(id)}
            <input
              class="input"
              type="text"
              autocomplete={journalTextAutocomplete()}
              {id}
              name="stock-quantity"
              placeholder={m.stock_quantity_placeholder()}
              inputmode="decimal"
              aria-invalid={stockEditor!.quantity.trim() !== '' && !Number.isFinite(parseDecimal(stockEditor!.quantity))}
              bind:value={stockEditor!.quantity}
            />
          {/snippet}
        </Field>
        <Field label={m.unit_label()} id="care-stock-unit">
          {#snippet children(id)}
            <input autocomplete={journalTextAutocomplete()} class="input" {id} name="stock-unit" placeholder={m.stock_unit_placeholder()} bind:value={stockEditor!.unit} />
          {/snippet}
        </Field>
      </div>
      <Field label={m.stock_doses_per_unit_label()} id="care-stock-doses-per-unit">
        {#snippet children(id)}
          <input
            class="input"
            type="text"
            autocomplete={journalTextAutocomplete()}
            {id}
            name="stock-doses-per-unit"
            placeholder={m.stock_doses_per_unit_placeholder()}
            inputmode="decimal"
            aria-invalid={stockEditor!.dosesPerUnit.trim() !== '' && !Number.isFinite(parseDecimal(stockEditor!.dosesPerUnit))}
            bind:value={stockEditor!.dosesPerUnit}
          />
        {/snippet}
      </Field>
      <p class="muted small" style="margin:calc(-1 * var(--space-2)) 0 var(--space-3)">{m.stock_doses_per_unit_hint()}</p>
      <Field label={m.stock_lead_time_label()} id="care-stock-lead-time">
        {#snippet children(id)}
          <input
            class="input"
            type="number"
            {id}
            name="stock-lead-time"
            placeholder={m.stock_lead_time_placeholder()}
            inputmode="numeric"
            bind:value={stockEditor!.leadTimeDays}
          />
        {/snippet}
      </Field>
      <p class="muted small" style="margin:calc(-1 * var(--space-2)) 0 var(--space-3)">{m.stock_lead_time_hint()}</p>
      <Field label={m.stock_date_label()} id="care-stock-date">
        {#snippet children(id)}
          <DatePicker name="stock-date" bind:value={stockEditor!.recordedDate} {id} />
        {/snippet}
      </Field>
      <Field label={m.stock_opened_label()} id="care-stock-opened">
        {#snippet children(id)}
          <DatePicker name="stock-opened" bind:value={stockEditor!.openedDate} {id} />
        {/snippet}
      </Field>
      {#if stockEditor.openedDate}
        <Field label={m.stock_window_legend()} legend>
          {#snippet children()}
            <Segmented
              name={m.stock_window_legend()}
              options={STOCK_WINDOW_MODES}
              value={stockEditor!.windowMode}
              onChange={(v) => (stockEditor!.windowMode = v as 'days' | 'end')}
            />
          {/snippet}
        </Field>
        {#if stockEditor.windowMode === 'days'}
          <Field label={m.stock_window_days_label()} id="care-stock-window-days">
            {#snippet children(id)}
              <input
                class="input"
                type="number"
                {id}
                name="stock-window-days"
                placeholder={m.stock_window_days_placeholder()}
                inputmode="numeric"
                bind:value={stockEditor!.windowDays}
              />
            {/snippet}
          </Field>
        {:else}
          <Field label={m.end_date_label()} id="care-stock-window-end">
            {#snippet children(id)}
              <DatePicker name="stock-window-end" bind:value={stockEditor!.windowEndDate} {id} />
            {/snippet}
          </Field>
        {/if}
      {/if}

      <Field label={m.stock_expiry_label()} id="care-stock-expiry">
        {#snippet children(id)}
          <DatePicker name="stock-expiry" bind:value={stockEditor!.expiryDate} {id} />
        {/snippet}
      </Field>
      <Field label={m.stock_pharmacy_note_label()} id="care-stock-pharmacy-note">
        {#snippet children(id)}
          <input autocomplete={journalTextAutocomplete()} class="input" {id} name="stock-pharmacy-note" placeholder={m.stock_pharmacy_note_placeholder()} bind:value={stockEditor!.pharmacyNote} />
        {/snippet}
      </Field>
      <CostField id="care-stock-cost" bind:draft={stockEditor!.cost} />

      <div class="stack-3">
        <button class="btn btn-primary" data-save-stock onclick={saveStockEntry}><span>{m.stock_save()}</span></button>
        {#if stockEditor.id}
          <button class="btn btn-ghost" data-delete-stock onclick={askToDeleteStock}>
            <span>{m.stock_delete_action({ drug: stockEditor.drug })}</span>
          </button>
        {/if}
      </div>
      </div>
    {:else}
      <div class="stock-content" transition:stockSwap onoutrostart={(event) => retireStockContent(event.currentTarget)}>
      {#if stock.length}
        <ListCard role={roleAt(activeFlag.roles, AREA_ROLE.readings)}>
          {#each stock as row (row.entry.id)}
            {@const rowRunOut = stockRunOutLabel(row.projection, today)}
            <div class="rows-divide" transition:collapse>
              <ListRow
                key={row.entry.id}
                data-stock={row.entry.id}
                title={row.entry.drug}
                subtitle={[
                  stockRemainingLabel(row.projection.remaining, row.entry.unit),
                  m.stock_recorded({
                    date: fmtDay(row.entry.recordedEpochDay, { day: 'numeric', month: 'short', year: 'numeric' })
                  }),
                  rowRunOut.text,
                  stockOpenedWindowLine(row.entry, today),
                  stockSupplyLine(row.entry, today),
                  costLine(row.entry.cost)
                ]}
                onclick={() => editStock(stockEditorFromRow(row))}
              >
                {#snippet leading()}
                  <span class="kit-row-ico" class:is-warn={rowRunOut.warn}>
                    <Icon name="package" size={22} />
                  </span>
                {/snippet}
              </ListRow>
            </div>
          {/each}
        </ListCard>
        {#if stockExcludedDoses > 0}
          <p class="muted small" style="margin-top:var(--space-3)">
            {m.stock_excluded_note({ count: String(stockExcludedDoses) })}
          </p>
        {/if}
        <button
          type="button"
          class="btn btn-soft btn-block press"
          data-add-stock
          style="margin-top:var(--space-3)"
          onclick={() => editStock(newStockEditor())}
        >
          <Icon name="plus" size={18} /> <span>{m.stock_add_aria()}</span>
        </button>
      {:else}
        <Notice
          icon="package"
          key="care-stock-empty"
          role={roleAt(activeFlag.roles, AREA_ROLE.readings)}
          title={m.stock_empty_title()}
          text={m.stock_empty_body()}
          action={{ label: m.stock_empty_action(), primary: true, onclick: () => editStock(newStockEditor()) }}
        />
      {/if}
      </div>
    {/if}
    </div>
  </Sheet>

  <ConfirmDeleteSheet
    open={stockDeleteTarget !== null}
    title={stockDeleteTarget ? m.stock_delete_action({ drug: stockDeleteTarget.drug }) : ''}
    question={stockDeleteTarget ? m.stock_delete_q({ drug: stockDeleteTarget.drug }) : ''}
    hint={m.stock_delete_hint()}
    confirmLabel={m.stock_delete_confirm()}
    cancelLabel={m.keep_it()}
    confirmAttrs={{ 'data-confirm-delete-stock': '' }}
    onConfirm={deleteStockEntry}
    onCancel={() => { stockDeleteTarget = null; stockRemoving.dismiss(); }}
    busy={stockRemoving.busy}
    failed={stockRemoving.failed}
  />

  <RegimenEditorSheet bind:this={regimenSheet} allEpisodesLink />
</div>

<style>
  .stock-body {
    position: relative;
    display: grid;
    grid-template-rows: max-content;
  }

  .stock-content {
    grid-area: 1 / 1;
    min-width: 0;
  }

  .stock-content:global(.is-leaving) {
    position: absolute;
    width: 100%;
  }

  .stock-content > :global(* + *) {
    margin-top: var(--space-4);
  }

  /* Name the regimen beneath the rail. Keep a row's touch target and
     press feedback, with no extra card around it. */
  .care-regimen {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) 0;
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  /* Also the block a lane's name jumps to: enough room over it that the
     drug's name is not against the top of the scroll region, and no focus
     ring around a whole block that only took focus to be read out. */
  .care-regimen-block {
    margin-bottom: var(--space-3);
    scroll-margin-top: var(--space-5);
  }
  .care-regimen-block:focus {
    outline: none;
  }
  .care-regimen-lines {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  /* The same chevron a ListRow ends with, at the same size: this is not a
     row in a card, but it is a destination, and a destination that looks
     like a heading is a heading. */
  .care-regimen :global(.care-regimen-go) {
    flex: 0 0 auto;
    color: var(--text-2);
  }

  .care-regimen-drug {
    font-family: var(--font-display);
    font-size: var(--text-lg);
    font-weight: var(--weight-display);
  }
  .care-regimen-detail {
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  /* Last dose and next dose on one line, pinned to its two ends; on a phone the pair
     wraps, last above next. */
  .care-regimen-days {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 var(--space-4);
    margin: 0;
    padding: var(--space-1) 0;
    font-size: var(--text-sm);
    border-top: 1px solid var(--hairline);
  }
  .care-day {
    display: inline-flex;
    align-items: center;
    gap: 0.35em;
    min-height: var(--touch-target);
    color: inherit;
    text-decoration: none;
  }
  .care-day-what {
    color: var(--text-2);
  }
  /* Old and new words share one grid cell while they crossfade. */
  .care-day-when {
    display: inline-grid;
    font-weight: var(--weight-medium);
  }
  .care-day-when > :global(span) {
    grid-area: 1 / 1;
  }
  .care-regimen-nothing {
    display: flex;
    align-items: center;
    min-height: var(--touch-target);
    font-size: var(--text-sm);
    color: var(--text-2);
    text-decoration: none;
  }
  /* The block a dose or schedule link was followed from, on the way back. */
  .care-regimen-block.is-source-lane {
    background: var(--surface-2);
    border-radius: var(--r-block);
  }

  /* The dose total (ADR-0084's "a fact with its unit and window, no
     comparison"): plain text, since there is nothing here to tap through
     to any more. */
  .care-regimen-total {
    margin: 0;
    padding: var(--space-2) 0;
    font-size: var(--text-sm);
    color: var(--text-2);
    border-top: 1px solid var(--hairline);
  }

  /* The stock line: a row's own touch target and press, same as the
     regimen link above it, but a button rather than an anchor - it opens
     the sheet in place instead of navigating (ADR-0084). */
  .care-regimen-stock {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) 0;
    border: 0;
    border-top: 1px solid var(--hairline);
    background: none;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  /* Full-strength text and a bit more weight than the total line above it
     (--text-2 there): a design review flagged the two as indistinguishable
     plain text with only the chevron - easy to miss - to tell "a fact" from
     "a control" apart. */
  .care-regimen-stock-text {
    flex: 1;
    min-width: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  /* The one action a block carries, at the foot of the facts it states. */
  .care-regimen-log {
    margin-top: var(--space-3);
    text-decoration: none;
  }

  /* The warn signal on the stock sheet's list, the same disc every other
     stock reading in the app uses (ADR-0046) - copied per page rather than
     shared, the same way doses/+page.svelte and the old /settings/stock
     each carried their own copy of it. */
  .kit-row-ico.is-warn {
    background: var(--warn-soft);
    color: var(--on-warn-soft);
    border-color: transparent;
  }

</style>
