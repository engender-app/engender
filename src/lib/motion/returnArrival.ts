/* A history return arrives as one fade of the whole app (app.css, is-returning).
   The screens remount for the reopened journal, and each would play its own
   CSS entrance (rings, heading rules, tile clips) on top of an app that is
   already visible. Those entrances are the arrival the fade replaces, so for
   the length of the fade every CSS animation that starts goes to its rest
   state. Only CSS animations: transitions and scripted motion (sheets, the
   fan, toasts, presses) are something the person started and keep playing, as
   do overlays and endless loops such as breathing. */

import { crossfadeDuration, isReducedMotion, motionDuration } from './tokens';

/** Past the fade itself, for the reads that answer behind it. */
const SLACK_MS = 100;
const OVERLAY = 'dialog, [role="dialog"], [data-sheet], [aria-live]';

/** Settles the return's entrances until the fade is over, then calls `done`. */
export function settleReturnArrival(root: HTMLElement, done: () => void): () => void {
  /* Under reduced motion the fade runs on --dur-crossfade instead (app.css). */
  const ms = (isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-med')) + SLACK_MS;
  const until = performance.now() + ms;
  let frame = 0;
  const sweep = () => {
    for (const animation of root.getAnimations({ subtree: true })) {
      if (!(animation instanceof CSSAnimation) || animation.playState === 'finished') continue;
      if (animation.effect?.getComputedTiming().iterations === Infinity) continue;
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      if (target === root || target?.closest(OVERLAY)) continue;
      animation.finish();
    }
    if (performance.now() < until) frame = requestAnimationFrame(sweep);
  };
  sweep();
  // A timer as well: frames stop in a hidden tab, and the flag must still clear.
  const timer = setTimeout(done, ms);
  return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
}
