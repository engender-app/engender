<script lang="ts">
  import { offerUndo, undoable } from '#lib/stores/deleteUndo.ts';
  import type { UndoableDelete } from '#lib/data/journal/undoableDelete.ts';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import ReadReserve from '#lib/components/kit/ReadReserve.svelte';
  import { readReserve, rememberReserve } from '#lib/data/homeReserve.ts';
  import SourceRecordHandoff from '#lib/components/SourceRecordHandoff.svelte';
  /* Transition steps has two optional built-in packs. Social and presentation
     steps default on and store ticks under the social pack. Polish legal
     steps default off in every language. Personal categories and their
     goals remain available in either case.

     The main control cycles a goal through its three states and announces
     its name and state, and does nothing else. The separate kit-row-act
     opens the goal sheet in any state (ADR-0068), where a milestone is made
     by hand. A document may arrive before its goal is checked.

     Keep the caveat and marker key above the legal list so readers know
     how to read it. Sources and the review date sit below. The heading
     counts unchecked steps in words (ADR-0012). */
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { withSourceReturn } from '#lib/navigation/sourceRecord.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { getLocale } from '#lib/paraglide/runtime.js';
  import { attempt, deleter, writer } from '#lib/stores/attempt.svelte.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { journal, liveList, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { fmtDay } from '#lib/data/dates.ts';
  import { epochDayFromLocalDate } from '#lib/data/epochDay.ts';
  import {
    LEGAL_GROUP,
    POLISH_INSTITUTIONS,
    POLISH_PACK,
    SOCIAL_PACK,
    formerKeysOf,
    isBuiltInGoal,
    ownStepsLeft,
    packKeyOf,
    polishSetAdded,
    setsToAdd,
    socialSetAdded,
    withSet,
    roadmapList,
    roadmapStepsLeft,
    socialGoalsInView,
    stepMilestone
  } from '#lib/data/roadmap.ts';
  import { tick } from 'svelte';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import type { RoadmapGoalStatus } from '#lib/data/types.ts';
  import LinkedDocuments from '#lib/components/LinkedDocuments.svelte';
  import {
    roadmapGoalNote,
    roadmapGoalNoteSecondary,
    roadmapCategoryName,
    roadmapGoalTitle,
    roadmapInstitutionName,
    roadmapPackCaveat,
    roadmapPackLanguage,
    roadmapPackMarkerNote,
    roadmapPackName,
    roadmapPackSources
  } from '#lib/data/vocabulary/roadmapLabels.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import Icon from '#lib/components/Icon.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import ChoiceChips from '#lib/components/kit/ChoiceChips.svelte';
  import FieldGroupHeading from '#lib/components/kit/FieldGroupHeading.svelte';
  import { POLISH_SET, SOCIAL_SET } from '#lib/data/roadmapSets.ts';
  import { scrollBehavior } from '#lib/motion/tokens.ts';
  import Sheet from '#lib/components/Sheet.svelte';
  import ConfirmDeleteSheet from '#lib/components/kit/ConfirmDeleteSheet.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { collapse, crossfade, disclose, resize, unpinLeaving } from '#lib/motion/reveal.ts';
  import { followersAfter, openBlocks, type Opening } from '#lib/motion/openBlocks.ts';
  import Institutions from './Institutions.svelte';
  import { crossfadeDuration, fadeOnly, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';

  /* One bundled pack, so no picker: the scope decision ships Polish only. A second pack
     would turn this into a choice, and nothing below assumes there is one. */
  const pack = POLISH_PACK;
  /* A pack with no file for the app's language shows in its own, says so once, and marks
     its text with that language for a screen reader. */
  const packLang = roadmapPackLanguage(pack.key);
  const untranslated = packLang !== getLocale();

  /* Closed by default: the pack's own provenance used
     to be the first thing the screen said. */
  let packDetailsOpen = $state(false);

  /* Both groups' ticks in one map: a goal key names its group
     (`social-` or `pl-`), so the two packs' keys never meet. */
  let statusQuery = liveQuery((j) => j.roadmap.getGoalStatuses(pack.key, pack.renamed));
  let socialStatusQuery = liveQuery((j) => j.roadmap.getGoalStatuses(SOCIAL_PACK.key));
  let statuses = $derived({ ...statusQuery.value, ...socialStatusQuery.value });

  let customQuery = liveList((j) => j.roadmap.getCustomGoals());
  let customGoals = $derived(customQuery.rows);

  let categoryQuery = liveList((j) => j.roadmap.getCategories());
  let categories = $derived(categoryQuery.rows);

  /* The institution list, read here rather
     than in its own component so the reserve below waits for it too. */
  let institutionQuery = liveList((j) => j.roadmap.getInstitutions());
  let institutionChangeQuery = liveList((j) => j.roadmap.getInstitutionChanges());
  let institutionsPanel = $state<ReturnType<typeof Institutions> | null>(null);

  /* The sets of steps added, from the screen's add sheet (`prefs.roadmapSets`). The Polish
     set is added in no language until somebody adds it. A set removed keeps its ticks,
     statuses, hidden flags and filed documents, so adding it back brings back exactly what
     was there. */
  let polishShown = $derived(polishSetAdded(prefs.roadmapSets));

  let hiddenQuery = liveQuery((j) => j.roadmap.getHiddenGoals(pack.key, pack.renamed));
  let socialHiddenQuery = liveQuery((j) => j.roadmap.getHiddenGoals(SOCIAL_PACK.key));
  let hiddenGoals = $derived([...(hiddenQuery.value ?? []), ...(socialHiddenQuery.value ?? [])]);
  /* Only what the screen is showing a group for: the "Hidden steps" list
     is a way back to rows of a group that is on. */
  let hiddenBuiltIns = $derived(
    [...(polishShown ? pack.goals : []), ...(socialSetAdded(prefs.roadmapSets) ? SOCIAL_PACK.goals : [])].filter((goal) =>
      hiddenGoals.includes(goal.key)
    )
  );
  let hiddenInstitutions = $derived(polishShown ? POLISH_INSTITUTIONS.filter((one) => hiddenGoals.includes(one.key)) : []);
  let hiddenGoalsOpen = $state(false);
  let list = $derived(roadmapList(pack, polishShown, customGoals, hiddenGoals, categories));

  /* The switch mounts the legal group in parts. Whole, it is about 3000px of rows, and
     building all of it in the frame the switch turns held the phone's frame loop for 50 to
     107ms, so the list under it sat still and then caught up in lumps. The first part is
     about the rows the screen below the switch can show, which is all the opening travels
     (`onScreen`); the rest follows a few rows a frame once that travel has ended, inserted
     above the goals the person added and the sources, which mount with the group, and the
     offices come last. Only when the switch turns it on: a group already on when the screen
     opens arrives with the screen, and plays no opening to wait for. A Polish step with its
     note is 94 to 267px at 390px wide. */
  const LEGAL_ROW_GUESS = 96;
  const LEGAL_ROWS_PER_FRAME = 4;
  let legalLimit = $state(Infinity);
  /* The rows a later part adds open only where they land on screen
     (`belowFold`): under the bottom edge nothing of a travel is painted,
     and twenty height travels there would cost the frames this saves. A
     guess that came up short is the case that still opens. */
  let legalFilling = $state(false);
  let shownGoals = $derived(legalLimit >= list.goals.length ? list.goals : list.goals.slice(0, legalLimit));

  /* The opening itself. `disclose` would animate the pack's and the section's heights, a
     main-thread layout travel that Svelte starts a frame after the switch's commit: on the
     phone the switch's thumb (a transform) set off while the list under the group waited,
     then caught up in a lump. So both boxes arrive without a disclose (`skipOpening`) and
     `openBlocks` runs the same opening, on the same duration and curve, as transforms the
     compositor carries: what follows the group slides down, the group's boxes are clipped
     to its edge. The rest of the rows start when that ends. A switch turned off while it
     runs plays it back (`openOrDisclose`'s out). */
  let screenEl = $state<HTMLElement | null>(null);
  let skipOpening = false;
  let opening: Opening | null = null;
  let switchSeq = 0;
  let legalFallback: ReturnType<typeof setTimeout> | undefined;
  function openOrDisclose(node: Element, params?: { onScreen?: boolean }, options?: { direction?: string }) {
    if (options?.direction === 'out' && opening?.claims(node)) return opening.retreat();
    return disclose(node, { ...params, skip: skipOpening });
  }
  function setPolishSet(on: boolean) {
    /* Reduced motion cuts the group in whole: there is no travel to wait
       for, and a cut that then went on growing below would be two. */
    /* This screen's own body: the app keeps other doors' screens mounted,
       and a document-wide query found one of theirs on the phone, so no
       opening ran and the group was cut in. */
    const body = screenEl?.querySelector<HTMLElement>('[data-read-reserve-body]') ?? null;
    if (on && !isReducedMotion() && body && !body.querySelector('[data-roadmap-legal]')) {
      const before = new Map([...body.children].map((el) => [el, el.getBoundingClientRect().top] as const));
      /* The group lands under the screen's other groups, so the rows the window can show
         are at most a window's worth. */
      legalLimit = Math.max(1, Math.ceil(innerHeight / LEGAL_ROW_GUESS) + 1);
      skipOpening = true;
      /* Where the opening has nothing to move (the list starts under the
         screen, or this runtime cannot animate), the rest follows after
         the time the opening would have taken. */
      clearTimeout(legalFallback);
      legalFallback = setTimeout(() => {
        if (!opening) skipOpening = false;
        fillLegalGroup();
      }, motionDuration('--dur-med') + 200);
      prefs.roadmapSets = withSet(prefs.roadmapSets, pack.key, on);
      const seq = ++switchSeq;
      void tick().then(() => {
        if (seq !== switchSeq || !polishShown) return;
        const section = body.querySelector<HTMLElement>('[data-roadmap-legal]');
        if (!section) return;
        /* The pack's provenance opens inside its group now, so the group is the one block. */
        const followers = followersAfter(section, body.children);
        opening = openBlocks({
          pack: null,
          section,
          between: [],
          followers,
          before,
          onSettled: (retreated) => {
            opening = null;
            skipOpening = false;
            if (!retreated) {
              clearTimeout(legalFallback);
              fillLegalGroup();
            }
          }
        });
      });
      return;
    }
    switchSeq += 1;
    prefs.roadmapSets = withSet(prefs.roadmapSets, pack.key, on);
  }

  /* Adding or removing a set, once the sheet it was chosen in has left, so the group is
     seen to arrive or leave. The Polish set opens in parts (above); the Social set is one
     disclosure. Nothing but the list is written: the ticks stay where they are. */
  let pendingSet: { key: string; on: boolean } | null = null;
  function applyPendingSet() {
    const change = pendingSet;
    pendingSet = null;
    if (!change) return;
    if (change.key === pack.key) setPolishSet(change.on);
    else prefs.roadmapSets = withSet(prefs.roadmapSets, change.key, change.on);
    if (change.on) showAddedSet(change.key);
    /* Removing says it worked, and can be taken back from the toast. */
    else
      toast(m.roadmap_set_removed({ set: setName(change.key) }), {
        kind: 'set-removed',
        actionLabel: m.delete_undo(),
        onAction: () => {
          pendingSet = { key: change.key, on: true };
          applyPendingSet();
        }
      });
  }

  /* A set added lands where the screen puts its group, often under the fold (the Polish
     group goes below the Social one), where adding it looked like nothing happened. Once
     its opening has had its time, the screen brings the group's heading up into view. */
  function showAddedSet(key: string) {
    setTimeout(() => {
      const heading = screenEl?.querySelector<HTMLElement>(`[data-set-heading="${key}"]`);
      const region = screenEl?.closest<HTMLElement>('[data-app-scroll-region]');
      if (!heading || !region) return;
      const top = heading.getBoundingClientRect().top;
      if (top > 96 && top < innerHeight - 160) return;
      region.scrollTo({ top: region.scrollTop + top - 96, behavior: scrollBehavior() });
    }, motionDuration('--dur-med') + 120);
  }

  /* The header's add sheet: a step, a category, or a set of steps not added yet. A step
     needs a group to go in, so it is offered while there is one. */
  let addSheetOpen = $state(false);
  let afterAddSheet: (() => void) | null = null;
  let stepGroups = $derived([
    ...(polishShown ? [{ value: LEGAL_GROUP, label: m.roadmap_polish_steps_title() }] : []),
    ...categories.map((category) => ({ value: category.id, label: roadmapCategoryName(category) }))
  ]);
  let setsNotAdded = $derived(setsToAdd(prefs.roadmapSets).filter((key) => key in SET_FACES));
  /* What each set is called and drawn with, one table for the sheets and the headings. */
  const SET_FACES: Record<string, { name: () => string; about: () => string; icon: string }> = {
    [SOCIAL_SET]: { name: m.roadmap_social_steps_title, about: m.roadmap_social_steps_sub, icon: 'person' },
    [POLISH_SET]: { name: m.roadmap_polish_steps_title, about: m.roadmap_polish_steps_sub, icon: 'globe' }
  };
  const setName = (key: string) => SET_FACES[key]?.name() ?? key;
  function chooseFromAddSheet(next: () => void) {
    afterAddSheet = next;
    addSheetOpen = false;
  }
  function addSheetClosed() {
    const next = afterAddSheet;
    afterAddSheet = null;
    next?.();
  }

  /* A set's own sheet, from the menu on its heading: what removing it does, and the button.
     The key stays after the sheet closes so its words do not go blank while it slides. */
  let setSheetOpen = $state(false);
  let setSheetKey = $state<string>(SOCIAL_SET);
  const openSet = (key: string) => {
    setSheetKey = key;
    setSheetOpen = true;
  };

  function fillLegalGroup() {
    if (legalLimit === Infinity || legalFilling) return;
    legalFilling = true;
    const step = () => {
      if (!polishShown) return;
      if (legalLimit + LEGAL_ROWS_PER_FRAME < list.goals.length) {
        legalLimit += LEGAL_ROWS_PER_FRAME;
        requestAnimationFrame(step);
      } else {
        legalLimit = Infinity;
        requestAnimationFrame(() => (legalFilling = false));
      }
    };
    step();
  }
  $effect(() => {
    if (!polishShown) {
      legalLimit = Infinity;
      legalFilling = false;
    }
  });
  let stepsLeft = $derived(roadmapStepsLeft(list, (key) => statuses[key] ?? 'unchecked'));
  let anySteps = $derived(list.goals.length + list.legalGoals.length > 0);
  let socialGoals = $derived(socialGoalsInView(prefs.roadmapSets, hiddenGoals));
  let socialLeft = $derived(socialGoals.filter((goal) => (statuses[goal.key] ?? 'unchecked') === 'unchecked').length);
  let loaded = $derived(
    !statusQuery.loading &&
      !socialStatusQuery.loading &&
      !socialHiddenQuery.loading &&
      !customQuery.loading &&
      !hiddenQuery.loading &&
      !categoryQuery.loading &&
      !institutionQuery.loading &&
      !institutionChangeQuery.loading
  );
  const fadeCount = (_node: Element) =>
    fadeOnly(Math.max(motionDuration('--dur-fast'), crossfadeDuration()));
  /* The goal sheet's milestone row and its "Add as a milestone" button swap in one place:
     the leaving one crossfades out of flow, this one fades in where it lands, and `resize`
     carries the height between them. One resumed mid-fade is unpinned (unpinLeaving). */
  const fadeArrival = (node: Element) => {
    unpinLeaving(node);
    return fadeCount(node);
  };

  /* Split by hand rather than run through epochDayFromDateInputValue: the
     review date is a bundled constant that roadmap.test.ts already asserts
     is an ISO day, so a nullable parser here would buy nothing but a branch
     no input can reach. */
  const [year, month, day] = pack.reviewedOn.split('-').map(Number);
  const reviewedLabel = fmtDay(epochDayFromLocalDate(new Date(year, month - 1, day)), {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });

  /* unchecked -> checked -> not-my-path -> unchecked. A tap cycles through
     all three rather than needing a separate affordance for "not my
     path": the ticket asks for a third state on the same tick, not a
     second control next to it. */
  function nextStatus(status: RoadmapGoalStatus): RoadmapGoalStatus {
    if (status === 'unchecked') return 'checked';
    if (status === 'checked') return 'not-my-path';
    return 'unchecked';
  }

  /* A tick writes the tick and nothing else. Its toast says so, and while the step has no
     milestone it carries "Add as a milestone", the sheet's own link: a way to the form the
     person can take or let expire, never a sheet that stops them. */
  function sayTicked(goalKey: string) {
    const made = stepMilestone(vocabulary.milestones, goalKey, pack.renamed);
    toast(m.roadmap_step_ticked(), {
      kind: 'record-saved',
      ...(made ? {} : {
        actionLabel: m.roadmap_add_as_milestone(),
        onAction: () => void goto(returningToGoal('/transition/milestones?step=' + encodeURIComponent(goalKey), goalKey))
      })
    });
  }

  const toggleBuiltIn = async (goalKey: string) => {
    const next = nextStatus(statuses[goalKey] ?? 'unchecked');
    if (await attempt(() => journal.roadmap.setGoalStatus(packKeyOf(goalKey), goalKey, next, formerKeysOf(pack.renamed, goalKey)), m.write_failed()) && next === 'checked') sayTicked(goalKey);
  };

  const toggleCustom = async (goal: { id: string; status: RoadmapGoalStatus }) => {
    const next = nextStatus(goal.status);
    if (await attempt(() => journal.roadmap.setCustomGoalStatus(goal.id, next), m.write_failed()) && next === 'checked') sayTicked(goal.id);
  };

  function stateLabel(status: RoadmapGoalStatus): string {
    if (status === 'checked') return m.roadmap_state_checked();
    if (status === 'not-my-path') return m.roadmap_state_not_my_path();
    return m.roadmap_state_unchecked();
  }

  /* Which group the new-goal sheet adds to: LEGAL_GROUP or a category's
     uuid. Null while the sheet is closed. */
  let addingTo = $state<string | null>(null);
  let newGoalText = $state('');
  /* From the header's add sheet the step can go in any group that takes steps, so the sheet
     asks which; from a group's own last row it is that group. */
  let pickingGroup = $state(false);
  const startAddingGoal = (group: string, picking = false) => {
    pickingGroup = picking;
    addingTo = group;
    newGoalText = '';
  };

  /* A roadmap goal is a step (ADR-0068). The sheet records which goal is open. */
  let selectedGoal = $state<{ key: string; title: string; builtin: boolean } | null>(null);
  let selectedStatus = $derived<RoadmapGoalStatus>(
    !selectedGoal
      ? 'unchecked'
      : selectedGoal.builtin
        ? (statuses[selectedGoal.key] ?? 'unchecked')
        : (customGoals.find((goal) => goal.id === selectedGoal!.key)?.status ?? 'unchecked')
  );
  let selectedMilestone = $derived(selectedGoal ? stepMilestone(vocabulary.milestones, selectedGoal.key, pack.renamed) : null);

  /* Read live for the same reason the tick is: a custom goal's
     text is editable from inside this sheet, so the title it was opened
     under is a snapshot the moment somebody saves a new wording. A built-in
     goal's title is bundled text and has nowhere else to come from. */
  let selectedTitle = $derived(
    !selectedGoal
      ? ''
      : selectedGoal.builtin
        ? selectedGoal.title
        : (customGoals.find((goal) => goal.id === selectedGoal!.key)?.text ?? selectedGoal.title)
  );

  /* The milestone itself, or the milestone form with this step in it, not the list. Back
     from either reopens this goal's sheet through the `?goal=` this screen already answers. */
  function returningToGoal(target: string, goalKey: string): string {
    const here = new URL(page.url.href);
    here.hash = '';
    here.searchParams.set('goal', goalKey);
    return withSourceReturn(target, here);
  }

  const openBuiltInGoal = (key: string) => (selectedGoal = { key, title: roadmapGoalTitle(key), builtin: true });
  const openCustomGoal = (goal: { id: string; text: string }) => {
    selectedGoal = { key: goal.id, title: goal.text, builtin: false };
    goalDraft = goal.text;
  };

  /* Editing and deleting a custom goal (ADR-0068), both of them
     inside the sheet and neither of them offered on a built-in goal: there
     is no row to edit and nothing to delete.

     The write goes unawaited and uncaught, which is what the three writes
     above it do - the only way `updateCustomGoalText` throws is an id this
     screen's own live list still holds, and a single write here that
     reported a failure while the tick beside it did not would be the
     inconsistency, not the fix. */
  let goalDraft = $state('');
  let confirmingDelete = $state(false);

  /* The confirmation counts what it is about to unfile, so this asks for the
     documents a second time rather than reading them off LinkedDocuments
     inside the sheet - a shared component across four kinds does not grow a
     callback so that one caller can count its rows. One indexed read, only
     while a custom goal's sheet is open. */
  let goalDocuments = liveList((j) =>
    selectedGoal && !selectedGoal.builtin
      ? j.documents.getDocumentsLinkedTo('goal', selectedGoal.key)
      : Promise.resolve(undefined)
  );

  /* Held once rather than restated on the button: the walkthrough asserts on
     the disabled state, so the two must not be able to drift apart. */
  let goalRewording = $derived(goalDraft.trim());
  let canSaveGoal = $derived(
    selectedGoal !== null && !selectedGoal.builtin && goalRewording !== '' && goalRewording !== selectedTitle
  );

  /* On the confirm button as a handle rather than left for a test to read out of the
     sentence: the walkthrough has to be able to check the count without gripping the plural
     copy that carries it. */
  let unfiledByDelete = $derived(goalDocuments.rows.length);

  const visibilityWrite = writer();
  let selectedHidden = $derived(!!selectedGoal?.builtin && hiddenGoals.includes(selectedGoal.key));
  const toggleGoalVisibility = async () => {
    if (!selectedGoal?.builtin || !isBuiltInGoal(selectedGoal.key)) return;
    const key = selectedGoal.key;
    const hidden = !selectedHidden;
    if (await visibilityWrite.run(() => journal.roadmap.setGoalHidden(packKeyOf(key), key, hidden, formerKeysOf(pack.renamed, key)), m.write_failed())) {
      closeGoalSheet();
    }
  };

  const goalWrite = writer();
  const saveGoalText = async () => {
    if (!canSaveGoal) return;
    const key = selectedGoal!.key;
    const text = goalRewording;
    if (await goalWrite.run(() => journal.roadmap.updateCustomGoalText(key, text), m.write_failed())) {
      toast(m.saved(), { kind: 'record-saved' });
    }
  };

  /* Both sheets wait for the delete and then close together: a failed one keeps the
     question up with the goal still there, rather than closing over a goal that never went. */
  const removing = deleter();
  const deleteGoal = async () => {
    if (!selectedGoal) return;
    const id = selectedGoal.key;
    let deletion: UndoableDelete | undefined;
    if (!(await removing.run(async () => { deletion = await undoable((j) => j.roadmap.deleteCustomGoal(id)); }))) return;
    confirmingDelete = false;
    closeGoalSheet();
    offerUndo(deletion!, m.record_deleted());
  };

  const addGoalWrite = writer();
  async function addGoal() {
    const text = newGoalText.trim();
    const group = addingTo;
    if (!text || group === null) return;
    if (!(await addGoalWrite.run(() => journal.roadmap.addCustomGoal(text, group), m.write_failed()))) return;
    addingTo = null;
    toast(m.saved(), { kind: 'record-saved' });
  }

  /* The person's categories. A new one is a name and nothing
     else; renaming and removing live in its own sheet, opened from the
     pencil on its heading, the place a control for the area as a whole
     goes (SectionHeading's `action`). */
  let addingCategory = $state(false);
  let newCategoryName = $state('');
  const addCategoryWrite = writer();
  async function addCategory() {
    const name = newCategoryName.trim();
    if (!name) return;
    if (!(await addCategoryWrite.run(() => journal.roadmap.addCategory(name), m.write_failed()))) return;
    addingCategory = false;
    toast(m.saved(), { kind: 'record-saved' });
  }

  /* Identity only, like the goal sheet: the name shown is read live. */
  let selectedCategoryId = $state<string | null>(null);
  let selectedCategory = $derived(categories.find((one) => one.id === selectedCategoryId) ?? null);
  let selectedCategoryName = $derived(selectedCategory ? roadmapCategoryName(selectedCategory) : '');
  let categoryDraft = $state('');
  let goalsInSelectedCategory = $derived(customGoals.filter((goal) => goal.track === selectedCategoryId).length);
  const openCategory = (category: { id: string; name: string }) => {
    selectedCategoryId = category.id;
    categoryDraft = roadmapCategoryName(category);
  };
  let canSaveCategory = $derived(
    selectedCategory !== null && categoryDraft.trim() !== '' && categoryDraft.trim() !== selectedCategoryName
  );
  const categoryWrite = writer();
  const saveCategoryName = async () => {
    if (!canSaveCategory) return;
    const id = selectedCategoryId!;
    const name = categoryDraft.trim();
    if (await categoryWrite.run(() => journal.roadmap.renameCategory(id, name), m.write_failed())) {
      selectedCategoryId = null;
      toast(m.saved(), { kind: 'record-saved' });
    }
  };
  let confirmingCategoryDelete = $state(false);
  const removingCategory = deleter();
  const deleteCategory = async () => {
    const id = selectedCategoryId;
    if (id === null) return;
    let deletion: UndoableDelete | undefined;
    if (!(await removingCategory.run(async () => { deletion = await undoable((j) => j.roadmap.deleteCategory(id)); }))) return;
    confirmingCategoryDelete = false;
    selectedCategoryId = null;
    offerUndo(deletion!, m.record_deleted());
  };

  let sourceId = $derived(page.url.searchParams.get('goal'));
  let sourceBuiltin = $derived(sourceId !== null && isBuiltInGoal(sourceId) ? sourceId : null);
  let sourceCustom = $derived(customGoals.find((goal) => goal.id === sourceId));
  /* A document filed under an institution links here with the same
     `?goal=`, since the six that were steps kept their keys. */
  let sourceInstitution = $derived(
    sourceId !== null && (POLISH_INSTITUTIONS.some((one) => one.key === sourceId) || institutionQuery.rows.some((one) => one.id === sourceId))
  );
  function openSource() {
    if (sourceBuiltin) openBuiltInGoal(sourceBuiltin);
    else if (sourceCustom) openCustomGoal(sourceCustom);
    else if (sourceInstitution && sourceId !== null) institutionsPanel?.open(sourceId);
  }

  function closeGoalSheet() {
    selectedGoal = null;
  }


  /* Latched: a reserve must not put its placeholder back. */
  let roadmapRevealed = $state(false);
  $effect.pre(() => {
    if (!roadmapRevealed && loaded && vocabulary.ready) roadmapRevealed = true;
  });
  const roadmapEstimate = readReserve('roadmap');
  const roadmapRemember = (px: number) => rememberReserve('roadmap', px);
</script>

<!-- A goal's title with its strike: a copy of the words laid over them, transparent, whose
     inline background draws one 2px line per wrapped line (box-decoration-break: clone).
     The copy is clipped from the left and the clip opens when the goal is done, so the
     strike travels by clip-path alone. -->
{#snippet struck(text: string)}
  <span class="roadmap-strike-text">{text}<span class="roadmap-strike-lines" aria-hidden="true"><span>{text}</span></span></span>
{/snippet}

<!-- A step of a built-in group: the tick that cycles, and the control that
     opens the step's own sheet. The row's own div, and the transition on it,
     stay in each group's each block. -->
{#snippet builtInRow(key: string, status: RoadmapGoalStatus)}
  <!-- No press scale on the row's main half: it is most of the row's width, and the compact
       depth walked the title and the box inward under the finger while the card held still.
       The wash answers the tap, as it does on ListRow, and the tick's own crossing is what
       says it worked. -->
  <button
    type="button"
    class="kit-row-main"
    data-no-press
    aria-label={`${roadmapGoalTitle(key)} — ${stateLabel(status)}`}
    onclick={() => toggleBuiltIn(key)}
  >
    <!-- Both glyphs stay in the markup and cross on opacity and a scale rather than being
         added and removed: a glyph that appears in one frame is a yank in both directions,
         and which one shows is on the box's own classes. -->
    <span class="roadmap-box" class:roadmap-ticked={status === 'checked'} class:roadmap-skip={status === 'not-my-path'}>
      <span class="roadmap-tick" class:roadmap-tick-shown={status === 'checked'} aria-hidden="true"><Icon name="check" size={20} /></span>
      <span class="roadmap-tick" class:roadmap-tick-shown={status === 'not-my-path'} aria-hidden="true"><Icon name="x" size={16} /></span>
    </span>
    <span class="kit-row-text">
      <span
        class="kit-row-title"
        class:roadmap-done={status === 'checked'}
        class:roadmap-skip-text={status === 'not-my-path'}
      >
        {@render struck(roadmapGoalTitle(key))}
      </span>
      {#if roadmapGoalNote(key)}
        <span class="kit-row-sub">{roadmapGoalNote(key)}</span>
      {/if}
      {#if roadmapGoalNoteSecondary(key)}
        <span class="kit-row-sub">{roadmapGoalNoteSecondary(key)}</span>
      {/if}
    </span>
  </button>
  <button
    type="button"
    class="kit-row-act press"
    data-open-goal={key}
    aria-label={m.roadmap_goal_open_aria({ goal: roadmapGoalTitle(key) })}
    onclick={() => openBuiltInGoal(key)}
  >
    <Icon name="chevronRight" size={18} />
  </button>
{/snippet}

<!-- A goal the person wrote, in whichever group it sits. -->
{#snippet customRow(goal: { id: string; track: string; text: string; status: RoadmapGoalStatus })}
  <div transition:collapse class="kit-row is-split" data-goal={goal.id} data-status={goal.status}>
    <!-- No press scale, for the built-in row's reason above. -->
    <button
      type="button"
      class="kit-row-main"
      data-no-press
      aria-label={`${goal.text} — ${stateLabel(goal.status)}`}
      onclick={() => toggleCustom(goal)}
    >
      <span
        class="roadmap-box"
        class:roadmap-ticked={goal.status === 'checked'}
        class:roadmap-skip={goal.status === 'not-my-path'}
      >
        <span class="roadmap-tick" class:roadmap-tick-shown={goal.status === 'checked'} aria-hidden="true"><Icon name="check" size={20} /></span>
        <span class="roadmap-tick" class:roadmap-tick-shown={goal.status === 'not-my-path'} aria-hidden="true"><Icon name="x" size={16} /></span>
      </span>
      <span class="kit-row-text">
        <!-- A rewording crossfades the old words into the new in one grid
             cell, and `resize` carries the row's height when the new words
             take a line more or less, so nothing under the row steps. -->
        <span
          class="kit-row-title"
          class:roadmap-done={goal.status === 'checked'}
          class:roadmap-skip-text={goal.status === 'not-my-path'}
          use:resize
        >
          <span class="roadmap-fade">
            {#key goal.text}
              <span transition:fadeCount>{@render struck(goal.text)}</span>
            {/key}
          </span>
        </span>
      </span>
    </button>
    <button
      type="button"
      class="kit-row-act press"
      data-open-goal={goal.id}
      aria-label={m.roadmap_goal_open_aria({ goal: goal.text })}
      onclick={() => openCustomGoal(goal)}
    >
      <Icon name="chevronRight" size={18} />
    </button>
  </div>
{/snippet}

<!-- A set's heading: its name, the steps still unchecked on the second line, and the menu
     that removes the set. The same shape as a category's heading, with the menu where the
     pencil is. `resize` carries a count that takes a line more or less. -->
{#snippet setHeading(key: string, left: number, counted: boolean)}
  <div class="roadmap-heading" data-set-heading={key} use:resize>
    <SectionHeading text={setName(key)} crossfade sub={counted ? m.roadmap_track_steps_left({ count: left }) : ''}>
      {#snippet action()}
        <button
          type="button"
          class="icon-btn press roadmap-edit-category"
          data-set-menu={key}
          aria-label={m.roadmap_set_menu_aria({ set: setName(key) })}
          onclick={() => openSet(key)}
        >
          <Icon name="dots" size={18} />
        </button>
      {/snippet}
    </SectionHeading>
  </div>
{/snippet}

<!-- The last row of every group: a goal of the person's own, added to that
     group. -->
{#snippet addGoalRow(group: string)}
  <!-- A full-width row like the goals above it, so no press scale either. -->
  <button class="kit-row" data-add-goal={group} data-no-press onclick={() => startAddingGoal(group)}>
    <span class="roadmap-box add-icon"><Icon name="plus" size={20} /></span>
    <span class="kit-row-text"><span class="kit-row-title muted">{m.roadmap_new_goal()}</span></span>
  </button>
{/snippet}

<div class="screen" bind:this={screenEl}>
  <ScreenHeader title={m.roadmap_title()} back="/more">
    {#snippet actions()}
      <button class="icon-btn press" data-add aria-label={m.roadmap_add_aria()} onclick={() => (addSheetOpen = true)}>
        <Icon name="plus" size={22} />
      </button>
    {/snippet}
  </ScreenHeader>
  <!-- Milestones holds the dated side of the same transition, and links back: a row in a list
       of its own, the app's way of going somewhere, rather than heading the switches below. -->
  <ListCard role={roleAt(activeFlag.roles, 0)}>
    <ListRow key="to-milestones" data-to-milestones icon="summit" title={m.milestones()} href="/transition/milestones" />
  </ListCard>
  <SourceRecordHandoff
    id={sourceId}
    ready={!!sourceBuiltin || (!customQuery.loading && !customQuery.failed && !institutionQuery.loading && !institutionQuery.failed)}
    found={!!sourceBuiltin || !!sourceCustom || sourceInstitution}
    onOpen={openSource}
  />

  <!-- Held at last visit's height until the goals have answered, then faded in: the list and sources cut in at full opacity over the skeleton. -->
  <ReadReserve ready={roadmapRevealed} estimate={roadmapEstimate} onrest={roadmapRemember}>
    {#if hiddenBuiltIns.length + hiddenInstitutions.length > 0}
      <button class="btn btn-ghost press" data-show-hidden-goals onclick={() => (hiddenGoalsOpen = true)} transition:disclose>
        <span>{m.roadmap_hidden_goals_count({ n: hiddenBuiltIns.length + hiddenInstitutions.length })}</span>
      </button>
    {/if}

    <!-- The social and presentation steps, above the legal group: nothing in them is tied
         to a country. With the set not added, or every step hidden, there is nothing to draw. -->
    <!-- While the set is added its heading stays, even with every step hidden, so its menu
         can still remove it. -->
    {#if socialSetAdded(prefs.roadmapSets)}
      <section class="roadmap-group" data-roadmap-social transition:disclose>
        {@render setHeading(SOCIAL_SET, socialLeft, socialGoals.length > 0)}
        {#if socialGoals.length > 0}
          <div transition:disclose>
            <ListCard role={roleAt(activeFlag.roles, 2)}>
              <div class="rows-divide" data-roadmap-social-goals>
                {#each socialGoals as goal (goal.key)}
                  {@const status = statuses[goal.key] ?? 'unchecked'}
                  <div class="kit-row is-split" data-goal={goal.key} data-status={status} transition:disclose>
                    {@render builtInRow(goal.key, status)}
                  </div>
                {/each}
              </div>
            </ListCard>
          </div>
        {/if}
      </section>
    {/if}

    <!-- The Polish legal steps, the one built-in group, and the goals the
         person added to it; all of it shows and hides with the switch, as
         one block that travels only the part the screen shows (`onScreen`:
         the group is about 3000px, and travelled whole its edge crossed the
         screen in one frame). The sources and the checked-on date close the
         group rather than the screen, since they are about these steps. -->
    {#if polishShown}
      <section class="roadmap-group" data-roadmap-legal transition:openOrDisclose={{ onScreen: true }}>
        {@render setHeading(pack.key, stepsLeft, anySteps)}
        <!-- A country set opens with where its steps come from: the caveat, the marker note,
             the sources and the day they were checked, and who wrote and checked them. -->
        <div data-roadmap-pack>
          <ListCard role={roleAt(activeFlag.roles, 0)}>
            <ListRow
              data-roadmap-pack-toggle
              onclick={() => (packDetailsOpen = !packDetailsOpen)}
              aria-expanded={packDetailsOpen}
              chevron={false}
              icon="globe"
              title={m.roadmap_pack_details_toggle()}
            >
              {#snippet trailing()}
                <Icon name={packDetailsOpen ? 'chevronDown' : 'chevronRight'} size={20} />
              {/snippet}
            </ListRow>
          </ListCard>
          {#if packDetailsOpen}
            <div data-roadmap-pack-details lang={untranslated ? packLang : undefined} transition:disclose>
              <Notice
                icon="globe"
                key="roadmap-pack"
                title={roadmapPackName(pack.key)}
                text={roadmapPackCaveat(pack.key)}
              />
              <div class="roadmap-provenance">
                <p class="small">{roadmapPackMarkerNote(pack.key)}</p>
                <p class="small">{m.roadmap_not_advice()}</p>
                <p class="small" data-roadmap-sources>{roadmapPackSources(pack.key)} {m.roadmap_reviewed_on({ date: reviewedLabel })}</p>
                {#if pack.origin === 'contributors'}
                  <p class="small" data-roadmap-contributors>{m.roadmap_pack_contributors({ count: pack.reviewers, date: reviewedLabel })}</p>
                {/if}
              </div>
            </div>
          {/if}
        </div>
        {#if untranslated}
          <p class="roadmap-untranslated muted small" data-roadmap-untranslated>{m.roadmap_pack_not_translated()}</p>
        {/if}
        <ListCard role={roleAt(activeFlag.roles, 1)}>
          <!-- Use a split row (ADR-0068). The main control cycles three goal states and
               the chevron opens the goal sheet with its milestone and documents. Animate
               a single row's visibility and keep the divider at the end of the pack. -->
          {#if list.goals.length > 0}
            <div class="rows-divide" data-roadmap-pack-goals lang={untranslated ? packLang : undefined}>
              {#each shownGoals as goal (goal.key)}
                {@const status = statuses[goal.key] ?? 'unchecked'}
                <div class="kit-row is-split" data-goal={goal.key} data-status={status} transition:disclose={{ belowFold: legalFilling }}>
                  {@render builtInRow(goal.key, status)}
                </div>
              {/each}
            </div>
          {/if}
          <!-- Each row in a wrapper of its own so the disclosure belongs to
               the each block that adds and removes it (a transition inside
               a snippet is not that block's), and .rows-divide keeps the
               hairlines between them. -->
          {#each list.legalGoals as goal (goal.id)}
            <div class="rows-divide" transition:disclose>{@render customRow(goal)}</div>
          {/each}
          {@render addGoalRow(LEGAL_GROUP)}
        </ListCard>
        <!-- After the court steps, the offices to update once the ruling is
             final. Inside this section rather
             than beside it, so the switch moves one block: two blocks
             collapsing at once on two curves made the second one rise into
             view and sink again, and its margin dropped the categories 20px
             in the frame it left. -->
        <Institutions
          part="list"
          onOpen={(id) => institutionsPanel?.open(id)}
          shown={polishShown && legalLimit === Infinity}
          belowFold={legalFilling}
          own={institutionQuery.rows}
          changes={institutionChangeQuery.rows}
          {hiddenGoals}
          packKey={pack.key}
        />
      </section>
    {/if}


    <!-- The person's own categories, whatever the switch says. A category
         arrives and leaves as one block, heading and card together, and a
         rename crossfades its heading in place. -->
    {#each list.categories as { category, goals } (category.id)}
      {@const left = ownStepsLeft(goals)}
      <section class="roadmap-group" data-roadmap-category={category.id} transition:disclose>
        <!-- `resize`: a rename a line longer or shorter changes the
             heading's height, and the card under it travels that height
             rather than stepping by it. The count sits on the heading's
             second line, so the pencil is the whole of the action and the
             name has the rest of the line. -->
        <div class="roadmap-heading" use:resize>
          <SectionHeading
            text={roadmapCategoryName(category)}
            crossfade
            sub={goals.length > 0 ? m.roadmap_track_steps_left({ count: left }) : ''}
          >
            {#snippet action()}
              <button
                type="button"
                class="icon-btn press roadmap-edit-category"
                data-edit-category={category.id}
                aria-label={m.roadmap_category_edit_aria({ category: roadmapCategoryName(category) })}
                onclick={() => openCategory(category)}
              >
                <Icon name="pencil" size={18} />
              </button>
            {/snippet}
          </SectionHeading>
        </div>
        <ListCard role={roleAt(activeFlag.roles, 2)}>
          {#each goals as goal (goal.id)}
            <div class="rows-divide" transition:disclose>{@render customRow(goal)}</div>
          {/each}
          {@render addGoalRow(category.id)}
        </ListCard>
      </section>
    {/each}

    <div class="roadmap-new-category">
      <!-- With no set and no category of their own the screen would be the Milestones row
           and this last row alone, and nothing on it says where the steps went. Inside this
           block rather than before it: a group leaving measures the margin it closes against
           its next sibling, and a notice slipped in between in the same flush left it closing
           against the wrong one, 20px short, given back in the frame it was removed. -->
      {#if prefs.roadmapSets.length === 0 && list.categories.length === 0}
        <div class="roadmap-empty" data-roadmap-empty transition:disclose>
          <Notice
            icon="route"
            key="roadmap-empty"
            text={m.roadmap_empty()}
            action={{ label: m.roadmap_sets_add(), onclick: () => (addSheetOpen = true) }}
          />
        </div>
      {/if}
      <ListCard role={roleAt(activeFlag.roles, 2)}>
        <button
          class="kit-row"
          data-add-category
          onclick={() => {
            addingCategory = true;
            newCategoryName = '';
          }}
        >
          <span class="roadmap-box add-icon"><Icon name="plus" size={20} /></span>
          <span class="kit-row-text"><span class="kit-row-title muted">{m.roadmap_category_new()}</span></span>
        </button>
      </ListCard>
    </div>
  </ReadReserve>
</div>

<Sheet busy={addGoalWrite.busy} open={addingTo !== null} title={m.roadmap_new_goal()} onClose={() => (addingTo = null)}>
  {#if addingTo !== null}
    <h3>{m.roadmap_new_goal()}</h3>
    {#if pickingGroup && stepGroups.length > 1}
      <ChoiceChips name={m.roadmap_step_group_label()} options={stepGroups} value={addingTo} onChange={(group) => (addingTo = group)} key="step-group" />
    {/if}
    <Field label={m.roadmap_new_goal()} id="newgoal-input" hidden>
      {#snippet children(id)}
        <input autocomplete={journalTextAutocomplete()}
          class="input"
          {id}
          name="newgoal-input"
          placeholder={m.roadmap_goal_text_label()}
          bind:value={newGoalText}
        />
      {/snippet}
    </Field>
    <button class="btn btn-primary" disabled={!newGoalText.trim() || addGoalWrite.busy} onclick={addGoal}>
      <span>{m.roadmap_add_goal()}</span>
    </button>
  {/if}
</Sheet>

<Sheet busy={addCategoryWrite.busy} open={addingCategory} title={m.roadmap_category_new()} onClose={() => (addingCategory = false)}>
  {#if addingCategory}
    <h3>{m.roadmap_category_new()}</h3>
    <Field label={m.roadmap_category_name_label()} id="newcategory-input" hidden>
      {#snippet children(id)}
        <input autocomplete={journalTextAutocomplete()}
          class="input"
          {id}
          name="newcategory-input"
          placeholder={m.roadmap_category_placeholder()}
          bind:value={newCategoryName}
        />
      {/snippet}
    </Field>
    <button class="btn btn-primary" data-save-new-category disabled={!newCategoryName.trim() || addCategoryWrite.busy} onclick={addCategory}>
      <span>{m.roadmap_category_add()}</span>
    </button>
  {/if}
</Sheet>

<!-- A category's own sheet: its name, and removing it. Removing takes its
     goals with it, so the confirmation counts them. -->
<Sheet busy={categoryWrite.busy} open={selectedCategory !== null} title={selectedCategoryName} onClose={() => (selectedCategoryId = null)}>
  {#if selectedCategory}
    <h3>{selectedCategoryName}</h3>
    <div class="goal-edit">
      <Field label={m.roadmap_category_name_label()} id="category-name">
        {#snippet children(id)}
          <input autocomplete={journalTextAutocomplete()} class="input" {id} name="category-name" bind:value={categoryDraft} />
        {/snippet}
      </Field>
      <button class="btn btn-primary press" data-save-category disabled={!canSaveCategory || categoryWrite.busy} onclick={saveCategoryName}>
        <span>{m.save_name()}</span>
      </button>
      <button class="btn btn-ghost press" data-delete-category onclick={() => (confirmingCategoryDelete = true)}>
        <Icon name="trash" size={18} />
        <span>{m.roadmap_category_delete()}</span>
      </button>
    </div>
  {/if}
</Sheet>

<ConfirmDeleteSheet
  open={confirmingCategoryDelete}
  title={m.roadmap_category_delete()}
  question={m.roadmap_category_delete_q({ category: selectedCategoryName })}
  hint={goalsInSelectedCategory > 0
    ? m.roadmap_category_delete_goals({ count: goalsInSelectedCategory })
    : m.roadmap_category_delete_hint()}
  confirmLabel={m.roadmap_category_delete()}
  cancelLabel={m.keep_it()}
  confirmAttrs={{ 'data-confirm-delete-category': '', 'data-goals': String(goalsInSelectedCategory) }}
  onConfirm={deleteCategory}
  onCancel={() => { confirmingCategoryDelete = false; removingCategory.dismiss(); }}
  busy={removingCategory.busy}
  failed={removingCategory.failed}
/>

<Sheet open={addSheetOpen} title={m.roadmap_add_aria()} onClose={() => (addSheetOpen = false)} onClosed={addSheetClosed}>
  <h3>{m.add()}</h3>
  <ListCard role={roleAt(activeFlag.roles, 0)}>
    {#if stepGroups.length > 0}
      <ListRow key="add-step" data-add-step icon="plus" title={m.roadmap_new_goal()} onclick={() => chooseFromAddSheet(() => startAddingGoal(stepGroups[0].value, true))} />
    {/if}
    <ListRow
      key="add-category-sheet"
      data-add-category-sheet
      icon="plus"
      title={m.roadmap_category_new()}
      onclick={() => chooseFromAddSheet(() => { addingCategory = true; newCategoryName = ''; })}
    />
  </ListCard>
  {#if setsNotAdded.length > 0}
    <div class="roadmap-sets-heading"><FieldGroupHeading legend={m.roadmap_sets_add()} /></div>
    <ListCard role={roleAt(activeFlag.roles, 0)}>
      {#each setsNotAdded as key (key)}
        <ListRow
          key={`add-set-${key}`}
          data-add-set={key}
          icon={SET_FACES[key].icon}
          title={SET_FACES[key].name()}
          subtitle={SET_FACES[key].about()}
          onclick={() => chooseFromAddSheet(() => { pendingSet = { key, on: true }; applyPendingSet(); })}
        />
      {/each}
    </ListCard>
  {/if}
</Sheet>

<Sheet open={setSheetOpen} title={setName(setSheetKey)} onClose={() => (setSheetOpen = false)} onClosed={applyPendingSet}>
  <h3>{setName(setSheetKey)}</h3>
  <p class="small">{m.roadmap_set_remove_hint()}</p>
  <div class="goal-edit">
    <button class="btn btn-soft press" data-remove-set={setSheetKey} onclick={() => { pendingSet = { key: setSheetKey, on: false }; setSheetOpen = false; }}>
      <span>{m.roadmap_set_remove()}</span>
    </button>
  </div>
</Sheet>

<!-- The institution's sheet, outside the
     switch's block so a document's link opens it whatever the switch says. -->
<Institutions
  part="sheet"
  bind:this={institutionsPanel}
  shown={polishShown}
  own={institutionQuery.rows}
  changes={institutionChangeQuery.rows}
  {hiddenGoals}
  packKey={pack.key}
/>

<!-- The goal sheet holds the tick, documents and the step's milestone, or the button that
     makes one (ADR-0068). -->
<Sheet busy={goalWrite.busy || visibilityWrite.busy} open={selectedGoal !== null} title={selectedTitle} onClose={closeGoalSheet}>
  {#if selectedGoal}
    <!-- The sheet stays open over a rewording, so its heading crossfades to
         the new words and travels any change of height. -->
    <h3 class="roadmap-fade" use:resize>
      {#key selectedTitle}
        <span transition:fadeCount>{selectedTitle}</span>
      {/key}
    </h3>
    <div class="kit-row is-static" data-goal-sheet-status={selectedGoal.key}>
      <span
        class="roadmap-box"
        class:roadmap-ticked={selectedStatus === 'checked'}
        class:roadmap-skip={selectedStatus === 'not-my-path'}
      >
        <span class="roadmap-tick" class:roadmap-tick-shown={selectedStatus === 'checked'} aria-hidden="true"><Icon name="check" size={20} /></span>
        <span class="roadmap-tick" class:roadmap-tick-shown={selectedStatus === 'not-my-path'} aria-hidden="true"><Icon name="x" size={16} /></span>
      </span>
      <span class="kit-row-text"><span class="kit-row-title">{stateLabel(selectedStatus)}</span></span>
    </div>

    <!-- Made by hand only: the button opens the milestone form with the step's name and
         today, and saving there stores the link. -->
    <div class="goal-milestone" use:resize>
      {#if selectedMilestone}
        <div data-goal-milestone in:fadeArrival out:crossfade>
          <ListCard role={roleAt(activeFlag.roles, 0)}>
            <ListRow
              key="goal-milestone"
              icon="summit"
              title={selectedMilestone.name}
              subtitle={m.roadmap_goal_milestone_sub()}
              href={returningToGoal(`/transition/milestones?edit=${encodeURIComponent(selectedMilestone.id)}`, selectedGoal.key)}
            />
          </ListCard>
        </div>
      {:else}
        <!-- The same row in the same place as the milestone it makes, so the slot reads as
             "this step's milestone" before there is one and after. -->
        <div in:fadeArrival out:crossfade>
          <ListCard role={roleAt(activeFlag.roles, 0)}>
            <ListRow
              key="add-step-milestone"
              data-add-step-milestone={selectedGoal.key}
              icon="summit"
              title={m.roadmap_add_as_milestone()}
              href={returningToGoal('/transition/milestones?step=' + encodeURIComponent(selectedGoal.key), selectedGoal.key)}
            />
          </ListCard>
        </div>
      {/if}
    </div>

    <LinkedDocuments kind="goal" id={selectedGoal.key} role={roleAt(activeFlag.roles, 0)} />

    <!-- A custom goal is the person's own words, so it can be reworded and
         it can be removed (ADR-0068). Both sit under the documents rather
         than above them: what somebody opens this sheet for is the step and
         the paper filed against it, and a delete button at the top of a
         sheet is a delete button somebody meets before what it would
         delete. -->
    {#if selectedGoal.builtin}
      <div class="goal-edit">
        <p class="small">{selectedHidden ? m.roadmap_goal_hidden_hint() : m.roadmap_goal_hide_hint()}</p>
        <button class="btn btn-ghost press" data-goal-visibility={selectedGoal.key} data-hidden={selectedHidden} disabled={visibilityWrite.busy} onclick={toggleGoalVisibility}>
          <span>{selectedHidden ? m.roadmap_goal_restore() : m.roadmap_goal_hide()}</span>
        </button>
      </div>
    {:else}
      <div class="goal-edit">
        <Field label={m.roadmap_goal_text_label()} id="goal-text">
          {#snippet children(id)}
            <!-- No placeholder: this field opens holding the goal's own
                 text, so one would only ever restate the label above it. -->
            <input autocomplete={journalTextAutocomplete()} class="input" {id} name="goal-text" bind:value={goalDraft} />
          {/snippet}
        </Field>
        <button class="btn btn-primary press" data-save-goal disabled={!canSaveGoal || goalWrite.busy} onclick={saveGoalText}>
          <span>{m.roadmap_goal_save()}</span>
        </button>
        <!-- Disabled until the documents read lands: a confirmation that
             cannot yet count what it is about to unfile would understate the
             delete, and `rows` is empty while a read is still in flight. -->
        <button
          class="btn btn-ghost press"
          data-delete-goal
          disabled={goalDocuments.loading}
          onclick={() => (confirmingDelete = true)}
        >
          <Icon name="trash" size={18} />
          <span>{m.roadmap_goal_delete()}</span>
        </button>
      </div>
    {/if}
  {/if}
</Sheet>

<Sheet open={hiddenGoalsOpen} title={m.roadmap_hidden_goals()} onClose={() => (hiddenGoalsOpen = false)}>
  <h3>{m.roadmap_hidden_goals()}</h3>
  <p class="small">{m.roadmap_hidden_goals_hint()}</p>
  <ListCard role={roleAt(activeFlag.roles, 0)}>
    {#each hiddenBuiltIns as goal (goal.key)}
      <ListRow
        key={goal.key}
        data-hidden-goal={goal.key}
        title={roadmapGoalTitle(goal.key)}
        subtitle={stateLabel(statuses[goal.key] ?? 'unchecked')}
        onclick={() => { hiddenGoalsOpen = false; openBuiltInGoal(goal.key); }}
      />
    {/each}
    {#each hiddenInstitutions as one (one.key)}
      <ListRow
        key={one.key}
        data-hidden-goal={one.key}
        title={roadmapInstitutionName(one.key)}
        onclick={() => { hiddenGoalsOpen = false; institutionsPanel?.open(one.key); }}
      />
    {/each}
  </ListCard>
</Sheet>

<!-- Outside the goal sheet rather than inside it: two sheets nested in the
     markup would draw the confirmation inside the sheet it is confirming
     about, and this one is the same component every other delete on the app
     confirms through. -->
<ConfirmDeleteSheet
  open={confirmingDelete}
  title={m.roadmap_goal_delete_sheet()}
  question={m.roadmap_goal_delete_q({ goal: selectedTitle })}
  hint={unfiledByDelete > 0
    ? m.roadmap_goal_delete_documents({ count: unfiledByDelete })
    : m.delete_undo_hint()}
  confirmLabel={m.roadmap_goal_delete()}
  cancelLabel={m.keep_it()}
  confirmAttrs={{ 'data-confirm-delete-goal': '', 'data-unfiles': String(unfiledByDelete) }}
  onConfirm={deleteGoal}
  onCancel={() => { confirmingDelete = false; removing.dismiss(); }}
  busy={removing.busy}
  failed={removing.failed}
/>

<style>
  /* The sheet's own controls, set apart from the documents above them by
     the same rhythm the rest of the sheet uses rather than by a rule. */
  .goal-edit {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin-top: var(--space-5);
  }

  .roadmap-provenance {
    margin: var(--space-3) 0 var(--space-5);
  }

  .roadmap-provenance p {
    margin: 0 0 var(--space-2);
  }

  .roadmap-untranslated {
    margin: 0 0 var(--space-3);
  }

  /* The heading's first-child 16px would collapse through this wrapper and
     then through the section, two boxes deep, which `disclose` cannot see:
     the heading dropped 16px in the first frame of a removal and rose 16px
     in the last frame of an arrival. The block above already owns the 20
     the collapse would have come to, so the heading takes none of its own
     here and nothing is left to collapse. */
  .roadmap-heading > :global(.kit-heading) {
    margin: 0;
  }

  /* The 12 under the heading, as this box's own padding rather than the
     heading's margin: `resize` holds the box at a set height while it
     travels, and a set height stops a last child's bottom margin
     collapsing through it, so the card under a renamed heading stepped
     12px down in the frame the travel let go. */
  .roadmap-heading {
    padding-bottom: var(--space-3);
  }

  /* The pencil's 48px target, pulled up so its glyph centres on the
     heading's first line rather than below it: the heading row is
     top-aligned (SectionHeading's `crossfade`). */
  .roadmap-edit-category {
    margin-block: -8px;
  }

  .roadmap-sets-heading {
    margin: var(--space-5) 0 var(--space-3);
  }

  .roadmap-empty {
    padding-bottom: var(--space-4);
  }

  .roadmap-new-category {
    margin-top: var(--space-6);
  }

  /* An empty square until it is ticked, so a row reads as a checkbox rather than as a link
     into somewhere. The border and the colour cross on --dur-fast: the square is not the
     control - the row is - so what answers the tap is the tick landing rather than a press
     depth, and a colour change is the feedback reduced motion keeps. */
  .roadmap-box {
    position: relative;
    border: var(--edge-control);
    border-radius: var(--r-block);
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    transition:
      border-color var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .roadmap-ticked {
    border-color: var(--role-mark);
    color: var(--role-mark);
  }

  /* A third, visually distinct fill from both the empty square (untaken)
     and the accent-filled one (checked): a not-my-path goal must not read
     as either. */
  .roadmap-skip {
    border-color: var(--text-2);
    color: var(--text-2);
  }

  /* Both glyphs sit stacked on the box's centre (position: absolute, the
     box itself is the positioning parent) and cross on opacity and a
     scale from that centre - transform and opacity, the two properties
     the performance contract admits without a named material. Which one
     is shown is `.roadmap-tick-shown`, not mounting/unmounting the icon:
     see the markup comment above. */
  .roadmap-tick {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transform: scale(0.4);
    transition:
      opacity var(--dur-fast) var(--ease-out),
      transform var(--dur-fast) var(--ease-out);
  }

  .roadmap-tick-shown {
    opacity: 1;
    transform: scale(1);
  }

  .add-icon {
    border-style: dashed;
    color: var(--text-2);
  }

  /* Keep completed steps in place. Overlay a transparent text copy
     whose inline background uses box-decoration-break: clone so
     every wrapped line gets its own strike. Reveal it via clip-path
     over --dur-fast, in sync with checkbox fill. Use --text-2
     because currentColor on the copy is transparent. */
  .roadmap-done {
    color: var(--text-2);
  }

  .roadmap-strike-text {
    position: relative;
    display: block;
  }

  .roadmap-strike-lines {
    position: absolute;
    inset: 0;
    color: transparent;
    pointer-events: none;
    clip-path: inset(0 100% 0 0);
    transition: clip-path var(--dur-fast) var(--ease-out);
  }

  .roadmap-strike-lines > span {
    background-image: linear-gradient(var(--text-2), var(--text-2));
    background-repeat: no-repeat;
    background-position: 0 55%;
    background-size: 100% 2px;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }

  .roadmap-done .roadmap-strike-lines {
    clip-path: inset(0 0% 0 0);
  }

  /* Muted, not struck through: unlike a done step, a not-my-path one was
     never worked toward, so it should not read as finished. */
  .roadmap-skip-text {
    color: var(--text-2);
    font-style: italic;
  }

  .roadmap-fade > span {
    grid-area: 1 / 1;
  }

  /* A goal's words and the sheet's heading, old and new in one cell while
     a rewording crossfades. */
  .roadmap-fade {
    display: grid;
  }
</style>
