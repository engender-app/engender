/* A line of text that changes its words while its height tweens, so what sits below it moves
   in the same frames instead of dropping when the old line goes and growing back when the
   new one arrives. The words cut (tier 4); the surface stays one object whose height
   travels. Reduced motion cuts the height too. */

import type { Action } from 'svelte/action';
import { EASE_OUT_CSS, isReducedMotion, motionDuration } from './tokens';

export const tweenHeight: Action<HTMLElement, string> = (node) => {
  let last = node.getBoundingClientRect().height;
  let running: Animation | null = null;
  return {
    update() {
      /* After the text has been written, before the next paint: a microtask, because the
         order of the text write and this call is Svelte's, not ours. */
      const before = running ? node.getBoundingClientRect().height : last;
      queueMicrotask(() => {
        running?.cancel();
        const after = node.getBoundingClientRect().height;
        last = after;
        if (isReducedMotion() || Math.abs(after - before) < 0.5) return;
        running = node.animate([{ height: `${before}px` }, { height: `${after}px` }], {
          duration: motionDuration('--dur-med'),
          easing: EASE_OUT_CSS
        });
        node.style.overflow = 'hidden';
        const done = () => {
          node.style.overflow = '';
          running = null;
        };
        running.onfinish = done;
        running.oncancel = done;
      });
    }
  };
};
