<script lang="ts">
  /* Your numbers, your trend, on the surface and chart kits.

     The first thing on the screen was a card of unit preferences - a
     heading, an explanation and one select per analyte - so a screen about
     lab results opened on a settings form. It is a sheet off the header
     now, beside the import control, which is where every other feature
     screen keeps the thing it configures rather than the thing it shows.

     The charts are the kit's area chart. What that changes beyond the
     drawing is how an exact number is read: tapping a dot used to open a
     panel under the line that stayed until it was dismissed, and dragging
     across the plot now names each reading as the finger passes it. The
     draw's context - the timing figure and the lab - rides on the scrub's
     own label, so it is still the same three facts as before. */
  import { undoable } from '#lib/stores/deleteUndo.ts';
  import AmountInput from '#lib/components/AmountInput.svelte';
  import { page } from '$app/state';
  import { m } from '#lib/paraglide/messages.js';
  import { hashRowId, scrollToHash } from '#lib/navigation/scroll-region.ts';
  import { careLaneReturnHref, withSourceReturn } from '#lib/navigation/sourceRecord.ts';
  import { activeEpisodesAt } from '#lib/data/regimenEpisode.ts';
  import { replaceRoute } from '#lib/navigation/smart-back.ts';
  import SourceRecordHandoff from '#lib/components/SourceRecordHandoff.svelte';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import ProviderField from '#lib/components/ProviderField.svelte';
  import TimePicker from '#lib/components/TimePicker.svelte';
  import { journal, liveList, liveQuery, type LiveList } from '#lib/data/live/journal.svelte.ts';
  import type { LabSeries } from '#lib/data/journal/labs.ts';
  import { paddedSeries } from '#lib/charts/geometry.ts';
  import { annotationSpan, narrowAnnotations, type ChartAnnotation } from '#lib/charts/annotations.ts';
  import { seriesComparability } from '#lib/data/labTiming.ts';
  import { comparabilityLabels, labTimingLabel } from '#lib/data/vocabulary/labContextLabel.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { createOcrMachine, type OcrMachineState, type OcrSaver, type OcrSource } from '#lib/data/labs/ocr-machine.ts';
  import { ALLOWED_PREFERRED_UNITS, PREFERRED_UNIT_ANALYTES, preferredUnitForAnalyte, normalizeUnit, type PreferredUnitAnalyte } from '#lib/data/labs/units.ts';
  import { defaultUnitForAnalyte, nextUnitAfterAnalyteChange } from '#lib/data/labs/preferred-units.ts';
  import { platformImageSource, tesseractOcrRecognizer } from '#lib/data/labs/ocr-adapters.ts';
  import { DOCUMENT_SIZE_CEILING } from '#lib/data/documents/limits.ts';
  import { cachePdfRenderer } from '#lib/data/documents/pdf.ts';
  import { LAB_PDF_MAX_PAGES } from '#lib/data/labs/pdf-pages.ts';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import {
  formatLabReviewValue,
  type OcrReviewRow
} from '#lib/data/labs/ocr.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { writer } from '#lib/stores/attempt.svelte.ts';
  import { intlLocale, fmtAmountText, fmtDay, fmtRangeEnds } from '#lib/data/dates.ts';
  import { todayEpochDay, epochDayFromDateInputValueOrToday, dateInputValueFromEpochDay, startOfDayTimestamp } from '#lib/data/epochDay.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import type { LabResult } from '#lib/data/types.ts';
  import Icon from '#lib/components/Icon.svelte';
  import Progress from '#lib/components/Progress.svelte';
  import { createProgress } from '#lib/components/progress.svelte.ts';
  import CareCsvSheet from '#lib/components/CareCsvSheet.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Segmented from '#lib/components/Segmented.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import AreaChart from '#lib/components/kit/AreaChart.svelte';
  import ChartCard from '#lib/components/kit/ChartCard.svelte';
  import ChartEmpty from '#lib/components/kit/ChartEmpty.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import { recordEditor } from '#lib/components/kit/recordEditor.svelte.ts';
  import CostField from '#lib/components/CostField.svelte';
  import { blankCostDraft, costDraftFrom, costDraftOk, costFromDraft, type CostDraft } from '#lib/components/costDraft.ts';
  import { deviceDefaultCurrency } from '#lib/data/cost.ts';
  import { costLine } from '#lib/data/vocabulary/costLabel.ts';
  import RecordSheet from '#lib/components/kit/RecordSheet.svelte';
  import { collapse, disclose, discloseSoft } from '#lib/motion/reveal.ts';
  import { EASE_OUT, EASE_OUT_SOFT_CSS, crossfadeDuration, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';

  /* Colour that carries a value takes role 0. The results
     list takes the stripe after it. */
  const SECTION_ROLE = { chart: 0, results: 1 };

  let csvOpen = $state(false);
  let unitsOpen = $state(false);

  /* Deep link handling: resolve the lab result by its
     UUID directly so the screen switches to the analyte the result belongs
     to and scrolls to the highlighted row. A missing or deleted result gets
     the unavailable state SourceRecordHandoff renders for every source
     link's target. */
  let deepLinkedLabId = $derived(page.url.searchParams.get('lab') ?? hashRowId(page.url.hash));
  let deepLinkedLabQuery = liveQuery(async (j) => {
    const id = deepLinkedLabId;
    return { id, result: id ? await j.labs.getResultById(id) : null };
  });
  let deepLinkedLab = $derived(
    deepLinkedLabQuery.value?.id === deepLinkedLabId ? deepLinkedLabQuery.value.result : undefined
  );

  /* No hormone assumed: the screen opens on whatever the journal actually
     has, and stays empty until getMostRecentAnalyte resolves. */
  let analyte = $state('');

  /* Two lists, two questions: the picker offers analytes with results behind
     them, because a trend needs data, while the editor offers those plus the
     presets. Both are queries now; neither is mirrored, since a lab result is
     entry-shaped data (ADR-0004). */
  let usedQuery = liveList((j) => j.labs.getUsedAnalytes());
  let analytes = $derived(usedQuery.rows);
  let offeredQuery = liveList((j) => j.labs.getAnalytes());
  /* Which analyte the screen opens on, or falls back to after the one on
     screen stops having results. Gated on both queries loading:
     deciding early off usedQuery alone would settle on analytes[0] before
     mostRecentQuery answers, and never revisit it once analyte is no longer
     "missing". */
  let mostRecentQuery = liveQuery((j) => j.labs.getMostRecentAnalyte());
  $effect(() => {
    if (usedQuery.loading || mostRecentQuery.loading || (deepLinkedLabId && deepLinkedLab === undefined)) return;
    if (analytes.length && !analytes.includes(analyte)) analyte = mostRecentQuery.value ?? analytes[0];
  });

  function openLinkedLab() {
    if (!deepLinkedLab) return;
    analyte = deepLinkedLab.analyte;
    const reopen = page.url.searchParams.has('open');
    if (reopen) record.openEditor(deepLinkedLab);
    if (page.url.searchParams.has('lab')) {
      const url = new URL(page.url.href);
      url.searchParams.delete('lab');
      url.searchParams.delete('open');
      void replaceRoute(url, { reset: false });
    }
  }

  $effect(() => {
    if (!resultsQuery.loading && deepLinkedLabId && deepLinkedLab) {
      scrollToHash();
    }
  });

  /* Back to the Care lane the spine mark came from (sourceRecord.ts). */
  let returnHref = $derived(careLaneReturnHref(page.url));

  /* The list is every result this analyte has, in order. The charts are those
     same results split by unit: a value in ng/dL and one in
     nmol/L differ by a factor of about 29, so a single line over both would
     draw a cliff where nothing happened.

     Two reads rather than one regrouped here, because they are two questions:
     the list's order is the query's, down to how two results on one day
     settle, and reconstructing that from the series would be re-implementing
     it. */
  let resultsQuery = liveList((j) => j.labs.getResults(analyte));
  let results = $derived(resultsQuery.rows);
  let seriesQuery = liveList((j) => j.labs.getSeries(analyte));
  let series = $derived(seriesQuery.rows);

  /* What was happening around these draws. One query across every
     series this analyte has, narrowed per chart below: a series exists per
     unit and each one covers however long that unit has been drawn in, so
     there is no single range to ask for - and asking once per chart would be
     one query per unit for the same six tables. */
  let drawnOn = $derived(series.flatMap((s) => s.results.map((r) => r.epochDay)));
  let span = $derived(annotationSpan(drawnOn, currentDay()));
  let annotationsAnsweredFor = $state('');
  let annotationsQuery = liveList((j) => {
    const asked = `${span.from}:${span.to}`;
    return j.chartAnnotations
      .getAnnotations(span.from, span.to, currentDay())
      .finally(() => (annotationsAnsweredFor = asked));
  });

  /* The charts wait for their annotations as well as for the analytes. The
     annotations are asked over the series' own span, so their real answer
     comes a round trip after the series', and the caption under a chart
     arrived a frame after the chart did - 20px in one frame, pushing the
     list under it while the gate's fade was still running. `loading` on the query itself cannot say this: it goes
     false on the first answer, the one asked over an empty span. Latched,
     like a read's own loading: a span that changes later (a new result) is
     the chart's own change, not an arrival. */
  let chartsSettled = $state(false);
  $effect.pre(() => {
    if (chartsSettled || usedQuery.loading || seriesQuery.loading) return;
    if (annotationsAnsweredFor === `${span.from}:${span.to}`) chartsSettled = true;
  });
  const chartsRead: LiveList<string> = {
    get rows() {
      return usedQuery.rows;
    },
    get loading() {
      return !chartsSettled;
    },
    get empty() {
      return chartsSettled && usedQuery.empty;
    },
    get failed() {
      return usedQuery.failed;
    },
    get stale() {
      return usedQuery.stale;
    },
    retry: () => usedQuery.retry()
  };

  /* Ten as the flat-run floor: an analyte's
     values run in the hundreds, so a whole unit either side would still
     draw as a flat line. */
  const chartFor = (s: LabSeries) =>
    paddedSeries(
      s.results.map((r) => ({ x: r.epochDay, y: r.value })),
      10
    );

  /** What the scrub says above a reading: when it was drawn, and the
      context it was drawn in. The value itself is on the other half of the
      readout, which is why it is not repeated here - the same three facts
      the list rows carry, split the way the chart card splits them. */
  const scrubLine = (r: LabResult | undefined) => {
    if (!r) return '';
    const date = fmtDay(r.epochDay, { day: 'numeric', month: 'long', year: 'numeric' });
    const context = contextLine(r);
    return context ? `${date} · ${context}` : date;
  };

  /** The context beside a value, wherever it appears: the timing figure and
      the lab, whichever of the two is known. Blank when neither is. */
  const contextLine = (r: LabResult) =>
    [r.timing ? labTimingLabel(r.timing) : '', r.provider.trim()].filter(Boolean).join(' · ');

  type LabDraft = {
    id?: string;
    date: string;
    time: string;
    analyte: string;
    customAnalyte: string;
    value: number | null;
    unit: string;
    note: string;
    provider: string;
    /** Read-only: the context is frozen when the result is saved, so the
        sheet shows what was recorded rather than offering to change it. */
    timing: LabResult['timing'];
    cost: CostDraft;
  };

  /* The amount field binds the number it read, or null while it holds nothing readable
     (blank, junk, past the safe range). */
  const validValue = (value: number | null): value is number => value !== null && Number.isFinite(value) && value >= 0;

  let unitStated = false;
  const newDraft = (): LabDraft => ({
    date: dateInputValueFromEpochDay(todayEpochDay()),
    time: '',
    /* Whatever the screen is already showing - itself the most
       recently logged analyte, or none - rather than a hormone.
       Unit likewise: a set preferred unit wins, then the
       last unit this analyte was actually recorded in. */
    analyte,
    customAnalyte: '',
    value: null,
    unit: defaultUnitForAnalyte(analyte, prefs.preferredLabUnits) || (results[results.length - 1]?.unit ?? ''),
    note: '',
    provider: '',
    timing: null,
    cost: blankCostDraft(deviceDefaultCurrency())
  });

  /* Another result from the draw just saved: the day, the time and the lab come with it. The
     analyte, value, unit and note start empty, and so does the cost, which belongs to the
     draw and was entered once, with the first result: carrying it would count the draw again
     for every analyte (costs.ts sums each result's own cost). */
  const sameDraw = (date: string, time: string, provider: string): LabDraft => ({
    ...newDraft(),
    date,
    time,
    provider,
    analyte: '',
    unit: ''
  });

  const record = recordEditor<LabResult, LabDraft>({
    blank: newDraft,
    fromRecord: (result) => ({
      id: result.id,
      date: dateInputValueFromEpochDay(result.epochDay),
      time: result.drawTime ?? '',
      analyte: result.analyte,
      customAnalyte: '',
      value: result.value,
      unit: result.unit,
      note: result.note,
      provider: result.provider,
      timing: result.timing,
      cost: costDraftFrom(result.cost, deviceDefaultCurrency(), intlLocale())
    }),
    async upsert(draft) {
      const value = draft.value;
      const resultAnalyte = draft.analyte === 'custom' ? draft.customAnalyte.trim() : draft.analyte;
      if (!validValue(value) || !resultAnalyte || !costDraftOk(draft.cost)) return false;

      /* Which units this analyte already has, ignoring the result being edited,
         so that changing the unit on an analyte's only result does not announce
         a second trend that will not exist. */
      const unit = normalizeUnit(draft.unit);
      const otherUnits = new Set(
        (await journal.labs.getSeries(resultAnalyte))
          .filter((s) => s.results.some((r) => r.id !== draft.id))
          .map((s) => s.unit)
      );

      await journal.labs.upsertResult({
        id: draft.id,
        epochDay: epochDayFromDateInputValueOrToday(draft.date),
        analyte: resultAnalyte,
        value,
        unit: draft.unit,
        note: draft.note,
        /* An empty time input is "not recorded", not midnight. The journal
           derives the timing context from this; a blank one means no hours
           figure rather than a zero (labTiming.ts). */
        drawTime: draft.time || null,
        provider: draft.provider,
        cost: costFromDraft(draft.cost)
      });
      analyte = resultAnalyte;

      /* Stated, not warned about: a new unit is a normal thing for a lab to
         report, and all that follows from it is a second line. A new result's
         confirmation also offers the next one from the same draw; an edit's
         does not. */
      unitStated = otherUnits.size > 0 && !otherUnits.has(unit);
      const { date, time, provider } = draft;
      /* Eight seconds rather than four: the offer is for a person who has just typed a
         result and has to reach for it. */
      const another = draft.id
        ? {}
        : {
            actionLabel: m.labs_add_another(),
            /* Never over a sheet the person has opened since: it would drop what they typed. */
            onAction: () => {
              if (record.editor === null) record.editor = sameDraw(date, time, provider);
            },
            duration: 8000
          };
      if (unitStated) {
        toast(unit ? m.labs_new_unit_toast({ unit, analyte: resultAnalyte }) : m.labs_no_unit_toast(), {
          kind: 'lab-new-unit',
          ...another
        });
      } else if (!draft.id) {
        toast(m.saved(), { kind: 'record-saved', ...another });
      }
    },
    // A toast is already up for a new result or a new unit; one toast at a time.
    saved: (draft) => (unitStated || !draft.id ? null : m.saved()),
    remove: (id) => undoable((j) => j.labs.deleteResult(id)),
    findById: (id) => results.find((result) => result.id === id)
  });

  // ---------------------------------------------------------------------------
  // OCR state machine
  // ---------------------------------------------------------------------------

  const ocrSaver: OcrSaver = {
    getExistingResults: (a) => journal.labs.getResults(a),
    async saveResult(params) {
      await journal.labs.upsertResult(params);
      analyte = params.analyte;
    }
  };

  // The machine writes to its own closed-over object; it cannot write into a
  // $state proxy from inside its own methods. So the component owns the
  // reactive copy, and the machine notifies it on every transition.
  let ocrState = $state<OcrMachineState>({ tag: 'idle' });
  /* The scan's own bar. The fraction
     comes off the machine's state rather than a second callback, because
     `recognizing` is what carries it - and the run is started and settled
     here, in one place, rather than at each of the machine's exits. */
  const ocrProgress = createProgress();
  const ocr = createOcrMachine(
    platformImageSource(),
    tesseractOcrRecognizer(),
    ocrSaver,
    (next) => {
      ocrState = next;
    },
    (value) => formatLabReviewValue(value, intlLocale())
  );

  /** The recognizing screen outliving the pass by the length of the bar's
      hold at full. Without it the sheet swaps to the review table the frame
      recognition lands, and finish() would be holding a bar nothing is
      rendering - the same thing JournalGate does for the conversion gate. */
  let ocrSettling = $state(false);
  let showRecognizing = $derived(ocrState.tag === 'recognizing' || ocrSettling);

  /* One view per kind of thing the sheet says, so the content crossfades between picking,
     reading, a refusal, a failure, nothing found and the review, and the sheet itself only
     changes height. The review's own states (validation, saving, a failed save) stay one
     view: editing must not flash the form. */
  let ocrView = $derived(
    ocrState.tag === 'picking' ? 'pick'
    : showRecognizing ? 'read'
    : ocrState.tag === 'pdf-refused' ? 'refused'
    : ocrState.tag === 'permission-denied' || ocrState.tag === 'recognition-failed' || ocrState.tag === 'lookup-failed' ? 'failed'
    : ocrState.tag === 'no-rows' ? 'empty'
    : 'review'
  );
  /* The sheet changes height with its content, so a swap would move the surface in one frame.
     The leaving view is lifted out of flow as it starts to fade (its width pinned, so it does
     not reflow), the box is as tall as the arriving view at once, and its height is travelled
     from the old one. Reduced motion keeps the fade, over the crossfade token: opacity moves
     nothing, and the height is simply the new one. */
  const fadeMs = () => (isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-fast'));
  const viewIn = (_node: Element) => ({ duration: fadeMs(), easing: EASE_OUT, css: (t: number) => `opacity: ${t}` });
  const viewOut = (node: Element) => {
    const view = node as HTMLElement;
    const width = view.getBoundingClientRect().width;
    view.inert = true;
    view.dataset.leaving = '';
    view.style.position = 'absolute';
    view.style.top = '0';
    view.style.width = `${width}px`;
    return { duration: fadeMs(), easing: EASE_OUT, css: (t: number) => `opacity: ${t}` };
  };
  /* A new key for every change of view, so a view coming back while its earlier self is still
     fading out is a new block rather than the one that is leaving. */
  let viewSeq = 0;
  let viewSeen = '';
  function viewKey(view: string): number {
    if (view !== viewSeen) {
      viewSeen = view;
      viewSeq += 1;
    }
    return viewSeq;
  }
  let ocrBox: HTMLElement | undefined = $state();
  let ocrBoxHeight = 0;
  let ocrBoxTravel: Animation | undefined;
  /* Also when the reading bar appears or goes: it is part of the same box and would otherwise
     cut in and out at full height. */
  $effect.pre(() => {
    void ocrView;
    void ocrProgress.visible;
    ocrBoxHeight = ocrBox?.getBoundingClientRect().height ?? 0;
  });
  $effect(() => {
    void ocrView;
    void ocrProgress.visible;
    const box = ocrBox;
    if (!box) return;
    // A travel still running holds the height it has reached; the arriving view's own is read without it.
    ocrBoxTravel?.cancel();
    if (!ocrBoxHeight || isReducedMotion()) return;
    // Clipped before it is measured: a clipped box keeps its first child's margin inside it.
    box.style.overflow = 'clip';
    const to = box.getBoundingClientRect().height;
    if (Math.abs(to - ocrBoxHeight) < 1) {
      box.style.overflow = '';
      return;
    }
    ocrBoxTravel = box.animate([{ height: `${ocrBoxHeight}px` }, { height: `${to}px` }], { duration: motionDuration('--dur-med'), easing: EASE_OUT_SOFT_CSS });
    const travel = ocrBoxTravel;
    void travel.finished.then(() => { box.style.overflow = ''; }, () => {});
  });

  /* Around the call rather than in an $effect on the state. The machine
     reassigns ocrState on every progress tick, so an effect reading
     `ocrState.tag` re-runs per tick - which would tear the run down and
     start it again, re-arming the 300ms show delay each time, and a bar
     reporting faster than that would never appear at all. */
  async function scan(source: OcrSource) {
    // Stoppable because this state has written nothing: it reads a picked
    // file and runs Tesseract against it. `saving`, after the review, has,
    // and gets no stop button.
    ocrProgress.start({ onCancel: () => ocr.cancel() });
    /* Held from the start, not set once the pass lands: the review would otherwise be drawn for
       the flush between the state arriving and this flag, and crossfaded in and straight out. */
    ocrSettling = true;
    await ocr.pickSource(source);
    if (ocrState.tag !== 'review') {
      // Stopped, refused or unreadable. Nothing to hold at full for.
      ocrSettling = false;
      ocrProgress.abandon();
      return;
    }
    await ocrProgress.finish();
    ocrSettling = false;
  }

  $effect(() => {
    /* Null until Tesseract is actually reading the page - loading its
       language data reports its own separate 0 to 1 (ocr-engine.ts) - so
       the bar sweeps first and then fills. Safe as an effect where the one
       above was not: report() writes no reactive state, so a re-run per
       tick is exactly what this wants. */
    if (ocrState.tag === 'recognizing' && ocrState.fraction !== null) ocrProgress.report(ocrState.fraction, 1);
  });

  // After save succeeds, show a toast and return to idle.
  $effect(() => {
    if (ocrState.tag === 'saved') {
      toast(m.labs_ocr_saved_toast({ count: String(ocrState.count) }));
      ocr.close();
    }
  });

  // Derive error message string for the review sheet's notice.
  let ocrValidationError = $derived(
    ocrState.tag === 'save-validation-failed'
      ? ocrState.error === 'missing-analyte'
        ? m.labs_ocr_missing_analyte()
        : ocrState.error === 'invalid-value'
          ? m.labs_ocr_invalid_value()
          : ocrState.error === 'missing-date'
            ? m.labs_ocr_missing_date()
            : m.labs_ocr_invalid_date()
      : ocrState.tag === 'save-failed'
        ? ocrState.saved > 0
          ? m.labs_ocr_save_partial({ saved: String(ocrState.saved) })
          : m.labs_ocr_save_failed()
        : ''
  );

  // The review rows, available from review, save-validation-failed, and save-failed states.
  let ocrRows = $derived<OcrReviewRow[]>(
    ocrState.tag === 'review' ||
    ocrState.tag === 'save-validation-failed' ||
    ocrState.tag === 'save-failed'
      ? ocrState.rows
      : []
  );

  // Whether the OCR sheet should be open (any non-idle state).
  let ocrSheetOpen = $derived(ocrState.tag !== 'idle' && ocrState.tag !== 'saved');

  // Title for the sheet header.
  let ocrSheetTitle = $derived(
    ocrState.tag === 'review' || ocrState.tag === 'save-validation-failed' || ocrState.tag === 'saving' || ocrState.tag === 'save-failed'
      ? m.labs_ocr_review_sheet()
      : ocrState.tag === 'no-rows'
        ? m.labs_ocr_empty_sheet()
        : m.labs_ocr_pick_sheet()
  );

  function openOcrImport() {
    cachePdfRenderer();
    ocr.open();
  }

  function closeOcrSheet() {
    ocr.close();
  }

  function handleOcrRowsChange(rows: OcrReviewRow[]) {
    ocr.updateRows(rows);
  }

  function setPreferredUnit(analyteName: PreferredUnitAnalyte, unit: string) {
    const next = { ...prefs.preferredLabUnits };
    if (unit) next[analyteName] = unit;
    else delete next[analyteName];
    prefs.preferredLabUnits = next;
  }

  /* The regimen that was running on the day a stored result was drawn, for the row in its
     sheet. One episode: the HRT one when several ran together, since a hormone level is
     read against it. The link arrives with the sheet's own content, so the read is the
     screen's, not the sheet's. */
  let episodesQuery = liveList((j) => j.regimen.getEpisodes());
  function regimenOf(id: string | undefined): { id: string; drug: string } | null {
    const day = id ? results.find((r) => r.id === id)?.epochDay : undefined;
    if (day === undefined) return null;
    const running = activeEpisodesAt(episodesQuery.rows, startOfDayTimestamp(day));
    const episode = running.find((e) => e.drugClass === 'hrt') ?? running[0];
    return episode ? { id: episode.id, drug: episode.drug } : null;
  }
  /* Back from the regimen lands on this analyte and this row, through the deep link above. */
  function regimenHref(episodeId: string, labId: string): string {
    const here = new URL(page.url.href);
    here.hash = '';
    here.searchParams.set('lab', labId);
    here.searchParams.set('open', '1');
    return withSourceReturn(`/care/regimen#${episodeId}`, here);
  }

  /* A regimen mark on the chart opens its episode, and back lands on this analyte. */
  function episodeHref(annotation: ChartAnnotation): string | null {
    if (annotation.kind !== 'regimen') return null;
    const here = new URL(page.url.href);
    here.hash = '';
    return withSourceReturn(`/care/regimen#${annotation.id}`, here);
  }

  /** What the analyte select is set to, spelled out: the custom option
      carries its name in a field of its own. */
  const analyteOf = (draft: LabDraft) => (draft.analyte === 'custom' ? draft.customAnalyte : draft.analyte);

  function changeEditorAnalyte(draft: LabDraft, next: string) {
    draft.unit = nextUnitAfterAnalyteChange({
      previousAnalyte: analyteOf(draft),
      nextAnalyte: next === 'custom' ? '' : next,
      currentUnit: draft.unit,
      preferredUnits: prefs.preferredLabUnits
    });
    draft.analyte = next;
  }

  /* Other entry point into the appointment prep list: a one-tap add, seeded from the
     analyte already on screen. One add per tap, and a failed one says so; a later
     tap is a second add on purpose. */
  const prepWrite = writer();
  async function addToAppointmentPrep(draft: LabDraft) {
    const resultAnalyte = analyteOf(draft);
    if (!resultAnalyte) return;
    if (!(await prepWrite.run(() => journal.checklists.addToStandaloneChecklist(m.appointment_prep_from_lab_item({ analyte: resultAnalyte })), m.write_failed()))) return;
    toast(m.appointment_prep_added_toast());
  }
</script>

<div class="screen">
  <ScreenHeader title={m.lab_results()} back={returnHref} subtitle={m.labs_intro()}>
    {#snippet actions()}
      <button class="icon-btn press" data-save-csv aria-label={m.care_csv_save_labs()} onclick={() => (csvOpen = true)}>
        <Icon name="download" size={20} />
      </button>
      <button class="icon-btn press" data-preferred-units aria-label={m.labs_preferred_units_title()} onclick={() => (unitsOpen = true)}>
        <Icon name="settings" size={20} />
      </button>
      <button class="icon-btn press" data-import-lab aria-label={m.labs_ocr_import_aria()} onclick={openOcrImport}>
        <Icon name="camera" size={20} />
      </button>
      <button class="icon-btn press" data-add aria-label={m.add_a_result()} onclick={() => record.openEditor(null)}>
        <Icon name="plus" size={22} />
      </button>
    {/snippet}
  </ScreenHeader>

  <!-- The unavailable state is the shared one: same notice every source-linked screen shows
       for a record that is no longer there. -->
  <SourceRecordHandoff
    id={deepLinkedLabId}
    ready={deepLinkedLab !== undefined}
    found={deepLinkedLab !== null}
    onOpen={openLinkedLab}
  />

  <ReadGate read={chartsRead} variant="block" count={1}>
    {#snippet rows()}
    <Segmented
      name={m.labs_analyte_group()}
      options={analytes.map((a) => ({ value: a, label: a }))}
      value={analyte}
      onChange={(v) => (analyte = v)}
      key="labs-analyte"
    />

    <!-- By position, not by unit: estradiol in pg/mL and prolactin in ng/mL are different
         keys, so switching analyte built a second chart above the first while the old
         block, held by its mixed-units notice's outro, stayed under it for 420ms and pushed
         the list 240px down and back. Reused, the one chart tweens to the new readings in
         place. -->
    {#each series as s}
        {@const chart = chartFor(s)}
        {@const mixed = comparabilityLabels(seriesComparability(s.results))}
        <div data-lab-series={s.unit}>
          <ChartCard level={2} heading={analyte} kind="labs-{s.unit}" role={roleAt(activeFlag.roles, SECTION_ROLE.chart)}>
            {#snippet control()}
              <!-- The unit on the heading's line, which is the one thing
                   about this chart that is not the analyte above it. A
                   series exists per unit precisely because a value in
                   ng/dL and one in nmol/L differ by a factor of about 29. -->
              <span class="muted small" data-series-unit>{s.unit || m.labs_no_unit()}</span>
            {/snippet}
            {#if chart}
              {@const ends = fmtRangeEnds(chart.from, chart.to)}
              <AreaChart
                points={chart.points}
                min={chart.min}
                max={chart.max}
                from={ends.from}
                to={ends.to}
                formatValue={(v) => `${fmtAmountText(Math.round(v * 100) / 100)} ${s.unit || m.labs_no_unit()}`}
                scrubLabel={(_point, index) => scrubLine(s.results[index])}
                annotations={narrowAnnotations(annotationsQuery.rows, chart.from, chart.to)}
                annotationHref={episodeHref}
                ariaLabel={m.values_title({ name: analyte })}
              />
            {:else}
              <ChartEmpty>{m.labs_too_little()}</ChartEmpty>
            {/if}
          </ChartCard>
          <!-- Stated, not warned about: the series is drawn whole, and this
               says what it is made of. -->
          {#if mixed.length}
            <Notice
              icon="info"
              key="lab-mixed"
              data-lab-mixed={s.unit}
              title={m.labs_mixed_title()}
              text={m.labs_mixed_body()}
            />
            <!-- Opens and closes with the notice above it rather than
                 riding the notice's outro and going in one frame (28px
                 under the list on the switch away, 48px on the way in). -->
            <ul class="lab-mixed-list" transition:disclose>
              {#each mixed as reason (reason)}<li>{reason}</li>{/each}
            </ul>
          {/if}
        </div>
      {/each}

      <!-- Held until the results read answers: `results` is `[]` while it
           runs, and an empty list card here is two hairlines around
           nothing for the length of the round trip. Off `loading` rather
           than off `length`, so an analyte with nothing to list still
           draws its card once the read has answered. -->
      {#if !resultsQuery.loading}
        <ListCard role={roleAt(activeFlag.roles, SECTION_ROLE.results)}>
          <!-- Hand-rolled rather than ListRow: the value carries
               .lab-value (app.css) to opt back into text selection, and the
               context line carries .lab-context's own size and colour -
               both classes ListRow's plain title/subtitle strings have no
               room for. -->
          <!-- Keyed by the analyte the rows belong to, so switching analyte swaps the list
               in one piece rather than closing every old row while the new ones open beside
               them; a delete or an Undo inside one analyte still moves its row. -->
          {#key results[0]?.analyte}
          {#each [...results].reverse() as r (r.id)}
            <button transition:collapse
              class="kit-row"
              class:is-target-lab={r.id === deepLinkedLabId}
              id={r.id}
              data-lab-result={r.id}
              aria-label={m.labs_result_aria({ analyte: r.analyte, value: `${fmtAmountText(r.value)} ${r.unit}`, date: fmtDay(r.epochDay, { day: 'numeric', month: 'long', year: 'numeric' }) })}
              onclick={() => record.openEditor(r)}
            >
              <span class="kit-row-ico"><Icon name="flask" size={22} /></span>
              <span class="kit-row-text">
                <span class="kit-row-title lab-value">{fmtAmountText(r.value)} {r.unit}</span>
                <span class="kit-row-sub">
                  {[fmtDay(r.epochDay, { day: 'numeric', month: 'long', year: 'numeric' }), r.note, costLine(r.cost)].filter(Boolean).join(' · ')}
                </span>
                <!-- The context on its own line, not appended to the date: it is
                     two more facts about the draw, and three of them run together
                     stop being readable at 390px. -->
                {#if contextLine(r)}
                  <span class="kit-row-sub lab-context">{contextLine(r)}</span>
                {/if}
              </span>
            </button>
          {/each}
          {/key}
        </ListCard>
      {/if}
    {/snippet}
    {#snippet empty()}
      <Notice
        icon="flask"
        key="labs-empty"
        role={roleAt(activeFlag.roles, SECTION_ROLE.results)}
        title={m.labs_empty_title()}
        action={{ label: m.add_a_result(), primary: true, onclick: () => record.openEditor(null) }}
      />
    {/snippet}
  </ReadGate>

  <CareCsvSheet bind:open={csvOpen} area="labs" />

  <Sheet open={unitsOpen} title={m.labs_preferred_units_title()} onClose={() => (unitsOpen = false)}>
    <h3>{m.labs_preferred_units_title()}</h3>
    <p class="muted small" style="margin-bottom:var(--space-3)">{m.labs_preferred_units_intro()}</p>
    {#each PREFERRED_UNIT_ANALYTES as analyteName (analyteName)}
      <Field label={analyteName} id={`preferred-unit-${analyteName}`}>
        {#snippet children(id)}
          <select
            class="input"
            {id}
            value={preferredUnitForAnalyte(analyteName, prefs.preferredLabUnits) ?? ''}
            onchange={(e) => setPreferredUnit(analyteName, (e.target as HTMLSelectElement).value)}
          >
            <option value="">{m.labs_preferred_units_source_default()}</option>
            {#each ALLOWED_PREFERRED_UNITS[analyteName] as unit (unit)}
              <option value={unit}>{unit}</option>
            {/each}
          </select>
        {/snippet}
      </Field>
    {/each}
  </Sheet>

  <RecordSheet
    {record}
    handle="lab"
    newTitle={m.labs_new_sheet()}
    editTitle={m.labs_edit_sheet()}
    saveLabel={m.labs_save()}
    deleteLabel={m.labs_delete()}
    canSave={(draft) => !!analyteOf(draft).trim() && validValue(draft.value) && costDraftOk(draft.cost)}
    confirm={{
      title: m.labs_delete_sheet(),
      question: (result) => m.labs_delete_q({ analyte: result.analyte }),
      hint: () => m.delete_undo_hint(),
      confirmLabel: m.labs_delete(),
      cancelLabel: m.keep_it()
    }}
  >
    {#snippet fields(editor)}
      <Field label={m.labs_analyte_label()} id="lab-analyte" hint={!editor.analyte ? m.labs_missing_analyte() : undefined}>
        {#snippet children(id, hintId)}
          <select class="input" {id} required aria-invalid={!editor.analyte} aria-describedby={hintId} value={editor.analyte} onchange={(e) => changeEditorAnalyte(editor, (e.target as HTMLSelectElement).value)}>
            {#if !editor.analyte}
              <option value="">{m.labs_analyte_choose()}</option>
            {/if}
            {#each offeredQuery.rows as a (a)}
              <option value={a}>{a}</option>
            {/each}
            <option value="custom">{m.labs_analyte_custom()}</option>
          </select>
        {/snippet}
      </Field>
      {#if editor.analyte === 'custom'}
        <div class="disclosed" transition:disclose>
          <Field label={m.labs_custom_label()} id="lab-custom-analyte" hint={!editor.customAnalyte.trim() ? m.labs_missing_analyte() : undefined}>
            {#snippet children(id, hintId)}
              <input autocomplete={journalTextAutocomplete()} class="input" {id} required aria-invalid={!editor.customAnalyte.trim()} aria-describedby={hintId} name="lab-custom-analyte" placeholder={m.labs_custom_placeholder()} bind:value={editor.customAnalyte} />
            {/snippet}
          </Field>
        </div>
      {/if}
      <div class="cd-endpoints lab-pair">
        <Field label={m.labs_value_label()} id="lab-value" hintAfter hint={!validValue(editor.value) ? m.labs_invalid_value() : undefined}>
          {#snippet children(id, hintId)}
            <AmountInput class="input" {id} required aria-invalid={!validValue(editor.value)} aria-describedby={hintId} name="lab-value" placeholder={m.labs_value_placeholder()} bind:value={editor.value} />
          {/snippet}
        </Field>
        <Field label={m.unit_label()} id="lab-unit">
          {#snippet children(id)}
            <input autocomplete={journalTextAutocomplete()} class="input" {id} name="lab-unit" placeholder={m.labs_unit_placeholder()} bind:value={editor.unit} />
          {/snippet}
        </Field>
      </div>
      <ProviderField label={m.labs_provider_label()} id="lab-provider" name="lab-provider" placeholder={m.labs_provider_placeholder()} bind:value={editor.provider} />
      <div class="cd-endpoints lab-pair">
        <Field label={m.date_label()} id="lab-date">
          {#snippet children(id)}
            <DatePicker name="lab-date" bind:value={editor.date} {id} />
          {/snippet}
        </Field>
        <!-- Optional, and the hours figure depends on it: a lab slip often
             carries no time, and day-of-interval does not need one. -->
        <Field label={m.labs_time_label()} id="lab-time">
          {#snippet children(id)}
            <TimePicker {id} name="lab-time" bind:value={editor.time} />
          {/snippet}
        </Field>
      </div>
      <Field label={m.labs_note_label()} id="lab-note">
        {#snippet children(id)}
          <input autocomplete={journalTextAutocomplete()} class="input" {id} name="lab-note" placeholder={m.labs_note_placeholder()} bind:value={editor.note} />
        {/snippet}
      </Field>
      <CostField id="lab-cost" bind:draft={editor.cost} />

      <!-- The detail view's copy of the context. Read-only, because it was recorded when
           the result was saved and is not recomputed afterwards. A saved result with no
           hours figure says what would give it one, rather than staying blank. -->
      {#if editor.id}
        <div class="kit-panel" style="margin-bottom:var(--space-4)" data-lab-context>
          <h4>{m.labs_context_title()}</h4>
          {#if editor.timing}
            <p class="lab-context">{labTimingLabel(editor.timing)}</p>
            <p class="muted small">{m.labs_context_frozen()}</p>
          {:else}
            <p class="muted small">{m.labs_context_none()}</p>
            {#if !editor.time}
              <p class="muted small">{m.labs_context_needs_time()}</p>
            {/if}
          {/if}
        </div>
      {/if}
      {#if editor.id}
        {@const regimen = regimenOf(editor.id)}
        {#if regimen}
          <div class="disclosed" transition:discloseSoft>
            <ListCard role={roleAt(activeFlag.roles, SECTION_ROLE.results)}>
              <ListRow
                key="lab-regimen"
                data-lab-regimen-link
                icon="pill"
                title={regimen.drug}
                subtitle={m.labs_regimen_that_day()}
                href={regimenHref(regimen.id, editor.id)}
              />
            </ListCard>
          </div>
        {/if}
      {/if}
    {/snippet}
    {#snippet extraActions(editor)}
      <button class="btn btn-soft" data-add-to-appointment-prep disabled={prepWrite.busy} onclick={() => addToAppointmentPrep(editor)}>
        <span>{m.appointment_prep_add_button()}</span>
      </button>
    {/snippet}
  </RecordSheet>

  <Sheet
    open={ocrSheetOpen}
    title={ocrSheetTitle}
    onClose={closeOcrSheet}
  >
    <!-- The tag itself, not just its wording, so a walkthrough can grip the state directly
         rather than matching translated copy. What is drawn rather than the raw tag,
         because the bar's hold at full outlives the pass by design: a handle that said
         `review` while the screen still showed the scan running would send a walkthrough
         clicking a row that is not there yet. -->
    <div data-ocr-state={showRecognizing ? 'recognizing' : ocrState.tag} style="position:relative;display:flow-root" bind:this={ocrBox}>
    {#key viewKey(ocrView)}
    <div in:viewIn out:viewOut>
    {#if ocrState.tag === 'picking'}
      <h3>{m.labs_ocr_pick_sheet()}</h3>
      <p class="muted small" style="margin-bottom:var(--space-4)">{m.labs_ocr_pick_intro({ pages: String(LAB_PDF_MAX_PAGES), mb: String(DOCUMENT_SIZE_CEILING / (1024 * 1024)) })}</p>
      <div class="stack-3">
        <button class="btn btn-soft" data-ocr-pick="gallery" onclick={() => scan('gallery')}>
          <span>{m.labs_ocr_pick_gallery()}</span>
        </button>
        <button class="btn btn-soft" data-ocr-pick="camera" onclick={() => scan('camera')}>
          <span>{m.take_a_photo()}</span>
        </button>
        <button class="btn btn-soft" data-ocr-pick="pdf" onclick={() => scan('pdf')}>
          <span>{m.labs_ocr_pick_pdf()}</span>
        </button>
      </div>
    {:else if showRecognizing}
      <h3>{m.labs_ocr_pick_sheet()}</h3>
      <Progress run={ocrProgress} label={m.labs_ocr_running()} handle="ocr" />
    {:else if ocrState.tag === 'permission-denied'}
      <h3>{m.labs_ocr_pick_sheet()}</h3>
      <div class="notice notice-danger" role="alert" style="margin-bottom:var(--space-3)">
        <Icon name="alert" size={20} />
        <div class="notice-body">{m.labs_ocr_permission_denied()}</div>
      </div>
      <button class="btn btn-soft" data-ocr-retry onclick={() => ocr.retry()}><span>{m.read_retry()}</span></button>
    {:else if ocrState.tag === 'recognition-failed'}
      <h3>{m.labs_ocr_pick_sheet()}</h3>
      <div class="notice notice-danger" role="alert" style="margin-bottom:var(--space-3)">
        <Icon name="alert" size={20} />
        <div class="notice-body">{m.labs_ocr_failed()}</div>
      </div>
      <button class="btn btn-soft" data-ocr-retry onclick={() => ocr.retry()}><span>{m.read_retry()}</span></button>
    {:else if ocrState.tag === 'pdf-refused'}
      <h3>{m.labs_ocr_pick_sheet()}</h3>
      <div class="notice notice-danger" role="alert" style="margin-bottom:var(--space-3)" data-ocr-pdf-refused={ocrState.reason}>
        <Icon name="alert" size={20} />
        <div class="notice-body">{ocrState.reason === 'password'
          ? m.labs_ocr_pdf_password()
          : ocrState.reason === 'too-large'
            ? m.labs_ocr_pdf_too_large({ mb: String(DOCUMENT_SIZE_CEILING / (1024 * 1024)) })
            : ocrState.reason === 'too-many-pages'
              ? m.labs_ocr_pdf_too_many_pages({ pages: String(LAB_PDF_MAX_PAGES) })
              : m.labs_ocr_pdf_unreadable()}</div>
      </div>
      <button class="btn btn-soft" data-ocr-retry onclick={() => ocr.retry()}><span>{m.read_retry()}</span></button>
    {:else if ocrState.tag === 'lookup-failed'}
      <h3>{m.labs_ocr_pick_sheet()}</h3>
      <div class="notice notice-danger" role="alert" style="margin-bottom:var(--space-3)">
        <Icon name="alert" size={20} />
        <div class="notice-body">{m.labs_ocr_lookup_failed()}</div>
      </div>
      <button class="btn btn-soft" data-ocr-retry onclick={() => ocr.retry()}><span>{m.read_retry()}</span></button>
    {:else if ocrState.tag === 'no-rows'}
      <h3>{m.labs_ocr_empty_sheet()}</h3>
      <p class="muted small" style="margin-bottom:var(--space-4)">{m.labs_ocr_no_rows_body()}</p>
      <div class="stack-3">
        <button class="btn btn-primary" data-ocr-manual onclick={() => { ocr.close(); record.openEditor(null); }}><span>{m.labs_ocr_no_rows_manual()}</span></button>
        <button class="btn btn-soft" data-ocr-retry onclick={() => ocr.retry()}><span>{m.read_retry()}</span></button>
      </div>
    {:else if ocrState.tag === 'review' || ocrState.tag === 'save-validation-failed' || ocrState.tag === 'saving' || ocrState.tag === 'save-failed'}
      <h3>{m.labs_ocr_review_sheet()}</h3>
      <p class="muted small" style="margin-bottom:var(--space-3)">{m.labs_ocr_review_intro()}</p>
      {#if ocrValidationError}
        <div class="notice notice-danger" role="alert" style="margin-bottom:var(--space-3)">
          <Icon name="alert" size={20} />
          <div class="notice-body">{ocrValidationError}</div>
        </div>
      {/if}
      <div class="stack-3">
        {#each ocrRows as row, i (i)}
          <div class="kit-panel" style="margin-bottom:var(--space-4)">
            <label class="small" style="display:flex;gap:8px;align-items:center;margin-bottom:var(--space-2)">
              <input type="checkbox" checked={row.include} onchange={(e) => { const updated = ocrRows.map((r, j) => j === i ? { ...r, include: (e.target as HTMLInputElement).checked } : r); handleOcrRowsChange(updated); }} />
              <span>{m.labs_ocr_row_include()}</span>
              {#if row.duplicate}
                <span class="notice-warn" style="padding:2px 8px;border-radius:var(--r-block);font-size:var(--text-xs)">{m.labs_ocr_duplicate()}</span>
              {/if}
            </label>
            {#if row.lowConfidence}
              <p class="muted small" style="margin-bottom:var(--space-2)">{m.labs_ocr_low_confidence()}</p>
            {/if}
            <Field label={m.labs_analyte_label()} id={`ocr-analyte-${i}`}>
              {#snippet children(id)}
                <input autocomplete={journalTextAutocomplete()} class="input" {id} data-ocr-field="analyte" value={row.analyte} oninput={(e) => { const updated = ocrRows.map((r, j) => j === i ? { ...r, analyte: (e.target as HTMLInputElement).value } : r); handleOcrRowsChange(updated); }} />
              {/snippet}
            </Field>
            <div class="cd-endpoints lab-pair">
              <Field label={m.labs_value_label()} id={`ocr-value-${i}`}>
                {#snippet children(id)}
                  <input autocomplete={journalTextAutocomplete()} class="input" {id} data-ocr-field="value" inputmode="decimal" value={row.value} oninput={(e) => { const updated = ocrRows.map((r, j) => j === i ? { ...r, value: (e.target as HTMLInputElement).value } : r); handleOcrRowsChange(updated); }} />
                {/snippet}
              </Field>
              <Field label={m.unit_label()} id={`ocr-unit-${i}`}>
                {#snippet children(id)}
                  <input autocomplete={journalTextAutocomplete()} class="input" {id} data-ocr-field="unit" value={row.unit} oninput={(e) => { const updated = ocrRows.map((r, j) => j === i ? { ...r, unit: (e.target as HTMLInputElement).value } : r); handleOcrRowsChange(updated); }} />
                {/snippet}
              </Field>
            </div>
            <Field label={m.date_label()} id={`ocr-date-${i}`}>
              {#snippet children(id)}
                <DatePicker {id} data-ocr-field="date" value={row.date} onchange={(v) => { const updated = ocrRows.map((r, j) => j === i ? { ...r, date: v } : r); handleOcrRowsChange(updated); }} />
              {/snippet}
            </Field>
            <Field label={m.labs_note_label()} id={`ocr-note-${i}`}>
              {#snippet children(id)}
                <input autocomplete={journalTextAutocomplete()} class="input" {id} value={row.note} oninput={(e) => { const updated = ocrRows.map((r, j) => j === i ? { ...r, note: (e.target as HTMLInputElement).value } : r); handleOcrRowsChange(updated); }} />
              {/snippet}
            </Field>
          </div>
        {/each}
      </div>
      <button class="btn btn-primary" data-ocr-save disabled={ocrState.tag === 'saving'} onclick={() => ocr.save()}><span>{m.labs_ocr_save()}</span></button>
    {/if}
    </div>
    {/key}
    </div>
  </Sheet>
</div>

<style>
  @container app (max-width: 359px) {
    .lab-pair {
      grid-template-columns: 1fr;
    }
  }

  .kit-row.is-target-lab {
    background: var(--surface-2);
    border-radius: var(--r-block);
  }
</style>
