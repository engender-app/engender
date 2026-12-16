<script lang="ts">
  /* The day card's hairline, mood faces and timestamps form the entry timeline. Tags arrive
     as labels and media marks as icon names. Render them beside the note so a media-only
     entry still shows what it holds.

     data-entry-note marks an actual note and data-entry-card the row.

     A caller that supplies a destination makes the row a link. A printed day card stays
     presentational. When the row opens, its measured box is the source of the container
     transform. Navigation and motion/container.svelte decide when the transform runs.

     A caller that supplies `selection` makes the row pickable: a hold starts picking, and
     while picking a tap, or Space, picks the row instead of opening it. The row then reads
     as a checkbox to a screen reader. */
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import MoodFace from '../MoodFace.svelte';
  import { entryContainerName, opensHere, openEntryContainer } from '#lib/motion/container.svelte.ts';
  import { page } from '$app/state';
  import { crossfade, resize } from '#lib/motion/reveal.ts';
  import { withListReturn } from '#lib/navigation/sourceRecord.ts';
  import { m } from '#lib/paraglide/messages.js';
  import type { EntryPresentationLabel } from '#lib/data/vocabulary/entryPresentation.ts';
  import type { ExcerptPart } from '#lib/data/searchQuery.ts';
  import { checkIn, type HoldSelection } from './holdSelect.svelte';

  let {
    time,
    mood,
    title,
    note,
    excerpt,
    swapNote = false,
    tags,
    marks,
    presentation,
    href,
    key,
    clampNote = true,
    marginNotes,
    selection
  }: {
    /** Already formatted against the active locale by the caller. */
    time: string;
    /** 1 to 5, or null for an entry logged without one. */
    mood?: number | null;
    title?: string;
    note?: string;
    /** Search's excerpt of the note: the stretch round the words that matched, those words
        marked. Replaces the clamped note, and is not clamped itself, since it is bounded
        (searchQuery.ts) and the match must not fall under the clamp. */
    excerpt?: ExcerptPart[];
    /** Set where the note is a search's answer and changes under a row that stays: the old
        words fade out of flow as the new ones fade in and the row travels to its new
        height, so a refined query never cuts a row from one height to another in a frame.
        Everywhere else the note is drawn as it stands. */
    swapNote?: boolean;
    /** Already resolved to labels by the caller: the vocabulary is what
        turns a built-in tag's key into a word, and it does it once. */
    tags?: string[];
    /** Icon names for what the entry holds - a star, a photo, a recording, a
        video note. The star is drawn on the head line with a text alternative; the
        rest go on the line under the note. */
    marks?: string[];
    /** The fluidity engine's presentation (ADR-0048), already resolved to a name and an ink colour by the
        caller - the same reason `tags` arrives as labels rather than ids.
        Absent for an entry that carries none, which shows nothing at all:
        absence, not a label. */
    presentation?: EntryPresentationLabel;
    /** Where the entry opens. Omitted, the row is a plain article. */
    href?: string;
    key?: string;
    /** Off for a run of entries meant to be read rather than scanned
         - the note prints in full instead of
        clamping to two lines. Every other caller leaves this on, which is
        what keeps a day card the same height whatever somebody wrote. */
    clampNote?: boolean;
    /** A margin note is content about this entry rather than of it, so it is a snippet the caller supplies rather
        than a prop this component reads a journal for - the same
        presentational rule `tags`/`marks`/`presentation` already keep,
        applied to a caller that also writes, not only reads. Rendered
        inside this row's own `.kit-entry-body` rather than as a sibling
        row, so the timeline rail above - which counts on being the only
        thing in a day card and reaches for `:first-child`/`:last-child` -
        never has to know a margin note exists. Omitted everywhere this
        component is drawn without the reading-room surfaces around it
        (Home, on-this-day): nothing there changes. */
    marginNotes?: Snippet;
    /** The screen's picking, where its rows can be picked for the bar over them. */
    selection?: HoldSelection;
  } = $props();

  /* The leaving words leave out of flow from the start of their own slot, the arriving ones
     fade in over them (ListRow's lines do the same): with only the leaving half, the new
     words were painted at full opacity in the frame they changed. */
  const noteOut = (node: Element) => {
    const transition = crossfade(node);
    const style = (node as HTMLElement).style;
    style.top = '0';
    style.left = '0';
    return transition;
  };
  const noteIn = (node: Element) => crossfade(node, undefined, { direction: 'in' });

  /* The star is the entry's own property, so it sits on the head line beside the hour and
     the presentation; the media marks stay on the line under the note. */
  const starred = $derived(marks?.includes('star') ?? false);
  const media = $derived((marks ?? []).filter((mark) => mark !== 'star'));

  /* Picking: a link cannot be Space-activated, so a screen reader's checkbox gets the key. */
  const picking = $derived(!!selection?.active);
  const picked = $derived(!!selection && !!key && selection.has(key));
  function pickWithSpace(event: KeyboardEvent) {
    if (!picking || !key || event.key !== ' ') return;
    event.preventDefault();
    selection?.toggle(key);
  }
  /** What the note shows: a new excerpt or a new note swaps it, the same text does not. */
  const noteKey = $derived(
    excerpt ? excerpt.map((part) => (part.marked ? `[${part.text}]` : part.text)).join('') : note
  );
</script>

{#snippet noteText()}
  {#if excerpt}{#each excerpt as part}{#if part.marked}<mark class="kit-entry-hit" data-entry-hit>{part.text}</mark>{:else}{part.text}{/if}{/each}{:else}{note}{/if}
{/snippet}

{#snippet body()}
  <span class="kit-entry-mark">
    {#if mood}<MoodFace step={mood} size={28} />{:else}<i class="kit-entry-nomood"></i>{/if}
  </span>
  <div class="kit-entry-body">
    <!-- The hour and the presentation on one line beside the face, then what was written.
         An entry with no note goes straight on to its tags: a line saying so was one more
         thing in every row to read past. -->
    <span class="kit-entry-head">
      <span class="kit-entry-time">{time}</span>
      {#if presentation}
        <span class="kit-entry-presentation" data-entry-presentation style="color: {presentation.color}">{presentation.name}</span>
      {/if}
      {#if starred}
        <Icon name="star" size={14} cls="is-starred kit-entry-star" /><span class="visually-hidden" data-entry-star>{m.entry_row_starred()}</span>
      {/if}
    </span>
    {#if title}<b class="kit-entry-title">{title}</b>{/if}
    {#if swapNote && (excerpt || note)}
      <div class="kit-entry-notebox" use:resize>
        {#key noteKey}
          <p
            class="kit-entry-note"
            class:is-full={excerpt || !clampNote}
            data-entry-note
            data-entry-excerpt={excerpt ? '' : undefined}
            in:noteIn
            out:noteOut
          >{@render noteText()}</p>
        {/key}
      </div>
    {:else if excerpt || note}
      <p class="kit-entry-note" class:is-full={excerpt || !clampNote} data-entry-note data-entry-excerpt={excerpt ? '' : undefined}>{@render noteText()}</p>
    {/if}
    {#if tags?.length || media.length}
      <span class="kit-entry-meta">
        {#each media as mark}<Icon name={mark} size={16} />{/each}
        {#each tags ?? [] as tag}<span class="kit-pill" data-entry-tag>{tag}</span>{/each}
      </span>
    {/if}
  </div>
{/snippet}

{#if href}
  <!-- The transition name lives on `.kit-entry-bg`, not on this element: a view transition
       captures a named element as one rasterised image and scales it 4-8x into a full
       screen, and a row's note text riding inside that image read as a heading-sized
       blow-up. The plain fill grows; the content crossfades with the screen. -->
  <a
    class="kit-entry"
    data-entry-card={key}
    data-no-press
    class:is-selected={picked}
    role={picking ? 'checkbox' : undefined}
    aria-checked={picking ? picked : undefined}
    href={withListReturn(href, page.url)}
    onkeydown={pickWithSpace}
    {@attach key ? selection?.cell(key) : undefined}
    onclick={(event) => { if (key && opensHere(event)) openEntryContainer(key); }}
  >
    <span class="kit-entry-bg" style:view-transition-name={entryContainerName(key)}></span>
    {@render body()}
    {#if picked}<span class="kit-entry-check" transition:checkIn><Icon name="check" size={14} /></span>{/if}
  </a>
{:else}
  <article class="kit-entry" data-entry-card={key}>{@render body()}</article>
{/if}

{#if marginNotes}
  <!-- A sibling of `.kit-entry`, not nested in it: a margin note's own
       controls are buttons, and `.kit-entry` is the row's whole press
       target when `href` is set - interactive content has no business
       inside an `<a>`. Indented past the mood rail so it reads as
       attached to the entry above rather than as the day card's next row
       (kit.css's `:first-of-type`/`:last-of-type` fix is the rail's own
       half of this). -->
  <div class="kit-entry-annotations">{@render marginNotes()}</div>
{/if}

<style>
  /* The hour and the presentation on one line, level with the face. The hour
     is a quiet figure (kit.css's .kit-entry-time); the presentation keeps its
     own colour. The row's line and pull (kit.css, .kit-entry) set the hour's baseline,
     the one the gutter's weekday shares and the face is placed from, and every word on
     this line sits on that baseline rather than being centred in it. A column too
     narrow for both, as at 200% zoom on a phone, puts the presentation under the hour
     rather than pushing the page sideways. */
  .kit-entry-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--space-3);
    margin: var(--row-pull) 0 var(--space-1);
    font-size: var(--text-xs);
    line-height: var(--row-line);
  }

  /* The star reads as a quiet figure like the hour: same ink, as tall as the hour's figures
     (0.92em of its box is 0.72em of ink, the height the face's top and the hour's digits
     share), its top point on that line. The box is no taller than the head line, so the
     row stays as high as an unstarred one and the face, which centres on it, stays level
     with the hour. Moved by translate for the same reason as the face (kit.css): it
     draws where it is computed. 0.123em puts the star's box over the figure line; the
     star's point is a thin tip, so on screens at 2x and 4x it reads half a pixel above the
     hour's flat tops and at 1x, where the box snaps to whole pixels, level with them
     (measured on pixels, 10 rows at three scales). */
  .kit-entry-head :global(.kit-entry-star) {
    color: var(--text-2);
    align-self: baseline;
    width: 0.92em;
    height: 0.92em;
    translate: 0 0.123em;
  }

  /* Two lines of the note, then an ellipsis. Here rather than in kit.css:
     this component is its one reader (check-screens-classes). Full ink: the
     note is what somebody wrote, and the loudest thing in the row. */
  .kit-entry-note {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text);
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* A run of entries meant to be read rather than scanned: the same row, the whole note. */
  .kit-entry-note.is-full {
    display: block;
    -webkit-line-clamp: unset;
    line-clamp: unset;
    overflow: visible;
  }

  /* The box the changing note sits in: it holds the leaving words' place for their fade and
     is what `resize` carries to the new height. */
  .kit-entry-notebox {
    position: relative;
  }

  /* A word the search matched: a soft block of the area's own colour behind it, the word
     itself left in normal ink so it keeps the text's contrast (11.6:1 on trans light, 8.1:1
     on dark). The padding and the negative margin cancel, so the line's metrics do not move. */
  .kit-entry-hit {
    background: color-mix(in srgb, var(--role-c) 30%, transparent);
    color: inherit;
    border-radius: 3px;
    padding: 0 2px;
    margin: 0 -2px;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }

  /* A picked row: the area's wash on a layer a few px past the row on every side, so the
     highlight reads as laid under the row rather than cut to its bounds. The layer is out of
     flow, so neither the row nor its neighbours move; it is always there and fades in on
     opacity. Opaque (--role-wash is mixed with --bg), so two picked rows in a run overlap
     without going darker. The row is its own stacking context to keep the layer behind its
     words and above the rows before it. */
  .kit-entry {
    isolation: isolate;
  }
  .kit-entry::before {
    content: '';
    position: absolute;
    inset: -6px -8px;
    z-index: -1;
    border-radius: var(--r-block);
    background: var(--role-wash);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .kit-entry.is-selected::before {
    opacity: 1;
  }
  .kit-entry-check {
    position: absolute;
    top: 0;
    right: var(--space-2);
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--on-accent);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* Level with the entry's words, past the face. A caller that hands the snippet but has
     no notes to put in it (EntryDays without a map) leaves the block empty, and an empty
     block takes no room. */
  .kit-entry-annotations {
    position: relative;
    padding: 0 0 0 calc(26px + var(--space-3));
  }
  /* The day's rail runs on through the block between two entries (kit.css draws it on each
     entry's own mark column, and this block is not one), so the line from the first face to
     the last is unbroken. Nothing below the last entry: the rail ends on its face. */
  .kit-entry-annotations::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 calc(13px - 0.5px);
    width: 1px;
    background: var(--hairline);
  }
  .kit-entry-annotations:last-child::before {
    display: none;
  }
  .kit-entry-annotations:not(:has(*)) {
    display: none;
  }
</style>
