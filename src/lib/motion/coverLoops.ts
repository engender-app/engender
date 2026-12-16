/* Endless loops behind an overlay. A sheet's scrim blurs the screen behind it
   (`backdrop-filter`), and a blur has to be drawn again on every frame anything
   under it changes: with Today's sun breathing and its faces blinking under
   Quick add, the compositor drew for 1744ms of every 1.6s at tablet size, and
   498ms with them still. Under the blur the loops cannot be read anyway.

   So once an overlay's scrim covers the screen, every endless animation in the
   background it made inert is paused where it stands, and as the scrim starts
   to clear each plays on from that same currentTime. Pausing waits for full
   cover because a loop that stopped while the scrim was still fading in would
   be seen to stop; resuming starts with the clearing for the same reason the
   other way round. Finite animations carry state (an arrival, a collapse) and
   are never touched, except a loop on its way to rest (`settlingLoop`), which
   is still a loop. A loop a controller of its own owns (the faces' glance and
   blink, holdWhileStill.ts) is left to it: the controller asks isBehindCover
   and listens through onCoverChange instead. */

type Cover = { behind: readonly Element[]; covered: boolean; paused: Set<Animation> };

const covers = new Set<Cover>();
const owned = new WeakSet<Animation>();
const settling = new WeakSet<Animation>();
const listeners = new Set<() => void>();

/** Leave `animation` to the controller that calls this: the cover only reports. */
export function ownLoop(animation: Animation): void {
  owned.add(animation);
}

/** An endless loop given a finite iteration count so it can finish at rest
    (homeAmbient.ts): a cover still pauses it. */
export function settlingLoop(animation: Animation): void {
  settling.add(animation);
}

/** Whether `element` sits behind an overlay whose scrim covers it. */
export function isBehindCover(element: Element): boolean {
  return !!coverOf(element);
}

/** Called whenever an overlay's scrim covers or starts to clear. */
export function onCoverChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Calls `then` once `scrim` covers: fully opaque with no arrival running or
    pending, on two frames in a row, so an arrival that starts a frame late is
    still waited for. Returns the cancel, for an overlay that closes first. */
export function untilCovering(scrim: Element, then: () => void): () => void {
  let frame: ReturnType<typeof requestAnimationFrame> | undefined;
  let calm = 0;
  const covering = () =>
    Number(getComputedStyle(scrim).opacity) >= 0.999 &&
    !scrim.getAnimations().some((animation) => animation.pending || animation.playState === 'running');
  const check = () => {
    calm = covering() ? calm + 1 : 0;
    if (calm >= 2) {
      frame = undefined;
      then();
    } else {
      frame = requestAnimationFrame(check);
    }
  };
  frame = requestAnimationFrame(check);
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
}

function coverOf(element: Element, except?: Cover): Cover | undefined {
  for (const cover of covers) {
    if (cover !== except && cover.covered && cover.behind.some((background) => background.contains(element))) return cover;
  }
  return undefined;
}

function targetOf(animation: Animation): Element | null {
  return (animation.effect as KeyframeEffect | null)?.target ?? null;
}

function pauseBehind(cover: Cover, animations: Animation[]): void {
  for (const animation of animations) {
    if (owned.has(animation) || animation.playState !== 'running') continue;
    if (animation.effect?.getComputedTiming().iterations !== Infinity && !settling.has(animation)) continue;
    const target = targetOf(animation);
    if (!target || !cover.behind.some((background) => background.contains(target))) continue;
    animation.pause();
    cover.paused.add(animation);
  }
}

/* A loop can start behind a scrim that already covers: a ring's breath once
   its delay runs out, a sun remounted by a theme change made in a sheet. */
function onAnimationStart(event: AnimationEvent): void {
  if (!(event.target instanceof Element)) return;
  for (const cover of covers) if (cover.covered) pauseBehind(cover, event.target.getAnimations());
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function anyCovered(): boolean {
  for (const cover of covers) if (cover.covered) return true;
  return false;
}

/** The loops behind one overlay. `cover()` once its scrim covers,
    `uncover()` as it starts to clear (and again on teardown; a second call
    does nothing, and a cover after the uncover is ignored). */
export function coverLoops(behind: readonly Element[]): { cover(): void; uncover(): void } {
  const entry: Cover = { behind, covered: false, paused: new Set() };
  covers.add(entry);
  return {
    cover() {
      if (entry.covered || !covers.has(entry) || typeof document === 'undefined') return;
      if (!anyCovered()) document.addEventListener('animationstart', onAnimationStart, true);
      entry.covered = true;
      /* Each background's own subtree, never document.getAnimations(): WebKit 27.2 crashed
         the page there once a view transition had run, on every sheet over Settings. */
      pauseBehind(entry, behind.flatMap((background) => background.getAnimations({ subtree: true })));
      notify();
    },
    uncover() {
      if (!covers.delete(entry) || !entry.covered) return;
      for (const animation of entry.paused) {
        if (animation.playState !== 'paused') continue;
        /* Still behind another overlay (a sheet raised over this one): that
           one plays it on when it clears. */
        const target = targetOf(animation);
        const other = target ? coverOf(target, entry) : undefined;
        if (other) other.paused.add(animation);
        else animation.play();
      }
      entry.paused.clear();
      if (!anyCovered()) document.removeEventListener('animationstart', onAnimationStart, true);
      notify();
    }
  };
}
