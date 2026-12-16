<script lang="ts">
  import PhotoViewer from '#lib/components/PhotoViewer.svelte';
  import SourceRecordHandoff from '#lib/components/SourceRecordHandoff.svelte';
  import { photoOwnerHref } from '#lib/data/photos/library.ts';
  import { withSourceReturn } from '#lib/navigation/sourceRecord.ts';
  /* journal.photoLibrary reads photos and video notes across all six
     tables. This screen browses them. Compare lives in Progress
     photos, where shots share a pose.

     Filter the same grid and selection through the query. narrow.ts
     moves surviving tiles. Video notes open the app player. */
  import { onMount, tick, untrack } from 'svelte';
  import { crossfade } from '#lib/motion/reveal.ts';
  import { page } from '$app/state';
  import { replaceRoute } from '#lib/navigation/smart-back.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { writer } from '#lib/stores/attempt.svelte.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { journal, liveList } from '#lib/data/live/journal.svelte.ts';
  import { fmtDay, photoCaptionDate } from '#lib/data/dates.ts';
  import type { Journal } from '#lib/data/journal/journal.ts';
  import { dateInputValueFromEpochDay, epochDayFromDateInputValueOrToday, todayEpochDay } from '#lib/data/epochDay.ts';
  import type { NormalizedPhoto } from '#lib/data/journal/photos.ts';
  import { claimPendingPhotos, pickPhotos } from '#lib/stores/photoPicking.ts';
  import { readPhoto } from '#lib/stores/photoFiles.ts';
  import { deliverBlobs } from '#lib/data/archive/deliver.ts';
  import { whenHeld } from '#lib/stores/pendingPick.ts';
  import {
    chipsFor,
    deleteFromOwner,
    libraryDeletable,
    narrowTo,
    shareFileNames,
    starPlan,
    photoChipFromQuery,
    yearMarks,
    type LibraryPhoto,
    type PhotoChip
  } from '#lib/data/photos/library.ts';
  import { photoSourceLabel } from '#lib/data/vocabulary/photoLibraryLabels.ts';
  import Icon from '#lib/components/Icon.svelte';
  import PhotoChipRow from '#lib/components/PhotoChipRow.svelte';
  import PhotoThumb from '#lib/components/PhotoThumb.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import VideoNotePlayer from '#lib/components/VideoNotePlayer.svelte';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import { measureCells, measureFollowers, pinnedOut, tileIn, travelCells, travelFollowers } from '#lib/motion/narrow.ts';
  import { crossfadeDuration, isReducedMotion, motionDuration, scrollBehavior } from '#lib/motion/tokens.ts';
  import type { CellBox } from '#lib/motion/regroup.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import HoldSelectBar from '#lib/components/HoldSelectBar.svelte';
  import { checkIn, holdSelection } from '#lib/components/kit/holdSelect.svelte.ts';
  import { batchesFor, nextCount, remainingCount, shownCount } from '#lib/components/kit/batchedList.ts';
  import { rememberBatches, restoredBatches } from '#lib/navigation/scroll-region.ts';

  /* One query over six tables, already dated and ordered by the journal
     (photoLibrary.ts). Thumbnails only - PhotoThumb never decodes a full
     photo to draw a 104px tile. */
  let libraryQuery = liveList((j) => j.photoLibrary.inJournal());
  let library = $derived(libraryQuery.rows);

  /** Which chip the query names, falling back to the whole library both
      for an unknown value and for a chip this journal has nothing behind:
      a link to `?source=tryouts` written before the last tryout photograph
      was deleted opens on everything rather than on an empty grid with no
      chip to leave it by. */
  const SOURCE_PARAM = 'source';
  let chips = $derived(chipsFor(library));
  let requested = $derived(photoChipFromQuery(page.url.searchParams.get(SOURCE_PARAM)));
  let chip = $derived(chips.includes(requested) ? requested : 'everything');
  let shown = $derived(narrowTo(library, chip));
  let marks = $derived(yearMarks(shown));

  let viewingId = $derived(page.url.searchParams.get('photo'));
  let viewing = $derived(library.find((photo) => photo.id === viewingId) ?? null);
  let playing = $derived(viewing?.source === 'video' ? viewing : null);
  let ownerHref = $derived(viewing ? withSourceReturn(photoOwnerHref(viewing), page.url) : undefined);

  function viewPhoto(id: string | null) {
    const url = new URL(page.url.href);
    if (id) url.searchParams.set('photo', id);
    else url.searchParams.delete('photo');
    void replaceRoute(url, { reset: false });
  }

  let gridEl = $state<HTMLElement>();

  /* Holding a photograph picks photographs to delete, the same hold as on
     Progress photos (holdSelect.svelte.ts). Each goes through the area
     that owns it (library.ts, deleteFromOwner); a video note is left out,
     since only its entry deletes one. */
  const held = holdSelection();
  let screenEl = $state<HTMLElement>();
  async function removeHeld(j: Journal, ids: string[]) {
    for (const id of ids) {
      const photo = library.find((p) => p.id === id);
      if (photo) await deleteFromOwner(j, photo);
    }
  }

  /* Star and share work on the same picks. Both read the photographs back from the library
     rather than trusting the ids: a pick can outlive the row it named. */
  const picked = (ids: string[]) => ids.flatMap((id) => library.find((p) => p.id === id) ?? []);
  /* Starring changes what the grid shows when the Starred chip is up, and may add or take
     away the chip itself. The rows arrive from the live read rather than from the press, so
     the cells are measured before the write and walked once `shown` has changed, the way
     StarredPhotoGrid does it for its own unstar. */
  let beforeStar: { cells: CellBox[]; followers: Map<HTMLElement, number> } | null = null;
  /* How long a tile arriving because of a star waits for the walking tiles to land. */
  let tileDelay = $state(0);
  const starHeld = {
    plan: (ids: string[]) => starPlan(picked(ids)),
    async write(ids: string[], starred: boolean) {
      tileDelay = isReducedMotion() ? 0 : motionDuration('--dur-med');
      setTimeout(() => (tileDelay = 0), 1500);
      beforeStar = {
        cells: measureCells(gridEl, 'data-photo-key'),
        followers: measureFollowers(screenEl)
      };
      try {
        await journal.photos.setStarredMany(ids, starred);
      } catch (error) {
        beforeStar = null;
        throw error;
      }
    }
  };
  $effect(() => {
    void shown;
    void chips;
    if (!beforeStar) return;
    const measured = beforeStar;
    beforeStar = null;
    /* Nothing travels under reduced motion, so a layout that moved would change place in one
       frame. The moved grid, count and links dip and fade back in at their new places instead. */
    if (isReducedMotion()) {
      const after = new Map(measureCells(gridEl, 'data-photo-key').map((cell) => [cell.key, cell]));
      const moved = measured.cells.some((cell) => {
        const now = after.get(cell.key);
        return now && (Math.abs(now.top - cell.top) > 1 || Math.abs(now.left - cell.left) > 1);
      });
      if (moved) {
        for (const node of [gridEl, ...measured.followers.keys()]) {
          node?.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: crossfadeDuration(), easing: 'linear' });
        }
      }
      return;
    }
    requestAnimationFrame(() => {
      travelCells(measured.cells, gridEl, 'data-photo-key');
      travelFollowers(measured.followers);
    });
  });
  async function shareHeld(ids: string[]) {
    const photos = picked(ids);
    const names = shareFileNames(photos);
    const files = [];
    for (const [i, photo] of photos.entries()) {
      const bytes = await readPhoto(photo.fileName);
      if (!bytes) throw new Error(`photo file is gone: ${photo.id}`);
      files.push({ fileName: names[i], blob: new Blob([bytes as BlobPart], { type: 'image/jpeg' }) });
    }
    return deliverBlobs(files);
  }

  /* Batches of the grid rendered into the DOM, so a journal with thousands of photos paints
     as fast as one with a few hundred (this ticket). The same arithmetic and
     remembered-count store the dose log's BatchedList uses (batchedList.ts,
     scroll-region.ts) - inlined here rather than wrapped in that component, because
     BatchedList wraps its rows in ListCard, a bordered list surface with a row hairline,
     and this screen is a CSS grid of square tiles. What is bounded is the DOM alone:
     `library` and `shown` stay full reads, so the source chips (chipsFor, over `library`)
     keep seeing every photo regardless of what the grid has painted. */
  const photosPath = page.url.pathname;
  let batches = $state(restoredBatches(photosPath, 'photos'));
  let rendered = $derived(shown.slice(0, shownCount(batches, shown.length)));
  let remaining = $derived(remainingCount(batches, shown.length));
  let moreLabel = $derived(m.list_more({ count: nextCount(batches, shown.length) }));

  function growGrid() {
    if (remaining === 0) return;
    batches += 1;
    rememberBatches(photosPath, 'photos', batches);
  }

  let gridSentinel = $state<HTMLElement>();
  $effect(() => {
    if (!gridSentinel || remaining === 0) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const root = gridSentinel.closest<HTMLElement>('[data-app-scroll-region]');
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) growGrid();
      },
      { root, rootMargin: '50%' }
    );
    observer.observe(gridSentinel);
    return () => observer.disconnect();
  });

  /* Whether the grid has been painted once. A tile that comes with the grid
     gets no entrance of its own, because the skeleton is already fading out
     over it (ReadGate, tests/node/ui/feature-screens.test.ts); a tile that arrives
     afterwards - a chip widening, a photograph added while this screen is
     open - fades in. The effect runs after the flush that created those
     first tiles, so they read false and everything later reads true. */
  let painted = $state(false);
  $effect(() => {
    if (gridEl) painted = true;
  });

  /** Narrowing by a chip, as one move rather than a repaint: measure where
      the tiles stand, change the query, then walk the survivors back to
      their old positions and release them (motion/narrow.ts). The
      tiles the chip drops leave the flow in the same frame, so the grid
      rewraps once instead of twice. */
  /* The count's new number fading in. Only a change plays it: the {#key}
     is created with the grid, so the screen's own arrival gets no second
     entrance (feature-screens.test.ts). */
  const countIn = (node: Element) => crossfade(node, undefined, { direction: 'in' });

  async function pickChip(next: PhotoChip) {
    /* A chip narrows the grid, and a pick that the grid no longer shows
       would be deleted unseen. */
    held.clear();
    const before = measureCells(gridEl, 'data-photo-key');
    const followers = measureFollowers(gridEl?.closest<HTMLElement>('.screen') ?? undefined);
    const url = new URL(page.url.href);
    if (next === 'everything') url.searchParams.delete(SOURCE_PARAM);
    else url.searchParams.set(SOURCE_PARAM, next);
    /* A navigation and not `replaceState`: shallow routing updates `history`
       and `page.state` and never `page.url` (kit's own client.js), so a chip
       read out of the query would never see its own write. A same-route
       navigation keeps this component and its selection, and `replaceRoute`
       is how the app replaces an entry rather than pushing one - it tells
       the back-depth count what SvelteKit cannot (smart-back.ts), so a chip
       press does not leave a screen behind for back to walk into. The scroll
       and the focus stay where the finger left them. */
    await replaceRoute(url, { reset: false });
    await tick();
    /* The keyed grid finishes its query update after navigation resolves.
       Measure its new boxes in the next frame, before that frame paints. */
    requestAnimationFrame(() => {
      travelCells(before, gridEl, 'data-photo-key');
      travelFollowers(followers);
    });
  }

  /* The scrubber appears once the grid is taller than the screen, which is the point at
     which scrolling to a year stops being something a thumb can do. Measured rather than
     counted: how many thumbnails a screen holds depends on the width, the text size and
     whether the grid is narrowed. */
  let gridTall = $state(false);
  $effect(() => {
    const grid = gridEl;
    if (!grid || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      gridTall = grid.getBoundingClientRect().height > window.innerHeight;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  });

  /* The rail shows while the page is moving and for a moment after, and fades away at rest
     (release): standing over the grid's last column all the time, its pills covered x 313
     to 360 of every third photograph at 390px. A scrubber that answers a scroll is the
     shape the photo apps use, and it is the scroll the rail is for - the ticket's own rule
     above only offers it once the grid outgrows a screen. Hover and keyboard focus hold it
     (CSS, :hover and :focus-within), so a mouse on its way to a year and a Tab through them
     never chase a fading target. */
  const RAIL_REST_MS = 1500;
  let railAwake = $state(false);
  $effect(() => {
    if (!gridTall) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      railAwake = true;
      clearTimeout(timer);
      timer = setTimeout(() => (railAwake = false), RAIL_REST_MS);
    };
    document.addEventListener('scroll', wake, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', wake, { capture: true });
      clearTimeout(timer);
    };
  });

  /* A year the scrubber names can sit past what the grid has painted, so
     the jump grows the batch that holds it before scrolling - the same
     expansion BatchedList gives a deep link (batchedList.ts, batchesFor). */
  async function jumpToPhoto(id: string, block: ScrollLogicalPosition) {
    const index = shown.findIndex((photo) => photo.id === id);
    if (index >= 0) {
      const needed = batchesFor(index);
      if (needed > batches) batches = needed;
    }
    await tick();
    gridEl?.querySelector(`[data-photo-key="${id}"]`)?.scrollIntoView({ behavior: scrollBehavior(), block });
  }
  const jumpToYear = (id: string) => jumpToPhoto(id, 'start');

  /* Editing a single photo's day (ADR-0008/0015): every photo this app can normalize has
     had its capture date stripped on import, so this is the only place after the fact to
     say when one is really from - Persona 1's shoebox print, dated to 1994 rather than to
     the day it was scanned in. Held by id rather than by the photo object itself: the list
     is a live query, and re-opening the sheet after a write should read the row it just
     changed rather than a stale copy of it.

     Offered on an entry's and a milestone's photographs alone, because `epoch_day_override`
     is a column the `photo` table alone has: the other five tables date a row from the
     record it belongs to, and a photograph dated to its hair-removal session has no day of
     its own to override. */
  let dayEditorId = $state<string | null>(null);
  let dayEditorValue = $state('');

  const datedByItsOwner = (photo: LibraryPhoto) => photo.source === 'entry' || photo.source === 'milestone';

  function openDayEditor(photo: LibraryPhoto) {
    dayEditorId = photo.id;
    dayEditorValue = dateInputValueFromEpochDay(photo.epochDay);
  }

  const dayWrite = writer();
  async function saveDayEditor() {
    const id = dayEditorId;
    if (!id) return;
    const day = epochDayFromDateInputValueOrToday(dayEditorValue);
    if (!(await dayWrite.run(() => journal.photos.setEpochDayOverride(id, day), m.write_failed()))) return;
    dayEditorId = null;
    toast(m.saved(), { kind: 'record-saved' });
  }

  /* Adding photos with no entry being written: a print scanned years later, or a folder
     of old phone pictures. Normalizing strips the date a file carried (ADR-0015), so the
     one question is which day they belong to, asked once for the whole pick. The journal
     puts them on that day's last entry or on one made to hold them (addPhotosToDay). */
  let picking = $state(false);
  let adding = $state<NormalizedPhoto[] | null>(null);
  let addDay = $state('');
  /* Read at each use: a screen left open past midnight must not offer yesterday as the
     latest day. */
  const today = () => dateInputValueFromEpochDay(todayEpochDay());

  function askDay(photos: NormalizedPhoto[]) {
    if (!photos.length || !active) return;
    addDay = today();
    adding = photos;
  }

  async function startAdd() {
    if (picking || adding) return;
    picking = true;
    try {
      askDay(await pickPhotos(undefined, 'photos'));
    } finally {
      picking = false;
    }
  }

  const addWrite = writer();
  async function saveAdd() {
    const photos = adding;
    // A cleared field has no day to give, and falling back to today would misdate old photos.
    if (!photos || !addDay) return;
    const day = epochDayFromDateInputValueOrToday(addDay);
    let added: string[] = [];
    const save = async () => {
      added = (await journal.entries.addPhotosToDay(day, photos)).photoIds;
    };
    if (!(await addWrite.run(save, m.write_failed()))) return;
    adding = null;
    justAdded = added[0] ?? null;
    toast(m.saved(), { kind: 'record-saved' });
  }

  /* The grid goes to the first photo just added, which for an old one is far from where
     the screen stood. It waits for the library's own read to hold the row, and widens a
     narrowed grid first: an entry's photo is under no chip but Everything. */
  let justAdded = $state<string | null>(null);
  $effect(() => {
    const id = justAdded;
    if (!id || !library.some((photo) => photo.id === id)) return;
    untrack(() => {
      justAdded = null;
      void (async () => {
        if (!shown.some((photo) => photo.id === id)) await pickChip('everything');
        await tick();
        await jumpToPhoto(id, 'center');
      })();
    });
  });

  /* A pick that came back while the app was locked is asked for its day once the journal
     is open again, the same as one that returned to an open screen. Photos shared from
     another app wait the same way, and can arrive while this screen is already open. */
  let active = true;
  const claim = () => void claimPendingPhotos('photos', () => active && !adding).then(askDay);
  onMount(() => {
    const stop = whenHeld(claim);
    return () => {
      active = false;
      stop();
    };
  });
  // Also each time the Add sheet closes: a share that arrived over it waits for that.
  $effect(() => {
    if (adding === null) untrack(claim);
  });

  const cellDate = (photo: LibraryPhoto) =>
    fmtDay(photo.epochDay, { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<div class="screen" bind:this={screenEl}>
    <ScreenHeader title={m.photos_label()} back="/more">
      {#snippet actions()}
        <button
          class="icon-btn press"
          data-add
          aria-label={m.ph_add()}
          disabled={picking || adding !== null}
          aria-busy={picking}
          onclick={startAdd}
        >
          <Icon name="plus" size={22} />
        </button>
      {/snippet}
    </ScreenHeader>
    <ReadGate read={libraryQuery} variant="block" count={2}>
      {#snippet rows()}
        <PhotoChipRow {chips} {chip} onPick={pickChip} />
        <!-- The number changes with a chip, so it crossfades rather than swapping in the
             frame of the press. -->
        <div class="photo-count-row" data-narrow-follow>
          <p class="photo-count" data-photo-count>
            {#key shown.length}<span in:countIn out:crossfade>{m.ph_count({ count: shown.length })}</span>{/key}
          </p>
          <button
            class="btn-ghost select-start press"
            data-hold-select-start
            aria-label={m.photos_select_start_aria()}
            inert={held.active}
            onclick={() => held.start(gridEl)}
          >{m.photos_select_start()}</button>
        </div>
        <div class="photo-library">
          <div class="photo-grid" class:is-picking={held.active} bind:this={gridEl}>
            {#each rendered as p (p.id)}
              <div class="photo-cell-wrap" data-photo-key={p.id} data-photo-source={p.source} in:tileIn={{ when: painted, delay: tileDelay }} out:pinnedOut>
                {#if p.source === 'video'}
                  <!-- A note plays rather than being picked, and its tile
                       draws no still: the bytes are up to 10MiB apiece
                       (videoNotes/limits.ts) and decoding one per tile to
                       show a frame nobody asked for is the cost the
                       thumbnail pipeline exists to avoid. The glyph is the
                       affordance; the note itself opens in the app's own
                       player. -->
                  <button
                    class="photo-cell"
                    data-photo-video={p.id}
                    data-photo-view={p.id}
                    aria-label={m.ph_video_open({ date: cellDate(p) })}
                    aria-disabled={held.active ? 'true' : undefined}
                    onclick={() => viewPhoto(p.id)}
                    {@attach held.cell(p.id, false)}
                  >
                    <span class="photo-thumb photo-video-thumb">
                      <Icon name="play" size={26} />
                      <span class="photo-label">{photoSourceLabel(p.source)}</span>
                    </span>
                    <span class="photo-date">{photoCaptionDate(p.epochDay)}</span>
                  </button>
                {:else}
                  <div class="photo-cell-controls">
                  <button
                    class="photo-cell"
                    data-photo-cell
                    data-photo-view={p.id}
                    class:is-selected={held.has(p.id)}
                    aria-pressed={held.active ? held.has(p.id) : undefined}
                    aria-label={m.ph_cell_aria_sourced({ source: photoSourceLabel(p.source), date: cellDate(p) })}
                    onclick={() => viewPhoto(p.id)}
                    {@attach held.cell(p.id, libraryDeletable(p))}
                  >
                    <PhotoThumb photo={p} size={104} label={photoSourceLabel(p.source)} />
                    <span class="photo-date">{photoCaptionDate(p.epochDay)}</span>
                    {#if held.has(p.id)}<span class="photo-check" transition:checkIn><Icon name="check" size={14} /></span>{/if}
                  </button>
                  {#if datedByItsOwner(p)}
                    <button class="photo-edit-day" data-photo-edit-day aria-label={m.ph_edit_day()} inert={held.active} onclick={() => openDayEditor(p)}>
                      <Icon name="calendar" size={14} />
                    </button>
                  {/if}
                  </div>
                {/if}
              </div>
            {/each}
          </div>

          <!-- What the scroll is watched for, growing the grid a batch at a
               time (BatchedList's own sentinel, batchedList.ts). Empty and
               hidden: it is a position in the layout, not content. -->
          <div class="photo-grid-edge" bind:this={gridSentinel} aria-hidden="true"></div>
          {#if remaining > 0}
            <button class="btn btn-soft press photo-grid-more" data-photo-grid-more data-narrow-follow onclick={growGrid}>
              <span>{moreLabel}</span>
            </button>
          {/if}

          {#if gridTall && marks.length}
            <div class="photo-years" class:is-awake={railAwake} data-photo-years>
              <div class="photo-years-inner" role="group" aria-label={m.ph_years_label()}>
                {#each marks as mark (mark.year)}
                  <button
                    class="photo-year"
                    data-photo-year={mark.year}
                    aria-label={m.ph_year_jump({ year: mark.year })}
                    onclick={() => jumpToYear(mark.id)}
                  >
                    {mark.year}
                  </button>
                {/each}
              </div>
            </div>
          {/if}
        </div>
        <div data-narrow-follow>
          <a class="btn btn-soft press" href="/media/photos/export" data-journey-export>
            <Icon name="image" size={20} /><span>{m.pj_open()}</span>
          </a>
        </div>
      {/snippet}
      {#snippet empty()}
        <Notice
          icon="image"
          key="photos-empty"
          role={roleAt(activeFlag.roles, 0)}
          title={m.no_photos_title()}
          text={m.ph_empty_body()}
          action={{ label: m.ph_add(), onclick: startAdd, primary: true }}
        />
      {/snippet}
    </ReadGate>

  <HoldSelectBar selection={held} scope={screenEl} remove={removeHeld} star={starHeld} share={shareHeld} />

  <SourceRecordHandoff id={viewingId} ready={!libraryQuery.loading && !libraryQuery.failed} found={!!viewing} />
  <PhotoViewer caption={viewing ? `${photoSourceLabel(viewing.source)}, ${cellDate(viewing)}` : undefined} photo={viewing?.source !== 'video' ? viewing : null} {ownerHref} onClose={() => viewPhoto(null)} />

  <Sheet open={playing !== null} title={m.ph_video_title()} onClose={() => viewPhoto(null)}>
    {#if playing}
      <h3>{m.ph_video_title()}</h3>
      <VideoNotePlayer fileName={playing.fileName} />
      <a class="btn btn-soft press" data-photo-owner href={ownerHref}>{m.photo_open_owner()}</a>
    {/if}
  </Sheet>

  <Sheet busy={addWrite.busy} open={adding !== null} title={m.ph_add()} onClose={() => (adding = null)}>
    {#if adding}
      <h3>{adding.length === 1 ? m.photo_day_prompt_title() : m.ph_add_day_title_several()}</h3>
      <p class="muted small" style="margin-bottom:var(--space-4)">{m.ph_add_day_hint()}</p>
      <Field label={m.day_label()} id="photos-add-day">
        {#snippet children(id)}
          <DatePicker name="photos-add-day" bind:value={addDay} max={today()} {id} />
        {/snippet}
      </Field>
      <button class="btn btn-primary press" data-photos-add-save disabled={addWrite.busy || !addDay} onclick={saveAdd}>
        <span>{m.save()}</span>
      </button>
    {/if}
  </Sheet>

  <Sheet busy={dayWrite.busy} open={dayEditorId !== null} title={m.photo_day_edit_title()} onClose={() => (dayEditorId = null)}>
    {#if dayEditorId !== null}
      <h3>{m.photo_day_edit_title()}</h3>
      <p class="muted small" style="margin-bottom:var(--space-4)">{m.photo_day_edit_hint()}</p>
      <Field label={m.day_label()} id="photo-day-edit">
        {#snippet children(id)}
          <DatePicker name="photo-day-edit" bind:value={dayEditorValue} {id} />
        {/snippet}
      </Field>
      <button class="btn btn-primary press" data-photo-day-edit-save disabled={dayWrite.busy} onclick={saveDayEditor}>
        <span>{m.save()}</span>
      </button>
    {/if}
  </Sheet>
</div>

<style>
  /* Put the day edit on the photo's top-left corner, clear of its date caption.
     Use a full touch target with a smaller visible disc. Keep it a sibling of
     .photo-cell so export can keep using that class for its own button. */
  .photo-cell-controls { position: relative; }
  /* While picking, the day button steps back (a tap there would open a
     sheet over the picking) and a video note's tile dims, since a note is
     deleted in its entry and not here. Both fade: picking starts in the
     frame of a hold, and nothing on the grid jumps with it. */
  .photo-edit-day, .photo-grid :global([data-photo-video]) {
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .photo-grid.is-picking .photo-edit-day { opacity: 0; }
  .photo-grid.is-picking :global([data-photo-video]) { opacity: 0.4; }
  .photo-edit-day {
    position: absolute; top: -8px; left: -8px;
    width: var(--touch-target); height: var(--touch-target);
    border: none; cursor: pointer; background: none; color: var(--text);
    display: flex; align-items: center; justify-content: center;
  }
  .photo-edit-day :global(.icon) { position: relative; }
  .photo-edit-day::before {
    content: '';
    position: absolute; inset: 0; margin: auto;
    width: 22px; height: 22px; border-radius: 50%;
    /* The same disc as .starred-photo-unstar::before in screens.css, and
       the same trade: an edge rather than the app's second elevation. */
    background: var(--surface); border: 1px solid var(--outline);
  }

  /* The year rail, over the grid rather than beside it. Beside it was the
     first shape and it cost a column: the rail plus its gap is about 48px,
     which at 390px takes `repeat(auto-fill, minmax(104px, 1fr))` from three
     tracks to two. So the rail is taken out of the flow and sits in the
     screen's own side padding - the scrubber's usual place in a photo grid,
     and the reference this came from (corner, Mobbin).

     Sticky inside an absolutely positioned full-height box: the box gives
     the rail the grid's own top and bottom to stick between, so it arrives
     with the grid and leaves with it rather than riding the whole screen. */
  .photo-library { position: relative; }

  /* The gap the grid and the card below it would have had as siblings of the screen
     (screens.css's own .screen-part rhythm), now that this control sits between them
     instead. */
  .photo-grid-more { margin-top: var(--space-3); }

  /* In the screen's own right gutter (.screen's --space-5), not over the grid: a 47px pill
     at the grid's edge covered x 313 to 360 of every third photograph while it was showing.
     So the rail is a thin scrubber the width of the gutter, its years set on their side. */
  .photo-years {
    position: absolute;
    top: 0; bottom: 0;
    right: calc(-1 * var(--space-5));
    width: var(--space-5);
    pointer-events: none;
  }
  /* At rest the rail is not there to be seen or pressed (no pointer
     events, inherited from .photo-years); it fades in on a scroll and out
     again when the scroll has stopped. Hover and focus keep it, so the
     target someone is reaching for stays put. */
  .photo-years-inner {
    position: sticky; top: var(--space-4);
    display: flex; flex-direction: column; align-items: center; gap: var(--space-1);
    opacity: 0;
    transition: opacity var(--dur-med) var(--ease-out);
  }
  /* Still in the tab order at rest (opacity, never visibility), so focus
     reaching a year is what brings the rail back for a keyboard. */
  .photo-years.is-awake .photo-years-inner,
  .photo-years-inner:focus-within {
    opacity: 1;
    pointer-events: auto;
  }
  @media (hover: hover) {
    .photo-years-inner:hover {
      opacity: 1;
      pointer-events: auto;
    }
  }
  /* A year stands on a photograph, so it carries its own surface the way
     every other control that does already has to (.photo-edit-day above,
     .starred-photo-unstar in screens.css): an edge and a fill, never a
     shadow and never a tint of the picture underneath. */
  .photo-year {
    position: relative;
    width: 18px;
    padding: var(--space-2) 0;
    border: 1px solid var(--outline); border-radius: var(--radius-pill);
    background: var(--surface); cursor: pointer;
    font-size: var(--text-xs); font-variant-numeric: tabular-nums;
    line-height: 1;
    writing-mode: vertical-rl;
    color: var(--text-2);
    transition: color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
  }
  /* The drawn tab is 18px; the target is the 48px floor, reaching left over the grid's
     edge. Only a target, never paint, and only while the rail is awake: at rest the rail
     takes no pointer at all. The insets count from inside the tab's 1px border, so the
     right one takes the border in and the left one starts 17px in: measured from the
     border's outside edge they left a 47px target. */
  .photo-year::after { content: ''; position: absolute; inset: -2px -1px -2px calc(17px - var(--touch-target)); }
  @media (hover: hover) {
    .photo-year:hover { color: var(--text); border-color: var(--accent-border); }
  }

  /* A video note's tile. Flat rather than the hue a photograph's
     placeholder takes (PhotoThumb.svelte), because this one is not a
     photograph waiting to load: it is what a video note looks like. */
  .photo-video-thumb {
    background: var(--surface-2);
    color: var(--text-2);
    width: 100%;
    aspect-ratio: 1;
  }
  .photo-count {
    font-size: var(--text-sm);
    color: var(--text);
    margin: 0;
  }
  /* The count and Select on one line; the gap under it clears Select's
     touch area off the first row of tiles. */
  .photo-count-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }
</style>
