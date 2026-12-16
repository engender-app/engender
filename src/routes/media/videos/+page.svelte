<script lang="ts">
  /* The video notes entries carry, as a Media row of their own beside Photos and
     Recordings. The same notes sit in Photos behind its Video chip; this is the list for
     someone who came for videos.

     A row plays in a sheet rather than holding a player: a note is up to 10MiB
     (videoNotes/limits.ts), and a list of loaded players would read every one of them to
     show frames nobody asked for. Recording and deletion stay with the entry. */
  import { page } from '$app/state';
  import { m } from '#lib/paraglide/messages.js';
  import { liveList } from '#lib/data/live/journal.svelte.ts';
  import { fmtDay } from '#lib/data/dates.ts';
  import { photoOwnerHref } from '#lib/data/photos/library.ts';
  import { withSourceReturn } from '#lib/navigation/sourceRecord.ts';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import VideoNotePlayer from '#lib/components/VideoNotePlayer.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';

  /* The library's rows rather than journal.videos': they carry the entry a note
     belongs to, which the sheet links to. Newest first, as Recordings lists. */
  let libraryQuery = liveList((j) => j.photoLibrary.inJournal());
  let videos = $derived(libraryQuery.rows.filter((row) => row.source === 'video').reverse());
  /* The gate's answer for videos alone: the library is not empty when it holds
     photographs, and this screen still has nothing to list. */
  let videosRead = $derived({
    rows: videos,
    loading: libraryQuery.loading,
    failed: libraryQuery.failed,
    stale: libraryQuery.stale,
    empty: !libraryQuery.loading && !libraryQuery.failed && !libraryQuery.stale && videos.length === 0,
    retry: () => libraryQuery.retry()
  });

  let playingId = $state<string | null>(null);
  let playing = $derived(videos.find((video) => video.id === playingId) ?? null);

  const longDay = (epochDay: number) => fmtDay(epochDay, { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<div class="screen">
  <ScreenHeader title={m.video_notes_label()} back="/more" />
  <div class="screen-part">
    <ReadGate read={videosRead} variant="line" count={3}>
      {#snippet rows()}
        <ListCard role={roleAt(activeFlag.roles, 0)}>
          {#each videos as video (video.id)}
            <ListRow
              icon="play"
              title={longDay(video.epochDay)}
              chevron={false}
              key={video.id}
              data-video-row={video.id}
              aria-label={m.ph_video_open({ date: longDay(video.epochDay) })}
              onclick={() => (playingId = video.id)}
            />
          {/each}
        </ListCard>
      {/snippet}
      {#snippet empty()}
        <Notice
          icon="video"
          key="videos-empty"
          role={roleAt(activeFlag.roles, 0)}
          title={m.video_notes_empty_title()}
        />
      {/snippet}
    </ReadGate>
  </div>

  <Sheet open={playing !== null} title={m.ph_video_title()} onClose={() => (playingId = null)}>
    {#if playing}
      <h3>{m.ph_video_title()}</h3>
      <VideoNotePlayer fileName={playing.fileName} />
      <a class="btn btn-soft press" data-photo-owner href={withSourceReturn(photoOwnerHref(playing), page.url)}>{m.photo_open_owner()}</a>
    {/if}
  </Sheet>
</div>
