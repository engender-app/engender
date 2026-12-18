<script lang="ts">
  /* The bar over a picking screen. Photos hand it `remove`: it confirms the deletion once and
     gives the batch a 10-second undo. Entries hand it their own `actions` instead
     (EntrySelectBar.svelte), which star, unstar and trash without a question, since Trash is
     itself the way back. A screen that can also star and share what is picked passes
     `star` and `share`: the star flips the whole selection one way
     (starPlan, photos/library.ts), and share asks once, with the
     plain-file warning, before the files go to the one share path
     (deliverBlobs). Put the selection bar over the nav's already reserved
     space. A SaveBar would resize the scroll region and move the
     grid under the held finger.

     Register both the screen and hosted bar with overlayLock so
     Back or Escape clears selection before leaving the screen. */
  import { m } from '#lib/paraglide/messages.js';
  import type { Snippet } from 'svelte';
  import type { Journal } from '#lib/data/journal/journal.ts';
  import { offerUndo, undoable } from '#lib/stores/deleteUndo.ts';
  import { oneAtATime } from '#lib/stores/writeOutcome.ts';
  import { writer } from '#lib/stores/attempt.svelte.ts';
  import { dismissToast, toast } from '#lib/stores/toasts.svelte.ts';
  import type { Delivery } from '#lib/data/archive/deliver.ts';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import { hostAppOverlay, registerOverlay, registerOverlayRegion } from './overlayLock';
  import { EASE_OUT, crossfadeDuration, fadeOnly, isReducedMotion, motionDuration } from '#lib/motion/tokens.ts';
  import type { TransitionConfig } from 'svelte/transition';
  import ConfirmDeleteSheet from './kit/ConfirmDeleteSheet.svelte';
  import type { HoldSelection } from './kit/holdSelect.svelte';

  let {
    selection,
    scope,
    remove,
    star,
    share,
    actions,
    countLabel,
    cancelIcon = false
  }: {
    selection: HoldSelection;
    /** The screen the grid is on: what Back closes picking on. */
    scope: HTMLElement | undefined;
    /** Deletes these photographs through `journal`, the deletion's own
        transaction: every write goes through it, none nests another. */
    remove?: (journal: Journal, ids: string[]) => Promise<void>;
    /** What the star does to this selection, or null when nothing in it can
        carry one, and how to write it. */
    star?: {
      plan: (ids: string[]) => { ids: string[]; starred: boolean } | null;
      write: (ids: string[], starred: boolean) => Promise<void>;
    };
    /** Hands the picked photographs to the share path. */
    share?: (ids: string[]) => Promise<Delivery>;
    /** Replaces the star, share and Delete buttons with the screen's own. */
    actions?: Snippet;
    /** The count's words; photos' are the default. */
    countLabel?: (count: number) => string;
    /** Cancel as a cross, for a bar with several buttons to fit on a 320px phone. */
    cancelIcon?: boolean;
  } = $props();

  let bar = $state<HTMLElement>();
  let asking = $state(false);
  /* The count the question was asked with, held so the closing sheet does
     not change its own words to "0" as the selection clears under it. */
  let askedCount = $state(0);
  let deleting = $state(false);
  let failed = $state(false);

  $effect(() => {
    if (!selection.active || !scope || !bar) return;
    const leave = () => {
      if (!deleting) selection.clear();
    };
    const unregister = registerOverlay(scope, { dismiss: leave });
    const unregisterBar = registerOverlayRegion(scope, bar, { dismiss: leave });
    return () => {
      unregisterBar();
      unregister();
    };
  });

  /* Rule 10: a solid thing arrives from its own edge. The bar's edge is
     the window's bottom, so it rises from below it and falls back, by its
     own height and the gap it floats above the edge by. */
  function rise(_node: Element, { leaving = false } = {}): TransitionConfig {
    /* Reduced motion keeps the arrival as a crossfade rather than a cut;
       the bar leaves faster than it came, since by then it is answered. */
    if (isReducedMotion()) return fadeOnly(crossfadeDuration());
    const duration = motionDuration(leaving ? '--dur-fast' : '--dur-med');
    return {
      duration,
      easing: EASE_OUT,
      css: (t) => `transform: translateY(calc(${1 - t} * (100% + var(--nav-float-gap) + var(--inset-bottom))))`
    };
  }

  /* The last star answer, taken down when the next one arrives so two never stand over each other. */
  let lastAnswer = 0;
  function answer(message: string) {
    if (lastAnswer) dismissToast(lastAnswer);
    lastAnswer = toast(message, { kind: 'saved' });
  }

  let plan = $derived(star?.plan(selection.ids) ?? null);
  let unstarring = $derived(plan?.starred === false);
  const starWrite = writer();
  async function flipStar() {
    if (!star || !plan) return;
    const { ids, starred } = plan;
    if (!(await starWrite.run(() => star.write(ids, starred), m.write_failed()))) return;
    selection.clear();
    answer(starred ? m.photos_starred({ count: ids.length }) : m.photos_unstarred({ count: ids.length }));
  }

  let sharing = $state(false);
  let sharedCount = $state(0);
  const shareWrite = writer();
  async function confirmShare() {
    if (!share) return;
    const ids = [...selection.ids];
    let delivery: Delivery | undefined;
    if (!(await shareWrite.run(async () => { delivery = await share(ids); }, m.pj_failed()))) return;
    sharing = false;
    if (delivery === 'cancelled') return;
    selection.clear();
    toast(delivery === 'shared' ? m.pj_shared() : m.pj_downloaded(), { kind: 'saved' });
  }

  const removeOnce = oneAtATime(() => {}, (busy) => (deleting = busy));
  async function confirm() {
    const ids = [...selection.ids];
    const run = remove;
    if (!ids.length || !run) return;
    failed = false;
    let deletion: Awaited<ReturnType<typeof undoable>> | undefined;
    if (!(await removeOnce(async () => { deletion = await undoable((j) => run(j, ids)); }, ''))) {
      failed = true;
      return;
    }
    asking = false;
    selection.clear();
    offerUndo(deletion!, m.record_deleted());
  }
</script>

{#if selection.active}
  <div class="hold-bar" class:is-crowded={star || share} bind:this={bar} data-hold-select-bar {@attach hostAppOverlay} in:rise out:rise={{ leaving: true }}>
    {#if cancelIcon}
      <button class="icon-btn press" data-hold-select-cancel aria-label={m.cancel()} onclick={() => selection.clear()}>
        <Icon name="x" size={22} />
      </button>
    {:else}
      <button class="btn btn-ghost press" data-hold-select-cancel onclick={() => selection.clear()}>
        <span>{m.cancel()}</span>
      </button>
    {/if}
    <p class="small hold-count" role="status" data-hold-select-count>{(countLabel ?? ((count) => m.pj_selected_count({ count })))(selection.ids.length)}</p>
    {#if actions}
      {@render actions()}
    {:else}
    {#if star}
      <button
        class="icon-btn press"
        data-hold-select-star
        data-star-next={unstarring ? 'unstar' : 'star'}
        aria-label={unstarring ? m.photos_select_unstar() : m.photos_select_star()}
        disabled={!plan || starWrite.busy}
        onclick={flipStar}
      >
        <span class="bar-star" class:is-filled={unstarring}><Icon name="star" size={20} /></span>
      </button>
    {/if}
    {#if share}
      <button
        class="icon-btn press"
        data-hold-select-share
        aria-label={m.photos_select_share()}
        disabled={selection.ids.length === 0}
        onclick={() => { sharedCount = selection.ids.length; sharing = true; }}
      >
        <Icon name="share" size={20} />
      </button>
    {/if}
    <button class="btn btn-danger press" data-hold-select-delete disabled={selection.ids.length === 0} onclick={() => { failed = false; askedCount = selection.ids.length; asking = true; }}>
      <span>{m.delete()}</span>
    </button>
    {/if}
  </div>
{/if}

<Sheet open={sharing} title={m.photos_select_share_sheet()} onClose={() => (sharing = false)} busy={shareWrite.busy}>
  <div data-photo-share-sheet>
    <h3>{m.photos_select_share_q({ count: sharedCount })}</h3>
    <p class="muted small" style="margin-bottom:var(--space-4)">{m.photos_select_share_hint()}</p>
    <div class="stack-3">
      <button class="btn btn-primary press" data-hold-select-share-confirm disabled={shareWrite.busy} aria-busy={shareWrite.busy} onclick={confirmShare}>
        <Icon name="share" size={20} /><span>{m.share_or_save()}</span>
      </button>
      <button class="btn btn-ghost" disabled={shareWrite.busy} onclick={() => (sharing = false)}><span>{m.cancel()}</span></button>
    </div>
  </div>
</Sheet>

{#if remove}
<ConfirmDeleteSheet
  open={asking}
  title={m.photos_select_delete_sheet()}
  question={m.photos_select_delete_q({ count: askedCount })}
  hint={m.photos_select_delete_hint()}
  confirmLabel={m.delete()}
  cancelLabel={m.keep_it()}
  confirmAttrs={{ 'data-hold-select-confirm': '' }}
  busy={deleting}
  {failed}
  onConfirm={confirm}
  onCancel={() => (asking = false)}
/>
{/if}

<style>
  /* The floating bar's own box (app.css, .app-nav): the same place, edge,
     ground and float, one layer over it. */
  .hold-bar {
    position: absolute;
    left: calc(var(--nav-float-gap) + var(--inset-left));
    right: calc(var(--nav-float-gap) + var(--inset-right));
    bottom: calc(var(--nav-float-gap) + var(--inset-bottom));
    min-height: var(--nav-bar-height, var(--bottom-nav-height));
    border-radius: var(--r-block);
    background: var(--surface);
    border: 1px solid var(--outline);
    box-shadow: var(--shadow-float);
    padding: var(--nav-bar-pad);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    z-index: 31;
  }
  .hold-count { flex: 1; margin: 0; text-align: center; min-width: 0; text-wrap: balance; }
  .hold-bar .btn, .hold-bar .icon-btn { flex-shrink: 0; }
  /* Four controls and the count share one row at 360px: the words take their own width
     and no more, so the count keeps two lines rather than three. */
  .hold-bar.is-crowded .btn { padding-inline: var(--space-3); }
  .hold-bar.is-crowded { gap: var(--space-1); }
  /* Under reduced motion the star's fill and the buttons' dimming keep a crossfade rather
     than the clamp's cut. */
  /* Transparent rather than none: a fill cannot travel from a keyword to a colour. The
     class goes on a wrapper because Icon redraws its svg when its own class changes, and a
     redrawn node has nothing to transition from. */
  .bar-star { display: inline-flex; }
  .bar-star :global(svg) { fill: transparent; transition: fill var(--dur-fast) var(--ease-out); }
  .bar-star.is-filled :global(svg) { fill: currentColor; }
  :global(html[data-a11y-motion='reduce']) .bar-star :global(svg),
  :global(html[data-a11y-motion='reduce']) .hold-bar .icon-btn {
    transition-duration: var(--dur-crossfade) !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .bar-star :global(svg), .hold-bar .icon-btn { transition-duration: var(--dur-crossfade) !important; }
  }
</style>
