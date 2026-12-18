<script lang="ts">
  import { undoable } from '#lib/stores/deleteUndo.ts';
  import { UNDO_WINDOW_MS } from '#lib/stores/undoWindow.ts';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  /* Every dose, and how it sits against the schedule, on the surface kit.

     The log row was four lines deep: the dose and its route, when and
     where, which regimen episode it falls under, and - where the dose came
     from a schedule - what that schedule had asked for. Two of those are
     about the dose and two are about the bookkeeping around it, so the
     bookkeeping moves to the end of the row where a reading goes, and the
     row is a dose again.

     The three states the schedule view can be in - several episodes
     running, none, or one with no schedule - were `.notice notice-info`
     paragraphs, which is the old world's notice. They are the kit's. */
  /* The dose log. Two views: what was logged, and how it sits against what the active
     episode's schedule expected. The second one is a single question asked of the dose log
     area.

     A dose usually stores no drug or regimen episode of its own - every row asks
     attributeDose with the dose's own timestamp, which is why correcting a date in the
     editor below moves the dose to a different episode with nothing else to update. `drug`
     only exists to break a tie when more than one episode is active at once for different
     drugs (regimenEpisode.ts). */
  import { travelOnChange } from '#lib/motion/reorder.svelte.ts';
  import ReadReserve from '#lib/components/kit/ReadReserve.svelte';
  import { readReserve, rememberReserve } from '#lib/data/homeReserve.ts';
  import { page } from '$app/state';
  import { replaceRoute } from '#lib/navigation/smart-back.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { screenStill } from '#lib/stores/ui.svelte.ts';
  import { m } from '#lib/paraglide/messages.js';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import TimePicker from '#lib/components/TimePicker.svelte';
  import { journal, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { DOSE_LOG_WINDOW_DAYS, NO_DOSE_LOG, readDoseLog } from '#lib/data/doseLogReads.ts';
  import { parseDecimal } from '#lib/data/numbers.ts';
  import { doseInputOfDraft, draftOfDose, draftTimestamp, draftWithDrug, newDoseDraft, type DoseDraft } from '#lib/data/doseDraft.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { activeEpisodesAt, sameDrug } from '#lib/data/regimenEpisode.ts';
  import {
    expectedAmountOn,
    isInjectionDose,
    isNonNegativeDoseAmount,
    isPositiveDoseAmount,
    isTopicalDose,
    lastInjectionBefore,
    siteRecency,
    APPLICATION_SITES
  } from '#lib/data/doseSchedule.ts';
  import { fmtAmountText, fmtNumber, fmtDay, fmtTime } from '#lib/data/dates.ts';
  import {
    epochDayFromDateInputValueOrToday,
    epochDayFromTimestamp
  } from '#lib/data/epochDay.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import {
    ROUTE_OPTIONS,
    STATUS_OPTIONS,
    applicationSiteLabel,
    attributionLabel,
    doseRowTitle,
    injectionSiteLabel,
    pauseReasonLabel,
    routeLabel,
    statusLabel,
    vehicleLabel
  } from '#lib/data/vocabulary/doseLabels.ts';
  import type { DoseEvent, DoseStatus, RegimenEpisode } from '#lib/data/types.ts';
  import type { DoseSlot } from '#lib/data/doseSchedule.ts';
  import Icon from '#lib/components/Icon.svelte';
  import InjectionSiteMap from '#lib/components/InjectionSiteMap.svelte';
  import CareCsvSheet from '#lib/components/CareCsvSheet.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import { hashRowId, scrollToHash } from '#lib/navigation/scroll-region.ts';
  import { careEpisodeId, careLaneReturnHref } from '#lib/navigation/sourceRecord.ts';
  import { takeLegacyCareDrug } from '#lib/navigation/journalTextParams.ts';
  import Segmented from '#lib/components/Segmented.svelte';
  import RecordSheet from '#lib/components/kit/RecordSheet.svelte';
  import { recordEditor } from '#lib/components/kit/recordEditor.svelte.ts';
  import BatchedList from '#lib/components/kit/BatchedList.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import FieldGroupHeading from '#lib/components/kit/FieldGroupHeading.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { crossfade, disclose } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, isReducedMotion } from '#lib/motion/tokens.ts';
  import type { TransitionConfig } from 'svelte/transition';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';

  /* Three areas across the two views: the doses themselves, the schedule
     they are compared against, and what fell outside either. */
  const SECTION_ROLE = { doses: 0, schedule: 1, leftover: 2 };

  let windowDays = $state(DOSE_LOG_WINDOW_DAYS);
  const today = $derived(currentDay());
  /* The latest day a save has pushed the window to, if it went past today. */
  let extendedTo = $state<number | null>(null);
  const through = $derived(Math.max(today, extendedTo ?? today));
  let from = $derived(today - windowDays);

  /* Deep link handling: a dose outside the window widens it to contain the dose, and a
     missing one shows an explicit notice instead of scrolling to an unrelated row. */
  let deepLinkedDoseId = $derived(page.url.searchParams.get('dose') ?? hashRowId(page.url.hash));
  let targetSlotDate = $derived(page.url.searchParams.get('date'));
  let sourceEpisodeId = $derived(careEpisodeId(page.url));
  /** The schedule view's regimen, picked on this visit; the
      read weighs it against a Care spine link's episode UUID and the stored
      pick, so a link can outrank the preference without writing it. */
  let pickedRegimenDrug = $state<string | null>(null);

  let doseLogQuery = liveQuery((j) =>
    readDoseLog(j, {
      today,
      fromEpochDay: from,
      toEpochDay: through,
      deepLinkedDoseId,
      regimenClaims: [pickedRegimenDrug, sourceEpisodeId ? { episodeId: sourceEpisodeId } : null, prefs.adherenceRegimenPick]
    })
  );
  let {
    episodes, doses, allDoses, hasOlderDoses, deepLinkedDose, logRows, activeEpisodes, activeEpisode,
    activeDrugChoices, selectedRegimenDrug, scheduleView, unmatchedRows
  } = $derived(doseLogQuery.value ?? NO_DOSE_LOG);
  let loading = $derived(doseLogQuery.loading);
  let deepLinkedDoseUnavailable = $derived(Boolean(deepLinkedDoseId && !loading && !deepLinkedDose));

  $effect(() => {
    if (!deepLinkedDose) return;
    const daysAgo = today - epochDayFromTimestamp(deepLinkedDose.timestamp);
    if (daysAgo > windowDays) windowDays = Math.ceil(daysAgo / DOSE_LOG_WINDOW_DAYS) * DOSE_LOG_WINDOW_DAYS;
  });

  let deepLinkedDoseIndex = $derived(
    deepLinkedDoseId ? logRows.findIndex(({ dose }) => dose.id === deepLinkedDoseId) : -1
  );

  function dayRows(rows: typeof logRows) {
    return rows.flatMap((row, index) => {
      const day = epochDayFromTimestamp(row.dose.timestamp);
      const startsDay = index === 0 || epochDayFromTimestamp(rows[index - 1].dose.timestamp) !== day;
      return [
        ...(startsDay ? [{ key: `day-${day}`, day, row: null }] : []),
        { key: row.dose.id, day: null, row }
      ];
    });
  }

  /* A dose saved to another day travels to its new heading rather than
     cutting there; rows that arrive or leave disclose (no-yank clause). */
  let doseLog = $state<HTMLElement>();
  travelOnChange(
    () => [...(doseLog?.querySelectorAll<HTMLElement>('[data-travel-key]') ?? [])],
    (el) => el.dataset.travelKey ?? '',
    () => logRows
  );

  function loadEarlier() {
    windowDays += DOSE_LOG_WINDOW_DAYS;
  }

  let view = $state<'log' | 'schedule'>(page.url.searchParams.get('view') === 'schedule' ? 'schedule' : 'log');
  $effect(() => {
    const v = page.url.searchParams.get('view');
    if (v === 'schedule' || v === 'log') view = v;
  });
  /** The old intro, folded under the tab bar rather than printed over every
      row. Closed by default: the log opens on the log. */
  let attributionOpen = $state(false);
  let csvOpen = $state(false);

  /* Null when the row has no site rather than when the route has none: a
     dose imported without one shows no site line instead of a blank bullet. */
  const siteOf = (dose: DoseEvent): string | null => {
    if (isInjectionDose(dose)) return dose.injectionSite ? injectionSiteLabel(dose.injectionSite) : null;
    if (isTopicalDose(dose)) return dose.applicationSite ? applicationSiteLabel(dose.applicationSite) : null;
    return null;
  };

  const fmtDayLong = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });
  /* A day heading in the log names the weekday, which is how a person
     finds "the Tuesday I missed"; the year only when it is not this one. */
  const yearOf = (epochDay: number) => fmtDay(epochDay, { year: 'numeric' });
  const dayHeading = (epochDay: number) =>
    fmtDay(epochDay, { weekday: 'long', day: 'numeric', month: 'long', ...(yearOf(epochDay) === yearOf(today) ? {} : { year: 'numeric' }) });
  const fmtDayShort = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'short' });
  const whenOf = (dose: DoseEvent) => `${fmtDayShort(epochDayFromTimestamp(dose.timestamp))}, ${fmtTime(dose.timestamp)}`;

  /** What an auto-logged dose says about itself on its second line, or null for one the
      person logged. A skipped one says both things at once rather than wearing the status
      chip beside the marker: "skipped" and "was logged from your schedule" are one sentence
      about the same row. */
  const sourceNoteOf = (dose: DoseEvent): string | null => {
    if (dose.source !== 'schedule') return null;
    return dose.status === 'skipped' ? m.dose_from_schedule_skipped() : m.dose_from_schedule();
  };

  /* The correction, in one tap: the status flips and the source stays, so
     the row still says the schedule wrote it and now also says the person
     did not take it. Nothing else about the dose moves - the amount and the
     time are what the schedule said, and what is being corrected is whether
     it happened. */
  async function skipAutoLoggedDose(dose: DoseEvent) {
    await journal.doses.upsertDose({
      id: dose.id,
      timestamp: dose.timestamp,
      route: dose.route,
      dose: dose.dose,
      doseUnit: dose.doseUnit,
      status: 'skipped',
      scheduled: dose.scheduled,
      drug: dose.drug,
      source: 'schedule'
    });
  }

  const record = recordEditor<DoseEvent, DoseDraft>({
    upsert: async (draft) => {
      if (!editorCanSave) return false;
      const input = doseInputOfDraft(draft);
      if (!input) return false;
      const stored = allDoses.find((dose) => dose.id === draft.id);
      const fromSlot = openedFromSlot;
      const id = await journal.doses.upsertDose(stored?.source === 'schedule' ? { ...input, source: 'schedule' } : input);
      windowDays = Math.max(windowDays, today - epochDayFromTimestamp(input.timestamp));
      extendedTo = Math.max(extendedTo ?? today, epochDayFromTimestamp(input.timestamp));
      validationTouched = false;
      /* A dose logged from a waiting slot stays on the Schedule tab, where
         the row it filled is, and offers to take the dose back. */
      if (fromSlot) {
        toast(m.dose_saved(), {
          kind: 'dose-saved',
          actionLabel: m.delete_undo(),
          duration: UNDO_WINDOW_MS,
          onAction: () => void takeBackSlotDose(id)
        });
      } else {
        view = 'log';
        toast(m.dose_saved(), { kind: 'dose-saved' });
      }
    },
    // "Dose saved." above says it, with the handle the walkthrough grips.
    saved: () => null,
    remove: (id) => undoable((j) => j.doses.deleteDose(id)),
    findById: (id) => allDoses.find((dose) => dose.id === id)
  });
  let editor = $derived(record.editor);
  /** Set while the open editor came from a waiting schedule slot. */
  let openedFromSlot = $state(false);

  /* The two halves of the row swap below. `crossfade` cuts under reduced motion, but a
     row that changes into another one must still cross over, so there the swap
     runs on --dur-crossfade. */
  const swapDuration = (config: TransitionConfig) =>
    isReducedMotion() ? { ...config, duration: crossfadeDuration() } : config;
  const rowIn = (node: Element) => swapDuration(crossfade(node, undefined, { direction: 'in' }));
  const rowOut = (node: Element) => swapDuration(crossfade(node));

  /* Undo on a dose logged from a slot: the dose goes and the row is waiting again. */
  async function takeBackSlotDose(id: string) {
    try {
      await journal.doses.deleteDose(id);
      toast(m.dose_removed(), { kind: 'saved' });
    } catch (error) {
      console.error(error);
      toast(m.dose_undo_failed(), { kind: 'failed' });
    }
  }
  /** True only for a *new* dose, while it is genuinely ambiguous which of several active
      episodes it is for - not for editing an old dose, whose own drug (if any) is shown but
      never forced, and not merely for having more than one episode active, now that
      activeEpisode already resolves the common case on its own. */
  let editorNeedsDrugPick = $derived(
    editor !== null && !editor.id && activeDrugChoices.length > 1 && activeEpisode === null && !editor.drug
  );

  /* Which of the record's three lines is open.
     One at a time, which is `disclose`'s own cap: a second group open
     underneath the first is two heights animating over each other, and the
     line that closed still states its value, so nothing is lost by closing
     it. */
  type RecordGroup = 'what' | 'when' | 'status';
  let openGroup = $state<RecordGroup | null>(null);
  let validationTouched = $state(false);
  const toggleGroup = (group: RecordGroup) => (openGroup = openGroup === group ? null : group);

  /* Quick add's dose option: the log is the surface that records a dose, and it supports
     seeding, so arriving from the sheet opens the same editor its own add button opens
     rather than leaving the person to find it. The param is cleared as it is read, so going
     back or reloading never reopens the editor over an entry that was just saved - the same
     shape Home uses for its own one-shot params.

     Not a launch route: /doses is not in launch-routes.json and this is reached from inside
     the app only.

     Waits for the screen to be still. A view transition paints this screen as a snapshot
     above the app frame the sheet and its scrim are hosted in, so a sheet opened while Care
     is still leaving rose under the dose log's own list, the two overlapping for the whole
     of the arrival (about 400ms). The effect reads the flag first, so it runs again when
     the transition ends and the sheet rises over the settled log. */
  $effect(() => {
    if (!screenStill() || loading) return;
    const adding = page.url.searchParams.get('add') === '1';
    /* An address from before Care carried episode ids named the drug
       instead; it reached here in memory (journalTextParams.ts) and is
       rewritten to the episode it names, so return links and a reload
       keep it without the name. */
    const legacyDrug = sourceEpisodeId ? null : takeLegacyCareDrug();
    if (!adding && legacyDrug === null) return;
    const legacyEpisode = legacyDrug === null ? null
      : activeEpisodes.find((episode) => sameDrug(episode.drug, legacyDrug))
        ?? episodes.find((episode) => sameDrug(episode.drug, legacyDrug)) ?? null;
    const url = new URL(page.url.href);
    if (legacyEpisode) url.searchParams.set('episode', legacyEpisode.id);
    if (!adding) {
      if (legacyEpisode) void replaceRoute(url, { reset: false });
      return;
    }
    /* Seeded with the drug the caller already knew. Handed to openEditor rather than
       applied after it: this runs inside an effect, and `pickDrug` reads `editor` back,
       which would make the effect depend on the state it had just written - the loop the
       comment in openEditor below is about. A drug that is not one of the active ones falls
       through to the picker, same as arriving with no drug at all. */
    const episodeId = legacyEpisode?.id ?? sourceEpisodeId;
    openEditor(null, activeEpisodes.find((episode) => episode.id === episodeId)?.drug ?? null);
    // A shallow replacement leaves page.url unchanged and replays this arrival.
    url.searchParams.delete('add');
    url.searchParams.delete('drug');
    url.searchParams.delete('lane');
    void replaceRoute(url, { reset: false });
  });

  /* Same story as the regimen screen's: the clinician summary links a dose
     across a hash, the browser's anchor scroll fires before the log's
     liveQuery answers, and this is the second chance that actually sees the
     row. `deepLinkedDoseIndex` above is what gets the row into the DOM at
     all once the log batches - this only has to wait for the
     layout scrollToHash's own settle loop already handles. */
  $effect(() => {
    if (!loading && view === 'log' && !deepLinkedDoseUnavailable && deepLinkedDoseId && deepLinkedDoseIndex < 0) return;
    scrollToHash();
  });

  /* A slot that passed with nothing logged opens the editor on its own day
     and amount, for the regimen the Schedule tab is showing. */
  function openSlot(slot: DoseSlot, episode: RegimenEpisode) {
    validationTouched = false;
    openedFromSlot = true;
    const draft = newDoseDraft({
      today,
      epochDay: slot.epochDay,
      now: Date.now(),
      activeEpisode: episode,
      expectedAmount: slot.amount,
      doses,
      routeWords: ROUTE_OPTIONS,
      amountText: fmtAmountText
    });
    openGroup = draft.dose === '' ? 'what' : null;
    record.editor = draft;
  }

  function openEditor(dose: DoseEvent | null, seedDrug: string | null = null) {
    validationTouched = false;
    openedFromSlot = false;
    if (dose) {
      openGroup = null;
      record.editor = draftOfDose(dose, fmtAmountText);
      return;
    }
    const draft = newDoseDraft({
      today,
      now: Date.now(),
      activeEpisode,
      expectedAmount: scheduleView.reason === null ? expectedAmountOn(scheduleView.comparison, today) : null,
      doses,
      routeWords: ROUTE_OPTIONS,
      amountText: fmtAmountText
    });
    /* Seeded with the drug the caller named, before `editor` is written:
       quick add reaches this from inside the `?add=1` effect, and an effect
       that reads back a `$state` it has just written depends on it and so
       invalidates itself. Deciding `openGroup` from `editor.dose` rather than
       from the local looped until Svelte's depth guard stopped it, which is
       what the walkthrough's page-error check caught
       (effect_update_depth_exceeded, on quick add's dose row only - every
       other way in calls this from an event handler, where nothing is being
       tracked). */
    const seeded = seedDrug ? draftWithDrug(draft, activeEpisodes, seedDrug, ROUTE_OPTIONS, fmtAmountText) : draft;
    /* A line whose fact the app does not know opens as the fields that make
       one. Those are the two cases that also block the save: an amount
       nothing seeded, and several active episodes tied with no drug named
       yet. Everything else opens stated and closed. */
    openGroup = seeded.dose === '' || (activeDrugChoices.length > 1 && !seeded.drug) ? 'what' : null;
    record.editor = seeded;
  }

  /** Picking a drug in the disambiguation prompt. */
  function pickDrug(drug: string) {
    if (!editor) return;
    Object.assign(editor, draftWithDrug(editor, activeEpisodes, drug, ROUTE_OPTIONS, fmtAmountText));
  }

  /* What the record's three lines state, and the one rule they share: a
     line says the fact, never the question. The label of the field
     underneath stands in only where there is no fact yet - a new dose with
     nothing to seed an amount from - and the line marks itself unset so it
     does not read as a value.

     The drug is the episode covering the moment being logged, resolved the
     same way the log rows resolve it, so correcting a date in the editor
     moves the line onto the episode that really covered it. */
  let editorEpisode = $derived.by(() => {
    const draft = editor;
    if (!draft) return null;
    const at = activeEpisodesAt(episodes, draftTimestamp(draft.day, draft.time));
    if (draft.drug) return at.find((e) => sameDrug(e.drug, draft.drug)) ?? null;
    return at.length === 1 ? at[0] : null;
  });

  let editorHasAmount = $derived(editor !== null && (editor.status === 'skipped'
    ? isNonNegativeDoseAmount(parseDecimal(editor.dose))
    : isPositiveDoseAmount(parseDecimal(editor.dose))));
  /* A typed negative amount, on the dose or on the scheduled one of a changed dose. */
  let editorAmountNegative = $derived(editor !== null && (parseDecimal(editor.dose) < 0 ||
    (editor.status === 'changed' && parseDecimal(editor.scheduledDose) < 0)));
  let editorAmountText = $derived(
    editor && editorHasAmount ? `${editor.dose} ${editor.doseUnit}`.trim() : m.dose_label()
  );
  let editorDrugText = $derived(editor?.drug.trim() || editorEpisode?.drug || '');
  let editorRouteText = $derived.by(() => {
    if (!editor) return '';
    /* The middot, not a comma: it is the separator the log's own rows use
       between a route and a vehicle, and it carries the capital letter each
       of those labels legitimately has where a comma would not. */
    if (isInjectionDose(editor)) return `${routeLabel(editor.route)} · ${vehicleLabel(editor.vehicle)}`;
    return routeLabel(editor.route);
  });
  let editorWhenText = $derived(
    editor
      ? `${fmtDayShort(epochDayFromDateInputValueOrToday(editor.day))}, ${fmtTime(draftTimestamp(editor.day, editor.time))}`
      : ''
  );

  let editorIsInjection = $derived(editor !== null && isInjectionDose(editor));

  /** The map's two history marks, both read at the moment of the dose being
      logged rather than one from then and one from today. The
      recency shades every dot and the last injection rings one of them, so
      a dose being edited a fortnight back would otherwise carry a fill
      measured from today under a ring measured from then. For a new dose,
      which is nearly every dose, the moment is now and this is the read it
      always was.

      Both leave out the dose being edited, the way lastInjectionBefore
      already does on its own: a dose is never its own predecessor. */
  let editorMoment = $derived(editor ? draftTimestamp(editor.day, editor.time) : null);
  let dosesBeforeEditor = $derived.by(() => {
    const moment = editorMoment;
    if (moment === null) return allDoses;
    const editing = editor?.id;
    return allDoses.filter((d) => d.timestamp < moment && d.id !== editing);
  });
  let siteRecencyByKey = $derived(
    siteRecency(
      dosesBeforeEditor,
      editorMoment === null ? today : epochDayFromTimestamp(editorMoment)
    )
  );
  /** Read off the whole log rather than the 90-day window the list shows: a
      rotation site's last use routinely predates that window. */
  let lastUsedSite = $derived(
    editorMoment === null
      ? null
      : (lastInjectionBefore(dosesBeforeEditor, editorMoment)?.injectionSite ?? null)
  );
  let editorIsTopical = $derived(editor !== null && isTopicalDose(editor));
  /* An injection with no site picked yet cannot be saved: a rotation map
     nobody tapped would store an empty site and quietly break the rotation
     it exists for. Nor can a new dose while several episodes are active
     and none has been picked - that is exactly the ambiguity this ticket
     keeps the saved dose attributed to the drug the person chose. */
  /* A changed dose's scheduled amount that is typed but is not a number the app can keep. Blank is allowed: it means "as scheduled". */
  let editorScheduledUnreadable = $derived(editor !== null && editor.status === 'changed' &&
    editor.scheduledDose.trim() !== '' && !Number.isFinite(parseDecimal(editor.scheduledDose)));
  let editorCanSave = $derived(
    editor !== null &&
      editorHasAmount &&
      !editorAmountNegative &&
      !editorScheduledUnreadable &&
      (!editorIsInjection || editor.injectionSite !== '') &&
      (!editorIsTopical || editor.applicationSite !== '') &&
      (!editorNeedsDrugPick || editor.drug !== '')
  );

  /* Back to the Care lane the spine mark came from (sourceRecord.ts). */
  let returnHref = $derived(careLaneReturnHref(page.url));

  /* Latched: a reserve must not put its placeholder back. */
  let dosesRevealed = $state(false);
  $effect.pre(() => {
    if (!dosesRevealed && (!loading)) dosesRevealed = true;
  });
  const dosesEstimate = readReserve('doses');
  const dosesRemember = (px: number) => rememberReserve('doses', px);
</script>

<div class="screen">
  <!-- Doses opens from both the hub and regimen. Use back history when
       available and fall back to /more. -->
  <ScreenHeader title={m.doses()} back={returnHref}>
    {#snippet actions()}
      <button class="icon-btn press" data-save-csv aria-label={m.care_csv_save_doses()} onclick={() => (csvOpen = true)}>
        <Icon name="download" size={20} />
      </button>
      <button class="icon-btn press" data-add aria-label={m.doses_add_aria()} onclick={() => openEditor(null)}>
        <Icon name="plus" size={22} />
      </button>
    {/snippet}
  </ScreenHeader>

  <Segmented
    name={m.doses()}
    value={view}
    options={[
      { value: 'log', label: m.doses_view_log() },
      { value: 'schedule', label: m.doses_view_schedule() }
    ]}
    onChange={(v) => (view = v as 'log' | 'schedule')}
    key="doses-view"
  />

  <!-- The intro used to be the ScreenHeader's own subtitle, printed above
       every row whether or not anyone needed it. With the
       stock cards gone too, the log opens on the log now - this stays
       reachable folded, under the tab bar rather than over the rows. -->
  <button
    type="button"
    class="doses-attribution-toggle"
    aria-expanded={attributionOpen}
    data-attribution-toggle
    onclick={() => (attributionOpen = !attributionOpen)}
  >
    <span>{m.doses_attribution_disclosure()}</span>
    <span class="doses-attribution-chev"><Icon name="chevronDown" size={18} /></span>
  </button>
  {#if attributionOpen}
    <div class="disclosed" transition:disclose|local>
      <p class="muted small">{m.doses_intro()}</p>
    </div>
  {/if}

  <!-- Held at last visit's height until the reads answer, then faded in: a page-level skeleton swap cut this in at full opacity. -->
  <ReadReserve ready={dosesRevealed} estimate={dosesEstimate} onrest={dosesRemember}>
    {#if view === 'log'}
      {#if deepLinkedDoseUnavailable}
        <div class="screen-part" data-dose-unavailable>
          <Notice
            icon="info"
            key="dose-unavailable"
            role={roleAt(activeFlag.roles, SECTION_ROLE.doses)}
            title={m.dose_unavailable_title()}
          />
        </div>
      {/if}
      {#if doses.length}
        <div class="screen-part">
          <p class="muted small" style="margin:var(--space-3) 0">{m.doses_window({ days: windowDays })}</p>
          <div data-dose-log bind:this={doseLog}>
            <BatchedList items={logRows} key="doses" autoGrow={false}
              focusIndex={deepLinkedDoseIndex >= 0 ? deepLinkedDoseIndex : null} role={roleAt(activeFlag.roles, SECTION_ROLE.doses)}>
              {#snippet rows(shownRows)}
                {#each dayRows(shownRows) as item (item.key)}
                  <div class="rows-divide dose-log-row" class:is-day={item.row === null} data-dose-row={item.row?.dose.id}
                    data-travel-key={item.key} transition:disclose>
                    {#if item.row}
                      {@const { dose, attribution, drug, showAttribution, offersSkip } = item.row}
                      {@const site = siteOf(dose)}
                      {@const sourceNote = sourceNoteOf(dose)}
                      {#key sourceNote}
                        <div class:is-target-dose={dose.id === deepLinkedDoseId}
                          data-dose-target={dose.id === deepLinkedDoseId ? true : undefined} out:crossfade>
                          <ListRow
                            key={dose.id}
                            data-dose={dose.id}
                            id={dose.id}
                            title={`${drug ? `${drug} ` : ''}${fmtAmountText(dose.dose)} ${dose.doseUnit}`}
                            subtitle={[
                              [fmtTime(dose.timestamp), routeLabel(dose.route), site,
                                isInjectionDose(dose) && dose.vehicle ? vehicleLabel(dose.vehicle) : '']
                                .filter(Boolean).join(' · '),
                              sourceNote,
                              showAttribution ? attributionLabel(attribution) : '',
                              dose.scheduled ? m.doses_adherence_detail({ dose: fmtNumber(dose.scheduled.dose), unit: attribution.episode?.doseUnit ?? dose.doseUnit, route: routeLabel(dose.scheduled.route), time: fmtTime(dose.scheduled.timestamp) }) : ''
                            ]}
                            chevron={false}
                            onclick={() => openEditor(dose)}
                            action={offersSkip
                              ? {
                                  text: statusLabel('skipped'),
                                  label: m.dose_from_schedule_skip_action(),
                                  attrs: { 'data-dose-skip': dose.id },
                                  onclick: () => skipAutoLoggedDose(dose)
                                }
                              : undefined}
                          >
                            {#snippet trailing()}
                              {#if dose.status !== 'taken' && !sourceNote}
                                <span class="dose-status">{statusLabel(dose.status)}</span>
                              {/if}
                            {/snippet}
                          </ListRow>
                        </div>
                      {/key}
                    {:else if item.day !== null}
                      <h2 class="dose-day" data-dose-day={item.day}>{dayHeading(item.day)}</h2>
                    {/if}
                  </div>
                {/each}
              {/snippet}
            </BatchedList>
          </div>
          {#if hasOlderDoses}
            {@render earlierControl()}
          {/if}
        </div>
      {:else}
        <div class="screen-part">
          <Notice
            icon="pill"
            key="doses-empty"
            role={roleAt(activeFlag.roles, SECTION_ROLE.doses)}
            title={m.doses_empty_title()}
            text={m.doses_empty_body()}
            action={{ label: m.log_a_dose(), primary: true, onclick: () => openEditor(null) }}
          />
          {#if hasOlderDoses}
            {@render earlierControl()}
          {/if}
        </div>
      {/if}

      {#snippet earlierControl()}
        <div class="doses-earlier-wrap">
          <button class="btn btn-soft doses-earlier" data-doses-earlier onclick={loadEarlier}>
            <span>{m.doses_earlier()}</span>
          </button>
        </div>
      {/snippet}
    {:else}
      {#if activeDrugChoices.length > 1}
        <!-- Only drawn while more than one regimen is active: with
             at most one there is nothing to choose between, and the picker
             would be a control with a single, forced answer.

             Scoped to this tab alone, not to the Logged tab or the stock rows
             above it: those already say which drug each row is about (a log
             row's own trailing attribution, a stock row's own title), so
             nothing there was actually broken by more than one regimen being
             active. This tab was the one screen that had no single answer to
             give at all - `adherence_multiple_episodes` used to say so
             outright - which is the gap the ticket names. -->
        <div class="screen-part">
          <Segmented
            name={m.drug_label()}
            value={selectedRegimenDrug ?? ''}
            options={activeDrugChoices.map((drug) => ({ value: drug, label: drug }))}
            onChange={(v) => {
              pickedRegimenDrug = v;
              prefs.adherenceRegimenPick = v;
            }}
            key="doses-regimen"
          />
        </div>
      {/if}
      {#if scheduleView.reason === 'noEpisode'}
        <!-- Either nothing is in effect to compare against, or the read did not
             work. readGate.ts's rule for a screen that passes no failed snippet
             is that the two share the empty state, and this is the schedule
             view's: there is nothing to compare. -->
        <Notice icon="info" key="adherence-none" text={m.adherence_no_episode()} />
      {:else if scheduleView.reason === 'multipleEpisodes'}
        <!-- Reachable only when two active episodes share one drug name
              - the picker above already resolves the ordinary
             concurrent-regimens case to a single one. -->
        <Notice icon="info" key="adherence-multiple" text={m.adherence_multiple_episodes()} />
      {:else if scheduleView.reason === 'noSchedule'}
        <Notice
          icon="info"
          key="adherence-no-schedule"
          text={m.adherence_no_schedule({ drug: scheduleView.activeEpisode.drug })}
        />
      {:else}
        <!-- Every remaining reason is `null`, which is the one that means there is
             a comparison to show. Named rather than read through `scheduleView`
             so the branch below says `comparison.rows` where it means them; not
             `view`, which is the tab this screen is on. -->
        {@const comparison = scheduleView}
        <!-- A dose fills the first open slot of its day, so on a day with
             several doses only that one can be logged from its row. -->
        {@const loggable = new Set(
            comparison.comparison.rows
              .filter((r, i, all) => r.dose === null && all.findIndex((o) => o.dose === null && o.slot.epochDay === r.slot.epochDay) === i)
              .map((r) => `${r.slot.epochDay}-${r.slot.indexInDay}`)
          )}
        <div class="screen-part">
          <p class="muted small" style="margin:var(--space-3) 0">
            {m.adherence_for_episode({ drug: comparison.activeEpisode.drug })}
          </p>
          <ListCard role={roleAt(activeFlag.roles, SECTION_ROLE.schedule)}>
            {#each [...comparison.comparison.rows].reverse() as row (`${row.slot.epochDay}-${row.slot.indexInDay}`)}
              {@const slotKey = `${row.slot.epochDay}-${row.slot.indexInDay}`}
              <!-- The linked slot's own day, where the comparison reaches it: a
                   next dose for later than today has no row here yet - the
                   comparison is a past-facing read - so the highlight only ever
                   names a day that exists. -->
              <div class="rows-divide" class:is-target-slot={String(row.slot.epochDay) === targetSlotDate}>
                <!-- A waiting slot is a button and a filled one is not, so the row
                     is replaced when a dose lands in it (or leaves it): the two
                     cross over rather than cutting. -->
                {#key row.dose?.id ?? (loggable.has(slotKey) ? '' : 'later')}
                  <div in:rowIn out:rowOut>
                    <ListRow
                      static={!loggable.has(slotKey)}
                      data-slot={`${row.slot.epochDay}-${row.slot.indexInDay}`}
                      title={fmtDayLong(row.slot.epochDay)}
                      subtitle={[
                        comparison.schedule.dosesPerDay > 1 &&
                          m.adherence_slot_numbered({ index: row.slot.indexInDay + 1, count: comparison.schedule.dosesPerDay }),
                        row.slot.amount && m.adherence_slot_amount({ dose: fmtAmountText(row.slot.amount.dose), unit: row.slot.amount.doseUnit })
                      ]}
                      onclick={loggable.has(slotKey) ? () => openSlot(row.slot, comparison.activeEpisode) : undefined}
                    >
                      {#snippet trailing()}
                        {#if row.dose}
                          {fmtAmountText(row.dose.dose)} {row.dose.doseUnit} · {statusLabel(row.dose.status)}
                        {:else}
                          {m.adherence_nothing_logged()}
                        {/if}
                      {/snippet}
                    </ListRow>
                  </div>
                {/key}
              </div>
            {/each}
          </ListCard>

          {#if comparison.pauses.length}
            <SectionHeading text={m.adherence_paused_heading()} />
            <p class="muted small">{m.adherence_paused_note()}</p>
            <ListCard role={roleAt(activeFlag.roles, SECTION_ROLE.leftover)}>
              {#each comparison.pauses as pause (pause.id)}
                <ListRow
                  static
                  data-pause={pause.id}
                  title={pause.endEpochDay === null
                    ? m.adherence_paused_open({ from: fmtDayLong(pause.startEpochDay) })
                    : m.range_from_to({
                        from: fmtDayLong(pause.startEpochDay),
                        to: fmtDayLong(pause.endEpochDay)
                      })}
                  subtitle={pauseReasonLabel(pause.reason)}
                />
              {/each}
            </ListCard>
          {/if}

          {#if comparison.comparison.unmatched.length}
            <SectionHeading text={m.adherence_unmatched_heading()} />
            <p class="muted small">{m.adherence_unmatched_note()}</p>
            <ListCard role={roleAt(activeFlag.roles, SECTION_ROLE.leftover)}>
              {#each unmatchedRows as { dose, drug } (dose.id)}
                <ListRow
                  static
                  data-unmatched={dose.id}
                  title={doseRowTitle(drug, dose)}
                  subtitle={whenOf(dose)}
                />
              {/each}
            </ListCard>
          {/if}
        </div>
      {/if}
    {/if}
  </ReadReserve>

  <RecordSheet
    {record}
    handle="dose"
    newTitle={m.dose_new_sheet()}
    editTitle={m.dose_edit_sheet()}
    saveLabel={m.dose_save()}
    deleteLabel={m.dose_delete()}
    canSave={() => editorCanSave}
    showHeading={false}
    fields={doseFields}
    confirm={{
      title: m.dose_delete_sheet(),
      question: (dose) => m.dose_delete_question({
        dose: doseRowTitle(logRows.find((row) => row.dose.id === dose.id)?.drug ?? dose.drug ?? null, dose),
        when: whenOf(dose)
      }),
      hint: (dose) => logRows.find((row) => row.dose.id === dose.id)?.mayAutoLogAgain
        ? m.dose_delete_automatic_hint()
        : m.dose_delete_hint(),
      confirmLabel: m.dose_delete(),
      cancelLabel: m.cancel()
    }}
  />
  {#snippet doseFields(editor: DoseDraft)}
      <!-- The dose summary leads with the amount and drug. Sheet still names
           the dialog for assistive tech. Each value is a disclosure button with
           aria-expanded and opens its fields when correction is needed. Keep
           the site picker visible because the site changes from dose to dose.
           Use a press wash on full-width rows. -->
      <div class="dose-record">
        <button
          type="button"
          class="dose-line"
          class:is-unset={!editorHasAmount}
          aria-expanded={openGroup === 'what'}
          data-dose-what
          onclick={() => toggleGroup('what')}
        >
          <span class="dose-line-text">
            <span class="dose-line-lead">
              <span class="dose-line-amount">{editorAmountText}</span>
              <!-- Where several regimens are running and none has been
                   picked, the line says what is missing rather than saying
                   nothing: the group opens itself on this state, but it can
                   be closed again, and a Save that will not fire needs a
                   reason on screen. -->
              {#if editorDrugText}
                <span class="dose-line-drug">{editorDrugText}</span>
              {:else if editorNeedsDrugPick}
                <span class="dose-line-drug">{m.dose_drug_label()}</span>
              {/if}
            </span>
            <span class="dose-line-sub">{editorRouteText}</span>
          </span>
          <span class="dose-chev"><Icon name="chevronDown" size={20} /></span>
        </button>

        {#if openGroup === 'what'}
          <div class="disclosed" transition:disclose|local>
            {#if editorNeedsDrugPick}
              <!-- No visible legend: the line that opened this group already asks "Which
                   drug was this?", and a legend under it asked the same question a second
                   time. The group keeps the question as its accessible name. Picking one
                   answers it, so the chips close their own height then rather than leaving
                   in one frame. -->
              <div class="field" transition:disclose|local>
                <div class="tag-row" role="group" aria-label={m.dose_drug_label()}>
                  {#each activeDrugChoices as drug (drug)}
                    <button
                      type="button"
                      class="tag-chip press"
                      class:is-selected={sameDrug(editor!.drug, drug)}
                      aria-pressed={sameDrug(editor!.drug, drug)}
                      data-dose-drug={drug}
                      onblur={() => { validationTouched = true; }}
                      onclick={() => pickDrug(drug)}
                    >
                      {drug}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            <!-- Show the unit inside the amount box. The line above already names the dose.
                 Give both inputs accessible names. Field.svelte serves one control, so
                 this pair has its own wrapper. -->
            <div class="field">
              <div class="dose-amount">
                <input
                  class="dose-amount-num"
                  type="text"
                  autocomplete={journalTextAutocomplete()}
                  id="dose-amount"
                  name="dose-amount"
                  inputmode="decimal"
                  aria-label={m.dose_label()}
                  placeholder={m.dose_amount_placeholder()}
                  aria-invalid={validationTouched && !editorHasAmount}
                  aria-describedby={validationTouched && !editorCanSave ? 'dose-requirements' : undefined}
                  onblur={() => { validationTouched = true; }}
                  value={editor.dose}
                  oninput={(event) => { editor.dose = event.currentTarget.value; }}
                />
                <input autocomplete={journalTextAutocomplete()}
                  class="dose-amount-unit"
                  id="dose-unit"
                  name="dose-unit"
                  aria-label={m.unit_label()}
                  placeholder={m.dose_unit_placeholder()}
                  bind:value={editor.doseUnit}
                />
              </div>
            </div>

            <Field label={m.route_label()} legend>
              {#snippet children(id)}
                <div class="tag-row" role="group" aria-labelledby={id}>
                  {#each ROUTE_OPTIONS as option (option.value)}
                    <button
                      type="button"
                      class="tag-chip press"
                      class:is-selected={editor!.route === option.value}
                      aria-pressed={editor!.route === option.value}
                      data-route={option.value}
                      onclick={() => editor && (editor.route = option.value)}
                    >
                      {option.label}
                    </button>
                  {/each}
                </div>
              {/snippet}
            </Field>

            <!-- The vehicle belongs to what the dose was, not to where it
                 went: the line above already reads "Intramuscular, oil". -->
            {#if editorIsInjection}
              <Field label={m.dose_vehicle_label()} legend>
                {#snippet children(id)}
                  <div class="tag-row" role="group" aria-labelledby={id}>
                    {#each ['oil', 'aqueous'] as const as vehicle (vehicle)}
                      <button
                        type="button"
                        class="tag-chip press"
                        class:is-selected={editor!.vehicle === vehicle}
                        aria-pressed={editor!.vehicle === vehicle}
                        data-vehicle={vehicle}
                        onclick={() => editor && (editor.vehicle = vehicle)}
                      >
                        {vehicleLabel(vehicle)}
                      </button>
                    {/each}
                  </div>
                {/snippet}
              </Field>
            {/if}
          </div>
        {/if}

        <button
          type="button"
          class="dose-line"
          aria-expanded={openGroup === 'when'}
          data-dose-when
          onclick={() => toggleGroup('when')}
        >
          <span class="dose-line-text">
            <span class="dose-line-value">{editorWhenText}</span>
          </span>
          <span class="dose-chev"><Icon name="chevronDown" size={20} /></span>
        </button>

        {#if openGroup === 'when'}
          <div class="disclosed" transition:disclose|local>
            <div class="cd-endpoints">
              <Field label={m.date_label()} id="dose-day">
                {#snippet children(id)}
                  <DatePicker name="dose-day" bind:value={editor!.day} {id} />
                {/snippet}
              </Field>
              <Field label={m.time_label()} id="dose-time">
                {#snippet children(id)}
                  <TimePicker {id} name="dose-time" required bind:value={editor!.time} />
                {/snippet}
              </Field>
            </div>
          </div>
        {/if}

        <!-- The correction job, folded away. Logging a dose that happened
             and recording that one did not happen as scheduled are two
             jobs, and the second was costing the first a full-width
             segmented control and three more fields under it. It is one
             quiet line stating the status, and everything the correction
             needs is behind it. -->
        <button
          type="button"
          class="dose-line is-quiet"
          aria-expanded={openGroup === 'status'}
          data-dose-status
          onclick={() => toggleGroup('status')}
        >
          <span class="dose-line-text">
            <span class="dose-line-value">{statusLabel(editor.status)}</span>
          </span>
          <span class="dose-chev"><Icon name="chevronDown" size={20} /></span>
        </button>

        {#if openGroup === 'status'}
          <div class="disclosed" transition:disclose|local>
            <Field label={m.status_label()} legend>
              {#snippet children()}
                <Segmented
                  name={m.status_label()}
                  value={editor!.status}
                  options={STATUS_OPTIONS}
                  onChange={(v) => editor && (editor.status = v as DoseStatus)}
                />
              {/snippet}
            </Field>

            {#if editor.status === 'changed'}
              <div class="disclosed" transition:disclose|local>
                <FieldGroupHeading legend={m.dose_scheduled_legend()} />
                <div class="cd-endpoints">
                  <Field label={m.dose_scheduled_amount_label()} id="dose-scheduled-amount">
                    {#snippet children(id)}
                      <input
                        class="input"
                        type="text"
                        autocomplete={journalTextAutocomplete()}
                        aria-invalid={editorScheduledUnreadable}
                        {id}
                        name="dose-scheduled-amount"
                        inputmode="decimal"
                        value={editor.scheduledDose}
                        oninput={(event) => { editor.scheduledDose = event.currentTarget.value; }}
                      />
                    {/snippet}
                  </Field>
                  <Field label={m.dose_scheduled_time_label()} id="dose-scheduled-time">
                    {#snippet children(id)}
                      <TimePicker {id} name="dose-scheduled-time" required bind:value={editor!.scheduledTime} />
                    {/snippet}
                  </Field>
                </div>
                <Field label={m.dose_scheduled_route_label()} legend>
                  {#snippet children(id)}
                    <div class="tag-row" role="group" aria-labelledby={id}>
                      {#each ROUTE_OPTIONS as option (option.value)}
                        <button
                          type="button"
                          class="tag-chip press"
                          class:is-selected={editor!.scheduledRoute === option.value}
                          aria-pressed={editor!.scheduledRoute === option.value}
                          onclick={() => editor && (editor.scheduledRoute = option.value)}
                        >
                          {option.label}
                        </button>
                      {/each}
                    </div>
                  {/snippet}
                </Field>
              </div>
            {/if}
          </div>
        {/if}
      </div>

      <!-- The one thing a regimen cannot know, so the one thing still drawn
           as a control: a rotation only works if every dose says where it
           went. Left outside the record and above the save, where it reads
           as the question the sheet is actually asking. -->
      {#if editorIsInjection}
        <!-- The transition lands on this wrapper rather than inside
             Field.svelte: a transition: directive attaches to the element
             it is written on, which a component boundary can't forward. -->
        <div transition:disclose|local>
          <Field label={m.dose_injection_site_label()} legend>
            {#snippet children()}
              <p class="muted small">{m.dose_injection_site_hint()}</p>
              <InjectionSiteMap
                value={editor!.injectionSite}
                lastUsed={lastUsedSite}
                recency={siteRecencyByKey}
                onChange={(site) => editor && (editor.injectionSite = site)}
              />
            {/snippet}
          </Field>
        </div>
      {/if}

      {#if editorIsTopical}
        <!-- A flat row of chips, not the rotation map: a patch or gel site is
             not rotated on an injection site's schedule. -->
        <Field label={m.dose_app_site_label()} legend>
          {#snippet children(id)}
            <div class="tag-row" role="group" aria-labelledby={id}>
              {#each APPLICATION_SITES as site (site)}
                <button
                  type="button"
                  class="tag-chip press"
                  class:is-selected={editor!.applicationSite === site}
                  aria-pressed={editor!.applicationSite === site}
                  data-app-site={site}
                  onclick={() => editor && (editor.applicationSite = site)}
                >
                  {applicationSiteLabel(site)}
                </button>
              {/each}
            </div>
          {/snippet}
        </Field>
      {/if}

      <!-- Beside Save whenever Save is refused, from the first frame: an injection opens
           with no site picked and a dose that several regimens could own opens with no
           drug, and a greyed button with no reason was the whole of what those sheets said.
           The fields themselves only turn invalid once they have been left. -->
      {#if !editorCanSave}
        <div id="dose-requirements" class="muted small" aria-live="polite" transition:disclose|local>
          <!-- The amount comes with the drug where a regimen sets one, so it
               is not asked for while the drug still is. -->
          {#if editorAmountNegative}<p transition:disclose|local>{m.dose_amount_not_negative()}</p>
          {:else if editorHasAmount && editorScheduledUnreadable}<p transition:disclose|local>{m.dose_amount_required()}</p>
          {:else if !editorHasAmount && !editorNeedsDrugPick}<p transition:disclose|local>{editor.status === 'skipped' ? m.dose_amount_required() : m.dose_amount_positive_required()}</p>{/if}
          {#if editorNeedsDrugPick}<p transition:disclose|local>{m.dose_drug_required()}</p>{/if}
          {#if editorIsInjection && !editor.injectionSite}<p transition:disclose|local>{m.dose_injection_site_required()}</p>{/if}
          {#if editorIsTopical && !editor.applicationSite}<p transition:disclose|local>{m.dose_app_site_required()}</p>{/if}
        </div>
      {/if}
  {/snippet}

  <CareCsvSheet bind:open={csvOpen} area="doses" />
</div>

<style>
  /* A fixed overlay sits on the app edge, outside screen block spacing. */
  .screen :global(.sheet-scrim) {
    margin: 0;
  }

  /* The old intro, folded: a quiet row rather than a full-width
     card, since it is a hint about bookkeeping rather than a reading. */
  .doses-attribution-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) 0;
    margin: var(--space-2) 0;
    border: 0;
    background: none;
    color: var(--text-2);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }
  .doses-attribution-chev {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    transition: transform var(--dur-med) var(--ease-out);
  }
  .doses-attribution-toggle[aria-expanded='true'] .doses-attribution-chev {
    transform: rotate(180deg);
  }

  /* A day is a group of rows, said by space and a heading rather than by
     more hairlines: the rule above and below a heading row would sit one
     heading-height apart and read as a stray box. */
  .dose-log-row {
    transition: translate var(--dur-med) var(--ease-out);
  }

  .rows-divide.is-day::before,
  .is-day + .rows-divide::before {
    content: none;
  }

  .dose-day {
    padding: var(--space-5) 0 var(--space-1);
    margin: 0;
    color: var(--text-2);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .dose-status {
    padding: 2px 8px;
    border-radius: var(--r-block);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  /* The record's three lines. Uncontained: the sheet
     is already the app's second surface and a panel drawn inside it would be
     a card inside a card. What divides the lines is the hairline a list row
     uses, so the three read as one object rather than as three blocks. */
  .dose-line {
    width: 100%;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: var(--touch-target);
    padding: var(--space-3) 0;
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-out);
  }

  /* Tier 1: a row the width of the screen fills rather than scales, because
     scaling one moves the sheet it sits in. The fill is neutral rather than
     a role wash - the kit's role tokens are keyed to its own surfaces, and
     an editor spends almost none of the flag. */
  .dose-line:active {
    background: var(--surface-2);
  }

  .dose-line + .dose-line,
  .disclosed + .dose-line {
    border-top: 1px solid var(--hairline);
  }

  .dose-line-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  /* The amount and the drug sit on one line as one statement: the figure in
     the display face at the screen-title size, the drug beside it in body
     text. Baseline-aligned, so the two read as a phrase and not as a heading
     with a caption wedged next to it. */
  .dose-line-lead {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .dose-line-amount {
    font-family: var(--font-display);
    font-size: var(--text-2xl);
    font-weight: var(--weight-display);
    letter-spacing: var(--display-track);
    line-height: var(--leading-display);
  }

  .dose-line-drug {
    font-size: var(--text-md);
    color: var(--text-2);
  }

  /* Nothing seeded an amount, so the line is showing the label of the field
     open underneath it rather than a value. Said in the secondary colour so
     it does not read as one. */
  .dose-line.is-unset .dose-line-amount {
    color: var(--text-2);
  }

  .dose-line-sub {
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .dose-line-value {
    font-size: var(--text-md);
  }

  /* The status line. Quiet on purpose: "Taken" is the answer on almost every
     dose ever logged, and the line exists so the other two answers are one
     tap away rather than to be read every time. */
  .dose-line.is-quiet .dose-line-value {
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .dose-chev {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    color: var(--text-2);
    transition: transform var(--dur-med) var(--ease-out);
  }

  /* The chevron says what happened, which is also what carries the state
     under reduced motion: the rotation lands instantly there (the 1ms clamp
     on --dur-med) instead of being dropped. */
  .dose-line[aria-expanded='true'] .dose-chev {
    transform: rotate(180deg);
  }

  /* The amount and unit share a box, with room to edit either value. */
  .dose-amount {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
    max-width: 22rem;
    background: var(--surface);
    border: var(--edge-control);
    border-radius: var(--r-block);
    padding: 0 var(--space-4);
    min-height: var(--touch-target);
    transition: border-color var(--dur-fast) var(--ease-out);
  }

  .dose-amount:focus-within {
    border-color: var(--accent);
  }
  :global(:root[data-input='pointer']) .dose-amount:focus-within {
    border-color: var(--input-edge);
  }

  /* The floor stays on the inputs, not only on the box around them. The box
     is a plain div: it labels nothing and focuses nothing, so 48px of it
     with a 20px input centred inside is 28px of dead height that looks
     tappable and is not. Keep a 48dp target for
     the sheet's only text entry. */
  .dose-amount input {
    color: var(--text);
    background: none;
    border: 0;
    padding: 0;
    min-width: 0;
    min-height: var(--touch-target);
  }

  .dose-amount input:focus {
    outline: none;
  }

  .dose-amount-num {
    flex: 2;
    width: 0;
  }

  .dose-amount-unit {
    flex: 1;
    width: 0;
    color: var(--text-2);
  }

  .is-target-dose,
  .rows-divide.is-target-slot {
    background: var(--surface-2);
    border-radius: var(--r-block);
  }

  .doses-earlier-wrap {
    margin-top: var(--space-3);
  }

  .doses-earlier {
    width: 100%;
  }
</style>
