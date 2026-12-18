<script lang="ts">
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import { page } from '$app/state';
  import SourceRecordHandoff from '#lib/components/SourceRecordHandoff.svelte';
  import { listReturnTo, sourceReturnTo } from '#lib/navigation/sourceRecord.ts';
  import { replaceRoute, smartBackSettled } from '#lib/navigation/smart-back.ts';
  import { rovingRadio } from '#lib/components/rovingRadio.ts';
  import { flushSync, onDestroy, onMount, tick, untrack } from 'svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { attempt, writer } from '#lib/stores/attempt.svelte.ts';
  import {
    todayEpochDay,
    epochDayFromDateInputValue,
    dateInputValueFromEpochDay,
    timestampAtLocalTime
  } from '#lib/data/epochDay.ts';
  import { timeInputValue } from '#lib/data/doseDraft.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { fmtAmountText, fmtDay, fmtTime } from '#lib/data/dates.ts';
  import { journal, liveQuery, onFirstResult } from '#lib/data/live/journal.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import { entrySession } from '#lib/components/entrySession.svelte.ts';
  import { ATTACHMENT_SECTIONS, ENTRY_SECTIONS, sectionState, type EntrySection } from '#lib/data/entrySections.ts';
  import { arrivalStep, ENTRY_STEPS, nextStep, previousStep, stepsShown, type EntryStep, type StepContent } from '#lib/data/entrySteps.ts';
  import { debriefListItems } from '#lib/data/journal/debriefNote.ts';
  import { roomAnswersFor } from '#lib/stores/inTheRoom.ts';
  import { localStorageEntryDraft } from '#lib/data/entryDraftStore.ts';
  import { bootState, journalDataKey } from '#lib/stores/boot.svelte.ts';
  import { isLockedNow } from '#lib/stores/lock.svelte.ts';
  import { activeEpisodesAt, sameDrug } from '#lib/data/regimenEpisode.ts';
  import { episodesWithNoDoseLogged, remainingAfterOneDose } from '#lib/data/quickLogChip.ts';
  import { matchDoseRoute } from '#lib/data/doseSchedule.ts';
  import { stockRemainingLabel } from '#lib/data/vocabulary/stockLabel.ts';
  import { startOfDayTimestamp } from '#lib/data/epochDay.ts';
  import { cycleTrackingVisible } from '#lib/data/cycleTracking.ts';
  import { areaQuiet } from '#lib/data/areaState.ts';
  import type { NormalizedPhoto } from '#lib/data/journal/photos.ts';
  import { claimPendingPhotos, pickPhotos, type ReferencePhoto } from '#lib/stores/photoPicking.ts';
  import { photoReview } from '#lib/stores/photoReview.svelte.ts';
  import { pickRecording, startRecording, type ActiveRecording } from '#lib/stores/voiceRecording.ts';
  import { claimVideo, startVideoRecording, takeVideo, VideoDeferredError, type ActiveVideoRecording, type CameraRefusal, type VideoSource } from '#lib/stores/videoRecording.ts';
  import { VIDEO_MAX_DURATION_MS } from '#lib/data/videoNotes/limits.ts';
  import { isNative } from '#lib/platform.ts';
  import { claimPending, holdPending } from '#lib/stores/pendingPick.ts';
  import { isSessionLocked } from '#lib/stores/lock.svelte.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { spaceShortage } from '#lib/data/spaceShortage.ts';
  import type { GenderDimension } from '#lib/data/types.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import { roleAttrs } from '#lib/components/kit/role.ts';
  import { entryContainerName } from '#lib/motion/container.svelte.ts';
  import Icon from '#lib/components/Icon.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import { fitHeight, followReveal } from '#lib/components/sectionReveal.ts';
  import Field from '#lib/components/kit/Field.svelte';
  import PhotoDayPromptSheet from '#lib/components/kit/PhotoDayPromptSheet.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import MoodPicker from '#lib/components/MoodPicker.svelte';
  import DimensionSlider from '#lib/components/DimensionSlider.svelte';
  import TagPicker from '#lib/components/TagPicker.svelte';
  import BodyRegionPicker from '#lib/components/BodyRegionPicker.svelte';
  import PhotoThumb from '#lib/components/PhotoThumb.svelte';
  import PhotoAlignmentReview from '#lib/components/PhotoAlignmentReview.svelte';
  import PhotoViewer from '#lib/components/PhotoViewer.svelte';
  import VoicePlayer from '#lib/components/VoicePlayer.svelte';
  import VideoNotePlayer from '#lib/components/VideoNotePlayer.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import DiscardSheet from '#lib/components/kit/DiscardSheet.svelte';
  import EffectPickerSheet from '#lib/components/EffectPickerSheet.svelte';
  import { offeredEffectTypes } from '#lib/data/effectPicker.ts';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import { sayMoved } from '#lib/stores/sayMoved.ts';
  import EntryMoveSheet from '#lib/components/EntryMoveSheet.svelte';
  import Skeleton from '#lib/components/Skeleton.svelte';
  import SaveBar from '#lib/components/SaveBar.svelte';
  import EntryFirstStep from '#lib/components/EntryFirstStep.svelte';
  import StepProgress from '#lib/components/StepProgress.svelte';
  import { scrollCues } from '#lib/components/scrollCues.ts';
  import { moodToApply } from '#lib/components/seedMoodArrival.ts';
  import { cssPart, footContinue, stepScrub, stepTravel } from '#lib/motion/entryStep.ts';
  import type { ScrubPart, StepScrub } from '#lib/motion/entryStep.ts';
  import { whenIdle } from '#lib/idle.ts';
  import { armStepPreview, onStepPreviewDrawable, registerStepBack } from '#lib/navigation/stepBack.ts';
  import { focusNamedTarget } from '#lib/navigation/arrivalFocus.ts';
  import { collapse, crossfade, disclose, discloseWidth, resize } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, EASE_OUT, fadeOnly, isReducedMotion, motionDuration, scrollBehavior } from '#lib/motion/tokens.ts';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';

  let {
    epochDay,
    entryId,
    seedMood,
    debriefForAppointment,
    openSection
  }: {
    epochDay?: number;
    entryId?: number;
    seedMood?: number | null;
    /** The appointment this new entry debriefs, by id, arriving as a query param the same
        way `seedMood` does. Opens the entry under the debrief scaffold once on mount and
        links the saved entry back to the appointment in the same transaction - never on an
        edit of an existing entry, the same "creation aid, not an editing one" rule the
        prompt already follows. */
    debriefForAppointment?: string;
    /** A chip section a new entry opens with, from the address (`?open=`).
        A resumed draft keeps its own open section. */
    openSection?: EntrySection;
  } = $props();

  /* The editor is a writing surface rather than a set of areas to look at,
     so it spends almost none of the flag: what colour it does take goes on
     the two things that are not fields - the guided prompt. Role 0, the only index guaranteed to be a colour
     on every palette, since there is no reading order to follow with one
     role in play. The attachments surface below is deliberately uncoloured;
     everything inside it is a photograph or a waveform bringing its own. */
  let role = $derived(roleAt(activeFlag.roles, 0));

  /* An entry to edit is a round trip away now, so the draft cannot be built
     during initialisation the way it was over the synchronous store. The
     route wraps this component in {#key}, so a different entry or day mounts
     a fresh editor and this loads once.

     What keeps a re-run from throwing away what the user typed is
     `onFirstResult`, which fills the draft from the first result and never
     again - not the query's dependencies, which this no longer names. */
  let loaded = liveQuery((j) => (entryId != null ? j.entries.getEntry(entryId) : Promise.resolve(undefined)));
  let existing = $derived(loaded.value);
  let day = $derived(existing?.epochDay ?? epochDay ?? untrack(currentDay));

  /* New entries share one draft across entrySteps. The first step
     is enough to save. Existing entries keep one page. ?open=
     starts a new entry at the requested section's step.

     Steps stay out of browser history. Header Back, Android gestures
     and the browser's leave guard all return through the same steps. */
  // svelte-ignore state_referenced_locally
  const stepped = entryId == null;
  /* The marks step holds mode and tags, so it is there while either has
     something to pick. */
  const hasTags = () => vocabulary.visibleTagGroups.some((group) => group.tags.length > 0);
  const hasMarks = () => vocabulary.visiblePresentations.length > 0 || hasTags();
  // svelte-ignore state_referenced_locally
  let step = $state<EntryStep>(
    stepped ? arrivalStep(openSection, stepsShown({ marks: hasMarks(), body: vocabulary.visibleBodyRegions.length > 0 })) : 'writing'
  );
  /** Which way the last change went, so a step back runs the film backwards. */
  let steppingBack = $state(false);
  /** A back gesture is drawing the step back: the first step is drawn under the second, and
      the way on under the finish control. */
  let previewing = $state(false);
  /** The swap after a drawn step back, which has nothing left to move. */
  let instantStep = $state(false);

  // Route keys mount a new session for each entry or day.
  // epochDay is todayEpochDay() at mount on purpose, so a draft keeps its date across midnight; other day reads follow currentDay.
  // svelte-ignore state_referenced_locally
  const session = entrySession({
    entryId, epochDay: epochDay ?? todayEpochDay(), seedMood,
    entries: journal.entries,
    draftStore: localStorageEntryDraft(journalDataKey),
    preparing: () => loaded.loading || mediaPreparing,
    creation: () => ({ debriefForAppointment }),
    destination: () => () => listReturnTo(page.url) ?? sourceReturnTo(page.url) ?? '/',
    navigate: async (destination) => {
      const target = listReturnTo(page.url) ?? sourceReturnTo(page.url);
      if (target) await smartBackSettled(target);
      else await replaceRoute(destination);
    },
    ownsDeparture: (departure) => {
      if (departure.type !== 'popstate' || (departure.delta ?? 0) >= 0 || !canStepBack()) return false;
      if (stepBehind) void goToStep(stepBehind);
      return true;
    }
  });
  let entryDraft = $derived(session.draft);
  /* A new seedMood arriving on a new entry that is already open (a second
     face touched on the check-in notification) puts that face on the draft. */
  // svelte-ignore state_referenced_locally
  let lastSeed = seedMood;
  $effect(() => {
    const arrived = moodToApply(lastSeed, seedMood);
    lastSeed = seedMood;
    if (arrived != null && entryId == null) untrack(() => entryDraft.setMood(arrived));
  });
  let saving = $derived(session.saving);
  const guard = session.guard;
  const prepareDraft = session.prepare;
  const leave = session.leave;
  /* Before the mirror is read, so a resumed draft's own open section wins
     over the address's. */
  // svelte-ignore state_referenced_locally
  if (entryId == null && openSection) session.draft.setOpenSection(openSection);
  // svelte-ignore state_referenced_locally
  const persistedRestore = entryId == null ? session.resume() : Promise.resolve();
  /* Opened from the address, the open section and the chip row over it
     are scrolled into view once they are drawn: below Mode and Gender the
     section would otherwise open out of sight. A smooth scroll rather than
     followReveal, which follows a section's growth and has none to follow
     here, so it would jump the whole distance in one frame. */
  // svelte-ignore state_referenced_locally
  let revealFromAddress = entryId == null && openSection ? openSection : null;
  $effect(() => {
    if (!revealFromAddress || !stepScreen || entryDraft.openSection !== revealFromAddress) return;
    const section = shownPart()?.querySelector<HTMLElement>(`[data-editor-section="${revealFromAddress}"]`);
    if (!section) return;
    revealFromAddress = null;
    const region = stepScreen.closest<HTMLElement>('[data-app-scroll-region]');
    if (!region) return;
    /* The section's foot to the region's, the edge followReveal brings it
       to, so the chip row directly above it stays in view. Measured once the
       arrival has settled: started during it, the main thread stalled for
       ~180ms mid-scroll and the next frame landed 92px further on, and the
       save bar rising afterwards shortened the region by 196px and left the
       section under it. So after the idle callback, and after every finite
       animation on the page has finished (two seconds at most). */
    const started = performance.now();
    const settled = () => {
      const moving = document
        .getAnimations()
        .some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
      if (moving && performance.now() - started < 2000) return requestAnimationFrame(settled);
      const travel = section.getBoundingClientRect().bottom - region.getBoundingClientRect().bottom;
      if (travel > 0) region.scrollBy({ top: travel, behavior: scrollBehavior() });
    };
    requestIdleCallback(settled, { timeout: 1000 });
  });
  onFirstResult(loaded, (entry) => { if (entryId != null) void session.resume(entry); });

  /* Curation metadata, read once like the rest of `existing` and kept in its own local
     state rather than `entryDraft`: starring an existing entry is its own mutation
     (setEntryStarred), and `loaded`'s deliberately empty table list (see above) means it
     will not refresh itself from elsewhere either.

     A new entry has no id to write `setEntryStarred` against yet, so toggling one before
     the first save only flips this local flag - "starred before it is saved". The journal
     includes that flag in the creation transaction. An existing entry keeps writing
     immediately, the same as it always has. */
  let starred = $derived(session.starred);

  /* One star write at a time, so a failed one can go back to what was
     stored: two taps racing two failures used to leave the star showing
     the opposite of the journal. */
  const starWrite = writer();
  async function toggleStarred() {
    if (starWrite.busy) return;
    const next = !starred;
    session.starred = next;
    if (!existing) return;
    const id = existing.id;
    // The star goes back if the write does not land, with a toast saying so.
    if (!(await starWrite.run(() => journal.entries.setEntryStarred(id, next), m.write_failed()))) session.starred = !next;
  }

  /* A saved entry's day and time change as their own write, the way the star does, rather
     than waiting for Save: the entry moves and nothing else does (moveEntry), so unsaved
     edits in this editor stay as they are. The draft is told afterwards (session.retime),
     or the next Save would send the old day back. The change says it worked and offers Undo
     for as long as a toast lasts; Undo is the same write with what was stored before. The
     control is drawn from the first frame, unusable until the entry arrives, so it never
     pops in beside the date line when the read lands. */
  let moveOpen = $state(false);
  let moveDay = $state('');
  let moveTime = $state('');
  const moveWrite = writer();
  const whenText = (epochDay: number, timestamp: number) =>
    `${fmtDay(epochDay, { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(timestamp)}`;
  function movedTo() {
    const epochDay = epochDayFromDateInputValue(moveDay);
    return epochDay == null || !moveTime ? null : { epochDay, timestamp: timestampAtLocalTime(epochDay, moveTime) };
  }
  let moveUnchanged = $derived.by(() => {
    const to = movedTo();
    return !existing || !to || (to.epochDay === existing.epochDay && to.timestamp === existing.timestamp);
  });
  function openMove() {
    if (!existing) return;
    moveDay = dateInputValueFromEpochDay(existing.epochDay);
    moveTime = timeInputValue(existing.timestamp);
    moveOpen = true;
  }
  async function writeMove(id: number, to: { epochDay: number; timestamp: number }): Promise<boolean> {
    const landed = await moveWrite.run(() => journal.entries.moveEntry(id, to), m.write_failed());
    if (landed) session.retime(to.epochDay, to.timestamp);
    return landed;
  }
  async function saveMove() {
    const to = movedTo();
    if (!existing || !to || moveUnchanged) return;
    const id = existing.id;
    const before = { epochDay: existing.epochDay, timestamp: existing.timestamp };
    if (!(await writeMove(id, to))) return;
    moveOpen = false;
    sayMoved(m.entry_moved_toast({ when: whenText(to.epochDay, to.timestamp) }), m.delete_undo(), async () => {
      if (await writeMove(id, before)) toast(m.entry_move_undone({ when: whenText(before.epochDay, before.timestamp) }), { kind: 'saved' });
    });
  }

  /* Same reasoning as toggleStarred above, but for one stored photo: the
     draft's copy of it has to be updated by hand too, or the star shown
     here would go stale the moment the write lands. */
  async function togglePhotoStarred(index: number) {
    const item = entryDraft.photos[index];
    if (item.kind !== 'stored') return;
    const next = !item.photo.starred;
    if (!(await attempt(() => journal.photos.setStarred(item.photo.id, next), m.write_failed()))) return;
    entryDraft.photos = entryDraft.photos.map((p, i) =>
      i === index && p.kind === 'stored' ? { ...p, photo: { ...p.photo, starred: next } } : p
    );
  }

  onDestroy(() => session.dispose(isLockedNow(bootState.accessMode)));

  let deleteOpen = $state(false);
  let promptDismissed = $state(false);
  /* Guided prompts are an entry-creation aid, not something to
     surface while editing an already-saved entry - `entryId` is undefined
     only for a new one. Read once, like `seedMood` above: the route wraps
     this component in {#key}, so a fresh editor always means a fresh
     prompt, never a stale one left over from a previous mount. */
  // svelte-ignore state_referenced_locally
  let prompt = $state<string | null>(
    entryId == null && prefs.guidedPromptsEnabled ? vocabulary.randomPrompt() : null
  );

  /* The debrief offer's deep link: applied once, the
     same "read once at mount" rule `prompt` above follows, and only for a
     new entry - taking the offer never reaches an existing one. It opens
     under the "How did it go?" scaffold. */
  // svelte-ignore state_referenced_locally
  if (entryId == null && debriefForAppointment != null) {
    if (entryDraft.note === '') entryDraft.setNote(m.prompt_appointment_debrief());
    void prepareDraft(() => fillDebriefPrefill(debriefForAppointment));
  }

  /* Prefill the debrief with answers from the room, paired with their questions, then dated
     labs and side effects since the visit. Read the in-room state without consuming it so a
     discarded draft can be started again. Resolve the visit date from its ID. If it is
     missing, keep the answers and omit the dated list. debriefNote.ts merges the list
     without locale dependencies.

     Append both sections in one write only while the note still matches the scaffold.
     Preserve typing and restored drafts. With no answers or dated items, leave the scaffold
     alone. */
  async function fillDebriefPrefill(appointmentId: string) {
    // Awaited first, deterministically: a restored process-death draft is
    // the person's own unsaved work and always wins the race against this
    // function's own two reads, rather than whichever happens to resolve
    // last.
    await persistedRestore;
    const { readLabResultsInRange } = await import('#lib/data/journal/clinicianSummary.ts');
    const appointment = await journal.appointments.getAppointment(appointmentId);
    const [labs, sideEffects] = appointment
      ? await Promise.all([
          readLabResultsInRange(journal.labs, appointment.epochDay, todayEpochDay()),
          journal.sideEffects.getSideEffectsInRange(appointment.epochDay, todayEpochDay())
        ])
      : [[], []];
    const items = debriefListItems(labs, sideEffects);
    const answers = roomAnswersFor(appointmentId);
    if (!items.length && !answers.length) return;
    if (entryDraft.note !== m.prompt_appointment_debrief()) return;

    const sections: string[] = [];
    if (answers.length) {
      const pairs = answers.map((pair) => `${pair.question}\n${pair.answer}`);
      sections.push(`${m.debrief_room_heading()}\n${pairs.join('\n\n')}`);
    }
    if (items.length) {
      const lines = items.map(
        (item) => `${fmtDay(item.epochDay, { day: 'numeric', month: 'short', year: 'numeric' })}: ${item.text}`
      );
      sections.push(`${m.debrief_since_heading()}\n${lines.join('\n')}`);
    }
    entryDraft.setNote([entryDraft.note, ...sections].join('\n\n'));
  }

  /* The union of the ticked scales and the entry's own: an entry logged
     when more was ticked keeps its extra scales on screen (marked below),
     instead of silently dropping their history on save. */
  let dims = $derived.by(() => {
    const active = vocabulary.activeDimensions;
    const extras = Object.keys(entryDraft.dims)
      .filter((key) => !active.some((d) => d.key === key))
      .map((key) => vocabulary.dimensions.find((d) => d.key === key))
      .filter((d): d is GenderDimension => !!d);
    return [...active.map((dim) => ({ dim, ticked: true })), ...extras.map((dim) => ({ dim, ticked: false }))];
  });
  let isToday = $derived(day === currentDay());
  /* The header's own subtitle, so it sits 12 under the field the way every
     screen's does (components.css), rather than a paragraph of the editor's
     own that had to guess the header's spacing and twice guessed wrong. An
     existing entry's day is a read away; until it lands the line holds its
     height blank rather than naming today, which is the wrong day for
     almost every entry anyone reopens. */
  /* On a step the line shares its width with the step's progress, so the
     day is named in short: the long form wrapped to two lines
     at 360px. */
  let dateLine = $derived(
    entryId != null && !existing
      ? '\u00a0'
      : `${isToday ? `${m.today()} · ` : ''}${fmtDay(day, stepped ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long', day: 'numeric', month: 'long' })}${existing ? ` · ${fmtTime(existing.timestamp)}` : ''}`
  );

  /* The chip row and the section it opens. Nothing
     takes the focus on arrival, a new entry included: a focused note put
     the keyboard over half the editor before anyone asked to type
     (tests/guards/no-auto-keyboard.mjs). */
  let moodsEl = $state<HTMLElement | undefined>();

  function sectionName(section: EntrySection): string {
    switch (section) {
      case 'tags':
        return m.tags_label();
      case 'body':
        return m.body_map_title();
      case 'photos':
        return m.photos_label();
      case 'voice':
        return m.entry_chip_voice();
      case 'video':
        return m.entry_chip_video();
    }
  }

  /* A second tap on the open chip closes it; a tap on another chip swaps
     the section. The open chip is draft state (entryDraft.ts), so the
     process-death mirror carries it. */
  const MEDIA_SECTIONS: readonly EntrySection[] = ['photos', 'voice', 'video'];
  /* The leaving kind's tiles fade where they stood, out of the flow: the
     surface holds one kind at a time, so where they stood is its top,
     whichever of the three is arriving before or after them in the
     markup. */
  function mediaOut(node: Element) {
    const el = node as HTMLElement;
    const width = el.offsetWidth;
    Object.assign(el.style, { position: 'absolute', top: '0', left: '0', width: `${width}px`, pointerEvents: 'none' });
    return { duration: motionDuration('--dur-fast'), easing: EASE_OUT, css: (t: number) => `opacity: ${t}` };
  }

  /* The arriving kind's tiles hold back for the first 25% of --dur-med, so
     they come up after the leaving ones (mediaOut, --dur-fast)
     have gone rather than over them. Held in the curve, not by a delay,
     so the first frame already has them at nil. */
  function mediaIn(_node: Element) {
    return {
      duration: motionDuration('--dur-med'),
      easing: EASE_OUT,
      css: (t: number) => `opacity: ${Number(Math.max(0, (t - 0.25) / 0.75).toFixed(3))}`
    };
  }

  async function toggleSection(section: EntrySection) {
    const opening = entryDraft.openSection !== section;
    entryDraft.setOpenSection(opening ? section : null);
    if (!opening) return;
    await tick();
    revealSection(section);
  }

  /* Brings the opened section into view on the same clock it discloses on
     (sectionReveal.ts has why it follows the growth frame by frame rather
     than asking for one smooth scroll), never so far that the chip row
     itself leaves the top of the window - the row is what the person just
     tapped, and a section that scrolled its own chip away would be a
     section with no visible way to close it. */
  function revealSection(section: EntrySection) {
    const sectionEl = shownPart()?.querySelector<HTMLElement>(`[data-editor-section="${section}"]`);
    const chipRow = shownPart()?.querySelector<HTMLElement>(`[data-section-chip="${section}"]`)?.parentElement;
    const region = stepScreen?.closest<HTMLElement>('[data-app-scroll-region]');
    if (!sectionEl || !region || !chipRow) return;
    followReveal(sectionEl, region, chipRow);
  }

  /** The web's live preview opens under the Record button that was just
      tapped, so the button stays under the finger as Stop and stays on
      screen: the follow keeps the controls in view, and where the pane is
      shorter than a 40vh preview plus the controls, the preview is sized to
      the pane. Measured against the hint it replaces, before it mounts. */
  function videoPreviewHeight(): number | null {
    const sectionEl = stepScreen?.querySelector<HTMLElement>('[data-editor-section="video"]');
    const region = stepScreen?.closest<HTMLElement>('[data-app-scroll-region]');
    const controls = sectionEl?.querySelector<HTMLElement>('.photo-row');
    const hint = sectionEl?.querySelector<HTMLElement>('.video-hint');
    if (!region || !controls || !hint) return null;
    const fit = fitHeight(controls, region, hint);
    return fit < innerHeight * 0.4 ? Math.max(VIDEO_MIN_HEIGHT, fit) : null;
  }

  /* Follows the media surface rather than the section: the section is at its
     full height in the frame the preview mounts, and the surface is what
     travels to it (`resize`). */
  function revealVideo() {
    const media = stepScreen?.querySelector<HTMLElement>('.editor-media');
    const controls = media?.querySelector<HTMLElement>('[data-editor-section="video"] .photo-row');
    const region = stepScreen?.closest<HTMLElement>('[data-app-scroll-region]');
    if (media && controls && region) followReveal(media, region, controls);
  }

  /* The preview arrives whole and is uncovered by the surface's edge as it
     grows; under reduced motion the surface cuts to its height, so the
     preview fades in over --dur-crossfade instead. */
  function previewIn(_node: Element) {
    return isReducedMotion() ? fadeOnly(crossfadeDuration()) : { duration: 0 };
  }

  /* Contextual Inline Cards */
  let tryoutsQuery = liveQuery((j) => j.tryouts.getTryouts());
  let activeTryout = $derived(
    (tryoutsQuery.value ?? []).find((t) => t.endEpochDay == null && (t.kind === 'name' || t.kind === 'pronouns'))
  );

  let episodesQuery = liveQuery((j) => j.regimen.getEpisodes());
  let activeEpisodes = $derived(
    episodesQuery.value ? activeEpisodesAt(episodesQuery.value, startOfDayTimestamp(day)) : []
  );

  let todayDosesQuery = liveQuery((j) => j.doses.getDoses(day, day));

  let dueScheduledDoses = $derived.by(() => {
    if (!activeEpisodes) return [];
    return episodesWithNoDoseLogged(episodesQuery.value ?? [], activeEpisodes, todayDosesQuery.value ?? [])
      .filter((ep) => ep.dose != null && ep.dose > 0)
      .map((ep) => ({
        episodeId: ep.id,
        dose: ep.dose!,
        doseUnit: ep.doseUnit,
        drug: ep.drug,
        route: matchDoseRoute(ep.route ?? '', []) ?? undefined
      }));
  });

  let scheduleDose = $derived(dueScheduledDoses[0] ?? null);

  /** Stock as of this entry's own day, not
      today's - an entry backdated to a day before a re-count would otherwise
      state a remaining figure the count hadn't reached yet. Read here only
      to say what a quick-logged dose leaves; nothing writes to it
      (ADR-0046). */
  let stockQuery = liveQuery((j) => j.stock.getProjections(day));
  let stockRows = $derived(stockQuery.value ?? []);
  const stockFor = (drug: string) => stockRows.find((row) => sameDrug(row.entry.drug, drug)) ?? null;

  let proceduresQuery = liveQuery((j) => j.procedures.getProcedures());
  let recoveringProcedure = $derived.by(() => {
    if (!proceduresQuery.value) return null;
    for (const proc of proceduresQuery.value) {
      if (proc.surgeryEpochDay != null) {
        const postOpDays = day - proc.surgeryEpochDay;
        if (postOpDays >= 1 && postOpDays <= 90) return { proc, postOpDays };
      }
    }
    return null;
  });

  let isHrtActive = $derived(activeEpisodes.length > 0);

  /* The gate, asked rather than re-derived. This screen read the cycle preference directly,
     which was the one surface of three that did - so somebody on a testosterone regimen who
     never flipped the switch got the More row and the side-effects section and not this,
     which is the reader the automatic half of the rule exists for.

     `Date.now()` and not this entry's own day, which is what the other two surfaces pass:
     the question is whether cycle tracking is surfaced for this person, not whether it was
     surfaced on a day they are backdating to. A regimen that has since ended does not take
     the chips off an entry written last spring. */
  let cycleTrackingActive = $derived(
    cycleTrackingVisible(episodesQuery.value ?? [], Date.now(), prefs.cycleTrackingChoice)
  );

  /* Check areaQuiet against today so a backdated entry cannot
     restore the effects prompt after its area is finished
     (ADR-0052). The editor prompts have their own preferences.
     EntryEditor.gates.test.ts verifies effects is the only one
     attached to a finishable area. */
  let areaStatesQuery = liveQuery((j) => j.areaStates.getAreaStates());
  let effectsQuiet = $derived(areaQuiet('personalEffects', areaStatesQuery.value ?? {}, currentDay()));

  let tryoutReflection = $state('');
  let procRecoveryNote = $state('');
  let procRecoveryPhoto = $state<NormalizedPhoto | null>(null);
  let effectSheetOpen = $state(false);
  /* What is already on the record, which the sheet shows ticked and leaves
     alone: a save never moves the day an effect was first noticed. */
  let markersQuery = liveQuery((j) => j.personalEffects.getMarkers());
  let recordedEffects = $derived(new Map((markersQuery.value ?? []).map((marker) => [marker.effect, marker.firstNoticedEpochDay])));

  /* The walk this person sees. The body step is there for the
     body map or for any card the day offers; a card that arrives with its
     read after the editor opened adds the step, and its segment opens in
     the progress. */
  let cardsOffered = $derived(
    !!activeTryout ||
      (!!scheduleDose && !episodesQuery.loading && !todayDosesQuery.loading) ||
      !!recoveringProcedure ||
      (isHrtActive && !effectsQuiet) ||
      cycleTrackingActive
  );
  let stepContent = $derived<StepContent>({
    marks: hasMarks(),
    body: vocabulary.visibleBodyRegions.length > 0 || cardsOffered
  });
  let shown = $derived(stepsShown(stepContent, step));
  let stepAhead = $derived(nextStep(shown, step));
  let stepBehind = $derived(previousStep(shown, step));

  function stepTitle(which: EntryStep): string {
    switch (which) {
      case 'today':
        return m.home_log_heading();
      case 'marks':
        return m.entry_step_marks();
      case 'body':
        return m.entry_step_body();
      case 'writing':
        return m.entry_step_writing();
    }
  }

  /** The way on names what the next step holds, in a word. */
  function wayOnLabel(which: EntryStep): string {
    switch (which) {
      case 'today':
        return m.home_log_heading();
      case 'marks':
        return hasTags() ? m.tags_label() : m.presentation_label();
      case 'body':
        return m.body_map_title();
      case 'writing':
        return m.note_label();
    }
  }

  $effect(() => {
    if (entryDraft.tryoutFeltSense?.note !== undefined && entryDraft.tryoutFeltSense?.note !== null) {
      tryoutReflection = entryDraft.tryoutFeltSense.note;
    }
    if (entryDraft.procedureRecovery?.notes !== undefined && entryDraft.procedureRecovery?.notes !== null) {
      procRecoveryNote = entryDraft.procedureRecovery.notes;
    }
    if (entryDraft.procedureRecovery?.photo) {
      procRecoveryPhoto = entryDraft.procedureRecovery.photo;
    }
  });


  function updateProcedureRecovery() {
    if (!recoveringProcedure) return;
    const notes = procRecoveryNote;
    if (!notes && !procRecoveryPhoto) {
      entryDraft.setProcedureRecovery(null);
    } else {
      entryDraft.setProcedureRecovery({
        procedureId: recoveringProcedure.proc.id,
        notes: notes || undefined,
        photo: procRecoveryPhoto ?? undefined
      });
    }
  }

  /* The day-prompt queue (ADR-0008/0015): every picked or captured photo is normalized
     before it reaches the draft, and normalizing always strips whatever date the file
     carried, so each one gets asked for a day before it lands. A queue rather than a single
     pending photo because pickPhotos() can bring back several at once (photoPicking.ts) -
     each is asked in turn, oldest first, so none is silently dropped by the next one
     overwriting `dayPromptQueue[0]` before it resolves. */
  let dayPromptQueue = $state<NormalizedPhoto[]>([]);
  let dayPromptValue = $state('');

  function queueForDayPrompt(photos: NormalizedPhoto[]) {
    const wasEmpty = dayPromptQueue.length === 0;
    dayPromptQueue = [...dayPromptQueue, ...photos];
    if (wasEmpty && dayPromptQueue.length) dayPromptValue = dateInputValueFromEpochDay(entryDraft.epochDay);
  }

  // Skipping (day === null) leaves the override unset, exactly as before
  // this ticket: the photo inherits this entry's day, same as always.
  function resolveDayPrompt(day: string | null) {
    const [photo, ...rest] = dayPromptQueue;
    if (!photo) return;
    entryDraft.addPhoto({ ...photo, epochDayOverride: day ? epochDayFromDateInputValue(day) : null });
    dayPromptQueue = rest;
    if (rest.length) dayPromptValue = dateInputValueFromEpochDay(entryDraft.epochDay);
  }

  // An entry holds several photos, so one trip through the picker can bring
  // back several (photoPicking.ts).
  async function addPhoto() {
    queueForDayPrompt(await pickPhotos(undefined, 'entry'));
  }

  /* A photo that came back while the app was locked (non-system handler under
     Lock immediately) was kept by token and is asked for a day like any other
     (photoPicking.ts claimPendingPhotos). */
  let editorMounted = true;
  onDestroy(() => { editorMounted = false; });
  onMount(() => {
    const [heldVideo] = claimPending('entry-video', location.pathname)?.tokens ?? [];
    if (heldVideo) {
      void claimVideo(heldVideo).then((bytes) => {
        if (bytes && editorMounted) entryDraft.addVideo(bytes);
      });
    }
    void claimPendingPhotos('entry', () => editorMounted).then((photos) => {
      if (editorMounted) queueForDayPrompt(photos);
    });
  });

  // The context is this entry: the last photo already in its own draft,
  // stored or just picked, not the journal's last photo overall.
  function lastDraftPhotoReference(): ReferencePhoto | null {
    const last = entryDraft.photos[entryDraft.photos.length - 1];
    if (!last) return null;
    if (last.kind === 'picked') return { bytes: last.photo.full };
    return last.photo.fileName ? { fileName: last.photo.fileName } : null;
  }

  /* A photo taken with the camera just now was taken today, so on today's entry there is
     nothing to ask (Save and Skip did the same thing). A picked file has had its date
     stripped and could be from any day, so it is still asked; so is a capture on a
     backdated entry. */
  const entryPhotoReview = photoReview(lastDraftPhotoReference, (photo) => {
    if (entryDraft.epochDay === todayEpochDay()) entryDraft.addPhoto({ ...photo, epochDayOverride: null });
    else queueForDayPrompt([photo]);
  }, 'entry');

  // The photo tapped to open the viewer; null keeps it
  // closed.
  let viewedPhoto = $state<{ fileName: string | null; bytes?: Uint8Array } | null>(null);

  // Unset while nothing is being recorded; the record/stop button reads
  // this to know which state it is showing.
  let activeRecording = $state<ActiveRecording | null>(null);
  // Owns opening, recording and collection, so a second tap cannot open a
  // competing stream and teardown can cancel before permission returns.
  let recordingOwner = $state<AbortController | null>(null);
  // True from the tap on Record until the microphone is open (or refused).
  let recordingStarting = false;
  let recordingPending = $derived(recordingOwner !== null && activeRecording === null);

  async function toggleRecording() {
    if (recordingOwner) {
      if (!activeRecording) return;
      const owner = recordingOwner;
      const active = activeRecording;
      activeRecording = null;
      try {
        const bytes = await active.stop();
        if (!owner.signal.aborted && bytes) entryDraft.addRecording(bytes);
      } catch (error) {
        console.error('the voice recording could not be finished', error);
        if (!owner.signal.aborted) toast(m.recording_failed());
      } finally {
        if (recordingOwner === owner) recordingOwner = null;
      }
      return;
    }
    const owner = new AbortController();
    recordingOwner = owner;
    recordingStarting = true;
    try {
      const started = await startRecording(owner.signal);
      if (owner.signal.aborted) {
        await started?.stop();
        return;
      }
      activeRecording = started;
    } catch (error) {
      console.error('the voice recording could not be started', error);
      if (!owner.signal.aborted) toast(m.recording_failed());
    } finally {
      recordingStarting = false;
      if (!activeRecording && recordingOwner === owner) recordingOwner = null;
    }
  }

  /* Picking one that already exists, rather than making one here. Photos offered a gallery
     from the start and these two did not, a recording of her own voice from a year ago is
     the same kind of thing as a photo from a year ago, and the editor could take one and
     not the other.

     The store owns whether the file is admissible - the wrong kind, too long, too large to
     store - and reports its own refusals, so there is nothing to branch on here beyond "did
     anything come back". */
  async function addRecordingFile() {
    try {
      const bytes = await pickRecording();
      if (bytes) entryDraft.addRecording(bytes);
    } catch (error) {
      console.error('a recording could not be added from a file', error);
      toast(m.picker_failed());
    }
  }

  /* A video note comes from the system camera app or the device's videos
     (stores/videoRecording.ts). The trip there leaves the page, and a clip
     the web has to cut or shrink takes as long as the minute it keeps, so
     its own flag keeps both visible and refuses a second trip. */
  let takingVideo = $state(false);
  let cuttingVideo = $state(false);

  async function addVideo(source: VideoSource) {
    if (takingVideo) return;
    takingVideo = true;
    try {
      const bytes = await takeVideo(source, isSessionLocked, () => (cuttingVideo = true));
      if (bytes && editorMounted) entryDraft.addVideo(bytes);
    } catch (error) {
      // The lock unmounts this editor: the clip waits for it behind its token.
      if (error instanceof VideoDeferredError) holdPending('entry-video', location.pathname, [error.token]);
      else throw error;
    } finally {
      takingVideo = false;
      cuttingVideo = false;
    }
  }

  /* On the web the page records from the webcam itself (ADR-0033): the
     capture control is Record, then Stop, with the live picture under it.
     The preview stays, its label saying Compressing, until the take is a
     note, so the surface makes one movement at a time. */
  const recordsInPage = !isNative();
  let activeVideo = $state<ActiveVideoRecording | null>(null);
  let videoOwner = $state<AbortController | null>(null);
  let videoStarting = false;
  let previewStream = $state<MediaStream | null>(null);
  let videoPending = $derived(videoOwner !== null && activeVideo === null && previewStream === null);
  let videoSecondsLeft = $state(0);
  let videoHeight = $state<number | null>(null);
  const VIDEO_MAX_SECONDS = Math.round(VIDEO_MAX_DURATION_MS / 1000);
  /** Below this a preview is too small to see a face in; a pane that short scrolls instead. */
  const VIDEO_MIN_HEIGHT = 120;

  /* No camera, a refusal or no recorder at all: said plainly, with the file
     the person can still add. */
  function offerVideoFile(why: CameraRefusal) {
    toast(why === 'unsupported' ? m.video_unsupported() : m.camera_failed(), {
      actionLabel: m.add_a_file(),
      onAction: () => prepareDraft(() => addVideo('file'))
    });
  }

  async function finishVideo(active: ActiveVideoRecording, owner: AbortController) {
    activeVideo = null;
    takingVideo = true;
    cuttingVideo = true;
    try {
      const bytes = await active.stop();
      if (!owner.signal.aborted && bytes) {
        entryDraft.addVideo(bytes);
        /* The preview leaves once the note has finished arriving, not on a
           clock: leaving while the note still opened its height, the surface
           dropped the preview's height at once and the page jumped 86px when
           it went. */
        await tick();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const notes = stepScreen?.querySelectorAll('[data-editor-section="video"] .video-row');
        const note = notes?.[notes.length - 1];
        await Promise.allSettled(note?.getAnimations().map((animation) => animation.finished) ?? []);
      }
    } catch (error) {
      console.error('the video note could not be finished', error);
      if (!owner.signal.aborted) toast(m.video_recording_failed());
    } finally {
      takingVideo = false;
      cuttingVideo = false;
      previewStream = null;
      if (videoOwner === owner) videoOwner = null;
    }
  }

  async function toggleVideo() {
    if (activeVideo) {
      if (videoOwner) await finishVideo(activeVideo, videoOwner);
      return;
    }
    if (videoOwner || takingVideo) return;
    const owner = new AbortController();
    videoOwner = owner;
    videoStarting = true;
    try {
      videoHeight = videoPreviewHeight();
      const started = await startVideoRecording(owner.signal, offerVideoFile);
      if (!started) return;
      if (owner.signal.aborted) {
        await started.stop();
        return;
      }
      activeVideo = started;
      previewStream = started.stream;
      videoSecondsLeft = VIDEO_MAX_SECONDS;
      await tick();
      revealVideo();
      /* The store enforces the minute; the editor collects it through the
         same owner as a tapped Stop. */
      started.capped.then(() => {
        if (activeVideo === started) void finishVideo(started, owner);
      });
    } catch (error) {
      console.error('the video note could not be started', error);
      if (!owner.signal.aborted) toast(m.video_recording_failed());
    } finally {
      videoStarting = false;
      if (!activeVideo && videoOwner === owner) videoOwner = null;
    }
  }

  /* The countdown, which exists only while something is recording. */
  $effect(() => {
    if (!activeVideo) return;
    const timer = setInterval(() => {
      videoSecondsLeft = Math.max(0, videoSecondsLeft - 1);
    }, 1000);
    return () => clearInterval(timer);
  });

  /* srcObject cannot be set as an attribute, so it takes an action. */
  function bindStream(node: HTMLVideoElement, stream: MediaStream) {
    node.srcObject = stream;
    return {
      destroy() {
        node.srcObject = null;
      }
    };
  }

  /* The capture controls left the page: a take ends the way a tapped Stop
     does and keeps what was recorded; a camera still waiting on the
     permission prompt is cancelled, so the stream opens into nothing. */
  function leaveVideo() {
    if (activeVideo && videoOwner) void finishVideo(activeVideo, videoOwner);
    else if (videoStarting) videoOwner?.abort();
  }

  $effect(() => {
    if (entryDraft.openSection !== 'video') untrack(leaveVideo);
  });

  // A recording still running when the editor unmounts (navigating away
  // mid-recording) must not leave the microphone or the camera open behind
  // the screen.
  onDestroy(() => {
    recordingOwner?.abort();
    videoOwner?.abort();
    void activeRecording?.stop().catch((error) => console.error('the voice recording could not be stopped', error));
    void activeVideo?.stop().catch((error) => console.error('the video note could not be stopped', error));
    activeRecording = null;
    activeVideo = null;
  });


  /* The voice recorder lives on the writing step, and a step change takes
     its controls out of the page: a take still running would keep the
     microphone open with nothing on screen to say so. Leaving the step ends
     it the way a tapped Stop does, and keeps what was recorded. A take
     still waiting on the permission prompt is cancelled instead, so the
     stream opens into nothing and is closed at once. */
  let lastStep = untrack(() => step);
  $effect(() => {
    if (step === lastStep) return;
    lastStep = step;
    untrack(() => {
      if (activeRecording) void toggleRecording();
      else if (recordingStarting) recordingOwner?.abort();
      leaveVideo();
    });
  });

  let mediaPreparing = $derived(
    recordingOwner !== null || takingVideo || videoOwner !== null ||
    dayPromptQueue.length > 0 || entryPhotoReview.photo !== null
  );
  let draftPreparing = $derived(session.preparing);
  let moodMissing = $derived(entryDraft.mood == null);
  let savedDestination = $derived(session.savedDestination);
  let navigationFailed = $derived(session.navigationFailed);

  async function saveEntry() {
    if (saving || draftPreparing) return;
    if (entryDraft.savedId === undefined && moodMissing) {
      /* The faces live on the first step: from a later one, finishing without
         one takes the person back to them rather than saving a moodless entry. */
      if (stepped && step !== 'today') await goToStep('today');
      faces()?.querySelector<HTMLElement>('[data-mood]')?.focus();
      return;
    }
    let result;
    try { result = await session.save(); }
    catch (error) {
      console.error('could not save the entry', error);
      // The draft stays either way, so Save is the retry once space is free.
      toast(spaceShortage(error) ? m.storage_full_save() : m.entry_save_failed());
      return;
    }
    if (session.navigationFailed) {
      await tick();
      document.querySelector<HTMLAnchorElement>('[data-entry-saved] a')?.focus();
    }
    if (!result?.navigated) return;
    toast(m.saved(), { kind: 'saved' });
  }

  /* The mood comes first: the way on from the first step waits for a face, so a later step
     never lacks one. Pressed without one, it stays and takes the person to the faces,
     saying why. An address that opens on a later step (`?open=`) can still arrive without
     one, which is what saveEntry's walk back to the faces is left for. */
  let wayOnNotice = $state('');
  function goOn() {
    if (!stepAhead) return;
    if (step === 'today' && moodMissing) {
      wayOnNotice = m.entry_mood_first();
      faces()?.querySelector<HTMLElement>('[data-mood]')?.focus();
      return;
    }
    wayOnNotice = '';
    void goToStep(stepAhead);
  }

  /** Past the first step, with nothing saving and nothing saved: the only
      time Back is a step rather than a way out. */
  function canStepBack(): boolean {
    return stepped && stepBehind !== null && !session.saving && session.draft.savedId === undefined;
  }

  let stepScreen = $state<HTMLElement | undefined>();
  /** The part of the page the person is on: on a new entry the step shown, never one
      mounted ahead for the back gesture; the whole screen on an entry that exists. */
  function shownPart(): HTMLElement | undefined {
    return (stepped ? stepScreen?.querySelector<HTMLElement>(`[data-entry-step="${step}"]`) : stepScreen) ?? undefined;
  }
  /** The faces an unmet save focuses: the shown first step's on a new entry, the save row's otherwise. */
  function faces(): HTMLElement | undefined {
    return (stepped ? shownPart()?.querySelector<HTMLElement>('[data-first-step-moods]') : moodsEl) ?? undefined;
  }
  /* The window a step scrolls in where it cannot fit (sixteen scales, a
     big vocabulary): the foot says when more of the step is below it. */
  let stepRegion = $derived(stepScreen?.closest<HTMLElement>('[data-app-scroll-region]') ?? null);

  /* Brings the step change in at the top of the page. A long step scrolled
     down would otherwise swap under the window and leave the new step's
     heading somewhere above it, so the page travels up first - a scroll the
     person watches rather than a jump - and the step changes once it is
     there. Bounded, so a scroll that never reports its end cannot hold the
     step back. */
  async function toTop() {
    const region = stepScreen?.closest<HTMLElement>('[data-app-scroll-region]');
    if (!region || region.scrollTop <= 0) return;
    region.scrollTo({ top: 0, behavior: scrollBehavior() });
    const started = performance.now();
    await new Promise<void>((done) => {
      const watch = () => {
        if (region.scrollTop <= 0 || performance.now() - started > motionDuration('--dur-slow') * 2) done();
        else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
  }

  let stepping = $state(false);
  async function goToStep(next: EntryStep) {
    if (!stepped || step === next || stepping || saving) return;
    stepping = true;
    try {
      await toTop();
      steppingBack = ENTRY_STEPS.indexOf(next) < ENTRY_STEPS.indexOf(step);
      // A new key: the step a tap lands on is a new mount with its own intro.
      shownKey = ++stepKeys;
      step = next;
      await tick();
      /* The step's heading takes the focus, as a screen's does on arrival,
         so a screen reader says where the person now is. */
      focusNamedTarget(stepScreen?.querySelector<HTMLElement>('[data-screen-title]'));
    } finally {
      stepping = false;
    }
  }

  /* The step back drawn under Android's back gesture. While the gesture runs, the first
     step is drawn beneath the second (`previewing`), inert, from the same draft, and each
     part of the step change - the step, the heading on the field, the way on under the
     finish control and the scroll to the top - follows the gesture's progress through the
     motion a tap on Back plays (#lib/motion/entryStep). Releasing settles it forward from
     there and keeps the drawn step as the real one, with nothing left to move; cancelling
     settles it back and hides the drawing again. The real second step stays the real one
     until the release, so a cancel leaves it exactly as it was. */
  let scrub: StepScrub | undefined;
  let leavingStepEl: HTMLElement | undefined;
  /** The step drawn under the gesture: the one Back leads to. */
  let previewTarget = $state<EntryStep>('today');

  /* On the last step, where a gesture can draw it (the Android bridge is connected), the
     step Back leads to is mounted ahead, hidden and inert, once a step change has finished
     and the page is idle, so the gesture draws it without mounting anything and its
     release keeps that node as the real step: the shown step takes the hidden one's key.
     Only the last step: with a step mounted ahead, every tap to another step cost more
     style work (about +8 ms to paint on the tablet AVD at 4x, a long frame on most taps),
     and taps between the earlier steps are far more common than a back gesture there. A
     gesture from an earlier step mounts the step once, at its start. A tap on the way on
     or on Back plays both sides' own motion instead, with a new key for the step it lands
     on, and leaves the hidden step alone.

     The hidden step is only ever replaced or taken away here, when idle, or at the
     gesture's start: never inside a tap, whose frame it would lengthen, and never in the
     same update as a tap's timed outro. Svelte up to 5.59.1 never destroys an each item
     whose outro ends at once when it leaves beside one with a timed outro
     (sveltejs/svelte#19041). */
  let stepKeys = 0;
  let shownKey = $state(0);
  let ahead = $state<{ name: EntryStep; key: number } | null>(null);
  let canDrawPreview = $state(false);
  onMount(() => onStepPreviewDrawable((on) => (canDrawPreview = on)));
  /* How long a step change runs, read once: reading a motion token forces a style
     recalculation, and in the effect below that landed in every tap's own work. */
  let stepChangeMs = 0;
  onMount(() => (stepChangeMs = motionDuration('--dur-med')));
  let stage = $derived([
    ...(ahead && ahead.key !== shownKey ? [{ key: ahead.key, name: ahead.name, ahead: true }] : []),
    { key: shownKey, name: step, ahead: false }
  ]);
  $effect(() => {
    const toMount = stepped && canDrawPreview && nextStep(shown, step) === null ? stepBehind : null;
    // One a commit made the shown step is no longer hidden.
    const hidden = ahead && ahead.key !== shownKey ? ahead.name : null;
    if (toMount === hidden) return;
    // A step change in flight reruns this when it ends; one that starts takes the change back.
    if (stepping) return;
    let cancelIdle: (() => void) | undefined;
    const timer = setTimeout(() => {
      cancelIdle = whenIdle(() => (ahead = toMount ? { name: toMount, key: ++stepKeys } : null));
    }, stepChangeMs);
    return () => {
      clearTimeout(timer);
      cancelIdle?.();
    };
  });

  function beginPreview(): boolean {
    if (!canStepBack() || stepping || previewing || saving) return false;
    stepping = true;
    previewTarget = stepBehind!;
    /* The way on opens under the gesture only when the step being left is
       the last, which has none; every other step has one already. */
    const wayOnArrives = nextStep(shown, step) === null;
    // Mounted ahead by now, unless the gesture came first.
    if (ahead?.name !== previewTarget) ahead = { name: previewTarget, key: ++stepKeys };
    previewing = true;
    // The drawing shows and is placed at its start before anything paints.
    flushSync();
    const previewStep = stepScreen?.querySelector<HTMLElement>('[data-entry-step-preview]');
    const leavingStep = stepScreen?.querySelector<HTMLElement>(`[data-entry-step="${step}"]`);
    leavingStepEl = leavingStep ?? undefined;
    const leavingHeading = document.querySelector<HTMLElement>('[data-step-heading]:not([data-step-heading-preview])');
    const arrivingHeading = document.querySelector<HTMLElement>('[data-step-heading-preview]');
    // The way on lives in the save bar, which is moved out of the step screen.
    const wayOn = document.querySelector<HTMLElement>('.entry-continue');
    const region = stepScreen?.closest<HTMLElement>('[data-app-scroll-region]');
    const back = { back: true };
    const parts: ScrubPart[] = [];
    if (leavingStep) parts.push(cssPart(leavingStep, stepTravel(leavingStep, back, { direction: 'out' }), false));
    if (previewStep) parts.push(cssPart(previewStep, stepTravel(previewStep, back, { direction: 'in' }), true));
    if (leavingHeading) parts.push(cssPart(leavingHeading, stepTravel(leavingHeading, back, { direction: 'out' }), false));
    if (arrivingHeading) parts.push(cssPart(arrivingHeading, stepTravel(arrivingHeading, back, { direction: 'in' }), true));
    if (wayOn && wayOnArrives) parts.push(cssPart(wayOn, footContinue(wayOn), true));
    const from = region?.scrollTop ?? 0;
    if (region && from > 0) {
      parts.push({
        arriving: true,
        duration: motionDuration('--dur-med'),
        easing: EASE_OUT,
        draw: (t) => region.scrollTo({ top: from * (1 - t), behavior: 'instant' })
      });
    }
    scrub = stepScrub(parts);
    return true;
  }

  async function settlePreview(to: 0 | 1) {
    const drawn = scrub;
    if (!previewing || !drawn) return;
    await drawn.settle(to);
    if (scrub !== drawn) return;
    scrub = undefined;
    instantStep = true;
    if (to === 1) {
      steppingBack = true;
      // The drawn step becomes the shown one, by key, with no mount, and stops being the
      // hidden one: kept there, the next tap's new key would hide it rather than play its outro.
      if (ahead) shownKey = ahead.key;
      ahead = null;
      step = previewTarget;
    }
    previewing = false;
    // The swap and the styles coming off land in one frame: every part is
    // at rest where the real element now stands.
    flushSync();
    // The leaving step stays in the page until its outro ends. The scrub
    // kept it invisible; taking the scrub's styles off must not show it again.
    if (to === 1 && leavingStepEl?.isConnected) leavingStepEl.style.display = 'none';
    leavingStepEl = undefined;
    drawn.clear();
    instantStep = false;
    stepping = false;
    if (to === 1) focusNamedTarget(stepScreen?.querySelector<HTMLElement>('[data-screen-title]'));
  }

  const stepBackOwner = () => {
    if (previewing) {
      void settlePreview(1);
      return true;
    }
    if (!canStepBack()) return false;
    if (stepBehind) void goToStep(stepBehind);
    return true;
  };

  onMount(() => registerStepBack(stepBackOwner, {
    begin: beginPreview,
    progress: (p) => scrub?.progress(p),
    cancel: () => void settlePreview(0)
  }));

  $effect(() => armStepPreview(stepBackOwner, canStepBack()));

  async function confirmDelete(forever = false) {
    deleteOpen = false;
    if (!existing) {
      // Deleting answered the question leaving would have asked.
      session.acceptDiscard();
      await leave();
      return;
    }
    const id = existing.id;
    try {
      await journal.entries.deleteEntry(id);
      // Trash first, so a purge that fails leaves the entry in Trash.
      if (forever) await journal.entries.purgeEntry(id);
    } catch (error) {
      console.error('could not delete the entry', error);
      toast(m.entry_delete_failed());
      return;
    }
    session.acceptDiscard();
    try {
      await leave();
    } catch (error) {
      console.error('could not leave the editor after deleting the entry', error);
    }
    if (forever) {
      toast(m.record_deleted(), { kind: 'record-deleted' });
      return;
    }
    toast(m.entry_trashed_toast(), {
      kind: 'trashed',
      actionLabel: m.trash_restore(),
      onAction: async () => {
        try {
          const result = await journal.entries.restoreEntry(id);
          toast(result === 'not-found' ? m.trash_restore_gone_toast() : m.trash_restored_toast(), { kind: 'saved' });
        } catch (error) {
          console.error('could not restore the entry', error);
          toast(m.entry_restore_failed());
        }
      }
    });
  }
</script>

<!-- Derive the destination's transition name from entryId. The
     browser takes its snapshot before the worker may resolve the
     record.

     Put the name on .editor-bg so only the fill grows from the tapped
     row. Keep text and fields outside that raster and crossfade them
     through the screen transition. -->
<!-- The fieldset is the screen rather than a wrapper inside it. Its `disabled` is what
     stops native fields taking edits during a save on a WebView that predates `inert`, and
     as a `display: contents` wrapper it hid every block from `.screen > *` and the header
     from the field's bleed rule: the field drew 20px inset with no 20px between the blocks
     under it. As the screen, its children are the screen's again. -->
<fieldset class="screen editor" inert={saving} disabled={saving} bind:this={stepScreen}>
  <div class="editor-bg" style:view-transition-name={entryContainerName(entryId != null ? String(entryId) : null)}></div>
  <!-- Back goes wherever you opened it from, not to the entry's own day. An entry is drawn
       on Home, on a day, in search, on the timeline, inside a tryout and in the
       counterevidence journal, and every one of those sent you to /day/... on the way back
       - a screen you may never have been on. The day stays as the href the header falls
       back to on a deep link or a reload. -->
  <ScreenHeader
    title={entryId != null ? m.entry() : stepped ? stepTitle(step) : m.new_entry()}
    subtitle={dateLine}
    screen="entry"
    back={stepped && stepBehind ? () => stepBehind && void goToStep(stepBehind) : existing ? `/day/${day}` : '/'}
    heading={stepped ? stepHeading : undefined}
    compact={stepped}
    aside={stepped ? stepPlace : moveControl}
  >
    {#snippet actions()}
      {#if stepped}
        <!-- The star on the field, in the same place on every step, so a new entry can be
             starred wherever the person is. -->
        <button
          class="icon-btn press"
          aria-label={starred ? m.unstar_entry() : m.star_entry()}
          aria-pressed={starred}
          data-save-star
          disabled={saving || entryDraft.savedId !== undefined}
          onclick={toggleStarred}
        >
          <Icon name="star" size={20} cls={starred ? 'is-starred' : ''} />
        </button>
      {/if}
      {#if existing && entryDraft.savedId === undefined}
        <!-- The star left this header for the save bar: a new
             entry can be starred before it exists, which this header
             cannot offer since it is only drawn `{#if existing}`. -->
        <button class="icon-btn press" aria-label={m.delete_entry()} onclick={() => (deleteOpen = true)}>
          <Icon name="trash" size={20} />
        </button>
      {/if}
    {/snippet}
  </ScreenHeader>
  <SourceRecordHandoff id={entryId == null ? null : String(entryId)} ready={!loaded.loading && !loaded.failed} found={!!existing} />

  {#if entryDraft.savedId !== undefined}
    <Notice
      key="entry-saved"
      data-entry-saved
      {role}
      title={m.saved()}
      text={navigationFailed ? m.entry_saved_navigation_failed() : undefined}
      action={{ label: m.entry_saved_continue(), href: savedDestination, primary: true }}
      aria-live="polite"
    />
  {:else}
  <!-- Wait for the existing entry before showing its draft. -->
  {#if loaded.failed}
    <Notice key="entry-read" title={m.read_failed()} action={{ label: m.read_retry(), onclick: () => loaded.retry() }} />
  {/if}
  {#if loaded.loading}
    <div out:crossfade><Skeleton variant="block" count={3} /></div>
  {:else if entryId == null || existing}
  <!-- The sections of the entry, written once. The single page (an entry
       that exists) and a new entry's later steps draw the same pieces and
       differ only in which they take and in what order, so the two cannot
       drift apart. -->
  {#snippet guidedPrompt()}
  <!-- The guided prompt and a debrief's scaffold both belong
       to the note, so on a new entry they sit with it on the last step. -->
  {#if prompt && !promptDismissed}
    <Notice
      icon="sparkle"
      key="entry-prompt"
      {role}
      text={prompt}
      dismiss={{ label: m.dismiss(), onclick: () => (promptDismissed = true) }}
      aria-live="polite"
    />
  {/if}

  {/snippet}

  {#snippet noteField()}
  <!-- The page first. The note used to sit under mood,
       mode, two sliders and thirty tag chips - about 1900px down on the
       audit's render - and the save was gated on the mood picker three
       viewports above the Save button. What a journal is for comes first
       now, grown to its text; every structured question is one tap away
       in the chip row under it; mood is asked where the saving happens.
       Nothing about what an entry records changed. -->
  <textarea autocomplete={journalTextAutocomplete()}
    class="input editor-note"
    id="ed-note"
    name="note"
    rows="4"
    placeholder={m.note_placeholder()}
    bind:value={entryDraft.note}
  ></textarea>

  {/snippet}

  {#snippet manageModes()}
    <!-- In place: raises the same sheet Settings' own Tracking row opens, rather than
         navigating there and back. -->
    <button
      type="button"
      class="btn-ghost kit-heading-action"
      data-manage-presentations
      onclick={() => (ui.raisedManager = 'modes')}
    >
      {m.manage()}
    </button>
  {/snippet}

  {#snippet modeBlock(onStep = false)}
  <!-- Mode and Gender stay open on the page. They keep the headings and the "manage" and
       "change" gave them. -->
  {#if vocabulary.visiblePresentations.length > 0}
    {#if onStep}
      <!-- On a step the question is the one heading,
           so the part under it is named in the small label the tag groups
           use, not a heading, and its link ends the row of chips. -->
      <div class="step-part">
        <span class="step-part-name">{m.presentation_label()}</span>
      </div>
    {:else}
      <SectionHeading text={m.presentation_label()}>
        {#snippet action()}
          {@render manageModes()}
        {/snippet}
      </SectionHeading>
    {/if}
    {#snippet modeChips()}
      <div class="contextual-chips" role="radiogroup" use:rovingRadio aria-label={m.presentation_label()}>
        {#each vocabulary.visiblePresentations as p (p.id)}
          {@const role = roleAt(activeFlag.roles, p.roleIndex)}
          <button
            type="button"
            class="contextual-chip presentation-chip hit-floor press"
            class:is-active={entryDraft.presentationId === p.id}
            {...roleAttrs(role)}
            role="radio"
            aria-checked={entryDraft.presentationId === p.id}
            onclick={() => entryDraft.setPresentation(entryDraft.presentationId === p.id ? null : p.id)}
          >
            {p.name}
          </button>
        {/each}
      </div>
    {/snippet}
    {#if onStep}
      <div class="step-mode-row">
        {@render modeChips()}
        {@render manageModes()}
      </div>
    {:else}
      {@render modeChips()}
    {/if}
  {/if}

  {/snippet}

  {#snippet scalesBlock()}
  <SectionHeading text={m.gender_label()}>
    {#snippet action()}
      <a class="btn-ghost kit-heading-action" href="/settings">{m.scales_change()}</a>
    {/snippet}
  </SectionHeading>
  {#if dims.length === 0}
    <p class="editor-hint" data-no-scales>{m.editor_no_scales()}</p>
  {/if}
  {#each dims as { dim, ticked } (dim.key)}
    <DimensionSlider {dim} value={entryDraft.dims[dim.key] ?? null} onInput={(v) => { if (!saving) entryDraft.setDim(dim.key, v); }} />
    {#if !ticked}
      <p class="editor-hint editor-hint-tight">{m.scale_not_ticked()}</p>
    {/if}
  {/each}

  {/snippet}

  {#snippet chipRow(sections: readonly EntrySection[])}
  <!-- One chip per folded section, each a key: its
       name, and under it what the section holds once it holds something -
       so a saved entry reads as a summary line under its note. A chip opens
       its section directly under the row and closes it on a second tap; one
       section at a time. -->
  <div class="editor-chips" data-editor-chips role="group">
    {#each sections as section (section)}
      {@const state = sectionState(section, entryDraft)}
      {@const open = entryDraft.openSection === section}
      <button
        type="button"
        class="editor-chip press"
        class:is-open={open}
        data-section-chip={section}
        aria-expanded={open}
        aria-controls={open ? `editor-section-${section}` : undefined}
        onclick={() => toggleSection(section)}
      >
        <span class="editor-chip-name">{sectionName(section)}</span>
        {#if state != null}
          <span class="editor-chip-state">{state}</span>
        {/if}
      </button>
    {/each}
  </div>

  {/snippet}

  {#snippet panels(sections: readonly EntrySection[])}
  <!-- A section opens beneath the note. On a chip switch, the old section closes and the
       switch from one chip to another is the old section closing while the
       new one opens - two heights travelling, never a cut. A transition is
       local and does not play on first render, so a draft restored with a
       chip open draws it without a movement the person did not make. -->
  {#if sections.includes('tags') && entryDraft.openSection === 'tags'}
    <div class="editor-section" id="editor-section-tags" data-editor-section="tags" transition:disclose>
      {@render tagPicker()}
    </div>
  {/if}

  {#if sections.includes('body') && entryDraft.openSection === 'body'}
    <div class="editor-section" id="editor-section-body" data-editor-section="body" transition:disclose>
      {@render bodyPicker()}
    </div>
  {/if}

  <!-- Attachments, split by kind: a person adding a photo does
       not want the recorder. Each kind keeps its own two controls, pick and
       make, since "Record" on two buttons side by side did not say which one
       was which and the chip now says it instead. -->
  <!-- One surface for the three media kinds. Each kind was a section of its own, so
       switching chips closed one under the other while the next opened: two blocks
       travelling, the extent dipping and rising again, and its 20px margin gone in one
       frame at each end. The surface opens and closes with the chips as any section does,
       and between kinds it only changes height (`resize`) while the tiles cross: the old
       ones leave the flow as they fade, the new ones come up once they have gone. -->
  {#if MEDIA_SECTIONS.some((kind) => sections.includes(kind) && entryDraft.openSection === kind)}
    <div class="editor-section" data-editor-media-surface transition:disclose>
      <!-- `resize` on a box of its own: on the section it fought
           `disclose` over the same height when the surface opened or
           closed (Notice.svelte's note on the same pair). -->
      <div class="editor-media" use:resize>
      {#if entryDraft.openSection === 'photos'}
        <div class="editor-media-kind" id="editor-section-photos" data-editor-section="photos" data-editor-media in:mediaIn out:mediaOut>
          <div class="photo-row">
            {#each entryDraft.photos as p, i (p)}
              <div class="photo-wrap">
                {#if p.kind === 'stored'}
                  <button class="photo-view" aria-label={m.photo_view_label()} onclick={() => (viewedPhoto = { fileName: p.photo.fileName })}>
                    <PhotoThumb photo={p.photo} size={72} />
                  </button>
                  <button
                    class="photo-star"
                    class:is-starred={p.photo.starred}
                    aria-label={p.photo.starred ? m.unstar_photo() : m.star_photo()}
                    aria-pressed={p.photo.starred}
                    onclick={() => prepareDraft(() => togglePhotoStarred(i))}
                  >
                    <Icon name="star" size={14} cls={p.photo.starred ? 'is-starred' : ''} />
                  </button>
                {:else}
                  <button class="photo-view" aria-label={m.photo_view_label()} onclick={() => (viewedPhoto = { fileName: null, bytes: p.photo.full })}>
                    <PhotoThumb photo={{ fileName: null }} bytes={p.photo.thumb} size={72} />
                  </button>
                {/if}
                <button class="photo-remove" aria-label={m.photo_remove()} onclick={() => entryDraft.removePhoto(i)}>
                  <Icon name="x" size={14} />
                </button>
              </div>
            {/each}
            <button class="photo-add press" data-add-photo aria-label={m.add()} onclick={() => prepareDraft(addPhoto)}>
              <Icon name="image" size={22} /><span>{m.add()}</span>
            </button>
            <button class="photo-add press" aria-label={m.add_photo_camera()} onclick={() => prepareDraft(entryPhotoReview.capture)}>
              <Icon name="camera" size={22} /><span>{m.add_photo_camera()}</span>
            </button>
          </div>
        </div>
      {/if}

      {#if entryDraft.openSection === 'voice'}
        <div class="editor-media-kind" id="editor-section-voice" data-editor-section="voice" in:mediaIn out:mediaOut>
          {#if entryDraft.recordings.length > 0}
            <div class="recording-list">
              {#each entryDraft.recordings as r, i (r)}
                <!-- A row opens or closes its own height,
                     so adding or removing one moves the rows under it rather
                     than jumping them. -->
                <div class="recording-row" transition:collapse|global>
                  {#if r.kind === 'stored'}
                    <VoicePlayer fileName={r.recording.fileName} />
                  {:else}
                    <VoicePlayer bytes={r.bytes} />
                  {/if}
                  <button class="recording-remove press" aria-label={m.recording_remove()} onclick={() => entryDraft.removeRecording(i)}>
                    <Icon name="x" size={16} />
                  </button>
                </div>
              {/each}
            </div>
          {/if}
          <div class="photo-row">
            <button class="photo-add press" aria-disabled={recordingPending} aria-busy={recordingPending} aria-label={activeRecording ? m.stop_recording() : m.record()} onclick={() => prepareDraft(toggleRecording)}>
              <Icon name={activeRecording ? 'stop' : 'mic'} size={22} />
              <span>{activeRecording ? m.stop_recording() : m.record()}</span>
            </button>
            <button class="photo-add press" data-add-recording-file aria-label={m.add()} onclick={() => prepareDraft(addRecordingFile)}>
              <Icon name="upload" size={22} /><span>{m.add()}</span>
            </button>
          </div>
        </div>
      {/if}

      {#if entryDraft.openSection === 'video'}
        <div class="editor-media-kind" id="editor-section-video" data-editor-section="video" in:mediaIn out:mediaOut>
          {#if entryDraft.videos.length > 0}
            <div class="recording-list">
              {#each entryDraft.videos as v, i (v)}
                <div class="video-row" transition:collapse|global>
                  {#if v.kind === 'stored'}
                    <VideoNotePlayer fileName={v.video.fileName} />
                  {:else}
                    <VideoNotePlayer bytes={v.bytes} />
                  {/if}
                  <button class="recording-remove press" aria-label={m.video_remove()} onclick={() => entryDraft.removeVideo(i)}>
                    <Icon name="x" size={16} />
                  </button>
                </div>
              {/each}
            </div>
          {/if}
          <div class="photo-row">
            {#if recordsInPage}
              <button
                class="photo-add press"
                disabled={takingVideo}
                aria-disabled={videoPending || takingVideo}
                aria-busy={videoPending}
                aria-label={activeVideo ? m.stop_recording() : m.record()}
                onclick={() => prepareDraft(toggleVideo)}
              >
                <Icon name={activeVideo ? 'stop' : 'video'} size={22} />
                <span>{activeVideo ? m.stop_recording() : m.record()}</span>
              </button>
            {:else}
              <button
                class="photo-add press"
                aria-disabled={takingVideo}
                aria-busy={takingVideo}
                aria-label={m.video_open_camera()}
                onclick={() => prepareDraft(() => addVideo('camera'))}
              >
                <Icon name="video" size={22} /><span>{m.video_open_camera()}</span>
              </button>
            {/if}
            <button
              class="photo-add press"
              data-add-video-file
              disabled={videoOwner !== null}
              aria-disabled={takingVideo}
              aria-label={m.add()}
              onclick={() => prepareDraft(() => addVideo('file'))}
            >
              <Icon name="upload" size={22} /><span>{m.add()}</span>
            </button>
          </div>
          <!-- Under the controls, so Record stays under the finger as Stop and
               stays on screen, and the picture is uncovered downward by the
               surface's own edge as it grows. -->
          {#if previewStream}
            <!-- It leaves by closing its own height: faded out of the flow, it held
                 the page's length until it went and the scroll fell 86px in one frame. -->
            <div class="video-preview" in:previewIn out:collapse>
              <!-- Muted: routing the microphone back to the speaker would howl. -->
              <!-- svelte-ignore a11y_media_has_caption -->
              <video use:bindStream={previewStream} style:height={videoHeight == null ? undefined : `${videoHeight}px`} muted autoplay playsinline></video>
              <span class="video-countdown">{cuttingVideo ? m.video_compressing() : `${Math.floor(videoSecondsLeft / 60)}:${(videoSecondsLeft % 60).toString().padStart(2, '0')}`}</span>
            </div>
          {:else if cuttingVideo}
            <p class="video-hint" in:mediaIn out:crossfade>{m.video_compressing()}</p>
          {:else}
            <p class="video-hint" in:mediaIn out:crossfade>{m.video_recording_hint()}</p>
          {/if}
        </div>
      {/if}
      </div>
    </div>
  {/if}

  {/snippet}

  {#snippet tagPicker()}
    <TagPicker
      emotionFamilies
      find
      groups={vocabulary.visibleTagGroups}
      selected={entryDraft.tags}
      onChange={(next) => entryDraft.setTags(next)}
    />
  {/snippet}

  {#snippet bodyPicker()}
    <BodyRegionPicker
      regions={vocabulary.visibleBodyRegions}
      values={entryDraft.bodyRegions}
      onToggle={(key) => entryDraft.toggleBodyRegion(key)}
      onFeeling={(key, feeling) => { if (!saving) entryDraft.setBodyRegionFeeling(key, feeling); }}
    />
  {/snippet}

  {#snippet cards()}
  <!-- Contextual Inline Cards. Offers rather than questions, so they stay where they were -
       after what the person chose to open, before the foot - and take no chip. -->
  {#if activeTryout}
    <!-- All three contextual cards open their own height rather than appearing at full size
         in one frame. None of them is on screen when the editor mounts - each waits on a
         read the journal has not answered yet - so they arrive into a screen the person is
         already looking at, which is what tier 3 is for. A Svelte transition is local and
         does not play on first render, so this stays out of the way of the screen's own
         arrival. -->
    <div class="contextual-panel" data-contextual="tryout-felt-sense" transition:disclose>
      <div class="contextual-header">
        <span class="contextual-title">{m.entry_tryout_felt_sense_title({ name: activeTryout.label })}</span>
      </div>
      <div class="contextual-chips" role="radiogroup" use:rovingRadio aria-label={m.entry_tryout_felt_sense_title({ name: activeTryout.label })}>
        {#each [
          { step: 5, label: m.entry_tryout_sentiment_euphoric() },
          { step: 4, label: m.entry_tryout_sentiment_affirming() },
          { step: 3, label: m.entry_tryout_sentiment_neutral() },
          { step: 2, label: m.entry_tryout_sentiment_uncomfortable() },
          { step: 1, label: m.entry_tryout_sentiment_dysphoric() }
        ] as opt (opt.step)}
          <button
            type="button"
            class="contextual-chip hit-floor press"
            class:is-active={entryDraft.tryoutFeltSense?.tryoutId === activeTryout.id && entryDraft.tryoutFeltSense?.mood === opt.step}
            role="radio"
            aria-checked={entryDraft.tryoutFeltSense?.tryoutId === activeTryout.id && entryDraft.tryoutFeltSense?.mood === opt.step}
            onclick={() => {
              if (entryDraft.tryoutFeltSense?.mood === opt.step) {
                entryDraft.setTryoutFeltSense(null);
              } else {
                entryDraft.setTryoutFeltSense({
                  tryoutId: activeTryout.id,
                  mood: opt.step,
                  note: tryoutReflection,
                  epochDay: day
                });
              }
            }}
          >
            {opt.label}
          </button>
        {/each}
      </div>
      {#if entryDraft.tryoutFeltSense?.tryoutId === activeTryout.id}
        <input autocomplete={journalTextAutocomplete()}
          type="text"
          class="input contextual-input"
          placeholder={m.entry_tryout_reflection_placeholder()}
          bind:value={tryoutReflection}
          oninput={(event) => {
            if (entryDraft.tryoutFeltSense) {
              entryDraft.setTryoutFeltSense({
                ...entryDraft.tryoutFeltSense,
                note: event.currentTarget.value
              });
            }
          }}
        />
      {/if}
    </div>
  {/if}

  {#if scheduleDose && !episodesQuery.loading && !todayDosesQuery.loading}
    <!-- Off the two reads as well as off the schedule: the logged doses are
         `[]` until today's doses answer, so a chip for a dose already logged
         once stood on screen for the length of the round trip and then had
         to withdraw - the row offering a double log and vanishing
         (yank-sweep, entry-new). -->
    <div class="contextual-row" data-contextual="dose-quick-log">
      {#each dueScheduledDoses as doseItem (doseItem.episodeId)}
        {@const stockRow = stockFor(doseItem.drug)}
        {@const selectedDrug = entryDraft.doseLog?.drug}
        {@const doseSelected = selectedDrug != null && sameDrug(selectedDrug, doseItem.drug)}
        <button
          type="button"
          class="contextual-chip dose-chip hit-floor press"
          class:is-active={doseSelected}
          aria-pressed={doseSelected}
          onclick={() => {
            if (doseSelected) {
              entryDraft.setDoseLog(null);
            } else {
              entryDraft.setDoseLog({
                dose: doseItem.dose,
                doseUnit: doseItem.doseUnit,
                drug: doseItem.drug,
                route: doseItem.route
              });
            }
          }}
        >
          <Icon name={doseSelected ? 'check' : 'plus'} size={16} />
          <!-- Two lines rather than one run-on sentence: a fully-rounded
               pill's ends stop reading as a pill once its text wraps, so a
               chip carrying a second fact gets a plainer rounded rect
               instead. -->
          <span class="dose-chip-text">
            <span class="dose-chip-main">
              {m.entry_dose_quick_log({ dose: fmtAmountText(doseItem.dose), unit: doseItem.doseUnit, drug: doseItem.drug })}
            </span>
            {#if stockRow}
              <span class="dose-chip-sub">
                {stockRemainingLabel(remainingAfterOneDose(stockRow.projection.remaining, stockRow.entry), stockRow.entry.unit)}
              </span>
            {/if}
          </span>
        </button>
      {/each}
    </div>
  {/if}

  {#if recoveringProcedure}
    <div class="contextual-panel" data-contextual="procedure-recovery" transition:disclose>
      <div class="contextual-header">
        <span class="contextual-title">
          {m.entry_procedure_recovery_title({ day: recoveringProcedure.postOpDays, name: recoveringProcedure.proc.name })}
        </span>
      </div>
      <textarea autocomplete={journalTextAutocomplete()}
        class="input contextual-textarea"
        rows="2"
        placeholder={m.entry_procedure_recovery_notes_placeholder()}
        bind:value={procRecoveryNote}
        oninput={(event) => {
          procRecoveryNote = event.currentTarget.value;
          updateProcedureRecovery();
        }}
      ></textarea>
      <div class="procedure-photo-row">
        {#if procRecoveryPhoto}
          <div class="photo-wrap">
            <button class="photo-view" aria-label={m.photo_view_label()} onclick={() => (viewedPhoto = { fileName: null, bytes: procRecoveryPhoto!.full })}>
              <PhotoThumb photo={{ fileName: null }} bytes={procRecoveryPhoto.thumb} size={64} />
            </button>
            <button
              type="button"
              class="photo-remove"
              aria-label={m.entry_procedure_recovery_remove_photo()}
              onclick={() => {
                procRecoveryPhoto = null;
                updateProcedureRecovery();
              }}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        {:else}
          <button
            type="button"
            class="btn btn-ghost photo-add-btn"
            onclick={() => prepareDraft(async () => {
              const picked = await pickPhotos();
              if (picked.length > 0) {
                procRecoveryPhoto = picked[0];
                updateProcedureRecovery();
              }
            })}
          >
            <Icon name="camera" size={18} />
            <span>{m.entry_procedure_recovery_add_photo()}</span>
          </button>
        {/if}
      </div>
    </div>
  {/if}

  {#if isHrtActive && !effectsQuiet}
    <div class="contextual-row" data-contextual="hrt-effects">
      {#each entryDraft.effectMarkers as marker (marker.effect)}
        <div class="contextual-chip effect-chip is-active" transition:discloseWidth|global={{ instant: instantStep }}>
          <span>{vocabulary.personalEffectTypeName(marker.effect)}</span>
          <button
            type="button"
            class="icon-btn-inline"
            aria-label={m.entry_hrt_effects_remove({ name: vocabulary.personalEffectTypeName(marker.effect) })}
            onclick={() => entryDraft.toggleEffectMarker(marker.effect, day)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      {/each}
      <button
        type="button"
        class="contextual-chip hit-floor press"
        onclick={() => (effectSheetOpen = true)}
      >
        <Icon name="plus" size={16} />
        <span>{m.entry_hrt_effects_chip()}</span>
      </button>
    </div>
  {/if}

  {#if cycleTrackingActive}
    <div class="contextual-panel" data-contextual="cycle-event" transition:disclose>
      <div class="contextual-header">
        <span class="contextual-title">{m.cycle_tracking_toggle_title()}</span>
      </div>
      <div class="contextual-chips">
        {#each [
          { kind: 'period_occurred' as const, label: m.entry_cycle_event_chip_period() },
          { kind: 'spotting' as const, label: m.entry_cycle_event_chip_spotting() },
          { kind: 'nothing_this_month' as const, label: m.entry_cycle_event_chip_clear() }
        ] as item (item.kind)}
          <button
            type="button"
            class="contextual-chip hit-floor press"
            class:is-active={entryDraft.cycleEvent?.kind === item.kind}
            aria-pressed={entryDraft.cycleEvent?.kind === item.kind}
            onclick={() => {
              if (entryDraft.cycleEvent?.kind === item.kind) {
                entryDraft.setCycleEvent(null);
              } else {
                entryDraft.setCycleEvent({ kind: item.kind, epochDay: day });
              }
            }}
          >
            {item.label}
          </button>
        {/each}
      </div>
    </div>
  {/if}
  {/snippet}

  {#snippet theRest()}
  {@render guidedPrompt()}
  {@render noteField()}
  {@render modeBlock()}
  {@render scalesBlock()}
  {@render chipRow(ENTRY_SECTIONS)}
  {@render panels(ENTRY_SECTIONS)}
  {@render cards()}
  {/snippet}

  <!-- A new entry's later steps, in display order: what is marked comes before what is
       written. Mode and the tags, wrapped chips per group; then the body map and the cards
       the day offers, open on their own step; then the note, and the photos, video and
       voice last. The step's title names the step, so the tags and the body carry no
       heading of their own. -->
  {#snippet marksStep()}
  {@render modeBlock(true)}
  {#if hasTags()}
    <div class="editor-section" id="editor-section-tags" data-editor-section="tags">
      {@render tagPicker()}
    </div>
  {/if}
  {/snippet}

  {#snippet bodyStep()}
  {#if vocabulary.visibleBodyRegions.length > 0}
    <div class="editor-section" id="editor-section-body" data-editor-section="body">
      {@render bodyPicker()}
    </div>
  {/if}
  {@render cards()}
  {/snippet}

  {#snippet writingStep()}
  {@render guidedPrompt()}
  {@render noteField()}
  {@render chipRow(ATTACHMENT_SECTIONS)}
  {@render panels(ATTACHMENT_SECTIONS)}
  {/snippet}

  {#snippet laterStep(which: EntryStep)}
  {#if which === 'marks'}
    {@render marksStep()}
  {:else if which === 'body'}
    {@render bodyStep()}
  {:else}
    {@render writingStep()}
  {/if}
  {/snippet}

  {#if stepped}
    <!-- One cell for every step, so the one leaving and the one arriving
         share it for the length of the change and nothing under them moves
         (#lib/motion/entryStep). -->
    <div class="entry-stage">
      {#each stage as part (part.key)}
        <div
          class="entry-step"
          data-entry-step={part.ahead ? undefined : part.name}
          data-entry-step-preview={part.ahead && previewing ? '' : undefined}
          data-entry-step-ahead={part.ahead && !previewing ? part.name : undefined}
          inert={part.ahead}
          aria-hidden={part.ahead ? 'true' : undefined}
          in:stepTravel={{ back: steppingBack, instant: instantStep || part.ahead }}
          out:stepTravel={{ back: steppingBack, instant: instantStep || part.ahead }}
        >
          {#if part.name === 'today'}
            <EntryFirstStep
              mood={entryDraft.mood}
              {dims}
              values={entryDraft.dims}
              {saving}
              onMood={part.ahead ? () => {} : (v) => entryDraft.setMood(v)}
              onDim={part.ahead ? () => {} : (key, v) => entryDraft.setDim(key, v)}
            />
          {:else}
            {@render laterStep(part.name)}
          {/if}
        </div>
      {/each}
    </div>
  {:else}
    {@render theRest()}
  {/if}

  <SaveBar>
    {#if stepped}
      <!-- Finishing is the same control on every step, in the same place: it is one
           element, so it neither moves nor fades when the step changes, and only the way on
           beside it opens and closes. Finishing saves what is set and closes, so it is the
           ink button and says what it does; going on is the soft block after it, on the
           right where a next step reads, naming the next step in a word. One row since
           stacked the two took 125px of the step's window, in a row 69. -->
      <div class="entry-foot" use:scrollCues={{ axis: 'y', scroller: stepRegion }}>
        <button
          class="btn press"
          class:btn-primary={!moodMissing}
          class:btn-soft={moodMissing}
          data-save
          data-entry-finish
          data-entry-saving={saving || undefined}
          data-save-unmet={moodMissing ? 'mood' : undefined}
          disabled={saving || draftPreparing || entryDraft.savedId !== undefined}
          onclick={saveEntry}
        >
          <span>{saving ? m.entry_saving() : moodMissing ? m.entry_pick_mood_to_save() : m.save_entry()}</span>
        </button>
        {#if stepAhead || previewing}
          <div class="entry-continue" transition:footContinue={{ instant: instantStep || previewing }}>
            <button
              class="btn btn-soft press"
              data-entry-continue
              disabled={saving || entryDraft.savedId !== undefined}
              data-save-unmet={step === 'today' && moodMissing ? 'mood' : undefined}
              onclick={goOn}
            >
              <!-- The next step's name swaps as the person walks, crossfading
                   in place in the button that stays. -->
              <span class="way-on-words">{#key stepAhead ?? step}<span transition:crossfade>{wayOnLabel(stepAhead ?? step)}</span>{/key}</span>
              <Icon name="chevronRight" size={18} />
            </button>
          </div>
        {/if}
        <span class="visually-hidden" role="status" data-save-status>{saving ? m.entry_saving() : moodMissing ? wayOnNotice : ''}</span>
      </div>
    {:else}
    <!-- Mood stays beside saving, with its own row of full-size targets. -->
    <div class="editor-save-row">
      <fieldset class="editor-save-moods" data-save-moods disabled={saving} inert={saving} bind:this={moodsEl}>
        <MoodPicker bar value={entryDraft.mood} onPick={(v) => entryDraft.setMood(v)} />
      </fieldset>
      <button
        class="icon-btn press"
        aria-label={starred ? m.unstar_entry() : m.star_entry()}
        aria-pressed={starred}
        data-save-star
        disabled={saving || entryDraft.savedId !== undefined}
        onclick={toggleStarred}
      >
        <Icon name="star" size={20} cls={starred ? 'is-starred' : ''} />
      </button>
      <button
        class="btn press"
        class:btn-primary={!moodMissing}
        class:btn-soft={moodMissing}
        data-save
        data-entry-saving={saving || undefined}
        data-save-unmet={moodMissing ? 'mood' : undefined}
        disabled={saving || draftPreparing || entryDraft.savedId !== undefined}
        onclick={saveEntry}
      >
        <span>{saving ? m.entry_saving() : moodMissing ? m.entry_pick_mood_to_save() : m.save_entry()}</span>
      </button>
      <!-- Outside the button: a live region inside it empties the button's
           accessible name, so the label is the button's own text and the
           saving announcement lives here. -->
      <span class="visually-hidden" role="status" data-save-status>{saving ? m.entry_saving() : ''}</span>
    </div>
    {/if}
  </SaveBar>
  {/if}
  {/if}

  <Sheet bind:open={deleteOpen} title={m.delete_entry_q()}>
    <SectionHeading text={m.delete_entry_q()} />
    <p class="editor-hint">{m.delete_entry_hint()}</p>
    <div class="stack-3">
      <button class="btn btn-danger" onclick={() => confirmDelete()}><span>{m.delete_entry()}</span></button>
      <button class="btn btn-danger btn-danger-deep" data-delete-forever onclick={() => confirmDelete(true)}>
        <span>{m.trash_delete_forever()}</span>
      </button>
      <button class="btn btn-ghost" onclick={() => (deleteOpen = false)}><span>{m.keep_it()}</span></button>
    </div>
  </Sheet>

  <DiscardSheet {guard} />

  <EffectPickerSheet
    bind:open={effectSheetOpen}
    {role}
    effects={offeredEffectTypes(vocabulary.visiblePersonalEffectTypes, new Set(recordedEffects.keys()))}
    categoryOrder={vocabulary.effectCategories.map((category) => category.key)}
    drugs={activeEpisodes.map((episode) => episode.drug)}
    chosen={entryDraft.effectMarkers.map((marker) => marker.effect)}
    recorded={recordedEffects}
    onToggle={(key) => entryDraft.toggleEffectMarker(key, day)}
  />

  <EntryMoveSheet
    bind:open={moveOpen}
    bind:day={moveDay}
    bind:time={moveTime}
    max={dateInputValueFromEpochDay(currentDay())}
    unchanged={moveUnchanged}
    busy={moveWrite.busy}
    onSave={saveMove}
  />

  <PhotoDayPromptSheet
    open={dayPromptQueue.length > 0}
    bind:day={dayPromptValue}
    fieldId="entry-photo-day-prompt"
    hint={m.photo_day_prompt_hint_entry()}
    onSave={() => resolveDayPrompt(dayPromptValue)}
    onSkip={() => resolveDayPrompt(null)}
  />

  <PhotoAlignmentReview
    photo={entryPhotoReview.photo}
    reference={entryPhotoReview.reference}
    onAccept={entryPhotoReview.accept}
    busy={entryPhotoReview.busy}
    onRetake={() => prepareDraft(entryPhotoReview.capture)}
    onCancel={entryPhotoReview.cancel}
  />

  <PhotoViewer photo={viewedPhoto} onClose={() => (viewedPhoto = null)} />

  {#snippet stepHeading()}
    {#if previewing}
      <span class="step-heading" data-step-heading data-step-heading-preview aria-hidden="true">{stepTitle(previewTarget)}</span>
    {/if}
    {#key step}
      <span
        class="step-heading"
        data-step-heading
        in:stepTravel={{ back: steppingBack, instant: instantStep }}
        out:stepTravel={{ back: steppingBack, instant: instantStep }}
      >{stepTitle(step)}</span>
    {/key}
  {/snippet}

  {#snippet moveControl()}
    <button class="btn btn-ghost press" data-entry-move aria-label={m.entry_move_open_label()} disabled={!existing} onclick={openMove}>
      {m.entry_move_open()}
    </button>
  {/snippet}

  {#snippet stepPlace()}
    <StepProgress steps={shown} at={step} />
  {/snippet}

</fieldset>

<style>
  /* Beside a reversible delete, the irreversible one reads a deeper red. */
  :global(.btn-danger-deep) { color: var(--danger-deep); }
  /* The container transform's own layer - a plain fill behind the real
     screen, carrying no text, the same fix as .entry-card-bg/.kit-entry-bg
     in components.css/kit.css. Those two sit inside a grid container, where
     an absolutely positioned sibling and the plain grid items around it
     share one paint layer and fall back to DOM order - bg first, content on
     top, no z-index needed. `.screen` here is plain block layout, so its
     static children never leave the layer below a positioned box; without
     help this fill painted over every heading, slider and pill in the
     screen instead of behind them. `isolation: isolate` scopes the fix to
     this screen alone rather than reordering anything outside it. */
  .screen.editor {
    isolation: isolate;
    /* The browser's own fieldset box, taken back to the screen's: no
       groove, and auto rather than 0 inline so the desktop column still
       centres (a full-width box resolves auto to 0 on the phone). */
    border: 0;
    margin: 0 auto;
  }
  .editor-bg {
    position: absolute;
    inset: 0;
    z-index: -1;
    background: var(--bg);
  }


  /* A new entry's steps. Both sides of a
     change share one grid cell while it runs, so the step under the date
     line is never two steps tall and nothing below it jumps. The stage
     takes no trailing margin of its own: the last block in a step already
     carries the screen's 20, and a grid item keeps it rather than letting
     it collapse into the stage's. */
  .entry-stage {
    display: grid;
    margin-bottom: 0;
  }
  .entry-step {
    grid-area: 1 / 1;
    min-width: 0;
  }
  /* The step Back leads to, mounted ahead: laid out at the step's width but
     with no height, so the stage, the scroll and the focus stay the shown
     step's. */
  .entry-step[data-entry-step-ahead] {
    visibility: hidden;
    height: 0;
    min-height: 0;
    overflow: clip;
  }
  /* The screen's floor between blocks (app.css, `.screen > *`), one level
     further down because a step wraps its blocks. Written unscoped at the
     same specificity as the rule it copies, so the editor's own block
     rules still win where they set a margin. */
  :global(.entry-step > *) { margin-bottom: var(--space-5); }
  /* EntryFirstStep draws .step-part too, so this stays global. */
  :global(.entry-step > .step-part) { margin-bottom: var(--space-1); }
  :global(.entry-step > .kit-heading) { margin-bottom: var(--space-3); }
  /* The foot marks its own edge, so the last block needs only a breath
     above it rather than the screen's 20. */
  :global(.entry-step > :last-child) { margin-bottom: var(--space-2); }
  /* The heading on the field, stacked the same way for the length of a
     swap, so the field holds one line's height throughout. */
  :global(h1:has(> .step-heading)) { display: grid; }
  .step-heading { grid-area: 1 / 1; }

  /* The foot: the finish control, and under it the way on while there is
     one. The way on carries its own gap (a leading edge of --space-2) so the
     gap opens and closes with it. Side by side where there is room, at the
     one-row height the editor's own foot takes at this width. */
  .entry-foot {
    position: relative;
    width: 100%;
    display: flex;
    gap: var(--space-2);
  }
  /* More of the step below the foot: the page's colour rises
     over the last of the step at the foot's top edge, and fades away once
     the step is scrolled to its end. Above the foot's own top padding,
     across the column's whole width. */
  .entry-foot::before {
    content: '';
    position: absolute;
    left: calc(-1 * var(--screen-inset));
    right: calc(-1 * var(--screen-inset));
    bottom: calc(100% + var(--space-3));
    height: var(--space-8);
    background: linear-gradient(to bottom, transparent, var(--bg));
    pointer-events: none;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .entry-foot:global([data-more-end])::before { opacity: 1; }
  .entry-foot .btn { width: 100%; }
  /* Two equal halves, so the finish control keeps its box while the way
     on's word changes from step to step: sized to its word, the way on
     moved Save entry 40px in one frame on a step change. It widens only on
     the last step, as the way on closes beside it (footContinue). */
  .entry-foot .btn { padding-inline: var(--space-3); white-space: nowrap; }
  /* Half each and shrinking alike, rather than a zero basis: from a zero
     basis the finish button's own padding came off before the halves were
     shared, so it stood 26px wider than the way on. */
  .entry-foot > .btn { flex: 1 1 50%; min-width: 0; }
  .entry-continue { flex: 1 1 50%; min-width: 0; }
  /* Where the two words do not fit one row - text at 130% and up, or a
     window under 352px - the way on stands under the finish control. 22em
     follows the text size, so 360 and 390px windows at 100% keep the row.
     The way on carries the gap as its own padding, so the gap closes with
     it (footContinue opens and closes its height in a column). */
  @container app (max-width: 22em) {
    .entry-foot { flex-direction: column; gap: 0; }
    .entry-continue { padding-top: var(--space-2); }
    .entry-foot > .btn { flex: none; }
  }
  /* The words stacked in one cell, so the leaving name fades over the
     arriving one without the button changing size. */
  .way-on-words { display: inline-grid; min-width: 0; }
  .way-on-words > :global(*) { grid-area: 1 / 1; }

  /* The mode's chips with its "manage" link at the row's end, a peer of
     the tag groups under it. */
  .step-mode-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  :global(.entry-step > .step-mode-row) { margin-bottom: var(--space-2); }

  .editor-save-row {
    width: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .editor-save-row [data-entry-saving],
  .entry-foot [data-entry-saving] { opacity: 1; }
  .editor-save-moods { flex: 1 0 100%; min-width: 0; margin: 0; padding: 0; border: 0; }
  .editor-save-row .icon-btn { flex: none; }
  .editor-save-row .btn { flex: 1; min-width: 0; padding-inline: var(--space-2); }

  @container app (min-width: 640px) {
    .editor-save-moods { flex: 1 1 0; }
  }

  /* The line under a heading that needs one. A hint is the area's own second
     sentence rather than a caption on a field, so it sits at the page's
     left edge with the controls under it, and it is the same --text-2 the
     date line above uses. */
  .editor-hint {
    color: var(--text-2);
    font-size: var(--text-sm);
    margin: 0 0 var(--space-3);
  }
  /* Under a slider rather than under a heading: it belongs to the control
     above it, so it closes up against it. */
  .editor-hint-tight { margin: calc(-1 * var(--space-2)) 0 var(--space-3); }

  /* The free-choice date, under the presets rather than a fifth row among
     them - "sensible offered options and a free choice behind them", the
     ticket's own phrase. */

  /* Grown to the height of its text: the browser owns the
     measurement (`field-sizing`), and where it does not yet, `rows` holds
     the four-line floor it always had. No drag handle: a field that sizes
     itself has nothing for one to do, and the corner grip was the one
     piece of chrome on the page. */
  .editor-note {
    width: 100%;
    resize: none;
    field-sizing: content;
    min-height: calc(4lh + 2 * var(--space-3));
    font-family: var(--font-body);
  }

  /* The chip row: one key per folded section.
     Blocks with a 1px outline edge and the app's one corner, wrapping at
     390px rather than scrolling - a row you have to scroll hides the
     question you came for, and "one tap away" has to mean visible. The
     open chip takes the chosen block's 3px `--text` edge, drawn as an
     inset outline so no chip moves when one opens. */
  .editor-chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: var(--space-5) 0 0;
  }
  .editor-chip {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 1px;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--r-block);
    border: 1px solid var(--outline);
    background: var(--surface);
    color: var(--text);
    text-align: left;
    cursor: pointer;
    transition: outline-color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
    outline: 3px solid transparent;
    outline-offset: -3px;
  }
  @media (hover: hover) {
    .editor-chip:hover { background: var(--surface-2); }
  }
  .editor-chip.is-open { outline-color: var(--text); }
  .editor-chip:focus-visible { outline-color: var(--focus-ring); outline-offset: 2px; }
  .editor-chip-name {
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    line-height: 1.25;
  }
  .editor-chip-state {
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
  }

  /* The section a chip opens sits on the page under the row, 20 below it
     (rule 1's gap between blocks) and 20 above whatever follows. The chip
     is its heading. */
  .editor-section {
    margin: var(--space-5) 0;
  }
  /* The leaving media kind is pinned to the surface's top (mediaOut). */
  .editor-media { position: relative; }
  /* On a step a section is a part in its own right, not something opened
     under a chip row, so it takes the step's own spacing. */
  .entry-step > .editor-section { margin-top: 0; }
  .entry-step > .editor-section:last-child { margin-bottom: 0; }
  /* Except one opened from the chip row on the same step: the chip is its
     heading again, so it keeps rule 1's 20 under the row. At 0 the record
     and add tiles sat flush on the chips. */
  .entry-step > .editor-chips + .editor-section { margin-top: var(--space-5); }

  /* Contextual Inline Cards */
  .contextual-panel {
    background: var(--surface);
    border: 1px solid var(--outline);
    border-radius: var(--r-block);
    padding: var(--space-3) var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: var(--space-3) 0;
  }
  .contextual-row {
    margin: var(--space-3) 0;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .contextual-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  /* The field label's type, sentence case: "Tryout: she/her" read as TRYOUT: SHE/HER and
     changed the name it quotes. */
  .contextual-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    color: var(--text-2);
  }
  .contextual-chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .contextual-chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    min-height: 36px;
    box-sizing: border-box;
    border-radius: var(--r-block);
    border: var(--edge-control);
    background: var(--surface);
    color: var(--text);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
  }
  /* The 48px target is the shared .hit-floor box (components.css), and only on the chips
     that are themselves a <button>. The one chip that is a <div> wrapping its own dismiss
     button must not carry it: an overlay with no handler, painted after its sibling button
     because a positioned pseudo-element with auto z-index paints in tree order, swallowed
     every press on the x. */
  @media (hover: hover) {
    .contextual-chip:hover {
      border-color: var(--accent-border, var(--outline));
    }
  }
  .contextual-chip.is-active {
    background: var(--accent-soft, var(--accent));
    color: var(--on-accent-soft);
    border-color: var(--accent);
  }

  /* The dose chip earns two lines when a stock entry adds what it leaves,
     so it drops the pill radius for a rounded rect (--r-block, the one
     corner the app has) - a true pill's fully-rounded ends stop reading as
     a pill the moment its content wraps past one line. */
  .dose-chip {
    border-radius: var(--r-block);
    text-align: left;
  }
  .dose-chip-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .dose-chip-sub {
    font-size: var(--text-xs);
    font-weight: var(--weight-regular);
    /* Inherits the chip's own colour (plain, or on-accent-soft when
       active) rather than --text-2, which is wrong the moment the chip
       is active - opacity keeps it secondary either way. */
    opacity: 0.75;
  }
  .contextual-input {
    width: 100%;
    font-size: var(--text-sm);
  }
  .contextual-textarea {
    width: 100%;
    resize: vertical;
    font-family: var(--font-body);
    font-size: var(--text-sm);
  }
  .photo-add-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm);
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
  }
  .icon-btn-inline {
    position: relative;
    border: none;
    background: none;
    cursor: pointer;
    color: inherit;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    min-height: 24px;
    padding: 0;
    margin-left: var(--space-1);
  }
  .icon-btn-inline::after {
    content: '';
    position: absolute;
    inset: -12px;
  }
  .procedure-photo-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  /* Wraps the thumb only, not the star/remove badges beside it - a plain block the same
     size as the tile it holds, so it adds a tap target without shifting either badge's
     absolute position. */
  .photo-view {
    display: block; border: none; background: none; padding: 0; cursor: pointer;
    border-radius: var(--r-block);
  }

  /* Same 44px-touch-target/24px-badge shape as .photo-remove (screens.css),
     opposite corner so the two never collide. */
  .photo-star {
    position: absolute; bottom: -16px; left: -16px;
    width: var(--touch-target); height: var(--touch-target);
    border: none; cursor: pointer;
    background: none; color: var(--bg);
    display: flex; align-items: center; justify-content: center;
  }
  .photo-star::before {
    content: '';
    position: absolute; inset: 0; margin: auto;
    width: 24px; height: 24px; border-radius: 50%;
    background: var(--text);
  }
  .photo-star :global(.icon) { position: relative; }
  .photo-star.is-starred { color: var(--accent); }

  /* A player is a row of its own rather than photo-row/photo-wrap's fixed 72px square
     (screens.css): it is a transport across the width, not a tile. Both media are laid out
     here gave them one transport - a recording is that row, a video note is a frame with
     the same row under it. */
  .recording-list { display: flex; flex-direction: column; gap: var(--space-2); margin-bottom: var(--space-3); }
  .recording-row { display: flex; align-items: center; gap: var(--space-2); }
  .recording-remove {
    flex-shrink: 0;
    width: var(--touch-target); height: var(--touch-target);
    border: none; cursor: pointer;
    background: none; color: var(--text-2);
    display: flex; align-items: center; justify-content: center;
  }

  /* A video note is its picture plus the transport under it, so it is taller than a
     recording's row and its remove button sits at the top rather than centred against the
     player. The list wrapper is .recording-list either way - the gap and the column are the
     same, and a second class with the same rules would only drift. */
  .video-row { display: flex; align-items: flex-start; gap: var(--space-2); }
  .video-hint { margin: var(--space-3) 0 0; color: var(--text-2); font-size: 0.85rem; }
  .video-preview { position: relative; margin-top: var(--space-3); }
  .video-preview video {
    width: 100%; height: 40vh;
    border-radius: var(--r-block);
    background: #000;
    /* Mirrored, because a preview of your own face that moves the wrong way
       when you do is disorienting. The recording itself is not flipped. */
    transform: scaleX(-1);
  }
  .video-countdown {
    position: absolute; top: var(--space-2); right: var(--space-2);
    padding: 2px 8px; border-radius: var(--r-block);
    /* A label on a picture is a solid strip of the surface (DIRECTION Rule 10). */
    background: var(--surface); color: var(--text);
    font-size: 0.8rem; font-variant-numeric: tabular-nums;
  }

</style>
