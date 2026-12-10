import type { Attachment } from 'svelte/attachments';
import { isDoorActive } from '../navigation/doorActivity';
import { isBehindCover, onCoverChange, settlingLoop } from './coverLoops';
import { breathDuration } from './tokens';

/* Today's loops rest when nobody is touching the screen. Left running they
   cost style, layout and paint about 29 times a second and 18ms of main
   thread per second, forever, and every action that starts on Today starts
   with that work in flight.

   One breath of the sun without input (--dur-breathe, 7s, read from the
   token so the two cannot drift apart): long
   enough that every arrival or touch is answered by a whole breath and at
   least one blink and one glance of every face (blink 4.6s, first glance
   4.3s in), short enough that Today is still for most of the time it sits
   open. On a first visit the rings' breathing starts 0.85s in, so the idle
   point falls just before the end of their first breath and they rest as it
   ends.

   Resting is the loop's own motion running out, never a freeze: each ring
   finishes the breath it is in (its iteration count becomes the current one,
   so the compositor ends it at the 100% keyframe, the ring's resting scale),
   and each face holds at its next still pose (holdWhileStill.ts reads
   `data-home-ambient="still"`). Waking starts each ring's next breath from
   that rest, the rings a breath-delay apart as they were, so a breath eases
   out of stillness the way it eased into it.

   Input while an overlay covers Today is not a touch on Today: the cover
   holds the loops, and its clearing counts as the return. */

const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'click', 'focusin', 'wheel', 'scroll'] as const;

function breaths(home: HTMLElement): CSSAnimation[] {
  return [...home.querySelectorAll('[data-flag-sun] i')]
    .flatMap((ring) => ring.getAnimations())
    .filter((animation): animation is CSSAnimation =>
      animation instanceof CSSAnimation && animation.animationName === 'breathe');
}

export const homeAmbient: Attachment<HTMLElement> = (home) => {
  const idleMs = breathDuration();
  let timer: ReturnType<typeof setTimeout> | null = null;
  /* Input only stamps the time while a deadline is pending; the deadline
     re-arms itself for whatever is left, so a pointermove or scroll costs no
     timer churn. */
  let lastInput = 0;
  /* Rings told to finish their breath. A finished animation leaves
     getAnimations(), so waking needs the handles. */
  let resting: CSSAnimation[] = [];

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const settle = () => {
    clear();
    if (home.dataset.homeAmbient === 'still') return;
    home.dataset.homeAmbient = 'still';
    resting = breaths(home);
    for (const breath of resting) {
      settlingLoop(breath);
      const { currentIteration } = breath.effect!.getComputedTiming();
      /* Still in its opening delay (null): no breath begins. */
      breath.effect!.updateTiming({ iterations: currentIteration == null ? 0 : currentIteration + 1 });
    }
  };

  const wake = () => {
    const rings = resting.filter((breath) => breath.playState !== 'idle');
    resting = [];
    /* The ring that breathes first starts now and the rest keep their delay
       behind it: in their before phase the rings show their resting style. */
    const lead = Math.min(...rings.map((breath) => Number(breath.effect!.getTiming().delay ?? 0)));
    for (const breath of rings) {
      const rested = breath.playState === 'finished';
      breath.effect!.updateTiming({ iterations: Infinity });
      if (rested) breath.currentTime = lead;
    }
    if (home.dataset.homeAmbient !== 'running') home.dataset.homeAmbient = 'running';
  };

  const deadline = () => {
    timer = null;
    const left = lastInput + idleMs - Date.now();
    if (left > 0) timer = setTimeout(deadline, left);
    else settle();
  };

  const touched = () => {
    if (!isDoorActive(home) || document.hidden || isBehindCover(home)) return;
    lastInput = Date.now();
    if (timer !== null) return;
    wake();
    timer = setTimeout(deadline, idleMs);
  };

  const sync = () => {
    if (isBehindCover(home)) clear();
    else if (!isDoorActive(home) || document.hidden) settle();
    else touched();
  };

  for (const event of EVENTS) document.addEventListener(event, touched, { capture: true, passive: true });
  document.addEventListener('visibilitychange', sync);
  const unwatchCover = onCoverChange(sync);
  const door = home.closest('[data-retained-door]');
  const activity = door ? new MutationObserver(sync) : null;
  if (door) activity?.observe(door, { attributes: true, attributeFilter: ['data-retained-active'] });
  sync();
  return () => {
    clear();
    unwatchCover();
    activity?.disconnect();
    document.removeEventListener('visibilitychange', sync);
    for (const event of EVENTS) document.removeEventListener(event, touched, { capture: true });
  };
};
