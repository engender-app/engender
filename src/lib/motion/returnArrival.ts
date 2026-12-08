/* A history return arrives as one fade of the whole app (app.css, app-return).
   The screens remount for the reopened journal, and each would play its own
   entrance (rings, heading rules, tile clips) on top of an app that is already
   visible. Their entrances are the arrival the fade replaces, so every finite
   animation under the root goes to its rest state as it starts, until the fade
   has ended. Breathing and other endless animations are left running. */

const OWN = 'app-return';
/** Past the fade and the reads that answer behind it; a stuck window must not sweep for ever. */
const LIMIT_MS = 1000;

export function settleReturnArrival(root: HTMLElement): () => void {
  let frame = 0;
  const until = performance.now() + LIMIT_MS;
  const sweep = () => {
    for (const animation of root.getAnimations({ subtree: true })) {
      if ((animation as CSSAnimation).animationName === OWN) continue;
      if (animation.effect?.getComputedTiming().iterations === Infinity) continue;
      if (animation.playState === 'finished') continue;
      animation.finish();
    }
    if (performance.now() < until) frame = requestAnimationFrame(sweep);
  };
  sweep();
  return () => cancelAnimationFrame(frame);
}
