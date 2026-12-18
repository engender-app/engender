<script lang="ts">
  import { browser } from '$app/env';
  import { withEntryListReturn } from '#lib/navigation/sourceRecord.ts';
  /* Today opens on running tiles, the agenda and notices, then the log
     strip. Waiting and dormant tiles follow, then chosen pins and the
     new-journal guidance. The selection and limits live in homeTiles,
     readAgenda and pinnedRows. dayAheadMarkLabel shares wording with
     the day view (ADR-0067, ADR-0073).

     After unlock, disguise leaves the agenda, sun, wordmark and flag
     visible. HOME_AREA_ROLE chooses a stripe for each journal area.
     Notices use neutral page ink. */
  import UpdateNoticeSlot from '#lib/components/UpdateNoticeSlot.svelte';
  import { tick, untrack } from 'svelte';
  import { navigating, page } from '$app/state';
  import { goto } from '$app/navigation';
  import { m } from '#lib/paraglide/messages.js';
  import { TODAY_PHOTO_HREF } from '#lib/data/entrySections.ts';
  import { todayEpochDay } from '#lib/data/epochDay.ts';
  import { currentDay, currentZone } from '#lib/stores/today.svelte.ts';
  import { backupAgeDays, backupNoticeKind, storageNoticeDismissal, storageNoticeShows, safariInstallationTarget } from '#lib/data/backupHealth.ts';
  import { recoveryKeyPresence, refreshRecoveryKeyPresence } from '#lib/data/recoveryKeyPresence.svelte.ts';
  import { storageRisk } from '#lib/stores/boot.svelte.ts';
  import { ui } from '#lib/stores/ui.svelte.ts';
  import { fmtDay, fmtTime } from '#lib/data/dates.ts';
  import { latestMood } from '#lib/data/latestMood.ts';
  import { journal, liveList, liveQuery } from '#lib/data/live/journal.svelte.ts';
  import { landingMilestone } from '#lib/data/milestoneStatus.ts';
  import { resurfacing } from '#lib/unprompted/resurfacing.ts';
  import { debriefOfferVisible } from '#lib/data/vocabulary/debriefOffer.ts';
  import { mostRecentPastAppointment } from '#lib/data/journal/appointments.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { withHasEntries } from '#lib/data/acknowledgements.ts';
  import { acknowledgementStore } from '#lib/data/prefs/acknowledgementStore.svelte.ts';
  import { surfaceOn, withSurface } from '#lib/unprompted/registry.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { HOME_AREA_ROLE, flagBarRole, roleAt, tileRoleAt } from '#lib/theme/roles.ts';
  import { roleAttrs } from '#lib/components/kit/role.ts';
  import { readAgenda, projectAgenda } from '#lib/data/agendaReads.ts';
  import { passedSlotSentence, type AgendaItem } from '#lib/data/agenda.ts';
  import { dilationGated } from '#lib/data/taperSchedule.ts';
  import { fallbackReading, pinnedRows, pinReadScope, type PinnedRow } from '#lib/data/pinnedRows.ts';
  import { hubRowLine, hubRowTitle } from '#lib/data/vocabulary/hubLabels.ts';
  import { readRowForward } from '#lib/data/rowForwardReads.ts';
  import { crossesOnArrival, rememberCrossed } from '#lib/data/gettingStartedMemory.ts';
  import { dayAheadMarkLabel } from '#lib/components/dayAheadRows.ts';

  import FlagSun from '#lib/components/FlagSun.svelte';
  import { homeAmbient } from '#lib/motion/homeAmbient.ts';
  import { focusNamedTarget } from '#lib/navigation/arrivalFocus.ts';
  import TodayEditor from '#lib/components/TodayEditor.svelte';
  import Skeleton from '#lib/components/Skeleton.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import MoodChips from '#lib/components/kit/MoodChips.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import Tile from '#lib/components/kit/Tile.svelte';
  import TileGrid from '#lib/components/kit/TileGrid.svelte';
  import ReadReserve from '#lib/components/kit/ReadReserve.svelte';
  import { readReserve, rememberReserve } from '#lib/data/homeReserve.ts';
  import {
    depletingStocks,
    isStockNoticeSnoozed,
    snoozeStockNotice
  } from '#lib/data/stockProjection.ts';
  import { stockNotice } from '#lib/data/vocabulary/stockLabel.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { attempt } from '#lib/stores/attempt.svelte.ts';
  import { collapse, disclose, markScreenArrival, markSlotReplacement, stillArriving } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, fadeOnly, motionDuration } from '#lib/motion/tokens.ts';

  /* The fold label crossfades when a tile name drops out. Stack both labels
     in one grid cell to keep the button width stable. Reduced motion takes
     --dur-fast to zero. */
  const labelFade = (_node: Element) =>
    !doorActive() || stillArriving() ? { duration: 0 } : fadeOnly(motionDuration('--dur-fast'));
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import { journeyAnchorLine } from '#lib/data/journeyAnchor.ts';
  import { homeTiles } from '#lib/data/liveTiles.svelte.ts';
  import { useDoorActivity } from '#lib/navigation/doorActivity.svelte.ts';
  import { splitHomeTiles, type HomeTile } from '#lib/data/liveTiles.ts';
  import Icon from '#lib/components/Icon.svelte';
  import { noticeTurnedOffToast } from '#lib/notificationsTitle.ts';
  import { clearLastCrash, lastCrash } from '#lib/support/lastCrash.svelte.ts';
  import type { ReportFacts } from '#lib/support/problemReport.ts';
  import type { CrashRecord } from '#lib/support/crashRecord.ts';
  import { whatChangedUnread } from '#lib/whatChanged/unread.ts';

  const doorActive = useDoorActivity();
  let visit = 0;
  const today = $derived(currentDay());

  /* Every block on this screen that appears and disappears takes the same
     `skip`: a screen leaving should not spend
     240ms folding its own panels up on the way out, and Svelte cannot tell
     "this block's condition went false" from "the page unmounted it". */
  let panel = $derived({ skip: navigating.to !== null || !doorActive() });

  /* The live tiles, as one read. Home used to hold thirteen queries, eleven predicates and
     an eleven-ternary count for this grid, none of which drew anything by itself; what is
     left here is the `{#each}` and the one sheet a tile opens rather than handles in place. */
  let letterDismissSheetOpen = $state(false);
  const liveTiles = homeTiles(() => today, {
    onLetterDismiss: () => (letterDismissSheetOpen = true)
  }, doorActive,
  /* A pinned wear row counts up on the grid's clock, so the clock keeps
     its second hand for it even while the wear tile is switched off and
     reads nothing. */
  () => pinned.some((row) => row.line.kind === 'running' && row.line.what.area === 'wear'));

  /* Three at a time, the rest folded in place (ADR-0055). Expanding raises the cap rather than appending the folded
     ones somewhere else, so the order and the three weights hold whether
     the fold is open or shut - which is what makes it a fold rather than a
     second list.

     The fold names what it is holding rather than counting it: the point of
     a fold over a suppression is that you can tell whether it is worth
     opening without opening it. Two names and a remainder, because three
     titles do not fit a row at 390px. */
  let tilesExpanded = $state(false);
  let tileSplit = $derived(splitHomeTiles(liveTiles.tiles));
  let shownTiles = $derived(tilesExpanded ? liveTiles.tiles : tileSplit.shown);
  /* Detect a fold promotion in $effect.pre before the keyed list updates.
     Equal visible length and changed membership indicate a swap only
     if the backing list did not grow. A newly added tile can displace
     one into the fold without changing visible length. Let that arrival
     and its displaced tile use collapse. */
  let shownKeys: HomeTile['key'][] = [];
  let tileCount = 0;
  $effect.pre(() => {
    if (!doorActive()) { shownKeys = []; tileCount = 0; return; }
    const keys = shownTiles.map((tile) => tile.key);
    const total = liveTiles.tiles.length;
    const grew = total > tileCount;
    tileCount = total;
    if (!grew && keys.length === shownKeys.length && keys.some((key) => !shownKeys.includes(key))) {
      /* And the box the leaving tile still occupies, which is the one thing
         only this moment knows: a frame later the promoted tile is standing
         in it. */
      const going = shownKeys.find((key) => !keys.includes(key));
      const slot = going
        ? document.querySelector(`[data-live-tile="${going}"]`)?.getBoundingClientRect()
        : undefined;
      /* And where the replacement is coming from, which is the fold: a tile
         is promoted out of it in the same tick, so travelling out of it is
         what says a swap happened rather than two cards crossfading. Read
         here for the same reason as the slot - a frame later the fold may be
         gone, since the tile it gave up can be the last one it held. */
      const fold = document.querySelector('[data-home-tiles-fold]')?.getBoundingClientRect();
      const box = (rect: DOMRect) => ({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height
      });
      markSlotReplacement(slot ? { slot: box(slot), from: fold && box(fold) } : null);
    }
    shownKeys = keys;
  });
  /* One table gives each visible LIVE_TILE_TIER its weight and
     data-rows. Both the Today block above agenda and the grid below
     the log strip read it (ADR-0067). Filtering contiguous tiers keeps
     their draw order. Dormant kinds use list rows. */
  const TILE_BLOCKS = [
    { tier: 'today', weight: 'row', rows: true },
    { tier: 'moment', weight: 'card', rows: undefined }
  ] as const;
  /* Filtered off `shownTiles` rather than recomputed per block below: each
     table row above maps to exactly one of these, and the reorder is that
     the today one is read here and drawn first while moment waits under
     the log strip. */
  let todayTiles = $derived(shownTiles.filter((tile) => tile.tier === 'today'));
  let noticeTiles = $derived(shownTiles.filter((tile) => tile.tier === 'notice'));
  let momentTiles = $derived(shownTiles.filter((tile) => tile.tier === 'moment'));
  let quietTiles = $derived(shownTiles.filter((tile) => tile.tier === 'dormant'));
  const FOLD_NAMES = 2;
  let foldLabel = $derived.by(() => {
    const names = tileSplit.folded.slice(0, FOLD_NAMES).map((tile) => tile.title).join(', ');
    const rest = tileSplit.folded.length - Math.min(FOLD_NAMES, tileSplit.folded.length);
    return rest > 0 ? m.home_tiles_more({ names, count: String(rest) }) : names;
  });

  /* The count line, and what decides the day-one shape. One narrow count over the entry table plus the bounds read the
     eras screen already owns - not the recap, which is scoped to a range
     and pays for six queries including two window functions.

     `null` until the count answers, and the blocks below wait for it rather
     than treating not-yet-known as none: a journal of four hundred entries
     that painted the day-one shape for a frame and then filled in would be
     the app telling somebody their journal was empty. */
  let entryCountQuery = liveQuery((j) => j.entries.countAll());
  let journalBoundsQuery = liveQuery((j) => j.eras.getJournalBounds());
  let entryCount = $derived(entryCountQuery.value);
  /* Whether the count line will draw, before the count has answered: the
     mirror below is the last answer this device saw, written for the
     calendar's own boot guess and read here for the line's room. It lives
     in the encrypted preferences, so a cold boot paints Home before it can
     be read and sees `null`. Unknown counts as having entries: Home only
     boots into a journal that exists, and holding the room for a line that
     then stays away costs less than the line arriving and pushing the page
     down 9px in one frame. Only a recorded "no entries" leaves it out. */
  const hadEntries = $derived(prefs.acknowledgements.hasEntries !== false);
  let countPending = $derived(entryCountQuery.loading || journalBoundsQuery.loading);
  const countFade = (_node: Element) => fadeOnly(motionDuration('--dur-fast'));

  /* How long ago the journey anchor was, counted from the milestone the person marked in
     Milestones and re-read with `today`, so a Home left open across a month boundary moves
     from "30 days" to "1 month" the same way the greeting moves to the new day. Boot fills
     the milestone mirror and the preferences before the splash lifts, so on a cold load the
     line is in place in the first frame Home shows. */
  const anchorLine = $derived(journeyAnchorLine(vocabulary.journeyAnchor, today));

  $effect(() => {
    if (!doorActive()) return;
    if (entryCountQuery.value != null) {
      const current = untrack(() => prefs.acknowledgements);
      const next = withHasEntries(current, entryCountQuery.value > 0);
      if (next !== current) prefs.acknowledgements = next;
    }
  });

  /* Read the facts alongside the tiles. Only the projection needs to know
     whether the dose panel is drawn; waiting for all tiles before issuing
     SQL adds their round trips to the agenda's own. The panel arriving or
     leaving projects these same facts without another read. */
  let agendaQuery = liveQuery((j) => readAgenda(j, today));
  /* The panel can leave before the agenda has read the write that made it leave: ending a
     regimen, the tiles answered first, and for two frames the agenda drew that regimen's
     dose rows from its last answer and took them away again, moving everything under it
     192px down and back. So the rows stay withheld while the panel is up, and after it goes
     until the agenda's own read in flight lands. Nothing is in flight when the panel is
     switched off rather than ended, so the rows come back at once then. */
  let panelHeld = false;
  let withholdDoseSlots = $derived.by(() => {
    if (liveTiles.dosePanelDrawn) return (panelHeld = true);
    if (!agendaQuery.running) panelHeld = false;
    return panelHeld;
  });
  let agenda = $derived(
    liveTiles.ready
      ? projectAgenda(agendaQuery.value, withholdDoseSlots)
      : null
  );
  let agendaExpanded = $state(false);
  /* The two fold labels, keyed in the markup so a change crosses (labelFade).
     The agenda's says what stretch of time it is holding rather than only
     how many rows: the window is a month now, and "3 more"
     over a band whose visible rows are all this week reads as three more
     this week. */
  let agendaFoldLabel = $derived(
    agendaExpanded ? m.home_tiles_fewer() : m.agenda_more({ count: agenda?.folded.length ?? 0 })
  );
  let tilesFoldLabel = $derived(tilesExpanded ? m.home_tiles_fewer() : foldLabel);
  let agendaRows = $derived(agenda ? (agendaExpanded ? [...agenda.shown, ...agenda.folded] : agenda.shown) : []);
  /** A day written out with its weekday, which is also what the dose panel
      puts inside "Next ..." - `liveTiles.svelte.ts` hands the grid the same
      format so the two bands on this screen write a day the same way. */
  const weekdayDay = (epochDay: number) => fmtDay(epochDay, { weekday: 'long', day: 'numeric', month: 'long' });
  /** When a row falls: today, tomorrow, or the day written out. The mark is
      a day and a kind and nothing else, so the day is the whole of the
      second line. */
  function agendaWhen(epochDay: number): string {
    if (epochDay === today) return m.today();
    if (epochDay === today + 1) return m.tomorrow();
    return weekdayDay(epochDay);
  }
  /** A row's second line: when it falls, and for today's appointment where it is and how
      many others share the day. */
  function agendaLine(item: AgendaItem): string {
    const when = agendaWhen(item.epochDay);
    if (!item.appointment) return when;
    const { place, more } = item.appointment;
    return [when, place, more > 0 ? m.count_more({ count: String(more) }) : null]
      .filter((part) => part)
      .join(' · ');
  }
  const shortWeekday = (epochDay: number) => fmtDay(epochDay, { weekday: 'short' });
  const dayNumber = (epochDay: number) => fmtDay(epochDay, { day: 'numeric' });
  const fullDay = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });

  /* The pinned rows (ADR-0073): the person's arrangement, or the default resolved from what
     onboarding was told, over the same two reads the Transition door makes and the same
     line rule, so a pinned row and its hub row say the same thing about a quiet area. Both
     reads or neither, for the hub's own reason: a finished row drawn with a reading under
     it for a frame is a wrong state, not a partial one. The order is the person's and
     nothing here sorts it.

     While queries are resolving, render with quiet standing lines rather than an empty
     list, so the section does not expand by ~300px and snap content below downward on
     hydration. */
  /* Edit mode, which is a state of this block rather than a
     screen of its own: the rows being arranged are these rows, so the
     arrangement happens where they are. Off on arrival every time -
     nothing about a page somebody edited on Tuesday should still be in
     edit mode on Wednesday. */
  let editing = $state(false);
  let pinnedSection: HTMLElement;
  async function finishEditing() {
    editing = false;
    await tick();
    if (doorActive()) focusNamedTarget(pinnedSection.querySelector<HTMLElement>('[data-edit-today]'));
  }
  let pinReads = $derived(pinReadScope(prefs, editing));
  let pinReadKey = $derived(pinReads.rows.join('|'));
  let lastWritesQuery = liveQuery(async (j) => {
    const key = pinReadKey;
    const value = await j.lastWrite.getLastWrites(today, pinReads.lastWrites);
    return { key, value };
  });
  /* The dilation gate reads procedures, so it is asked only when the dilation
     row is one of the rows being read (pinned, or the editor open): a Home
     with nothing pinned that needs it issues no procedures read for it. */
  let areaStatesQuery = liveQuery(async (j) => {
    const states = await j.areaStates.getAreaStates();
    return pinReadKey.split('|').includes('dilation') ? dilationGated(states, await j.procedures.getProcedures()) : states;
  });
  /* The forward half. A pinned row draws the same line its hub row does, so it asks the
     same assembled question - the milestones pin said "Nothing logged for 1 year 4 months"
     over the same journal the agenda below it was already drawing a hearing from. */
  let forwardQuery = liveQuery(async (j) => {
    const key = pinReadKey;
    const value = await readRowForward(j, today, pinReads.forward);
    return { key, value };
  });
  /* voice-benchmark's own second read: the pinned row draws the same line its hub row does,
     so it asks the same fold - a memo has no last write in the registry the other three
     reads above already answer. */
  let voiceMemoLastWriteQuery = liveQuery(async (j) => {
    const key = pinReadKey;
    const value = pinReads.rows.includes('voice-benchmark') ? await j.voice.lastWriteEpochDay(today) : null;
    return { key, value };
  });
  let reading = $derived(
    lastWritesQuery.value !== undefined &&
      areaStatesQuery.value !== undefined &&
      forwardQuery.value !== undefined &&
      voiceMemoLastWriteQuery.value !== undefined
      ? {
          todayEpochDay: today,
          lastWrites: lastWritesQuery.value.value,
          states: areaStatesQuery.value,
          forward: forwardQuery.value.value,
          voiceMemoLastWriteEpochDay: voiceMemoLastWriteQuery.value.value
        }
      : fallbackReading(today)
  );
  let pinned = $derived(pinnedRows(prefs, reading));
  /* One-way, because each `loading` is: the pinned rows' own reserve opens
     once, when all four reads behind their lines have answered, failed
     included (a failed read keeps its row on the standing line). */
  let pinnedReadsAgree = $derived(
    !lastWritesQuery.loading && !areaStatesQuery.loading && !forwardQuery.loading && !voiceMemoLastWriteQuery.loading
  );
  const reservePinned = readReserve('pinned');
  const rememberPinned = (px: number) => rememberReserve('pinned', px);

  /* Expanded facts must answer before the add list mounts. A previous
     pin-only answer cannot say what an unpinned row holds. */
  let editorReadsReady = $derived(
    (lastWritesQuery.value?.key === pinReadKey || (lastWritesQuery.failed && !lastWritesQuery.running)) &&
    (forwardQuery.value?.key === pinReadKey || (forwardQuery.failed && !forwardQuery.running)) &&
    (voiceMemoLastWriteQuery.value?.key === pinReadKey || (voiceMemoLastWriteQuery.failed && !voiceMemoLastWriteQuery.running))
  );

  /* Keep Getting started through the first five entries so the
     section remains available after the first log. It leaves
     automatically. This list offers selected starting points
     and links to More for the full inventory. */
  const GETTING_STARTED_UNTIL = 5;
  let showGettingStarted = $derived(entryCount != null && entryCount < GETTING_STARTED_UNTIL);
  /* `area` is the hub row an offer leads into, so a pinned row can stand
     in for it (below); `more` leads into no one area. */
  type StartOffer = {
    key: string;
    area: PinnedRow['spec']['key'] | null;
    icon: string;
    href: string;
    title: () => string;
    sub?: () => string;
  };
  const GETTING_STARTED: StartOffer[] = [
    { key: 'milestones', area: 'milestones', icon: 'summit', href: '/transition/milestones', title: m.home_start_milestones_title },
    { key: 'regimen', area: 'care', icon: 'pill', href: '/care/regimen', title: m.home_start_regimen_title, sub: m.home_start_regimen_sub },
    { key: 'letters', area: 'letters', icon: 'envelope', href: '/transition/letters', title: m.home_start_letters_title, sub: m.home_start_letters_sub },
    { key: 'photos', area: 'photos', icon: 'camera', href: TODAY_PHOTO_HREF, title: m.home_start_photos_title },
    { key: 'more', area: null, icon: 'grid', href: '/more', title: m.home_start_more_title }
  ];

  /* A row is crossed when what it suggests has been done, which is data
     existing and not the screen having been visited.
     Derived live with nothing stored: delete the milestone and the row
     un-crosses. `more` is an inventory pointer, not a task, so it has no
     key here and is never crossed.

     Milestones are mirrored (ADR-0004), so theirs is a synchronous read; the
     other three are one EXISTS each rather than a list. The query is asked
     only while the section is up, so a journal past five entries neither
     reads them nor pulls in the photo library's chunk. */
  let doneQuery = liveQuery(async (j) => {
    if (!showGettingStarted) return null;
    const [regimen, letters, photos] = await Promise.all([
      j.regimen.hasAny(),
      j.letters.hasAny(),
      j.photoLibrary.hasAny()
    ]);
    return { regimen, letters, photos };
  });
  /* The section waits for the answer, and for the mirror the milestones row
     reads, so a row that is done paints crossed
     in the frame the section lands and is never seen open and then flipped.
     A failed read shows it with nothing crossed, which is what it was
     before the rows could be. */
  let gettingStartedReady = $derived(
    showGettingStarted && vocabulary.ready && (doneQuery.value != null || doneQuery.failed)
  );
  let doneKeys = $derived(
    new Set<string>([
      ...(vocabulary.milestones.length > 0 ? ['milestones'] : []),
      ...Object.entries(doneQuery.value ?? {}).filter(([, done]) => done).map(([key]) => key)
    ])
  );
  /* Done rows held back from their crossing for the two frames it takes the
     open row to be painted, so the change has a "from" to travel out of.
     Only a row that becomes done while Home is up, or since Home was last
     shown in this session (gettingStartedMemory.ts), is held; the rest
     never enter this set and are crossed in their first frame. */
  let held = $state(new Set<string>());
  /* Once every task row is crossed the section leaves. A row that crosses
     on screen keeps it up for the crossing and a beat after it, so the last
     tick is seen landing before the list folds away; a list that arrives
     already finished is never drawn. */
  const FINISHED_LINGER_MS = 700;
  let lingering = $state(false);
  let lingerToken = 0;
  let arrived = false;
  const decided = new Set<string>();
  $effect(() => {
    if (!doorActive() || !gettingStartedReady) return;
    const now = doneKeys;
    const crossing = [...now].filter((key) => !decided.has(key) && (arrived || crossesOnArrival(key)));
    for (const key of [...decided]) if (!now.has(key)) decided.delete(key);
    for (const key of now) decided.add(key);
    arrived = true;
    rememberCrossed(now);
    if (crossing.length === 0) return;
    const crossingVisit = visit;
    const token = ++lingerToken;
    held = new Set([...untrack(() => held), ...crossing]);
    lingering = true;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!doorActive() || crossingVisit !== visit) return;
        held = new Set([...held].filter((key) => !crossing.includes(key)));
        setTimeout(() => {
          if (token === lingerToken) lingering = false;
        }, FINISHED_LINGER_MS);
      })
    );
  });
  const isCrossed = (key: string) => doneKeys.has(key) && !held.has(key);

  /* Said once (release): an offer whose area is already a pinned row above it is left out,
     so a new journal's default pins (care, milestones, tryouts) do not put Milestones and
     Care on day one twice. Settled once, when the section first lands, and held for the
     visit: a pin changed in the edit mode while the section is up must not cut a row into
     or out of a list nobody is looking at as it changes. */
  let startOffers = $state<typeof GETTING_STARTED | null>(null);
  $effect.pre(() => {
    if (!doorActive()) { startOffers = null; return; }
    if (!gettingStartedReady || startOffers) return;
    const pinnedAreas = new Set(untrack(() => pinned).map((row) => row.spec.key));
    startOffers = GETTING_STARTED.filter((offer) => offer.area === null || !pinnedAreas.has(offer.area));
  });
  /* `more` is never done, so it does not count; a list of `more` alone has
     nothing to finish and stays. */
  let startTasks = $derived((startOffers ?? GETTING_STARTED).filter((offer) => offer.key !== 'more'));
  let gettingStartedFinished = $derived(
    startTasks.length > 0 && startTasks.every((offer) => isCrossed(offer.key)) && !lingering
  );

  /* Milestones are mirrored (ADR-0004), so this stays a synchronous derived
     read. The list itself no longer draws here - a milestone still ahead is
     an agenda row - but the day one lands is the one authored moment below,
     and this is the read that knows it. */
  /* An anniversary brings back a day from the past, so it asks the same
     consent every resurfacing surface asks (ADR-0049), and nothing is marked until that read has answered.
     `?celebrate=1` forces the moment for review, in development and demo
     builds only: a production build folds the branch away. */
  let anniversaryConsent = liveQuery((j) => resurfacing('milestone-anniversary', j));
  let landing = $derived.by(() => {
    const consent = anniversaryConsent.value;
    if (!consent) return undefined;
    return landingMilestone(vocabulary.milestones, today, (day) => consent.mayResurface({ start: day, end: day }));
  });
  let celebrate = $derived((__DEMO__ && page.url.searchParams.get('celebrate') === '1') || !!landing);

  let backupAge = $derived(backupAgeDays(prefs.lastBackupAt, today));
  /* Held back while the app is opening, and only then.
     A notice whose read answers during the unlock's transition is not drawn
     while it arrives - the browser is painting the transition's snapshots -
     so it is simply there in the frame the paint lifts on, with the rows
     below it shoved down. Waiting means it arrives on a screen that has
     stopped moving, which is where a notice opening its own height reads as
     the change it is. Nothing about the read waits; only the appearing. */
  const safariInstallation = browser
    ? safariInstallationTarget({
        userAgent: navigator.userAgent,
        standalone: window.matchMedia('(display-mode: standalone)').matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone === true,
        maxTouchPoints: navigator.maxTouchPoints
      })
    : null;
  /* Safari installation advice also applies when persistence is granted. Other browsers
     keep their persistence-refusal notice. It shows only before the first backup, and the
     stale-backup notice only after one, so the two never ask for an export together. */
  let showStorageNotice = $derived(
    storageNoticeShows({
      persistDenied: storageRisk.persistDenied,
      safariInstallation,
      dismissed: prefs.storageNoticeDismissed,
      lastBackupAt: prefs.lastBackupAt
    }) && !ui.appOpening
  );
  /* A recovery key replacement (or first key) the screen never got to confirm, after a
     reload or a killed process. Home is where an unlock lands, so this is where the person
     learns that the old key still works and the new one cannot be shown again; the choices
     live on the recovery key screen. Read with the fold, so it arrives with the other
     notices rather than after them. A revisit paints the answer this session already has
     and re-reads behind it, like the cached reads: waiting on the file read every time held
     the fold for a frame or more whenever storage was slow. */
  let recoveryKeyRead = $state(recoveryKeyPresence.known);
  void refreshRecoveryKeyPresence().then(() => (recoveryKeyRead = true));
  let showRecoveryKeyNotice = $derived(recoveryKeyPresence.known && recoveryKeyPresence.pending && !ui.appOpening);
  /* The backup notice has two states: the last copy is old, or no copy exists yet and the
     journal holds something to lose. The storage notice asks for the same first export, so
     while it shows this one waits. A dismissal holds either state back for a while, then it
     comes back (backupHealth.ts). */
  let backupNoticeState = $derived(
    backupNoticeKind({
      lastBackupAt: prefs.lastBackupAt,
      dismissedAt: prefs.backupNoticeDismissedAt,
      entryCount: entryCount ?? null,
      firstEntryDay: journalBoundsQuery.value?.firstEpochDay ?? null,
      today,
      now: Date.now()
    })
  );
  let showBackupNotice = $derived(backupNoticeState !== null && !showStorageNotice && !ui.appOpening);

  /* The appointment debrief offer (ADR-0066): the most recent past appointment
     (appointments.ts's own pure selector, over the one read the appointments screen already
     needs), joined with the standalone checklist's debrief state scoped to that same id
     (checklists.ts's `getDebriefState`), folded through the pure predicate
     (vocabulary/debriefOffer.ts) rather than re-deriving the rule here. Its own `itemCount`
     rather than a bare presence check, since an appointment with no prep item at all still
     has to read as "nothing to prepare for" (What to Build #1) - a checklist that has never
     been created answers that the same way an empty one does. */
  let appointmentsQuery = liveList((j) => j.appointments.getAppointments());
  let lastAppointmentId = $derived(mostRecentPastAppointment(appointmentsQuery.rows, today)?.id ?? null);
  let debriefStateQuery = liveQuery((j) => j.checklists.getDebriefState(lastAppointmentId));
  let showDebriefOffer = $derived(!!debriefStateQuery.value && debriefOfferVisible(debriefStateQuery.value));

  let stockProjectionsQuery = liveList((j) => j.stock.getProjections(today));
  let isStockNoticeSnoozedState = $state(isStockNoticeSnoozed(acknowledgementStore));
  let urgentDepletingStock = $derived(depletingStocks(stockProjectionsQuery.rows, today)[0] ?? null);
  let showStockNotice = $derived(surfaceOn(prefs.surfaceOverrides, 'stock-notice') && !!urgentDepletingStock && !isStockNoticeSnoozedState);
  let stockNoticeCopy = $derived(
    urgentDepletingStock
      ? stockNotice(
          urgentDepletingStock,
          fmtDay(urgentDepletingStock.actionableEpochDay, { day: 'numeric', month: 'short', year: 'numeric' })
        )
      : null
  );
  let stockDismissSheetOpen = $state(false);

  /* The last session's crash (support/lastCrash.svelte.ts). The sheet is loaded only while
     the notice is up, and mounts closed so that opening it is the ordinary sheet arrival. */
  let showCrashNotice = $derived(!!lastCrash.record && surfaceOn(prefs.surfaceOverrides, 'crash-notice'));
  let crashReport = $state<{ facts: ReportFacts; lastError: CrashRecord } | null>(null);
  let crashSheetOpen = $state(false);
  async function openCrashReport() {
    const lastError = lastCrash.record;
    if (!lastError) return;
    const { currentReportFacts } = await import('#lib/support/reportFacts.ts');
    crashReport = { facts: await currentReportFacts(), lastError };
    crashSheetOpen = true;
  }

  /* The reserve. On a cold open the today tier, the agenda, the stock and debrief notices
     and the rest of the tiles all answered in the same frame, ~50ms after the screen had
     painted without them, and every block under them teleported - the log strip 396px, the
     pinned rows 977px. Two slots now hold the room those blocks rested at last time
     (homeReserve.ts) until every read that decides them has agreed, then crossfade them in,
     and a wrong guess travels (`resize`) rather than jumps.

     The agenda and grid must both answer before their shared projection can draw. The
     debrief offer also waits for the current appointment id's answer, carried with its
     result. The entry count and bounds wait too, since the first-backup notice is decided by
     them. A failed read counts as answered - it will not answer any better by waiting. */
  const settledFor = <T,>(read: { loading: boolean; failed: boolean; value: T | undefined }, askedWith: (value: T) => boolean) =>
    !read.loading && (read.failed || (read.value !== undefined && askedWith(read.value)));
  let foldReadsAgree = $derived(
    liveTiles.ready &&
      recoveryKeyRead &&
      !agendaQuery.loading &&
      !appointmentsQuery.loading &&
      settledFor(debriefStateQuery, (answer) => answer.appointmentId === lastAppointmentId) &&
      !stockProjectionsQuery.loading &&
      !anniversaryConsent.loading &&
      settledFor(entryCountQuery, () => true) &&
      settledFor(journalBoundsQuery, () => true)
  );
  /* Latched, because the second condition is not one-way the way `loading`
     is: an appointment change can leave the debrief answer a round trip
     behind its current input. Once the fold is on screen it stays; the reserve is for arriving, not for every change after. Opening
     marks a screen arrival, so a notice or a tile inside the fade does not
     also play its own entrance: the fade is theirs. */
  let foldRevealed = $state(false);
  $effect.pre(() => {
    if (!doorActive() || foldRevealed || !foldReadsAgree) return;
    markScreenArrival();
    foldRevealed = true;
  });
  const reserveAbove = readReserve('above');
  const reserveBelow = readReserve('below');
  /* An open fold is taller than the one the next visit will draw, so a
     height taken while one is open is not remembered. */
  const rememberAbove = (px: number) => {
    if (!agendaExpanded) rememberReserve('above', px);
  };
  const rememberBelow = (px: number) => {
    if (!tilesExpanded) rememberReserve('below', px);
  };

  /* Play confetti once when Home opens on a milestone day. Nine fixed
     pieces fit the notice and make the effect repeatable. */
  const CHEER = [
    { i: 0, x: 4, d: 0, r: 200 },
    { i: 1, x: 17, d: 0.16, r: -260 },
    { i: 2, x: 29, d: 0.07, r: 300 },
    { i: 3, x: 41, d: 0.26, r: -180 },
    { i: 4, x: 52, d: 0.03, r: 240 },
    { i: 5, x: 64, d: 0.2, r: -300 },
    { i: 6, x: 76, d: 0.11, r: 260 },
    { i: 7, x: 87, d: 0.3, r: -220 },
    { i: 8, x: 95, d: 0.05, r: 180 }
  ];

  /* Today's latest mood, ringed on the strip, and when it was logged, on the heading's own
     line: after a save, Today used to ask "How is today?" with nothing picked, as if
     nothing had been written. A face still opens a new entry, the ringed one included, so
     the strip stays the way to add another; the line that says when opens the entry it times. */
  let todayEntriesQuery = liveQuery((j) => j.entries.entriesForDay(today));
  let latestToday = $derived(latestMood(todayEntriesQuery.value ?? []));
  /* Written in the zone read by currentZone(), so a same-day zone change redraws the time. */
  let loggedTime = $derived(latestToday ? (currentZone(), fmtTime(latestToday.timestamp)) : '');
  const loggedFade = (_node: Element) =>
    stillArriving() ? { duration: 0 } : fadeOnly(crossfadeDuration());

  function onQuickLog(v: number | null) {
    // The ringed face hands back null (MoodChips' own toggle), which here means its mood again.
    const mood = v ?? latestToday?.mood;
    if (mood == null) return;
    goto(`/entry/new/today?seedMood=${mood}`);
  }

  $effect.pre(() => {
    if (doorActive()) {
      isStockNoticeSnoozedState = isStockNoticeSnoozed(acknowledgementStore);
      return;
    }
    visit++;
    tilesExpanded = false;
    agendaExpanded = false;
    letterDismissSheetOpen = false;
    stockDismissSheetOpen = false;
    editing = false;
    arrived = false;
    decided.clear();
    held = new Set();
    lingerToken++;
    lingering = false;
  });

</script>

{#snippet cheer()}
  <span class="home-cheer" aria-hidden="true">
    {#each CHEER as piece (piece.i)}
      <i style={`--x: ${piece.x}%; --d: ${piece.d}s; --r: ${piece.r}deg`}></i>
    {/each}
  </span>
{/snippet}

<!-- An agenda row's day as a block (rule 3): the weekday small over the day
     number at display weight, on the stripe in the ink proven on it, where
     a row's icon would sit. Hidden from the reader, because the row's own
     second line says the day in full. A passed slot's block is outlined
     rather than filled, so a thing that went by is not drawn like a thing
     coming. -->
{#snippet dayBlock(epochDay: number, passed: boolean)}
  <span class="home-agenda-day" class:is-passed={passed} aria-hidden="true">
    <span class="home-agenda-wd">{shortWeekday(epochDay)}</span>
    <span class="home-agenda-dn">{dayNumber(epochDay)}</span>
  </span>
{/snippet}

<div class="screen home" data-home-ambient="running" {@attach homeAmbient}>
  <header class="home-header" data-home-header>
    <!-- The field: a solid block
         of one of the flag's colours holding two things, the sun in its top
         right corner and the wordmark in its bottom left, under the sun's
         reach. Nothing small sits on it; the hello line, the count and the
         gear are in the foot below, on the page. -->
    <div class="home-field" data-home-field>
      <!-- Paint the blind under the wordmark. Nest the sun inside the blind so holdSun
           keeps it in the blind's capture during setup handover. The field capture is hidden. -->
      <div class="field-blind" data-field-blind aria-hidden="true">
        <!-- Home owns the sun. Unlocked disguise leaves it here. -->
        <FlagSun />
      </div>
      <!-- The unlocked wordmark matches the rail. -->
      <h1 class="home-hero" data-home-hero data-field-part translate="no">{m.app_name()}</h1>
    </div>
    <!-- Under the field and over the foot: a waiting release, if there is
         one (UpdateNoticeSlot.svelte). -->
    <UpdateNoticeSlot />
    <!-- The foot: one line of who and when, one of how much, and the gear at the line's
         end. On the page rather than the field because all three are small type (rule 3),
         and because a gear in the field's corner competed with the wordmark. -->
    <div class="home-foot" data-home-foot>
      <div class="home-foot-lines">
        <p class="home-hello" data-home-hello>{prefs.name ? m.home_hello_named({ name: prefs.name, date: fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' }) }) : fmtDay(today, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <!-- How long since the journey anchor: one line, absent when no anchor is set or
             the anchor is still ahead. Between the day and the count, since it is the fact
             about the person's own journey and the count is about the journal. It opens and
             closes its own height when the anchor is set or cleared on a settled screen,
             and a new count of months crosses in place, the two lines in one grid cell. The
             words fade (global, so they also fade when the line itself arrives, not only
             when the key changes). -->
        {#if anchorLine}
          <p class="home-anchor" data-home-anchor transition:collapse={panel}>
            {#key anchorLine}<span transition:countFade|global>{anchorLine}</span>{/key}
          </p>
        {/if}
        <!-- How much is here, and since when. The streak stood in this slot
             and was a run that could break; this only grows. Same size as the
             greeting above it, so the foot reads as today, then history, and
             neither is a score. Absent at zero entries, where "0 entries since
             nothing" is a worse first screen than no line at all.

             A month and a year rather than a day: the day the journal opened
             on is not the fact this line is about. -->
        {#if entryCount && journalBoundsQuery.value}
          <p class="home-count" data-home-count in:countFade>
            {m.home_count_since({
              entries: m.n_entries({ count: entryCount }),
              date: fmtDay(journalBoundsQuery.value.firstEpochDay, { month: 'short', year: 'numeric' })
            })}
          </p>
        {:else if countPending && hadEntries}
          <!-- The line's room, held while the two reads answer:
               drawn the frame they did, it grew the foot 9px under
               everything on the screen. An empty line of the same type is
               the same height, and the words fade up into it. -->
          <p class="home-count" aria-hidden="true">&nbsp;</p>
        {/if}
      </div>
      <!-- Preferences are chrome, not content, so they leave the fourth door and live here.
           Placed as part of the foot; a plain link, because an unwired control is a dead
           control. -->
      <a class="icon-btn press home-gear" href="/settings" aria-label={whatChangedUnread() ? `${m.nav_settings()}, ${m.what_changed_unread()}` : m.nav_settings()} data-home-gear>
        <Icon name="settings" size={22} />
        <span class="unread-dot" data-what-changed-dot={whatChangedUnread()} aria-hidden="true"></span>
      </a>
    </div>
  </header>

  <!-- One tier's worth of tiles, in `block`'s weight and shape - shared by
       the today location above and the moment location below, so the two locations cannot read the same table
       and still draw two different shapes for it. -->
  {#snippet tileRow(tiles: HomeTile[], block: (typeof TILE_BLOCKS)[number])}
    {#if tiles.length > 0}
      <TileGrid
        role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.liveTiles)}
        bar={flagBarRole(activeFlag.roles, tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.liveTiles))}
        data-live-tile-grid
        data-rows={block.rows}
      >
        <!-- No transition declared here any more.
             It used to be a slide of Home's own, on the x axis whatever the
             layout was doing - so at the 390px floor, where this grid is one
             tile per line, a closing tile shrank its width while its
             neighbours were giving back height. `collapse` rides Tile itself
             and reads the axis off the layout, which is the same rule for
             every tile in every grid rather than this screen's guess. -->
        {#each tiles as tile (tile.key)}
          <Tile
            key={tile.tileKey}
            weight={block.weight}
            title={tile.title}
            value={tile.value}
            note={tile.note}
            href={withEntryListReturn(tile.href, page.url)}
            action={tile.action}
            dismiss={tile.dismiss}
            {...tile.attrs}
            data-live-tile={tile.key}
          />
        {/each}
      </TileGrid>
    {/if}
  {/snippet}

  <!-- The first of the two reserves: the today tier and the
       agenda hold their room above the log strip until their reads agree,
       so the strip and everything under it stay where they painted. -->
  <ReadReserve ready={foldRevealed} estimate={reserveAbove} onrest={rememberAbove} data-home-reserve="above">
    <!-- Inside the reserve: the celebration
         waits on the anniversary consent read, one of the fold's reads, so
         it arrives with the fold and the reserve travels its height rather
         than the strip below jumping 90px a frame after Today painted. -->
    <!-- The milestone notice shares the agenda’s colour. Its confetti plays
         on arrival and stops. The flag sun and mood faces own the loops. -->
    {#if celebrate}
      <!-- Nine pieces over the notice that says which milestone it is. A moment that plays
           once and stops costs nothing after it stops, and this one fires on the day a
           milestone lands. -->
      <div class="home-celebrate">
        {@render cheer()}
        <Notice
          icon="sparkle"
          key="celebration"
          role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.agenda)}
          aria-live="polite"
          title={landing?.s.years
            ? m.home_anniv_years({
                name: landing.m.name,
                years: m.n_years({ count: landing.s.years ?? 0 })
              })
            : m.home_anniv_today({ name: landing?.m.name ?? m.ms_default_name() })}
        />
      </div>
    {/if}
    <!-- The today tier leads Home, above the agenda (ADR-0067): what is happening now - a
         wear session running, a dose the day expects, an appointment on the date - answers
         before what is coming does, and both before "how are you feeling". A reorder rather
         than a second grid: this is the same today-tier row the block below used to draw in
         its own turn, only moved. Empty, and nothing here renders at all. -->
    {#if todayTiles.length > 0}
      <div transition:collapse={panel}>
        {@render tileRow(todayTiles, TILE_BLOCKS.find((block) => block.tier === 'today')!)}
      </div>
    {/if}

    <!-- Agenda lists the next 30 days and links to each fact's owner.
         Omit the whole section when the window is empty.
         Use a filled flag stripe for upcoming dates. The passed slot
         looks back once with an outlined block so it reads separately. -->
    {#if agenda}
      <div class="home-agenda" transition:collapse={panel} data-home-agenda>
        <SectionHeading text={m.coming_up_title()} />
        <ListCard role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.agenda)}>
          {#each agendaRows as item, i (item.key)}
            {@const label = dayAheadMarkLabel(item.kind)}
            <!-- Each row owns its height and gives it back (rule 10): a row the fold
                 discloses opens rather than appears, and one whose day passes closes, the
                 rows under it following. The day block on it arrives the way every block
                 does, clipping open from its left edge, the rows of one arrival one stagger
                 step apart: counted from the first row the screen shows, or from the first
                 row the fold lets out, so a row arriving out of the fold never waits its
                 turn behind rows that were already there. Capped where the tiles' stagger
                 is. -->
            <div class="rows-divide" transition:disclose={panel} style:--row-index={Math.min(6, i < agenda.shown.length ? i : i - agenda.shown.length)}>
              <ListRow
                key={item.key}
                href={item.route}
                title={item.appointment?.title ?? label.title}
                subtitle={agendaLine(item)}
                data-agenda-item={item.kind}
                data-agenda-day={item.epochDay}
              >
                {#snippet leading()}
                  {@render dayBlock(item.epochDay, false)}
                {/snippet}
              </ListRow>
            </div>
          {/each}
        </ListCard>
        <!-- Keep the passed slot in its own list so it reads separately from
             the upcoming items. -->
        {#if agenda.passed}
          <!-- The one row that arrives and leaves on its own, when a slot's
               day passes or the dose is logged: it opens and closes its own
               height like every other row. -->
          <div transition:disclose={panel}>
            <ListCard role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.agenda)}>
              <ListRow
                key={agenda.passed.key}
                href={agenda.passed.route}
                title={passedSlotSentence(agenda.passed.epochDay, fullDay)}
                data-agenda-passed={agenda.passed.epochDay}
              >
                {#snippet leading()}
                  {@render dayBlock(agenda.passed!.epochDay, true)}
                {/snippet}
              </ListRow>
            </ListCard>
          </div>
        {/if}
        {#if agenda.folded.length > 0}
          <button
            type="button"
            class="home-fold press"
            data-home-agenda-fold
            aria-expanded={agendaExpanded}
            onclick={() => (agendaExpanded = !agendaExpanded)}
          >
            <span class="home-fold-mark" class:is-open={agendaExpanded} aria-hidden="true">
              <Icon name="chevronDown" size={16} />
            </span>
            <span class="home-fold-text">
              {#key agendaFoldLabel}<span transition:labelFade>{agendaFoldLabel}</span>{/key}
            </span>
          </button>
        {/if}
      </div>
    {/if}
  </ReadReserve>

  <!-- The log strip: the five faces, and now nothing else. It carried four icon squares as well - a dose, both tallies and
       a wear session - and every one of them was already a row of the
       quick-add fan sitting forty pixels below it, so the strip was a copy
       of the fan taking 260px of the first screen. The faces stay because
       a mood is the one write that makes today's entry and the habit a
       daily check-in has should not get worse; the heading says what they
       do rather than naming the strip. Disguise leaves it unchanged. -->
  <SectionHeading text={m.home_log_heading()}>
    {#snippet action()}
      <!-- One grid cell, so a later entry's time crosses the earlier one in
           place; the line is the heading's own, so nothing below moves. -->
      <span class="home-log-logged">
        {#if latestToday}
          {#key latestToday.timestamp}
            <a
              data-home-log-logged
              href={`/entry/${latestToday.id}`}
              aria-label={m.home_log_logged_open({ time: loggedTime })}
              transition:loggedFade|global
            >{m.home_log_logged({ time: loggedTime })}</a>
          {/key}
        {/if}
      </span>
    {/snippet}
  </SectionHeading>
  <div data-home-log {...roleAttrs(roleAt(activeFlag.roles, HOME_AREA_ROLE.log))}>
    <MoodChips value={latestToday?.mood ?? null} onPick={onQuickLog} />
  </div>

  <!-- The notices, below the strip. They used to sit between the agenda and the strip,
       which put them inside "Coming up" to the eye: rule 1 makes a heading name everything
       down to the next rule, so a person read their month as a dose and a nag about
       backups. Under no heading of their own, and with no coloured side border and no role
       - the flag colours the areas of the journal, and this is the app talking about
       itself.

       The second reserve holds all three notices and the rest of the tiles, between the log
       strip and the pinned rows. The backup notice is in it although it has no read of its
       own: it waits for the real preferences, which land when the journal opens, and drawn
       then it shoved the pinned rows 179px in the frame boot went ready. -->
  <ReadReserve ready={foldRevealed} estimate={reserveBelow} onrest={rememberBelow} data-home-reserve="below">
    {#if showRecoveryKeyNotice}
      <Notice
        icon="key"
        key="recovery-key-unfinished"
        title={recoveryKeyPresence.active ? m.rk_unfinished_replace_title() : m.rk_unfinished_make_title()}
        text={recoveryKeyPresence.active ? m.rk_unfinished_replace_body() : m.rk_unfinished_make_body()}
        action={{ label: m.rk_unfinished_open(), href: '/settings/recovery-key' }}
        aria-live="polite"
        data-recovery-key-notice=""
      />
    {/if}

    {#if showStorageNotice}
      <Notice
        icon="download"
        key="storage"
        title={safariInstallation ? m.storage_notice_safari_title() : m.storage_notice_title()}
        text={safariInstallation === 'ios'
          ? m.storage_notice_safari_ios_body()
          : safariInstallation === 'mac'
            ? m.storage_notice_safari_mac_body()
            : m.storage_notice_body()}
        action={{ label: m.backup_now(), href: '/settings/export' }}
        dismiss={{ label: m.dismiss(), onclick: () => Object.assign(prefs, storageNoticeDismissal(Date.now())) }}
        aria-live="polite"
        data-storage-notice=""
      />
    {/if}

    {#if showBackupNotice}
      <Notice
        icon="download"
        key="backup"
        title={backupNoticeState === 'first' ? m.backup_first_title() : m.backup_stale_title({ days: String(backupAge) })}
        text={m.backup_stale_body()}
        action={{ label: m.backup_now(), href: '/settings/export' }}
        dismiss={{ label: m.dismiss(), onclick: () => (prefs.backupNoticeDismissedAt = Date.now()) }}
        aria-live="polite"
        data-backup-notice=""
      />
    {/if}

    {#if showCrashNotice}
      <Notice
        icon="alert"
        key="crash"
        title={m.notice_crash_title()}
        action={{ label: m.notice_crash_open(), onclick: openCrashReport }}
        dismiss={{ label: m.dismiss(), onclick: clearLastCrash }}
        aria-live="polite"
        data-crash-notice=""
      />
    {/if}

    {#if showStockNotice && urgentDepletingStock && stockNoticeCopy}
      <Notice
        icon="alert"
        key="stock-low"
        title={stockNoticeCopy.title}
        text={stockNoticeCopy.body}
        action={{ label: m.notice_stock_manage(), href: '/care' }}
        dismiss={{
          label: m.notice_stock_dismiss_action(),
          onclick: () => {
            stockDismissSheetOpen = true;
          }
        }}
        aria-live="polite"
        data-stock-notice=""
      />
    {/if}

    <!-- The appointment debrief offer: in-app only, per the unprompted registry's admission
         rule (registry.ts) - nothing here schedules a notification. Offered once;
         dismissing or writing about it both stop it for good until a newer past appointment
         supersedes it (checklists.ts). No coloured side border and no role, the same
         reasoning the backup notice's own comment gives: this is the app naming an
         appointment the person recorded, not one of the journal's own coloured areas. -->
    {#if showDebriefOffer}
      <Notice
        icon="appointment"
        key="debrief-offer"
        title={m.debrief_offer_title()}
        action={{
          label: m.debrief_offer_write(),
          href: `/entry/new/today?debriefFor=${lastAppointmentId}`
        }}
        dismiss={{
          label: m.dismiss(),
          onclick: () => attempt(() => journal.checklists.setDebriefDismissed(lastAppointmentId!), m.write_failed())
        }}
        aria-live="polite"
        data-debrief-offer=""
      />
    {/if}

    <!-- The rest of the live tiles - the moment weight as a card, the dormant weight as a
         quiet list row. The today tier's own row leads the screen; this block never draws
         it.

         Two shapes rather than the three the grid as a whole has: a moment is a card in the
         two-up grid, and a dormant nudge is a line in a list with no action of its own -
         tapping it opens the screen the action lived on. They share one role, so they still
         read as one area of the screen (HOME_AREA_ROLE.liveTiles).

         Separation is an opaque surface and a line: box-shadow is banned in the kit and
         tested for. -->
    {#if noticeTiles.length > 0 || momentTiles.length > 0 || quietTiles.length > 0 || tileSplit.folded.length > 0}
      <div class="home-tiles" transition:collapse={panel}>
        <!-- The notice band: an offer with no reading, so no block of colour (DIRECTION rule
             3), and outside the cap so it never folds. The whole notice leads to the screen
             it offers; Notice's own collapse is its arrival and its leaving. -->
        {#each noticeTiles as tile (tile.key)}
          <Notice
            icon="lifebuoy"
            key={tile.tileKey}
            title={tile.title}
            text={tile.note}
            href={withEntryListReturn(tile.href, page.url)}
            dismiss={tile.dismiss}
            {...tile.attrs}
            data-live-notice={tile.key}
          />
        {/each}
        {@render tileRow(momentTiles, TILE_BLOCKS.find((block) => block.tier === 'moment')!)}

        <!-- The quiet weight. A dormant nudge keeps neither its action nor its
             dismiss: the whole line taps through to the screen its action
             opened anyway, and the fewest controls belong on the quietest
             thing. Its value goes with them - "40 days" is what the note
             already says. -->
        {#if quietTiles.length > 0}
          <ListCard role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.liveTiles)}>
            {#each quietTiles as tile (tile.key)}
              <ListRow
                key={tile.tileKey}
                href={withEntryListReturn(tile.href, page.url)}
                title={tile.title}
                subtitle={tile.note}
                {...tile.attrs}
                data-live-tile={tile.key}
              />
            {/each}
          </ListCard>
        {/if}

        <!-- The fold opens and closes its own height: a dismissal or a stopped wear session
             that promotes the last folded tile takes the fold with it, and unmounted bare
             it gave its 48px and the 8px above it back in one frame, pulling Pinned up 56px
             under a tile that was still dissolving. -->
        {#if tileSplit.folded.length > 0}
          <button
            type="button"
            class="home-fold press"
            transition:collapse={panel}
            data-home-tiles-fold
            aria-expanded={tilesExpanded}
            onclick={() => (tilesExpanded = !tilesExpanded)}
          >
            <span class="home-fold-mark" class:is-open={tilesExpanded} aria-hidden="true">
              <Icon name="chevronDown" size={16} />
            </span>
            <span class="home-fold-text">
              {#key tilesFoldLabel}<span transition:labelFade>{tilesFoldLabel}</span>{/key}
            </span>
          </button>
        {/if}
      </div>
    {/if}
  </ReadReserve>

  <!-- The pinned rows (ADR-0073): what the person put on their front page, in their order,
       each with its reading and the day of it or the line about what is behind it, off the
       same registry and the same line rule as the Transition door. A pin naming a hidden
       area resolves to nothing before it gets here.

       The block is here whether or not anything is pinned, which it was not before the last
       row of it is the way into the edit mode, and an empty arrangement that drew no
       heading would have left somebody who unpinned everything with no way back. With
       nothing pinned it is the one row, and that row asks for the first pin rather than
       repeating the heading. -->
  <div data-home-pinned bind:this={pinnedSection}>
    {#if editing}
      <div transition:collapse={panel} data-home-editing>
        {#if editorReadsReady && doorActive()}
          <TodayEditor
            {pinned}
            {reading}
            nowMs={liveTiles.nowMs}
            role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.pinned)}
            onDone={finishEditing}
          />
        {:else}
          <Skeleton variant="line" count={3} />
        {/if}
      </div>
    {:else}
      <div transition:collapse={panel}>
        <SectionHeading text={m.home_pinned_heading()} />
        <!-- The rows themselves wait for their four reads, in a reserve of
           their own. They used to draw at once with standing
           lines and swap in the real ones a frame after the
           reads answered: every line changed its words in one frame and
           the card lost 56px under the persona journal, the standing
           lines being the longer. -->
        <ReadReserve ready={pinnedReadsAgree} estimate={reservePinned} onrest={rememberPinned} data-home-reserve="pinned">
          <ListCard role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.pinned)}>
            {#each pinned as row (row.spec.key)}
              <!-- A row whose reading changes once it is drawn - after a
                   write somewhere - crosses its words rather than cutting
                   them, the More hub's own rule, and for its reason the
                   wear row's ticking line cuts. -->
              <div class="rows-divide" transition:disclose={panel}>
                <ListRow
                  key={row.spec.key}
                  icon={row.spec.icon}
                  title={hubRowTitle(row.spec.key)}
                  subtitle={hubRowLine(row.spec.key, row.line, today, liveTiles.nowMs)}
                  fadeSwap={row.spec.key !== 'wear'}
                  href={row.spec.href}
                  data-pinned-row={row.spec.key}
                  data-hub-line={row.line.kind}
                />
              </div>
            {/each}
            <!-- The way in, as the last row of the block. It is a
                 row rather than a control on the heading because it is the
                 next thing after the rows it edits, and it names the first
                 pin where there are none to arrange yet. -->
            <ListRow
              key="edit-today"
              icon="pencil"
              title={pinned.length > 0 ? m.home_pinned_edit() : m.home_pinned_edit_empty()}
              chevron={false}
              onclick={() => (editing = true)}
              data-edit-today
            />
          </ListCard>
        </ReadReserve>
      </div>
    {/if}
  </div>

  <!-- Getting started, until the journal has five entries in it or every
       task in it is done. It sits
       at the foot, under the log strip and the pinned rows: the first move
       is writing something, and this is what to do next, not what to do
       instead. With the agenda absent and no tile qualifying, it and the
       two above it are the whole of day one - no empty card, no
       placeholder grid, no skeleton.

       It takes the live tiles' stripe. Nothing else claims that colour
       while it is on screen - a journal this young has no tile qualifying -
       and both are the same kind of thing: somewhere on Home that asks to
       be acted on rather than read. -->
  {#if gettingStartedReady && !gettingStartedFinished}
    <!-- The handle rides the wrapper: ListCard takes a role and its children
         and nothing else, and widening a kit surface to pass one screen's
         walkthrough handle through would be the wrong file to change. -->
    <div transition:collapse={panel} data-getting-started>
      <SectionHeading text={m.home_start_title()} />
      <ListCard role={tileRoleAt(activeFlag.roles, HOME_AREA_ROLE.liveTiles)}>
        {#each startOffers ?? GETTING_STARTED as offer (offer.key)}
          {@const crossed = isCrossed(offer.key)}
          <!-- Both glyphs stay in the markup and cross on opacity and a
               scale, as the roadmap's tick does: one that was added and
               removed would be a yank in both directions. `more` has only
               the one, and is never done. The words "Done" are for a
               screen reader, because the strikethrough is only drawn. -->
          <ListRow
            key={offer.key}
            href={offer.href}
            title={offer.title()}
            subtitle={offer.sub?.()}
            data-done={crossed || undefined}
          >
            {#snippet leading()}
              <span class="kit-row-ico start-ico">
                <span class="start-glyph" class:start-glyph-away={crossed}><Icon name={offer.icon} size={22} /></span>
                {#if offer.key !== 'more'}
                  <span class="start-glyph start-check" class:start-check-shown={crossed}><Icon name="check" size={22} /></span>
                {/if}
                {#if crossed}<span class="visually-hidden">{m.home_start_done()}</span>{/if}
              </span>
            {/snippet}
          </ListRow>
        {/each}
      </ListCard>
    </div>
  {/if}

  {#if doorActive()}
  <Sheet
    open={letterDismissSheetOpen}
    title={m.tile_letter_dismiss_title()}
    onClose={() => (letterDismissSheetOpen = false)}
  >
    <div data-letter-dismiss-sheet>
      <SectionHeading text={m.tile_letter_dismiss_title()} />
      <div class="stack-3">
        <button
          class="btn btn-primary btn-block"
          data-letter-snooze
          onclick={() => {
            liveTiles.snooze('ready-letter');
            letterDismissSheetOpen = false;
            toast(m.reminder_snoozed_toast());
          }}
        >
          <span>{m.remind_in_24_hours()}</span>
        </button>
        <button
          class="btn btn-ghost btn-block"
          data-letter-dont-show
          onclick={() => {
            prefs.surfaceOverrides = withSurface(prefs.surfaceOverrides, 'ready-letter', false);
            letterDismissSheetOpen = false;
            toast(noticeTurnedOffToast());
          }}
        >
          <span>{m.tile_letter_dont_show_btn()}</span>
        </button>
      </div>
    </div>
  </Sheet>

  {#if showCrashNotice || crashSheetOpen}
    {#await import('#lib/components/ProblemReportSheet.svelte') then { default: ProblemReportSheet }}
      <ProblemReportSheet
        bind:open={crashSheetOpen}
        facts={crashReport?.facts ?? null}
        lastError={crashReport?.lastError}
        onUsed={clearLastCrash}
      />
    {/await}
  {/if}

  <Sheet
    open={stockDismissSheetOpen}
    title={m.notice_stock_dismiss_title()}
    onClose={() => (stockDismissSheetOpen = false)}
  >
    <div data-stock-dismiss-sheet>
      <SectionHeading text={m.notice_stock_dismiss_title()} />
      <div class="stack-3">
        <button
          class="btn btn-primary btn-block"
          data-stock-snooze
          onclick={() => {
            snoozeStockNotice(acknowledgementStore);
            isStockNoticeSnoozedState = true;
            stockDismissSheetOpen = false;
            toast(m.reminder_snoozed_toast());
          }}
        >
          <span>{m.remind_in_24_hours()}</span>
        </button>
        <button
          class="btn btn-ghost btn-block"
          data-stock-dont-show
          onclick={() => {
            prefs.surfaceOverrides = withSurface(prefs.surfaceOverrides, 'stock-notice', false);
            stockDismissSheetOpen = false;
            toast(noticeTurnedOffToast());
          }}
        >
          <span>{m.notice_stock_dont_show_btn()}</span>
        </button>
      </div>
    </div>
  </Sheet>
  {/if}
</div>

<style>
  /* The pinned block owns the 20px below it. Its reserve's list margin
     collapses into that space at rest, but the closing wrapper's clipping
     holds another 20px inside for the first painted frame. */
  [data-home-pinned] :global([data-home-reserve='pinned'] .kit-list) {
    margin-bottom: 0;
  }

  /* The header holds the field and its foot. The field bleeds, clips and
     paints. The header itself has no fill. */
  .home-header {
    position: relative;
  }
  /* The field bleeds sideways to the screen edge and restores the content
     inset with padding. This puts the sun at the field's top-right corner
     while keeping the wordmark aligned. Clip the sun to its quarter with
     overflow hidden. Keep the field below Android's status bar so the
     icons sit on the page colour.

     The height reserves the sun's 175px radius at the largest breathing
     scale, plus --space-7 beneath it. A reserve based on the resting radius
     would flatten the outer ring at its peak. flagSun.test.ts ties 175px
     to SUN_OUTER/2. Use the same --sun-breathe-scale token as the keyframe. */
  .home-field {
    position: relative; z-index: 1;
    display: flex; align-items: flex-end;
    /* The colour is the blind's, not this element's (components.css); what stays here is
       the box that measures it. */
    color: var(--field-ink);
    padding: var(--space-4) var(--space-5) var(--space-4);
    margin: calc(-1 * var(--field-bleed-top)) calc(-1 * var(--screen-inset)) 0;
    overflow: hidden;
    /* The same bottom corners every other field has (rule 7: "the bottom
       corners are the one radius; the top corners meet the window's edge
       and have none"). Home was the one door drawing them square, which
       nothing decided - and the blind's clip carries one radius for the
       whole app, so a square corner here would round for the length of a
       navigation and snap back at the end of it. */
    border-radius: 0 0 var(--r-block) var(--r-block);
    min-height: calc(175px * var(--sun-breathe-scale) + var(--space-7));
  }
  /* Use flat field ink and the door title's Outfit 800, 1.7rem to 48px.
     Both locales use the same wordmark.

     At 48px the wordmark is 242px wide and starts 149px below the sun's
     centre. The 350px sun breathes to 1.035, leaving a maximum horizontal
     reach of sqrt(181^2 - 149^2) = 103px at that height. At 390px this
     leaves 287px of width for the word. Below 360px, scale the sun to 0.82
     so its radius fits above the wordmark. Below 240px, use 0.6. */
  .home-hero {
    font-family: var(--font-display);
    font-size: clamp(1.7rem, 13cqw, 3rem);
    font-weight: var(--weight-display);
    line-height: 0.95;
    letter-spacing: -0.045em;
    color: inherit;
    margin: 0;
    min-width: 0;
  }
  /* Below 360px the sun draws at 0.82, below 240px (what 200% zoom leaves of
     a 390px phone) at 0.6 (rule 7). The field keeps its height in both, so
     the wordmark's place does not move; only the disc shrinks toward its
     corner. The old header reserved room for the full-size sun beside the
     hello line and collapsed that line to zero width at 195px; the foot
     below has no sun beside it and needs no reservation. */
  @container app (max-width: 359px) {
    .home-field { --sun-scale: 0.82; }
  }
  @container app (max-width: 239px) {
    .home-field { --sun-scale: 0.6; }
  }
  /* The foot: two lines of secondary text at 15/600 (rule 2) and the gear at
     the end of the first, on the page. 12 under the field, and the gear's
     48px box is pulled up by the 12px its 22px glyph sits inside, so the
     glyph sits on the hello line's first line rather than floating in the
     middle of the foot. Not pulled out: its hover and press square ends at
     the column's edge, level with the field and the tiles, and the glyph
     sits 13px inside it. */
  .home-foot {
    display: flex; align-items: flex-start; justify-content: space-between;
    gap: var(--space-3);
    padding-top: var(--space-3);
  }
  .home-foot-lines { flex: 1; min-width: 0; }
  .home-hello,
  .home-anchor,
  .home-count {
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    margin: 0;
  }
  .home-hello { color: var(--text); }
  /* The anchor line is history too, so it takes the count's shade. One grid
     cell for both spans of a crossing month, so the line keeps its height
     while the old count fades out over the new one. */
  .home-anchor {
    display: grid;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    text-wrap: balance;
  }
  .home-anchor > span { grid-area: 1 / 1; }
  /* The count line takes the greeting's own size and weight rather than a
     step of its own, one shade quieter: the foot reads as today, then
     history, and neither is a score. Tabular numerals so the figure does not
     shift width as it grows. */
  .home-count {
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    /* Balanced, so a wrapping line breaks after "since" rather than
       stranding the year on a line of its own. Ignored where it is not
       supported, which leaves the ordinary wrap. */
    text-wrap: balance;
  }
  .home-gear {
    position: relative;
    flex: none;
    color: var(--text-2);
    margin-top: calc(-1 * var(--space-3));
  }
  /* What changed's unread dot on the 22px gear's shoulder, as on the rail. */
  .home-gear :global(.unread-dot) {
    position: absolute;
    top: calc(50% - 13px);
    left: calc(50% + 8px);
  }
  /* On the web the field is a banner across the column with the one radius
     on all four corners (rule 7); the outline frame Home drew around itself
     on the web retires with it (screens.css), since the field is the
     column's top edge now. */
  @container app (min-width: 1024px) {
    .home-field { border-radius: var(--r-block); }
  }
  /* Use the same .screen > * spacing and .kit-heading as the other tabs. */

  /* Play the one-shot milestone confetti above the notice. Keep it out of
     flow so the resting layout stays put. Animate transform and opacity
     on 5x8px rectangles. */
  /* The milestone day's own band. The notice is a full-width card, so the
     pieces cross its top edge rather than a line of text, and the wrapper is
     only here to be the thing they are positioned against. */
  .home-celebrate {
    position: relative;
  }
  .home-cheer {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    /* Far enough down to cross the notice it is thrown over rather than stopping at its top
       edge. */
    height: 46px;
    pointer-events: none;
  }
  .home-cheer i {
    position: absolute;
    top: 0;
    left: var(--x);
    width: 5px;
    height: 8px;
    border-radius: 1px;
    /* The resting state, which is also where the animation ends: past the
       bottom of the band and invisible. Declared so the 1ms clamp has
       somewhere true to strand it (tests/node/ui/motion-system.test.ts). */
    opacity: 0;
    transform: translateY(46px) rotate(var(--r));
    animation: cheer-fall calc(var(--dur-authored) * 2) linear var(--d) both;
  }
  .home-cheer i:nth-child(3n) { background: var(--accent); }
  .home-cheer i:nth-child(3n + 1) { background: var(--accent-2); }
  .home-cheer i:nth-child(3n + 2) { background: color-mix(in oklab, var(--accent) 50%, var(--accent-2)); }
  /* Same single interval, for the same reason. This one is linear, so position
     and opacity both move steadily and tracking each other is all it takes. */
  @keyframes cheer-fall {
    0% { transform: translateY(-2px) rotate(0deg); opacity: 0; }
    12% { opacity: 1; }
    100% { transform: translateY(46px) rotate(var(--r)); opacity: 0; }
  }

  /* Substituted rather than clamped: at 1ms this is a flicker, and the
     notice underneath already names the milestone it stands for. */
  :global(html[data-a11y-motion='reduce']) .home-cheer i { animation: none; }
  @media (prefers-reduced-motion: reduce) {
    .home-cheer i { animation: none; }
  }

  /* The three weights, as three blocks of one area. They share the section's
     stripe, so what separates them is the seam between an opaque surface and
     the page rather than a shadow or a second colour - box-shadow is banned
     in the kit and tested for.

     Tighter between the blocks than Home's own rhythm between sections
     (--space-2 against --space-3): three weights of one thing sit closer
     together than two different things do. */
  /* Block flow with a margin between rather than a grid gap: a grid's gap goes in the frame
     the fold is removed, and no margin on the fold can take it back first. A margin can
     travel. */
  .home-tiles > :global(* + *) {
    margin-top: var(--space-2);
  }

  /* The fold. A row rather than a link, because it discloses in place and goes nowhere -
     overflow folds and never becomes a route, and a chevron pointing right would promise
     the opposite. It names what it holds so you can tell whether to open it.

     Full width and the touch floor tall: it is the control for everything the cap left out,
     and the floor applies to it like any other row. It was 44px under a comment calling
     that the floor. */
  .home-fold {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--touch-target);
    padding: var(--space-2) var(--space-3);
    background: transparent;
    /* The hairline is an inset shadow, not a border: a border keeps 2px of
       height that collapse cannot take, so a closing fold stopped at 2px
       and then vanished in one frame. */
    border: 0;
    box-shadow: inset 0 0 0 1px var(--outline);
    border-radius: var(--r-block);
    color: var(--text-2);
    font-size: var(--text-sm);
    text-align: left;
    cursor: pointer;
  }

  .home-fold:active {
    color: var(--text);
  }
  @media (hover: hover) {
    .home-fold:hover {
      color: var(--text);
    }
  }

  /* Tier 3, change within a screen: the mark turns to point at what it has
     opened. Substituted rather than clamped under reduced motion - the
     rotation is the state, so what it substitutes to is the rotated mark
     arriving at once rather than no rotation at all. */
  .home-fold-mark {
    display: inline-flex;
    transition: transform var(--dur-med) var(--ease-out);
  }

  .home-fold-mark.is-open {
    transform: rotate(180deg);
  }

  :global(html[data-a11y-motion='reduce']) .home-fold-mark { transition: none; }
  @media (prefers-reduced-motion: reduce) {
    .home-fold-mark { transition: none; }
  }

  /* The time today's latest mood was logged, secondary type on the log
     heading's line. */
  .home-log-logged {
    display: grid;
    justify-items: end;
    color: var(--text-2);
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }
  .home-log-logged > span,
  .home-log-logged > a {
    grid-area: 1 / 1;
    white-space: nowrap;
  }
  /* The line is a link now and looks like the line it was; the underline is the only sign.
     The touch floor is reached by a hit area that overhangs the text, so nothing moves. */
  .home-log-logged > a {
    position: relative;
    color: inherit;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 3px;
  }
  .home-log-logged > a::after {
    content: '';
    position: absolute;
    inset: 50% -8px auto;
    block-size: var(--touch-target);
    transform: translateY(-50%);
  }

  /* A grid of one cell, so the outgoing and incoming labels stand on the
     same spot while they cross and the button keeps its width. */
  .home-fold-text {
    display: grid;
    min-width: 0;
  }
  .home-fold-text > span {
    grid-area: 1 / 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* A row that is done: the check takes the icon's
     place, the title is struck through and steps back to the secondary ink.
     Everything crosses on --dur-fast, and all of it is opacity, transform
     or colour, so nothing changes size when a row crosses. The two glyphs
     share one grid cell inside the disc the kit draws. */
  .start-glyph {
    grid-area: 1 / 1;
    display: grid;
    transition:
      opacity var(--dur-fast) var(--ease-out),
      transform var(--dur-fast) var(--ease-out);
  }

  .start-glyph-away {
    opacity: 0;
    transform: scale(0.6);
  }

  .start-check {
    opacity: 0;
    transform: scale(0.6);
  }

  .start-check-shown {
    opacity: 1;
    transform: none;
  }

  /* The kit's title is a span inside .kit-row-title; it gets sized to the
     words so the line has something to travel across, scaleX from its left
     edge, the way the roadmap draws its own (.roadmap-strike-text). */
  div[data-getting-started] :global([data-done] .kit-row-title) {
    color: var(--text-2);
  }

  div[data-getting-started] :global(.kit-row-title > span) {
    position: relative;
    display: inline-block;
  }

  div[data-getting-started] :global(.kit-row-title > span::after) {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    height: 2px;
    background: currentColor;
    transform: scaleX(0);
    transform-origin: left;
    transition: transform var(--dur-fast) var(--ease-out);
  }

  div[data-getting-started] :global([data-done] .kit-row-title > span::after) {
    transform: scaleX(1);
  }

  /* The agenda's day block: 44 wide so a two-digit day at display weight
     has its own room, 48 tall to the row's floor. Small text on a fill,
     which palette-contrast.test.ts holds to 4.5:1 for every stripe of every
     flag under --role-fill-ink (the day bar's own case). The list is one
     block of the screen; the fold under it is that block's last row and
     sits 12 under the card rather than a full block away. */
  .home-agenda {
    display: grid;
    gap: var(--space-3);
  }
  .home-agenda-day {
    flex: 0 0 auto;
    width: 44px;
    height: var(--touch-target);
    display: grid;
    align-content: center;
    justify-items: center;
    gap: 1px;
    background: var(--role-draw);
    color: var(--role-fill-ink);
    border: 1px solid var(--outline);
    border-radius: var(--r-block);
    line-height: 1;
    /* A block arrives by clipping open from its left edge (rule 10): the
       kit's own keyframes, at this block's size, one --stagger-step per
       row of the arrival (--row-index, set by the list). The words beside
       it cut, as words do. Filled both ways so the 1ms clamp ends it where
       it rests; the -6px outset is the focus ring's, as on every block. */
    animation: kit-block-in var(--dur-slow) var(--ease-out) both;
    animation-delay: calc(var(--row-index, 0) * var(--stagger-step));
  }
  .home-agenda-wd {
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.02em;
  }
  .home-agenda-dn {
    font-family: var(--font-display);
    font-size: var(--text-xl);
    font-weight: var(--weight-display);
    letter-spacing: var(--display-track);
    font-variant-numeric: tabular-nums;
  }
  /* A slot that went by: the page's own ground with the block's edge and
     the text's ink, so it reads as the outline of a day rather than a day
     coming. */
  .home-agenda-day.is-passed {
    background: var(--bg);
    color: var(--text-2);
  }

</style>
