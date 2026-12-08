/* Make the shell's other children inert while a sheet or letter arrival
   is open. Skip the child containing the overlay. Lock the scroll region
   and restore focus to the opener on close (SF-001).

   Mount full-frame overlays directly in .app. .app-column's view
   transition creates a stacking context that cannot cover the floating
   bar at z-index 30. Query data-app-root and data-app-scroll-region so
   class renames leave the lock wired to the shell. */

import { isNative } from '../platform';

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
   does. Each registered surface owns one history entry stacked on the
   current page: Back pops it, and the surface is dismissed (it may refuse,
   or ask first) with a fresh entry pushed back so the stack still matches
   what is open. Closing any other way takes its entry off again, so no
   stale entry is left for Forward or a second Back to find.

   The entry reuses the current state, SvelteKit's history index included:
   its router sees a popstate to the index it is already on and ignores it,
   so no navigation, `beforeNavigate` or page load happens. Android keeps
   its own backButton handler and takes no entries. History moves are
   asynchronous, so they run one at a time. */
const ENTRY_KEY = 'engender:overlay';
type HistoryEntry = { id: number; pushed: boolean; closed: boolean };
const entryStack: HistoryEntry[] = [];
const historyOps: Array<{ kind: 'push' | 'back'; entry: HistoryEntry }> = [];
let nextEntryId = 1;
let traversing = false;
let traverseTimer: ReturnType<typeof setTimeout> | undefined;

function entryId(state: unknown): number | undefined {
  return (state as Record<string, number> | null)?.[ENTRY_KEY];
}

function pushEntryState(id: number): void {
  history.pushState({ ...(history.state ?? {}), [ENTRY_KEY]: id }, '');
}

function runHistoryOps(): void {
  while (!traversing && historyOps.length) {
    const { kind, entry } = historyOps.shift()!;
    if (kind === 'push') {
      if (entry.closed) continue;
      pushEntryState(entry.id);
      entry.pushed = true;
    } else if (entry.pushed && entryId(history.state) === entry.id) {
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
  runHistoryOps();
}

function onOverlayPop(event: PopStateEvent): void {
  if (traversing) {
    settleTraversal();
    return;
  }
  const top = entryStack[entryStack.length - 1];
  const landedOn = entryId(event.state);
  if (!top) {
    /* Forward onto an entry whose surface is long gone. */
    if (landedOn !== undefined) history.back();
    return;
  }
  if (landedOn === top.id) return;
  pushEntryState(top.id);
  dismissActiveOverlay();
}

function claimHistoryEntry(): () => void {
  if (typeof window === 'undefined' || typeof history === 'undefined' || isNative()) return () => {};
  const entry: HistoryEntry = { id: nextEntryId++, pushed: false, closed: false };
  entryStack.push(entry);
  window.addEventListener('popstate', onOverlayPop);
  historyOps.push({ kind: 'push', entry });
  runHistoryOps();
  return () => {
    entry.closed = true;
    const index = entryStack.indexOf(entry);
    if (index !== -1) entryStack.splice(index, 1);
    historyOps.push({ kind: 'back', entry });
    runHistoryOps();
  };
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
  options: { dismiss?: () => void } = {}
): () => void {
  const owner: OverlayOwner = { container, ...options, regions: [container], nested: [] };
  overlayOwners.push(owner);
  if (overlayOwners.length === 1) window.addEventListener('keydown', onOverlayKeydown, true);
  const releaseEntry = claimHistoryEntry();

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
  const releaseEntry = claimHistoryEntry();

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
    inert children, for an overlay whose own scrim already blurs them. */
export function lockBackground(
  node: HTMLElement,
  options: { keep?: HTMLElement[]; withdraw?: boolean } = {}
): (() => void) & { recede(): void } {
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
    if (withdrawRaf !== undefined) cancelAnimationFrame(withdrawRaf);
    withdrawRaf = undefined;
    for (const el of restoreInert) if ((inertHolds.get(el) ?? 1) <= 1) el.classList.remove('is-withdrawn');
  };

  const release = () => {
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
  return Object.assign(release, { recede });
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
