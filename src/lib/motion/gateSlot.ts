/* A control that arrives under a gate's first button (the "Use your device PIN" button after
   a refusal) opens its own height, so what is below it moves with it. Reduced motion has no
   height to travel, and a cut would put the button there in one frame: it fades in instead,
   over --dur-crossfade, from the nil opacity, like every other arrival. */

import type { TransitionConfig } from 'svelte/transition';
import { disclose } from './reveal';
import { NIL_OPACITY, crossfadeDuration, fadeOnly, isReducedMotion } from './tokens';

export function discloseOrFade(node: Element): TransitionConfig {
  return isReducedMotion() ? fadeOnly(crossfadeDuration(), NIL_OPACITY) : disclose(node);
}
