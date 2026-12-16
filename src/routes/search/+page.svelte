<script lang="ts">
  import { withEntryListReturn } from '#lib/navigation/sourceRecord.ts';
  /* Search runs two bounded reads (ADR-0004). Entry results use the FTS index
     and render as day cards without counts. A filtered count could be mistaken
     for the day's total. Other results use textSearch.ts's area registry and
     share one newest-first list with area labels. The requested limit grows
     by 30 so results already on screen keep their positions.

     A text query is required for other areas. The date range narrows records
     that carry a day. All other filters apply to entries. The filter sheet
     keeps the results in place and the chips show active filters. Turning on
     Starred also shows the starred photo grid.

     Before typing, the most-used tag chips come from journal.stats.tagShare.
     Recent searches come from recentSearches.ts and stay on this device. */
  import { m } from '#lib/paraglide/messages.js';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { EMPTY_SEARCH, holdSearch, takeHandedFilters, takeHandedQuery, takeHeldSearch, type SearchSnapshot } from '#lib/navigation/searchReturn.ts';
  import { takeLegacyQuery } from '#lib/navigation/journalTextParams.ts';
  import { page } from '$app/state';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import { dateInputValueFromEpochDay, dayRangeEndMin, dayRangeStartMax, epochDayFromDateInputValue, FIRST_EPOCH_DAY } from '#lib/data/epochDay.ts';
  import { fmtDateValue } from '#lib/data/dates.ts';
  import { currentDay } from '#lib/stores/today.svelte.ts';
  import { liveList, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import type { EntrySearchFilters } from '#lib/data/journal/entries.ts';
  import { entryDayGroups } from '#lib/data/recentEntries.ts';
  import { listRecentSearches, recordRecentSearch } from '#lib/data/recentSearches.ts';
  import { answerTotal, starredPhotosAsked } from '#lib/data/searchAnswer.ts';
  import { tagIdsMatching } from '#lib/data/searchQuery.ts';
  import { moodName } from '#lib/data/vocabulary/labels.ts';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import TagPicker from '#lib/components/TagPicker.svelte';
  import DimensionSlider from '#lib/components/DimensionSlider.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import StarredPhotoGrid from '#lib/components/StarredPhotoGrid.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import Skeleton from '#lib/components/Skeleton.svelte';
  import EntryDays from '#lib/components/EntryDays.svelte';
  import EntrySelectBar from '#lib/components/EntrySelectBar.svelte';
  import { holdSelection } from '#lib/components/kit/holdSelect.svelte.ts';
  import { untrack } from 'svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { searchHitRows } from '#lib/components/searchHitRows.ts';
  import { flip } from 'svelte/animate';
  import { collapse, crossfade, disclose, resize } from '#lib/motion/reveal.ts';
  import { whileStaying } from '#lib/motion/whileStaying.ts';
  import { fadeOnly, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';

  /** One page of hits, and what the "show more" control asks for again. */
  const PAGE = 30;
  const MOOD_VALUES = [1, 2, 3, 4, 5] as const;

  let query = $state('');
  let box = $state<HTMLInputElement | undefined>(undefined);
  /** How long the search waits after the last keystroke before it asks
       - long enough that typing at speed never
      fires a run per key, short enough that a pause reads as instant. */
  const SEARCH_DEBOUNCE_MS = 250;
  let filtersOpen = $state(false);
  let selectedTagIds = $state<string[]>([]);
  let selectedMoods = $state<number[]>([]);
  let startDate = $state('');
  let endDate = $state('');
  let hasNote = $state(false);
  let hasPhoto = $state(false);
  let hasRecording = $state(false);
  let hasVideo = $state(false);
  /* An order, not a filter: it narrows nothing and is not a criterion on its own. */
  let oldestFirst = $state(false);
  /* On when the current address asks for the starred filter. */
  let starredOnly = $state(page.url.searchParams.has('starred'));
  /* The transition fields: mode, body region
     and one scale's range, entry-only like the filters above them. */
  let selectedPresentationIds = $state<string[]>([]);
  let selectedRegions = $state<string[]>([]);
  let scale = $state<{ key: string; min: number; max: number } | null>(null);
  /* What the address asks for, which is also what a stale held search
     falls back to: `?starred=1` above, and `?q=` from the Transition door's
     "finish this search" row, which linked here with the query and landed
     on an empty box. */
  /* More's search hands its query over in memory rather than in the
     address, so what was typed stays out of the browser's history.
     `?q=` still works for an address typed or
     bookmarked by hand: it is taken out of the address as it arrives and
     handed over the same way (journalTextParams.ts). */
  const handedQuery = takeHandedQuery() ?? takeLegacyQuery();
  /* A reading that holds more entries than it shows hands over a tag and
     the stretch it was read for, the same way (searchReturn.ts). */
  const handedFilters = takeHandedFilters();
  const asked = (): SearchSnapshot => ({
    ...EMPTY_SEARCH,
    ...handedFilters,
    query: handedQuery ?? page.url.searchParams.get('q') ?? '',
    starredOnly: page.url.searchParams.has('starred')
  });
  /* How many pages have been asked for, one counter per read. Reset by
     anything that changes what is being searched for, because page four of
     one query is not page four of the next one and leaving it where it was
     would silently read 120 rows to draw the first screen of a fresh search.

     Two counters rather than one shared: the two reads are paged by their
     own controls, each under the results it grows, so a person asking for
     more letters does not also pay for another thirty entries. */
  let pages = $state(1);
  let hitPages = $state(1);

  const toggleTag = (id: string) => {
    selectedTagIds = selectedTagIds.includes(id)
      ? selectedTagIds.filter((t) => t !== id)
      : [...selectedTagIds, id];
  };
  const toggleMood = (value: number) => {
    selectedMoods = selectedMoods.includes(value)
      ? selectedMoods.filter((m) => m !== value)
      : [...selectedMoods, value];
  };
  const togglePresentation = (id: string) => {
    selectedPresentationIds = selectedPresentationIds.includes(id)
      ? selectedPresentationIds.filter((p) => p !== id)
      : [...selectedPresentationIds, id];
  };
  const toggleRegion = (id: string) => {
    selectedRegions = selectedRegions.includes(id)
      ? selectedRegions.filter((r) => r !== id)
      : [...selectedRegions, id];
  };
  /* One scale at a time. Choosing one starts at its whole range, which
     already narrows to the entries that logged it; the two sliders then
     close the range in from either end. */
  const chooseScale = (key: string) => {
    const dim = vocabulary.metricDimension(key);
    scale = scale?.key === key || !dim ? null : { key, min: dim.min, max: dim.max };
  };
  const setScaleMin = (value: number) => {
    if (scale) scale = { ...scale, min: Math.min(value, scale.max) };
  };
  const setScaleMax = (value: number) => {
    if (scale) scale = { ...scale, max: Math.max(value, scale.min) };
  };
  let scaleDim = $derived(scale ? vocabulary.metricDimension(scale.key) : null);
  const clearAllFilters = () => {
    selectedTagIds = [];
    selectedMoods = [];
    selectedPresentationIds = [];
    selectedRegions = [];
    scale = null;
    startDate = '';
    endDate = '';
    hasNote = false;
    hasPhoto = false;
    hasRecording = false;
    hasVideo = false;
    oldestFirst = false;
    starredOnly = false;
  };

  let filters = $derived.by<EntrySearchFilters>(() => {
    const out: EntrySearchFilters = {};
    if (selectedTagIds.length) out.tagIds = selectedTagIds;
    if (selectedMoods.length) out.moods = selectedMoods;
    const startEpochDay = epochDayFromDateInputValue(startDate);
    const endEpochDay = epochDayFromDateInputValue(endDate);
    if (startEpochDay != null) out.startEpochDay = startEpochDay;
    if (endEpochDay != null) out.endEpochDay = endEpochDay;
    if (hasNote) out.hasNote = true;
    if (hasPhoto) out.hasPhoto = true;
    if (hasRecording) out.hasRecording = true;
    if (hasVideo) out.hasVideo = true;
    if (oldestFirst) out.oldestFirst = true;
    if (starredOnly) out.starred = true;
    if (selectedPresentationIds.length) out.presentationIds = selectedPresentationIds;
    if (selectedRegions.length) out.bodyRegions = selectedRegions;
    if (scale) out.scale = scale;
    return out;
  });
  let hasStructuredCriteria = $derived(
    selectedTagIds.length > 0 ||
      selectedMoods.length > 0 ||
      !!startDate ||
      !!endDate ||
      hasNote ||
      hasPhoto ||
      hasRecording ||
      hasVideo ||
      starredOnly ||
      selectedPresentationIds.length > 0 ||
      selectedRegions.length > 0 ||
      scale !== null
  );
  /* The typed query, waited out. The two liveQuery closures below read `debouncedQuery`,
     never `query` itself: `query` changes once a keystroke, and the reactivity contract
     (journal.svelte.ts: a closure's dependency is whatever it reads before its first await)
     means a closure reading it re-runs once a keystroke too - every one of the entry half's
     seven statements and the elsewhere union's two, per character typed. Clearing the field
     is the one case that is not waited out: an empty query drops the pending timer and
     lands on `debouncedQuery` at once, so clearing clears the results without the wait. */
  let debouncedQuery = $state('');
  $effect(() => {
    const typed = query.trim();
    if (!typed) {
      debouncedQuery = '';
      return;
    }
    const timer = setTimeout(() => {
      debouncedQuery = typed;
      recordRecentSearch(typed);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  /* Back from an entry opened out of these results: the same search, with
     the same filters (searchReturn.ts). Arriving any other way, the held
     snapshot was stale and the search starts empty. */
  const current = (): SearchSnapshot => ({
    query, selectedTagIds, selectedMoods, startDate, endDate, hasNote, hasPhoto, hasRecording, hasVideo, oldestFirst,
    starredOnly, selectedPresentationIds, selectedRegions, scale
  });
  const restore = (s: SearchSnapshot) => {
    ({
      query, selectedTagIds, selectedMoods, startDate, endDate, hasNote, hasPhoto, hasRecording, hasVideo, oldestFirst,
      starredOnly, selectedPresentationIds, selectedRegions, scale
    } = s);
    debouncedQuery = s.query.trim();
  };
  const held = takeHeldSearch();
  restore(held ?? asked());
  beforeNavigate(({ to }) => {
    if (to?.url.pathname.startsWith('/entry/')) holdSearch(current());
  });
  afterNavigate(({ from }) => {
    if (held && !from?.url.pathname.startsWith('/entry/')) restore(asked());
  });

  /* Off the debounced query, not the box: the idle/results switch below
     describes an answer, and the box can hold a character or two nothing
     has answered for yet. */
  let hasCriteria = $derived(!!debouncedQuery || hasStructuredCriteria);

  /* Back to the first page whenever the question changes. An effect rather
     than a line in each of the eight setters: every one of them would owe
     the same reset, and the one that forgot would read a hundred rows for a
     one-word query. Depending on the serialized criteria rather than on the
     objects, so re-deriving `filters` into an equal object is not a change. */
  let criteria = $derived(JSON.stringify([query.trim(), filters]));
  $effect(() => {
    criteria;
    pages = 1;
    hitPages = 1;
  });

  /* Tag labels are matched here and note text in FTS5, which is ADR-0005's
     split: a built-in tag stores a key, so the words it was shown under only
     exist above the journal, over the mirrored vocabulary. Both halves and
     the debounced query itself are read before the first await, so a run
     lands once the typist pauses rather than once a key.

     The count comes back separately from the page, because the screen states
     how many entries matched and shows a page of them: taking the count from
     the page would have it report thirty for a query with fifty. */
  /* One default for the whole answer rather than one per field. The page and
     its count come back together or not at all, and defaulting them
     separately was two chances for a screen to report a total over hits that
     were not from the same read. */
  const NOTHING_ASKED = { key: '', typed: '', oldest: false, hits: [], total: 0 };

  /* Each answer carries the question it answers. A read keeps
     its last value while the next run is out, so between a pause in the
     typing and the answer the screen still holds the previous answer - or,
     for the first question after an empty box, nothing at all - and drawing
     "nothing found" off that painted a notice for one or two frames on
     every first search, then cut it for the rows. `settled` below is the
     two keys agreeing with what is being asked. */
  const entriesKeyOf = (typed: string, f: EntrySearchFilters) => JSON.stringify([typed, f]);
  const elsewhereKeyOf = (typed: string, start: number | null, end: number | null, oldest: boolean) =>
    JSON.stringify([typed, start, end, oldest]);

  let search = liveQuery((j) => {
    const typed = debouncedQuery;
    const limit = PAGE * pages;
    const key = entriesKeyOf(typed, filters);
    if (!typed && !hasStructuredCriteria) return Promise.resolve({ ...NOTHING_ASKED, key });
    const tagIds = tagIdsMatching(typed, vocabulary.tags);
    return Promise.all([
      j.entries.searchEntries(typed, tagIds, filters, limit),
      j.entries.countSearchMatches(typed, tagIds, filters)
    ]).then(([hits, total]) => ({ key, typed, oldest: !!filters.oldestFirst, hits, total }));
  });
  /* Everything the journal holds that is not an entry, in one scan across
     the registry (textSearch.ts). Reads the debounced query, the range and
     the page count before its first await, the same as the entry read
     above, so a run lands once per pause rather than once a key.

     `today` because a sealed letter is not searchable and the seal is a
     comparison against today, which no read below the journal seam makes
     for itself (ADR-0001). */
  const NOTHING_ELSEWHERE = { key: '', hits: [], total: 0 };
  let elsewhere = liveQuery((j) => {
    const typed = debouncedQuery;
    const limit = PAGE * hitPages;
    const startEpochDay = filters.startEpochDay ?? null;
    const endEpochDay = filters.endEpochDay ?? null;
    const oldest = !!filters.oldestFirst;
    const key = elsewhereKeyOf(typed, startEpochDay, endEpochDay, oldest);
    if (!typed) return Promise.resolve({ ...NOTHING_ELSEWHERE, key });
    return j.textSearch
      .search({ query: typed, today: currentDay(), startEpochDay, endEpochDay, limit, oldestFirst: oldest })
      .then((answer) => ({ ...answer, key }));
  });

  /* The answer on screen: both reads' values, taken together once they
     agree on the question (`settled`, below). The two reads land a frame or
     more apart, and drawing each as it landed showed a records-only answer
     for a frame, then opened the entries above it - half an answer moving
     under the other half. A later page of the same question
     keeps the keys, so "show more" still lands at once. */
  let shown = $state<{ entries: NonNullable<typeof search.value>; elsewhere: NonNullable<typeof elsewhere.value> }>({
    entries: NOTHING_ASKED,
    elsewhere: NOTHING_ELSEWHERE
  });
  let results = $derived(shown.entries);
  let hits = $derived(results.hits);
  let total = $derived(results.total);
  let groups = $derived(entryDayGroups(hits));

  /* Results picked for the bar over the list (EntrySelectBar). A result that leaves the answer
     as the question changes leaves the picks too, so nothing is acted on unseen. */
  const picked = holdSelection();
  let screenEl = $state<HTMLElement>();
  let resultsEl = $state<HTMLElement>();
  $effect(() => {
    if (loading) return;
    const shown = new Set(hits.map((entry) => String(entry.id)));
    untrack(() => picked.retain((id) => shown.has(id)));
  });

  /* Batched over every entry the page currently shows, the one read
     marginNotes.ts's own reasoning asks for rather than one per row. Reads `hits` before its first await, the same
     reactivity contract every liveQuery here follows, so paging in more
     results re-runs it. */
  let entryIds = $derived(hits.map((entry) => entry.id));
  let marginNotesRead = liveQuery((j) => j.marginNotes.forEntries(entryIds));
  let marginNotesByEntry = $derived(marginNotesRead.value ?? new Map());

  /* What is left, and therefore whether there is anything to ask for. Read
     off the count rather than off "the page came back full", which cannot
     tell a last page that happens to be exactly thirty from a full one. */
  let remaining = $derived(Math.max(0, total - hits.length));

  let elsewhereResults = $derived(shown.elsewhere);
  /* One list, newest first across every area, each row saying what kind of
     thing it is. Not a section per area: eighteen areas can answer a query
     and a heading over a card of one row is framework rather than structure
     (searchHitRows.ts carries the reasoning, and DayRecords.svelte made the
     same call about a day's sixteen). */
  let hitRows = $derived(searchHitRows(elsewhereResults.hits, debouncedQuery));
  let hitsRemaining = $derived(Math.max(0, elsewhereResults.total - elsewhereResults.hits.length));

  /* The starred shelf's photo half. Gated on the toggle rather than always read - a search
     screen nobody asked the starred question of has no business paying for this query every
     render. Unbounded, the same as the old shelf's own read: self-limiting by how much a
     person actually stars, not by how large the journal is (ADR-0004's concern is a
     per-render bound, not a floor under every read). */
  let starredPhotosQuery = liveList((j) => starredPhotosAsked(j.photoLibrary, { starred: starredOnly }));
  let starredPhotos = $derived(starredPhotosQuery.rows);

  /* One count over both reads, and the starred photo grid when that filter
     is on - stating the entries' total alone while five letters or a row of
     photos sat underneath it would be the screen describing part of what it
     found. */
  let foundTotal = $derived(answerTotal(total, elsewhereResults.total, starredOnly ? starredPhotos.length : 0));
  let loading = $derived(search.loading || elsewhere.loading);
  let foundNothing = $derived(
    hits.length === 0 && hitRows.length === 0 && (!starredOnly || starredPhotos.length === 0)
  );
  let settled = $derived(
    search.value?.key === entriesKeyOf(debouncedQuery, filters) &&
      elsewhere.value?.key === elsewhereKeyOf(debouncedQuery, filters.startEpochDay ?? null, filters.endEpochDay ?? null, !!filters.oldestFirst) &&
      (!starredOnly || !starredPhotosQuery.loading)
  );
  /* Whether this question has had an answer drawn yet. The opening state
     stays up until it has, so the box empties into results rather than into
     a gap or a notice; after that, a refined question keeps the rows it has
     until the next answer replaces them row by row. */
  let answered = $state(false);
  $effect.pre(() => {
    if (settled && search.value && elsewhere.value) shown = { entries: search.value, elsewhere: elsewhere.value };
    if (!hasCriteria) answered = false;
    else if (settled) answered = true;
  });
  /* Headings name a list only where there is one above it to tell it
     apart from, the Transition door's call for the same two lists: the
     entries lead, so they are named only under starred photos, and the
     records from elsewhere only under entries or photos. A heading over the
     first list pushed the first result below the first third of a phone. */
  let photosShown = $derived(starredOnly && starredPhotos.length > 0);
  /* What arrives where something else is leaving by `crossfade`: it fades
     up in flow while the leaver fades off out of flow. And what comes back
     before its own leave finished - typing then clearing inside one fade -
     is the same node resumed, still wearing the positioning crossfade wrote
     on it (absolute, behind the screen, no pointer events), which left the
     opening state's rows untappable under the screen. So the arrival takes
     those writes off first. */
  const fadeUp = (node: Element) => {
    const el = node as HTMLElement;
    for (const property of ['position', 'width', 'z-index', 'pointer-events']) el.style.removeProperty(property);
    delete el.dataset.leaving;
    return isReducedMotion() ? { duration: 0 } : fadeOnly(motionDuration('--dur-fast'));
  };

  /* The chip row's own box opens and closes with the reduced-motion substitute: the room
     still opens over --dur-crossfade with the box fading, so the list under it does not jump
     by the row's whole height in one frame. */
  const chipsMotion = {
    get skip() {
      return whileStaying.skip;
    },
    crossfade: true
  };
  const chipTravel = () => (isReducedMotion() ? 0 : motionDuration('--dur-fast'));

  /* One area of colour on this screen, and it is the days. Role 0, the only
     index guaranteed to be a colour on every palette, since a screen with a
     single coloured area has no reading order to follow. */
  let role = $derived(roleAt(activeFlag.roles, 0));
  /* Two areas now, so two roles in reading order (the day screen's rule):
     role 0 stays with the entries, role 1 takes everything else that was
     found. */
  let hitsRole = $derived(roleAt(activeFlag.roles, 1));

  /* The chip says the day the way the field above it does ("From: 2026-09-18"). */
  const chipDate = (iso: string) => {
    const day = epochDayFromDateInputValue(iso);
    return day == null ? iso : fmtDateValue(day);
  };

  let activeFilterChips = $derived.by(() => {
    const chips: { key: string; label: string; remove: () => void }[] = [];
    for (const id of selectedTagIds) {
      const label = vocabulary.tags.find((t) => t.id === id)?.label;
      if (label) chips.push({ key: `tag-${id}`, label, remove: () => toggleTag(id) });
    }
    for (const value of selectedMoods) {
      chips.push({
        key: `mood-${value}`,
        label: m.search_filter_mood_chip({ mood: moodName(value) }),
        remove: () => toggleMood(value)
      });
    }
    if (startDate) {
      chips.push({
        key: 'start',
        label: m.search_filter_start_chip({ date: chipDate(startDate) }),
        remove: () => (startDate = '')
      });
    }
    if (endDate) {
      chips.push({
        key: 'end',
        label: m.search_filter_end_chip({ date: chipDate(endDate) }),
        remove: () => (endDate = '')
      });
    }
    if (hasNote) chips.push({ key: 'has-note', label: m.search_filter_has_note(), remove: () => (hasNote = false) });
    if (hasPhoto) chips.push({ key: 'has-photo', label: m.search_filter_has_photo(), remove: () => (hasPhoto = false) });
    if (hasRecording) chips.push({ key: 'has-recording', label: m.search_filter_has_recording(), remove: () => (hasRecording = false) });
    if (hasVideo) chips.push({ key: 'has-video', label: m.search_filter_has_video(), remove: () => (hasVideo = false) });
    if (starredOnly) chips.push({ key: 'starred', label: m.search_filter_starred(), remove: () => (starredOnly = false) });
    for (const id of selectedPresentationIds) {
      const name = vocabulary.presentation(id)?.name;
      if (name) chips.push({ key: `mode-${id}`, label: m.search_filter_mode_chip({ mode: name }), remove: () => togglePresentation(id) });
    }
    for (const id of selectedRegions) {
      const name = vocabulary.bodyRegions.find((r) => r.id === id)?.name;
      if (name) chips.push({ key: `region-${id}`, label: m.search_filter_region_chip({ region: name }), remove: () => toggleRegion(id) });
    }
    if (oldestFirst) chips.push({ key: 'oldest-first', label: m.search_sort_oldest_first(), remove: () => (oldestFirst = false) });
    if (scale && scaleDim) {
      chips.push({
        key: 'scale',
        label: m.search_filter_scale_chip({ scale: scaleDim.name, min: scale.min, max: scale.max }),
        remove: () => (scale = null)
      });
    }
    return chips;
  });
  /* Clear all rides in the same keyed run, last, so it slides with the
     chips instead of jumping when one before it goes. */
  let chipRow = $derived([
    ...activeFilterChips.map((chip) => ({ ...chip, clear: false })),
    { key: 'clear', label: m.search_filters_clear_all(), remove: clearAllFilters, clear: true }
  ]);
  let todayInput = $derived(dateInputValueFromEpochDay(currentDay()));

  /* What the opening state offers before a character is typed:
     the eight most-used tags and this device's own last five searches. Both
     are read regardless of
     `hasCriteria` - cheap, bounded reads a person is about to want the
     moment they clear the field again. */
  const POPULAR_TAG_COUNT = 8;
  let tagShareQuery = liveList((j) => j.stats.tagShare(FIRST_EPOCH_DAY, currentDay()));
  let popularTags = $derived(
    tagShareQuery.rows
      .map((t) => vocabulary.tag(t.id))
      .filter((t) => t != null)
      .slice(0, POPULAR_TAG_COUNT)
  );

  let recentSearchList = $state<string[]>(listRecentSearches());
  /* Read again when the opening state comes back rather than the moment a
     search is recorded: the opening state is still up then, waiting on the
     answer, and the new row grew it 96px in one frame. */
  $effect.pre(() => {
    if (!hasCriteria) recentSearchList = listRecentSearches();
  });

  function runRecentSearch(term: string) {
    query = term;
    debouncedQuery = term;
  }
</script>

<div class="screen" data-screen bind:this={screenEl}>
  <ScreenHeader title={m.search()} screen="search" back="/calendar">
    {#snippet actions()}
      <!-- The way in for a keyboard or screen reader; a hold on a result starts the same
           picking. Off while there is nothing to pick. -->
      <button
        class="btn-ghost select-start press"
        data-entry-select-start
        aria-label={m.entries_select_start_aria()}
        inert={picked.active || hits.length === 0}
        onclick={() => picked.start(resultsEl, '[data-entry-card]')}
      >{m.photos_select_start()}</button>
    {/snippet}
  </ScreenHeader>

  <div class="search-controls">
    <div class="search-box">
      <Icon name="search" size={20} />
      <input
        class="search-input"
        bind:this={box}
        id="q"
        name="q"
        type="search"
        placeholder={m.search_placeholder()}
        aria-label={m.search()}
        autocomplete="off"
        bind:value={query}
      />
      <!-- Transition's search box and the effect picker's clear the same
           way: the app's own 48px cross rather than Chromium's 16px one,
           and the cursor stays in the box so a phone keeps its keyboard.
           An empty query skips the debounce, so the results go with it. -->
      {#if query}
        <button
          class="field-search-clear press"
          data-search-clear
          aria-label={m.hub_search_clear()}
          transition:collapse={whileStaying}
          onclick={() => {
            query = '';
            box?.focus();
          }}
        >
          <Icon name="x" size={20} />
        </button>
      {/if}
    </div>

    <button
      class="btn btn-soft"
      data-filter-toggle
      aria-haspopup="dialog"
      aria-expanded={filtersOpen}
      onclick={() => (filtersOpen = true)}
    >
      <!-- A word and, only once there is one, a count. With an icon and "(0)" this button
           was 152px and left the field 118px to type in; the chips under the row already
           show which filters are on. -->
      <span>{activeFilterChips.length ? m.search_filters_count({ count: activeFilterChips.length }) : m.search_filters()}</span>
    </button>
  </div>

  {#if activeFilterChips.length}
    <!-- The one thing that has to stay on the screen once the filters left
         it: with the panel in a sheet, these chips are the only place the
         state of the query is visible. -->
    <!-- A chip taken off fades where it stood while the rest slide into its place, Clear
         all with them, and the row travels to its new height when that takes a line away. -->
    <div class="search-chips" transition:disclose={chipsMotion}>
     <!-- `resize` sits on the run inside the box that discloses, not on the box itself: both
          animated the same height, the row shrank, grew back and was then removed in one frame,
          taking the list under it 44px with it. -->
     <div class="search-chips-run" use:resize>
      {#each chipRow as chip (chip.key)}
        <button
          class="tag-chip press"
          class:is-selected={!chip.clear}
          data-active-filter-chip={chip.clear ? undefined : ''}
          data-filter-clear={chip.clear ? '' : undefined}
          onclick={chip.remove}
          animate:flip={{ duration: chipTravel }}
          in:fadeUp
          out:crossfade
        >
          {#if !chip.clear}<Icon name="x" size={14} />{/if}
          {chip.label}
        </button>
      {/each}
     </div>
    </div>
  {/if}

  <!-- What a screen reader is told when an answer lands: the count, or
       that nothing matched, once per answer. The whole answer area used to
       be the live region, so every keystroke's pause read out the whole
       list of results. In the document while empty, because a live region
       has to exist before its content changes to be announced. -->
  <p class="visually-hidden" role="status" data-search-status>
    {hasCriteria && answered && settled ? (foundNothing ? m.no_results() : m.results_count({ count: foundTotal })) : ''}
  </p>

  <!-- One block at a time, each swapping for the next in place by one
       crossfade: the opening state, the first read's skeleton, nothing
       found, or the results. A crossfade rather than a height travel,
       because the results run past the bottom of the phone and opening
       their height swept the whole visible screen in three frames; nothing
       sits under this area to be pushed. The opening state stays until the
       first answer, so the box empties into results rather than into a gap
       or a notice. `data-search-idle` names the whole opening state - what
       the walkthrough waits to see gone once typing starts, and back once
       the field clears. -->
  <div class="search-answer">
    {#if !hasCriteria || (!answered && !loading)}
      <div data-search-idle in:fadeUp out:crossfade>
        <!-- One plain line about what is searched. What each filter covers
             is said once, in the Filters sheet, where the filters are.
             -->
        <p class="search-hint">{m.search_hint()}</p>

        {#if popularTags.length}
          <p class="search-filter-label">{m.tags_label()}</p>
        {/if}
        <div class="tag-row" role={popularTags.length ? 'group' : undefined} aria-label={popularTags.length ? m.tags_label() : undefined}>
          <button
            class="tag-chip press"
            class:is-selected={starredOnly}
            aria-pressed={starredOnly}
            data-idle-starred-chip
            onclick={() => (starredOnly = !starredOnly)}
          >
            {m.search_filter_starred()}
          </button>
          {#if popularTags.length}
            {#each popularTags as tag (tag.id)}
              <button class="tag-chip press" data-idle-tag-chip={tag.id} onclick={() => toggleTag(tag.id)}>
                {tag.label}
              </button>
            {/each}
          {/if}
        </div>

        {#if recentSearchList.length}
          <p class="search-filter-label">{m.search_recent_label()}</p>
          <ListCard {role}>
            {#each recentSearchList as term (term)}
              <ListRow key={term} icon="search" title={term} data-recent-search-row onclick={() => runRecentSearch(term)} />
            {/each}
          </ListCard>
        {/if}
      </div>
    {:else if !answered}
      <!-- Only on a first read of the journal (a search held over from an
           entry, or an address that asks one): every later question keeps
           the previous answer up until its own lands. -->
      <div out:crossfade><Skeleton variant="card" count={3} /></div>
    {:else if foundNothing}
      <div class="search-nothing" in:fadeUp out:crossfade>
        <Notice
          icon="search"
          key="search-none"
          title={m.no_results()}
          text={debouncedQuery ? m.no_results_body() : m.search_no_results_filtered()}
        />
      </div>
    {:else}
      <!-- Inside the results, each list opens and gives back its own height
           as a refined question adds or drops one. -->
      <div in:fadeUp out:crossfade>
        <!-- A reorder is not a row moving: the answer's own order changed, so the whole
             list crossfades into the other order rather than 30 days travelling past each
             other, and reduced motion keeps the same crossfade. -->
        {#key results.oldest}
          <div in:fadeUp out:crossfade>
          {#if starredOnly && starredPhotos.length}
            <!-- Ported from the old /search/starred: the same grid,
                 the same unstar affordance, shown now under this screen's own
                 Starred toggle instead of behind a second door. -->
            <div transition:disclose={whileStaying}>
              {#if hits.length || hitRows.length}<SectionHeading text={m.photos_label()} />{/if}
              <StarredPhotoGrid photos={starredPhotos} />
            </div>
          {/if}

          {#if hits.length}
            <div transition:disclose={whileStaying}>
              {#if photosShown}
                <div transition:disclose={whileStaying}><SectionHeading text={m.search_entries_heading()} /></div>
              {/if}
              <div bind:this={resultsEl}>
                <EntryDays {groups} {role} {marginNotesByEntry} level={photosShown ? 3 : 2} query={results.typed} selection={picked} />
              </div>
              {#if remaining > 0}
                <button class="btn btn-soft search-more" data-search-more transition:disclose={whileStaying} onclick={() => (pages += 1)}>
                  <span>{m.list_more({ count: Math.min(PAGE, remaining) })}</span>
                </button>
              {/if}
            </div>
          {/if}

          {#if hitRows.length}
            <div transition:disclose={whileStaying}>
              {#if hits.length || photosShown}
                <div transition:disclose={whileStaying}><SectionHeading text={m.search_elsewhere_heading()} /></div>
              {/if}
              <ListCard role={hitsRole}>
                {#each hitRows as row (row.key)}
                  <!-- Each row opens and gives back its own height as the
                       answer changes under the typing (the Transition door's
                       rows, rule 10). -->
                  <div class="rows-divide" transition:disclose={whileStaying}>
                    <ListRow
                      key={row.key}
                      icon={row.icon}
                      title={row.excerpt}
                      subtitle={row.label}
                      href={withEntryListReturn(row.href, page.url)}
                      data-search-hit={row.area}
                    >
                      {#snippet trailing()}
                        {#if row.date}<span class="search-hit-date">{row.date}</span>{/if}
                      {/snippet}
                    </ListRow>
                  </div>
                {/each}
              </ListCard>
              {#if hitsRemaining > 0}
                <button class="btn btn-soft search-more" data-search-hits-more transition:disclose={whileStaying} onclick={() => (hitPages += 1)}>
                  <span>{m.list_more({ count: Math.min(PAGE, hitsRemaining) })}</span>
                </button>
              {/if}
            </div>
          {/if}

          <!-- One count, the total. Under the results rather than over them: a
               line of its own above the first day put the first entry at
               y 316 of 844, past the first third, where the results are
               meant to start. The screen reader hears it first anyway, from
               the status line above. -->
          <p class="search-count" data-search-count>
            {#key foundTotal}<span in:fadeUp out:crossfade>{m.results_count({ count: foundTotal })}</span>{/key}
          </p>
          </div>
        {/key}
      </div>
    {/if}
  </div>

  <EntrySelectBar selection={picked} scope={screenEl} />

  <Sheet bind:open={filtersOpen} title={m.search_filters()}>
    <SectionHeading text={m.search_filters()} />

    <!-- The count the screen behind the sheet is showing, repeated here
         because the sheet covers it. Filtering against a number you cannot
         see is guessing, and this is the screen's own wording rather than a
         new line of copy. -->
    {#if hasCriteria && settled}
      <p class="search-count" data-filter-count>{m.results_count({ count: foundTotal })}</p>
    {/if}

    <!-- What the filters cover, said here and only here: these
         are entry fields, so a letter or a consult question ignores them,
         and the dates are the one filter that reaches further. -->
    <p class="search-hint" data-search-scope>{m.search_filters_entries_only()}</p>

    <p class="search-filter-label" id="search-filter-dates-label">{m.search_filter_dates_label()}</p>
    <div class="search-filter-dates" role="group" aria-labelledby="search-filter-dates-label">
      <DatePicker id="search-filter-start" max={dayRangeStartMax(endDate)} bind:value={startDate} ariaLabel={m.search_filter_start_label()} data-filter-start />
      <DatePicker id="search-filter-end" min={dayRangeEndMin(startDate)} max={todayInput} bind:value={endDate} ariaLabel={m.search_filter_end_label()} data-filter-end />
    </div>

    <p class="search-filter-label">{m.tags_label()}</p>
    <TagPicker groups={vocabulary.tagGroups} selected={selectedTagIds} onChange={(next) => (selectedTagIds = next)} />

    <p class="search-filter-label">{m.mood()}</p>
    <div class="tag-row" role="group" aria-label={m.search_filter_moods_aria()}>
      {#each MOOD_VALUES as value (value)}
        <button
          class="tag-chip press"
          class:is-selected={selectedMoods.includes(value)}
          aria-pressed={selectedMoods.includes(value)}
          data-filter-mood={value}
          onclick={() => toggleMood(value)}
        >
          {moodName(value)}
        </button>
      {/each}
    </div>

    {#if vocabulary.visiblePresentations.length}
      <p class="search-filter-label">{m.presentation_label()}</p>
      <div class="tag-row" role="group" aria-label={m.presentation_label()}>
        {#each vocabulary.visiblePresentations as mode (mode.id)}
          <button
            class="tag-chip press"
            class:is-selected={selectedPresentationIds.includes(mode.id)}
            aria-pressed={selectedPresentationIds.includes(mode.id)}
            data-filter-mode={mode.id}
            onclick={() => togglePresentation(mode.id)}
          >
            {mode.name}
          </button>
        {/each}
      </div>
    {/if}

    {#if vocabulary.visibleBodyRegions.length}
      <p class="search-filter-label">{m.body_regions_group()}</p>
      <div class="tag-row" role="group" aria-label={m.body_regions_group()}>
        {#each vocabulary.visibleBodyRegions as region (region.id)}
          <button
            class="tag-chip press"
            class:is-selected={selectedRegions.includes(region.id)}
            aria-pressed={selectedRegions.includes(region.id)}
            data-filter-region={region.id}
            onclick={() => toggleRegion(region.id)}
          >
            {region.name}
          </button>
        {/each}
      </div>
    {/if}

    {#if vocabulary.visibleDimensions.length}
      <p class="search-filter-label">{m.search_filter_scale_label()}</p>
      <div class="tag-row" role="group" aria-label={m.search_filter_scale_label()}>
        {#each vocabulary.visibleDimensions as dim (dim.key)}
          <button
            class="tag-chip press"
            class:is-selected={scale?.key === dim.key}
            aria-pressed={scale?.key === dim.key}
            data-filter-scale={dim.key}
            onclick={() => chooseScale(dim.key)}
          >
            {dim.name}
          </button>
        {/each}
      </div>
      {#if scale && scaleDim}
        <!-- Opens its own height under the chips; switching to another
             scale fades the pair in place, since both pairs are the same
             height and nothing below has to move. -->
        <div class="search-filter-range" data-filter-range transition:disclose={whileStaying}>
          {#key scale.key}
            <div class="search-filter-range-pair" in:fadeUp out:crossfade>
              <DimensionSlider dim={{ ...scaleDim, name: m.range_from_label() }} value={scale.min} onInput={setScaleMin} />
              <DimensionSlider dim={{ ...scaleDim, name: m.range_to_label() }} value={scale.max} onInput={setScaleMax} />
            </div>
          {/key}
        </div>
      {/if}
    {/if}

    <div class="tag-row" role="group" aria-label={m.search_filters()}>
      <button
        class="tag-chip press"
        class:is-selected={hasNote}
        aria-pressed={hasNote}
        data-filter-has-note
        onclick={() => (hasNote = !hasNote)}
      >
        {m.search_filter_has_note()}
      </button>
      <button
        class="tag-chip press"
        class:is-selected={hasPhoto}
        aria-pressed={hasPhoto}
        data-filter-has-photo
        onclick={() => (hasPhoto = !hasPhoto)}
      >
        {m.search_filter_has_photo()}
      </button>
      <button
        class="tag-chip press"
        class:is-selected={hasRecording}
        aria-pressed={hasRecording}
        data-filter-has-recording
        onclick={() => (hasRecording = !hasRecording)}
      >
        {m.search_filter_has_recording()}
      </button>
      <button
        class="tag-chip press"
        class:is-selected={hasVideo}
        aria-pressed={hasVideo}
        data-filter-has-video
        onclick={() => (hasVideo = !hasVideo)}
      >
        {m.search_filter_has_video()}
      </button>
      <!-- The starred shelf's filter. Entry-only like the three
           beside it - a starred photo is the photo library's own read
           (photoLibrary.starred, below), not this filter's. -->
      <button
        class="tag-chip press"
        class:is-selected={starredOnly}
        aria-pressed={starredOnly}
        data-filter-starred
        onclick={() => (starredOnly = !starredOnly)}
      >
        {m.search_filter_starred()}
      </button>
    </div>

    <!-- The order of the whole answer, entries and everything else found: not a filter, so
         its own group under its own word rather than a fourth chip among the has-chips. -->
    <p class="search-filter-label">{m.search_sort_label()}</p>
    <div class="tag-row" role="group" aria-label={m.search_sort_label()}>
      <button
        class="tag-chip press"
        class:is-selected={oldestFirst}
        aria-pressed={oldestFirst}
        data-sort-oldest-first
        onclick={() => (oldestFirst = !oldestFirst)}
      >
        {m.search_sort_oldest_first()}
      </button>
    </div>
  </Sheet>

</div>

<style>
  .search-count {
    font-size: var(--text-sm);
    color: var(--text-2);
    margin: var(--space-3) 0 var(--space-3);
    /* Crossfade lifts outgoing words out of flow over incoming words. */
    position: relative;
  }

  .search-chips-run {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  /* The page control says how many results come next. */
  .search-more { width: 100%; margin-top: var(--space-4); }

  /* Search's own hint lines; the screen is their one reader, so they live
     here rather than in screens.css (check-screens-classes). */
  .search-hint {
    font-size: var(--text-sm);
    color: var(--text-2);
    margin: var(--space-3) 0 0;
  }

  /* The notice arrives by its own `collapse`, which pulls it up by its
     height and lets it travel down. Here that margin collapsed through every
     block above it, so the whole answer area, the outgoing results too,
     jumped 97px up in one frame and slid back. A formatting context of its
     own keeps the travel inside this box, clipped to its edge. */
  .search-nothing {
    display: flow-root;
    overflow: clip;
  }
  /* 8 under the controls rather than the screen's 24, and a tight day card
     (EntryDays), so the first entry row starts inside the first third of a
     390x844 phone: 316 with a count line over the results,
     289 without one, 277 with both. */
  .search-controls {
    margin-bottom: var(--space-2);
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .search-controls .search-box {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .search-controls [data-filter-toggle] {
    flex: 0 0 auto;
  }
  /* The crossfade lifts the leaving pair out of flow over the arriving
     one, so the box it is lifted inside is this one. */
  .search-filter-range {
    position: relative;
  }
  .search-filter-range-pair {
    display: grid;
    gap: var(--space-3);
    padding-top: var(--space-2);
  }
</style>
