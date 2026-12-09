/* Make the shell's other children inert while a sheet or letter arrival
   is open. Skip the child containing the overlay. Lock the scroll region
   and restore focus to the opener on close (SF-001).

   Mount full-frame overlays directly in .app. .app-column's view
   transition creates a stacking context that cannot cover the floating
   bar at z-index 30. Query data-app-root and data-app-scroll-region so
   class renames leave the lock wired to the shell. */

import { isNative } from '../platform';
import { coverLoops } from '../motion/coverLoops';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

function isFocusable(element: HTMLElement): boolean {
  return element.tabIndex >= 0
    && !element.matches('[aria-disabled="true"]')
    && !element.closest('[hidden], [aria-hidden="true"]')
    && element.getClientRects().length > 0;
}

function focusableElements(container: ParentNode): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isFocusable);
}

/** First visible enabled control in `container`, if it has one. */
export function firstFocusable(container: ParentNode): HTMLElement | null {
  return focusableElements(container)[0] ?? null;
}

type OverlayOwner = {
  container: HTMLElement;
  dismiss?: () => void;
  regions: HTMLElement[];
  nested: Array<{ region: HTMLElement; dismiss: () => void }>;
};

const overlayOwners: OverlayOwner[] = [];

function topOwner(): OverlayOwner | undefined {
  return overlayOwners[overlayOwners.length - 1];
}

/** Whether a transient surface owns Back right now. */
export function hasActiveOverlay(): boolean {
  return overlayOwners.length > 0;
}

/** Escape and native Back consume the same top surface, including one that
    cannot currently close. The caller navigates only when no owner remains. */
export function dismissActiveOverlay(): boolean {
  const owner = topOwner();
  if (!owner) return false;
  const nested = owner.nested[owner.nested.length - 1];
  if (nested) nested.dismiss();
  else owner.dismiss?.();
  return true;
}

/* Browser Back on the web closes the top surface the way Android's Back
   does. While any surface is open the page holds one extra history entry
   (the "cover"), stacked on the current page and shared by every surface
   open at once. Back pops it and dismisses the top surface (which may
   refuse, or ask first); a fresh cover is pushed straight back, so the
   stack still matches what is open. When the last surface is gone the
   cover is taken off again, so no stale entry is left for Forward.

   The cover reuses the current state, SvelteKit's history index included:
   its router sees a popstate to the index it is already on and ignores it,
   so no navigation, `beforeNavigate` or page load happens. A screen that
   leaves by history (smartBack) goes through `historyBack` below so it
   steps over the cover. Android keeps its own backButton handler and takes
   no cover. History moves are asynchronous, so they run one at a time.

   leaveGuard (kit/leaveGuard.svelte.ts) replays a held Back with history.go
   and re-arms when the move settles. The cover never reaches it: the pop
   that closes a surface is ignored by the router (same index), so
   `beforeNavigate` does not fire, and a screen leaving by history goes
   through `historyBack`, whose one popstate is the screen's own.

   Two things here are the router's, and a unit test fails if either moves:
   the `sveltekit:history` state key and `$app/state`'s `navigating`
   (overlayLock.test.ts). */
/* The router's own "a navigation is in flight", read where `$app/state` exists. */
let routerBusy = (): boolean => false;
if (typeof window !== 'undefined') {
  void import('$app/state').then((state) => { routerBusy = () => state.navigating.to !== null; }).catch(() => {});
}
const ROUTER_INDEX_KEY = 'sveltekit:history';
const COVER_KEY = 'engender:overlay';
type Cover = { id: number; pushed: boolean; closed: boolean; index?: unknown; href?: string; idle: boolean; cleanup?: ReturnType<typeof setTimeout> };
let cover: Cover | null = null;
let covering = 0;
const historyOps: Array<{ kind: 'push' | 'back'; cover: Cover }> = [];
let nextCoverId = 1;
/* The screen is leaving by a move that spans the cover: its one popstate is the
   screen's own. */
let departing = false;
let traversing = false;
let rewriteTo: string | null = null;
let traverseTimer: ReturnType<typeof setTimeout> | undefined;

function coverId(state: unknown): number | undefined {
  return (state as Record<string, number> | null)?.[COVER_KEY];
}

function pushCoverState(id: number): void {
  history.pushState({ ...(history.state ?? {}), [COVER_KEY]: id }, '');
}

function runHistoryOps(): void {
  while (!traversing && historyOps.length) {
    const { kind, cover: target } = historyOps.shift()!;
    if (kind === 'push') {
      if (target.closed) continue;
      target.index = history.state?.[ROUTER_INDEX_KEY];
      target.href = location.href;
      pushCoverState(target.id);
      target.pushed = true;
    } else if (target.pushed && history.state?.[ROUTER_INDEX_KEY] === target.index) {
      /* Still on the router's entry the push was made from: a screen that
         rewrote the address under the sheet (replaceState) wiped our marker
         but not the index, and the cover is ours to take off. A router move
         past it changes the index, and the cover is left alone.

         A screen can rewrite the address while its surface is up (it
         replaces the state it sees, which is the cover). The entry under the
         cover holds the old address, so it takes the rewrite over. */
      if (location.href !== target.href) rewriteTo = location.href;
      traversing = true;
      /* A move that goes nowhere raises no popstate. */
      traverseTimer = setTimeout(settleTraversal, 500);
      history.back();
    }
  }
}

function settleTraversal(): void {
  clearTimeout(traverseTimer);
  traversing = false;
  if (rewriteTo) {
    history.replaceState(history.state, '', rewriteTo);
    rewriteTo = null;
  }
  runHistoryOps();
}

/* Step over a cover left buried by a navigation. The router is still moving
   to the screen this entry belongs to, and a second move issued now makes it
   drop that navigation: the address changes and the old screen stays up. So
   wait for it to settle, and hold the history queue meanwhile so a surface
   that opens on arrival does not push into the middle of the move. */
function skipStaleCover(): void {
  const step = () => {
    if (routerBusy()) {
      setTimeout(step, 50);
      return;
    }
    if (cover || traversing || coverId(history.state) === undefined) return;
    traversing = true;
    traverseTimer = setTimeout(settleTraversal, 500);
    history.back();
  };
  setTimeout(step, 0);
}

function onOverlayPop(event: PopStateEvent): void {
  if (departing) {
    departing = false;
    return;
  }
  if (traversing) {
    settleTraversal();
    return;
  }
  const landedOn = coverId(event.state);
  if (!cover || cover.closed) {
    /* Onto a cover whose surfaces are long gone. */
    if (landedOn !== undefined) skipStaleCover();
    return;
  }
  if (landedOn === cover.id) return;
  if (cover.idle) {
    /* Back took the cover of surfaces that had already closed: nothing to
       dismiss, and nothing left to clean up. */
    clearTimeout(cover.cleanup);
    cover = null;
    return;
  }
  pushCoverState(cover.id);
  dismissActiveOverlay();
}

/* The cover comes off once the last surface is gone and the router has gone
   quiet. A surface often closes just before the screen navigates (the quick
   add fan, a save), and a history move issued in that gap lands on the new
   entry instead of the cover. Waiting also lets a surface that opens as
   another closes reuse the cover rather than churn it. */
function releaseCover(): void {
  const lingering = cover;
  if (!lingering) return;
  lingering.idle = true;
  const settle = () => {
    if (cover !== lingering) return;
    if (routerBusy()) {
      lingering.cleanup = setTimeout(settle, 50);
      return;
    }
    lingering.closed = true;
    cover = null;
    historyOps.push({ kind: 'back', cover: lingering });
    runHistoryOps();
  };
  lingering.cleanup = setTimeout(settle, 0);
}

function claimHistoryCover(): () => void {
  if (typeof window === 'undefined' || typeof history === 'undefined' || isNative()) return () => {};
  window.addEventListener('popstate', onOverlayPop);
  if (covering++ === 0) {
    /* A lingering cover is reused only while the router is still on the
       entry it was pushed from; past a navigation it is buried, so left. */
    if (cover && cover.idle && !cover.closed && history.state?.[ROUTER_INDEX_KEY] === cover.index) {
      clearTimeout(cover.cleanup);
      cover.idle = false;
    } else {
      if (cover) clearTimeout(cover.cleanup);
      cover = { id: nextCoverId++, pushed: false, closed: false, idle: false };
      historyOps.push({ kind: 'push', cover });
      runHistoryOps();
    }
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--covering === 0) releaseCover();
  };
}

/** Back by one screen. With a surface open the cover sits in between, so the
    move is two entries: the cover, then the screen. */
export function historyBack(): void {
  if (!cover?.pushed) {
    history.back();
    return;
  }
  clearTimeout(cover.cleanup);
  cover.closed = true;
  cover = null;
  departing = true;
  history.go(-2);
  /* A move that goes nowhere raises no popstate, and the next real one
     would then be taken for the screen's own. */
  setTimeout(() => { departing = false; }, 1000);
}

function onOverlayKeydown(event: KeyboardEvent): void {
  const owner = topOwner();
  if (!owner) return;
  if (event.key === 'Escape') {
    /* A non-dismissible surface still owns Escape. Letting it propagate
       would dismiss a sheet underneath it instead. */
    event.preventDefault();
    event.stopImmediatePropagation();
    dismissActiveOverlay();
  } else if (event.key === 'Tab') {
    trapFocus(owner.regions, event);
  }
}

/** Adds one transient surface to the shared keyboard-owner stack. The last
    registered surface alone receives Tab and Escape. */
export function registerOverlay(
  container: HTMLElement,
  options: { dismiss?: () => void; entry?: boolean } = {}
): () => void {
  const { entry = true, ...rest } = options;
  const owner: OverlayOwner = { container, ...rest, regions: [container], nested: [] };
  overlayOwners.push(owner);
  if (overlayOwners.length === 1) window.addEventListener('keydown', onOverlayKeydown, true);
  /* `entry: false` for a surface that may open while the router is still
     restoring history after a cancelled departure (the Discard question): a
     push then would land in the middle of that move. Back still reaches it
     as the top surface. */
  const releaseEntry = entry ? claimHistoryCover() : () => {};

  return () => {
    releaseEntry();
    const index = overlayOwners.indexOf(owner);
    if (index !== -1) overlayOwners.splice(index, 1);
    if (!overlayOwners.length) window.removeEventListener('keydown', onOverlayKeydown, true);
  };
}

/** Extends the overlay containing `launcher` with a portalled child surface.
    The child shares the owner's Tab boundary but receives dismissal first.
    Outside an overlay, the popup owns its own keyboard and Back boundary. */
export function registerOverlayRegion(
  launcher: HTMLElement,
  region: HTMLElement,
  options: { dismiss: () => void; restoreFocus?: HTMLElement }
): () => void {
  const owner = [...overlayOwners].reverse().find((candidate) => candidate.container.contains(launcher));
  const dismiss = () => {
    /* Focus before dismissal, so the launcher has it back before the
       popup's own teardown runs. */
    if (options.restoreFocus?.isConnected && isFocusable(options.restoreFocus)) {
      options.restoreFocus.focus({ preventScroll: true });
    }
    options.dismiss();
  };
  if (!owner) return registerOverlay(region, { dismiss });
  const nested = { region, dismiss };
  owner.regions.push(region);
  owner.nested.push(nested);
  const releaseEntry = claimHistoryCover();

  return () => {
    releaseEntry();
    const regionIndex = owner.regions.indexOf(region);
    if (regionIndex !== -1) owner.regions.splice(regionIndex, 1);
    const nestedIndex = owner.nested.indexOf(nested);
    if (nestedIndex !== -1) owner.nested.splice(nestedIndex, 1);
  };
}

/* Locks overlap: a sheet releases only when its scrim is destroyed, after
   its outro, so a sheet raised by another's close takes its lock first and
   releases it last. Each lock used to remember and restore the state it
   found, and the second one found the first's `hidden` and `inert` - so
   the first release unlocked the background under the open second sheet,
   and the second release locked the scroll region again for good. The
   state is shared and counted instead: the first lock saves it, the last
   release restores it. */
const inertHolds = new Map<HTMLElement, number>();
let scrollHolds = 0;
let unlockedOverflow = '';

/** Whether any overlay currently owns the keyboard. */
export function overlayIsOpen(): boolean {
  return overlayOwners.length > 0;
}

/** Put a full-frame overlay beside the screen and chrome it covers. */
export function hostAppOverlay(node: HTMLElement): () => void {
  const root = node.closest('[data-app-root]');
  if (!root) return () => {};
  /* Child attachments can set scroll positions before this attachment runs.
     Moving the frame resets those positions in Chromium, including the time
     picker's drums. Restore them before the frame paints at its new layer. */
  const scrolled = [node, ...node.querySelectorAll('*')].flatMap((element) => {
    if (!(element instanceof HTMLElement) || (!element.scrollTop && !element.scrollLeft)) return [];
    return [{ element, top: element.scrollTop, left: element.scrollLeft }];
  });
  root.append(node);
  for (const { element, top, left } of scrolled) {
    element.scrollTop = top;
    element.scrollLeft = left;
  }
  /* Svelte's block anchors remain at the original location. */
  return () => node.remove();
}

/** Makes everything outside `node` inert and unscrollable. Returns the undo,
    which restores focus to its launcher or the nearest surviving control in
    the launcher's prior keyboard order. The undo's `recede()` starts
    un-blurring the background early, for an overlay whose exit animation
    runs before its node is destroyed.

    `keep` names shell children that stay live beside the overlay because it
    is drawn over them on purpose - quick add's scrim, and the bar its add
    button sits in. `withdraw: false` skips the blurred crossfade over the
    inert children, for an overlay whose own scrim already blurs them.

    `scrim` is the layer whose arrival covers the background (the overlay
    itself if not given). Once its own animations have finished, the endless
    loops in the background pause (coverLoops.ts); `recede()` or `uncover()`,
    whichever an overlay calls as its exit starts, plays them on, and the
    release does if neither was called. */
export function lockBackground(
  node: HTMLElement,
  options: { keep?: HTMLElement[]; withdraw?: boolean; scrim?: Element } = {}
): (() => void) & { recede(): void; uncover(): void } {
  const keep = options.keep ?? [];
  const previouslyFocused = document.activeElement as HTMLElement | null;
  const root = document.querySelector('[data-app-root]');
  const priorFocusOrder = root ? focusableElements(root) : [];
  const priorFocusIndex = previouslyFocused ? priorFocusOrder.indexOf(previouslyFocused) : -1;
  const restoreInert: HTMLElement[] = [];
  if (root) {
    /* The hosted foot too (moved it into the column, which holds the sheet and so is never
       one of the root's inert children): left live it paints over a sheet whose screen is
       an isolated stacking context - the entry editor's mood row drew over "Record a
       physical change" - and its buttons stayed reachable behind a modal. */
    const withdrawn = [...root.children, ...root.querySelectorAll('[data-app-savebar]')] as HTMLElement[];
    for (const child of withdrawn) {
      if (child.contains(node) || keep.some((kept) => child.contains(kept))) continue;
      const holds = inertHolds.get(child);
      if (holds) inertHolds.set(child, holds + 1);
      else if (child.hasAttribute('inert')) continue;
      else {
        child.setAttribute('inert', '');
        inertHolds.set(child, 1);
      }
      restoreInert.push(child);
    }
  }
  /* The withdrawal crossfades rather than snapping: components.css fades a pre-blurred
     `::after` in. It needs the browser to have painted the *un*-withdrawn state at least
     once first or there is nothing to crossfade from - an `::after` this selector has never
     matched has no prior frame to animate away from. One `requestAnimationFrame` is that
     one frame; a class added in the same tick as `inert` would never be seen on its own. */
  let withdrawRaf: ReturnType<typeof requestAnimationFrame> | undefined =
    options.withdraw === false
      ? undefined
      : requestAnimationFrame(() => {
          withdrawRaf = undefined;
          for (const child of restoreInert) child.classList.add('is-withdrawn');
        });
  /* The scrim's arrival is started by the overlay's transition once this has
     run, so it is read a frame later; an arrival already over by then (or none
     at all) covers at once. An arrival cancelled by an early close rejects,
     and that close has uncovered already. */
  const loops = coverLoops(restoreInert);
  let arrivalRaf: ReturnType<typeof requestAnimationFrame> | undefined = requestAnimationFrame(() => {
    arrivalRaf = undefined;
    const arriving = (options.scrim ?? node).getAnimations().map((animation) => animation.finished);
    Promise.all(arriving).then(loops.cover, () => {});
  });
  const uncover = () => {
    if (arrivalRaf !== undefined) cancelAnimationFrame(arrivalRaf);
    arrivalRaf = undefined;
    loops.uncover();
  };
  const mainEl = document.querySelector<HTMLElement>('[data-app-scroll-region]');
  if (mainEl) {
    if (scrollHolds++ === 0) unlockedOverflow = mainEl.style.overflow;
    mainEl.style.overflow = 'hidden';
  }

  /* The blurred copy over the background fades out with the overlay's own exit rather than
     vanishing when the node is finally destroyed: dropped at release, it went from fully
     blurred to sharp in one frame at the end of every sheet's dismissal. Only an element no
     other open overlay still holds is let go, so a sheet closing over another leaves the
     background withdrawn. */
  const recede = () => {
    uncover();
    if (withdrawRaf !== undefined) cancelAnimationFrame(withdrawRaf);
    withdrawRaf = undefined;
    for (const el of restoreInert) if ((inertHolds.get(el) ?? 1) <= 1) el.classList.remove('is-withdrawn');
  };

  const release = () => {
    uncover();
    if (withdrawRaf !== undefined) cancelAnimationFrame(withdrawRaf);
    restoreInert.forEach((el) => {
      const holds = (inertHolds.get(el) ?? 1) - 1;
      if (holds > 0) {
        inertHolds.set(el, holds);
        return;
      }
      inertHolds.delete(el);
      el.removeAttribute('inert');
      el.classList.remove('is-withdrawn');
    });
    if (mainEl && --scrollHolds === 0) mainEl.style.overflow = unlockedOverflow;
    queueMicrotask(() => {
      if (previouslyFocused?.isConnected && isFocusable(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true });
        return;
      }
      const after = priorFocusIndex >= 0 ? priorFocusOrder.slice(priorFocusIndex + 1) : priorFocusOrder;
      const before = priorFocusIndex >= 0 ? priorFocusOrder.slice(0, priorFocusIndex).reverse() : [];
      [...after, ...before].find((element) => element.isConnected && isFocusable(element))
        ?.focus({ preventScroll: true });
    });
  };
  return Object.assign(release, { recede, uncover });
}

/** Keeps Tab and Shift+Tab inside `container`. Call from a `keydown` handler
    that has already established the key is Tab. */
function trapFocus(containers: HTMLElement | HTMLElement[] | null, e: KeyboardEvent): void {
  if (!containers) return;
  const regions = Array.isArray(containers) ? containers : [containers];
  const focusables = regions.flatMap(focusableElements);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  let target: HTMLElement | null = null;
  const active = document.activeElement;
  const owningRegion = regions.findIndex((region) => region.contains(active));
  if (owningRegion === -1) {
    target = e.shiftKey ? last : first;
  } else if (!focusables.includes(active as HTMLElement)) {
    /* Composite widgets such as the date picker move focus into grid cells
       with tabindex=-1. A browser has no next Tab stop from a portalled cell, so
       treat that registered region as the end of the owner's Tab order. */
    target = e.shiftKey ? last : first;
  } else if (e.shiftKey && active === first) {
    target = last;
  } else if (!e.shiftKey && active === last) {
    target = first;
  }
  if (target) {
    e.preventDefault();
    target.focus({ preventScroll: true });
  }
}
