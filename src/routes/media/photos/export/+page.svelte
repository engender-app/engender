<script lang="ts">
  /* The progress-photo journey export, on the surface kit.

     Three cards became three named areas. Each of them held one control
     and a line of hint under a `.row-title` borrowed from a list row, so
     the screen read as three boxes of settings rather than as a range, a
     choice and a result - and the preview, which is the only thing on the
     screen worth looking at, was boxed at the same weight as the two
     controls above it. It sits on the page now at the width of the screen,
     which is also the width the collage was made at. */
  import { scrollBehavior } from '#lib/motion/tokens.ts';
  import { tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { replaceRoute } from '#lib/navigation/smart-back.ts';
  import { m } from '#lib/paraglide/messages.js';
  import DatePicker from '#lib/components/DatePicker.svelte';
  import { liveList, type LiveList } from '#lib/data/live/journal.svelte.ts';
  import { poseLabel } from '#lib/data/vocabulary/poseLabels.ts';
  import { fmtDay, photoCaptionDate } from '#lib/data/dates.ts';
  import {
    customInclusiveRange,
    dateInputValueFromEpochDay,
    dayRangeEndMin,
    dayRangeStartMax,
    epochDayFromDateInputValue
  } from '#lib/data/epochDay.ts';
  import {
    journeyFileName,
    journeyRangeBounds,
    journeySelection,
    timelapseDurationMs,
    type JourneyOutput
  } from '#lib/data/photos/journey.ts';
  import {
    recordTimelapse,
    renderCollage,
    timelapseSupported,
    JOURNEY_SURROUND,
    type JourneyFrame
  } from '#lib/data/photos/journey-render.ts';
  import {
    chipsFor,
    narrowTo,
    photoChipFromQuery,
    type PhotoChip
  } from '#lib/data/photos/library.ts';
  import { photoSourceLabel } from '#lib/data/vocabulary/photoLibraryLabels.ts';
  import { measureCells, pinnedOut, tileIn, travelCells } from '#lib/motion/narrow.ts';
  import { crossfade, discloseSoft } from '#lib/motion/reveal.ts';
  import Progress from '#lib/components/Progress.svelte';
  import { createProgress } from '#lib/components/progress.svelte.ts';
  import { deliverBlob } from '#lib/data/archive/deliver.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { readPhoto } from '#lib/stores/photoFiles.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import Icon from '#lib/components/Icon.svelte';
  import VideoNotePlayer from '#lib/components/VideoNotePlayer.svelte';
  import PhotoChipRow from '#lib/components/PhotoChipRow.svelte';
  import PhotoThumb from '#lib/components/PhotoThumb.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Segmented from '#lib/components/Segmented.svelte';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import SaveBar from '#lib/components/SaveBar.svelte';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';

  /* Two steps, deliberately not one: this screen makes a file and holds it, and it takes a
     second press to hand that file to the share sheet. Nothing here writes to storage - the
     collage exists in a Blob until somebody shares it or leaves the screen, which is what
     keeps the export off the device unless a person asked for it. */

  /* The whole library, minus its video notes: a
     collage and a timelapse are made by decoding each frame as a
     photograph (journey-render.ts), and a note's `.webm` is not one. So
     the grid below reads every photograph the journal holds - progress,
     tryouts, surgery recovery included - and the chip row narrows it, but
     Video is never one of the chips here. */
  const returnTo = '/media/photos';
  // Recording support does not change while this screen is open.
  const canRecord = timelapseSupported();

  let libraryQuery = liveList((j) => j.photoLibrary.inJournal());

  /* One pose's timeline can open this screen on just its shots (?pose=). The library
     projection does not know a progress photograph's pose, so the pose is read from the
     progress area and its photographs picked out by id. An id that names no pose is
     ignored: the whole library, as if no pose had been asked for. */
  const POSE_PARAM = 'pose';
  /* Held here and written to the address after, not read off it: the address is replaced
     a navigation later, and a line that goes with it would be cut by the screen's arrival
     window instead of closing. The address still wins when a link brings a different pose. */
  let poseUrl = $derived(page.url.searchParams.get(POSE_PARAM));
  let poseId = $state<string | null>(untrack(() => page.url.searchParams.get(POSE_PARAM)));
  let seenPoseUrl = untrack(() => poseUrl);
  $effect(() => {
    if (poseUrl === seenPoseUrl) return;
    seenPoseUrl = poseUrl;
    poseId = poseUrl;
  });
  let progressQuery = liveList((j) => j.progressPhotos.getPhotos());
  let posesQuery = liveList((j) => j.progressPhotos.getPoses());
  let poseRow = $derived(poseId ? posesQuery.rows.find((row) => row.id === poseId) : undefined);
  let poseShots = $derived(new Set(progressQuery.rows.filter((photo) => photo.pose === poseRow?.id).map((photo) => photo.id)));
  let photos = $derived(
    libraryQuery.rows.filter((photo) => photo.source !== 'video' && (!poseRow || (photo.source === 'progress' && poseShots.has(photo.id))))
  );
  /* The grid waits for the pose as well as the library, so it is not drawn whole and then
     narrowed. */
  const libraryAndPoseRead: LiveList<(typeof libraryQuery.rows)[number]> = {
    get rows() { return libraryQuery.rows; },
    get loading() { return libraryQuery.loading || (poseId !== null && (progressQuery.loading || posesQuery.loading)); },
    get empty() { return libraryQuery.empty; },
    get failed() { return libraryQuery.failed || (poseId !== null && (progressQuery.failed || posesQuery.failed)); },
    get stale() { return libraryQuery.stale; },
    retry() { libraryQuery.retry(); progressQuery.retry(); posesQuery.retry(); }
  };
  let bounds = $derived(journeyRangeBounds(photos));

  let startInput = $state('');
  let endInput = $state('');
  let excluded = $state<string[]>([]);
  let output = $state<JourneyOutput>(canRecord && page.url.searchParams.get('output') === 'timelapse' ? 'timelapse' : 'collage');

  /** The same query parameter the library reads, so a chip survives the
      trip between the two screens (library.ts, media/photos/+page.svelte). */
  const SOURCE_PARAM = 'source';
  let gridEl = $state<HTMLElement>();

  /* The same gate the library keeps on its own tiles, and for the same
     reason: the tiles that come with the grid get no entrance, the ones a
     chip brings in afterwards fade (motion/narrow.ts). */
  let painted = $state(false);
  $effect(() => {
    if (gridEl) painted = true;
  });

  /** Narrowing moves the grid rather than repainting it, the same three
      frames the library’s chip row plays (motion/narrow.ts). */
  async function narrow(edit: (url: URL) => void, change?: () => void) {
    const before = measureCells(gridEl, 'data-photo-key');
    const url = new URL(page.url.href);
    edit(url);
    if (change) {
      /* The screen's own state changes first and the address follows, so the grid moves at
         the tap rather than a navigation later. */
      change();
      await tick();
      requestAnimationFrame(() => travelCells(before, gridEl, 'data-photo-key'));
      await replaceRoute(url, { reset: false });
      return;
    }
    // `replaceRoute`, not `replaceState`: see the library screen's own note -
    // shallow routing never updates `page.url`, which is where the chip is
    // read from, and a replacing navigation owes the back-depth count a word.
    await replaceRoute(url, { reset: false });
    await tick();
    /* The keyed grid needs the same post-navigation frame as the library. */
    requestAnimationFrame(() => travelCells(before, gridEl, 'data-photo-key'));
  }
  const pickChip = (next: PhotoChip) =>
    narrow((url) => {
      if (next === 'everything') url.searchParams.delete(SOURCE_PARAM);
      else url.searchParams.set(SOURCE_PARAM, next);
    });
  const clearPose = () => narrow((url) => url.searchParams.delete(POSE_PARAM), () => (poseId = null));

  let running = $state(false);
  /* The shared bar. This screen had the app's only honest
     (done, total) already and was spending it on button-label text; what
     it gains here is the bar, the throttle and the hold at full. */
  const progress = createProgress();
  let made = $state.raw<{ blob: Blob; from: string } | null>(null);
  let previewUrl = $state<string | null>(null);

  /* The picker opens on the whole journey, once there is a journey to open
     on. Guarded on the inputs being empty so it seeds rather than resets:
     a live query that re-runs after a photo is added must not throw away
     the range somebody typed. */
  $effect(() => {
    if (!bounds || (startInput && endInput)) return;
    startInput = dateInputValueFromEpochDay(bounds.start);
    endInput = dateInputValueFromEpochDay(bounds.end);
  });

  let range = $derived(customInclusiveRange(epochDayFromDateInputValue(startInput), epochDayFromDateInputValue(endInput)));

  /* The grid shows everything in the range and the export takes what has not
     been tapped out, so both go through journeySelection() rather than one of
     them repeating the range test.

     The chip sits between the two: it says which photographs this export is
     of, and tapping a tile out says which of those to leave behind. Its
     chips come from what the range actually holds, so narrowing to Hair
     over a fortnight with no hair photographs in it is not something this
     screen can offer. */
  let inRange = $derived(range ? journeySelection(photos, range, []) : []);
  let chips = $derived(chipsFor(inRange));
  let requested = $derived(photoChipFromQuery(page.url.searchParams.get(SOURCE_PARAM)));
  let chip = $derived(chips.includes(requested) ? requested : 'everything');
  let shown = $derived(narrowTo(inRange, chip));
  let selected = $derived(shown.filter((photo) => !excluded.includes(photo.id)));
  let seconds = $derived(Math.max(1, Math.round(timelapseDurationMs(selected.length) / 1000)));

  /* What a finished export was made from. Changing the range, tapping a
     photo out or switching to the other output puts the picker back rather
     than leaving a preview that no longer shows what is selected. */
  let recipe = $derived(`${output}:${selected.map((photo) => photo.id).join(',')}`);
  let showing = $derived(made && made.from === recipe ? made : null);

  const dateOf = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'short', year: 'numeric' });

  function toggle(id: string) {
    excluded = excluded.includes(id) ? excluded.filter((other) => other !== id) : [...excluded, id];
  }

  /* One object URL at a time, revoked when the blob it points at is
     replaced or the screen closes - a preview per attempt otherwise leaks
     one blob each. */
  $effect(() => {
    const blob = showing?.blob;
    if (!blob) {
      previewUrl = null;
      return;
    }
    const url = URL.createObjectURL(blob);
    previewUrl = url;
    return () => URL.revokeObjectURL(url);
  });

  /* The grid above can be several screens tall, so a finished export off the
     bottom of it reads as nothing having happened. */
  function reveal(node: HTMLElement) {
    node.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  }

  async function make() {
    const frames: JourneyFrame[] = selected.map((photo) => ({
      fileName: photo.fileName,
      caption: dateOf(photo.epochDay)
    }));

    const from = recipe;
    /* One stop control and render loop per export. Rendering the collage
       writes nothing to the journal, so stopping it is safe. */
    const controller = new AbortController();
    running = true;
    made = null;
    progress.start({ onCancel: () => controller.abort() });
    progress.report(0, frames.length);
    try {
      const options = {
        onProgress: (done: number, total: number) => progress.report(done, total),
        signal: controller.signal
      };
      const blob =
        output === 'collage'
          ? await renderCollage(frames, readPhoto, options)
          : await recordTimelapse(frames, readPhoto, options);
      // Before the preview replaces the picker, so the bar is not cut off
      // mid-thought by the thing it was counting down to.
      await progress.finish();
      if (controller.signal.aborted) return;
      made = { blob, from };
    } catch (error) {
      progress.abandon();
      if (!controller.signal.aborted) {
        console.error(`the ${output} export failed`, error);
        toast(output === 'timelapse' ? m.pj_timelapse_failed() : m.pj_failed(), { kind: 'failed' });
      }
    } finally {
      running = false;
    }
  }

  /* The only thing on this screen that sends anything anywhere, and it goes
     through the same share sheet the archive exports use (deliver.ts). It
     deliberately does not stamp lastBackupAt: a collage is not a copy of the
     journal, and Home must not tell anyone their journal is safe on it. */
  async function share() {
    if (!showing) return;
    try {
      const delivery = await deliverBlob(journeyFileName(output), showing.blob);
      if (delivery === 'cancelled') {
        toast(m.exp_cancelled());
        return;
      }
      toast(delivery === 'shared' ? m.pj_shared() : m.pj_downloaded());
    } catch (error) {
      console.error('sharing the journey export failed', error);
      toast(m.pj_failed());
    }
  }
</script>

<div class="screen">
  <ScreenHeader title={m.pj_title()} back={returnTo} />

  {#snippet picker()}
      <div class="screen-part">
        <SectionHeading text={m.pj_output_title()} />
        {#if canRecord}
          <Segmented
            name={m.pj_output_title()}
            value={output}
            onChange={(v) => (output = v as JourneyOutput)}
            options={[
              { value: 'collage', label: m.pj_output_collage() },
              { value: 'timelapse', label: m.pj_output_timelapse() }
            ]}
            key="journey-output"
          />
        {/if}
        {#if output !== 'collage'}
          <p class="muted small">{m.pj_timelapse_length({ count: seconds })}</p>
        {:else if !canRecord}
          <p class="muted small">{m.pj_timelapse_unavailable()}</p>
        {/if}

        <SectionHeading text={m.pj_range_title()} />
        <!-- The date rows compare and the wrapped custom range draw (release): the day in
             words, with the picker spread over the row, where two read-only text boxes used
             to show "2024-09-18". -->
        <div>
          {#each [
            { id: 'pj-start', label: m.start_date_label(), value: startInput, min: undefined, max: dayRangeStartMax(endInput), set: (next: string) => (startInput = next) },
            { id: 'pj-end', label: m.end_date_label(), value: endInput, min: dayRangeEndMin(startInput), max: undefined, set: (next: string) => (endInput = next) }
          ] as field (field.id)}
            {@const day = epochDayFromDateInputValue(field.value)}
            <div class="rows-divide date-row">
              <label class="date-row-label" for={field.id}>{field.label}</label>
              <!-- A picked day crossfades in over the one it replaces. -->
              <span class="date-row-value">
                {#key day}
                  <span transition:crossfade>{day === null ? '' : fmtDay(day, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                {/key}
              </span>
              <span class="date-row-icon"><Icon name="calendar" size={18} /></span>
              <DatePicker
                id={field.id}
                value={field.value}
                min={field.min}
                max={field.max}
                invis
                onchange={field.set}
              />
            </div>
          {/each}
        </div>
        {#if poseRow}
          <div class="pose-scope" data-pose-scope transition:discloseSoft>
            <p class="small">{m.pj_pose_only({ pose: poseLabel(poseRow) })}</p>
            <button class="btn btn-ghost press" data-pose-clear onclick={clearPose}><span>{m.pj_pose_all()}</span></button>
          </div>
        {/if}
        <PhotoChipRow {chips} {chip} onPick={pickChip} />

        <!-- The count is said once, in the bar with the button it counts for (release: it
             was here as well). -->
        <p class="muted small">
          {#if photos.length === 0}
            {m.pj_none_in_range()}
          {:else if !range}
            {m.range_required()}
          {:else if shown.length === 0}
            {m.pj_none_in_range()}
          {:else if selected.length === 0}
            {m.pj_select_photo()}
          {:else}
            {m.pj_leave_out_hint()}
          {/if}
        </p>

        {#if shown.length}
          <div class="photo-grid" bind:this={gridEl}>
            {#each shown as p (p.id)}
              {@const included = !excluded.includes(p.id)}
              <div class="photo-cell-wrap" data-photo-key={p.id} data-photo-source={p.source} in:tileIn={{ when: painted }} out:pinnedOut>
                <button
                  class="photo-cell"
                  class:is-selected={included}
                  aria-pressed={included}
                  aria-label={m.ph_cell_aria_sourced({
                    source: photoSourceLabel(p.source),
                    date: fmtDay(p.epochDay, { day: 'numeric', month: 'long', year: 'numeric' })
                  })}
                  onclick={() => toggle(p.id)}
                >
                  <PhotoThumb photo={p} size={104} label={photoSourceLabel(p.source)} />
                  <span class="photo-date">{photoCaptionDate(p.epochDay)}</span>
                  {#if included}<span class="photo-check"><Icon name="check" size={14} /></span>{/if}
                </button>
              </div>
            {/each}
          </div>
        {/if}

        {#if previewUrl && showing}
          <div class="journey-preview" use:reveal>
            {#if output === 'collage'}
              <img src={previewUrl} alt={m.pj_preview_collage_alt()} style:background={JOURNEY_SURROUND} />
            {:else}
              <!-- The app's own video player, not the browser's
                   transport: a timelapse this app just rendered is played
                   with the same control, scrub and materials as a video note
                   and a recording. The URL stays this screen's to revoke. -->
              <VideoNotePlayer src={previewUrl} />
            {/if}
            <p class="muted small">{m.pj_stays_here()}</p>
            <div class="journey-actions">
              <button class="btn btn-primary press" data-share onclick={share}>
                <Icon name="share" size={20} /><span>{m.share_or_save()}</span>
              </button>
              <button class="btn btn-soft press" data-again onclick={() => (made = null)}>
                <span>{m.pj_again()}</span>
              </button>
            </div>
          </div>
        {:else}
          <SaveBar arrange="stack">
            <p class="small journey-summary" role="status">{m.pj_selected_count({ count: selected.length })}</p>
            <button class="btn btn-primary press" data-generate disabled={running || selected.length === 0} onclick={make}>
              <span>{output === 'collage' ? m.pj_make_collage() : m.pj_make_timelapse()}</span>
            </button>
          </SaveBar>
          <Progress run={progress} label={m.pj_running()} handle="journey" />
        {/if}
      </div>
  {/snippet}

  <ReadGate read={libraryAndPoseRead} variant="block" count={2}>
    {#snippet rows()}{@render picker()}{/snippet}
    {#snippet empty()}{@render picker()}{/snippet}
    {#snippet failed()}
      <div class="screen-part">
        <Notice
          icon="alert"
          key="journey-read-failed"
          role={roleAt(activeFlag.roles, 0)}
          title={m.pj_read_failed_title()}
        />
      </div>
    {/snippet}
  </ReadGate>
</div>

<style>
  .pose-scope { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
  /* The picked day crossfades over the one it replaces in the same place.
     The leaving one goes absolute (reveal.ts crossfade), and its static
     position in a right-aligned cell is its left edge, which slid it 31px
     right as it faded; pinned to the cell's right edge, it fades where it
     stood. */
  .date-row-value {
    position: relative;
    display: grid;
    justify-items: end;
  }
  .date-row-value > :global([data-leaving]) {
    top: 0;
    right: 0;
  }

  .journey-summary {
    margin: 0;
  }

  .journey-preview {
    margin-top: var(--space-4);
  }

  /* The collage only: a timelapse is VideoNotePlayer now, which
     brings its own frame and its own corner. */
  .journey-preview img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: var(--r-block);
  }
  .journey-actions {
    display: flex;
    gap: var(--space-3);
    margin-top: var(--space-3);
  }
  .journey-actions .btn {
    flex: 1;
  }
</style>
