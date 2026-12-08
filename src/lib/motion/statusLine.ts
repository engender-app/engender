/* A line that says what just happened (a wrong PIN, a wait, a failed unlock) changes by
   crossfade, never by swap. The old sentence fades out and the new one in over --dur-fast,
   stacked in the same grid cell (`.pin-status > span`), so the row's height does not move
   and neither text pops. The new one also rises 4px, the distance it always did.

   Reduced motion is a clean cut: no fade, no rise, and so no frame with both sentences. */

import type { TransitionConfig } from 'svelte/transition';
import { EASE_OUT, NIL_OPACITY, isReducedMotion, motionDuration } from './tokens';

/** `in:` for a status sentence. Starts at NIL_OPACITY rather than 0, as every arrival does. */
export function statusIn(_node: Element): TransitionConfig {
  if (isReducedMotion()) return { duration: 0 };
  return {
    duration: motionDuration('--dur-fast'),
    easing: EASE_OUT,
    css: (t) => `opacity: ${NIL_OPACITY + (1 - NIL_OPACITY) * t}; transform: translateY(${(1 - t) * 4}px)`
  };
}

/** `out:` for the sentence it replaces. Fades where it stands. */
export function statusOut(_node: Element): TransitionConfig {
  if (isReducedMotion()) return { duration: 0 };
  return { duration: motionDuration('--dur-fast'), easing: EASE_OUT, css: (t) => `opacity: ${t}` };
}

/** `in:` for a button's label when it changes ("Unlock" to "Decrypting..."): opacity alone,
    since a label has no business travelling. */
export function labelIn(_node: Element): TransitionConfig {
  if (isReducedMotion()) return { duration: 0 };
  return { duration: motionDuration('--dur-fast'), easing: EASE_OUT, css: (t) => `opacity: ${NIL_OPACITY + (1 - NIL_OPACITY) * t}` };
}

/** `out:` for the label it replaces. */
export const labelOut = statusOut;
