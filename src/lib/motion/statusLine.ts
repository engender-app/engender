/* A line that says what just happened (a wrong PIN, a wait, a failed unlock) changes by
   crossfade, never by swap. The old sentence fades out and the new one in over --dur-fast,
   stacked in the same grid cell (`.pin-status > span`), so the row's height does not move
   and neither text pops. The new sentence also rises --motion-distance-xs.

   Reduced motion substitutes rather than deletes: the rise goes and the crossfade stays,
   over --dur-crossfade, which the 1ms clamp cannot reach. */

import type { TransitionConfig } from 'svelte/transition';
import { EASE_OUT, NIL_OPACITY, crossfadeDuration, fadeOnly, isReducedMotion, motionDistance, motionDuration } from './tokens';

/** `in:` for a status sentence. Starts at NIL_OPACITY rather than 0, as every arrival does. */
export function lineIn(_node: Element): TransitionConfig {
  if (isReducedMotion()) return fadeOnly(crossfadeDuration(), NIL_OPACITY);
  const rise = motionDistance('--motion-distance-xs');
  return {
    duration: motionDuration('--dur-fast'),
    easing: EASE_OUT,
    css: (t) => `opacity: ${NIL_OPACITY + (1 - NIL_OPACITY) * t}; transform: translateY(${(1 - t) * rise}px)`
  };
}

/** `out:` for the sentence it replaces. Fades where it stands. */
export function lineOut(_node: Element): TransitionConfig {
  return fadeOnly(isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-fast'));
}

/** `in:` for a button's label when it changes ("Unlock" to "Decrypting..."): opacity alone,
    since a label has no business travelling. */
export function labelIn(_node: Element): TransitionConfig {
  return fadeOnly(isReducedMotion() ? crossfadeDuration() : motionDuration('--dur-fast'), NIL_OPACITY);
}
