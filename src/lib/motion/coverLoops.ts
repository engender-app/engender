/* Endless loops behind an overlay. A sheet's scrim blurs the screen behind it
   (`backdrop-filter`), and a blur has to be drawn again on every frame anything
   under it changes: with Today's sun breathing and its faces blinking under
   Quick add, the compositor drew for 1744ms of every 1.6s at tablet size, and
   498ms with them still. Under the blur the loops cannot be read anyway.

   So once an overlay's scrim has arrived, every endless animation in the
   background it made inert is paused where it stands, and as the scrim starts
   to clear each plays on from that same currentTime. Pausing waits for the
   arrival because a loop that stopped while the scrim was still fading in
   would be seen to stop; resuming starts with the clearing for the same
   reason the other way round. Finite animations carry state (an arrival, a
   collapse) and are never touched. A loop a controller of its own owns (the
   faces' glance and blink, holdWhileStill.ts) is left to it: the controller
   asks isBehindCover and listens through onCoverChange instead. */

type Cover = { behind: readonly Element[]; covered: boolean; paused: Set<Animation> };

const covers = new Set<Cover>();
const owned = new WeakSet<Animation>();
const listeners = new Set<() => void>();

/** Leave `animation` to the controller that calls this: the cover only reports. */
export function ownLoop(animation: Animation): void {
  owned.add(animation);
}

/** Whether `element` sits behind an overlay whose scrim has arrived. */
export function isBehindCover(element: Element): boolean {
  return !!coverOf(element);
}

/** Called whenever an overlay's scrim arrives or starts to clear. */
export function onCoverChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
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
    if (animation.effect?.getComputedTiming().iterations !== Infinity) continue;
    const target = targetOf(animation);
    if (!target || !cover.behind.some((background) => background.contains(target))) continue;
    animation.pause();
    cover.paused.add(animation);
  }
}

/* A loop can start behind a scrim that has already arrived: a ring's breath
   once its delay runs out, a sun remounted by a theme change made in a sheet. */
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

/** The loops behind one overlay. `cover()` once its scrim has arrived,
    `uncover()` as it starts to clear (and again on teardown; a second call
    does nothing). */
export function coverLoops(behind: readonly Element[]): { cover(): void; uncover(): void } {
  const entry: Cover = { behind, covered: false, paused: new Set() };
  covers.add(entry);
  return {
    cover() {
      if (entry.covered || !covers.has(entry) || typeof document === 'undefined') return;
      if (!anyCovered()) document.addEventListener('animationstart', onAnimationStart, true);
      entry.covered = true;
      pauseBehind(entry, document.getAnimations());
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
